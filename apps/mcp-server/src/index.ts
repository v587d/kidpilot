#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { resolveDataDir } from './config.js'
import { loadDataStore, type DataStore } from './data/loader.js'
import { createServer } from './server.js'

function main(): void {
  let store: DataStore
  try {
    const dataDir = resolveDataDir()
    store = loadDataStore(dataDir)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[kidpilot-mcp] Failed to load data: ${message}`)
    process.exit(1)
  }

  const handle = serveStdio(() => createServer(store), {
    onerror: (error) => console.error(`[kidpilot-mcp] ${error.message}`),
  })

  const shutdown = () => {
    void handle.close().finally(() => process.exit(0))
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  console.error(
    `[kidpilot-mcp] stdio server ready (${store.datasets.length} datasets from ${store.dataDir})`,
  )
}

main()
