#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  cleanupOcrStagingDir,
  createOcrStagingDir,
  repoRoot,
} from './ocr-package.mjs'

const destination = resolve(process.argv[2] ?? repoRoot)
mkdirSync(destination, { recursive: true })
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const staging = createOcrStagingDir()
try {
  const result = spawnSync(npm, ['pack', '--pack-destination', destination], {
    cwd: staging,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
} finally {
  cleanupOcrStagingDir(staging)
}
