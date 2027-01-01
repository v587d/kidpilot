/** SSRF-safe fetch helpers for remote images referenced by OCR responses. */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

function blockedIpv4(bytes: number[]): boolean {
  const [a, b, c] = bytes as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && c === 0) return true
  if (a === 192 && b === 0 && c === 2) return true
  if (a === 192 && b === 88 && c === 99) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && c === 100) return true
  if (a === 203 && b === 0 && c === 113) return true
  if (a >= 224) return true
  return false
}

function ipv6Bytes(address: string): number[] | null {
  const text = address.toLowerCase().split('%')[0]!
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parsePart = (part: string): number[] | null => {
    if (!part) return []
    const out: number[] = []
    for (const token of part.split(':')) {
      if (token.includes('.')) {
        const parts = token.split('.').map(Number)
        if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
        out.push((parts[0]! << 8) | parts[1]!, (parts[2]! << 8) | parts[3]!)
        continue
      }
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null
      out.push(Number.parseInt(token, 16))
    }
    return out
  }
  const head = parsePart(halves[0]!)
  const tail = halves.length === 2 ? parsePart(halves[1]!) : []
  if (!head || !tail) return null
  const total = head.length + tail.length
  if (halves.length === 1 && total !== 8) return null
  if (halves.length === 2 && total > 7) return null
  const words = halves.length === 2 ? [...head, ...Array(8 - total).fill(0), ...tail] : head
  const bytes: number[] = []
  for (const word of words) bytes.push((word >> 8) & 0xff, word & 0xff)
  return bytes
}

/** True for loopback, private, link-local, multicast and otherwise non-public IP literals. */
export function isBlockedAddress(address: string): boolean {
  const host = address.trim().replace(/^\[|\]$/g, '').split('%')[0]!
  const family = isIP(host)
  if (family === 4) return blockedIpv4(host.split('.').map(Number))
  if (family !== 6) return false
  const bytes = ipv6Bytes(host)
  if (!bytes) return true
  const allZeroPrefix = (n: number): boolean => bytes.slice(0, n).every((value) => value === 0)
  if (allZeroPrefix(15) && (bytes[15] === 0 || bytes[15] === 1)) return true
  if (allZeroPrefix(10) && bytes[10] === 0xff && bytes[11] === 0xff) return blockedIpv4(bytes.slice(12))
  if ((bytes[0]! & 0xfe) === 0xfc) return true
  if (bytes[0] === 0xfe && ((bytes[1]! & 0xc0) === 0x80 || (bytes[1]! & 0xc0) === 0xc0)) return true
  if (bytes[0] === 0xff) return true
  return false
}

/**
 * Validate that a remote URL is HTTP(S), has no embedded credentials, and resolves
 * only to public addresses. Redirect targets must be validated again by the caller.
 */
export async function assertPublicRemoteUrl(raw: string | URL): Promise<URL> {
  let url: URL
  try {
    url = raw instanceof URL ? new URL(raw.toString()) : new URL(raw)
  } catch {
    throw new Error('远程图片地址格式无效。')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('远程图片只支持 http/https 地址。')
  }
  if (url.username || url.password) {
    throw new Error('远程图片地址不能包含账号或密码。')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!host) throw new Error('远程图片地址缺少主机名。')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('远程图片不能指向本机或内网主机。')
  }
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new Error('远程图片不能指向本机或内网地址。')
    return url
  }
  let addresses: Array<{ address: string }>
  try {
    addresses = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new Error('远程图片主机无法解析。')
  }
  if (addresses.length === 0 || addresses.some((entry) => isBlockedAddress(entry.address))) {
    throw new Error('远程图片不能指向本机或内网地址。')
  }
  return url
}

/** Download a remote image with redirect re-validation and a hard streaming byte limit. */
export async function fetchRemoteImageBytes(
  raw: string,
  options: { maxBytes: number; timeoutMs: number; maxRedirects?: number },
): Promise<Buffer> {
  let current = raw
  const maxRedirects = options.maxRedirects ?? 3
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const url = await assertPublicRemoteUrl(current)
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: { accept: 'image/*' },
    }).catch(() => {
      throw new Error('远程图片下载失败。')
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location || redirect === maxRedirects) throw new Error('远程图片重定向过多或缺少目标地址。')
      try {
        await response.body?.cancel()
      } catch {
        // Best-effort cleanup.
      }
      current = new URL(location, url).toString()
      continue
    }
    if (!response.ok) {
      try {
        await response.body?.cancel()
      } catch {
        // Best-effort cleanup.
      }
      throw new Error(`远程图片下载失败（HTTP ${response.status}）。`)
    }
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > options.maxBytes) {
      try {
        await response.body?.cancel()
      } catch {
        // Best-effort cleanup.
      }
      throw new Error('远程图片超过大小上限。')
    }
    if (!response.body) return Buffer.alloc(0)
    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > options.maxBytes) {
          await reader.cancel().catch(() => undefined)
          throw new Error('远程图片超过大小上限。')
        }
        chunks.push(Buffer.from(value))
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks, total)
  }
  throw new Error('远程图片重定向过多。')
}
