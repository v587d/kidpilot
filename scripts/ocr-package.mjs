#!/usr/bin/env node
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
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

/** Read the OCR package manifest kept inside apps/mcp-server. */
export function readOcrManifest() {
  const manifestPath = resolve(repoRoot, 'apps/mcp-server/package.ocr.json')
  return JSON.parse(readFileSync(manifestPath, 'utf8'))
}

/** Assemble a temporary self-contained OCR npm package from the shared build output. */
export function createOcrStagingDir() {
  const packageDir = resolve(repoRoot, 'apps/mcp-server')
  const libDir = resolve(packageDir, 'lib')
  const required = [
    resolve(libDir, 'servers/ocr/index.js'),
    resolve(libDir, 'shared/stdio.js'),
    resolve(packageDir, 'README.ocr.md'),
    resolve(packageDir, 'LICENSE'),
  ]
  for (const file of required) {
    if (!existsSync(file)) {
      throw new Error(`Missing ${file}. Run npm run build first.`)
    }
  }

  const staging = mkdtempSync(join(tmpdir(), 'kidpilot-ocr-mcp-'))
  mkdirSync(join(staging, 'lib/servers'), { recursive: true })
  cpSync(resolve(libDir, 'servers/ocr'), join(staging, 'lib/servers/ocr'), { recursive: true })
  cpSync(resolve(libDir, 'shared'), join(staging, 'lib/shared'), { recursive: true })
  cpSync(resolve(packageDir, 'README.ocr.md'), join(staging, 'README.md'))
  cpSync(resolve(packageDir, 'LICENSE'), join(staging, 'LICENSE'))
  chmodSync(join(staging, 'lib/servers/ocr/index.js'), 0o755)
  writeFileSync(
    join(staging, 'package.json'),
    `${JSON.stringify(readOcrManifest(), null, 2)}\n`,
  )
  return staging
}

/** Remove a temporary OCR staging directory. */
export function cleanupOcrStagingDir(directory) {
  rmSync(directory, { recursive: true, force: true })
}
