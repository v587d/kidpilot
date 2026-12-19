import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as plugin from '../apps/dsh-plugin/src/index.js'

interface Harness {
  ctx: Context
  tools: Map<string, ToolDefinition>
}

const harnesses: Harness[] = []

function createHarness(): Harness {
  const ctx = new Context()
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', {
    register(tool: ToolDefinition) {
      tools.set(tool.name, tool)
      return () => {
        tools.delete(tool.name)
      }
    },
  } as never)
  const harness = { ctx, tools }
  harnesses.push(harness)
  return harness
}

async function runPing(tool: ToolDefinition): Promise<unknown> {
  return tool.execute({}, { signal: new AbortController().signal } as never)
}

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.ctx.fiber.dispose()
  }
})

describe('kidpilot plugin composition', () => {
  it('mounts through Cordis, registers kid_pilot_ping, and disposes cleanly', async () => {
    const { ctx, tools } = createHarness()
    const fiber = await ctx.plugin(plugin, { greeting: 'Hello' })

    const tool = tools.get('kid_pilot_ping')
    expect(tool).toBeDefined()
    expect(await runPing(tool!)).toBe('Hello KidPilot is ready.')

    await fiber.dispose()
    expect(tools.has('kid_pilot_ping')).toBe(false)
  })

  it('uses the default config and re-mounts with updated config for HMR', async () => {
    const { ctx, tools } = createHarness()
    const first = await ctx.plugin(plugin)
    expect(await runPing(tools.get('kid_pilot_ping')!)).toBe("Hi, I'm KidPilot. KidPilot is ready.")

    await first.dispose()
    const second = await ctx.plugin(plugin, { greeting: 'Welcome back,' })
    expect(await runPing(tools.get('kid_pilot_ping')!)).toBe('Welcome back, KidPilot is ready.')
  })
})
