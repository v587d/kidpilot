import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { CodedError } from '../apps/mcp-server/src/shared/errors.js'
import {
  DEFAULT_OCR_JOB_URL,
  loadOcrConfig,
  type OcrConfig,
} from '../apps/mcp-server/src/servers/ocr/config.js'
import {
  buildPagePayload,
  buildRegionPayload,
  type OcrEngine,
  type OcrRegionMode,
} from '../apps/mcp-server/src/servers/ocr/presets.js'
import { loadValidatedFile } from '../apps/mcp-server/src/servers/ocr/security.js'
import { createAiStudioHttpAdapter } from '../apps/mcp-server/src/servers/ocr/adapters/aistudio-http.js'
import { createMockAdapter } from '../apps/mcp-server/src/servers/ocr/adapters/mock.js'
import { createOcrServer } from '../apps/mcp-server/src/servers/ocr/server.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PNG_BASE64 = PNG_BYTES.toString('base64')
const SECRET_TOKEN = 'secret-token-value'

function firstText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  return content.find((block) => block.type === 'text')?.text ?? ''
}

async function expectOcrError(promise: Promise<unknown>, code: string): Promise<CodedError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(CodedError)
    expect((error as CodedError).code).toBe(code)
    return error as CodedError
  }
  throw new Error(`Expected CodedError ${code}, but the promise resolved.`)
}

function mockFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const requestInit = init ?? {}
    calls.push({ url, init: requestInit })
    return handler(url, requestInit)
  }) as typeof fetch
  return { fetchImpl, calls }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('OCR API presets', () => {
  it('forces visualize off and tunes full-page flags for each engine', () => {
    const engines: OcrEngine[] = ['vl', 'structure', 'ppocr']
    for (const engine of engines) {
      const base = buildPagePayload(engine)
      expect(base.visualize).toBe(false)
      expect(Object.values(base).every((value) => value !== undefined)).toBe(true)
      const tuned = buildPagePayload(engine, {
        enableChart: true,
        useDocUnwarping: true,
        lowContrastHandwriting: true,
      })
      expect(tuned.visualize).toBe(false)
      expect(tuned.useChartRecognition).toBe(engine === 'ppocr' ? undefined : true)
      expect(tuned.layoutThreshold).toBe(engine === 'ppocr' ? undefined : 0.4)
      if (engine === 'ppocr') {
        expect(tuned.useDocUnwarping).toBe(true)
      }
    }

    expect(buildPagePayload('vl')).toMatchObject({
      layoutShapeMode: 'poly',
      layoutNms: true,
      layoutMergeBboxesMode: 'large',
      temperature: 0,
      repetitionPenalty: 1.08,
      showFormulaNumber: false,
      visualize: false,
    })
    expect(buildPagePayload('structure')).toMatchObject({
      useFormulaRecognition: true,
      useTableRecognition: true,
      useSealRecognition: false,
      visualize: false,
    })
    expect(buildPagePayload('ppocr')).toMatchObject({
      useDocUnwarping: false,
      useTextlineOrientation: true,
      visualize: false,
    })
  })

  it('requires VL region layout off with promptLabel and covers structure/ppocr', () => {
    for (const mode of ['ocr', 'formula', 'table'] as OcrRegionMode[]) {
      const vl = buildRegionPayload('vl', mode)
      expect(vl.visualize).toBe(false)
      expect(vl.useLayoutDetection).toBe(false)
      expect(vl.promptLabel).toBe(mode)
      if (mode === 'formula') expect(vl.minPixels).toBe(512 * 512)
      else expect('minPixels' in vl).toBe(false)

      const structure = buildRegionPayload('structure', mode)
      expect(structure.visualize).toBe(false)
      expect(structure.useFormulaRecognition).toBe(mode === 'formula')
      expect(structure.useTableRecognition).toBe(mode === 'table')

      const ppocr = buildRegionPayload('ppocr', mode)
      expect(ppocr.visualize).toBe(false)
      expect(ppocr.useTextlineOrientation).toBe(true)
    }
    for (const engine of ['vl', 'structure', 'ppocr'] as OcrEngine[]) {
      for (const mode of ['ocr', 'formula', 'table'] as OcrRegionMode[]) {
        const payload = buildRegionPayload(engine, mode)
        expect(Object.values(payload).every((value) => value !== undefined)).toBe(true)
      }
    }
  })
})

