import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { baseUrl } from './helpers/enrollment.mjs'

test('admin reviews linked staff only, approves one revision and revokes a registered workstation', async () => {
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL})
  try {
    const page=await browser.newPage({viewport:{width:390,height:860}})
    page.on('dialog',dialog=>dialog.accept())
    let review=null
    let stations=[]
    await page.route('**/api/session',route=>route.fulfill({json:{role:'admin',authentication_required:true}}))
    await page.route('**/api/attendance/timesheet?*',route=>{
      const staff={employee_id:'legacy',name:'Sample',work_units:2.5,overtime_minutes:150,late_minutes:7,early_leave_minutes:0,leave_days:null}
      return route.fulfill({json:{employees:[staff,{...staff,employee_id:'NV03',eco_code:'NV03',name:'Linked',review}]}})
    })
    await page.route('**/api/attendance/timesheet/employee?*',route=>route.fulfill({json:{days:[]}}))
    await page.route('**/api/attendance/timesheet/review?*',route=>{
      const data=route.request().postDataJSON()
      assert.equal(new URL(route.request().url()).searchParams.get('employee_id'),'NV03')
      assert.equal(data.revision,review?.id??0)
      assert.equal(data.overtime_hours,1.5)
      assert.equal(data.work_days,2.5)
      review={...data,id:data.revision+1}
      return route.fulfill({json:review})
    })
    await page.goto(new URL('/bang_cong',baseUrl).href)
    const button=name=>page.getByRole('button',{name,exact:true})
    const defaults = {workday_start:'08:00',workday_end:'17:00',break_start:'12:00',break_end:'13:00',saturday_start:'08:00',saturday_end:'12:00'}
    let saved
    await page.route('**/api/attendance/schedule?*',route=>{
      if(route.request().method()==='GET')return route.fulfill({json:{defaults,history:[]}})
      saved=route.request().postDataJSON()
      return route.fulfill({json:saved})
    })
    await button('Giờ làm việc của Linked').focus()
    await page.keyboard.press('Enter')
    await page.locator('#shift-workday_start').fill('07:00')
    await page.locator('#shift-workday_end').fill('16:00')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await button('Lưu giờ làm việc').click()
    await page.getByText('Đã lưu giờ làm việc của Linked.').waitFor()
    assert.equal(saved.workday_start,'07:00')
    assert.equal(saved.workday_end,'16:00')
    await button('Sample').click()
    await page.getByText('Chưa liên kết nhân sự ECO.',{exact:false}).waitFor()
    assert.equal(await page.locator('#approve-time').count(),0)
    await page.keyboard.press('Escape')
    await button('Linked').click()
    assert.equal(await page.locator('#time-overtime_hours').inputValue(),'2.5')
    await page.locator('#time-overtime_hours').fill('1.5')
    await button('Lưu nháp').click()
    await page.getByText('Bản nháp',{exact:true}).waitFor()
    assert.equal(review.approved,false)
    await button('Linked').click()
    await button('Duyệt và chuyển sang ECO').click()
    await page.getByText('Đã duyệt',{exact:true}).waitFor()
    assert.equal(review.id,2)
    await page.route('**/api/employees',route=>route.fulfill({json:[]}))
    await page.route('**/api/stations',route=>{
      if(route.request().method()==='GET')return route.fulfill({json:stations})
      stations=[{id:1,label:route.request().postDataJSON().label,created_at:new Date().toISOString()}]
      return route.fulfill({json:{id:1,token:'station_fixture'}})
    })
    await page.route('**/api/stations/1/revoke',route=>{
      stations=[]
      return route.fulfill({json:{revoked:true}})
    })
    await page.goto(new URL('/danh_sach_nhan_su',baseUrl).href)
    await button('Quản lý trạm chấm công').click()
    await page.locator('#station-name').fill('HCM')
    await button('Đăng ký máy này').click()
    await button('Thu hồi').waitFor()
    assert.equal(await page.evaluate(()=>localStorage.getItem('eco.station')),'station_fixture')
    await button('Thu hồi').click()
    await button('Thu hồi').waitFor({state:'hidden'})
    assert.equal(await page.evaluate(()=>localStorage.getItem('eco.station')),null)
  } finally { await browser.close() }
})

test('ECO personnel is read-only, including old registration bookmarks and older API versions', async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    for (const legacy of [false, true]) {
      const page = await browser.newPage({ viewport: { width: legacy ? 390 : 1366, height: 844 } })
      const writes = []
      const session = { role: 'admin', authentication_required: true }
      if (!legacy) session.can_enroll_locally = false
      await page.route('**/api/**', route => {
        const req = route.request()
        const path = new URL(req.url()).pathname
        if (req.method() !== 'GET' || path.includes('/enrollment/')) writes.push(path)
        if (path === '/api/session') return route.fulfill({ json: session })
        if (path === '/api/employees') return route.fulfill({ json: [
          { employee_id: 'eco_1', eco_code: 'HN999', name: 'Example', requires_reenrollment: true },
          { employee_id: 'eco_2', eco_code: 'HCM999', name: 'Other', requires_reenrollment: false },
        ] })
        return route.fulfill({ json: [] })
      })
      await page.goto(new URL('/dang_ky_nhan_vien', baseUrl).href)
      await page.getByText('Chỉ xem', { exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, '/danh_sach_nhan_su')
      await page.getByText('Đã đăng ký', { exact: true }).waitFor()
      await page.getByLabel('Tìm nhân sự').fill('HN999')
      await page.getByText('1 / 2 nhân sự').waitFor()
      await page.getByRole('button', { name: 'Làm mới' }).click()
      await page.getByText('Cần cập nhật', { exact: true }).waitFor()
      assert.equal(await page.getByText('Other', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Đăng ký nhân viên', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Cập nhật ảnh' }).count(), 0)
      assert.equal(await page.locator('input[type=file], video').count(), 0)
      assert.deepEqual(writes, [])
      await page.close()
    }
  } finally { await browser.close() }
})
