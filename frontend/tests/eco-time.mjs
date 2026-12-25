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
      const staff={employee_id:'legacy',name:'Sample',work_units:2.5,late_minutes:7,early_leave_minutes:0,leave_days:null}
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
    await button('Sample').click()
    await page.getByText('Chưa liên kết nhân sự ECO.',{exact:false}).waitFor()
    assert.equal(await page.locator('#approve-time').count(),0)
    await page.keyboard.press('Escape')
    await button('Linked').click()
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
