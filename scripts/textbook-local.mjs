#!/usr/bin/env node
/**
 * Local-only helper for the KidPilot textbook corpus.
 *
 * Copies a user-provided PDF into the local textbook directory, records its
 * sha256/pages in local-manifest.json, and prints local availability.
 * It never downloads textbooks and never touches Git-tracked data.
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const dataDir = resolve(repoRoot, 'apps/mcp-server/data')
const catalogFile = join(dataDir, 'catalog.json')

function usage() {
  console.log(`Usage:
  node scripts/textbook-local.mjs status [--textbook <id>]
  node scripts/textbook-local.mjs register --textbook <id> --pdf <path> [--pages <n>]

Environment:
  KIDPILOT_TEXTBOOK_DIR  local textbook directory (default: <DSH_HOME or ~/.dsh>/storages/kidpilot-state/curriculum)

Notes:
  - Only use PDFs you are entitled to access, for personal study. Do not redistribute.
  - register copies the PDF to <dir>/books/<textbook_id>/source.pdf and writes local-manifest.json.`)
}

function resolveTextbookDir() {
  const configured = process.env.KIDPILOT_TEXTBOOK_DIR?.trim()
  if (configured) return resolve(configured)
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(dshHome, 'storages', 'kidpilot-state', 'curriculum')
}

function loadBooks() {
  const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'))
  const books = []
  for (const entry of catalog.datasets ?? []) {
    const manifestPath = resolve(dataDir, entry.path, entry.manifest ?? 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const files = manifest.files ?? {}
    for (const [key, rel] of Object.entries(files)) {
      if (!/catalog/i.test(key)) continue
      const catalogPath = resolve(dataDir, entry.path, String(rel))
      if (!existsSync(catalogPath)) continue
      const parsed = JSON.parse(readFileSync(catalogPath, 'utf8'))
      for (const book of parsed.books ?? []) books.push(book)
    }
  }
  return books
}

function safeId(id) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) throw new Error('Invalid textbook id.')
  return id
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function countPdfPages(buffer) {
  const text = buffer.toString('latin1')
  const matches = text.match(/\/Type\s*\/Page[^s]/g)
  return matches ? matches.length : undefined
}

function readManifest(file) {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function parseArgs(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) args[key] = true
      else {
        args[key] = next
        i += 1
      }
    } else args._.push(token)
  }
  return args
}

function cmdStatus(args) {
  const root = resolveTextbookDir()
  const books = loadBooks().filter((book) => !args.textbook || book.textbook_id === args.textbook)
  if (books.length === 0) {
    console.error('No catalog textbook matched.')
    process.exitCode = 1
    return
  }
  console.log(`Local textbook directory: ${root}`)
  for (const book of books) {
    const id = safeId(book.textbook_id)
    const bookDir = join(root, 'books', id)
    const pdfPath = join(bookDir, 'source.pdf')
    const manifestPath = join(bookDir, 'local-manifest.json')
    const manifest = readManifest(manifestPath)
    let state = 'missing'
    let detail = ''
    if (existsSync(pdfPath)) {
      const info = lstatSync(pdfPath)
      if (!info.isFile() || info.isSymbolicLink()) {
        state = 'invalid'
        detail = 'source.pdf is not a regular file'
      } else {
        const hash = sha256File(pdfPath)
        if (manifest?.sha256 && manifest.sha256.toLowerCase() !== hash) {
          state = 'invalid'
          detail = 'sha256 mismatch'
        } else {
          const cacheRoot = join(root, 'cache', id, hash)
          state = existsSync(join(cacheRoot, 'index.json')) ? 'ready' : 'pdf_only'
          detail = `${statSync(pdfPath).size} bytes, sha256 ${hash.slice(0, 12)}…${manifest?.pages ? `, ${manifest.pages} pages` : ''}`
        }
      }
    } else {
      detail = `place your own PDF at ${pdfPath}`
    }
    console.log(`- ${id} [${state}] ${detail}`)
  }
}

function cmdRegister(args) {
  const textbookId = typeof args.textbook === 'string' ? args.textbook.trim() : ''
  const pdfArg = typeof args.pdf === 'string' ? args.pdf.trim() : ''
  if (!textbookId || !pdfArg) {
    usage()
    process.exitCode = 1
    return
  }
  const books = loadBooks()
  const book = books.find((item) => item.textbook_id === textbookId)
  if (!book) {
    console.error(`Unknown textbook_id "${textbookId}".`)
    process.exitCode = 1
    return
  }
  const sourcePath = resolve(pdfArg)
  if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
    console.error(`PDF not found: ${sourcePath}`)
    process.exitCode = 1
    return
  }
  const buffer = readFileSync(sourcePath)
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    console.error(`Not a PDF file: ${sourcePath}`)
    process.exitCode = 1
    return
  }
  const root = resolveTextbookDir()
  const id = safeId(textbookId)
  const bookDir = join(root, 'books', id)
  const targetPdf = join(bookDir, 'source.pdf')
  const manifestPath = join(bookDir, 'local-manifest.json')
  mkdirSync(bookDir, { recursive: true })
  if (resolve(sourcePath) !== resolve(targetPdf)) copyFileSync(sourcePath, targetPdf)
  const sha256 = sha256File(targetPdf)
  const existing = readManifest(manifestPath)
  const requestedPages = typeof args.pages === 'string' && /^\d+$/.test(args.pages) ? Number(args.pages) : undefined
  const pages = requestedPages ?? (typeof existing?.pages === 'number' ? existing.pages : countPdfPages(buffer))
  const manifest = {
    textbook_id: id,
    edition: book.edition ?? null,
    file: 'source.pdf',
    sha256,
    ...(pages ? { pages } : {}),
    source_url: book.source_url ?? null,
    retrieved_at: new Date().toISOString().slice(0, 10),
    license_note: '仅限个人学习使用；请自行确认有权获取，不要再分发。',
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`Registered ${id}`)
  console.log(`  PDF: ${targetPdf}`)
  console.log(`  Manifest: ${manifestPath}`)
  console.log(`  sha256: ${sha256}${pages ? `, pages: ${pages}` : ''}`)
  console.log('Personal study only; do not redistribute.')
}

const args = parseArgs(process.argv.slice(2))
const command = args._[0]
if (command === 'register') cmdRegister(args)
else if (command === 'status') cmdStatus(args)
else {
  usage()
  if (command !== 'help' && command !== undefined) process.exitCode = 1
}
