import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import { explorePrerequisites, type PrerequisiteResult } from '../data/query.js'
import { asToolResult, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import { datasetSchema, readOnlyAnnotations } from './shared.js'

function renderMarkdown(
  topicId: string,
  topicName: string,
  dataset: string,
  direction: string,
  depth: number,
  strength: string,
  result: PrerequisiteResult,
): string {
  const names = new Map(result.nodes.map((node) => [node.id, node.name]))
  const lines: string[] = [`# Dependency graph for ${topicId} — ${topicName}`, '']
  lines.push(`Dataset: ${dataset} · direction=${direction} · depth=${depth} · strength=${strength}`)
  lines.push(`Nodes: ${result.nodes.length} · Edges: ${result.edges.length}`, '')

  if (result.learning_order && result.learning_order.length > 0) {
    lines.push('## Learning order (prerequisites first)')
    result.learning_order.forEach((id, index) => {
      lines.push(`${index + 1}. ${id}${names.get(id) ? ` — ${String(names.get(id))}` : ''}`)
    })
    lines.push('')
  }

  if (result.roots.length > 0) {
    lines.push('## Roots')
    for (const root of result.roots) {
      lines.push(
        `- ${root.id}${root.name ? ` — ${root.name}` : ''}${root.root_reason ? `: ${root.root_reason}` : ''}`,
      )
    }
    lines.push('')
  }

  lines.push(`## Edges (${result.edges.length})`)
  if (result.edges.length === 0) {
    lines.push('No dependency edges found within the requested direction, depth, and strength.')
  } else {
    for (const edge of result.edges) {
      const fromName = names.get(edge.from)
      const toName = names.get(edge.to)
      lines.push(
        `- (d${edge.depth}) ${edge.from}${fromName ? ` (${fromName})` : ''} requires ${edge.to}${toName ? ` (${toName})` : ''} [${edge.strength}]${edge.reason ? `: ${edge.reason}` : ''}`,
      )
    }
  }
  if (result.truncated) {
    lines.push('', `Result truncated at the node limit. Frontier IDs: ${(result.frontier ?? []).join(', ')}`)
  }
  return lines.join('\n')
}

/** Register `get_prerequisites`. */
export function registerPrerequisiteTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'get_prerequisites',
    {
      title: 'Explore prerequisites and dependents',
      description:
        'Traverse prerequisite or dependent edges for one topic within its own dataset (graphs are never merged across datasets). Returns edges with strength (hard/soft) and reasons, roots, and a prerequisites-first learning order. Use get_topic for direct prerequisites and topic detail.',
      inputSchema: z.strictObject({
        topic_id: z.string().min(1).describe('Canonical topic ID (preferred) or raw ID.'),
        dataset: datasetSchema,
        direction: z
          .enum(['prerequisites', 'dependents', 'both'])
          .default('prerequisites')
          .describe('Which edges to traverse from the topic.'),
        depth: z.number().int().min(1).max(6).default(2).describe('Maximum hops to traverse (1-6).'),
        strength: z
          .enum(['hard', 'soft', 'all'])
          .default('all')
          .describe('Filter edges by dependency strength.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const resolution = store.resolveTopic(args.topic_id, args.dataset)
      if (resolution.kind === 'alias') {
        const targets = resolution.targets.map((target) => target.id).join(', ')
        throw new Error(
          `Topic ID "${args.topic_id}" is a historical alias, not a current topic. Resolve it with get_topic first; targets: ${targets}.`,
        )
      }
      const topic = resolution.topic
      const result = explorePrerequisites(topic, {
        direction: args.direction,
        depth: args.depth,
        strength: args.strength,
      })
      const json = {
        topic: { id: topic.id, name: topic.name },
        dataset: topic.dataset.namespace,
        direction: args.direction,
        depth: args.depth,
        strength: args.strength,
        ...result,
      }
      return asToolResult(
        args.response_format,
        renderMarkdown(
          topic.id,
          topic.name,
          topic.dataset.namespace,
          args.direction,
          args.depth,
          args.strength,
          result,
        ),
        json,
      )
    },
  )
}
