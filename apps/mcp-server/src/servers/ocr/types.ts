import type { OcrEngine, OcrRegionMode } from './presets.js'

export type { OcrEngine, OcrRegionMode } from './presets.js'

/** OCR backend selector. */
export type OcrBackend = 'aistudio' | 'mock'

/** Normalized block category. */
export type OcrBlockType = 'text' | 'formula' | 'table' | 'image' | 'unknown'

/** One recognized block in reading order. */
export interface OcrBlock {
  /** Block order index in reading order. */
  index: number
  /** Best-effort block category from API metadata. */
  type: OcrBlockType
  /** Plain text or LaTeX/Markdown content. */
  text: string
  /** Confidence score (0..1) when provided by the engine. */
  confidence?: number
  /** Polygon or rectangle coordinates in pixel space when returned by the API. */
  bbox?: number[] | number[][]
}

/** One page of a full-page OCR result. */
export interface OcrPageResult {
  pageIndex: number
  markdown: string
  blocks: OcrBlock[]
  /**
   * Figure crops referenced by the page Markdown, keyed by the relative path
   * used in the Markdown (for example `imgs/img_in_image_box_....jpg`).
   * Values are `data:image/...;base64,...` URLs or remote pre-signed URLs.
   */
  images?: Record<string, string>
  /** API request trace ID (`logId`) for debugging without logging content. */
  logId?: string
}

/** Normalized result of `ocr_parse_page`. */
export interface OcrParseResult {
  engine: OcrEngine
  backend: OcrBackend
  fileType: 0 | 1
  pageCount: number
  pages: OcrPageResult[]
  warnings: string[]
  privacy: {
    rawImageReturned: false
    visualizeForcedOff: true
  }
}

/** Normalized result of `ocr_recognize_region`. */
export interface OcrRegionResult {
  engine: OcrEngine
  backend: OcrBackend
  mode: OcrRegionMode
  text: string
  confidence?: number
  blocks: OcrBlock[]
  logId?: string
  warnings: string[]
}

/** Result of `ocr_health`; never makes a paid OCR request. */
export interface OcrHealthResult {
  ok: boolean
  backend: OcrBackend
  engine: OcrEngine
  endpointConfigured: boolean
  tokenConfigured: boolean
  /** Number of configured allowed directories that currently exist on disk. */
  allowedDirsCount: number
  /** Number of configured allowed directories missing on disk; omitted when zero. */
  missingAllowedDirsCount?: number
  capabilities: string[]
}
