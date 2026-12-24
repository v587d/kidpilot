#!/usr/bin/env node
/**
 * Node launcher for the exam-paper-typesetter Python scripts.
 *
 * Why this exists: every `.py` file needs a Python interpreter to start, so a
 * Python bootstrap (`runtime_bootstrap.py`) can only rescue a "wrong Python on
 * PATH" case — it cannot rescue a machine with no Python at all. Node.js is the
 * one runtime DSH always has (DSH itself runs on Node), so this launcher is the
 * outer entry point: it discovers a Python that can `import docx, PIL, lxml`
 * and then spawns `build_exam.py` with it.
 *
 * It NEVER installs or downloads anything. When no usable Python is found it
 * prints an actionable diagnostic and exits with code 2.
 *
 * Usage:
 *   node exam.mjs doctor [--json]
 *   node exam.mjs build <exam_spec.json> [build_exam.py args...]
 *   node exam.mjs run <build_exam.py|validate_docx.py|render_preview.py> [args...]
 *   node exam.mjs --help
 *
 * Discovery order (first candidate that passes the import probe wins):
 *   1. KIDPILOT_EXAM_PYTHON env (path or command name)
 *   2. runtime.local.json -> pythonPath
 *   3. DSH_PRIMARY_RUNTIME env -> dependencies/python/python[.exe]
 *   4. <DSH_HOME>/dsh-runtimes/<runtime>/dependencies/python/python[.exe]
 *   5. Sibling of the Node executable running this script (bundled runtime)
 *   6. DSH_INSTALL_DIR / standard DSH install locations (desktop payload)
 *   7. Active virtualenv / conda prefix
 *   8. python3 / python / py -3 found on PATH
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const SKILL_ROOT = resolve(SCRIPT_DIR, '..')
const IS_WINDOWS = process.platform === 'win32'
const PROBE_CODE = 'import sys, docx, PIL, lxml; print("ok", sys.version.split()[0])'
const KNOWN_SCRIPTS = new Set(['build_exam.py', 'validate_docx.py', 'render_preview.py'])
const PROBE_TIMEOUT_MS = 15000

function isFile(p) {
  try {
    return Boolean(p) && statSync(p).isFile()
  } catch {
    return false
  }
}

function isDir(p) {
  try {
    return Boolean(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}

function dshHome() {
  return process.env.DSH_HOME ? resolve(process.env.DSH_HOME) : join(homedir(), '.dsh')
}

function readRuntimeLocal() {
  const file = join(SKILL_ROOT, 'runtime.local.json')
  if (!isFile(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

function runtimePython(root) {
  const base = join(root, 'dependencies', 'python')
  return IS_WINDOWS
    ? [join(base, 'python.exe')]
    : [join(base, 'bin', 'python3'), join(base, 'bin', 'python')]
}

function runtimeNode(root) {
  const base = join(root, 'dependencies', 'node', 'bin')
  return join(base, IS_WINDOWS ? 'node.exe' : 'node')
}

function cachedRuntimePython(dir) {
  const base = join(dir, 'python')
  return IS_WINDOWS
    ? [join(base, 'python.exe')]
    : [join(base, 'bin', 'python3'), join(base, 'bin', 'python')]
}

function primaryRuntimeRoots() {
  const roots = []
  if (process.env.DSH_PRIMARY_RUNTIME) roots.push(resolve(process.env.DSH_PRIMARY_RUNTIME))
  const home = dshHome()
  const runtimesDir = join(home, 'dsh-runtimes')
  if (isDir(runtimesDir)) {
    try {
      for (const name of readdirSync(runtimesDir).sort().reverse()) {
        roots.push(join(runtimesDir, name))
      }
    } catch {
      /* ignore unreadable runtime dir */
    }
  }
  roots.push(join(runtimesDir, 'dsh-primary-runtime'))
  return roots
}

