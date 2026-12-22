import { KIDPILOT_INVALID_CANONICAL_ID, kidpilotError } from './errors.js'

/** Canonical curriculum ID format: `@<author>/<project>:<raw_id>`. */
export const CANONICAL_ID_PATTERN =
  /^@[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*:[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Test whether a value is a canonical curriculum ID.
 * @param value - candidate value.
 * @returns whether the value matches `@<author>/<project>:<raw_id>`.
 */
export function isCanonicalId(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && !/\s/.test(value) && CANONICAL_ID_PATTERN.test(value)
}

/**
 * Validate a list of canonical IDs and return a defensive copy.
 * @param ids - candidate IDs; `undefined` means an empty list.
 * @param field - input field name used in the error message.
 * @returns validated IDs in their original order.
 * @throws KidPilotError with `KIDPILOT_INVALID_CANONICAL_ID` on the first invalid value.
 */
export function validateCanonicalIds(ids: readonly string[] | undefined, field: string): string[] {
  const result: string[] = []
  for (const id of ids ?? []) {
    if (!isCanonicalId(id)) {
      throw kidpilotError(
        KIDPILOT_INVALID_CANONICAL_ID,
        `${field} contains invalid canonical ID ${JSON.stringify(id)}; expected @<author>/<project>:<raw_id>.`,
      )
    }
    result.push(id)
  }
  return result
}
