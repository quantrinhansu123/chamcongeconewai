import type {
  AttendanceRecords, BatchIdentifyResponse, BatchPunchItemPayload, BatchPunchResponse,
  EmployeeAttendance, EmployeeCreated, EmployeeTimesheet, GalleryStatus, IdentifyResponse, IdentifyStatus, MonthlyTimesheet,
  PersonalMonthlySummaryResponse, PersonalSessionProfile, PunchAction, RecognitionResponse, RequestStatus, Session, Schedule,
} from '../types/face'
import type { EnrollmentValidation, PoseId, QualityPolicy } from '../enrollment/types'

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
const KEY = 'attendly.access-key'
const DEVICE = 'eco.station'
export const getAccessKey = () => sessionStorage.getItem(KEY) || localStorage.getItem(DEVICE) || ''
export function clearExpiredKey() {
  if (sessionStorage.getItem(KEY)) sessionStorage.removeItem(KEY)
  else localStorage.removeItem(DEVICE)
}
export const setAccessKey = (key: string) => key ? sessionStorage.setItem(KEY, key) : sessionStorage.removeItem(KEY)

export class ApiError extends Error {
  status: number
  code: string
  imageIndex: number | null
  constructor(message: string, status: number, code = '', imageIndex: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.imageIndex = imageIndex
  }
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
  // Supported by older Safari even when AbortSignal.any and .timeout are absent.
  const controller = new AbortController()
  const caller = options.signal
  const cancel = () => controller.abort()
  if (caller?.aborted) cancel()
  else caller?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, timeoutMs)
  try {
    return await sendRequest<T>(path, options, controller.signal)
  } catch (error) {
    if (caller?.aborted) throw new DOMException('Đã hủy yêu cầu.', 'AbortError')
    if (controller.signal.aborted) {
      throw new ApiError('Máy chủ phản hồi chậm. Kiểm tra kết nối rồi thử lại.', 0, 'timeout')
    }
    throw error
  } finally {
    clearTimeout(timer)
    caller?.removeEventListener('abort', cancel)
  }
}

async function sendRequest<T>(path: string, options: RequestInit, signal: AbortSignal): Promise<T> {
  const headers = new Headers(options.headers)
  const key = getAccessKey()
  if (key && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${key}`)
  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, { ...options, headers, signal, cache: 'no-store' })
  } catch {
    throw new ApiError('Không kết nối được máy chủ chấm công. Kiểm tra kết nối.', 0, 'network')
  }
  if (!response.ok) {
    let message = `Yêu cầu thất bại (mã ${response.status}).`
    let code = ''
    let imageIndex: number | null = null
    try {
      const body = await response.json() as { detail?: unknown; code?: string; image_index?: number }
      if (typeof body.detail === 'string') message = body.detail
      code = body.code ?? ''
      if (Number.isInteger(body.image_index) && body.image_index! >= 0 && body.image_index! < 5) imageIndex = body.image_index!
    } catch { /* Keep the HTTP fallback for non-JSON proxy errors. */ }
    if (response.status === 401 && path !== '/api/session') {
      window.dispatchEvent(new Event(
        code === 'personal_session_expired' ? 'attendly:personal-session-expired' : 'attendly:authentication-required',
      ))
    } else if (response.status === 403 && code === 'admin_required') {
      window.dispatchEvent(new Event('attendly:admin-required'))
    }
    throw new ApiError(message, response.status, code, imageIndex)
  }
  return response.json() as Promise<T>
}

export const getSession = (signal?: AbortSignal, accessKey?: string) =>
  request<Session>('/api/session', {
    signal,
    headers: accessKey ? { Authorization: `Bearer ${accessKey}` } : undefined,
  })
export const getIdentifyStatus = (signal?: AbortSignal) => request<IdentifyStatus>('/api/identify/status', { signal })
export const getEnrollmentPolicy = (signal?: AbortSignal) => request<QualityPolicy>('/api/enrollment/policy', { signal })
export const getEmployees = (signal?: AbortSignal) => request<EmployeeAttendance[]>('/api/employees', { signal })
export const getGallery = (signal: AbortSignal) => request<GalleryStatus>('/api/gallery', { signal })
export const syncGallery = (signal: AbortSignal) =>
  request<GalleryStatus>('/api/gallery/sync', { method: 'POST', signal }, 60_000)
export const getAttendanceRecords = (start: string, end: string, signal?: AbortSignal) =>
  request<AttendanceRecords>(`/api/attendance/records?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`, { signal })
export const getMonthlyTimesheet = (month: string, signal?: AbortSignal) =>
  request<MonthlyTimesheet>(`/api/attendance/timesheet?month=${encodeURIComponent(month)}`, { signal })
export const getEmployeeTimesheet = (employeeId: string, month: string, signal?: AbortSignal) => {
  const query = new URLSearchParams({ employee_id: employeeId, month })
  return request<EmployeeTimesheet>(`/api/attendance/timesheet/employee?${query}`, { signal })
}
export const getRequestStatus = (id: string, signal?: AbortSignal) => request<RequestStatus>(`/api/recognition-requests/${encodeURIComponent(id)}`, { signal })

const personalHeaders = (token: string) => ({ 'X-Employee-Session': token })

export function identifyFace(image: Blob, signal?: AbortSignal): Promise<IdentifyResponse> {
  const body = new FormData()
  body.append('image', image, 'camera-frame.jpg')
  return request<IdentifyResponse>('/api/identify', { method: 'POST', body, signal })
}

export function identifyFacesBatch(image: Blob, signal?: AbortSignal): Promise<BatchIdentifyResponse> {
  const body = new FormData()
  body.append('image', image, 'camera-frame.jpg')
  return request<BatchIdentifyResponse>('/api/identify/batch', { method: 'POST', body, signal }, 20_000)
}

export const submitBatchPunch = (
  action: PunchAction,
  items: BatchPunchItemPayload[],
  signal?: AbortSignal,
): Promise<BatchPunchResponse> =>
  request<BatchPunchResponse>('/api/me/punch/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, items }),
    signal,
  }, 20_000)

export const getPersonalProfile = (token: string, signal?: AbortSignal) =>
  request<PersonalSessionProfile>('/api/me', { headers: personalHeaders(token), signal })

export const getPersonalAttendanceRecords = (token: string, start: string, end: string, signal?: AbortSignal) =>
  request<AttendanceRecords>(
    `/api/me/attendance/records?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
    { headers: personalHeaders(token), signal },
  )

export const getPersonalAttendanceSummary = (token: string, month: string, signal?: AbortSignal) =>
  request<PersonalMonthlySummaryResponse>(
    `/api/me/attendance/summary?month=${encodeURIComponent(month)}`,
    { headers: personalHeaders(token), signal },
  )

export const submitPersonalPunch = (token: string, requestId: string, action: PunchAction, signal?: AbortSignal) =>
  request<RecognitionResponse>('/api/me/punch', {
    method: 'POST',
    headers: { ...personalHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: requestId, action }),
    signal,
  })

