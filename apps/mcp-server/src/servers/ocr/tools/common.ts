import { asErrorResult, CodedError } from '../../../shared/errors.js'
import type { ToolResult } from '../../../shared/format.js'

/** Annotations for OCR tools; requests may call an external host when not in mock mode. */
export const ocrAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
}

/** Convert adapter/security errors into stable MCP error results without leaking secrets. */
export function ocrErrorResult(error: unknown): ToolResult {
  if (error instanceof CodedError) {
    return asErrorResult(error.code, error.message)
  }
  return asErrorResult('OCR_INTERNAL_ERROR', 'Unexpected OCR error.')
}
