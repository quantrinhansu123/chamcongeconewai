import type { EmployeeAttendance, PunchAction } from '../types/face'

export const punchLabel = { in: 'giờ vào', out: 'giờ ra', ot_in: 'giờ bắt đầu tăng ca', ot_out: 'giờ kết thúc tăng ca' }
export const punchTime = (e: EmployeeAttendance, action: PunchAction) =>
  ({ in: e.arrived_at, out: e.departed_at, ot_in: e.overtime_start, ot_out: e.overtime_end })[action] ?? null

export function nextPunch(e: EmployeeAttendance): PunchAction | null {
  if (!e.is_arrive) return 'in'
  if (!e.departed_at) return 'out'
  if (!e.overtime_start) return 'ot_in'
  return e.overtime_end ? null : 'ot_out'
}

export function overtimeText(row: Pick<EmployeeAttendance, 'overtime_start' | 'overtime_end'> & { overtime_minutes?: number }) {
  if (!row.overtime_start) return '—'
  const time = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })
  const start = time.format(new Date(row.overtime_start))
  return row.overtime_end
    ? `${start}–${time.format(new Date(row.overtime_end))} · ${row.overtime_minutes ?? 0} phút`
    : `${start} · Thiếu giờ kết thúc`
}

// A missing cutoff means the station still talks to an older API or needs to identify again.
export function canStartOvertime(employee: EmployeeAttendance, now: number) {
  return !!employee.overtime_allowed_from && now >= Date.parse(employee.overtime_allowed_from)
}
