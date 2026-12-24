#!/usr/bin/env node
/**
 * Optional, user-consented portable Python setup for exam-paper-typesetter.
 *
 * This is the ONLY script in the skill that downloads anything, and it refuses
 * to run without `--yes`. The intended flow is:
 *   1. The agent runs it WITHOUT `--yes` and shows the plan to the user.
 *   2. Only after the user explicitly agrees, the agent reruns with `--yes`.
 *
 * What it does when allowed:
 *   - Downloads a pinned python-build-standalone 3.12 archive for this OS/arch
 *     from GitHub Releases and verifies its SHA-256 against the release's
 *     SHA256SUMS file.
 *   - Extracts it with a pure-Node tar.gz reader into the user cache directory:
 *       Windows: %LOCALAPPDATA%\kidpilot\runtimes
 *       macOS:   ~/Library/Caches/kidpilot/runtimes
 *       Linux:   $XDG_CACHE_HOME/kidpilot/runtimes or ~/.cache/kidpilot/runtimes
 *     Override the cache root with --dest <dir> or KIDPILOT_RUNTIME_CACHE.
 *   - Runs that portable Python's own pip to install python-docx, Pillow, lxml
 *     into that runtime only (PYTHONNOUSERSITE=1, --isolated, --no-cache-dir).
 *
 * What it NEVER does: modify PATH, registry, global site-packages, or anything
 * outside the cache directory. Uninstall by deleting the printed runtimeDir.
 *
 * Usage:
 *   node setup_runtime.mjs [--json]            # show plan only (exit 3)
 *   node setup_runtime.mjs --yes [--dest DIR] [--force] [--json]
 */

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  createWriteStream,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as netConnect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { connect as tlsConnect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const SKILL_ROOT = resolve(SCRIPT_DIR, '..')
const USER_AGENT = 'kidpilot-exam-paper-typesetter/setup-runtime'

export const RUNTIME_RELEASE = '20261215'
export const PYTHON_VERSION = '3.12.16'
export const RUNTIME_VARIANT = 'install_only_stripped'
export const REQUIRED_PACKAGES = Object.freeze({
  'python-docx': '1.2.0',
  Pillow: '12.3.0',
  lxml: '6.1.3',
})

const TARGETS = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'win32-ia32': 'i686-pc-windows-msvc',
  'darwin-x64': 'x86_64-apple-darwin',
  'darwin-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
}

const APPROX_SIZE_MB = {
  'x86_64-pc-windows-msvc': 21.4,
  'aarch64-pc-windows-msvc': 20.4,
  'i686-pc-windows-msvc': 20.1,
  'x86_64-apple-darwin': 21.3,
  'aarch64-apple-darwin': 21.7,
  'x86_64-unknown-linux-gnu': 29.6,
  'aarch64-unknown-linux-gnu': 25.9,
}

const PROBE_CODE = 'import docx, PIL, lxml; print("ok")'

export function resolveTarget(platform = process.platform, arch = process.arch) {
  return TARGETS[`${platform}-${arch}`]
}

export function assetNameFor(target) {
  return `cpython-${PYTHON_VERSION}+${RUNTIME_RELEASE}-${target}-${RUNTIME_VARIANT}.tar.gz`
}

export function assetUrlFor(assetName) {
  return `https://github.com/astral-sh/python-build-standalone/releases/download/${RUNTIME_RELEASE}/${encodeURIComponent(assetName)}`
}

export function checksumsUrl() {
  return `https://github.com/astral-sh/python-build-standalone/releases/download/${RUNTIME_RELEASE}/SHA256SUMS`
}

export function runtimeCacheRoot(env = process.env, platform = process.platform) {
  if (env.KIDPILOT_RUNTIME_CACHE) return resolve(env.KIDPILOT_RUNTIME_CACHE)
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    return join(local, 'kidpilot', 'runtimes')
  }
  if (platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'kidpilot', 'runtimes')
  const xdg = env.XDG_CACHE_HOME || join(homedir(), '.cache')
  return join(xdg, 'kidpilot', 'runtimes')
}

export function runtimeDirName(target) {
  return `python-${PYTHON_VERSION}-${target}`
}

export function pythonExeInRuntime(runtimeDir, platform = process.platform) {
  return platform === 'win32'
    ? join(runtimeDir, 'python', 'python.exe')
    : join(runtimeDir, 'python', 'bin', 'python3')
}

