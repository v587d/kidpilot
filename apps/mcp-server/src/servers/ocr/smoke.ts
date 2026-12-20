import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { OCR_SERVER_VERSION } from './server.js'

const packageDir = fileURLToPath(new URL('../../..', import.meta.url))
const serverEntry = resolve(packageDir, 'lib/servers/ocr/index.js')

interface JsonObject {
  [key: string]: unknown
}

function firstText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  const textBlock = content.find((block) => block.type === 'text' && typeof block.text === 'string')
  return textBlock?.text ?? ''
}

async function callJson(client: Client, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await client.callTool({ name, arguments: { ...args, response_format: 'json' } })
  if (result.isError === true) {
    throw new Error(`Tool ${name} failed: ${firstText(result)}`)
  }
  return JSON.parse(firstText(result)) as JsonObject
}

async function main(): Promise<void> {
  const workDir = await mkdtemp(join(tmpdir(), 'kidpilot-ocr-smoke-'))
  const imagePath = join(workDir, 'page.png')
  const pngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('kidpilot-smoke-image'),
  ])
  await writeFile(imagePath, pngBytes)

  const client = new Client({ name: 'kidpilot-ocr-smoke', version: OCR_SERVER_VERSION })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [serverEntry],
        cwd: packageDir,
        env: {
          ...getDefaultEnvironment(),
          BACKEND: 'mock',
          PADDLE_OCR_ENGINE: 'vl',
          KIDPILOT_OCR_ALLOWED_DIRS: workDir,
          KIDPILOT_OCR_MAX_IMAGE_BYTES: '1048576',
        },
      }),
    )

    const { tools } = await client.listTools()
    const names = tools.map((tool) => tool.name).sort()
    assert.deepEqual(names, ['ocr_health', 'ocr_parse_page', 'ocr_recognize_region'])

    const health = await callJson(client, 'ocr_health')
    assert.equal(health.ok, true)
    assert.equal(health.backend, 'mock')
    assert.equal(health.engine, 'vl')
    assert.equal(health.endpointConfigured, false)
    assert.equal(health.tokenConfigured, false)
    assert.equal(health.allowedDirsCount, 1)
    assert.ok(Array.isArray(health.capabilities))
    const healthMarkdown = await client.callTool({ name: 'ocr_health', arguments: {} })
    assert.match(firstText(healthMarkdown), /# OCR health/)

    const parsed = await callJson(client, 'ocr_parse_page', { filePath: imagePath })
    assert.equal(parsed.backend, 'mock')
    assert.equal(parsed.engine, 'vl')
    assert.equal(parsed.fileType, 1)
    assert.ok(Number(parsed.pageCount) >= 1)
    const pages = parsed.pages as Array<Record<string, unknown>>
    assert.ok(typeof pages[0]?.markdown === 'string' && String(pages[0].markdown).length > 0)
    assert.deepEqual(parsed.privacy, { rawImageReturned: false, visualizeForcedOff: true })
    const parseMarkdown = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: imagePath },
    })
    const parseText = firstText(parseMarkdown)
    assert.match(parseText, /# OCR parse result/)
    assert.ok(!parseText.includes(pngBytes.toString('base64')))

    const region = await callJson(client, 'ocr_recognize_region', {
      filePath: imagePath,
      mode: 'formula',
    })
    assert.equal(region.mode, 'formula')
    assert.equal(region.backend, 'mock')
    assert.equal(region.engine, 'vl')
    assert.ok(typeof region.text === 'string' && region.text.length > 0)
    const regionMarkdown = await client.callTool({
      name: 'ocr_recognize_region',
      arguments: { filePath: imagePath, mode: 'formula' },
    })
    assert.match(firstText(regionMarkdown), /# OCR region result: formula/)

    const denied = await client.callTool({
      name: 'ocr_parse_page',
      arguments: { filePath: serverEntry, response_format: 'json' },
    })
    assert.equal(denied.isError, true)
    assert.match(firstText(denied), /\[OCR_PATH_DENIED\]/)

    console.error('[kidpilot-ocr-mcp] smoke test passed')
  } finally {
    await client.close().catch(() => undefined)
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  console.error(`[kidpilot-ocr-mcp] smoke test failed: ${message}`)
  process.exitCode = 1
})
