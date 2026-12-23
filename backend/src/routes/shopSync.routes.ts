import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db'
import { checkShopSyncKey } from '../services/shopSync.service'

// Upload endpoint for the SVT billing desktop app (not a user login: X-Shop-Key).
export const shopSyncRouter = Router()

const day = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  summary: z.object({ revenue: z.number(), bills: z.number() }).passthrough()
}).passthrough()

const body = z.object({
  days: z.array(day).max(40).optional(),
  snapshot: z.object({ generatedAt: z.string() }).passthrough().optional()
})

shopSyncRouter.post('/', async (req, res) => {
  if (!(await checkShopSyncKey(req.header('x-shop-key') || undefined))) {
    return res.status(401).json({ error: 'Upload key not recognised. Make a new key on the website (Admin → Shop Sales) and paste it into the billing app.' })
  }
  const parsed = body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Bad upload: ' + parsed.error.issues[0]?.message })
  const { days = [], snapshot } = parsed.data
  await db.$transaction([
    ...days.map((d) => db.shopDay.upsert({ where: { date: d.date }, update: { summary: d.summary as any, data: d as any }, create: { date: d.date, summary: d.summary as any, data: d as any } })),
    ...(snapshot ? [db.shopSnapshot.upsert({ where: { id: 'current' }, update: { data: snapshot as any }, create: { id: 'current', data: snapshot as any } })] : [])
  ])
  res.json({ ok: true, stored: days.length })
})