function isInside(child, parent) {
  const rel = resolve(child)
  const base = resolve(parent)
  return rel === base || rel.startsWith(base + sep)
}

function safeJoin(root, entry) {
  const normalized = entry.replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = normalized.split('/').filter((p) => p && p !== '.')
  if (parts.includes('..')) throw new Error(`Unsafe tar entry path: ${entry}`)
  return join(root, ...parts)
}

function readCString(buf, start, len) {
  const slice = buf.subarray(start, start + len)
  const zero = slice.indexOf(0)
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString('utf8')
}

function parseTarNumber(buf, start, len) {
  if (buf[start] & 0x80) {
    let n = 0
    for (let i = 1; i < len; i += 1) n = n * 256 + buf[start + i]
    return n
  }
  const text = buf.subarray(start, start + len).toString('ascii').replace(/\0.*$/, '').trim()
  return text ? parseInt(text, 8) : 0
}

function parsePaxRecords(buf) {
  const out = {}
  let i = 0
  while (i < buf.length) {
    const space = buf.indexOf(0x20, i)
    if (space === -1) break
    const len = parseInt(buf.subarray(i, space).toString('ascii'), 10)
    if (!Number.isFinite(len) || len <= 0 || i + len > buf.length) break
    const record = buf.subarray(space + 1, i + len).toString('utf8')
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1).replace(/\n$/, '')
    i += len
  }
  return out
}

/**
 * Extract a .tar.gz buffer into destDir using only Node built-ins.
 * Supports ustar prefix, GNU long names, pax extended headers, dirs, files,
 * symlinks and hardlinks; rejects path traversal.
 */
export function extractTarGzBuffer(gzBuffer, destDir) {
  const root = resolve(destDir)
  mkdirSync(root, { recursive: true })
  const tar = gunzipSync(gzBuffer)
  let offset = 0
  let longName = null
  let longLink = null
  let pax = {}
  let globalPax = {}
  let entries = 0

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((b) => b === 0)) break
    const size = parseTarNumber(header, 124, 12)
    const mode = parseTarNumber(header, 100, 8)
    const type = String.fromCharCode(header[156] || 48)
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > tar.length) throw new Error('Truncated tar archive')
    const body = tar.subarray(dataStart, dataEnd)
    offset = dataStart + Math.ceil(size / 512) * 512

    if (type === 'x' || type === 'g') {
      const parsed = parsePaxRecords(body)
      if (type === 'g') globalPax = { ...globalPax, ...parsed }
      else pax = parsed
      continue
    }
    if (type === 'L') {
      longName = body.toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (type === 'K') {
      longLink = body.toString('utf8').replace(/\0+$/, '')
      continue
    }

    const nameField = readCString(header, 0, 100)
    const prefixField = readCString(header, 345, 155)
    const entry = pax.path || longName || globalPax.path || (prefixField ? `${prefixField}/${nameField}` : nameField)
    const link = pax.linkpath || longLink || readCString(header, 157, 100)
    longName = null
    longLink = null
    pax = {}
    if (!entry) continue

    const dest = safeJoin(root, entry)
    entries += 1
    if (type === '5') {
      mkdirSync(dest, { recursive: true })
      continue
    }
    if (type === '0' || type === '\0' || type === '7') {
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, body)
      if (process.platform !== 'win32' && mode) {
        try {
          chmodSync(dest, mode & 0o777)
        } catch {
          /* best effort permissions */
        }
      }
      continue
    }
    if (type === '2') {
      mkdirSync(dirname(dest), { recursive: true })
      const resolvedLink = resolve(dirname(dest), link)
      if (!isInside(resolvedLink, root)) throw new Error(`Unsafe symlink target: ${entry} -> ${link}`)
      try {
        rmSync(dest, { force: true })
        symlinkSync(link, dest)
      } catch (error) {
        if (process.platform !== 'win32') throw error
      }
      continue
    }
    if (type === '1') {
      mkdirSync(dirname(dest), { recursive: true })
      linkSync(safeJoin(root, link), dest)
      continue
    }
    // Ignore device/fifo/other exotic entries.
  }
  if (entries === 0) throw new Error('Archive contained no extractable entries')
  return entries
}