function desktopInstallDirs() {
  const dirs = []
  if (process.env.DSH_INSTALL_DIR) dirs.push(resolve(process.env.DSH_INSTALL_DIR))
  if (IS_WINDOWS) {
    const localAppData = process.env.LOCALAPPDATA
    const programFiles = process.env.ProgramFiles
    const programFilesX86 = process.env['ProgramFiles(x86)']
    if (localAppData) dirs.push(join(localAppData, 'Programs', 'DSH'))
    if (programFiles) {
      dirs.push(join(programFiles, 'DSH'))
      dirs.push(join(programFiles, 'DeepSeek Harness'))
    }
    if (programFilesX86) dirs.push(join(programFilesX86, 'DSH'))
  } else if (process.platform === 'darwin') {
    dirs.push('/Applications/DSH.app/Contents/Resources')
    dirs.push('/Applications/DeepSeek Harness.app/Contents/Resources')
  } else {
    dirs.push('/opt/DSH/resources')
    dirs.push('/usr/lib/dsh/resources')
  }
  return dirs
}

function desktopRuntimeRoots() {
  const roots = []
  for (const dir of desktopInstallDirs()) {
    // On Windows/Linux the install dir holds resources/runtime/primary-runtime;
    // on macOS Resources itself is the equivalent base.
    roots.push(join(dir, 'resources', 'runtime', 'primary-runtime'))
    roots.push(join(dir, 'runtime', 'primary-runtime'))
  }
  return roots
}

function pathExtensions() {
  if (!IS_WINDOWS) return ['']
  const raw = process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM'
  return ['', ...raw.split(';').filter(Boolean)]
}

/** Resolve a command name against PATH (Windows honors PATHEXT). */
function findOnPath(command) {
  if (!command) return undefined
  if (command.includes('/') || command.includes('\\') || isAbsolute(command)) {
    return isFile(command) ? resolve(command) : undefined
  }
  const pathValue = process.env.PATH || process.env.Path || ''
  const exts = pathExtensions()
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = join(dir, command + ext)
      if (isFile(candidate)) return resolve(candidate)
      if (ext && isFile(join(dir, command + ext.toLowerCase()))) {
        return resolve(join(dir, command + ext.toLowerCase()))
      }
    }
  }
  return undefined
}

function runtimeCacheRoots() {
  const roots = []
  if (process.env.KIDPILOT_RUNTIME_CACHE) roots.push(resolve(process.env.KIDPILOT_RUNTIME_CACHE))
  if (IS_WINDOWS) {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    roots.push(join(localAppData, 'kidpilot', 'runtimes'))
  } else if (process.platform === 'darwin') {
    roots.push(join(homedir(), 'Library', 'Caches', 'kidpilot', 'runtimes'))
  } else {
    roots.push(join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'kidpilot', 'runtimes'))
  }
  return [...new Set(roots.map((r) => resolve(r)))]
}

