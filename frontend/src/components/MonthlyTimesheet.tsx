import { useEffect, useRef, useState } from 'react'
import {
  Button, InlineNotification, Modal, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow,
} from '@carbon/react'
import { ApiError, getEmployeeTimesheet, getMonthlyTimesheet } from '../services/api'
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
            {['Ngày', 'Giờ vào', 'Giờ ra', 'Đi muộn', 'Về sớm', 'Số công'].map(label =>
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

export function MonthlyTimesheet() {
  const [currentMonth] = useState(currentMonthKey)
  const [month, setMonth] = useState(currentMonth)
  const [employee, setEmployee] = useState<Timesheet['employees'][number] | null>(null)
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
  }, [month])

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
          <p>Số phép hiển thị “—” khi chưa có dữ liệu phép.</p>
        </div>
        <Select id="timesheet-month" labelText="Chọn tháng" value={month} onChange={event => setMonth(event.target.value)}>
          {months.map(option => <SelectItem key={option.value} value={option.value} text={option.label} />)}
        </Select>
      </div>
      <div aria-live="polite">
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
                <TableHeader>Số công</TableHeader>
                <TableHeader>Số giờ đi muộn</TableHeader>
                <TableHeader>Số giờ về sớm</TableHeader>
                <TableHeader>Số phép</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(row => (
                <TableRow key={row.employee_id}>
                  <TableCell data-label="Mã NV">{row.employee_id}</TableCell>
                  <TableCell data-label="Họ và tên">
                    <Button kind="ghost" size="sm" type="button" aria-haspopup="dialog" onClick={event => {
                      launcherRef.current = event.currentTarget
                      setEmployee(row)
                    }}>{row.name}</Button>
                  </TableCell>
                  <TableCell data-label="Số công">{formatWorkUnitsVi(row.work_units)}</TableCell>
                  <TableCell data-label="Số giờ đi muộn">{formatLateHoursFromMinutes(row.late_minutes)}</TableCell>
                  <TableCell data-label="Số giờ về sớm">{formatLateHoursFromMinutes(row.early_leave_minutes)}</TableCell>
                  <TableCell data-label="Số phép">{row.leave_days === null ? '—' : formatWorkUnitsVi(row.leave_days)}</TableCell>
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
        modalHeading={employee?.name}
        modalLabel={employee ? `${employee.employee_id} · ${formatMonthLabel(month)}` : undefined}
        closeButtonLabel="Đóng"
        launcherButtonRef={launcherRef}
        onRequestClose={() => setEmployee(null)}
      >
        {employee ? <TimesheetDetail key={`${employee.employee_id}:${month}`} employeeId={employee.employee_id} month={month} /> : null}
      </Modal>
    </section>
  )
}