describe('OCR configuration', () => {
  const baseEnv = {
    PADDLE_JOB_URL: 'https://ocr.example.test/api',
    PADDLE_OCR_TOKEN: SECRET_TOKEN,
    KIDPILOT_OCR_ALLOWED_DIRS: '/tmp/a, /tmp/b',
  }

  it('loads defaults and validates AI Studio configuration', () => {
    const config = loadOcrConfig(baseEnv)
    expect(config.backend).toBe('aistudio')
    expect(config.engine).toBe('vl')
    expect(config.timeoutMs).toBe(120_000)
    expect(config.pollIntervalMs).toBe(5_000)
    expect(config.pollTimeoutMs).toBe(300_000)
    expect(config.model).toBeUndefined()
    expect(config.maxImageBytes).toBe(50 * 1024 * 1024)
    expect(config.apiUrl).toBe('https://ocr.example.test/api')
    expect(config.token).toBe(SECRET_TOKEN)
    expect(config.allowedDirs).toHaveLength(2)
  })

  it('defaults PADDLE_JOB_URL to the official AI Studio job endpoint', () => {
    const config = loadOcrConfig({ PADDLE_OCR_TOKEN: SECRET_TOKEN })
    expect(config.backend).toBe('aistudio')
    expect(config.engine).toBe('vl')
    expect(config.apiUrl).toBe(DEFAULT_OCR_JOB_URL)
    expect(DEFAULT_OCR_JOB_URL).toBe('https://paddleocr.aistudio-app.com/api/v2/ocr/jobs')
  })

  it('supports mock mode without API URL/token and validates numeric limits', () => {
    const config = loadOcrConfig({
      BACKEND: 'mock',
      PADDLE_OCR_ENGINE: 'structure',
      KIDPILOT_OCR_TIMEOUT_MS: '1500',
      KIDPILOT_OCR_POLL_INTERVAL_MS: '250',
      KIDPILOT_OCR_POLL_TIMEOUT_MS: '9000',
      PADDLE_OCR_MODEL: 'PaddleOCR-VL-1.6',
      KIDPILOT_OCR_MAX_IMAGE_BYTES: '2048',
      KIDPILOT_OCR_ALLOWED_DIRS: '/tmp/allowed',
      KIDPILOT_OCR_MOCK_FIXTURE: '/tmp/fixture.json',
    })
    expect(config.backend).toBe('mock')
    expect(config.engine).toBe('structure')
    expect(config.apiUrl).toBeUndefined()
    expect(config.token).toBeUndefined()
    expect(config.timeoutMs).toBe(1500)
    expect(config.pollIntervalMs).toBe(250)
    expect(config.pollTimeoutMs).toBe(9000)
    expect(config.model).toBe('PaddleOCR-VL-1.6')
    expect(config.maxImageBytes).toBe(2048)
    expect(config.mockFixture).toBe(resolve('/tmp/fixture.json'))
  })

  it('defaults KIDPILOT_OCR_ALLOWED_DIRS to <DSH_HOME>/storages/kidpilot-uploads when omitted', () => {
    const withDshHome = loadOcrConfig({
      BACKEND: 'mock',
      DSH_HOME: '/tmp/custom-dsh-home',
    })
    expect(withDshHome.allowedDirs).toEqual([resolve('/tmp/custom-dsh-home', 'storages', 'kidpilot-uploads')])

    const withoutDshHome = loadOcrConfig({ BACKEND: 'mock' })
    expect(withoutDshHome.allowedDirs[0]).toMatch(/\.dsh[\\/]storages[\\/]kidpilot-uploads$/)
  })

  it('fails loud for invalid values without leaking the token', () => {
    expect(() => loadOcrConfig({ ...baseEnv, BACKEND: 'local' })).toThrow(/BACKEND/)
    expect(() => loadOcrConfig({ ...baseEnv, PADDLE_OCR_ENGINE: 'v2' })).toThrow(
      /PADDLE_OCR_ENGINE/,
    )
    expect(() => loadOcrConfig({ ...baseEnv, PADDLE_JOB_URL: 'ftp://x' })).toThrow(
      /PADDLE_JOB_URL/,
    )
    expect(() => loadOcrConfig({ ...baseEnv, PADDLE_OCR_TOKEN: '' })).toThrow(
      /PADDLE_OCR_TOKEN/,
    )
    expect(() => loadOcrConfig({ ...baseEnv, KIDPILOT_OCR_ALLOWED_DIRS: ' , ' })).toThrow(
      /KIDPILOT_OCR_ALLOWED_DIRS/,
    )
    expect(() => loadOcrConfig({ ...baseEnv, KIDPILOT_OCR_TIMEOUT_MS: '0' })).toThrow(
      /KIDPILOT_OCR_TIMEOUT_MS/,
    )
    try {
      loadOcrConfig({ ...baseEnv, PADDLE_OCR_ENGINE: 'invalid' })
    } catch (error) {
      expect((error as Error).message).not.toContain(SECRET_TOKEN)
    }
  })
})

