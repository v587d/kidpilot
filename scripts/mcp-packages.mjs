#!/usr/bin/env node
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root resolved from this script. */
export const repoRoot = fileURLToPath(new URL('..', import.meta.url))

const packageDir = resolve(repoRoot, 'apps/mcp-server')
const manifestFiles = {
  curriculum: 'package.curriculum.json',
  ocr: 'package.ocr.json',
}

/** Read the published manifest for one of the MCP packages. */
export function readPublishedManifest(kind) {
  const file = manifestFiles[kind]
  if (!file) throw new Error(`Unknown MCP package kind: ${kind}`)
  return JSON.parse(readFileSync(resolve(packageDir, file), 'utf8'))
}

function requireFiles(files) {
  for (const file of files) {
    if (!existsSync(file)) throw new Error(`Missing ${file}. Run npm run build first.`)
  }
}

// Smoke scripts import the dev-only MCP client, so they are not shipped.
const excludeSmoke = (source) => !/[\\/]smoke\.(?:js|d\.ts|js\.map)$/.test(source)
// Local textbook PDFs and OCR caches must never be published, even if ignored by git.
const excludeLocalTextbooks = (source) =>
  !/[\\/]curriculum(?:[\\/]|$)/.test(source) &&
  !/[\\/]local-textbooks(?:[\\/]|$)/.test(source) &&
  !/\.pdf$/i.test(source)

function createCurriculumStagingDir() {
  const libDir = resolve(packageDir, 'lib')
  const dataDir = resolve(packageDir, 'data')
  requireFiles([
    resolve(libDir, 'index.js'),
    resolve(libDir, 'servers/curriculum/index.js'),
    resolve(dataDir, 'catalog.json'),
    resolve(packageDir, 'README.md'),
    resolve(packageDir, 'LICENSE'),
    resolve(packageDir, 'NOTICE'),
  ])

  const staging = mkdtempSync(join(tmpdir(), 'kidpilot-curriculum-mcp-'))
  cpSync(resolve(libDir, 'index.js'), join(staging, 'lib/index.js'))
  cpSync(resolve(libDir, 'servers/curriculum'), join(staging, 'lib/servers/curriculum'), {
    recursive: true,
    filter: excludeSmoke,
  })
  cpSync(resolve(libDir, 'shared'), join(staging, 'lib/shared'), { recursive: true })
  cpSync(dataDir, join(staging, 'data'), { recursive: true, filter: excludeLocalTextbooks })
  cpSync(resolve(packageDir, 'README.md'), join(staging, 'README.md'))
  cpSync(resolve(packageDir, 'LICENSE'), join(staging, 'LICENSE'))
  cpSync(resolve(packageDir, 'NOTICE'), join(staging, 'NOTICE'))
  chmodSync(join(staging, 'lib/index.js'), 0o755)
  writeFileSync(
    join(staging, 'package.json'),
    `${JSON.stringify(readPublishedManifest('curriculum'), null, 2)}\n`,
  )
  return staging
}

function createOcrStagingDir() {
  const libDir = resolve(packageDir, 'lib')
  requireFiles([
    resolve(libDir, 'servers/ocr/index.js'),
    resolve(libDir, 'shared/stdio.js'),
    resolve(packageDir, 'OCR_README.md'),
    resolve(packageDir, 'LICENSE'),
  ])

  const staging = mkdtempSync(join(tmpdir(), 'kidpilot-ocr-mcp-'))
  cpSync(resolve(libDir, 'servers/ocr'), join(staging, 'lib/servers/ocr'), {
    recursive: true,
    filter: excludeSmoke,
  })
  cpSync(resolve(libDir, 'shared'), join(staging, 'lib/shared'), { recursive: true })
  cpSync(resolve(packageDir, 'OCR_README.md'), join(staging, 'README.md'))
  cpSync(resolve(packageDir, 'LICENSE'), join(staging, 'LICENSE'))
  chmodSync(join(staging, 'lib/servers/ocr/index.js'), 0o755)
  writeFileSync(
    join(staging, 'package.json'),
    `${JSON.stringify(readPublishedManifest('ocr'), null, 2)}\n`,
  )
  return staging
}

/** Assemble a temporary self-contained package for the given MCP package kind. */
export function createStagingDir(kind) {
  if (kind === 'curriculum') return createCurriculumStagingDir()
  if (kind === 'ocr') return createOcrStagingDir()
  throw new Error(`Unknown MCP package kind: ${kind}`)
}

/** Remove a temporary staging directory. */
export function cleanupStagingDir(directory) {
  rmSync(directory, { recursive: true, force: true })
}