function proxyFor(targetUrl, env = process.env) {
  const host = targetUrl.hostname.toLowerCase()
  const noProxy = env.NO_PROXY || env.no_proxy
  if (noProxy) {
    for (const raw of noProxy.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      if (raw === '*') return null
      const part = raw.replace(/^\./, '')
      if (host === part || host.endsWith(`.${part}`)) return null
    }
  }
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy
  if (!raw) return null
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

function connectTunnel(proxy, target) {
  return new Promise((resolvePromise, reject) => {
    const port = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80))
    const socket = netConnect(port, proxy.hostname)
    let buffer = ''
    const fail = (error) => {
      socket.destroy()
      reject(error)
    }
    const onData = (chunk) => {
      buffer += chunk.toString('latin1')
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return
      socket.off('data', onData)
      const head = buffer.slice(0, headerEnd)
      if (!/^HTTP\/1\.[01] 200/.test(head)) {
        fail(new Error(`Proxy CONNECT failed: ${head.split('\r\n')[0]}`))
        return
      }
      socket.setTimeout(0)
      const tlsSocket = tlsConnect({ socket, servername: target.hostname, rejectUnauthorized: true })
      tlsSocket.once('secureConnect', () => resolvePromise(tlsSocket))
      tlsSocket.once('error', fail)
    }
    socket.on('data', onData)
    socket.once('error', fail)
    socket.setTimeout(30000, () => fail(new Error('Proxy CONNECT timed out')))
    let requestLine = `CONNECT ${target.hostname}:${target.port || 443} HTTP/1.1\r\nHost: ${target.hostname}:${target.port || 443}\r\nProxy-Connection: Keep-Alive\r\n`
    if (proxy.username) {
      const user = decodeURIComponent(proxy.username)
      const pass = decodeURIComponent(proxy.password || '')
      requestLine += `Proxy-Authorization: Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}\r\n`
    }
    requestLine += '\r\n'
    socket.write(requestLine)
  })
}

async function openUrl(urlString, redirects = 0, extraHeaders = {}) {
  const url = new URL(urlString)
  if (url.protocol !== 'https:') throw new Error(`Unsupported URL protocol: ${url.protocol}`)
  const proxy = proxyFor(url)
  const headers = {
    Host: url.host,
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    Connection: 'close',
    ...extraHeaders,
  }
  let request
  if (proxy) {
    const tlsSocket = await connectTunnel(proxy, url)
    // A custom Agent is required: `agent: false` would ignore createConnection.
    const agent = new HttpAgent({ keepAlive: false })
    agent.createConnection = () => tlsSocket
    request = httpRequest({
      host: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'GET',
      headers,
      agent,
    })
  } else {
    request = httpsRequest({
      host: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'GET',
      headers,
    })
  }
  return await new Promise((resolvePromise, reject) => {
    request.setTimeout(60000, () => request.destroy(new Error(`Request timed out: ${url.hostname}`)))
    request.on('error', reject)
    request.on('response', (response) => {
      const status = response.statusCode || 0
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume()
        if (redirects >= 8) {
          reject(new Error('Too many redirects'))
          return
        }
        const next = new URL(response.headers.location, url).toString()
        openUrl(next, redirects + 1, extraHeaders).then(resolvePromise, reject)
        return
      }
      if (status !== 200 && status !== 206) {
        response.resume()
        reject(new Error(`HTTP ${status} for ${url.href}`))
        return
      }
      resolvePromise(response)
    })
    request.end()
  })
}

