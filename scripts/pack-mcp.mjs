#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  cleanupStagingDir,
  createStagingDir,
  repoRoot,
} from './mcp-packages.mjs'

const kind = process.argv[2]
if (kind !== 'curriculum' && kind !== 'ocr') {
  console.error('Usage: node scripts/pack-mcp.mjs <curriculum|ocr> [destination]')
  process.exit(1)
}

const destination = resolve(process.argv[3] ?? repoRoot)
mkdirSync(destination, { recursive: true })
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const staging = createStagingDir(kind)
try {
  const result = spawnSync(npm, ['pack', '--pack-destination', destination], {
    cwd: staging,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
} finally {
  cleanupStagingDir(staging)
}
