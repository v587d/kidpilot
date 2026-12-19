import type { ToolResult } from './format.js'

/** Error carrying a stable machine-readable code for MCP tool failures. */
export class CodedError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'CodedError'
    this.code = code
  }
}

/** Build a structured MCP error response without leaking secrets. */
export function asErrorResult(code: string, message: string): ToolResult & { isError: true } {
  return {
    isError: true,
    content: [{ type: 'text', text: `[${code}] ${message}` }],
  }
}
