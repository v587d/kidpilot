/** Allowed canonical curriculum IDs for one structured run, derived from context and tool candidates. @module */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isCanonicalId } from '../canonical.js'
import { VARIANT_CURRICULUM_CANDIDATES_FILE } from '../variant-knowledge.js'
import { isRecord } from './structured-result.js'

function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as unknown
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Collect canonical topic IDs the agent is allowed to cite for this run:
 * IDs returned by curriculum tools (recorded in `work/curriculum-topics.json`)
 * plus canonical IDs already present on the source mistake or topic context.
 * @param runDir - absolute run directory.
 * @returns allowed canonical IDs.
 */
export function readAllowedCanonicalIds(runDir: string): Set<string> {
  const allowed = new Set<string>()
  const context = readJsonObject(join(runDir, 'context.json'))
  if (context) {
    const mistake = isRecord(context.mistake) ? context.mistake : null
    const topic = isRecord(context.topic) ? context.topic : null
    for (const source of [mistake?.canonicalTopicIds, mistake?.prerequisiteIds, topic?.canonicalTopicIds, topic?.prerequisiteIds]) {
      if (!Array.isArray(source)) continue
      for (const id of source) {
        if (isCanonicalId(id)) allowed.add(id)
      }
    }
  }
  const candidates = readJsonObject(join(runDir, ...VARIANT_CURRICULUM_CANDIDATES_FILE.split('/')))
  if (candidates && Array.isArray(candidates.topics)) {
    for (const topic of candidates.topics) {
      if (isRecord(topic) && typeof topic.id === 'string' && isCanonicalId(topic.id)) allowed.add(topic.id)
    }
  }
  return allowed
}
