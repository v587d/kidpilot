import type { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

/** Start a stdio MCP server with unified stderr logging and signal shutdown. */
export function startStdioServer(
  tag: string,
  factory: () => McpServer,
  readyMessage: string,
): void {
  const handle = serveStdio(factory, {
    onerror: (error) => console.error(`[${tag}] ${error.message}`),
  })

  const shutdown = () => {
    void handle.close().finally(() => process.exit(0))
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  console.error(`[${tag}] ${readyMessage}`)
}
