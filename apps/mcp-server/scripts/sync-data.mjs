#!/usr/bin/env node
// Copy the repository `data/` directory into the package so standalone
// distributions include the datasets. Run automatically by `npm run build`
// (and therefore by `npm pack`/`npm publish` through `prepack`).
import { cpSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const scriptDir = fileURLToPath(new URL('.', import.meta.url))
const packageDir = resolve(scriptDir, '..')
const repoRoot = resolve(packageDir, '../..')
const source = resolve(repoRoot, 'data')
const destination = resolve(packageDir, 'data')

if (!existsSync(resolve(source, 'catalog.json'))) {
  console.error(`[kidpilot-mcp] Missing source data catalog: ${resolve(source, 'catalog.json')}`)
  process.exit(1)
}

rmSync(destination, { recursive: true, force: true })
cpSync(source, destination, { recursive: true })
console.log(`[kidpilot-mcp] Synced data/ -> ${destination}`)
