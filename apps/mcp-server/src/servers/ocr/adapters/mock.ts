import { existsSync, readFileSync } from 'node:fs'
import { CodedError } from '../../../shared/errors.js'
import type { OcrEngine, OcrRegionMode } from '../presets.js'
import type {
  OcrBlock,
  OcrBlockType,
  OcrHealthResult,
  OcrPageResult,
  OcrParseResult,
  OcrRegionResult,
} from '../types.js'
import type { OcrAdapter, OcrParseInput, OcrRegionInput } from './interface.js'

type JsonRecord = Record<string, unknown>

/** A block definition in a mock fixture JSON file. */
export interface MockFixtureBlock {
  type?: OcrBlockType
  text: string
  confidence?: number
  bbox?: number[] | number[][]
}

/** A page definition in a mock fixture JSON file. */
export interface MockFixturePage {
  markdown?: string
  blocks?: MockFixtureBlock[]
  logId?: string
}

/** A region definition in a mock fixture JSON file. */
export interface MockFixtureRegion {
  text?: string
  confidence?: number
  blocks?: MockFixtureBlock[]
  logId?: string
  warnings?: string[]
}

/** Offline fixture shape accepted via `KIDPILOT_OCR_MOCK_FIXTURE`. */
export interface MockFixture {
  pages?: MockFixturePage[]
  warnings?: string[]
  parse?: {
    pages?: MockFixturePage[]
    warnings?: string[]
  }
  regions?: Partial<Record<OcrRegionMode, MockFixtureRegion | string>>
}

/** Options accepted by the offline mock adapter. */
export interface MockAdapterOptions {
  allowedDirs?: string[]
  fixturePath?: string
  fixture?: MockFixture
}

const DEFAULT_FIXTURE: MockFixture = {
  pages: [
    {
      markdown: '# Practice worksheet\n\n1. Compute: 3 + 5 = 8\n2. Solve for x: 2x + 3 = 11, so x = 4',
      blocks: [
        { type: 'text', text: '1. Compute: 3 + 5 = 8' },
        { type: 'formula', text: '2x + 3 = 11' },
        { type: 'text', text: 'x = 4' },
      ],
    },
  ],
  warnings: [],
  regions: {
    ocr: {
      text: '3 + 5 = 8',
      confidence: 0.98,
      blocks: [{ type: 'text', text: '3 + 5 = 8', confidence: 0.98 }],
    },
    formula: {
      text: 'x = 4',
      confidence: 0.97,
      blocks: [{ type: 'formula', text: 'x = 4', confidence: 0.97 }],
    },
    table: {
      text: '| Item | Value |\n| --- | --- |\n| Count | 12 |',
      confidence: 0.95,
      blocks: [{ type: 'table', text: '| Item | Value |\n| --- | --- |\n| Count | 12 |', confidence: 0.95 }],
    },
  },
}

const BLOCK_TYPES: readonly OcrBlockType[] = ['text', 'formula', 'table', 'image', 'unknown']

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asBlockType(value: unknown): OcrBlockType {
  return typeof value === 'string' && (BLOCK_TYPES as readonly string[]).includes(value)
    ? (value as OcrBlockType)
    : 'text'
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function normalizeBbox(value: unknown): number[] | number[][] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  if (value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    return value as number[]
  }
  if (
    value.every(
      (row) =>
        Array.isArray(row) &&
        row.length > 0 &&
        row.every((item) => typeof item === 'number' && Number.isFinite(item)),
    )
  ) {
    return value as number[][]
  }
  return undefined
}

function normalizeBlocks(raw: unknown): OcrBlock[] {
  if (!Array.isArray(raw)) return []
  const blocks: OcrBlock[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const text = typeof entry.text === 'string' ? entry.text : undefined
    if (text === undefined || text.trim() === '') continue
    const block: OcrBlock = {
      index: blocks.length,
      type: asBlockType(entry.type),
      text,
    }
    const confidence = asFiniteNumber(entry.confidence)
    if (confidence !== undefined) block.confidence = confidence
    const bbox = normalizeBbox(entry.bbox)
    if (bbox !== undefined) block.bbox = bbox
    blocks.push(block)
  }
  return blocks
}

function normalizePages(rawPages: unknown): MockFixturePage[] | undefined {
  if (!Array.isArray(rawPages)) return undefined
  const pages: MockFixturePage[] = []
  for (const entry of rawPages) {
    if (!isRecord(entry)) continue
    const page: MockFixturePage = {}
    if (typeof entry.markdown === 'string') page.markdown = entry.markdown
    if (Array.isArray(entry.blocks)) page.blocks = normalizeBlocks(entry.blocks)
    if (typeof entry.logId === 'string') page.logId = entry.logId
    pages.push(page)
  }
  return pages
}

function normalizeRegions(raw: unknown): MockFixture['regions'] {
  if (!isRecord(raw)) return undefined
  const regions: Partial<Record<OcrRegionMode, MockFixtureRegion>> = {}
  for (const mode of ['ocr', 'formula', 'table'] as const) {
    const entry = raw[mode]
    if (typeof entry === 'string') {
      regions[mode] = { text: entry }
      continue
    }
    if (!isRecord(entry)) continue
    const region: MockFixtureRegion = {}
    if (typeof entry.text === 'string') region.text = entry.text
    if (Array.isArray(entry.blocks)) region.blocks = normalizeBlocks(entry.blocks)
    const confidence = asFiniteNumber(entry.confidence)
    if (confidence !== undefined) region.confidence = confidence
    if (typeof entry.logId === 'string') region.logId = entry.logId
    if (Array.isArray(entry.warnings)) {
      region.warnings = entry.warnings.filter((item): item is string => typeof item === 'string')
    }
    regions[mode] = region
  }
  return regions
}

