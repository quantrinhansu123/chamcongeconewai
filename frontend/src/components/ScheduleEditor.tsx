import { useEffect, useState } from 'react'
import { Button, InlineNotification, TextInput } from '@carbon/react'
import { getSchedules, saveSchedule } from '../services/api'
import type { Schedule } from '../types/face'
import { todayInZone } from '../utils/monthlySummary'

const fields = [
  ['workday_start', 'Giờ vào T2–T6'], ['workday_end', 'Giờ ra T2–T6'],
  ['break_start', 'Bắt đầu nghỉ trưa'], ['break_end', 'Kết thúc nghỉ trưa'],
  ['saturday_start', 'Giờ vào thứ Bảy'], ['saturday_end', 'Giờ ra thứ Bảy'],
] as const

export function ScheduleEditor({ id, onSaved }: { id: string; onSaved: () => void }) {
  const [form, setForm] = useState<Schedule>()
  const [history, setHistory] = useState<Schedule[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void getSchedules(id, controller.signal).then(data => {
      if (controller.signal.aborted) return
      const today = todayInZone()
      const current = data.history.find(row => row.effective_from <= today) ?? data.defaults
      setForm({ ...current, effective_from: today })
      setHistory(data.history)
    }).catch(() => {
      if (!controller.signal.aborted) setError('Không tải được giờ làm việc. Vui lòng mở lại.')
    })
    return () => controller.abort()
  }, [id])

  async function save(data: Schedule) {
    if (busy) return
    const { workday_start: start, workday_end: end, break_start: a, break_end: b,
      saturday_start: sat, saturday_end: finish } = data
    if (start >= end) return setError('Giờ ra phải sau giờ vào.')
    if ((a || b) && !(a && b && start < a && a < b && b < end)) return setError('Điền đủ hai giờ nghỉ trưa trong ca hoặc để trống cả hai.')
    if ((sat || finish) && !(sat && finish && sat < finish)) return setError('Điền đủ giờ thứ Bảy theo thứ tự vào, ra hoặc để trống cả hai.')
    if ((data.effective_from < todayInZone() || history.some(row => row.effective_from === data.effective_from))
        && !window.confirm('Đổi lịch từ ngày đã chọn sẽ tính lại công gốc đến lịch kế tiếp. Công đã duyệt vẫn giữ nguyên. Tiếp tục?')) return
    setBusy(true)
    setError('')
    try {
      await saveSchedule(id, data)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được giờ làm việc.')
      setBusy(false)
    }
  }
  return <>
    {error && <InlineNotification kind="error" title={error} lowContrast hideCloseButton />}
    {!form && !error && <p role="status">Đang tải giờ làm việc…</p>}
    {form && <form className="eco-review" onSubmit={e => { e.preventDefault(); void save(form) }}>
      <p>Áp dụng từ ngày đã chọn đến khi có lịch mới. Chủ nhật nghỉ. Để trống cả hai giờ nghỉ trưa hoặc thứ Bảy nếu không áp dụng.</p>
      <TextInput id="shift-date" type="date" labelText="Áp dụng từ ngày" required value={form.effective_from}
        onChange={e => setForm({ ...form, effective_from: e.target.value })} />
      <div className="shift-fields">{fields.map(([key, label]) =>
        <TextInput key={key} id={'shift-' + key} type="time" labelText={label} required={key.startsWith('workday')}
          value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value || null })} />)}
      </div>
      <p>8 giờ làm việc tính 1 công. Sau khi ra ca và hết giờ làm, chấm bắt đầu và kết thúc tăng ca trong ngày.</p>
      <Button type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu giờ làm việc'}</Button>
      {history.length > 0 && <details><summary>Lịch đã cài ({history.length})</summary>
        {history.map(item => <div key={item.effective_from}>
          <Button kind="ghost" size="sm" type="button" onClick={() => setForm(item)}>
            {item.effective_from.split('-').reverse().join('/')} · {item.workday_start}–{item.workday_end}
          </Button>
        </div>)}
      </details>}
    </form>}
  </>
}