function collectPythonCandidates() {
  const candidates = []
  const seen = new Set()
  const local = readRuntimeLocal()
  const add = (rawPath, source, prefix = []) => {
    if (!rawPath) return
    const text = String(rawPath)
    const resolved = isFile(text) ? resolve(text) : findOnPath(text)
    if (!resolved) {
      // Keep unresolvable explicit paths in the report so `doctor` can explain them.
      if (text.includes('/') || text.includes('\\') || isAbsolute(text)) {
        const key = `missing:${text.toLowerCase()}`
        if (!seen.has(key)) {
          seen.add(key)
          candidates.push({ command: resolve(text), prefix, source, missing: true })
        }
      }
      return
    }
    const key = resolved.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ command: resolved, prefix, source, missing: false })
  }

  add(process.env.KIDPILOT_EXAM_PYTHON, 'env KIDPILOT_EXAM_PYTHON')
  add(local.pythonPath, 'runtime.local.json pythonPath')

  for (const root of primaryRuntimeRoots()) {
    for (const p of runtimePython(root)) add(p, `runtime ${root}`)
  }

  // If this Node itself is DSH's bundled Node, its sibling runtime has Python.
  for (const nodePath of [process.execPath, process.env.DSH_DESKTOP_NODE_EXECUTABLE]) {
    if (!nodePath) continue
    const binDir = dirname(nodePath)
    if (basename(binDir) !== 'bin' || basename(dirname(binDir)) !== 'node' || basename(dirname(dirname(binDir))) !== 'dependencies') continue
    const runtimeRoot = resolve(binDir, '..', '..', '..')
    for (const p of runtimePython(runtimeRoot)) add(p, `sibling of node ${nodePath}`)
  }

  for (const root of desktopRuntimeRoots()) {
    for (const p of runtimePython(root)) add(p, `desktop install ${root}`)
  }

  if (process.env.VIRTUAL_ENV) {
    add(IS_WINDOWS ? join(process.env.VIRTUAL_ENV, 'Scripts', 'python.exe') : join(process.env.VIRTUAL_ENV, 'bin', 'python'), 'VIRTUAL_ENV')
  }
  if (process.env.CONDA_PREFIX) {
    add(IS_WINDOWS ? join(process.env.CONDA_PREFIX, 'python.exe') : join(process.env.CONDA_PREFIX, 'bin', 'python'), 'CONDA_PREFIX')
  }

  for (const cmd of IS_WINDOWS ? ['python', 'python3'] : ['python3', 'python']) {
    add(cmd, `PATH ${cmd}`)
  }
  if (IS_WINDOWS) {
    const py = findOnPath('py')
    if (py) {
      const key = py.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        candidates.push({ command: py, prefix: ['-3'], source: 'PATH py -3', missing: false })
      }
    }
  }

  // Last-resort fallback: user-consented portable runtime from setup_runtime.mjs.
  // A working global/venv Python on PATH wins over the cache; a Python that fails
  // the import probe is skipped, so the cached runtime is used when needed.
  for (const cacheRoot of runtimeCacheRoots()) {
    if (!isDir(cacheRoot)) continue
    let names = []
    try {
      names = readdirSync(cacheRoot).sort().reverse()
    } catch {
      continue
    }
    for (const name of names) {
      const dir = join(cacheRoot, name)
      if (!isDir(dir)) continue
      for (const p of cachedRuntimePython(dir)) add(p, `cached runtime ${dir}`)
    }
  }
  return candidates
}

function probePython(candidate) {
  if (candidate.missing) {
    return { ok: false, version: undefined, error: 'file not found' }
  }
  try {
    const res = spawnSync(candidate.command, [...candidate.prefix, '-c', PROBE_CODE], {
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    })
    const stdout = String(res.stdout || '')
    const stderr = String(res.stderr || '')
    const match = stdout.match(/ok\s+(\S+)/)
    if (res.status === 0 && match) {
      return { ok: true, version: match[1], error: undefined }
    }
    const error = res.error
      ? String(res.error.message || res.error)
      : (stderr.trim().split(/\r?\n/).pop() || `exit ${res.status}`)
    return { ok: false, version: undefined, error }
  } catch (error) {
    return { ok: false, version: undefined, error: String(error && error.message ? error.message : error) }
  }
}

function inspectPython() {
  const candidates = collectPythonCandidates()
  const reports = candidates.map((candidate) => {
    const probe = probePython(candidate)
    return {
      path: candidate.command,
      prefix: candidate.prefix,
      source: candidate.source,
      exists: !candidate.missing,
      ok: probe.ok,
      version: probe.version,
      error: probe.error,
    }
  })
  const selected = reports.find((r) => r.ok)
  return { candidates: reports, selected }
}

function collectNodeCandidates() {
  const local = readRuntimeLocal()
  const list = []
  const seen = new Set()
  const add = (p, source) => {
    if (!p) return
    const text = String(p)
    const resolved = isFile(text) ? resolve(text) : findOnPath(text)
    if (!resolved) return
    const key = resolved.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    list.push({ path: resolved, source })
  }
  add(process.env.KIDPILOT_NODE, 'env KIDPILOT_NODE')
  add(local.nodePath, 'runtime.local.json nodePath')
  add(process.execPath, 'current node')
  for (const root of [...primaryRuntimeRoots(), ...desktopRuntimeRoots()]) add(runtimeNode(root), `runtime ${root}`)
  add('node', 'PATH node')
  return list
}