export const getPersonalRequestStatus = (token: string, id: string, signal?: AbortSignal) =>
  request<RequestStatus>(`/api/me/punch-requests/${encodeURIComponent(id)}`, {
    headers: personalHeaders(token),
    signal,
  })

export const logoutPersonalSession = (token: string) =>
  request<{ status: 'logged_out' }>('/api/me/logout', { method: 'POST', headers: personalHeaders(token) }).catch(() => undefined)

export function validateEnrollmentPhoto(image: File, pose: PoseId, signal: AbortSignal, reference?: File) {
  const body = new FormData()
  body.append('consent', 'true')
  body.append('pose', pose)
  body.append('image', image)
  if (reference) body.append('reference', reference)
  return request<EnrollmentValidation>('/api/enrollment/validate', { method: 'POST', body, signal }, 10_000)
}

export function enrollEmployee(name: string, images: File[], employeeId?: string, signal?: AbortSignal, poses?: readonly string[], employeeCode?: string): Promise<EmployeeCreated> {
  const body = new FormData()
  body.append('name', name)
  if (employeeCode) body.append('employee_code', employeeCode)
  body.append('consent', 'true')
  body.append('capture_mode', poses ? 'guided' : 'upload')
  if (poses) body.append('pose_labels', JSON.stringify(poses))
  images.forEach(image => body.append('image', image))
  return request<EmployeeCreated>(employeeId ? `/api/employees/${encodeURIComponent(employeeId)}/face` : '/api/employees', {
    method: employeeId ? 'PUT' : 'POST', body, signal,
  }, 60_000)
}

export function recognizeFrame(image: Blob, requestId: string, action: PunchAction, signal?: AbortSignal): Promise<RecognitionResponse> {
  const body = new FormData()
  body.append('image', image, 'camera-frame.jpg')
  body.append('request_id', requestId)
  body.append('action', action)
  return request<RecognitionResponse>('/api/recognize', { method: 'POST', body, signal })
}

export type Station = { id: number; label: string; created_at: string }
const jsonPost = (data: unknown) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})
export const listStations = () => request<Station[]>('/api/stations')
export async function registerStation(label: string) {
  const device = await request<{token:string; id:number}>('/api/stations', jsonPost({label}))
  localStorage.setItem(DEVICE, device.token)
  localStorage.setItem(DEVICE + '.id', String(device.id))
}
export async function revokeStation(id: number) {
  await request(`/api/stations/${id}/revoke`, { method:'POST' })
  if (localStorage.getItem(DEVICE + '.id') === String(id)) {
    localStorage.removeItem(DEVICE)
    localStorage.removeItem(DEVICE + '.id')
  }
}
export const currentStation = () => localStorage.getItem(DEVICE) && localStorage.getItem(DEVICE + '.id')
export const saveReview = (employee: string, month: string, data: Omit<import('../types/face').TimeReview,'id'> & {revision:number}) =>
  request(`/api/attendance/timesheet/review?employee_id=${encodeURIComponent(employee)}&month=${month}`, jsonPost(data))

const scheduleUrl = (id: string) => `/api/attendance/schedule?employee_id=${encodeURIComponent(id)}`
export const getSchedules = (id: string, signal: AbortSignal) =>
  request<{ defaults: Omit<Schedule, 'effective_from'>; history: Schedule[] }>(scheduleUrl(id), { signal })
export const saveSchedule = (id: string, schedule: Schedule) =>
  request<Schedule>(scheduleUrl(id), jsonPost(schedule))

export type ClockHealth = {
  requests: number; matches: number; recognitions: number; busy: number; p95: number | null; mean: number | null
  version: string; started: string; memory_mb: number | null; load: number | null; disk_free: number; disk_percent: number
  stations: Array<{ id: number; label: string; online: boolean; camera: boolean; seen: string | null }>
}
export const getClockHealth = () => request<ClockHealth>('/api/operations')
export const pulseStation = (active: boolean) => request('/api/station/pulse?camera=' + active, { method: 'POST' })
