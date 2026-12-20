import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import { asToolResult, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import type { OcrAdapter } from '../adapters/interface.js'
import type { OcrConfig } from '../config.js'
import type { OcrHealthResult } from '../types.js'
import { ocrAnnotations, ocrErrorResult } from './common.js'

function renderMarkdown(result: OcrHealthResult): string {
  const lines: string[] = [
    `# OCR health: ${result.ok ? 'ok' : 'degraded'}`,
    '',
    `- Backend: ${result.backend}`,
    `- Engine: ${result.engine}`,
    `- Endpoint configured: ${result.endpointConfigured ? 'yes' : 'no'}`,
    `- Token configured: ${result.tokenConfigured ? 'yes' : 'no'}`,
    `- Allowed directories: ${result.allowedDirsCount}`,
  ]
  if (result.missingAllowedDirsCount !== undefined) {
    lines.push(`- Missing allowed directories: ${result.missingAllowedDirsCount}`)
  }
  lines.push(`- Capabilities: ${result.capabilities.join(', ')}`)
  return lines.join('\n')
}

/** Register `ocr_health`. */
export function registerHealthTools(
  server: McpServer,
  adapter: OcrAdapter,
  config: OcrConfig,
): void {
  server.registerTool(
    'ocr_health',
    {
      title: 'Check OCR MCP health',
      description:
        'Report OCR configuration completeness and capabilities without making a paid inference request. Returns backend, engine, endpoint/token configured booleans (never secret values), existing and missing allowed directory counts, and capabilities. ok is false when the endpoint, token, or an existing allowed directory is missing.',
      inputSchema: z.strictObject({
        response_format: responseFormatSchema,
      }),
      annotations: ocrAnnotations,
    },
    async ({ response_format }): Promise<ToolResult> => {
      try {
        const health = adapter.health(config.engine)
        return asToolResult(response_format, renderMarkdown(health), health)
      } catch (error) {
        return ocrErrorResult(error)
      }
    },
  )
}