function collectLibreofficeCliCandidates() {
  const local = readRuntimeLocal()
  const list = []
  const seen = new Set()
  const add = (p, source) => {
    if (!p) return
    const resolved = resolve(String(p))
    const key = resolved.toLowerCase()
    if (seen.has(key) || !isFile(resolved)) return
    seen.add(key)
    list.push({ path: resolved, source })
  }
  add(process.env.KIDPILOT_LIBREOFFICE_CLI, 'env KIDPILOT_LIBREOFFICE_CLI')
  add(local.libreofficeKitCli, 'runtime.local.json libreofficeKitCli')

  for (const dir of desktopInstallDirs()) {
    add(join(dir, 'resources', 'app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai', 'libreoffice-kit', 'lib', 'cli.js'), `desktop install ${dir}`)
    add(join(dir, 'resources', 'app.asar.unpacked', 'node_modules', '@deepseek-ai', 'libreoffice-kit', 'lib', 'cli.js'), `desktop install ${dir}`)
  }

  // npm-installed dsh carries @deepseek-ai/libreoffice-kit in its own node_modules.
  const dshBin = findOnPath('dsh')
  const dshBases = []
  if (dshBin) {
    dshBases.push(dirname(dshBin))
    dshBases.push(resolve(dirname(dshBin), '..'))
  }
  for (const base of dshBases) {
    for (const prefix of ['node_modules', join('lib', 'node_modules')]) {
      add(join(base, prefix, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai', 'libreoffice-kit', 'lib', 'cli.js'), `npm dsh at ${base}`)
    }
  }
  if (IS_WINDOWS && process.env.APPDATA) {
    add(join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai', 'libreoffice-kit', 'lib', 'cli.js'), 'npm global prefix')
  }
  for (const base of [process.cwd(), SCRIPT_DIR]) {
    add(join(base, 'node_modules', '@deepseek-ai', 'libreoffice-kit', 'lib', 'cli.js'), 'local node_modules')
  }
  return list
}

function buildDoctorReport() {
  const python = inspectPython()
  const nodes = collectNodeCandidates()
  const clis = collectLibreofficeCliCandidates()
  return {
    ok: Boolean(python.selected),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    skillRoot: SKILL_ROOT,
    env: {
      DSH_HOME: process.env.DSH_HOME || null,
      DSH_PRIMARY_RUNTIME: process.env.DSH_PRIMARY_RUNTIME || null,
      DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR || null,
      KIDPILOT_EXAM_PYTHON: process.env.KIDPILOT_EXAM_PYTHON || null,
      KIDPILOT_NODE: process.env.KIDPILOT_NODE || null,
      KIDPILOT_RUNTIME_CACHE: process.env.KIDPILOT_RUNTIME_CACHE || null,
    },
    runtimeCacheRoots: runtimeCacheRoots(),
    selected: python.selected || null,
    pythonCandidates: python.candidates,
    node: {
      execPath: process.execPath,
      candidates: nodes,
    },
    libreofficeKitCli: clis[0]?.path || null,
    libreofficeKitCandidates: clis,
  }
}

function printNoPythonHelp(report) {
  const lines = []
  lines.push('[exam-paper-typesetter] No usable Python found (needs python-docx, Pillow, lxml).')
  lines.push('Checked candidates:')
  for (const c of report.pythonCandidates) {
    const mark = c.ok ? 'OK  ' : 'FAIL'
    const detail = c.ok ? `Python ${c.version}` : c.error || 'unavailable'
    lines.push(`  [${mark}] ${c.path}  (${c.source}) - ${detail}`)
  }
  lines.push('')
  lines.push('Nothing was installed or downloaded. Pick one of these next steps:')
  lines.push('  1. DSH Desktop / SDK / container: call the `load_workspace_dependencies` tool and either')
  lines.push('     pass its returned `python` path as KIDPILOT_EXAM_PYTHON to this command, or run')
  lines.push('     "<python>" "<skill>/scripts/build_exam.py" <same args> directly.')
  lines.push('  2. DSH web/npm with a user-installed Python: set KIDPILOT_EXAM_PYTHON to that interpreter.')
  lines.push('  3. No usable Python at all (none installed, or only a Python missing python-docx/Pillow/lxml):')
  lines.push('     tell the user and show them the plan from:')
  lines.push('       node "<skill>/scripts/setup_runtime.mjs"   (no --yes; downloads nothing)')
  lines.push('     Only after explicit user consent, run it with --yes to install a portable Python')
  lines.push('     into the user cache, then rerun this command. requirements.txt lists the packages.')
  lines.push('     Never install or download anything without the user\'s consent.')
  process.stderr.write(lines.join('\n') + '\n')
}

function usage() {
  return [
    'exam-paper-typesetter Node launcher (no installs, no downloads)',
    '',
    'Usage:',
    '  node exam.mjs doctor [--json]',
    '  node exam.mjs build <exam_spec.json> [build_exam.py args...]',
    '  node exam.mjs run <build_exam.py|validate_docx.py|render_preview.py> [args...]',
    '',
    'Environment:',
    '  KIDPILOT_EXAM_PYTHON  Path or command name of a Python with python-docx, Pillow, lxml',
    '  KIDPILOT_NODE         Node executable used for LibreOffice Kit preview rendering',
    '  KIDPILOT_LIBREOFFICE_CLI  Path to DSH bundled @deepseek-ai/libreoffice-kit/lib/cli.js',
  ].join('\n')
}

function runPython(scriptName, args) {
  if (!KNOWN_SCRIPTS.has(scriptName)) {
    process.stderr.write(`Unknown script "${scriptName}". Allowed: ${[...KNOWN_SCRIPTS].join(', ')}\n`)
    return 2
  }
  const report = buildDoctorReport()
  if (!report.selected) {
    printNoPythonHelp(report)
    return 2
  }
  const python = report.selected.path
  const scriptPath = join(SCRIPT_DIR, scriptName)
  if (!isFile(scriptPath)) {
    process.stderr.write(`Script not found: ${scriptPath}\n`)
    return 2
  }
  const env = {
    ...process.env,
    KIDPILOT_EXAM_PYTHON: process.env.KIDPILOT_EXAM_PYTHON || python,
    KIDPILOT_NODE: process.env.KIDPILOT_NODE || report.node.candidates[0]?.path || process.execPath,
  }
  const prefix = report.selected.prefix || []
  const child = spawnSync(python, [...prefix, scriptPath, ...args], {
    stdio: 'inherit',
    env,
    windowsHide: false,
  })
  if (child.error) {
    process.stderr.write(`Failed to start ${python}: ${child.error.message}\n`)
    return 2
  }
  return typeof child.status === 'number' ? child.status : 2
}

function main(argv) {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(usage() + '\n')
    return 0
  }
  if (command === 'doctor') {
    const report = buildDoctorReport()
    if (rest.includes('--json')) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    } else {
      const lines = []
      lines.push(`exam-paper-typesetter runtime doctor (${report.platform}/${report.arch}, Node ${report.nodeVersion})`)
      lines.push(`skill: ${report.skillRoot}`)
      if (report.selected) {
        lines.push(`python: ${report.selected.path} (${report.selected.source}, Python ${report.selected.version})`)
      } else {
        lines.push('python: NOT FOUND (need python-docx, Pillow, lxml)')
      }
      const existing = report.pythonCandidates.filter((c) => c.exists)
      for (const c of existing) {
        lines.push(`  ${c.ok ? 'OK  ' : 'FAIL'} ${c.path} (${c.source})${c.ok ? ` Python ${c.version}` : ` - ${c.error || 'unavailable'}`}`)
      }
      const missing = report.pythonCandidates.length - existing.length
      if (missing > 0) lines.push(`  (${missing} candidate path(s) did not exist and were skipped)`)
      lines.push(`node: ${report.node.candidates.map((n) => n.path).join(' | ') || 'none'}`)
      lines.push(`libreoffice-kit cli: ${report.libreofficeKitCli || 'NOT FOUND'}`)
      process.stdout.write(lines.join('\n') + '\n')
    }
    return report.ok ? 0 : 2
  }
  if (command === 'build') {
    return runPython('build_exam.py', rest)
  }
  if (command === 'run') {
    const [scriptName, ...scriptArgs] = rest
    if (!scriptName) {
      process.stderr.write('Usage: node exam.mjs run <script.py> [args...]\n')
      return 2
    }
    return runPython(scriptName, scriptArgs)
  }
  process.stderr.write(`Unknown command: ${command}\n\n${usage()}\n`)
  return 2
}

process.exitCode = main(process.argv.slice(2))
