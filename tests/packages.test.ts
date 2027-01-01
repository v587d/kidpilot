import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SERVER_VERSION } from '../apps/mcp-server/src/servers/curriculum/server.js'
import { OCR_SERVER_VERSION } from '../apps/mcp-server/src/servers/ocr/server.js'

interface PackageManifest {
  name: string
  version: string
  private?: boolean
  publishConfig?: { access?: string }
  files?: string[]
  bin?: Record<string, string>
  scripts?: Record<string, string>
  dsh?: { bundle?: { patch?: string } }
}

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const readJson = <T>(relativePath: string): T =>
  JSON.parse(readFileSync(resolve(repoRoot, relativePath), 'utf8')) as T

describe('npm package split', () => {
  it('publishes curriculum MCP, OCR MCP, and DSH plugin as separate packages', () => {
    const workspace = readJson<PackageManifest>('apps/mcp-server/package.json')
    const curriculum = readJson<PackageManifest>('apps/mcp-server/package.curriculum.json')
    const ocr = readJson<PackageManifest>('apps/mcp-server/package.ocr.json')
    const plugin = readJson<PackageManifest>('apps/dsh-plugin/package.json')

    expect(workspace.private).toBe(true)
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
    expect(workspace.scripts?.['smoke:curriculum']).toBeDefined()
    expect(workspace.scripts?.['smoke:ocr']).toBeDefined()
  })

  it('keeps MCP server version constants in sync with published manifests', () => {
    const curriculum = readJson<PackageManifest>('apps/mcp-server/package.curriculum.json')
    const ocr = readJson<PackageManifest>('apps/mcp-server/package.ocr.json')
    expect(SERVER_VERSION).toBe(curriculum.version)
    expect(OCR_SERVER_VERSION).toBe(ocr.version)
  })

  it('keeps both MCP servers inside apps/mcp-server as documented', () => {
    expect(existsSync(resolve(repoRoot, 'apps/ocr-mcp-server'))).toBe(false)
    expect(existsSync(resolve(repoRoot, 'apps/mcp-server/src/servers/curriculum/index.ts'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/mcp-server/src/servers/ocr/index.ts'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/mcp-server/OCR_README.md'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/mcp-server/package.curriculum.json'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/mcp-server/package.ocr.json'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'scripts/pack-mcp.mjs'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'scripts/publish-npm.mjs'))).toBe(true)
    const rootReadmes = readdirSync(resolve(repoRoot, 'apps/mcp-server')).filter((name) =>
      /^readme/i.test(name),
    )
    expect(rootReadmes).toEqual(['README.md'])
  })

  it('ships the DSH bundle patch and plugin docs/license', () => {
    const plugin = readJson<PackageManifest>('apps/dsh-plugin/package.json')
    const patchPath = resolve(repoRoot, 'apps/dsh-plugin/cordis.patch.yml')
    const patch = readFileSync(patchPath, 'utf8').replace(/\r\n?/g, '\n')
    expect(plugin.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(existsSync(patchPath)).toBe(true)
    expect(patch).toContain(`name: '${plugin.name}'`)

    const lines = patch.split(/\r?\n/)
    const insertIndex = lines.indexOf('- insert:')
    expect(insertIndex).toBeGreaterThanOrEqual(0)
    const rows = lines.filter((line) => line.startsWith('    - id:'))
    expect(rows).toEqual([
      '    - id: kidpilot',
      '    - id: preset-kidpilot',
      '    - id: mcp-kidpilot',
    ])
    expect(patch).toContain("name: '@deepseek-ai/dsh-agent-preset'")
    expect(patch).toMatch(/^ {8}id: kidpilot$/m)
    expect(patch).toMatch(
      /^ {6}name: '@deepseek-ai\/dsh-mcp-client'\n {6}config:\n {8}serverName: kidpilot\n {8}transport: stdio\n {8}command: npx\n {8}args: \['-y', '@v587d\/kidpilot-curriculum-mcp'\]$/m,
    )
    expect(patch).not.toContain('mcp-kidpilot-ocr')
    expect(patch).not.toContain('@v587d/kidpilot-ocr-mcp')
    expect(patch).not.toContain('KIDPILOT_OCR_TOKEN')

    expect(existsSync(resolve(repoRoot, 'apps/dsh-plugin/README.md'))).toBe(true)
    expect(existsSync(resolve(repoRoot, 'apps/dsh-plugin/LICENSE'))).toBe(true)
    expect(plugin.files).toContain('skills')
    const skillRoot = resolve(repoRoot, 'apps/dsh-plugin/skills/exam-paper-typesetter')
    expect(existsSync(resolve(skillRoot, 'SKILL.md'))).toBe(true)
    for (const rel of [
      'scripts/build_exam.py',
      'scripts/docx_exam_builder.py',
      'scripts/runtime_bootstrap.py',
      'scripts/render_preview.py',
      'scripts/validate_docx.py',
      'scripts/exam.mjs',
      'scripts/setup_runtime.mjs',
      'requirements.txt',
      'assets/exam-spec.example.json',
    ]) {
      expect(existsSync(resolve(skillRoot, rel))).toBe(true)
    }
  })

  it('documents the DSH OCR MCP profile row and token setup in both root READMEs', () => {
    for (const name of ['README.md', 'README.zh-CN.md']) {
      const readme = readFileSync(resolve(repoRoot, name), 'utf8')
      expect(readme).toContain('<a id="enable-ocr"></a>')
      expect(readme).toContain("name: '@deepseek-ai/dsh-mcp-client'")
      expect(readme).toContain('serverName: kidpilot_ocr')
      expect(readme).toContain('PADDLE_OCR_TOKEN')
    }
  })

  it('excludes local textbook PDFs and curriculum directories from the published curriculum package', () => {
    const packScript = readFileSync(resolve(repoRoot, 'scripts/mcp-packages.mjs'), 'utf8')
    expect(packScript).toContain('excludeLocalTextbooks')
    expect(packScript).toContain('filter: excludeLocalTextbooks')
    expect(packScript).toMatch(/\\\.pdf\$\/i\.test\(source\)/)
    expect(packScript).toContain('curriculum(?:')
    const gitignore = readFileSync(resolve(repoRoot, '.gitignore'), 'utf8')
    expect(gitignore).toContain('*.pdf')
    expect(gitignore).toContain('apps/mcp-server/data/curriculum/')
  })

  it('keeps the MCP servers independent from DeepSeek Harness packages', () => {
    const tsconfig = readFileSync(resolve(repoRoot, 'apps/mcp-server/tsconfig.json'), 'utf8')
    expect(tsconfig).not.toContain('dsh-plugin')
    expect(readFileSync(resolve(repoRoot, 'apps/mcp-server/package.json'), 'utf8')).not.toContain(
      '@deepseek-ai/',
    )
    expect(
      readFileSync(resolve(repoRoot, 'apps/mcp-server/package.curriculum.json'), 'utf8'),
    ).not.toContain('@deepseek-ai/')
    expect(readFileSync(resolve(repoRoot, 'apps/mcp-server/package.ocr.json'), 'utf8')).not.toContain(
      '@deepseek-ai/',
    )
  })
})
