import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Button, InlineNotification, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow, Tag, TextInput,
} from '@carbon/react'
import { Renew } from '@carbon/icons-react'
import { ApiError, getEmployees, getGallery, syncGallery } from '../services/api'
import type { GalleryEmployee, GalleryStatus } from '../types/face'

interface PersonnelListProps {
  canSync: boolean
  onReenroll?: (employee: GalleryEmployee) => void
  onRequestAdminLogin?: () => void
}

const localTime = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
})

export function PersonnelList({ canSync, onReenroll, onRequestAdminLogin }: PersonnelListProps) {
  const [employees, setEmployees] = useState<GalleryEmployee[]>([])
  const [gallery, setGallery] = useState<GalleryStatus | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [synced, setSynced] = useState(false)
  const [syncError, setSyncError] = useState('')
  const syncRequest = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [needsAdmin, setNeedsAdmin] = useState(false)
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      setLoading(true)
      setError('')
      setSyncError('')
      setSynced(false)
      setNeedsAdmin(false)
      try {
        const result = canSync ? await getGallery(controller.signal) : null
        const rows = result?.employees ?? await getEmployees(controller.signal)
        if (controller.signal.aborted) return
        setGallery(result)
        setEmployees(rows)
      } catch (err) {
        if (controller.signal.aborted) return
        const adminRequired = err instanceof ApiError && err.status === 403 && err.code === 'admin_required'
        setNeedsAdmin(adminRequired)
        setError(
          adminRequired
            ? 'Cần đăng nhập quản trị để xem danh sách nhân sự.'
            : err instanceof Error
              ? err.message
              : 'Không tải được danh sách nhân sự.',
        )
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
    return () => {
      controller.abort()
      syncRequest.current?.abort()
    }
  }, [reload, canSync])

  async function synchronize() {
    if (!canSync || loading || syncRequest.current) return
    const controller = new AbortController()
    syncRequest.current = controller
    setSyncing(true)
    setSynced(false)
    setSyncError('')
    setError('')
    try {
      const result = await syncGallery(controller.signal)
      if (controller.signal.aborted) return
      setGallery(result)
      setEmployees(result.employees)
      setSynced(true)
    } catch (err) {
      if (!controller.signal.aborted) {
        setSyncError(err instanceof Error ? err.message : 'Vui lòng kiểm tra kết nối và thử lại.')
      }
    } finally {
      syncRequest.current = null
      if (!controller.signal.aborted) setSyncing(false)
    }
  }

  const search = query.trim().toLocaleLowerCase('vi-VN')
  const visible = useMemo(
    () => employees.filter(employee => `${employee.name} ${employee.employee_id} ${employee.eco_code ?? ''}`.toLocaleLowerCase('vi-VN').includes(search)),
    [employees, search],
  )

  return (
    <section className="panel" aria-labelledby="personnel-title">
      <div className="panel-header">
        <div>
          <h2 id="personnel-title">Danh sách nhân sự</h2>
          <p>{onReenroll
            ? 'Toàn bộ nhân viên đã đăng ký khuôn mặt trong hệ thống.'
            : 'Để thêm nhân sự hoặc cập nhật ảnh khuôn mặt, vào Tổng danh sách nhân sự nội bộ trên ECO.'}</p>
        </div>
        <span className="step-pill">{onReenroll ? 'Quyền quản trị' : 'Chỉ xem'}</span>
      </div>

      <form className="personnel-filters" onSubmit={event => {
        event.preventDefault()
        if (!loading && !syncing) setReload(value => value + 1)
      }}>
        <TextInput
          id="personnel-search"
          type="search"
          labelText="Tìm nhân sự"
          placeholder="Nhập tên hoặc mã nhân viên"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <div className="personnel-actions">
          <Button kind={canSync ? 'tertiary' : 'primary'} size="md" type="submit" disabled={loading || syncing}>Làm mới</Button>
          {canSync && <Button kind="primary" size="md" type="button" renderIcon={Renew}
            onClick={synchronize} disabled={loading || syncing}>
            {syncing ? 'Đang đồng bộ…' : 'Đồng bộ khuôn mặt'}
          </Button>}
        </div>
      </form>

      <div role="status" aria-live="polite">
        {gallery && <p className="records-note gallery-status">
          <strong>{gallery.ready_count} / {gallery.employees.length} nhân sự sẵn sàng nhận diện</strong>
          <span>{synced ? 'Đồng bộ thành công' : 'Đồng bộ gần nhất'} · <time dateTime={gallery.synced_at}>
            {localTime.format(new Date(gallery.synced_at))}
          </time></span>
        </p>}
        {syncing && <p className="records-note">Đang đồng bộ khuôn mặt từ ECO…</p>}
        {loading ? <p className="records-note">Đang tải danh sách nhân sự…</p> : null}
        {!loading && !error && employees.length > 0 && (!gallery || search) ? (
          <p className="records-note">{visible.length} / {employees.length} nhân sự</p>
        ) : null}
        {!loading && !error && employees.length === 0 ? (
          <p className="records-note records-empty">Chưa có nhân viên được đăng ký.</p>
        ) : null}
        {!loading && !error && employees.length > 0 && visible.length === 0 ? (
          <p className="records-note records-empty">Không tìm thấy nhân sự phù hợp.</p>
        ) : null}
      </div>

      {syncError && <div className="personnel-error">
        <InlineNotification kind="error" role="alert" title="Chưa đồng bộ được khuôn mặt"
          subtitle={syncError} hideCloseButton lowContrast />
      </div>}
      {error ? (
        <div className="personnel-error">
          <InlineNotification kind="error" role="alert" title="Không tải được danh sách" subtitle={error} hideCloseButton lowContrast />
          {needsAdmin && onRequestAdminLogin ? (
            <Button kind="primary" size="md" type="button" onClick={onRequestAdminLogin}>Đăng nhập quản trị</Button>
          ) : null}
        </div>
      ) : null}

      {visible.length > 0 ? (
        <TableContainer className="records-table personnel-table">
          <Table size="lg" aria-label="Danh sách nhân sự">
            <TableHead>
              <TableRow>
                <TableHeader>Mã NV</TableHeader>
                <TableHeader>Họ và tên</TableHeader>
                <TableHeader>Khuôn mặt</TableHeader>
                {onReenroll && <TableHeader>Thao tác</TableHeader>}
              </TableRow>
            </TableHead>
            <TableBody>
              {visible.map(employee => (
                <TableRow key={employee.employee_id}>
                  <TableCell data-label="Mã NV">{employee.eco_code ?? employee.employee_id}
                    {employee.eco_code && employee.eco_code !== employee.employee_id && <small> · AI {employee.employee_id}</small>}
                  </TableCell>
                  <TableCell data-label="Họ và tên">{employee.name}</TableCell>
                  <TableCell data-label="Khuôn mặt">
                    {employee.requires_reenrollment
                      ? <Tag type="warm-gray" size="md">Cần cập nhật</Tag>
                      : <Tag type="green" size="md">Đã đăng ký</Tag>}
                  </TableCell>
                  {onReenroll && (
                    <TableCell data-label="Thao tác">
                      <Button kind="ghost" size="sm" type="button" onClick={() => onReenroll(employee)}>Cập nhật ảnh</Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
    </section>
  )
}
