import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface PackageManifest {
  name: string
  private?: boolean
  publishConfig?: { access?: string }
  files?: string[]
  dsh?: { bundle?: { patch?: string } }
}

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const readManifest = (relativeDir: string): PackageManifest =>
  JSON.parse(readFileSync(resolve(repoRoot, relativeDir, 'package.json'), 'utf8')) as PackageManifest

describe('npm package split', () => {
  it('keeps mcp-server and dsh-plugin as separate publishable packages', () => {
    const mcp = readManifest('apps/mcp-server')
    const plugin = readManifest('apps/dsh-plugin')

    expect(mcp.name).toBe('@v587d/kidpilot-mcp')
    expect(plugin.name).toBe('@v587d/kidpilot-dsh-plugin')
    expect(mcp.name).not.toBe(plugin.name)
    expect(mcp.private).not.toBe(true)
    expect(plugin.private).not.toBe(true)
    expect(mcp.publishConfig?.access).toBe('public')
    expect(plugin.publishConfig?.access).toBe('public')
    expect(mcp.files?.length).toBeGreaterThan(0)
    expect(plugin.files?.length).toBeGreaterThan(0)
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
})
