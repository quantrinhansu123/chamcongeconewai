import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { baseUrl, cameraArgs } from './helpers/enrollment.mjs'

test('ECO admin sync is explicit, single-flight and keeps the last good list on failure', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
    const rows = [
      { employee_id: 'HN001', eco_code: 'HN001', name: 'Nguyễn An', requires_reenrollment: false },
      { employee_id: 'HCM001', eco_code: 'HCM001', name: 'Lê Bình', requires_reenrollment: true },
    ]
    let latest = { employees: rows, ready_count: 1, synced_at: '2026-12-27T05:00:00Z' }
    let writes = 0
    let reads = 0
    let release
    const gate = new Promise(resolve => { release = resolve })
    await page.route('**/api/session', route => route.fulfill({ json: {
      role: 'admin', authentication_required: true, can_enroll_locally: false, can_sync_faces: true,
    } }))
    await page.route('**/api/gallery', route => {
      reads++
      return route.fulfill({ json: latest })
    })
    await page.route('**/api/gallery/sync', async route => {
      assert.equal(route.request().method(), 'POST')
      if (++writes === 1) {
        await gate
        latest = { employees: rows.map(r => ({ ...r, requires_reenrollment: false })),
          ready_count: 2, synced_at: '2026-12-27T06:00:00Z' }
        return route.fulfill({ json: latest })
      }
      return route.fulfill({ status: 503, json: { detail: 'Máy chủ đang bận.' } })
    })
    await page.goto(new URL('/danh_sach_nhan_su', baseUrl).href)
    const button = name => page.getByRole('button', { name, exact: true })
    const sync = button('Đồng bộ khuôn mặt')
    await page.getByText('1 / 2 nhân sự sẵn sàng nhận diện').waitFor()
    await page.getByText(/12:00:00/).waitFor()
    assert.equal(writes, 0)
    for (const width of [1366, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      await page.screenshot({ path: 'node_modules/.cache/gallery-' + width + '.png', fullPage: true })
    }
    await page.getByLabel('Tìm nhân sự').fill('HCM')
    await button('Làm mới').click()
    await page.getByText('1 / 2 nhân sự', { exact: true }).waitFor()
    assert.ok(reads >= 2)
    assert.equal(writes, 0)
    await sync.focus()
    await page.keyboard.press('Enter')
    await page.getByText('Đang đồng bộ khuôn mặt từ ECO…').waitFor()
    assert.ok(await button('Làm mới').isDisabled())
    assert.ok(await button('Đang đồng bộ…').isDisabled())
    release()
    await page.getByText(/Đồng bộ thành công/).waitFor()
    await page.getByText(/13:00:00/).waitFor()
    assert.equal(writes, 1)
    await sync.click()
    await page.getByText('Máy chủ đang bận.').waitFor()
    assert.equal(await page.getByLabel('Tìm nhân sự').inputValue(), 'HCM')
    assert.equal(await page.getByText('Đã đăng ký', { exact: true }).count(), 1)
    assert.equal(await sync.isEnabled(), true)
    assert.equal(writes, 2)
  } finally { await browser.close() }
})

test('attendance list stays idle beyond several old polling cycles and refreshes on demand', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await browser.newPage()
    await page.clock.install()
    let reads = 0
    await page.route('**/api/session', route => route.fulfill({ json: { role: 'admin', authentication_required: true } }))
    await page.route('**/api/attendance/records?*', route => {
      reads++
      return route.fulfill({ json: { records: [], truncated: false } })
    })
    await page.goto(new URL('/danh_sach_cham_cong', baseUrl).href)
    await page.getByText('Chưa có lượt chấm công nào trong khoảng ngày này.').waitFor()
    const initial = reads
    await page.clock.runFor(180_000)
    assert.equal(reads, initial)
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click()
    await page.getByText('Chưa có lượt chấm công nào trong khoảng ngày này.').waitFor()
    assert.equal(reads, initial + 1)
  } finally { await browser.close() }
})

test('a stationary fallback camera stops sending frames until movement resumes', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, args: cameraArgs })
  try {
    const page = await browser.newPage()
    await page.addInitScript(() => {
      window.Worker = undefined
      window.simulatedBrightness = 80
      const read = CanvasRenderingContext2D.prototype.getImageData
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        const frame = read.apply(this, args)
        if (this.canvas.width === 64 && this.canvas.height === 48) frame.data.fill(window.simulatedBrightness)
        return frame
      }
    })
    let calls = 0
    await page.route('**/api/session', route => route.fulfill({ json: { role: 'kiosk' } }))
    await page.route('**/api/identify/status', route => route.fulfill({ json: {
      has_employees: true, has_compatible_employees: true, recognition_mode: 'nearest',
    } }))
    await page.route('**/api/identify/batch', route => {
      calls++
      return route.fulfill({ json: {
        mode: 'nearest', status: 'no_face', total_detected: 0, faces: [], identified: [],
      } })
    })
    const first = page.waitForResponse('**/api/identify/batch')
    await page.goto(baseUrl)
    await first
    await page.waitForTimeout(4500)
    assert.equal(calls, 1)
    const moved = page.waitForResponse('**/api/identify/batch', { timeout: 5000 })
    await page.evaluate(() => { window.simulatedBrightness = 160 })
    await moved
    assert.equal(calls, 2)
  } finally { await browser.close() }
})

test('same person gets a new session without reloading history or monthly data', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, args: cameraArgs })
  try {
    const page = await browser.newPage()
    const employee = { employee_id: 'HN001', name: 'An', is_arrive: false, arrived_at: null, departed_at: null }
    const location = { top: 60, left: 140, right: 340, bottom: 270 }
    let calls = 0
    let history = 0
    let summaries = 0
    await page.route('**/api/session', route => route.fulfill({ json: { role: 'kiosk' } }))
    await page.route('**/api/identify/status', route => route.fulfill({ json: {
      has_employees: true, has_compatible_employees: true, recognition_mode: 'nearest',
    } }))
    await page.route('**/api/identify/batch', route => route.fulfill({ json: {
      mode: 'nearest', status: 'identified', total_detected: 1,
      faces: [{ ...employee, location, status: 'identified', distance: 0.1 }],
      identified: [{ employee, location, session_token: 'fixture-' + ++calls,
        expires_at: new Date(Date.now() + 300_000).toISOString(), distance: 0.1 }],
    } }))
    await page.route('**/api/me/attendance/records**', route => {
      history++
      return route.fulfill({ json: { records: [], truncated: false } })
    })
    await page.route('**/api/me/attendance/summary**', route => {
      summaries++
      return route.fulfill({ status: 503, json: { detail: 'Vui lòng thử lại.' } })
    })
    await page.goto(baseUrl)
    await page.getByRole('button', { name: 'Thử tải lại' }).waitFor()
    const before = [history, summaries]
    const next = await page.waitForResponse('**/api/identify/batch', { timeout: 15_000 })
    await next.finished()
    await page.waitForTimeout(350)
    assert.deepEqual([history, summaries], before)
    const retry = page.waitForRequest('**/api/me/attendance/summary**')
    await page.getByRole('button', { name: 'Thử tải lại' }).click()
    assert.notEqual((await retry).headers()['x-employee-session'], 'fixture-1')
    assert.equal(await page.getByRole('button', { name: 'Đồng bộ khuôn mặt' }).count(), 0)
  } finally { await browser.close() }
})