function normalizeFixture(raw: unknown): MockFixture {
  if (!isRecord(raw)) {
    throw new CodedError('OCR_CONFIG_INVALID', 'Mock fixture JSON must contain an object.')
  }
  const source = isRecord(raw.parse) ? raw.parse : raw
  const fixture: MockFixture = {}
  const pages = normalizePages(source.pages ?? raw.pages)
  if (pages !== undefined) fixture.pages = pages
  const warnings = (source.warnings ?? raw.warnings) as unknown
  if (Array.isArray(warnings)) {
    fixture.warnings = warnings.filter((item): item is string => typeof item === 'string')
  }
  const regions = normalizeRegions(raw.regions)
  if (regions !== undefined) fixture.regions = regions
  return fixture
}

function mergeFixture(base: MockFixture, override: MockFixture): MockFixture {
  const pages = override.pages ?? override.parse?.pages
  const warnings = override.warnings ?? override.parse?.warnings
  const merged: MockFixture = {
    pages: pages ?? base.pages,
    warnings: warnings ?? base.warnings,
    regions: { ...base.regions, ...override.regions },
  }
  return merged
}

function loadFixture(options: MockAdapterOptions): MockFixture {
  if (options.fixture) return mergeFixture(DEFAULT_FIXTURE, normalizeFixture(options.fixture))
  if (!options.fixturePath) return DEFAULT_FIXTURE
  let text: string
  try {
    text = readFileSync(options.fixturePath, 'utf8')
  } catch {
    throw new CodedError('OCR_CONFIG_INVALID', 'KIDPILOT_OCR_MOCK_FIXTURE cannot be read.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new CodedError('OCR_CONFIG_INVALID', 'KIDPILOT_OCR_MOCK_FIXTURE is not valid JSON.')
  }
  return mergeFixture(DEFAULT_FIXTURE, normalizeFixture(parsed))
}

function capabilities(): string[] {
  return [
    'ocr_health',
    'ocr_parse_page',
    'ocr_recognize_region',
    'region_modes:ocr,formula,table',
    'formats:pdf,png,jpeg,webp',
  ]
}

/** Offline adapter that returns deterministic fixture data without network calls. */
export class MockOcrAdapter implements OcrAdapter {
  readonly backend = 'mock' as const
  private readonly fixture: MockFixture
  private readonly allowedDirs: string[]

  constructor(options: MockAdapterOptions = {}) {
    this.fixture = loadFixture(options)
    this.allowedDirs = options.allowedDirs ?? []
  }

  health(engine: OcrEngine): OcrHealthResult {
    const existingDirs = this.allowedDirs.filter((dir) => existsSync(dir))
    const missingAllowedDirsCount = this.allowedDirs.length - existingDirs.length
    const health: OcrHealthResult = {
      ok: existingDirs.length > 0,
      backend: this.backend,
      engine,
      endpointConfigured: false,
      tokenConfigured: false,
      allowedDirsCount: existingDirs.length,
      capabilities: capabilities(),
    }
    if (missingAllowedDirsCount > 0) health.missingAllowedDirsCount = missingAllowedDirsCount
    return health
  }

  async parsePage(input: OcrParseInput): Promise<OcrParseResult> {
    if (input.signal?.aborted) {
      throw new CodedError('OCR_API_ERROR', 'OCR request was cancelled.')
    }
    const sourcePages = this.fixture.pages ?? this.fixture.parse?.pages ?? []
    const pages: OcrPageResult[] = sourcePages.map((source, pageIndex) => {
      const blocks = normalizeBlocks(source.blocks)
      const markdown = source.markdown ?? blocks.map((block) => block.text).join('\n')
      const page: OcrPageResult = { pageIndex, markdown, blocks }
      if (source.logId !== undefined) page.logId = source.logId
      return page
    })
    return {
      engine: input.engine,
      backend: this.backend,
      fileType: input.fileType,
      pageCount: pages.length,
      pages,
      warnings: this.fixture.warnings ?? this.fixture.parse?.warnings ?? [],
      privacy: {
        rawImageReturned: false,
        visualizeForcedOff: true,
      },
    }
  }

  async recognizeRegion(input: OcrRegionInput): Promise<OcrRegionResult> {
    if (input.signal?.aborted) {
      throw new CodedError('OCR_API_ERROR', 'OCR request was cancelled.')
    }
    const regions = this.fixture.regions ?? DEFAULT_FIXTURE.regions ?? {}
    const configured = regions[input.mode]
    const region: MockFixtureRegion =
      typeof configured === 'string' ? { text: configured } : configured ?? {}
    const blocks = normalizeBlocks(region.blocks)
    const output: OcrRegionResult = {
      engine: input.engine,
      backend: this.backend,
      mode: input.mode,
      text: region.text ?? blocks.map((block) => block.text).join('\n'),
      blocks,
      warnings: region.warnings ?? [],
    }
    if (region.confidence !== undefined) output.confidence = region.confidence
    if (region.logId !== undefined) output.logId = region.logId
    return output
  }
}

/** Create an offline fixture adapter for tests and local M1 development. */
export function createMockAdapter(options: MockAdapterOptions = {}): OcrAdapter {
  return new MockOcrAdapter(options)
}
