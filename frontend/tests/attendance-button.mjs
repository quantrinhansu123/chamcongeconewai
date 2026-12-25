import { mockIdentification, personalRequest } from './helpers/personal.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'

test('automatic identification never punches without a click and keeps today’s times on reload', async () => {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    await page.addInitScript(()=>{
      window.cameraControls=[]
      const media=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia=async options=>{
        const stream=await media(options)
        for(const track of stream.getVideoTracks()){
          track.getCapabilities=()=>({focusMode:['continuous'],exposureMode:['continuous']})
          track.applyConstraints=async constraints=>{window.cameraControls.push(constraints);throw new DOMException('Unsupported fake driver','OverconstrainedError')}
        }
        return stream
      }
    })
    const employee = {employee_id:'EMP001',name:'Nguyễn Thị Minh Anh',is_arrive:false,arrived_at:null,departed_at:null}
    await page.route('**/api/session',route=>route.fulfill({json:{role:'admin',authentication_required:false}}))
    await page.route('**/api/employees',route=>route.fulfill({json:[employee]}))
    await mockIdentification(page,employee)
    let requests=0
    let unavailable=true
    await page.route('**/api/me/punch-requests/*',route=>route.fulfill({json:{status:'not_found'}}))
    await page.route('**/api/me/punch',route=>{
      const {action,request_id}=personalRequest(route)
      requests++
      if (unavailable) return route.fulfill({status:503,json:{code:'storage_unavailable',detail:'Máy chủ đang bận.'}})
      if (action==='in') {
        assert.equal(employee.arrived_at,null)
        employee.arrived_at='2026-11-14T01:30:00Z'
        employee.is_arrive=true
      } else {
        assert.equal(action,'out')
        assert.equal(employee.departed_at,null)
        employee.departed_at='2026-11-14T10:30:00Z'
      }
      return route.fulfill({json:{status:'confirmed',action,request_id,replayed:false,faces:[],attendance_updated:['EMP001'],attendance:[employee]}})
    })
    const url=process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
    await page.goto(new URL('/danh_sach_nhan_su',url).href)
    const search=page.getByLabel('Tìm nhân sự',{exact:true})
    await search.fill('missing')
    await page.getByText(employee.name,{exact:true}).waitFor({state:'hidden'})
    await search.fill('emp001')
    await page.getByText(employee.name,{exact:true}).waitFor()
    await page.goto(url)
    const name=page.locator('#personal-name')
    await name.waitFor()
    assert.equal(requests,0)
    const checkIn=page.getByRole('button',{name:'Chấm công vào',exact:true})
    const checkOut=page.getByRole('button',{name:'Chấm công ra',exact:true})
    assert.equal(await checkOut.isDisabled(),true)
    await checkIn.click()
    await page.getByText('Máy chủ đang bận.',{exact:true}).waitFor()
    assert.equal(await page.locator('.attendance-confirmation').count(),0)
    unavailable=false
    await checkIn.click()
    await page.getByText('Đã ghi giờ vào: 08:30:00',{exact:true}).waitFor()
    await page.waitForTimeout(1200)
    assert.equal(requests,2)
    assert.equal(employee.departed_at,null)
    assert.equal(await checkIn.isDisabled(),true)
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:1000})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`overflow at ${width}`)
      assert.equal(await name.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
    }
    await page.reload()
    await checkOut.focus()
    await page.keyboard.press('Enter')
    await page.getByText('Đã ghi giờ ra: 17:30:00',{exact:true}).waitFor()
    assert.equal(await page.locator('.personal-times time').first().innerText(),'08:30:00')
    assert.equal(requests,3)
    assert.equal(await checkOut.isDisabled(),true)
    await page.getByRole('button',{name:'Tạm dừng',exact:true}).click()
    await page.waitForFunction(()=>!document.querySelector('video')?.srcObject)
  } finally {await browser.close()}
})
