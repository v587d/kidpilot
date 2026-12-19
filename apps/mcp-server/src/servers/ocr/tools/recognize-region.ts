import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import {
  asToolResult,
  CHARACTER_LIMIT,
  responseFormatSchema,
  type Format,
  type ToolResult,
} from '../../../shared/format.js'
import type { OcrAdapter } from '../adapters/interface.js'
import type { OcrConfig } from '../config.js'
import type { OcrRegionMode } from '../presets.js'
import { loadValidatedFile } from '../security.js'
import type { OcrRegionResult } from '../types.js'
import { ocrAnnotations, ocrErrorResult } from './common.js'

function renderMarkdown(result: OcrRegionResult): string {
  const lines: string[] = [
    `# OCR region result: ${result.mode}`,
    '',
    `- Engine: ${result.engine}`,
    `- Backend: ${result.backend}`,
  ]
  if (result.confidence !== undefined) {
    lines.push(`- Confidence: ${result.confidence.toFixed(4)}`)
  }
  if (result.logId) lines.push(`- Log ID: ${result.logId}`)
  if (result.warnings.length > 0) {
    lines.push('', '## Warnings', ...result.warnings.map((warning) => `- ${warning}`))
  }
  lines.push('', '## Text', '', result.text || '_No text recognized._')
  return lines.join('\n')
}

function renderText(result: OcrRegionResult, format: Format): string {
  const toolResult = asToolResult(format, renderMarkdown(result), result)
  return toolResult.content[0]?.text ?? ''
}

function limitWarning(result: OcrRegionResult, format: Format): OcrRegionResult {
  if (renderText(result, format).length <= CHARACTER_LIMIT) return result
  return {
    ...result,
    warnings: [
      ...result.warnings,
      `Result exceeds ${CHARACTER_LIMIT} characters; use a tighter crop or rely on client truncation.`,
    ],
  }
}

/** Register `ocr_recognize_region`. */
export function registerRecognizeRegionTools(
  server: McpServer,
  adapter: OcrAdapter,
  config: OcrConfig,
): void {
  server.registerTool(
    'ocr_recognize_region',
    {
      title: 'Recognize a cropped question region',
      description:
        'Validate a cropped local image inside KIDPILOT_OCR_ALLOWED_DIRS and re-recognize it as plain OCR text, a math formula (LaTeX-friendly), or a table. Use for low-confidence questions or formulas from ocr_parse_page; returns normalized text/blocks without raw images and without grading judgments.',
      inputSchema: z.strictObject({
        filePath: z
          .string()
          .min(1)
          .describe('Absolute local path to a cropped PNG, JPEG, WebP, or PDF inside KIDPILOT_OCR_ALLOWED_DIRS.'),
        mode: z
          .enum(['ocr', 'formula', 'table'])
          .describe('Recognition mode: plain text (ocr), formula, or table.'),
        response_format: responseFormatSchema,
      }),
      annotations: ocrAnnotations,
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const file = await loadValidatedFile(
          args.filePath,
          config.allowedDirs,
          config.maxImageBytes,
        )
        const result = await adapter.recognizeRegion({
          fileBase64: file.base64,
          fileType: file.fileType,
          engine: config.engine,
          mode: args.mode as OcrRegionMode,
          signal: ctx.mcpReq.signal,
        })
        const bounded = limitWarning(result, args.response_format)
        return asToolResult(args.response_format, renderMarkdown(bounded), bounded)
      } catch (error) {
        return ocrErrorResult(error)
      }
    },
  )
}
