import * as z from 'zod/v4'

/** Tool response format. */
export type Format = 'markdown' | 'json'

/** Shared response_format input schema. */
export const responseFormatSchema = z
  .enum(['markdown', 'json'])
  .default('markdown')
  .describe('Output format: compact readable markdown (default) or JSON.')

/** Maximum rendered text characters per tool response before shrinking pages. */
export const CHARACTER_LIMIT = 25_000

/** MCP text tool result. */
export interface ToolResult {
  [key: string]: unknown
  content: Array<{ type: 'text'; text: string }>
}

/** Render one tool response as markdown or JSON text. */
export function asToolResult(format: Format, markdown: string, json: unknown): ToolResult {
  const text = format === 'json' ? JSON.stringify(json, null, 2) : markdown
  return { content: [{ type: 'text', text }] }
}

/** Pagination metadata shared by list tools. */
export interface PageMeta {
  offset: number
  returned: number
  total: number
  next_offset?: number
}

/** Inputs for {@link fitPage}. */
export interface FitPageOptions<T> {
  items: T[]
  offset: number
  total: number
  format: Format
  build: (pageItems: T[], meta: PageMeta) => { markdown: string; json: unknown }
}

/** Result of fitting a page under the character budget. */
export interface FittedPage<T> {
  pageItems: T[]
  meta: PageMeta
  markdown: string
  json: unknown
  text: string
}

function rendered(format: Format, markdown: string, json: unknown): string {
  return format === 'json' ? JSON.stringify(json, null, 2) : markdown
}

/** Shrink a page until its rendered text fits under the character budget. */
export function fitPage<T>(options: FitPageOptions<T>): FittedPage<T> {
  const { items, offset, total, format, build } = options
  const render = (count: number) => {
    const pageItems = items.slice(0, count)
    const meta: PageMeta = { offset, returned: pageItems.length, total }
    const next = offset + pageItems.length
    if (pageItems.length > 0 && next < total) meta.next_offset = next
    const content = build(pageItems, meta)
    return { pageItems, meta, ...content }
  }

  if (items.length === 0) {
    const result = render(0)
    return { ...result, text: rendered(format, result.markdown, result.json) }
  }

  const fits = (result: { markdown: string; json: unknown }) =>
    rendered(format, result.markdown, result.json).length <= CHARACTER_LIMIT

  const full = render(items.length)
  if (fits(full)) return { ...full, text: rendered(format, full.markdown, full.json) }

  let low = 1
  let high = items.length
  let best = render(1)
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = render(mid)
    if (fits(candidate)) {
      best = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return { ...best, text: rendered(format, best.markdown, best.json) }
}

/** Truncate text with an ellipsis for compact summary cards. */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`
}

/** Deduplicate and sort display values stably. */
export function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b))
}
