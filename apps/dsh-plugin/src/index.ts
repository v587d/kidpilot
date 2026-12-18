import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import type { KidPilotConfig } from './types.js'

/** Display name used in loader diagnostics. */
export const name = 'kidpilot'

/** Services that must be ready before `apply` runs; undeclared access is denied. */
export const inject = ['tools']

/** Deployment-tunable values, supplied through `cordis.yml`. */
export const Config = Schema.object({
  greeting: Schema.string().default("Hi, I'm KidPilot."),
})

/** Mount the plugin: register everything it contributes as effects on `ctx`. */
export function apply(ctx: Context, config: KidPilotConfig): void {
  // Registration is an effect: unloading this plugin unregisters the tool.
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'kid_pilot_ping',
    description: 'Check that the KidPilot plugin is loaded and healthy.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return `${config.greeting} KidPilot is ready.`
    },
  })))
}