describe('OCR file security', () => {
  let root: string
  let allowedDir: string
  let siblingDir: string
  let pngPath: string
  let jpgPath: string
  let webpPath: string
  let pdfPath: string
  let textPath: string
  let bigPath: string
  let linkedPath: string
  let linkCreated = false

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'kidpilot-ocr-security-'))
    allowedDir = join(root, 'allowed')
    siblingDir = join(root, 'allowed-evil')
    await mkdir(allowedDir)
    await mkdir(siblingDir)
    pngPath = join(allowedDir, 'page.png')
    jpgPath = join(allowedDir, 'page.jpg')
    webpPath = join(allowedDir, 'page.webp')
    pdfPath = join(allowedDir, 'page.pdf')
    textPath = join(allowedDir, 'notes.txt')
    bigPath = join(allowedDir, 'big.png')
    linkedPath = join(allowedDir, 'linked')
    await writeFile(pngPath, PNG_BYTES)
    await writeFile(jpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))
    await writeFile(
      webpPath,
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from([1, 2])]),
    )
    await writeFile(pdfPath, Buffer.from('%PDF-1.4\n%%EOF\n'))
    await writeFile(textPath, 'not an image')
    await writeFile(bigPath, Buffer.concat([PNG_BYTES, Buffer.alloc(2048)]))
    await writeFile(join(siblingDir, 'escape.png'), PNG_BYTES)
    try {
      await symlink(siblingDir, linkedPath, 'junction')
      linkCreated = true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EACCES') throw error
    }
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('accepts PNG, JPEG, WebP, and PDF by magic bytes', async () => {
    const max = 1024
    const png = await loadValidatedFile(pngPath, [allowedDir], max)
    expect(png.fileType).toBe(1)
    expect(png.base64).toBe(PNG_BASE64)
    expect(png.byteLength).toBe(PNG_BYTES.byteLength)
    expect((await loadValidatedFile(jpgPath, [allowedDir], max)).fileType).toBe(1)
    expect((await loadValidatedFile(webpPath, [allowedDir], max)).fileType).toBe(1)
    expect((await loadValidatedFile(pdfPath, [allowedDir], max)).fileType).toBe(0)
  })

  it('blocks path traversal, siblings with shared prefixes, directories, and missing files', async () => {
    await expectOcrError(
      loadValidatedFile(join(allowedDir, '..', 'allowed-evil', 'escape.png'), [allowedDir], 1024),
      'OCR_PATH_DENIED',
    )
    await expectOcrError(
      loadValidatedFile(join(siblingDir, 'escape.png'), [allowedDir], 1024),
      'OCR_PATH_DENIED',
    )
    await expectOcrError(loadValidatedFile(allowedDir, [allowedDir], 1024), 'OCR_PATH_DENIED')
    await expectOcrError(
      loadValidatedFile(join(allowedDir, 'missing.png'), [allowedDir], 1024),
      'OCR_PATH_DENIED',
    )
  })

  it('blocks symlinks/junctions escaping allowed directories when supported', async (ctx) => {
    if (!linkCreated) {
      ctx.skip()
    }
    await expectOcrError(
      loadValidatedFile(join(linkedPath, 'escape.png'), [allowedDir], 1024),
      'OCR_PATH_DENIED',
    )
  })

  it('rejects oversized and unsupported files', async () => {
    const oversized = await expectOcrError(
      loadValidatedFile(bigPath, [allowedDir], 1024),
      'OCR_IMAGE_TOO_LARGE',
    )
    expect(oversized.message).toContain('1024')
    await expectOcrError(
      loadValidatedFile(textPath, [allowedDir], 1024),
      'OCR_UNSUPPORTED_FORMAT',
    )
  })

  it('fails with a config error when no configured allowed directory exists', async () => {
    const missingDir = join(root, 'does-not-exist')
    const error = await expectOcrError(loadValidatedFile(pngPath, [missingDir], 1024), 'OCR_CONFIG_INVALID')
    expect(error.message).toContain('KIDPILOT_OCR_ALLOWED_DIRS')
  })
})

