#!/usr/bin/env node
import { CodedError } from '../../shared/errors.js'
import { startStdioServer } from '../../shared/stdio.js'
import { createAiStudioHttpAdapter } from './adapters/aistudio-http.js'
import type { OcrAdapter } from './adapters/interface.js'
import { createMockAdapter } from './adapters/mock.js'
import { loadOcrConfig, type OcrConfig } from './config.js'
import { createOcrServer } from './server.js'

const tag = 'kidpilot-ocr-mcp'

function errorText(error: unknown): string {
  if (error instanceof CodedError) return `[${error.code}] ${error.message}`
  return error instanceof Error ? error.message : String(error)
}

function buildAdapter(config: OcrConfig): OcrAdapter {
  if (config.backend === 'mock') {
    return createMockAdapter({
      allowedDirs: config.allowedDirs,
      fixturePath: config.mockFixture,
    })
  }
  if (!config.apiUrl || !config.token) {
    throw new CodedError('OCR_CONFIG_INVALID', 'AI Studio backend requires PADDLE_JOB_URL and PADDLE_OCR_TOKEN.')
  }
  return createAiStudioHttpAdapter({
    apiUrl: config.apiUrl,
    token: config.token,
    timeoutMs: config.timeoutMs,
    allowedDirs: config.allowedDirs,
  })
}

function main(): void {
  let config: OcrConfig
  let adapter: OcrAdapter
  try {
    config = loadOcrConfig()
    adapter = buildAdapter(config)
  } catch (error) {
    console.error(`[${tag}] Failed to start: ${errorText(error)}`)
    process.exit(1)
  }

  startStdioServer(
    tag,
    () => createOcrServer(adapter, config),
    `stdio server ready (backend=${config.backend}, engine=${config.engine})`,
  )
}

main()
