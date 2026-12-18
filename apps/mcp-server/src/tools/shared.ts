import * as z from 'zod/v4'
import type { Dataset } from '../data/types.js'

/** Annotations shared by every read-only KidPilot tool. */
export const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** Optional dataset selector shared by data tools (omit = all datasets). */
export const datasetSchema = z
  .string()
  .optional()
  .describe(
    'Dataset namespace or id from list_datasets, e.g. "@xiaoyang111222/cn-math-taxonomy" or "momoheal/studyhard". Omit to use every dataset.',
  )

/** Grade filter accepting numeric grades and the string "学前". */
export const gradeSchema = z
  .union([z.string(), z.number()])
  .describe('Grade filter: a number such as 1-12, or the string "学前".')

/** Shanghai semester filter. */
export const semesterSchema = z
  .enum(['上', '下'])
  .describe('Shanghai semester: "上" (first term) or "下" (second term).')

/** Namespaces of the datasets in scope, for response metadata. */
export function scopeNamespaces(datasets: Dataset[]): string[] {
  return datasets.map((dataset) => dataset.namespace)
}
