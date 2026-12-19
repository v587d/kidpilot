import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface PackageManifest {
  name: string
  version: string
  private?: boolean
  publishConfig?: { access?: string }
  files?: string[]
  bin?: Record<string, string>
  dsh?: { bundle?: { patch?: string } }
}

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const readManifest = (relativeDir: string): PackageManifest =>
  JSON.parse(readFileSync(resolve(repoRoot, relativeDir, 'package.json'), 'utf8')) as PackageManifest

describe('npm package split', () => {
  it('publishes curriculum MCP, OCR MCP, and DSH plugin as separate packages', () => {
    const curriculum = readManifest('apps/mcp-server')
    const ocr = readManifest('apps/ocr-mcp-server')
    const plugin = readManifest('apps/dsh-plugin')

    expect(curriculum.name).toBe('@v587d/kidpilot-curriculum-mcp')
    expect(ocr.name).toBe('@v587d/kidpilot-ocr-mcp')
    expect(plugin.name).toBe('@v587d/kidpilot-dsh')
    const names = [curriculum.name, ocr.name, plugin.name]
    expect(new Set(names).size).toBe(3)

    for (const manifest of [curriculum, ocr, plugin]) {
      expect(manifest.private).not.toBe(true)
      expect(manifest.publishConfig?.access).toBe('public')
      expect(manifest.files?.length).toBeGreaterThan(0)
    }

    expect(curriculum.bin?.['kidpilot-mcp']).toBe('lib/index.js')
    expect(ocr.bin?.['kidpilot-ocr-mcp']).toBe('lib/servers/ocr/index.js')
  })

  it('ships the DSH bundle patch and plugin docs/license', () => {
    const plugin = readManifest('apps/dsh-plugin')
    const patchPath = resolve(repoRoot, 'apps/dsh-plugin/cordis.patch.yml')
    expect(plugin.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(existsSync(patchPath)).toBe(true)
    expect(readFileSync(patchPath, 'utf8')).toContain(`name: '${plugin.name}'`)
    expect(existsSync(resolve(repoRoot, 'apps/dsh-plugin/README.md'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/dsh-plugin/LICENSE'))).toBe(true)
  })

  it('keeps the MCP servers independent from DeepSeek Harness packages', () => {
    const curriculumTsconfig = readFileSync(resolve(repoRoot, 'apps/mcp-server/tsconfig.json'), 'utf8')
    const ocrTsconfig = readFileSync(resolve(repoRoot, 'apps/ocr-mcp-server/tsconfig.json'), 'utf8')
    expect(curriculumTsconfig).not.toContain('dsh-plugin')
    expect(ocrTsconfig).not.toContain('dsh-plugin')
    expect(readFileSync(resolve(repoRoot, 'apps/mcp-server/package.json'), 'utf8')).not.toContain(
      '@deepseek-ai/',
    )
    expect(readFileSync(resolve(repoRoot, 'apps/ocr-mcp-server/package.json'), 'utf8')).not.toContain(
      '@deepseek-ai/',
    )
  })
})
