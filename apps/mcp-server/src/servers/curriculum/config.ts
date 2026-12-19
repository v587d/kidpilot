import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Candidate data directories considered by {@link chooseDataDir}. */
export interface DataDirCandidates {
  /** Explicit `KIDPILOT_DATA_DIR` override, if configured. */
  envDir?: string
  /** Data directory bundled inside the MCP server package. */
  packageDataDir: string
}

/** Pick the data directory: explicit env override, otherwise the bundled package `data/`. */
export function chooseDataDir(candidates: DataDirCandidates): string {
  const configured = candidates.envDir?.trim()
  if (configured) return resolve(configured)
  return candidates.packageDataDir
}

/**
 * Resolve the data directory: `KIDPILOT_DATA_DIR` when set, otherwise the
 * `data/` directory inside `apps/mcp-server` (bundled in standalone packages).
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return chooseDataDir({
    envDir: env.KIDPILOT_DATA_DIR,
    packageDataDir: fileURLToPath(new URL('../../../data/', import.meta.url)),
  })
}
