import { useEffect, useState } from 'react'
import { InlineNotification, Tag, Tile } from '@carbon/react'
import { getClockHealth, type ClockHealth } from '../services/api'

const when = (v: string) => new Date(v).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })

export function ClockHealthPanel() {
  const [data, setData] = useState<ClockHealth>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let done = false
    const load = async () => {
      if (document.hidden) return
      try {
        const next = await getClockHealth()
        if (!done) { setData(next); setFailed(false) }
      } catch { if (!done) setFailed(true) }
    }
    void load()
    const timer = window.setInterval(() => void load(), 30000)
    return () => { done = true; window.clearInterval(timer) }
  }, [])
  return <section className="panel eco-clock-health">
    <h2>Tình trạng hệ thống</h2>
    {failed ? <InlineNotification kind="error" title="Không lấy được trạng thái mới. Hệ thống sẽ thử lại sau 30 giây." hideCloseButton lowContrast /> :
      data ? <>
        <p>PostgreSQL đã kết nối · Bản {data.version} · Khởi động {when(data.started)}</p>
        <div className="eco-clock-tiles">
          <Tile><p>Nhận diện thành công</p><strong>{data.matches} / {data.recognitions}</strong><p>{data.recognitions - data.matches} lượt chưa khớp hoặc lỗi</p></Tile>
          <Tile><p>Thời gian xử lý tại máy chủ</p><strong>{data.mean ?? '—'} ms</strong><p>P95 {data.p95 ?? '—'} ms · {data.busy} lượt bận</p></Tile>
          <Tile><p>Yêu cầu đến API</p><strong>{data.requests.toLocaleString('vi-VN')}</strong><p>Không gồm các yêu cầu bị chặn tại Cloudflare</p></Tile>
          <Tile><p>Tải CPU VPS trong 1 phút</p><strong>{data.load ?? '—'}</strong><p>RAM ứng dụng {data.memory_mb ?? '—'} MB · Đĩa trống {data.disk_free} GB</p></Tile>
        </div>
        <p>Số lượt tính từ 07:00 giờ Việt Nam hoặc lần khởi động gần nhất. Độ trễ tính trên tối đa 1.000 lượt gần đây.</p>
        {(data.requests >= 70000 || data.disk_percent >= 90 || (data.memory_mb ?? 0) >= 1750) &&
          <InlineNotification kind="warning" title="Kiểm tra dung lượng VPS và hạn mức yêu cầu Cloudflare." hideCloseButton lowContrast />}
        {data.stations.length === 0 && <p>Chưa có trạm đăng ký. Mở quản lý trạm trên từng máy chấm công để đăng ký.</p>}
        {data.stations.map(s => <p key={s.id}><Tag type={s.online && s.camera ? 'green' : 'gray'}>
          {s.online ? s.camera ? 'Camera đang bật' : 'Camera đang tắt' : 'Chưa kết nối'}
        </Tag> {s.label} · {s.seen ? when(s.seen) : 'Chưa có tín hiệu'}</p>)}
      </> : <p>Đang kiểm tra…</p>}
  </section>
}
