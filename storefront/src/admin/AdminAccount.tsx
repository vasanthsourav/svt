import { useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'

// Change the admin password (the login used for this admin area and Shop Sales).
export default function AdminAccount() {
  const { user } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (next !== again) return setMsg({ ok: false, text: 'The two new passwords do not match.' })
    setBusy(true); setMsg(null)
    try {
      await api.post('/admin/account/password', { current, next })
      setMsg({ ok: true, text: 'Password changed. Use the new one next time you log in.' })
      setCurrent(''); setNext(''); setAgain('')
    } catch (err: any) {
      setMsg({ ok: false, text: err.message })
    } finally { setBusy(false) }
  }

  return (
    <div className="max-w-md">
      <h1 className="font-serif uppercase tracking-tight text-2xl sm:text-3xl text-maroon mb-1">Account</h1>
      <p className="text-stone-500 text-sm mb-6">Signed in as <b>{user?.email}</b></p>
      <form onSubmit={save} className="card p-5 space-y-3">
        <h2 className="font-semibold text-stone-800">Change password</h2>
        <input className="input" type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        <input className="input" type="password" placeholder="New password (8+ characters)" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
        <input className="input" type="password" placeholder="New password again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} minLength={8} required />
        <button className="btn-primary text-sm" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
      </form>
    </div>
  )
}
