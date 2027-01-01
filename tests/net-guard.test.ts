import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertPublicRemoteUrl, fetchRemoteImageBytes, isBlockedAddress } from '../apps/dsh-plugin/src/net-guard.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('remote image URL guard', () => {
  it('classifies private, loopback, link-local, reserved and multicast addresses as blocked', () => {
    for (const address of [
      '127.0.0.1', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    ]) {
      expect(isBlockedAddress(address), address).toBe(true)
    }
    for (const address of ['8.8.8.8', '93.184.216.34', '1.1.1.1', '2606:4700:4700::1111']) {
      expect(isBlockedAddress(address), address).toBe(false)
    }
  })

  it('rejects non-http URLs, credentials, localhost names and private IP literals before fetching', async () => {
    await expect(assertPublicRemoteUrl('file:///etc/passwd')).rejects.toThrow(/http/)
    await expect(assertPublicRemoteUrl('https://user:pass@93.184.216.34/a.png')).rejects.toThrow(/账号/)
    await expect(assertPublicRemoteUrl('http://localhost/a.png')).rejects.toThrow(/本机/)
    await expect(assertPublicRemoteUrl('http://127.0.0.1/a.png')).rejects.toThrow(/内网/)
    await expect(assertPublicRemoteUrl('http://[::1]/a.png')).rejects.toThrow(/内网/)
    await expect(assertPublicRemoteUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/内网/)
    await expect(assertPublicRemoteUrl('https://93.184.216.34/a.png')).resolves.toBeInstanceOf(URL)
  })

  it('re-validates redirects and enforces the streaming size cap', async () => {
    const fetchMock = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/internal.png' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchRemoteImageBytes('https://93.184.216.34/start.png', { maxBytes: 1024, timeoutMs: 1000 }))
      .rejects.toThrow(/内网/)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(2048), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))
    await expect(fetchRemoteImageBytes('https://93.184.216.34/big.png', { maxBytes: 1024, timeoutMs: 1000 }))
      .rejects.toThrow(/大小上限/)
  })
})