describe('AI Studio HTTP adapter (async jobs)', () => {
  const adapterOptions = {
    apiUrl: 'https://ocr.example.test/api',
    token: SECRET_TOKEN,
    timeoutMs: 5000,
    pollIntervalMs: 1,
    pollTimeoutMs: 5000,
    allowedDirs: ['/tmp'],
    resolveHost: async () => ['93.184.216.34'],
  }

  function mockJobFetch(options: {
    result?: Record<string, unknown>
    lines?: string[]
    states?: string[]
    logId?: string
    failMessage?: string
  }) {
    const states = options.states ?? ['running', 'done']
    let pollIndex = 0
    return mockFetch((url, init) => {
      if (init.method === 'POST') {
        return jsonResponse({ code: 0, msg: 'success', data: { jobId: 'job-1' } })
      }
      if (url.endsWith('/job-1')) {
        const state = states[Math.min(pollIndex, states.length - 1)] ?? 'done'
        pollIndex += 1
        if (state === 'failed') {
          return jsonResponse({ code: 0, data: { state: 'failed', errorMsg: options.failMessage ?? 'OCR failed' } })
        }
        if (state === 'done') {
          return jsonResponse({
            code: 0,
            data: {
              state: 'done',
              ...(options.logId ? { logId: options.logId } : {}),
              resultUrl: { jsonUrl: 'https://ocr.example.test/result.jsonl' },
            },
          })
        }
        return jsonResponse({ code: 0, data: { state, extractProgress: { totalPages: 1, extractedPages: 0 } } })
      }
      if (url === 'https://ocr.example.test/result.jsonl') {
        const lines = options.lines ?? [JSON.stringify({ result: options.result ?? {} })]
        return new Response(lines.join('\n'), {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson' },
        })
      }
      throw new Error(`unexpected URL ${url}`)
    })
  }

  it('submits a multipart job, polls asynchronously, and normalizes layoutParsingResults', async () => {
    const rawImage = 'RAW_IMAGE_BASE64_SHOULD_NOT_LEAK'
    const { fetchImpl, calls } = mockJobFetch({
      logId: 'log-123',
      result: {
        layoutParsingResults: [
          {
            markdown: { text: '# Homework\n\n1. 2x + 3 = 11' },
            prunedResult: {
              parsing_res_list: [
                { block_label: 'text', block_content: '1.', block_bbox: [0, 0, 10, 10] },
                {
                  block_label: 'formula',
                  block_content: '2x + 3 = 11',
                  block_score: 0.91,
                  block_bbox: [
                    [0, 20],
                    [100, 20],
                    [100, 40],
                    [0, 40],
                  ],
                },
                { block_label: 'table', block_content: '| A | B |', block_score: 0.88 },
              ],
            },
          },
          {
            markdown: { text: 'second page fallback' },
            prunedResult: 'not json',
            ocrImage: rawImage,
          },
        ],
      },
    })
    const adapter = createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl })
    const result = await adapter.parsePage({
      fileBase64: PNG_BASE64,
      fileType: 1,
      engine: 'vl',
      enableChart: true,
      lowContrastHandwriting: true,
    })

    expect(result.engine).toBe('vl')
    expect(result.backend).toBe('aistudio')
    expect(result.pageCount).toBe(2)
    expect(result.privacy).toEqual({ rawImageReturned: false, visualizeForcedOff: true })
    expect(result.pages[0]).toMatchObject({
      pageIndex: 0,
      markdown: '# Homework\n\n1. 2x + 3 = 11',
      logId: 'log-123',
    })
    const blocks = result.pages[0]!.blocks
    expect(blocks.map((block) => block.type)).toEqual(['text', 'formula', 'table'])
    expect(blocks[1]).toMatchObject({ text: '2x + 3 = 11', confidence: 0.91 })
    expect(blocks[1]!.bbox).toHaveLength(4)
    expect(result.pages[1]).toMatchObject({
      pageIndex: 1,
      markdown: 'second page fallback',
      blocks: [{ index: 0, type: 'text', text: 'second page fallback' }],
      logId: 'log-123',
    })
    expect(result.warnings.some((warning) => warning.includes('Page 1'))).toBe(true)
    expect(JSON.stringify(result)).not.toContain(rawImage)
    expect(JSON.stringify(result)).not.toContain('data:image')

    expect(calls).toHaveLength(4)
    expect(calls[0]!.url).toBe('https://ocr.example.test/api')
    expect(calls[0]!.init.method).toBe('POST')
    const submitHeaders = calls[0]!.init.headers as Record<string, string>
    expect(submitHeaders.Authorization).toBe(`Bearer ${SECRET_TOKEN}`)
    expect(submitHeaders['Content-Type']).toBeUndefined()
    const form = calls[0]!.init.body as FormData
    expect(form.get('model')).toBe('PaddleOCR-VL-1.8')
    const optional = JSON.parse(String(form.get('optionalPayload'))) as Record<string, unknown>
    expect(optional).toMatchObject({
      visualize: false,
      returnMarkdownImages: true,
      useChartRecognition: true,
      layoutThreshold: 0.4,
      useLayoutDetection: true,
    })
    const file = form.get('file') as File
    expect(file.name).toBe('upload.png')
    expect(file.size).toBe(PNG_BYTES.length)

    expect(calls[1]!.url).toBe('https://ocr.example.test/api/job-1')
    expect(calls[1]!.init.method).toBe('GET')
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET_TOKEN}`)
    expect(calls[2]!.url).toBe('https://ocr.example.test/api/job-1')
    expect(calls[3]!.url).toBe('https://ocr.example.test/result.jsonl')
    expect(calls[3]!.init.method).toBe('GET')
    expect(calls[3]!.init.headers).toBeUndefined()
  })

  it('forwards PDF pageRanges to the AI Studio multipart form', async () => {
    const { fetchImpl, calls } = mockJobFetch({
      result: { layoutParsingResults: [{ markdown: { text: '# Page 33' } }] },
    })
    const adapter = createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl })
    const pdfBase64 = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1').toString('base64')
    const result = await adapter.parsePage({
      fileBase64: pdfBase64,
      fileType: 0,
      engine: 'vl',
      pageRanges: '33-34',
    })
    expect(result.fileType).toBe(0)
    expect(result.pages[0]?.markdown).toBe('# Page 33')
    const form = calls[0]!.init.body as FormData
    expect(form.get('pageRanges')).toBe('33-34')
    const file = form.get('file') as File
    expect(file.name).toBe('upload.pdf')
  })

  it('keeps figure crops from markdown.images as data URLs without embedding them in markdown text', async () => {
    const jpegBase64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]).toString('base64')
    const pngDataUrl = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(48, 1)]).toString('base64')}`
    const { fetchImpl } = mockJobFetch({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: '看图回答\n<div style="text-align: center;"><img src="imgs/img_in_image_box_1_2_3_4.jpg" /></div>\n![](imgs/img_in_image_box_5_6_7_8.png)',
              images: {
                'imgs/img_in_image_box_1_2_3_4.jpg': jpegBase64,
                './imgs/img_in_image_box_5_6_7_8.png': pngDataUrl,
                'imgs/empty.jpg': '',
              },
            },
            prunedResult: { parsing_res_list: [{ block_label: 'text', block_content: '看图回答' }] },
          },
        ],
      },
    })
    const adapter = createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl })
    const result = await adapter.parsePage({ fileBase64: PNG_BASE64, fileType: 1, engine: 'vl' })
    expect(result.pages[0]!.markdown).toContain('imgs/img_in_image_box_1_2_3_4.jpg')
    expect(result.pages[0]!.images).toEqual({
      'imgs/img_in_image_box_1_2_3_4.jpg': `data:image/jpeg;base64,${jpegBase64}`,
      'imgs/img_in_image_box_5_6_7_8.png': pngDataUrl,
    })
    expect(JSON.stringify(result.pages[0]!.blocks)).not.toContain(jpegBase64)
  })

  it('normalizes ocrResults rows from an async PP-OCR job', async () => {
    const { fetchImpl, calls } = mockJobFetch({
      logId: '456',
      result: {
        ocrResults: [
          {
            ocrImage: 'RAW_OCR_IMAGE',
            prunedResult: {
              rec_texts: ['1+1=2', 'hello'],
              rec_scores: [0.99, 0.87],
              rec_polys: [
                [
                  [0, 0],
                  [10, 0],
                  [10, 10],
                  [0, 10],
                ],
                [
                  [0, 20],
                  [20, 20],
                  [20, 30],
                  [0, 30],
                ],
              ],
            },
          },
        ],
      },
    })
    const adapter = createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl })
    const result = await adapter.parsePage({
      fileBase64: PNG_BASE64,
      fileType: 1,
      engine: 'ppocr',
    })
    expect(result.pageCount).toBe(1)
    expect(result.pages[0]).toMatchObject({
      pageIndex: 0,
      markdown: '1+1=2\nhello',
      logId: '456',
    })
    expect(result.pages[0]!.blocks).toEqual([
      expect.objectContaining({ index: 0, type: 'text', text: '1+1=2', confidence: 0.99 }),
      expect.objectContaining({ index: 1, type: 'text', text: 'hello', confidence: 0.87 }),
    ])
    expect(result.pages[0]!.blocks[0]!.bbox).toHaveLength(4)
    expect(JSON.stringify(result)).not.toContain('RAW_OCR_IMAGE')
    const form = calls[0]!.init.body as FormData
    expect(form.get('model')).toBe('PP-OCRv6')
    const optional = JSON.parse(String(form.get('optionalPayload'))) as Record<string, unknown>
    expect(optional.visualize).toBe(false)
    expect(optional.useDocUnwarping).toBe(false)
  })

  it('normalizes cropped-region async responses and sends region preset flags', async () => {
    const { fetchImpl, calls } = mockJobFetch({
      logId: 'region-log',
      result: {
        layoutParsingResults: [
          {
            markdown: { text: 'x = 4' },
            prunedResult: {
              parsing_res_list: [
                { block_label: 'formula', block_content: 'x = 4', block_score: 0.9 },
              ],
            },
          },
        ],
      },
    })
    const adapter = createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl })
    const result = await adapter.recognizeRegion({
      fileBase64: PNG_BASE64,
      fileType: 1,
      engine: 'vl',
      mode: 'formula',
    })
    expect(result).toMatchObject({
      engine: 'vl',
      backend: 'aistudio',
      mode: 'formula',
      text: 'x = 4',
      logId: 'region-log',
    })
    expect(result.confidence).toBeCloseTo(0.9)
    expect(result.blocks[0]).toMatchObject({ type: 'formula', text: 'x = 4', confidence: 0.9 })
    const form = calls[0]!.init.body as FormData
    const optional = JSON.parse(String(form.get('optionalPayload'))) as Record<string, unknown>
    expect(optional.useLayoutDetection).toBe(false)
    expect(optional.promptLabel).toBe('formula')
    expect(optional.minPixels).toBe(512 * 512)
    expect(optional.visualize).toBe(false)
  })

  it('supports a configured model override', async () => {
    const { fetchImpl, calls } = mockJobFetch({ result: { layoutParsingResults: [] } })
    const adapter = createAiStudioHttpAdapter({
      ...adapterOptions,
      model: 'PaddleOCR-VL-1.6',
      fetchImpl,
    })
    await adapter.parsePage({ fileBase64: PNG_BASE64, fileType: 1, engine: 'vl' })
    const form = calls[0]!.init.body as FormData
    expect(form.get('model')).toBe('PaddleOCR-VL-1.6')
  })

  it('reports HTTP, API, job, invalid response, and timeout errors without leaking secrets', async () => {
    const http500 = mockFetch(() => new Response('nope', { status: 500 }))
    const httpFailure = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: http500.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_API_ERROR',
    )
    expect(httpFailure.message).toContain('HTTP 500')
    expect(httpFailure.message).toContain('nope')

    const http500Json = mockFetch(() => jsonResponse({
      traceId: 'trace-123',
      code: 500,
      msg: 'Internal Server Error',
    }, 500))
    const httpJsonFailure = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: http500Json.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_API_ERROR',
    )
    expect(httpJsonFailure.message).toContain('HTTP 500')
    expect(httpJsonFailure.message).toContain('Internal Server Error')
    expect(httpJsonFailure.message).toContain('traceId trace-123')
    expect(httpJsonFailure.message).not.toContain(SECRET_TOKEN)

    const leakedMessage = `bad token ${SECRET_TOKEN} ${'A'.repeat(120)}`
    const apiError = mockFetch(() =>
      jsonResponse({ code: 1001, msg: leakedMessage, data: { result: { ocrImage: 'RAW' } } }),
    )
    const apiFailure = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: apiError.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_API_ERROR',
    )
    expect(apiFailure.message).toContain('1001')
    expect(apiFailure.message).not.toContain(SECRET_TOKEN)
    expect(apiFailure.message).not.toContain('A'.repeat(120))
    expect(apiFailure.message).not.toContain('RAW')

    const failedJob = mockJobFetch({ states: ['failed'], failMessage: `quota exceeded for ${SECRET_TOKEN}` })
    const jobFailure = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: failedJob.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_API_ERROR',
    )
    expect(jobFailure.message).toContain('job failed')
    expect(jobFailure.message).toContain('quota exceeded')
    expect(jobFailure.message).not.toContain(SECRET_TOKEN)

    const invalidJson = mockFetch(() => new Response('not-json', { status: 200 }))
    await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: invalidJson.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_INVALID_RESPONSE',
    )

    const missingLayout = mockJobFetch({ result: {} })
    await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: missingLayout.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_INVALID_RESPONSE',
    )

    const missingOcr = mockJobFetch({ result: {} })
    await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, fetchImpl: missingOcr.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'ppocr',
      }),
      'OCR_INVALID_RESPONSE',
    )

    const silentFetch = mockFetch(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        }),
    )
    const timeoutFailure = await expectOcrError(
      createAiStudioHttpAdapter({
        ...adapterOptions,
        timeoutMs: 25,
        fetchImpl: silentFetch.fetchImpl,
      }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_TIMEOUT',
    )
    expect(timeoutFailure.message).not.toContain(SECRET_TOKEN)

    const pollingJob = mockJobFetch({ states: ['running'] })
    const pollTimeout = await expectOcrError(
      createAiStudioHttpAdapter({
        ...adapterOptions,
        pollIntervalMs: 1,
        pollTimeoutMs: 15,
        fetchImpl: pollingJob.fetchImpl,
      }).parsePage({
        fileBase64: PNG_BASE64,
        fileType: 1,
        engine: 'vl',
      }),
      'OCR_TIMEOUT',
    )
    expect(pollTimeout.message).toContain('did not finish')
  })

  it('reports missing allowed directories in health instead of claiming ok', () => {
    const missingDir = join(tmpdir(), `kidpilot-missing-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    const adapter = createAiStudioHttpAdapter({
      ...adapterOptions,
      allowedDirs: [missingDir],
    })
    expect(adapter.health('vl')).toMatchObject({
      ok: false,
      allowedDirsCount: 0,
      missingAllowedDirsCount: 1,
    })
    const mock = createMockAdapter({ allowedDirs: [missingDir] })
    expect(mock.health('vl')).toMatchObject({
      ok: false,
      allowedDirsCount: 0,
      missingAllowedDirsCount: 1,
    })
  })

  it('classifies timeouts and cancellation during response body reads', async () => {
    const stalledBody = () =>
      mockFetch(
        (_url, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                init.signal?.addEventListener('abort', () => {
                  controller.error(new DOMException('Aborted', 'AbortError'))
                })
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      )

    const timedOut = stalledBody()
    const timeout = await expectOcrError(
      createAiStudioHttpAdapter({
        ...adapterOptions,
        timeoutMs: 25,
        fetchImpl: timedOut.fetchImpl,
      }).parsePage({ fileBase64: PNG_BASE64, fileType: 1, engine: 'vl' }),
      'OCR_TIMEOUT',
    )
    expect(timeout.message).toContain('timed out')
    expect(timeout.message).toContain('stage: submit')
    expect(timeout.message).toContain('KIDPILOT_OCR_TIMEOUT_MS')

    const cancelledBody = stalledBody()
    const controller = new AbortController()
    const pending = createAiStudioHttpAdapter({
      ...adapterOptions,
      timeoutMs: 5000,
      fetchImpl: cancelledBody.fetchImpl,
    }).parsePage({ fileBase64: PNG_BASE64, fileType: 1, engine: 'vl', signal: controller.signal })
    setTimeout(() => controller.abort(), 15)
    const cancelled = await expectOcrError(pending, 'OCR_API_ERROR')
    expect(cancelled.message).toContain('cancelled')
  })

  it('labels poll and result-download stage HTTP timeouts separately', async () => {
    const stall = (init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('Aborted', 'AbortError'))
            })
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )

    const pollStall = mockFetch((_url, init) =>
      init.method === 'POST'
        ? jsonResponse({ code: 0, data: { jobId: 'job-1' } })
        : stall(init))
    const pollTimeout = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, timeoutMs: 25, fetchImpl: pollStall.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64, fileType: 1, engine: 'vl',
      }),
      'OCR_TIMEOUT',
    )
    expect(pollTimeout.message).toContain('stage: poll')

    const downloadStall = mockFetch((url, init) => {
      if (init.method === 'POST') return jsonResponse({ code: 0, data: { jobId: 'job-1' } })
      if (url.endsWith('/job-1')) {
        return jsonResponse({
          code: 0,
          data: { state: 'done', resultUrl: { jsonUrl: 'https://ocr.example.test/result.jsonl' } },
        })
      }
      return stall(init)
    })
    const downloadTimeout = await expectOcrError(
      createAiStudioHttpAdapter({ ...adapterOptions, timeoutMs: 25, fetchImpl: downloadStall.fetchImpl }).parsePage({
        fileBase64: PNG_BASE64, fileType: 1, engine: 'vl',
      }),
      'OCR_TIMEOUT',
    )
    expect(downloadTimeout.message).toContain('stage: result-download')
  })
})

describe('OCR MCP tools over in-memory transport (mock adapter)', () => {
  let workDir: string
  let pngPath: string
  let pdfPath: string
  let textPath: string
  let bigPath: string
  let server: ReturnType<typeof createOcrServer>
  let client: Client

  async function callJson(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const result = await client.callTool({ name, arguments: { ...args, response_format: 'json' } })
    if (result.isError === true) throw new Error(`Tool ${name} failed: ${firstText(result)}`)
    return JSON.parse(firstText(result)) as Record<string, unknown>
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'kidpilot-ocr-tools-'))
    pngPath = join(workDir, 'page.png')
    pdfPath = join(workDir, 'page.pdf')
    textPath = join(workDir, 'notes.txt')
    bigPath = join(workDir, 'big.png')
    await writeFile(pngPath, PNG_BYTES)
    await writeFile(pdfPath, Buffer.from('%PDF-1.7\n'))
    await writeFile(textPath, 'plain text')
    await writeFile(bigPath, Buffer.concat([PNG_BYTES, Buffer.alloc(4096)]))

    const config: OcrConfig = {
      backend: 'mock',
      engine: 'vl',
      timeoutMs: 1000,
      pollIntervalMs: 1000,
      pollTimeoutMs: 5000,
      maxImageBytes: 1024,
      allowedDirs: [workDir],
    }
    const adapter = createMockAdapter({ allowedDirs: [workDir] })
    server = createOcrServer(adapter, config)
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    client = new Client({ name: 'kidpilot-ocr-test', version: '0.1.0' })
    await client.connect(clientTransport)
  })

  afterAll(async () => {
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
    await rm(workDir, { recursive: true, force: true })
  })

  it('exposes the three OCR tools and reports health without network calls', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'ocr_health',
      'ocr_parse_page',
      'ocr_recognize_region',
    ])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true)

    const health = await callJson('ocr_health')
    expect(health).toMatchObject({
      ok: true,
      backend: 'mock',
      engine: 'vl',
      endpointConfigured: false,
      tokenConfigured: false,
      allowedDirsCount: 1,
    })
    expect(Array.isArray(health.capabilities)).toBe(true)
    const markdown = await client.callTool({ name: 'ocr_health', arguments: {} })
    expect(firstText(markdown)).toContain('# OCR health')

    let called = false
    const aistudio = createAiStudioHttpAdapter({
      apiUrl: 'https://ocr.example.test/api',
      token: SECRET_TOKEN,
      resolveHost: async () => ['93.184.216.34'],
      allowedDirs: ['/tmp'],
      fetchImpl: (async () => {
        called = true
        throw new Error('health must not call fetch')
      }) as typeof fetch,
    })
    const healthOnlyServer = createOcrServer(aistudio, {
      backend: 'aistudio',
      engine: 'vl',
      apiUrl: 'https://ocr.example.test/api',
      token: SECRET_TOKEN,
      timeoutMs: 1000,
      pollIntervalMs: 1000,
      pollTimeoutMs: 5000,
      maxImageBytes: 1024,
      allowedDirs: ['/tmp'],
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await healthOnlyServer.connect(serverTransport)
    const healthClient = new Client({ name: 'kidpilot-ocr-health-test', version: '0.1.0' })
    await healthClient.connect(clientTransport)
    try {
      const result = await healthClient.callTool({ name: 'ocr_health', arguments: {} })
      expect(firstText(result)).toContain('# OCR health')
      expect(called).toBe(false)
    } finally {
      await healthClient.close().catch(() => undefined)
      await healthOnlyServer.close().catch(() => undefined)
    }
  })

  it('parses image/PDF through mock adapter with privacy flags and markdown/json output', async () => {
    const parsed = await callJson('ocr_parse_page', { filePath: pngPath })
    expect(parsed).toMatchObject({
      engine: 'vl',
      backend: 'mock',
      fileType: 1,
      pageCount: 1,
      privacy: { rawImageReturned: false, visualizeForcedOff: true },
    })
    const pages = parsed.pages as Array<Record<string, unknown>>
    expect(pages[0]?.markdown).toContain('Practice worksheet')
    expect(Array.isArray(pages[0]?.blocks)).toBe(true)
    expect(JSON.stringify(parsed)).not.toContain(PNG_BASE64)
    expect(JSON.stringify(parsed)).not.toContain('data:image')

    const pdf = await callJson('ocr_parse_page', { filePath: pdfPath })
    expect(pdf.fileType).toBe(0)

    const markdown = await client.callTool({ name: 'ocr_parse_page', arguments: { filePath: pngPath } })
    const text = firstText(markdown)
    expect(text).toContain('# OCR parse result')
    expect(text).toContain('Practice worksheet')
    expect(text).not.toContain(PNG_BASE64)
  })

  it('accepts PDF pageRanges and rejects invalid ranges or non-PDF inputs', async () => {
    const ranged = await callJson('ocr_parse_page', { filePath: pdfPath, pageRanges: ' 33 - 34 ' })
    expect(ranged.fileType).toBe(0)

    const badFormat = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: pdfPath, pageRanges: 'abc' },
    })
    expect(badFormat.isError).toBe(true)
    expect(firstText(badFormat)).toContain('[OCR_INVALID_INPUT]')

    const reversed = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: pdfPath, pageRanges: '6-4' },
    })
    expect(reversed.isError).toBe(true)
    expect(firstText(reversed)).toContain('[OCR_INVALID_INPUT]')

    const imageRange = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: pngPath, pageRanges: '1-2' },
    })
    expect(imageRange.isError).toBe(true)
    expect(firstText(imageRange)).toContain('only applies to PDF')
  })

  it('recognizes all cropped-region modes in markdown and JSON', async () => {
    for (const mode of ['ocr', 'formula', 'table']) {
      const result = await callJson('ocr_recognize_region', { filePath: pngPath, mode })
      expect(result.mode).toBe(mode)
      expect(result.backend).toBe('mock')
      expect(result.engine).toBe('vl')
      expect(typeof result.text).toBe('string')
      expect((result.text as string).length).toBeGreaterThan(0)
      expect(Array.isArray(result.blocks)).toBe(true)

      const markdown = await client.callTool({
        name: 'ocr_recognize_region',
        arguments: { filePath: pngPath, mode },
      })
      expect(firstText(markdown)).toContain(`# OCR region result: ${mode}`)
    }
  })

  it('returns structured errors for denied paths, unsupported formats, and oversize files', async () => {
    const denied = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: join(workDir, '..', 'outside.png') },
    })
    expect(denied.isError).toBe(true)
    expect(firstText(denied)).toContain('[OCR_PATH_DENIED]')

    const unsupported = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: textPath },
    })
    expect(unsupported.isError).toBe(true)
    expect(firstText(unsupported)).toContain('[OCR_UNSUPPORTED_FORMAT]')

    const tooLarge = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: bigPath },
    })
    expect(tooLarge.isError).toBe(true)
    expect(firstText(tooLarge)).toContain('[OCR_IMAGE_TOO_LARGE]')
  })
})
