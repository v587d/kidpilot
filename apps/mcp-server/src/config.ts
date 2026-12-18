import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Candidate data directories considered by {@link chooseDataDir}. */
export interface DataDirCandidates {
  /** Explicit `KIDPILOT_DATA_DIR` override, if configured. */
  envDir?: string
  /** Repository-level `data/` directory used during monorepo development. */
  repoDataDir: string
  /** Data directory bundled inside the MCP server package. */
  packageDataDir: string
}

/**
 * Pick the data directory: explicit env override, then the repository `data/`
 * during monorepo development, then the package-local bundled `data/`.
 */
export function chooseDataDir(candidates: DataDirCandidates): string {
  const configured = candidates.envDir?.trim()
  if (configured) return resolve(configured)
  if (existsSync(join(candidates.repoDataDir, 'catalog.json'))) return candidates.repoDataDir
  if (existsSync(join(candidates.packageDataDir, 'catalog.json'))) return candidates.packageDataDir
  return candidates.packageDataDir
}

/**
 * Resolve the data directory: `KIDPILOT_DATA_DIR`, the repository's `data/`
 * when present (this checkout), or the `data/` bundled inside the package.
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return chooseDataDir({
    envDir: env.KIDPILOT_DATA_DIR,
    repoDataDir: fileURLToPath(new URL('../../../data/', import.meta.url)),
    packageDataDir: fileURLToPath(new URL('../data/', import.meta.url)),
  })
}
