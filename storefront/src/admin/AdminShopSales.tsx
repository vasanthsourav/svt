import { Fragment, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'

// ─────────────────────────────────────────────────────────────────────────────
// Shop Sales — the owner's view of the billing counter at the shop.
// Every figure is computed by the SVT billing desktop app (same as its own Day
// Close) and uploaded every few minutes; this page only displays it. Amounts are
// rupees. Days are the shop's own dates (IST).
// ─────────────────────────────────────────────────────────────────────────────

type Modes = { cash: number; upi: number; card: number; other: number }
interface Summary {
  revenue: number; billTotal: number; bills: number; qty: number; avgBill: number
  received: Modes; receivedCount: Modes; balanceDue: number; discount: number
  profit: number; profitBills: number
  groupAdvances: { taken: number; takenCount: number; embedded: number; refunded: number; net: number }
  returns: { count: number; returnValue: number; exchangeValue: number; extraCash: number }
}
interface BillItem { name: string; qty: number; price: number; discount: number; total: number }
interface Bill {
  no: string; time: string; customer: string | null; phone4: string | null; qty: number; subtotal: number
  discount: number; total: number; received: number; balance: number; mode: string
  cash: number; upi: number; card: number; groupOrder: string | null; edited: boolean; items: BillItem[]
}
interface Day {
  date: string; summary: Summary; hourly: number[]; bills: Bill[]
  items: { name: string; category: string; qty: number; amount: number }[]
  categories: { category: string; qty: number; amount: number }[]
  returns: { no: string; time: string; customer: string | null; returnValue: number; exchangeValue: number; extraCash: number; items: { kind: string; name: string; qty: number; total: number }[] }[]
  advances: { kind: 'ADVANCE' | 'REFUND'; orderNumber: string; customer: string; amount: number; mode: string; time: string }[]
  updatedAt: string
}
interface DayRow { date: string; summary: Summary; updatedAt: string }
interface Snapshot {
  generatedAt: string; updatedAt: string
  groupOrders: { deliveredThisMonth: number; pending: { orderNumber: string; customer: string; phone4: string | null; organisation: string | null; orderDate: string; deliveryDate: string; qty: number; total: number; advance: number; balance: number; due: 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK'; daysLeft: number }[] }
  credit: { total: number; count: number; bills: { no: string; date: string; customer: string | null; phone4: string | null; total: number; balance: number }[] }
}
interface Status { linked: boolean; lastUploadAt: string | null; firstDate: string | null }

// ── helpers ──────────────────────────────────────────────────────────────────
const TZ = 'Asia/Kolkata'
const istToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const shift = (ymd: string, days: number) => {
  const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const rs = (n: number, dp = 0) =>
  '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })
const rs2 = (n: number) => rs(n, 2)
const num = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const dayLabel = (ymd: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' })
const timeIST = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
const dateIST = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ })
const ago = (iso: string | null) => {
  if (!iso) return null
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} day(s) ago`
}
const pct = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null)
const sumS = (rows: DayRow[], f: (s: Summary) => number) => rows.reduce((t, r) => t + (f(r.summary) || 0), 0)
const MODE_LABEL: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', SPLIT: 'Split', OTHER: 'Other' }

function Delta({ now, before, label }: { now: number; before?: number; label: string }) {
  if (before === undefined) return null
  const p = pct(now, before)
  if (p === null) return <p className="text-xs text-stone-400 mt-1">{label}: —</p>
  const up = p >= 0
  return (
    <p className={`text-xs mt-1 font-medium ${up ? 'text-emerald-600' : 'text-rose-600'}`}>
      {up ? '▲' : '▼'} {Math.abs(p).toFixed(0)}% <span className="text-stone-400 font-normal">{label}</span>
    </p>
  )
}

function Kpi({ label, value, sub, accent = 'text-maroon', children }: { label: string; value: string; sub?: string; accent?: string; children?: React.ReactNode }) {
  return (
    <div className="card p-4 sm:p-5">
      <p className="text-[11px] uppercase tracking-wide text-stone-400 font-semibold">{label}</p>
      <p className={`text-2xl sm:text-3xl font-bold mt-1.5 tabular-nums ${accent}`}>{value}</p>
      {sub && <p className="text-xs text-stone-500 mt-1">{sub}</p>}
      {children}
    </div>
  )
}

/** Plain SVG bar chart — values with hover titles, optional highlighted bar. */
function Bars({ data, height = 160, highlight, money = true }: { data: { label: string; value: number; title?: string }[]; height?: number; highlight?: number; money?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  const w = 100 / Math.max(1, data.length)
  const step = Math.max(1, Math.ceil(data.length / 12))
  return (
    <div>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2="100" y1={height * g} y2={height * g} stroke="#e7e5e4" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />)}
        {data.map((d, i) => {
          const h = (d.value / max) * (height - 4)
          return (
            <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={height - h} height={Math.max(h, d.value > 0 ? 1 : 0)} rx="0.6"
              className={i === highlight ? 'fill-gold' : 'fill-maroon/80 hover:fill-maroon'}>
              <title>{d.title ?? `${d.label}: ${money ? rs(d.value) : num(d.value)}`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="flex text-[10px] text-stone-400 mt-1">
        {data.map((d, i) => <span key={i} className="text-center truncate" style={{ width: `${w}%` }}>{i % step === 0 ? d.label : ''}</span>)}
      </div>
    </div>
  )
}

function Share({ parts }: { parts: { label: string; value: number; cls: string }[] }) {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0)
  return (
    <div>
      <div className="flex h-3 rounded-full overflow-hidden bg-stone-100">
        {total > 0 && parts.map((p) => p.value > 0 && <div key={p.label} className={p.cls} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${rs(p.value)}`} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-stone-600">
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${p.cls}`} /> {p.label} <b className="tabular-nums">{rs(p.value)}</b>
            {total > 0 && <span className="text-stone-400">({((Math.max(0, p.value) / total) * 100).toFixed(0)}%)</span>}
          </span>
        ))}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-stone-400 py-8 text-center">{text}</p>
}

const TABS = ['Overview', 'Trends', 'Bills', 'Items', 'Returns & advances', 'Group orders', 'Credit'] as const
type Tab = typeof TABS[number]

// ── page ─────────────────────────────────────────────────────────────────────
export default function AdminShopSales() {
  const [status, setStatus] = useState<Status | null>(null)
  const [date, setDate] = useState(istToday())
  const [tab, setTab] = useState<Tab>('Overview')
  const [day, setDay] = useState<Day | null | undefined>(undefined)
  const [around, setAround] = useState<DayRow[]>([]) // previous month 1st → selected date
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  // Load the selected day, the days around it (comparisons, month to date) and the snapshot.
  useEffect(() => {
    let live = true
    const prevMonthStart = (() => { const [y, m] = date.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 10) })()
    Promise.all([
      api.get<Status>('/admin/shop/status'),
      api.get<{ day: Day | null }>(`/admin/shop/day/${date}`),
      api.get<{ days: DayRow[] }>(`/admin/shop/days?from=${prevMonthStart}&to=${date}`),
      api.get<{ snapshot: Snapshot | null }>('/admin/shop/snapshot')
    ]).then(([st, d, ds, sn]) => {
      if (!live) return
      setStatus(st); setDay(d.day); setAround(ds.days); setSnap(sn.snapshot); setErr(null)
    }).catch((e) => live && setErr(e.message))
    return () => { live = false }
  }, [date, tick])

  // Refresh every minute while looking at today.
  useEffect(() => {
    if (date !== istToday()) return
    const t = setInterval(() => setTick((x) => x + 1), 60_000)
    return () => clearInterval(t)
  }, [date])

  const stale = status?.lastUploadAt ? Date.now() - new Date(status.lastUploadAt).getTime() > 20 * 60_000 : true

  if (status && !status.linked) return <Connect onDone={() => setTick((x) => x + 1)} first />

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="font-serif uppercase tracking-tight text-2xl sm:text-3xl text-maroon">Shop Sales</h1>
          <p className="text-stone-500 text-sm">Billing counter at the shop · {dayLabel(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-ghost px-2" onClick={() => setDate(shift(date, -1))} aria-label="Previous day">‹</button>
          <input type="date" className="input py-1.5 w-40" value={date} max={istToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="btn-ghost px-2" disabled={date >= istToday()} onClick={() => setDate(shift(date, 1))} aria-label="Next day">›</button>
          {date !== istToday() && <button className="btn-ghost text-sm" onClick={() => setDate(istToday())}>Today</button>}
          <button className="btn-ghost text-sm" onClick={() => setTick((x) => x + 1)} title="Reload">↻</button>
        </div>
      </div>

      <div className={`flex flex-wrap items-center gap-2 text-xs rounded-md px-3 py-2 mb-5 ${stale ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
        <span className={`h-2 w-2 rounded-full ${stale ? 'bg-amber-500' : 'bg-emerald-500'}`} />
        {status?.lastUploadAt
          ? <>Last update from the shop <b>{ago(status.lastUploadAt)}</b> ({dateIST(status.lastUploadAt)} {timeIST(status.lastUploadAt)}).</>
          : <>No upload from the shop yet.</>}
        {stale && <span>The figures may be behind — the billing app uploads every 5 minutes while the shop computer is on and online.</span>}
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-stone-200 mb-5 -mx-1 px-1">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition ${tab === t ? 'border-maroon text-maroon' : 'border-transparent text-stone-500 hover:text-stone-800'}`}>
            {t}
          </button>
        ))}
      </div>

      {err && <div className="card p-4 text-rose-700 text-sm mb-4">{err}</div>}
      {day === undefined && !err ? <Empty text="Loading…" /> : (
        <>
          {tab === 'Overview' && <Overview date={date} day={day ?? null} around={around} snap={snap} go={setTab} />}
          {tab === 'Trends' && <Trends end={date} />}
          {tab === 'Bills' && <Bills day={day ?? null} />}
          {tab === 'Items' && <Items day={day ?? null} />}
          {tab === 'Returns & advances' && <ReturnsAdvances day={day ?? null} />}
          {tab === 'Group orders' && <GroupOrders snap={snap} />}
          {tab === 'Credit' && <Credit snap={snap} />}
        </>
      )}

      <details className="mt-10 text-sm text-stone-500">
        <summary className="cursor-pointer select-none">Billing app connection</summary>
        <div className="mt-3"><Connect onDone={() => setTick((x) => x + 1)} /></div>
      </details>
    </div>
  )
}

