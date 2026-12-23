import crypto from 'crypto'
import { db } from '../db'

// The billing app proves itself with an upload key. The key is made on the admin
// page and only its SHA-256 is stored, so the database never holds the key itself.
// No key set = uploads refused (no default key: this repository is public).
const KEY_SETTING = 'shopSyncKeyHash'
const sha = (s: string) => crypto.createHash('sha256').update(s).digest()

export async function createShopSyncKey(): Promise<string> {
  const key = 'svt_' + crypto.randomBytes(24).toString('base64url')
  const value = sha(key).toString('hex')
  await db.setting.upsert({ where: { key: KEY_SETTING }, update: { value }, create: { key: KEY_SETTING, value } })
  return key
}

export async function shopSyncLinked(): Promise<boolean> {
  return !!(await db.setting.findUnique({ where: { key: KEY_SETTING } }))
}

export async function checkShopSyncKey(given: string | undefined): Promise<boolean> {
  if (!given) return false
  const row = await db.setting.findUnique({ where: { key: KEY_SETTING } })
  if (!row) return false
  const want = Buffer.from(row.value, 'hex')
  const got = sha(given)
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}
