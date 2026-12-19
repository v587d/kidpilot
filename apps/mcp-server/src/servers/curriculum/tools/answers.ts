import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import { gradeAnswer } from '../data/grading.js'
import { asToolResult, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import { datasetSchema, readOnlyAnnotations } from './shared.js'

function renderMarkdown(result: Record<string, unknown>): string {
  const lines: string[] = [
    `# Answer check: ${String(result.verdict)}`,
    '',
    `- Question: ${String(result.question_id)}`,
    `- Dataset: ${String(result.dataset)}`,
    `- Question type: ${String(result.question_type)}`,
    `- Submitted: ${String(result.submitted)}`,
    `- Correct answer: ${String(result.correct_answer)}`,
  ]
  if (Array.isArray(result.accepted_answers) && result.accepted_answers.length > 0) {
    lines.push(`- Accepted answers: ${(result.accepted_answers as string[]).join(' | ')}`)
  }
  if (result.explanation) lines.push('', `Explanation: ${String(result.explanation)}`)
  if (result.note) lines.push('', `Note: ${String(result.note)}`)
  return lines.join('\n')
}

/** Register `check_answer`. */
export function registerAnswerTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'check_answer',
    {
      title: 'Check a submitted answer',
      description:
        'Deterministically check a learner answer against a stored question. Supports choice keys/text, numeric and fraction/decimal equivalence (including multi-value answers), and accepted-answer lists. Subjective questions without accepted answers return verdict "needs_self_check" together with the reference answer and explanation instead of guessing.',
      inputSchema: z.strictObject({
        question_id: z.string().min(1).describe('Canonical question ID (preferred) or raw ID.'),
        answer: z
          .union([z.string(), z.number()])
          .describe('The learner answer as text or a number.'),
        dataset: datasetSchema,
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ question_id, answer, dataset, response_format }): Promise<ToolResult> => {
      const resolution = store.resolveQuestion(question_id, dataset)
      const grade = gradeAnswer(resolution.question, answer)
      const json: Record<string, unknown> = {
        question_id: resolution.question.id,
        dataset: resolution.dataset.namespace,
        ...grade,
      }
      return asToolResult(response_format, renderMarkdown(json), json)
    },
  )
}
