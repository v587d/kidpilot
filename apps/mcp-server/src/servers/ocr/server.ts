import { McpServer } from '@modelcontextprotocol/server'
import type { OcrAdapter } from './adapters/interface.js'
import type { OcrConfig } from './config.js'
import { registerHealthTools } from './tools/health.js'
import { registerParsePageTools } from './tools/parse-page.js'
import { registerRecognizeRegionTools } from './tools/recognize-region.js'

/** MCP server implementation name. */
export const OCR_SERVER_NAME = 'kidpilot-ocr'
/** MCP server implementation version. */
export const OCR_SERVER_VERSION = '0.5.0'

/** Model-facing guidance published through MCP server instructions. */
export const OCR_SERVER_INSTRUCTIONS = [
  'KidPilot OCR parses homework/exam images and PDFs into text, LaTeX, Markdown, and reading-order blocks using the configured PaddleOCR backend.',
  'Local filePath inputs must resolve inside KIDPILOT_OCR_ALLOWED_DIRS; files are validated by real path, size, and magic bytes before upload. Visual output is forced off and raw images are never returned.',
  'Tools: ocr_health checks configuration without a paid OCR call; ocr_parse_page parses a full page or PDF (PDF-only optional pageRanges such as "33-34"); ocr_recognize_region re-recognizes a cropped region as ocr, formula, or table.',
  'The OCR API returns only text/LaTeX/Markdown/coordinates; it does not grade answers or produce red-cross/red-check grading marks, suspected-lucky-guess labels, or draft contradiction labels. Downstream agents must combine OCR output with a multimodal model and the curriculum MCP check_answer tool for grading and mistake analysis.',
  'Privacy: file bytes are sent Base64-encoded to the configured OCR endpoint; never pass credentials or unintended personal data, and treat returned content as model-visible.',
].join(' ')

/** Build a fresh transport-agnostic OCR MCP server using one adapter and config. */
export function createOcrServer(adapter: OcrAdapter, config: OcrConfig): McpServer {
  const server = new McpServer(
    { name: OCR_SERVER_NAME, version: OCR_SERVER_VERSION },
    {
      instructions: OCR_SERVER_INSTRUCTIONS,
      logger: {
        debug: (...args: unknown[]) => console.error(...args),
        warn: (...args: unknown[]) => console.error(...args),
      },
    },
  )
  registerHealthTools(server, adapter, config)
  registerParsePageTools(server, adapter, config)
  registerRecognizeRegionTools(server, adapter, config)
  return server
}
