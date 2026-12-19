#!/usr/bin/env node
import { startStdioServer } from '../../shared/stdio.js'
import { resolveDataDir } from './config.js'
import { loadDataStore, type DataStore } from './data/loader.js'
import { createServer } from './server.js'

const tag = 'kidpilot-mcp'

function main(): void {
  let store: DataStore
  try {
    const dataDir = resolveDataDir()
    store = loadDataStore(dataDir)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[${tag}] Failed to load data: ${message}`)
    process.exit(1)
  }

  startStdioServer(
    tag,
    () => createServer(store),
    `stdio server ready (${store.datasets.length} datasets from ${store.dataDir})`,
  )
}

main()