// ── Overview ─────────────────────────────────────────────────────────────────
function Overview({ date, day, around, snap, go }: { date: string; day: Day | null; around: DayRow[]; snap: Snapshot | null; go: (t: Tab) => void }) {
  const byDate = useMemo(() => Object.fromEntries(around.map((r) => [r.date, r])), [around])
  const s = day?.summary
  const yest = byDate[shift(date, -1)]?.summary
  const lastWeek = byDate[shift(date, -7)]?.summary

  // Month to date vs the same days of last month.
  const mtd = around.filter((r) => r.date.slice(0, 7) === date.slice(0, 7) && r.date <= date)
  const dom = Number(date.slice(8, 10))
  const prevMonth = (() => { const [y, m] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7) })()
  const lmtd = around.filter((r) => r.date.slice(0, 7) === prevMonth && Number(r.date.slice(8, 10)) <= dom)
  const mtdRevenue = sumS(mtd, (x) => x.revenue)
  const lmtdRevenue = sumS(lmtd, (x) => x.revenue)
  const best = mtd.reduce<DayRow | null>((b, r) => (!b || r.summary.revenue > b.summary.revenue ? r : b), null)

  if (!s) {
    return (
      <div className="space-y-5">
        <div className="card p-6 text-center text-stone-500">No sales uploaded for {dayLabel(date, { weekday: 'long', day: 'numeric', month: 'long' })}.</div>
        <MonthCard date={date} mtd={mtd} mtdRevenue={mtdRevenue} lmtdRevenue={lmtdRevenue} best={best} />
      </div>
    )
  }

  const collected = s.received.cash + s.received.upi + s.received.card + s.received.other
  const hours = day!.hourly.map((v, h) => ({ label: h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`, value: v }))
  const firstH = hours.findIndex((h) => h.value > 0), lastH = 23 - [...hours].reverse().findIndex((h) => h.value > 0)
  // Always show at least the usual shop hours (9 am – 10 pm), wider if bills fall outside them.
  const shown = hours.slice(firstH >= 0 ? Math.min(9, firstH) : 9, firstH >= 0 ? Math.max(22, lastH + 1) : 22)
  const peak = hours.reduce((b, h, i) => (h.value > hours[b].value ? i : b), 0)
  const pending = snap?.groupOrders.pending ?? []

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Kpi label="Sales (revenue)" value={rs(s.revenue)} sub={`${s.bills} bill${s.bills === 1 ? '' : 's'}`}>
          <Delta now={s.revenue} before={yest?.revenue} label="vs yesterday" />
          <Delta now={s.revenue} before={lastWeek?.revenue} label={`vs last ${dayLabel(date, { weekday: 'short' })}`} />
        </Kpi>
        <Kpi label="Money received" value={rs(collected)} sub="Cash + UPI + card" accent="text-emerald-700" />
        <Kpi label="Average bill" value={rs(s.avgBill)} sub={`${num(s.qty)} items sold`} accent="text-indigo-700" />
        <Kpi label="Gross profit" value={s.profitBills ? rs(s.profit) : '—'} accent="text-gold-dark"
          sub={s.profitBills ? `On ${s.profitBills} of ${s.bills} bills with cost price` : 'No bills with cost price'} />
        <Kpi label="Discounts given" value={rs(s.discount)} sub={s.billTotal ? `${((s.discount / (s.billTotal + s.discount)) * 100).toFixed(1)}% of list price` : undefined} accent="text-rose-700" />
        <Kpi label="Credit given today" value={rs(s.balanceDue)} sub="Unpaid balance on today's bills" accent={s.balanceDue > 0 ? 'text-amber-700' : 'text-stone-700'} />
        <Kpi label="Returns / exchanges" value={String(s.returns.count)} sub={s.returns.count ? `${rs(s.returns.returnValue)} returned · ${rs(s.returns.extraCash)} extra collected` : 'None'} accent="text-stone-800" />
        <Kpi label="Group-order advances" value={rs(s.groupAdvances.taken)} accent="text-stone-800"
          sub={`${s.groupAdvances.takenCount} payment(s)${s.groupAdvances.refunded ? ` · ${rs(s.groupAdvances.refunded)} refunded` : ''}`} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-semibold text-stone-800">Sales by hour</h2>
            {hours[peak].value > 0 && <span className="text-xs text-stone-500">Busiest: <b>{hours[peak].label}</b> ({rs(hours[peak].value)})</span>}
          </div>
          <Bars data={shown} />
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-stone-800 mb-3">How customers paid</h2>
          <Share parts={[
            { label: 'Cash', value: s.received.cash, cls: 'bg-emerald-500' },
            { label: 'UPI', value: s.received.upi, cls: 'bg-indigo-500' },
            { label: 'Card', value: s.received.card, cls: 'bg-amber-500' },
            ...(s.received.other ? [{ label: 'Other', value: s.received.other, cls: 'bg-stone-400' }] : [])
          ]} />
          <p className="text-xs text-stone-400 mt-3">Cash in the drawer today should be about <b className="text-stone-600">{rs(s.received.cash)}</b>{s.returns.extraCash ? <> plus exchange cash collected</> : null}.</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-semibold text-stone-800">Top items</h2>
            <button className="text-xs text-maroon hover:underline" onClick={() => go('Items')}>All items →</button>
          </div>
          {day!.items.length === 0 ? <Empty text="No items." /> : (
            <table className="w-full text-sm">
              <tbody>
                {day!.items.slice(0, 8).map((i) => (
                  <tr key={i.name} className="border-t border-stone-100">
                    <td className="py-1.5 pr-2">{i.name}</td>
                    <td className="py-1.5 text-right text-stone-500 tabular-nums">{num(i.qty)} pcs</td>
                    <td className="py-1.5 text-right font-semibold tabular-nums w-28">{rs(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-stone-800 mb-3">By section</h2>
          {day!.categories.length === 0 ? <Empty text="—" /> : day!.categories.map((c) => (
            <div key={c.category} className="mb-2.5">
              <div className="flex justify-between text-sm"><span>{c.category}</span><b className="tabular-nums">{rs(c.amount)}</b></div>
              <div className="h-1.5 bg-stone-100 rounded-full mt-1"><div className="h-full bg-maroon/70 rounded-full" style={{ width: `${(c.amount / Math.max(1, day!.categories[0].amount)) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <MonthCard date={date} mtd={mtd} mtdRevenue={mtdRevenue} lmtdRevenue={lmtdRevenue} best={best} />
        <div className="card p-5">
          <div className="flex items-baseline justify-between mb-2">
            <h2 className="font-semibold text-stone-800">Group orders</h2>
            <button className="text-xs text-maroon hover:underline" onClick={() => go('Group orders')}>Open →</button>
          </div>
          <p className="text-3xl font-bold text-maroon tabular-nums">{pending.length}</p>
          <p className="text-xs text-stone-500">pending · {pending.filter((p) => p.due === 'OVERDUE').length} overdue · {pending.filter((p) => p.due === 'DUE_SOON').length} due soon</p>
          <p className="text-sm mt-2">Balance to collect <b>{rs(pending.reduce((t, p) => t + p.balance, 0))}</b></p>
        </div>
        <div className="card p-5">
          <div className="flex items-baseline justify-between mb-2">
            <h2 className="font-semibold text-stone-800">Credit outstanding</h2>
            <button className="text-xs text-maroon hover:underline" onClick={() => go('Credit')}>Open →</button>
          </div>
          <p className="text-3xl font-bold text-amber-700 tabular-nums">{rs(snap?.credit.total ?? 0)}</p>
          <p className="text-xs text-stone-500">{snap?.credit.count ?? 0} unpaid bill(s), all dates</p>
        </div>
      </div>
    </div>
  )
}

function MonthCard({ date, mtd, mtdRevenue, lmtdRevenue, best }: { date: string; mtd: DayRow[]; mtdRevenue: number; lmtdRevenue: number; best: DayRow | null }) {
  const days = mtd.filter((r) => r.summary.bills > 0).length
  return (
    <div className="card p-5">
      <h2 className="font-semibold text-stone-800 mb-2">{dayLabel(date, { month: 'long', year: 'numeric' })} so far</h2>
      <p className="text-3xl font-bold text-maroon tabular-nums">{rs(mtdRevenue)}</p>
      <Delta now={mtdRevenue} before={lmtdRevenue || undefined} label="vs same days last month" />
      <p className="text-xs text-stone-500 mt-2">{sumS(mtd, (x) => x.bills)} bills · {days} trading day(s){days ? ` · ${rs(mtdRevenue / days)}/day` : ''}</p>
      {best && best.summary.revenue > 0 && <p className="text-xs text-stone-500">Best day: {dayLabel(best.date)} ({rs(best.summary.revenue)})</p>}
    </div>
  )
}

// ── Trends ───────────────────────────────────────────────────────────────────
function Trends({ end }: { end: string }) {
  const [span, setSpan] = useState(30)
  const [rows, setRows] = useState<DayRow[] | null>(null)
  useEffect(() => {
    setRows(null)
    api.get<{ days: DayRow[] }>(`/admin/shop/days?from=${shift(end, -(span - 1))}&to=${end}`).then((d) => setRows(d.days)).catch(() => setRows([]))
  }, [end, span])

  const filled = useMemo(() => {
    if (!rows) return []
    const by = Object.fromEntries(rows.map((r) => [r.date, r]))
    return Array.from({ length: span }, (_, i) => shift(end, i - span + 1)).map((d) => ({ date: d, s: by[d]?.summary }))
  }, [rows, span, end])

  const months = useMemo(() => {
    const m = new Map<string, { revenue: number; bills: number; cash: number; upi: number; card: number; discount: number; profit: number; days: number }>()
    for (const r of rows ?? []) {
      const k = r.date.slice(0, 7), s = r.summary
      const x = m.get(k) ?? { revenue: 0, bills: 0, cash: 0, upi: 0, card: 0, discount: 0, profit: 0, days: 0 }
      x.revenue += s.revenue; x.bills += s.bills; x.cash += s.received.cash; x.upi += s.received.upi; x.card += s.received.card
      x.discount += s.discount; x.profit += s.profit; if (s.bills > 0) x.days++
      m.set(k, x)
    }
    return [...m.entries()].reverse()
  }, [rows])

  const weekday = useMemo(() => {
    const acc = Array.from({ length: 7 }, () => ({ total: 0, n: 0 }))
    for (const f of filled) if (f.s && f.s.bills > 0) { const w = new Date(f.date + 'T12:00:00Z').getUTCDay(); acc[w].total += f.s.revenue; acc[w].n++ }
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((l, i) => ({ label: l, value: acc[i].n ? acc[i].total / acc[i].n : 0 }))
  }, [filled])

  const total = sumS(rows ?? [], (s) => s.revenue)
  const bills = sumS(rows ?? [], (s) => s.bills)
  const trading = (rows ?? []).filter((r) => r.summary.bills > 0).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {[7, 30, 90, 180, 365].map((n) => (
          <button key={n} onClick={() => setSpan(n)} className={`px-3 py-1.5 rounded-md text-sm ${span === n ? 'bg-maroon text-cream' : 'bg-white border border-stone-200 text-stone-600'}`}>
            {n === 365 ? '1 year' : `${n} days`}
          </button>
        ))}
      </div>
      {!rows ? <Empty text="Loading…" /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Kpi label={`Sales · last ${span} days`} value={rs(total)} />
            <Kpi label="Bills" value={num(bills)} accent="text-indigo-700" />
            <Kpi label="Average per trading day" value={trading ? rs(total / trading) : '—'} sub={`${trading} day(s) with sales`} accent="text-emerald-700" />
            <Kpi label="Average bill" value={bills ? rs(sumS(rows, (s) => s.billTotal) / bills) : '—'} accent="text-gold-dark" />
          </div>
          <div className="card p-5">
            <h2 className="font-semibold text-stone-800 mb-3">Daily sales</h2>
            <Bars data={filled.map((f) => ({ label: dayLabel(f.date, { day: 'numeric', month: 'short' }), value: f.s?.revenue ?? 0, title: `${dayLabel(f.date)}: ${rs(f.s?.revenue ?? 0)} · ${f.s?.bills ?? 0} bills` }))} height={180} highlight={filled.length - 1} />
          </div>
          <div className="grid lg:grid-cols-3 gap-4">
            <div className="card p-5">
              <h2 className="font-semibold text-stone-800 mb-3">Average by weekday</h2>
              <Bars data={weekday} height={120} />
            </div>
            <div className="card p-5 lg:col-span-2 overflow-x-auto">
              <h2 className="font-semibold text-stone-800 mb-3">By month</h2>
              <table className="w-full text-sm min-w-[560px]">
                <thead><tr className="text-left text-xs text-stone-400 uppercase"><th className="py-1">Month</th><th className="text-right">Sales</th><th className="text-right">Bills</th><th className="text-right">Cash</th><th className="text-right">UPI</th><th className="text-right">Card</th><th className="text-right">Discount</th><th className="text-right">Profit*</th></tr></thead>
                <tbody>
                  {months.map(([k, m]) => (
                    <tr key={k} className="border-t border-stone-100 tabular-nums">
                      <td className="py-1.5">{dayLabel(k + '-15', { month: 'short', year: 'numeric' })}</td>
                      <td className="text-right font-semibold">{rs(m.revenue)}</td><td className="text-right">{m.bills}</td>
                      <td className="text-right">{rs(m.cash)}</td><td className="text-right">{rs(m.upi)}</td><td className="text-right">{rs(m.card)}</td>
                      <td className="text-right">{rs(m.discount)}</td><td className="text-right">{rs(m.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-stone-400 mt-2">* Profit only counts bills where every item has a cost price. Months at the edge of the range are partial.</p>
            </div>
          </div>
          <div className="card p-5 overflow-x-auto">
            <h2 className="font-semibold text-stone-800 mb-3">Day by day</h2>
            <table className="w-full text-sm min-w-[760px]">
              <thead><tr className="text-left text-xs text-stone-400 uppercase"><th className="py-1">Day</th><th className="text-right">Sales</th><th className="text-right">Bills</th><th className="text-right">Avg bill</th><th className="text-right">Cash</th><th className="text-right">UPI</th><th className="text-right">Card</th><th className="text-right">Credit</th><th className="text-right">Discount</th><th className="text-right">Returns</th><th className="text-right">Advances</th></tr></thead>
              <tbody>
                {[...filled].reverse().map(({ date, s }) => (
                  <tr key={date} className="border-t border-stone-100 tabular-nums">
                    <td className="py-1.5 whitespace-nowrap">{dayLabel(date)}</td>
                    {s ? <>
                      <td className="text-right font-semibold">{rs(s.revenue)}</td><td className="text-right">{s.bills}</td><td className="text-right">{rs(s.avgBill)}</td>
                      <td className="text-right">{rs(s.received.cash)}</td><td className="text-right">{rs(s.received.upi)}</td><td className="text-right">{rs(s.received.card)}</td>
                      <td className="text-right">{s.balanceDue ? rs(s.balanceDue) : '—'}</td><td className="text-right">{rs(s.discount)}</td>
                      <td className="text-right">{s.returns.count || '—'}</td><td className="text-right">{s.groupAdvances.taken ? rs(s.groupAdvances.taken) : '—'}</td>
                    </> : <td colSpan={10} className="text-stone-300">no data</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

// ── Bills ────────────────────────────────────────────────────────────────────
function Bills({ day }: { day: Day | null }) {
  const [q, setQ] = useState('')
  const [mode, setMode] = useState('ALL')
  const [flag, setFlag] = useState<'ALL' | 'CREDIT' | 'DISCOUNT' | 'EDITED' | 'GROUP'>('ALL')
  const [open, setOpen] = useState<string | null>(null)
  if (!day) return <Empty text="No bills for this day." />
  const ql = q.trim().toLowerCase()
  const list = day.bills.filter((b) =>
    (!ql || [b.no, b.customer, b.phone4, ...b.items.map((i) => i.name)].some((v) => v && String(v).toLowerCase().includes(ql))) &&
    (mode === 'ALL' || b.mode === mode) &&
    (flag === 'ALL' || (flag === 'CREDIT' && b.balance > 0) || (flag === 'DISCOUNT' && b.discount > 0) || (flag === 'EDITED' && b.edited) || (flag === 'GROUP' && b.groupOrder))
  ).slice().reverse()
  const tot = list.reduce((t, b) => t + b.total, 0)

  return (
    <div className="card p-0 overflow-hidden">
      <div className="p-4 flex flex-wrap gap-2 items-center border-b border-stone-100">
        <input className="input py-1.5 flex-1 min-w-[180px]" placeholder="Bill no., customer, last 4 digits, item…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input py-1.5 w-32" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="ALL">All modes</option>{['CASH', 'UPI', 'CARD', 'SPLIT', 'OTHER'].map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
        </select>
        <select className="input py-1.5 w-40" value={flag} onChange={(e) => setFlag(e.target.value as any)}>
          <option value="ALL">All bills</option><option value="CREDIT">With balance due</option><option value="DISCOUNT">With discount</option>
          <option value="EDITED">Edited</option><option value="GROUP">Group-order bills</option>
        </select>
        <span className="text-sm text-stone-500 ml-auto">{list.length} bill(s) · <b>{rs(tot)}</b></span>
      </div>
      {list.length === 0 ? <Empty text="No bills match." /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr>
              <th className="text-left px-4 py-2">Time</th><th className="text-left">Bill</th><th className="text-left">Customer</th>
              <th className="text-right">Items</th><th className="text-right">Discount</th><th className="text-right">Total</th><th className="text-left pl-4">Paid</th><th className="text-right pr-4">Balance</th>
            </tr></thead>
            <tbody>
              {list.map((b) => (
                <Fragment key={b.no}>
                  <tr className="border-t border-stone-100 hover:bg-stone-50 cursor-pointer" onClick={() => setOpen(open === b.no ? null : b.no)}>
                    <td className="px-4 py-2 whitespace-nowrap text-stone-500">{timeIST(b.time)}</td>
                    <td className="font-mono text-xs whitespace-nowrap">
                      {b.no}
                      {b.edited && <span className="ml-1.5 text-[10px] font-sans px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">edited</span>}
                      {b.groupOrder && <span className="ml-1.5 text-[10px] font-sans px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">group</span>}
                    </td>
                    <td>{b.customer || <span className="text-stone-400">Walk-in</span>}{b.phone4 && <span className="text-stone-400 text-xs"> ··{b.phone4}</span>}</td>
                    <td className="text-right tabular-nums">{num(b.qty)}</td>
                    <td className="text-right tabular-nums text-rose-700">{b.discount ? rs2(b.discount) : '—'}</td>
                    <td className="text-right tabular-nums font-semibold">{rs2(b.total)}</td>
                    <td className="pl-4 text-xs text-stone-600 whitespace-nowrap">
                      {b.mode === 'SPLIT' ? [b.cash && `Cash ${rs(b.cash)}`, b.upi && `UPI ${rs(b.upi)}`, b.card && `Card ${rs(b.card)}`].filter(Boolean).join(' · ') : MODE_LABEL[b.mode] ?? b.mode}
                    </td>
                    <td className={`text-right pr-4 tabular-nums ${b.balance > 0 ? 'text-amber-700 font-semibold' : 'text-stone-300'}`}>{b.balance > 0 ? rs2(b.balance) : '—'}</td>
                  </tr>
                  {open === b.no && (
                    <tr className="bg-stone-50/70">
                      <td />
                      <td colSpan={7} className="pb-3 pr-4">
                        <table className="w-full text-xs">
                          <tbody>
                            {b.items.map((i, k) => (
                              <tr key={k} className="border-t border-stone-200/60">
                                <td className="py-1">{i.name}</td>
                                <td className="text-right text-stone-500">{num(i.qty)} × {rs2(i.price)}</td>
                                <td className="text-right text-rose-700 w-24">{i.discount ? `− ${rs2(i.discount)}` : ''}</td>
                                <td className="text-right font-semibold w-24">{rs2(i.total)}</td>
                              </tr>
                            ))}
                            <tr className="border-t border-stone-300"><td colSpan={3} className="py-1 text-right text-stone-500">Received {rs2(b.received)}</td><td className="text-right font-bold">{rs2(b.total)}</td></tr>
                          </tbody>
                        </table>
                        {b.groupOrder && <p className="text-[11px] text-stone-400 mt-1">Delivery bill for group order {b.groupOrder}; its advance was counted on the day(s) it was paid.</p>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Items ────────────────────────────────────────────────────────────────────
function Items({ day }: { day: Day | null }) {
  const [q, setQ] = useState('')
  if (!day || day.items.length === 0) return <Empty text="No items sold this day." />
  const total = day.items.reduce((t, i) => t + i.amount, 0)
  const list = day.items.filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <div className="card p-0 overflow-hidden lg:col-span-2">
        <div className="p-4 border-b border-stone-100 flex gap-2 items-center">
          <input className="input py-1.5 flex-1" placeholder="Search item…" value={q} onChange={(e) => setQ(e.target.value)} />
          <span className="text-sm text-stone-500">{day.items.length} item(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr><th className="text-left px-4 py-2">Item</th><th className="text-left">Section</th><th className="text-right">Qty</th><th className="text-right">Amount</th><th className="text-right pr-4">Share</th></tr></thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.name} className="border-t border-stone-100 tabular-nums">
                  <td className="px-4 py-1.5">{i.name}</td><td className="text-stone-500 text-xs">{i.category}</td>
                  <td className="text-right">{num(i.qty)}</td><td className="text-right font-semibold">{rs2(i.amount)}</td>
                  <td className="text-right pr-4 text-stone-500">{total ? ((i.amount / total) * 100).toFixed(1) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card p-5 h-fit">
        <h2 className="font-semibold text-stone-800 mb-3">By section</h2>
        <table className="w-full text-sm">
          <tbody>
            {day.categories.map((c) => (
              <tr key={c.category} className="border-t border-stone-100 tabular-nums">
                <td className="py-1.5">{c.category}</td><td className="text-right text-stone-500">{num(c.qty)} pcs</td><td className="text-right font-semibold">{rs(c.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Returns & group-order money ──────────────────────────────────────────────
function ReturnsAdvances({ day }: { day: Day | null }) {
  if (!day) return <Empty text="Nothing for this day." />
  return (
    <div className="space-y-5">
      <div className="card p-0 overflow-hidden">
        <h2 className="font-semibold text-stone-800 p-4 border-b border-stone-100">Returns & exchanges ({day.returns.length})</h2>
        {day.returns.length === 0 ? <Empty text="No returns or exchanges." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr><th className="text-left px-4 py-2">Time</th><th className="text-left">Return no.</th><th className="text-left">Customer</th><th className="text-left">Items</th><th className="text-right">Returned</th><th className="text-right">Taken new</th><th className="text-right pr-4">Extra paid</th></tr></thead>
              <tbody>
                {day.returns.map((r) => (
                  <tr key={r.no} className="border-t border-stone-100 align-top">
                    <td className="px-4 py-2 text-stone-500 whitespace-nowrap">{timeIST(r.time)}</td>
                    <td className="font-mono text-xs py-2">{r.no}</td>
                    <td className="py-2">{r.customer || '—'}</td>
                    <td className="py-2 text-xs">
                      {r.items.map((i, k) => <div key={k}><span className={i.kind === 'RETURNED' ? 'text-rose-700' : 'text-emerald-700'}>{i.kind === 'RETURNED' ? '↩' : '＋'}</span> {i.name} × {num(i.qty)}</div>)}
                    </td>
                    <td className="text-right tabular-nums py-2">{rs2(r.returnValue)}</td>
                    <td className="text-right tabular-nums py-2">{rs2(r.exchangeValue)}</td>
                    <td className="text-right tabular-nums pr-4 py-2 font-semibold">{rs2(r.extraCash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="card p-0 overflow-hidden">
        <h2 className="font-semibold text-stone-800 p-4 border-b border-stone-100">Group-order advances & refunds</h2>
        {day.advances.length === 0 ? <Empty text="No advance money this day." /> : (
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr><th className="text-left px-4 py-2">Order</th><th className="text-left">Customer</th><th className="text-left">Type</th><th className="text-left">Mode</th><th className="text-right pr-4">Amount</th></tr></thead>
            <tbody>
              {day.advances.map((a, k) => (
                <tr key={k} className="border-t border-stone-100">
                  <td className="px-4 py-2 font-mono text-xs">{a.orderNumber}</td><td>{a.customer}</td>
                  <td>{a.kind === 'REFUND' ? <span className="text-rose-700">Refund</span> : 'Advance'}</td>
                  <td>{MODE_LABEL[a.mode] ?? a.mode}</td>
                  <td className={`text-right pr-4 tabular-nums font-semibold ${a.amount < 0 ? 'text-rose-700' : ''}`}>{rs2(a.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-[11px] text-stone-400 px-4 pb-3 pt-2">Advances count in sales on the day they were paid; the delivery bill later adds only the balance.</p>
      </div>
    </div>
  )
}

// ── Group orders (now) ───────────────────────────────────────────────────────
function GroupOrders({ snap }: { snap: Snapshot | null }) {
  if (!snap) return <Empty text="No data from the shop yet." />
  const p = snap.groupOrders.pending
  const badge = { OVERDUE: 'bg-rose-100 text-rose-800', DUE_SOON: 'bg-amber-100 text-amber-800', ON_TRACK: 'bg-emerald-100 text-emerald-800' }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Kpi label="Pending orders" value={String(p.length)} sub={`${num(p.reduce((t, o) => t + o.qty, 0))} pcs to make`} />
        <Kpi label="Overdue" value={String(p.filter((o) => o.due === 'OVERDUE').length)} accent="text-rose-700" sub={`${p.filter((o) => o.due === 'DUE_SOON').length} due soon`} />
        <Kpi label="Advance received" value={rs(p.reduce((t, o) => t + o.advance, 0))} accent="text-emerald-700" sub={`of ${rs(p.reduce((t, o) => t + o.total, 0))} order value`} />
        <Kpi label="Balance to collect" value={rs(p.reduce((t, o) => t + o.balance, 0))} accent="text-amber-700" sub={`${snap.groupOrders.deliveredThisMonth} delivered this month`} />
      </div>
      <div className="card p-0 overflow-hidden">
        {p.length === 0 ? <Empty text="No pending group orders." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr><th className="text-left px-4 py-2">Order</th><th className="text-left">Customer</th><th className="text-left">Booked</th><th className="text-left">Delivery</th><th className="text-right">Pcs</th><th className="text-right">Total</th><th className="text-right">Advance</th><th className="text-right pr-4">Balance</th></tr></thead>
              <tbody>
                {p.map((o) => (
                  <tr key={o.orderNumber} className="border-t border-stone-100 tabular-nums">
                    <td className="px-4 py-2 font-mono text-xs">{o.orderNumber}</td>
                    <td>{o.customer}{o.organisation && <span className="text-stone-400 text-xs"> · {o.organisation}</span>}</td>
                    <td className="text-stone-500 whitespace-nowrap">{dateIST(o.orderDate)}</td>
                    <td className="whitespace-nowrap">{dateIST(o.deliveryDate)} <span className={`ml-1 text-[10px] px-1.5 py-0.5 rounded ${badge[o.due]}`}>
                      {o.due === 'OVERDUE' ? `${-o.daysLeft} day(s) late` : o.daysLeft === 0 ? 'today' : `in ${o.daysLeft} day(s)`}</span></td>
                    <td className="text-right">{num(o.qty)}</td><td className="text-right">{rs(o.total)}</td>
                    <td className="text-right text-emerald-700">{rs(o.advance)}</td><td className="text-right pr-4 font-semibold">{rs(o.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-xs text-stone-400">As of {dateIST(snap.generatedAt)} {timeIST(snap.generatedAt)}.</p>
    </div>
  )
}

// ── Credit (unpaid bills, all dates) ─────────────────────────────────────────
function Credit({ snap }: { snap: Snapshot | null }) {
  if (!snap) return <Empty text="No data from the shop yet." />
  const c = snap.credit
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <Kpi label="Total outstanding" value={rs(c.total)} accent="text-amber-700" />
        <Kpi label="Unpaid bills" value={String(c.count)} accent="text-stone-800" />
      </div>
      <div className="card p-0 overflow-hidden">
        {c.bills.length === 0 ? <Empty text="No unpaid bills." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="bg-stone-50 text-xs text-stone-500 uppercase"><tr><th className="text-left px-4 py-2">Bill</th><th className="text-left">Date</th><th className="text-left">Customer</th><th className="text-right">Bill total</th><th className="text-right pr-4">Balance due</th></tr></thead>
              <tbody>
                {c.bills.map((b) => (
                  <tr key={b.no} className="border-t border-stone-100 tabular-nums">
                    <td className="px-4 py-2 font-mono text-xs">{b.no}</td><td className="text-stone-500">{dayLabel(b.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td>{b.customer || '—'}{b.phone4 && <span className="text-stone-400 text-xs"> ··{b.phone4}</span>}</td>
                    <td className="text-right">{rs2(b.total)}</td><td className="text-right pr-4 font-semibold text-amber-700">{rs2(b.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {c.count > c.bills.length && <p className="text-xs text-stone-400 p-3">Showing the {c.bills.length} largest of {c.count}.</p>}
      </div>
    </div>
  )
}

// ── Connecting the billing app ───────────────────────────────────────────────
function Connect({ onDone, first }: { onDone: () => void; first?: boolean }) {
  const [key, setKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const make = async () => {
    if (!first && !window.confirm('Make a new key? The billing app stops uploading until the new key is pasted into it.')) return
    setBusy(true); setError(null)
    try { setKey((await api.post<{ key: string }>('/admin/shop/key')).key) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div className={first ? 'max-w-2xl' : ''}>
      {first && <h1 className="font-serif uppercase tracking-tight text-2xl sm:text-3xl text-maroon mb-2">Shop Sales</h1>}
      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-stone-800">Connect the billing app</h2>
        <ol className="list-decimal list-inside text-sm text-stone-600 space-y-1">
          <li>Click <b>Make upload key</b> and copy the key (it is shown only once).</li>
          <li>On the shop computer open SVT Billing → <b>Settings → Owner's Web Dashboard</b>.</li>
          <li>Paste the key into <b>Upload key</b>, press <b>Save</b>, then <b>Upload now</b>.</li>
        </ol>
        {key ? (
          <div className="space-y-2">
            <div className="flex gap-2">
              <input readOnly className="input font-mono text-xs flex-1" value={key} onFocus={(e) => e.target.select()} />
              <button className="btn-primary text-sm" onClick={() => navigator.clipboard?.writeText(key)}>Copy</button>
            </div>
            <p className="text-xs text-amber-700">Keep it private. Anyone with it can upload figures to this page.</p>
            <button className="btn-ghost text-sm" onClick={() => { setKey(null); onDone() }}>Done</button>
          </div>
        ) : (
          <button className="btn-primary text-sm" disabled={busy} onClick={make}>{busy ? 'Making…' : first ? 'Make upload key' : 'Make a new upload key'}</button>
        )}
        {error && <p className="text-sm text-rose-700">{error}</p>}
      </div>
    </div>
  )
}
