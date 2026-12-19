#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  cleanupStagingDir,
  createStagingDir,
  readPublishedManifest,
  repoRoot,
} from './mcp-packages.mjs'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

function run(args, cwd = repoRoot) {
  const result = spawnSync(npm, args, { cwd, env: process.env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} exited with status ${result.status}`)
  }
}

function isPublished(name, version) {
  const result = spawnSync(npm, ['view', `${name}@${version}`, 'version'], {
    cwd: repoRoot,
    env: process.env,
    stdio: 'ignore',
  })
  return result.status === 0
}

const curriculum = readPublishedManifest('curriculum')
const ocr = readPublishedManifest('ocr')
const dsh = JSON.parse(readFileSync(resolve(repoRoot, 'apps/dsh-plugin/package.json'), 'utf8'))

const packages = [
  {
    name: curriculum.name,
    version: curriculum.version,
    publish: () => {
      const staging = createStagingDir('curriculum')
      try {
        run(['publish', '--access', 'public'], staging)
      } finally {
        cleanupStagingDir(staging)
      }
    },
  },
  {
    name: ocr.name,
    version: ocr.version,
    publish: () => {
      const staging = createStagingDir('ocr')
      try {
        run(['publish', '--access', 'public'], staging)
      } finally {
        cleanupStagingDir(staging)
      }
    },
  },
  {
    name: dsh.name,
    version: dsh.version,
    publish: () => run(['publish', '--workspace', dsh.name]),
  },
]

for (const pkg of packages) {
  if (isPublished(pkg.name, pkg.version)) {
    console.log(`${pkg.name}@${pkg.version} is already published; skipping.`)
    continue
  }
  console.log(`Publishing ${pkg.name}@${pkg.version}...`)
  pkg.publish()
}
