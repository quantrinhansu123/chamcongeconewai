import assert from 'node:assert/strict'

export async function mockIdentification(page, employee) {
  await page.route('**/api/identify/status', route=>route.fulfill({json:{
    has_employees:true,has_compatible_employees:true,recognition_mode:'nearest',max_identify_faces:1,
  }}))
  const location={top:60,left:140,right:340,bottom:270}
  await page.route('**/api/identify/batch', route=>route.fulfill({json:{
    mode:'nearest',status:'identified',total_detected:1,
    faces:[{employee_id:employee.employee_id,name:employee.name,distance:0.1,location,status:'identified',issue:null}],
    identified:[{employee,session_token:'synthetic-personal-session',expires_at:new Date(Date.now()+300000).toISOString(),distance:0.1,location}],
  }}))
  await page.route('**/api/me/attendance/records**', route=>route.fulfill({json:{records:[],truncated:false}}))
  await page.route('**/api/me/attendance/summary**',route=>route.fulfill({status:404,json:{detail:'No summary'}}))
  await page.route('**/api/me/logout',route=>route.fulfill({json:{status:'logged_out'}}))
}
export function personalRequest(route) {
  assert.equal(route.request().headers()['x-employee-session'],'synthetic-personal-session')
  const body=route.request().postDataJSON()
  assert.match(body.request_id,/^[a-f0-9-]{36}$/)
  return body
}
