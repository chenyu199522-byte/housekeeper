import { canonicalJSON } from './ub-ledger/migration'
export function receiptText(data: unknown) {
  return canonicalJSON(JSON.parse(JSON.stringify(data)))
}
export async function receiptDigest(data: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(receiptText(data)))
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
}