async function fetchBuffer(urlString, maxBytes = 8 * 1024 * 1024) {
  const response = await openUrl(urlString)
  const chunks = []
  let total = 0
  for await (const chunk of response) {
    total += chunk.length
    if (total > maxBytes) throw new Error(`Response too large: ${urlString}`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function downloadToFile(urlString, destPath, expectedSha256, options = {}) {
  const partPath = `${destPath}.part`
  const maxAttempts = options.maxAttempts ?? 8
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      let offset = 0
      if (existsSync(partPath)) {
        try {
          offset = statSync(partPath).size
        } catch {
          offset = 0
        }
      }
      const response = await openUrl(urlString, 0, offset > 0 ? { Range: `bytes=${offset}-` } : {})
      const status = response.statusCode || 0
      if (offset > 0 && status === 200) {
        // Server ignored Range: restart from byte 0.
        offset = 0
        rmSync(partPath, { force: true })
      } else if (offset > 0 && status !== 206) {
        response.resume()
        throw new Error(`Unexpected HTTP ${status} while resuming`)
      }
      const contentLength = Number(response.headers['content-length'] || 0)
      const total = offset > 0 && contentLength ? offset + contentLength : contentLength
      const hash = createHash('sha256')
      if (offset > 0) hash.update(readFileSync(partPath))
      let received = offset
      let lastPrint = 0
      await new Promise((resolvePromise, reject) => {
        const out = createWriteStream(partPath, { flags: offset > 0 ? 'a' : 'w' })
        let settled = false
        const fail = (error) => {
          if (settled) return
          settled = true
          out.destroy()
          reject(error)
        }
        out.on('error', fail)
        response.on('error', fail)
        response.on('aborted', () => fail(new Error('connection aborted')))
        response.on('data', (chunk) => {
          received += chunk.length
          hash.update(chunk)
          const now = Date.now()
          if (process.stderr.isTTY && now - lastPrint > 2000) {
            lastPrint = now
            const pct = total ? ` (${Math.floor((received / total) * 100)}%)` : ''
            process.stderr.write(
              `\rDownloading ${(received / 1048576).toFixed(1)} MB${total ? ` / ${(total / 1048576).toFixed(1)} MB` : ''}${pct}   `,
            )
          }
        })
        response.pipe(out)
        out.on('finish', () => {
          if (settled) return
          settled = true
          if (process.stderr.isTTY) process.stderr.write('\n')
          resolvePromise()
        })
      })
      const actual = hash.digest('hex')
      if (expectedSha256 && actual !== expectedSha256) {
        if (total && received < total) throw new Error(`Incomplete download (${received}/${total})`)
        rmSync(partPath, { force: true })
        throw new Error(`SHA-256 mismatch for ${urlString}\n  expected ${expectedSha256}\n  actual   ${actual}`)
      }
      renameSync(partPath, destPath)
      return actual
    } catch (error) {
      lastError = error
      if (attempt < maxAttempts) {
        process.stderr.write(`Download attempt ${attempt} failed (${error.message}); retrying...\n`)
        await new Promise((resolveWait) => setTimeout(resolveWait, Math.min(1500 * attempt, 8000)))
      }
    }
  }
  throw new Error(`Download failed after ${maxAttempts} attempts: ${lastError ? lastError.message : lastError}`)
}

export function parseChecksums(text) {
  const map = new Map()
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/)
    if (match) map.set(match[2], match[1].toLowerCase())
  }
  return map
}

function probeRuntimePython(pythonPath, platform = process.platform) {
  if (!existsSync(pythonPath)) return { ok: false, error: 'python executable missing' }
  const env = { ...process.env, PYTHONNOUSERSITE: '1', PYTHONPATH: '' }
  const res = spawnSync(pythonPath, ['-c', PROBE_CODE], {
    encoding: 'utf8',
    timeout: 30000,
    env,
    windowsHide: true,
  })
  if (res.status === 0 && /ok/.test(res.stdout || '')) return { ok: true }
  const detail = res.error ? res.error.message : (res.stderr || res.stdout || `exit ${res.status}`).trim().split(/\r?\n/).pop()
  return { ok: false, error: detail || 'probe failed' }
}

export function buildPlan(options = {}) {
  const platform = options.platform || process.platform
  const arch = options.arch || process.arch
  const env = options.env || process.env
  const target = resolveTarget(platform, arch)
  if (!target) throw new Error(`Unsupported platform/arch: ${platform}/${arch}`)
  const asset = assetNameFor(target)
  const cacheRoot = options.dest ? resolve(options.dest) : runtimeCacheRoot(env, platform)
  if (isInside(cacheRoot, SKILL_ROOT)) {
    throw new Error('Runtime cache must not be inside the skill directory; choose a cache/workspace directory.')
  }
  const runtimeDir = join(cacheRoot, runtimeDirName(target))
  const pythonPath = pythonExeInRuntime(runtimeDir, platform)
  return {
    consentRequired: true,
    release: RUNTIME_RELEASE,
    pythonVersion: PYTHON_VERSION,
    platform,
    arch,
    target,
    asset,
    url: assetUrlFor(asset),
    checksumsUrl: checksumsUrl(),
    approxSizeMB: APPROX_SIZE_MB[target] || null,
    packages: { ...REQUIRED_PACKAGES },
    cacheRoot,
    runtimeDir,
    pythonPath,
    systemChanges: 'none: writes only inside runtimeDir; never edits PATH, registry, or global site-packages',
    uninstall: `delete ${runtimeDir}`,
  }
}

