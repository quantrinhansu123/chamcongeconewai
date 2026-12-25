import { useState } from 'react'
import { Button, InlineNotification, TextInput } from '@carbon/react'
import { currentStation, listStations, registerStation, revokeStation, type Station } from '../services/api'

export function Stations() {
  const [rows, setRows] = useState<Station[]>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load(action?: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action?.()
      setRows(await listStations())
      setName('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Không quản lý được trạm.') }
    finally { setBusy(false) }
  }
  return <section className="panel">
    <Button size="sm" kind="tertiary" disabled={busy} aria-expanded={!!rows} onClick={() => rows ? setRows(undefined) : void load()}>
      {rows ? 'Đóng danh sách trạm' : 'Quản lý trạm chấm công'}
    </Button>
    {error && <InlineNotification kind="error" title={error} hideCloseButton lowContrast />}
    {rows && <div className="eco-stations">
      <p>Chỉ đăng ký trên máy dùng chung tại bưu cục. Sau khi đăng xuất quản trị, trình duyệt này chỉ có quyền chấm công.</p>
      <div><TextInput id="station-name" labelText="Tên trạm" maxLength={80} value={name} placeholder="Ví dụ HAN · Kho 1" onChange={e => setName(e.target.value)} />
      <Button size="md" disabled={!!currentStation() || busy || !name.trim()} onClick={() => void load(() => registerStation(name.trim()))}>Đăng ký máy này</Button></div>
      {rows.map(row => <div key={row.id}><p>{row.label} · #{row.id} · {new Date(row.created_at).toLocaleDateString('vi-VN')}{String(row.id) === currentStation() ? ' · Máy này' : ''}</p>
        <Button kind="danger--ghost" size="sm" disabled={busy} onClick={() => {
          if (window.confirm(`Thu hồi quyền trạm ${row.label} #${row.id}?`)) void load(() => revokeStation(row.id))
        }}>Thu hồi</Button></div>)}
    </div>}
  </section>
}
