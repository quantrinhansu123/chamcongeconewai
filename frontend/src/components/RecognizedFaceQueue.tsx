import { useEffect, useState } from 'react'
import { canStartOvertime, nextPunch } from '../utils/punch'
import { Button, Checkbox, InlineNotification, Tag } from '@carbon/react'
import { CheckmarkFilled, Close, UserAvatar } from '@carbon/icons-react'
import type { PunchAction, RecognizedQueueItem } from '../types/face'

const ZONE = 'Asia/Ho_Chi_Minh'

const formatTime = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: ZONE,
      }).format(new Date(value))
    : '—'

export interface BatchNotice {
  kind: 'success' | 'info' | 'warning' | 'error'
  title: string
  subtitle: string
}

interface RecognizedFaceQueueProps {
  items: RecognizedQueueItem[]
  selectedEmployeeId: string | null
  punchingAction: PunchAction | null
  batchNotice: BatchNotice | null
  singleMode: boolean
  onSelectCard: (employeeId: string) => void
  onToggleCheck: (employeeId: string) => void
  onRemoveItem: (employeeId: string) => void
  onClearAll: () => void
  onPunchIn: () => void
  onOvertime: (action: 'ot_in' | 'ot_out') => void
  onPunchOut: () => void
}

export function RecognizedFaceQueue({
  items,
  selectedEmployeeId,
  punchingAction,
  batchNotice,
  singleMode,
  onSelectCard,
  onToggleCheck,
  onRemoveItem,
  onClearAll,
  onPunchIn,
  onOvertime,
  onPunchOut,
}: RecognizedFaceQueueProps) {
  const checkedItems = singleMode ? items : items.filter(item => item.checked)
  const [now, setNow] = useState(Date.now)
  const hasCheckout = checkedItems.some(item => nextPunch(item.employee) === 'ot_in')
  useEffect(() => {
    if (!hasCheckout) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasCheckout])
  const eligibleInCount = checkedItems.filter(item => !item.employee.is_arrive).length
  const eligibleOutCount = checkedItems.filter(item => item.employee.is_arrive && !item.employee.departed_at).length
  const selectedItem = items.find(item => item.employeeId === selectedEmployeeId) ?? (singleMode ? (items[0] ?? null) : null)
  const punching = punchingAction !== null

  return (
    <section className="face-queue-panel" aria-labelledby="face-queue-heading">
      <div className="face-queue-header">
        <div className="face-queue-title-group">
          <div className="face-queue-title-row">
            <h2 id="face-queue-heading">{singleMode ? 'Khuôn mặt đã nhận diện' : 'Vừa nhận diện'}</h2>
            {!singleMode ? (
              <span className="face-queue-count" aria-label={`${items.length} khuôn mặt vừa nhận diện`}>
                {items.length}
              </span>
            ) : null}
          </div>
          <p className="face-queue-subtitle">
            {singleMode
              ? 'Hệ thống ưu tiên người gần camera nhất. Chi tiết chấm công hiện ở bên phải.'
              : 'Chọn checkbox để chấm công hàng loạt, hoặc bấm thẻ để mở chi tiết cá nhân.'}
          </p>
        </div>
        {!singleMode && items.length > 0 ? (
          <Button
            kind="ghost"
            size="sm"
            type="button"
            className="face-queue-clear-btn"
            disabled={punching}
            onClick={onClearAll}
          >
            Xóa hết
          </Button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="identify-detail-empty face-queue-empty">
          <h3>Đang chờ nhận diện khuôn mặt</h3>
          <p>
            {singleMode
              ? 'Camera đang bật tự động. Đưa khuôn mặt lại gần camera để xem chi tiết chấm công bên phải.'
              : 'Camera đang bật tự động. Đưa mặt vào khung hình để danh sách ảnh khuôn mặt xuất hiện tại đây cùng các nút Chấm công vào, Chấm công ra và Thoát.'}
          </p>
        </div>
      ) : (
        <ul className="face-queue-list" aria-label="Danh sách khuôn mặt vừa nhận diện">
          {items.map(item => {
            const isSelected = singleMode || item.employeeId === selectedEmployeeId
            const checkedIn = item.employee.is_arrive
            const checkedOut = !!item.employee.departed_at
            return (
              <li
                key={item.employeeId}
                className={`face-queue-card${singleMode ? ' is-single' : ''}${isSelected ? ' is-selected' : ''}${item.lastPunch?.status === 'confirmed' ? ' is-punched' : ''}`}
              >
                {!singleMode ? (
                  <div className="face-queue-check">
                    <Checkbox
                      id={`queue-check-${item.employeeId}`}
                      labelText={`Chọn ${item.employee.name} để chấm công`}
                      hideLabel
                      checked={item.checked}
                      disabled={punching}
                      onChange={() => onToggleCheck(item.employeeId)}
                    />
                  </div>
                ) : null}

                <button
                  type="button"
                  className="face-queue-select-btn"
                  aria-pressed={isSelected}
                  onClick={() => onSelectCard(item.employeeId)}
                >
                  <span className="face-queue-avatar-wrap" aria-hidden="true">
                    {item.thumbnail ? (
                      <img
                        className="face-queue-avatar"
                        src={item.thumbnail}
                        alt=""
                      />
                    ) : (
                      <span className="face-queue-avatar-fallback">
                        <UserAvatar size={26} />
                      </span>
                    )}
                    {item.lastPunch?.status === 'confirmed' ? (
                      <span className="face-queue-avatar-badge">
                        <CheckmarkFilled size={16} />
                      </span>
                    ) : null}
                  </span>

                  <span className="face-queue-info">
                    <strong className="face-queue-name">{item.employee.name}</strong>
                    <span className="face-queue-meta">
                      <span>{item.employee.employee_id}</span>
                      {item.employee.overtime_end ? (
                        <Tag type="green" size="sm">Xong tăng ca · {formatTime(item.employee.overtime_end)}</Tag>
                      ) : item.employee.overtime_start ? (
                        <Tag type="teal" size="sm">Tăng ca từ {formatTime(item.employee.overtime_start)}</Tag>
                      ) : checkedOut ? (
                        <Tag type="green" size="sm">Đã ra · {formatTime(item.employee.departed_at)}
                          {!canStartOvertime(item.employee, now) && (item.employee.overtime_allowed_from
                            ? ` · Tăng ca từ ${formatTime(item.employee.overtime_allowed_from)}` : ' · Chưa có giờ ca')}</Tag>
                      ) : checkedIn ? (
                        <Tag type="teal" size="sm">Đã vào · {formatTime(item.employee.arrived_at)}</Tag>
                      ) : (
                        <Tag type="gray" size="sm">Chưa vào ca</Tag>
                      )}
                    </span>
                    {item.lastPunch ? (
                      <span className={`face-queue-feedback is-${item.lastPunch.status}`}>
                        {item.lastPunch.message}
                      </span>
                    ) : null}
                  </span>
                </button>

                <div className="face-queue-remove">
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={Close}
                    iconDescription={`Gỡ ${item.employee.name}`}
                    tooltipPosition="left"
                    type="button"
                    disabled={punching}
                    onClick={() => onRemoveItem(item.employeeId)}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {batchNotice ? (
        <div className="face-queue-notice">
          <InlineNotification
            kind={batchNotice.kind}
            role={batchNotice.kind === 'error' ? 'alert' : 'status'}
            title={batchNotice.title}
            subtitle={batchNotice.subtitle}
            hideCloseButton
            lowContrast
          />
        </div>
      ) : null}

      <div className="face-queue-actions-wrap">
        <div className="face-queue-actions" role="group" aria-label="Thao tác xác nhận chấm công">
          <Button
            kind="primary"
            type="button"
            className="kiosk-action-btn kiosk-btn-green kiosk-action-in"
            disabled={punching || eligibleInCount === 0}
            onClick={onPunchIn}
          >
            {punchingAction === 'in'
              ? 'Đang ghi giờ vào…'
              : !singleMode && eligibleInCount > 1
                ? `Chấm công vào (${eligibleInCount})`
                : 'Chấm công vào'}
          </Button>
          <Button
            kind={eligibleOutCount > 0 && eligibleInCount === 0 ? 'primary' : 'secondary'}
            type="button"
            className={`kiosk-action-btn kiosk-action-out${eligibleOutCount > 0 && eligibleInCount === 0 ? ' kiosk-btn-green' : ' kiosk-btn-green-secondary'}`}
            disabled={punching || eligibleOutCount === 0}
            onClick={onPunchOut}
          >
            {punchingAction === 'out'
              ? 'Đang ghi giờ ra…'
              : !singleMode && eligibleOutCount > 1
                ? `Chấm công ra (${eligibleOutCount})`
                : 'Chấm công ra'}
          </Button>
          {(['ot_in', 'ot_out'] as const).map(action => {
            const candidates = checkedItems.filter(item => nextPunch(item.employee) === action)
            if (!candidates.length) return null
            const count = candidates.filter(item => action !== 'ot_in' || canStartOvertime(item.employee, now)).length
            return <Button key={action} kind="primary" type="button" className="kiosk-action-btn kiosk-btn-green"
              disabled={punching || !count} onClick={() => onOvertime(action)}>
              {punchingAction === action ? 'Đang ghi…' : action === 'ot_in' ? 'Bắt đầu tăng ca' : 'Kết thúc tăng ca'}
              {candidates.length > 1 ? ` (${count}/${candidates.length})` : ''}
            </Button>
          })}
          <Button
            kind="tertiary"
            type="button"
            className="kiosk-action-btn kiosk-action-exit"
            disabled={punching || items.length === 0}
            onClick={onClearAll}
          >
            Thoát
          </Button>
        </div>

        <p className="face-queue-action-hint" role="status">
          {items.length === 0
            ? 'Bấm nút xác nhận để ghi giờ vào, ra hoặc tăng ca.'
            : selectedItem
              ? `Đang chọn: ${selectedItem.employee.name} (${selectedItem.employee.employee_id}). Bấm thẻ để mở chi tiết, hoặc Thoát để gỡ hết.`
              : 'Tick checkbox để chấm công hàng loạt, hoặc bấm một thẻ để mở chi tiết cá nhân.'}
        </p>
      </div>
    </section>
  )
}