function parseArgs(argv) {
  const opts = { yes: false, force: false, json: false, dest: undefined, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--yes' || arg === '-y') opts.yes = true
    else if (arg === '--force') opts.force = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--dest') {
      const value = argv[i + 1]
      if (!value) throw new Error('--dest requires a directory path')
      opts.dest = value
      i += 1
    } else if (arg.startsWith('--dest=')) opts.dest = arg.slice('--dest='.length)
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return opts
}

function usage() {
  return [
    'Optional portable Python setup for exam-paper-typesetter (user consent required).',
    '',
    '  node setup_runtime.mjs [--json]                      Show the download/install plan and exit 3',
    '  node setup_runtime.mjs --yes [--dest DIR] [--force]  Perform the download after the user agrees',
    '',
    'The plan lists the pinned python-build-standalone archive, SHA-256 verification, destination',
    'cache directory, and the three packages installed into that portable runtime only.',
    'It never changes PATH, the registry, or global site-packages.',
  ].join('\n')
}

async function installRuntime(plan, options) {
  const { runtimeDir, cacheRoot, pythonPath, asset, url, checksumsUrl: sumsUrl } = plan
  if (!options.force) {
    const existing = probeRuntimePython(pythonPath, plan.platform)
    if (existing.ok) {
      return { status: 'already-installed', runtimeDir, pythonPath }
    }
  }
  mkdirSync(cacheRoot, { recursive: true })
  const downloadsDir = join(cacheRoot, '.downloads')
  mkdirSync(downloadsDir, { recursive: true })
  const archivePath = join(downloadsDir, asset)

  process.stderr.write(`Fetching SHA256SUMS from ${sumsUrl}\n`)
  const sums = parseChecksums((await fetchBuffer(sumsUrl)).toString('utf8'))
  const expectedHash = sums.get(asset)
  if (!expectedHash) throw new Error(`SHA256SUMS has no entry for ${asset}`)

  let hash = null
  if (existsSync(archivePath)) {
    const existingHash = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
    if (existingHash === expectedHash) {
      hash = existingHash
      process.stderr.write(`Reusing verified archive ${archivePath}\n`)
    } else {
      rmSync(archivePath, { force: true })
    }
  }
  if (!hash) {
    process.stderr.write(`Downloading ${asset}${plan.approxSizeMB ? ` (~${plan.approxSizeMB} MB)` : ''}\n  ${url}\n`)
    hash = await downloadToFile(url, archivePath, expectedHash)
  }

  const staging = `${runtimeDir}.staging-${process.pid}`
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  try {
    process.stderr.write(`Extracting into ${staging}\n`)
    extractTarGzBuffer(readFileSync(archivePath), staging)
    const stagedPython = pythonExeInRuntime(staging, plan.platform)
    if (!existsSync(stagedPython)) {
      throw new Error(`Archive did not contain expected interpreter: python/${plan.platform === 'win32' ? 'python.exe' : 'bin/python3'}`)
    }

    const pkgSpecs = Object.entries(plan.packages).map(([name, version]) => `${name}==${version}`)
    const pipEnv = {
      ...process.env,
      PYTHONNOUSERSITE: '1',
      PYTHONPATH: '',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PIP_NO_INPUT: '1',
      PIP_CONFIG_FILE: plan.platform === 'win32' ? 'NUL' : '/dev/null',
    }
    process.stderr.write(`Installing packages into the portable runtime: ${pkgSpecs.join(', ')}\n`)
    const pip = spawnSync(
      stagedPython,
      [
        '-m',
        'pip',
        'install',
        '--isolated',
        '--no-warn-script-location',
        '--disable-pip-version-check',
        '--no-input',
        '--no-cache-dir',
        '--only-binary=:all:',
        ...pkgSpecs,
      ],
      { encoding: 'utf8', env: pipEnv, timeout: 900000, windowsHide: true },
    )
    if (pip.status !== 0) {
      const tail = `${pip.stdout || ''}\n${pip.stderr || ''}`.trim().split(/\r?\n/).slice(-25).join('\n')
      throw new Error(
        `Portable Python pip install failed (exit ${pip.status}).\n${tail}\n` +
          'The portable Python archive itself may be incomplete, or the network/proxy blocked PyPI. Nothing was added to PATH.',
      )
    }

    const probe = probeRuntimePython(stagedPython, plan.platform)
    if (!probe.ok) throw new Error(`Portable Python probe failed after install: ${probe.error}`)

    writeFileSync(
      join(staging, '.kidpilot-runtime.json'),
      JSON.stringify(
        {
          release: plan.release,
          pythonVersion: plan.pythonVersion,
          target: plan.target,
          asset: plan.asset,
          sha256: hash,
          packages: plan.packages,
          installedAt: new Date().toISOString(),
        },
        null,
        2,
      ) + '\n',
      'utf8',
    )

    // Swap the completed staging tree into place only after every check passed.
    const backup = `${runtimeDir}.old-${process.pid}`
    if (existsSync(runtimeDir)) renameSync(runtimeDir, backup)
    try {
      renameSync(staging, runtimeDir)
    } catch (error) {
      if (existsSync(backup)) renameSync(backup, runtimeDir)
      throw error
    }
    rmSync(backup, { recursive: true, force: true })
    rmSync(archivePath, { force: true })
    try {
      if (readdirSync(downloadsDir).length === 0) rmSync(downloadsDir, { recursive: true, force: true })
    } catch {
      /* best effort cleanup */
    }
    return { status: 'installed', runtimeDir, pythonPath, sha256: hash }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
}

export async function main(argv = process.argv.slice(2)) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${usage()}\n`)
    return 2
  }
  if (options.help) {
    process.stdout.write(usage() + '\n')
    return 0
  }
  let plan
  try {
    plan = buildPlan({ dest: options.dest })
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    return 2
  }
  if (!options.yes) {
    if (options.json) process.stdout.write(JSON.stringify(plan, null, 2) + '\n')
    else {
      process.stdout.write(
        [
          'Portable Python setup plan (no consent yet, nothing downloaded):',
          `  Python:        ${plan.pythonVersion} (${plan.target})`,
          `  Archive:       ${plan.asset} (~${plan.approxSizeMB ?? '?'} MB)`,
          `  Source:        ${plan.url}`,
          `  Checksum:      SHA-256 verified against ${plan.checksumsUrl}`,
          `  Packages:      ${Object.entries(plan.packages).map(([n, v]) => `${n}==${v}`).join(', ')}`,
          `  Cache dir:     ${plan.cacheRoot}`,
          `  Runtime dir:   ${plan.runtimeDir}`,
          `  System changes: ${plan.systemChanges}`,
          '',
          'Show this plan to the user and ask for explicit permission first.',
          'Only after the user agrees, rerun with --yes.',
        ].join('\n') + '\n',
      )
    }
    return 3
  }

  try {
    const result = await installRuntime(plan, options)
    const summary = {
      ok: true,
      status: result.status,
      runtimeDir: result.runtimeDir,
      pythonPath: result.pythonPath,
      systemChanges: plan.systemChanges,
      uninstall: plan.uninstall,
    }
    if (options.json) process.stdout.write(JSON.stringify(summary, null, 2) + '\n')
    else {
      process.stdout.write(
        [
          result.status === 'already-installed'
            ? `Portable Python is already installed at ${result.runtimeDir}`
            : `Portable Python ${plan.pythonVersion} installed at ${result.runtimeDir}`,
          `  interpreter: ${result.pythonPath}`,
          '  packages: python-docx, Pillow, lxml verified',
          '  no PATH, registry, or global site-packages changes were made',
          `  uninstall: ${plan.uninstall}`,
          'The Node launcher (scripts/exam.mjs) will pick this runtime up automatically.',
        ].join('\n') + '\n',
      )
    }
    return 0
  } catch (error) {
    process.stderr.write(`[exam-paper-typesetter] portable Python setup failed: ${error.message}\n`)
    return 1
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
const selfPath = fileURLToPath(import.meta.url)
const samePath = process.platform === 'win32'
  ? invokedPath.toLowerCase() === selfPath.toLowerCase()
  : invokedPath === selfPath
if (invokedPath && samePath) {
  main().then((code) => {
    process.exitCode = code
  })
}
