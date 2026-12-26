import { mockIdentification, personalRequest } from './helpers/personal.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'

const url = process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
const employee = { employee_id: 'emp_001', name: 'Synthetic Recovery', is_arrive: false, arrived_at: null, departed_at: null }
const receipt = id => ({ request_id: id, status: 'confirmed', action: 'in', replayed: true,
  faces: [{ employee_id: employee.employee_id, name: employee.name, distance: .1, location: { top: 10, left: 10, right: 150, bottom: 150 } }],
  attendance_updated: ['emp_001'], attendance: [{ ...employee, is_arrive: true, arrived_at: '2026-11-14T01:30:00Z' }] })

test('lost success response recovers its durable receipt without a second punch', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  try {
    const page = await browser.newPage()
    let posts = 0
    let id
    await page.route('**/api/session', route => route.fulfill({ json: { role: 'admin', authentication_required: false } }))
    await mockIdentification(page,employee)
    await page.route('**/api/me/punch', route => {
      posts++
      id = personalRequest(route).request_id
      return route.abort('connectionreset')
    })
    await page.route('**/api/me/punch-requests/*', route => {
      assert.equal(route.request().headers()['x-employee-session'],'synthetic-personal-session')
      assert.ok(route.request().url().endsWith('/'+id))
      return route.fulfill({json:receipt(id)})
    })
    await page.goto(url)
    const punch=page.getByRole('button',{name:'Chấm công vào',exact:true})
    await punch.click()
    await page.getByText('Chưa ghi nhận được chấm công').waitFor()
    await punch.click()
    await page.getByText('Đã ghi giờ vào: 08:30:00', { exact: true }).waitFor()
    assert.equal(posts, 1)
    assert.equal(await punch.isDisabled(),true)
  } finally { await browser.close() }
})

test('production access key is sent in headers and kiosk has no enrollment controls', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
    // Reproduce the kiosk login failure on browsers without static signal helpers.
    await page.addInitScript(() => {
      Object.defineProperty(AbortSignal, 'any', { value: undefined })
      Object.defineProperty(AbortSignal, 'timeout', { value: undefined })
    })
    const key = 'synthetic-kiosk-access-key-32-characters'
    await page.route('**/api/session', route => route.fulfill(route.request().headers().authorization === `Bearer ${key}`
      ? { json: { role: 'kiosk', authentication_required: true } }
      : { status: 401, json: { code: 'authentication_required', detail: 'Nhập mã truy cập của trạm để tiếp tục.' } }))
    await page.route('**/api/identify/status',route=>{
      assert.equal(route.request().headers().authorization, `Bearer ${key}`)
      return route.fulfill({json:{has_employees:true,has_compatible_employees:false}})
    })
    await page.goto(url)
    await page.getByLabel('Mã truy cập', { exact:true }).fill(key)
    await page.getByRole('button',{name:'Tiếp tục',exact:true}).click()
    await page.getByText('Cần cập nhật khuôn mặt',{exact:true}).waitFor()
    assert.equal(await page.getByText('Đăng ký nhân viên',{exact:true}).count(),0)
    assert.equal(await page.getByText('Cập nhật ảnh',{exact:true}).count(),0)
    assert.equal(await page.locator('.attendance-button').count(),0)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    await page.goto(new URL('/danh_sach_nhan_su',url).href)
    await page.getByText('Cần cập nhật khuôn mặt',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).pathname,'/cham_cong')
    await page.getByRole('button',{name:'Khóa phiên truy cập',exact:true}).click()
    await page.getByRole('heading',{name:'Truy cập trạm chấm công'}).waitFor()
  } finally { await browser.close() }
})

test('admin replaces legacy face templates through PUT with explicit consent', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await browser.newPage()
    let updated = false
    await page.route('**/api/session', route => route.fulfill({ json: { role: 'admin', authentication_required: false, can_enroll_locally: true } }))
    await page.route('**/api/employees', route => route.fulfill({ json: [{ ...employee, requires_reenrollment: true }] }))
    await page.route('**/api/employees/emp_001/face', route => {
      assert.equal(route.request().method(), 'PUT')
      assert.match(route.request().postDataBuffer().toString(), /name="consent"\r\n\r\ntrue/)
      updated = true
      return route.fulfill({ json: { employee_id: 'emp_001', name: employee.name, template_count: 1 } })
    })
    await page.goto(new URL('/danh_sach_nhan_su',url).href)
    await page.getByRole('button',{name:'Cập nhật ảnh',exact:true}).click()
    assert.equal(await page.getByLabel('Họ và tên', { exact: true }).inputValue(), employee.name)
    assert.equal(await page.getByLabel('Họ và tên', { exact: true }).getAttribute('readonly'), '')
    await page.getByRole('button', { name: 'Tải ảnh lên', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS1sAAAAASUVORK5CYII=', 'base64') })
    await page.getByRole('checkbox').focus()
    await page.keyboard.press('Space')
    await page.getByRole('button', { name: 'Lưu nhân viên', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'Đăng ký thành công' }).waitFor()
    assert.equal(updated, true)
  } finally { await browser.close() }
})
