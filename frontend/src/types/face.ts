export interface EmployeeCreated {
  employee_id: string
  name: string
  image_filename: string
  template_count: number
}

export interface EmployeeAttendance {
  overtime_allowed_from?: string | null
  eco_code?: string
  employee_id: string
  name: string
  is_arrive: boolean
  arrived_at: string | null
  departed_at: string | null
  overtime_start?: string | null
  overtime_end?: string | null
  requires_reenrollment?: boolean
}

export type PunchAction = 'in' | 'out' | 'ot_in' | 'ot_out'

export interface Schedule {
  effective_from: string
  workday_start: string
  workday_end: string
  break_start: string | null
  break_end: string | null
  saturday_start: string | null
  saturday_end: string | null
}

export interface AttendanceRecord {
  attendance_date: string
  employee_id: string
  name: string
  arrived_at: string
  departed_at: string | null
  overtime_start?: string | null
  overtime_end?: string | null
  shift_start?: string | null
  shift_end?: string | null
  overtime_minutes?: number
  late_minutes?: number | null
  early_leave_minutes?: number | null
  work_units?: number | null
  status: 'working' | 'completed'
}

export interface AttendanceRecords {
  start: string
  end: string
  truncated: boolean
  records: AttendanceRecord[]
}

export type RecognitionMode = 'multi' | 'nearest'

export interface IdentifyStatus {
  has_employees: boolean
  has_compatible_employees: boolean
  recognition_mode?: RecognitionMode
  max_identify_faces?: number
}

export type BatchFaceStatus = 'identified' | 'unmatched' | 'spoof' | 'quality_failed' | 'ignored'

export interface BatchRecognizedFace {
  employee_id: string | null
  name: string
  distance: number | null
  location: FaceLocation
  status: BatchFaceStatus
  issue?: string | null
}

export interface IdentifiedPerson {
  employee: EmployeeAttendance
  session_token: string
  expires_at: string
  distance: number
  location: FaceLocation
}

export interface BatchIdentifyResponse {
  mode: RecognitionMode
  status: 'identified' | 'unmatched' | 'spoof_detected' | 'no_face'
  faces: BatchRecognizedFace[]
  identified: IdentifiedPerson[]
  total_detected: number
}

export interface BatchPunchItemPayload {
  session_token: string
  request_id: string
}

export interface BatchPunchItemResult {
  employee_id: string | null
  name: string | null
  request_id: string
  status: 'confirmed' | 'skipped' | 'failed'
  action: PunchAction | null
  replayed: boolean
  attendance: EmployeeAttendance | null
  code: string | null
  detail: string | null
}

export interface BatchPunchResponse {
  action: PunchAction
  results: BatchPunchItemResult[]
  succeeded_count: number
  skipped_count: number
  failed_count: number
}

export interface RecognizedQueueItem {
  employeeId: string
  employee: EmployeeAttendance
  sessionToken: string
  expiresAt: string
  thumbnail: string | null
  distance: number
  detectedAt: number
  checked: boolean
  lastPunch?: {
    status: 'confirmed' | 'skipped' | 'failed'
    action: PunchAction
    message: string
    at: number
  }
}

export interface IdentifyResponse {
  status: 'identified' | 'unmatched'
  faces: RecognizedFace[]
  employee: EmployeeAttendance | null
  session_token: string | null
  expires_at: string | null
}

export interface PersonalSession {
  token: string
  employee: EmployeeAttendance
  expiresAt: string
}

export interface PersonalSessionProfile {
  employee: EmployeeAttendance
  expires_at: string
}

export interface FaceLocation {
  top: number
  right: number
  bottom: number
  left: number
}

export interface RecognizedFace {
  employee_id: string | null
  name: string
  distance: number | null
  location: FaceLocation
}

export interface RecognitionResponse {
  faces: RecognizedFace[]
  attendance_updated: string[]
  attendance: EmployeeAttendance[]
  request_id: string
  status: 'confirmed' | 'unmatched'
  action: PunchAction | null
  replayed: boolean
}

export type RequestStatus = RecognitionResponse | { request_id: string; status: 'pending' | 'abandoned' | 'not_found' }
export interface Session {
  monitoring?: boolean
  role: 'admin' | 'kiosk'
  authentication_required: boolean
  can_enroll_locally?: boolean
  can_sync_faces?: boolean
}

export type GalleryEmployee = Pick<EmployeeAttendance, 'employee_id' | 'name' | 'eco_code' | 'requires_reenrollment'>
export interface GalleryStatus {
  synced_at: string
  ready_count: number
  employees: GalleryEmployee[]
}

export type CameraState =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'permission-denied'
  | 'unavailable'

export type RecognitionState =
  | 'idle'
  | 'recognizing'
  | 'recognized'
  | 'unknown'
  | 'no-face'
  | 'spoof-detected'
  | 'backend-error'

export type MonthlySummaryMetricKey = 'work_units' | 'late_hours' | 'absent_days'

export interface TimeReview {
  id: number
  work_days: number
  overtime_hours: number
  late_minutes: number
  early_leave_minutes: number
  leave_days: number
  note: string
  approved: boolean
}

export interface MonthlyTimesheet {
  month: string
  employees: {
    employee_id: string
    eco_code?: string
    review?: TimeReview | null
    name: string
    work_units: number
    overtime_minutes?: number
    open_overtime?: number
    late_minutes: number
    early_leave_minutes: number
    leave_days: number | null
  }[]
}

export interface EmployeeTimesheet {
  month: string
  days: (Omit<AttendanceRecord, 'employee_id' | 'name' | 'status'> & {
    late_minutes: number | null
    early_leave_minutes: number | null
    work_units: number | null
  })[]
}

export interface PersonalMonthlyMetric {
  key: MonthlySummaryMetricKey
  label: string
  value: string | null
  unit?: string
  detail: string
  status: 'pending_rules' | 'ready'
  badgeText: string
  badgeType: 'gray' | 'cool-gray' | 'warm-gray' | 'red'
}

export interface PersonalMonthlySummaryResponse {
  month: string
  start: string
  end: string
  workday_start: string
  workday_end: string
  saturday_start: string
  saturday_end: string
  overtime_minutes?: number
  open_overtime?: number
  recorded_days: number
  completed_days: number
  incomplete_days: number
  sunday_recorded_days: number
  work_units: number
  full_workdays: number
  half_workdays: number
  late_days: number
  late_minutes: number
  late_seconds: number
  early_leave_days: number
  early_leave_minutes: number
  unrecorded_workdays: number
  evaluated_workdays: number
  evaluation_start: string | null
  evaluation_end: string | null
  employee_created_date: string | null
  today_pending_cutoff: boolean
  truncated: boolean
}
