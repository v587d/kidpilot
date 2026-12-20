import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import type { Dataset, Question } from '../data/types.js'
import { filterQuestions, questionFacets } from '../data/query.js'
import { fitPage, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import {
  datasetSchema,
  gradeSchema,
  readOnlyAnnotations,
  scopeNamespaces,
} from './shared.js'

function toQuestionCard(
  question: Question,
  includeAnswers: boolean,
  includeFigures: boolean,
): Record<string, unknown> {
  const raw = question.raw
  const hasFigure = Boolean(raw.figure || raw.choices?.some((choice) => typeof choice.figure === 'string'))
  // Figure questions with hideChoiceText show the answer label in the choice
  // text, so hide it from learner-facing output unless answers were requested.
  const choiceTextHidden = raw.hideChoiceText === true && !includeAnswers
  const card: Record<string, unknown> = {
    id: question.id,
    dataset: question.dataset.namespace,
    topic_id: question.topic?.id ?? `${question.dataset.namespace}:${raw.topicId}`,
    type: raw.type,
    difficulty: raw.difficulty,
    prompt: raw.prompt,
    has_figure: hasFigure,
  }
  if (choiceTextHidden) card.hide_choice_text = true
  if (question.topic?.name) card.topic_name = question.topic.name
  if (raw.choices) {
    card.choices = raw.choices.map((choice) => {
      const output: Record<string, unknown> = { key: choice.key }
      if (choice.text !== undefined && !choiceTextHidden) output.text = choice.text
      if (choice.figure) {
        if (includeFigures) output.figure = choice.figure
        else output.has_figure = true
      }
      return output
    })
  }
  if (includeAnswers) {
    if (raw.answer !== undefined) card.answer = raw.answer
    if (raw.accept && raw.accept.length > 0) card.accept = raw.accept
    if (raw.explanation !== undefined) card.explanation = raw.explanation
  }
  if (raw.fixed_from_source) card.fixed_from_source = raw.fixed_from_source
  if (includeFigures && raw.figure) card.figure = raw.figure
  return card
}

function renderQuestionCard(card: Record<string, unknown>, index: number): string {
  const head: string[] = [
    `${index + 1}. **${String(card.id)}**`,
    `${String(card.type ?? 'unknown')} · ${String(card.difficulty ?? 'unknown')}`,
  ]
  if (card.topic_name) head.push(`topic: ${String(card.topic_name)} (${String(card.topic_id)})`)
  else head.push(`topic: ${String(card.topic_id)}`)
  const lines: string[] = [`${head.join(' · ')}`, `   ${String(card.prompt ?? '')}`]
  if (Array.isArray(card.choices)) {
    for (const rawChoice of card.choices) {
      const choice = rawChoice as Record<string, unknown>
      lines.push(`   ${String(choice.key)}. ${String(choice.text ?? '')}${choice.has_figure ? ' [figure]' : ''}`)
      if (typeof choice.figure === 'string') {
        lines.push(`      Figure: ${choice.figure}`)
      }
    }
  }
  if (card.hide_choice_text === true) {
    lines.push(
      '   [choice text hidden for this figure question; call get_questions with include_answers=true to view]',
    )
  }
  const choices = Array.isArray(card.choices) ? (card.choices as Array<Record<string, unknown>>) : []
  const hasChoiceFigures = choices.some((choice) => choice.has_figure === true)
  const hasIncludedChoiceFigure = choices.some((choice) => typeof choice.figure === 'string')
  if (card.has_figure && typeof card.figure !== 'string' && !hasIncludedChoiceFigure) {
    lines.push(
      hasChoiceFigures
        ? '   [some choices have figures; call get_questions with include_figures=true to retrieve the SVG]'
        : '   [has_figure=true; call get_questions with include_figures=true to retrieve the SVG]',
    )
  }
  if (typeof card.figure === 'string') {
    lines.push(`   Figure (SVG): ${card.figure}`)
  }
  if (card.answer !== undefined) lines.push(`   Answer: ${String(card.answer)}`)
  if (Array.isArray(card.accept) && card.accept.length > 0) {
    lines.push(`   Accepted answers: ${(card.accept as string[]).join(' | ')}`)
  }
  if (card.explanation !== undefined) lines.push(`   Explanation: ${String(card.explanation)}`)
  if (card.fixed_from_source !== undefined) lines.push(`   Source fix: ${String(card.fixed_from_source)}`)
  return lines.join('\n')
}

/** Register `get_questions`. */
export function registerQuestionTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'get_questions',
    {
      title: 'Get quiz questions',
      description:
        'Fetch quiz questions by canonical/raw topic IDs or by subject/grade/difficulty/type filters across datasets. Returns question IDs, prompts, choices with keys, answers, explanations, and figure availability. Answers and explanations are included by default for grading; do not reveal them to a learner unless asked. Figures are SVG text; request them only with include_figures=true for specific questions because they are large.',
      inputSchema: z.strictObject({
        dataset: datasetSchema,
        topic_ids: z
          .array(z.string().min(1))
          .min(1)
          .max(20)
          .optional()
          .describe('Topic IDs (canonical preferred). When given, returns questions for these topics.'),
        subject: z.string().optional().describe('Subject filter such as math, english, chinese, biology.'),
        grade: gradeSchema.optional(),
        difficulty: z.string().optional().describe('Difficulty filter, e.g. basic, standard, challenge, advanced.'),
        type: z.string().optional().describe('Question type filter: numeric, choice, short, self.'),
        include_answers: z
          .boolean()
          .default(true)
          .describe('Include answer, accepted answers, and explanation.'),
        include_figures: z
          .boolean()
          .default(false)
          .describe('Include raw SVG figure markup (large; use for a small number of questions).'),
        limit: z.number().int().min(1).max(20).default(5).describe('Maximum questions per page (1-20).'),
        offset: z.number().int().min(0).default(0).describe('Number of matches to skip for pagination.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const selected = store.selectDatasets(args.dataset)
      let candidates: Question[]
      let scopeDatasets: Dataset[]
      let resolvedTopicIds: string[] = []

      if (args.topic_ids && args.topic_ids.length > 0) {
        const byId = new Map<string, Question>()
        const topicDatasets = new Set<Dataset>()
        for (const input of args.topic_ids) {
          const resolution = store.resolveTopic(input, args.dataset)
          if (resolution.kind === 'alias') {
            const targets = resolution.targets.map((target) => target.id).join(', ')
            throw new Error(
              `Topic ID "${input}" is a historical alias, not a current topic. Resolve it with get_topic first; targets: ${targets}.`,
            )
          }
          resolvedTopicIds.push(resolution.topic.id)
          topicDatasets.add(resolution.dataset)
          for (const question of resolution.dataset.questionsByTopic.get(resolution.topic.rawId) ?? []) {
            byId.set(question.id, question)
          }
        }
        candidates = [...byId.values()]
        scopeDatasets = [...topicDatasets].sort((a, b) => a.index - b.index)
      } else {
        resolvedTopicIds = []
        candidates = selected.flatMap((dataset) => dataset.questions)
        scopeDatasets = selected
      }

      const questions = filterQuestions(candidates, {
        subject: args.subject,
        grade: args.grade,
        difficulty: args.difficulty,
        type: args.type,
      })
      const cards = questions.map((question) =>
        toQuestionCard(question, args.include_answers, args.include_figures),
      )
      const window = cards.slice(args.offset, args.offset + args.limit)
      const filters: Record<string, unknown> = {}
      if (args.topic_ids) filters.topic_ids = resolvedTopicIds
      if (args.subject) filters.subject = args.subject
      if (args.grade !== undefined) filters.grade = args.grade
      if (args.difficulty) filters.difficulty = args.difficulty
      if (args.type) filters.type = args.type
      filters.include_answers = args.include_answers
      filters.include_figures = args.include_figures

      const fitted = fitPage<Record<string, unknown>>({
        items: window,
        offset: args.offset,
        total: cards.length,
        format: args.response_format,
        build: (pageItems, meta) => {
          const json: Record<string, unknown> = {
            dataset_scope: scopeNamespaces(scopeDatasets),
            filters,
            total: meta.total,
            offset: meta.offset,
            returned: meta.returned,
            items: pageItems,
          }
          if (meta.next_offset !== undefined) json.next_offset = meta.next_offset
          if (cards.length === 0) json.facets = questionFacets(scopeDatasets)
          const lines: string[] = ['# Questions', '']
          lines.push(`Scope: ${scopeNamespaces(scopeDatasets).join(', ')}`)
          lines.push(`Showing ${meta.returned} of ${meta.total} questions (offset ${meta.offset}).`, '')
          if (pageItems.length === 0) {
            lines.push('No questions matched. Available filter values per dataset:')
            for (const facet of questionFacets(scopeDatasets)) {
              lines.push(
                `- ${String(facet.dataset)}: subjects=${(facet.subjects as string[]).join('|')}; grades=${(facet.grades as string[]).join('|')}; difficulties=${(facet.difficulties as string[]).join('|')}; types=${(facet.types as string[]).join('|')}`,
              )
            }
          } else {
            lines.push(pageItems.map(renderQuestionCard).join('\n\n'))
            if (meta.next_offset !== undefined) {
              lines.push('', `More results: call again with offset=${meta.next_offset}.`)
            }
          }
          return { markdown: lines.join('\n'), json }
        },
      })
      return { content: [{ type: 'text', text: fitted.text }] }
    },
  )
}
