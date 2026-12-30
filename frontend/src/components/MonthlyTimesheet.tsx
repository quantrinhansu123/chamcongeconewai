import { ScheduleEditor } from './ScheduleEditor'
import { overtimeText } from '../utils/punch'
import { useEffect, useRef, useState } from 'react'
import {
  Button, InlineNotification, TextInput, Modal, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow,
} from '@carbon/react'
import { ApiError, getEmployeeTimesheet, getMonthlyTimesheet, saveReview } from '../services/api'
import type { EmployeeTimesheet, MonthlyTimesheet as Timesheet } from '../types/face'
import { currentMonthKey, formatLateHoursFromMinutes, formatMonthLabel, formatWorkUnitsVi, listSelectableMonths, ZONE } from '../utils/monthlySummary'

const punchTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const formatMinutes = (minutes: number | null) => minutes === null ? '—' : `${minutes} phút`

function TimesheetDetail({ employeeId, month }: { employeeId: string; month: string }) {
  const [detail, setDetail] = useState<EmployeeTimesheet>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer: number | undefined
    const load = async (canRetry: boolean) => {
      try {
        const result = await getEmployeeTimesheet(employeeId, month, controller.signal)
        if (!controller.signal.aborted) setDetail(result)
      } catch (err) {
        if (controller.signal.aborted) return
        const temporary = err instanceof ApiError && [502, 503, 504].includes(err.status)
        if (temporary && canRetry) {
          retryTimer = window.setTimeout(() => void load(false), 1000)
          return
        }
        setError(temporary ? 'Máy chủ tạm thời chưa phản hồi. Vui lòng thử lại.'
          : err instanceof Error ? err.message : 'Vui lòng thử lại.')
      }
    }
    void load(true)
    return () => {
      controller.abort()
      window.clearTimeout(retryTimer)
    }
  }, [employeeId, month, retry])

  if (error) return (
    <div className="personal-summary-error">
      <InlineNotification kind="error" title="Không tải được chi tiết công" subtitle={error} hideCloseButton lowContrast />
      <Button kind="tertiary" size="sm" type="button" onClick={() => {
        setError('')
        setRetry(value => value + 1)
      }}>Thử lại</Button>
    </div>
  )
  if (!detail) return <p role="status" className="records-note">Đang tải chi tiết công…</p>
  if (!detail.days.length) return <p className="records-note">Nhân viên chưa có lượt chấm công trong tháng này.</p>

  return (
    <TableContainer className="personal-records-table" role="region" aria-label="Chi tiết chấm công" tabIndex={0}>
      <Table aria-label="Chấm công từng ngày">
        <TableHead>
          <TableRow>
            {['Ngày', 'Giờ vào', 'Giờ ra', 'Ca làm', 'Tăng ca', 'Đi muộn', 'Về sớm', 'Số công'].map(label =>
              <TableHeader key={label}>{label}</TableHeader>,
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {detail.days.map(day => (
            <TableRow key={day.attendance_date}>
              <TableCell><time dateTime={day.attendance_date}>{day.attendance_date.split('-').reverse().join('/')}</time></TableCell>
              <TableCell>{punchTime.format(new Date(day.arrived_at))}</TableCell>
              <TableCell>{day.departed_at ? punchTime.format(new Date(day.departed_at)) : '—'}</TableCell>
              <TableCell>{day.shift_start ? `${day.shift_start}–${day.shift_end}` : 'Ngày nghỉ'}</TableCell>
              <TableCell>{overtimeText(day)}</TableCell>
              <TableCell>{formatMinutes(day.late_minutes)}</TableCell>
              <TableCell>{formatMinutes(day.early_leave_minutes)}</TableCell>
              <TableCell>{day.work_units === null ? '—' : formatWorkUnitsVi(day.work_units)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

type Employee = Timesheet['employees'][number]
const autoHours = (row: Employee) => Number(((row.overtime_minutes ?? 0) / 60).toFixed(2))
const reviewFields = [
  ['work_days','Số công'], ['overtime_hours','Tăng ca (giờ)'], ['late_minutes','Đi muộn (phút)'],
  ['early_leave_minutes','Về sớm (phút)'], ['leave_days','Nghỉ phép (ngày)'],
] as const

function ReviewEditor({row, month, onSaved}: {row:Employee; month:string; onSaved:()=>void}) {
  const prev = row.review
  const [values,setValues] = useState({
    work_days: String(prev?.work_days ?? Number(row.work_units.toFixed(2))),
    overtime_hours: String(prev?.overtime_hours ?? autoHours(row)),
    late_minutes: String(prev?.late_minutes ?? row.late_minutes),
    early_leave_minutes: String(prev?.early_leave_minutes ?? row.early_leave_minutes),
    leave_days: String(prev?.leave_days ?? row.leave_days ?? 0),
    note: prev?.note ?? '',
  })
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  async function save(approved:boolean) {
    if (busy || (approved && !window.confirm(`Duyệt ${values.work_days} công và ${values.overtime_hours} giờ tăng ca của ${row.name} (${row.eco_code}) tháng ${month} để tính lương ECO?`))) return
    setBusy(true)
    setError('')
    try {
      await saveReview(row.employee_id,month,{
        approved, revision:prev?.id ?? 0, work_days:Number(values.work_days), overtime_hours:Number(values.overtime_hours),
        late_minutes:Number(values.late_minutes), early_leave_minutes:Number(values.early_leave_minutes),
        leave_days:Number(values.leave_days), note:values.note,
      })
      onSaved()
    } catch(e) { setError(e instanceof Error ? e.message : 'Không lưu được bảng công.') }
    finally { setBusy(false) }
  }
  if (!row.eco_code) return <p className="records-note">Chưa liên kết nhân sự ECO. Quản lý cần đối chiếu mã chấm công trong hồ sơ nhân sự.</p>
  return <form className="eco-review" onSubmit={e=>{e.preventDefault(); void save((e.nativeEvent as SubmitEvent).submitter?.id === 'approve-time')}}>
    <p>Ghi nhận gốc · {formatWorkUnitsVi(row.work_units)} công · Muộn {row.late_minutes} phút · Sớm {row.early_leave_minutes} phút · Tăng ca {row.overtime_minutes ?? 0} phút</p>
    {!!row.open_overtime && <InlineNotification kind="warning" title={`${row.open_overtime} ngày thiếu giờ kết thúc tăng ca, chưa cộng giờ`} lowContrast hideCloseButton />}
    {prev && <Button type="button" kind="ghost" size="sm" onClick={() => setValues({
      ...values, work_days: row.work_units.toFixed(2), overtime_hours: String(autoHours(row)),
      late_minutes: String(row.late_minutes), early_leave_minutes: String(row.early_leave_minutes),
    })}>Lấy lại số liệu chấm công gốc</Button>}
    <div>{reviewFields.map(([key,label])=><TextInput key={key} id={'time-'+key} type="number" labelText={label}
      min={0} max={key.endsWith('minutes') ? 44640 : key === 'overtime_hours' ? 744 : 31}
      step={key.endsWith('minutes') ? 1 : 0.01} value={values[key]} required disabled={busy}
      onChange={e=>setValues({...values,[key]:e.target.value})} />)}</div>
    <TextInput id="time-note" labelText="Ghi chú điều chỉnh" maxLength={500} value={values.note} onChange={e=>setValues({...values,note:e.target.value})}/>
    <p>Bản nháp giữ nguyên lương hiện tại. Khi duyệt, ECO lấy số công và giờ tăng ca mới nhất, giữ các điều chỉnh lương đã nhập.</p>
    {error && <InlineNotification kind="error" title={error} hideCloseButton lowContrast />}
    <div><Button size="sm" kind="secondary" type="submit" disabled={busy}>Lưu nháp</Button>
      <Button size="sm" id="approve-time" type="submit" disabled={busy}>Duyệt và chuyển sang ECO</Button></div>
  </form>
}

export function MonthlyTimesheet() {
  const [reload,setReload] = useState(0)
  const [currentMonth] = useState(currentMonthKey)
  const [month, setMonth] = useState(currentMonth)
  const [employee, setEmployee] = useState<Timesheet['employees'][number] | null>(null)
  const [schedule, setSchedule] = useState(false)
  const [notice, setNotice] = useState('')
  const launcherRef = useRef<HTMLButtonElement | null>(null)
  const [result, setResult] = useState<{ month: string; data?: Timesheet; error?: string } | null>(null)
  const months = listSelectableMonths(currentMonth)

  useEffect(() => {
    const controller = new AbortController()
    void getMonthlyTimesheet(month, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ month, data })
    }).catch(error => {
      if (!controller.signal.aborted) {
        setResult({ month, error: error instanceof Error ? error.message : 'Vui lòng thử lại.' })
      }
    })
    return () => controller.abort()
  }, [month,reload])

  const selected = result?.month === month ? result : null
  const rows = selected?.data?.employees

  return (
    <section className="panel" aria-labelledby="timesheet-title" onKeyDownCapture={event => {
      if (employee && event.key === 'Escape') {
        event.stopPropagation()
        setEmployee(null)
      }
    }}>
      <div className="panel-header">
        <div>
          <h2 id="timesheet-title">Bảng công theo tháng</h2>
          <p>Chọn tên để duyệt công hoặc chọn Giờ làm việc để cài ca cho từng người.</p>
        </div>
        <Select id="timesheet-month" labelText="Chọn tháng" value={month} onChange={event => setMonth(event.target.value)}>
          {months.map(option => <SelectItem key={option.value} value={option.value} text={option.label} />)}
        </Select>
      </div>
      <div aria-live="polite">
        {notice && <InlineNotification kind="success" title={notice} lowContrast onCloseButtonClick={() => setNotice('')} />}
        {!selected ? <p className="records-note">Đang tải bảng công…</p> : null}
        {rows?.length === 0 ? <p className="records-note records-empty">Chưa có nhân viên.</p> : null}
      </div>
      {selected?.error ? (
        <InlineNotification kind="error" title="Không tải được bảng công" subtitle={selected.error} hideCloseButton lowContrast />
      ) : null}
      {rows?.length ? (
        <TableContainer className="records-table" role="region" aria-labelledby="timesheet-title" tabIndex={0}>
          <Table aria-label="Bảng công theo tháng">
            <TableHead>
              <TableRow>
                <TableHeader>Mã NV</TableHeader>
                <TableHeader>Họ và tên</TableHeader>
                <TableHeader>Giờ làm việc</TableHeader>
                <TableHeader>Số công</TableHeader>
                <TableHeader>Số giờ đi muộn</TableHeader>
                <TableHeader>Số giờ về sớm</TableHeader>
                <TableHeader>Số phép</TableHeader>
                <TableHeader>Tăng ca (giờ)</TableHeader>
                <TableHeader>Duyệt công</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(row => (
                <TableRow key={row.employee_id}>
                  <TableCell data-label="Mã NV">{row.eco_code ?? row.employee_id}</TableCell>
                  <TableCell data-label="Họ và tên">
                    <Button kind="ghost" size="sm" type="button" aria-haspopup="dialog" onClick={event => {
                      launcherRef.current = event.currentTarget
                      setSchedule(false)
                      setEmployee(row)
                    }}>{row.name}</Button>
                  </TableCell>
                  <TableCell data-label="Giờ làm việc">
                    <Button kind="ghost" size="sm" type="button" aria-haspopup="dialog"
                      aria-label={`Giờ làm việc của ${row.name}`} onClick={event => {
                        launcherRef.current = event.currentTarget
                        setNotice('')
                        setSchedule(true)
                        setEmployee(row)
                      }}>Giờ làm việc</Button>
                  </TableCell>
                  <TableCell data-label="Số công">{formatWorkUnitsVi(row.review?.work_days ?? row.work_units)}</TableCell>
                  <TableCell data-label="Số giờ đi muộn">{formatLateHoursFromMinutes(row.review?.late_minutes ?? row.late_minutes)}</TableCell>
                  <TableCell data-label="Số giờ về sớm">{formatLateHoursFromMinutes(row.review?.early_leave_minutes ?? row.early_leave_minutes)}</TableCell>
                  <TableCell data-label="Số phép">{row.review ? formatWorkUnitsVi(row.review.leave_days) : row.leave_days === null ? '—' : formatWorkUnitsVi(row.leave_days)}</TableCell>
                  <TableCell data-label="Tăng ca (giờ)">{row.review?.overtime_hours ?? autoHours(row)}
                    {!!row.open_overtime && <div>Thiếu giờ kết thúc ({row.open_overtime})</div>}
                    {row.review && row.review.overtime_hours !== autoHours(row) && <div>Gốc {autoHours(row)} giờ</div>}
                  </TableCell>
                  <TableCell data-label="Duyệt công">{!row.eco_code ? 'Chưa liên kết' : row.review?.approved ? 'Đã duyệt' : row.review ? 'Bản nháp' : 'Chờ duyệt'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
      <Modal
        open={employee !== null}
        passiveModal
        size="lg"
        modalHeading={schedule ? `Giờ làm việc · ${employee?.name ?? ''}` : employee?.name}
        modalLabel={employee ? `${employee.employee_id} · ${formatMonthLabel(month)}` : undefined}
        closeButtonLabel="Đóng"
        launcherButtonRef={launcherRef}
        onRequestClose={() => setEmployee(null)}
      >
        {employee && schedule && <ScheduleEditor key={employee.employee_id} id={employee.employee_id} onSaved={() => {
          setNotice(`Đã lưu giờ làm việc của ${employee.name}.`)
          setEmployee(null)
          setResult(null)
          setReload(value => value + 1)
        }} />}
        {employee && !schedule && <ReviewEditor row={employee} key={employee.employee_id} month={month} onSaved={()=>{
          setEmployee(null)
          setResult(null)
          setReload(v=>v+1)
        }}/>}
        {employee && !schedule ? <TimesheetDetail key={`${employee.employee_id}:${month}`} employeeId={employee.employee_id} month={month} /> : null}
      </Modal>
    </section>
  )
}
