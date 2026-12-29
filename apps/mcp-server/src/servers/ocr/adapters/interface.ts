import type { OcrEngine, OcrRegionMode } from '../presets.js'
import type {
  OcrBackend,
  OcrHealthResult,
  OcrParseResult,
  OcrRegionResult,
} from '../types.js'

/** Input for full-page parsing. */
export interface OcrParseInput {
  fileBase64: string
  fileType: 0 | 1
  engine: OcrEngine
  enableChart?: boolean
  useDocUnwarping?: boolean
  lowContrastHandwriting?: boolean
  /** Optional PDF page ranges passed to the OCR API, e.g. `33-34` or `2,4-6`. */
  pageRanges?: string
  signal?: AbortSignal
}

/** Input for cropped-region recognition. */
export interface OcrRegionInput {
  fileBase64: string
  fileType: 0 | 1
  engine: OcrEngine
  mode: OcrRegionMode
  signal?: AbortSignal
}

/** Backend adapter contract shared by AI Studio HTTP and offline mock. */
export interface OcrAdapter {
  readonly backend: OcrBackend
  health(engine: OcrEngine): OcrHealthResult
  parsePage(input: OcrParseInput): Promise<OcrParseResult>
  recognizeRegion(input: OcrRegionInput): Promise<OcrRegionResult>
}
