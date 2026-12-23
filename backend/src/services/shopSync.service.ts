import crypto from 'crypto'

// The SVT billing desktop app proves itself with a secret built into the app
// (its source is private). Only the secret's SHA-256 is here: the secret is 32
// random bytes, so publishing this fingerprint does not reveal it.
// To change it: make a new secret, put it in the billing app
// (services/dashboardSync.service.ts) and its SHA-256 below, or set
// SHOP_SYNC_KEY_SHA256 on the server.
const BUILT_IN_SHA256 = 'dbdede550bfa8879c7782462a97c1372d4f6246aded7b220b00452c482e3a77f'

export function checkShopSyncKey(given: string | undefined): boolean {
  if (!given) return false
  const want = Buffer.from((process.env.SHOP_SYNC_KEY_SHA256 || BUILT_IN_SHA256).trim(), 'hex')
  const got = crypto.createHash('sha256').update(given).digest()
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}
