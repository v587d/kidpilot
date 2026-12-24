import type { BuiltinMistakeType, HomeworkQuestionRecord, TutorPhase } from './types.js'

const HINT_PREFIX: Record<BuiltinMistakeType, string> = {
  careless: '先慢下来，逐行对照原题，检查有没有抄错数字、符号或漏写步骤。',
  calculation: '先回头检查每一步运算，尤其是符号、括号、去括号和同类项合并。',
  concept: '先用自己的话复述这道题用到的概念或规则，再确认题目满足它的适用条件。',
  prerequisite_gap: '先回忆这道题依赖的基础知识，把相关规则或运算单独练一遍。',
  reading: '再读一遍题目，圈出已知条件、关键词和最后要回答的问题。',
}

const COMMON_HINTS: readonly [string, string, string] = [
  '试着把题目拆成小步骤，只完成第一步，并说说你为什么这样做。',
  '对照你写下的每一步找出一个具体检查点：符号、单位、括号或运算顺序。',
  '先停在卡住的那一步，重新读题并独立完成这一小步，再继续往下推。',
]

/**
 * Build deterministic, non-spoiling Socratic prompts for a question.
 * The hints never embed the reference answer or full solution.
 * @param question - persisted question record.
 * @returns three ordered hint prompts.
 */
export function buildQuestionHints(
  question: Pick<HomeworkQuestionRecord, 'mistakeType'>,
): [string, string, string] {
  if (question.mistakeType === null) return [...COMMON_HINTS]
  const prefix = (HINT_PREFIX as Record<string, string>)[question.mistakeType]
  if (!prefix) return [...COMMON_HINTS]
  return [prefix, COMMON_HINTS[0], COMMON_HINTS[1]]
}

/**
 * Select the hints unlocked at a given phase.
 * @param question - persisted question record.
 * @param phase - current tutoring phase.
 * @returns progressively unlocked prompt hints.
 */
export function promptHintsForPhase(
  question: Pick<HomeworkQuestionRecord, 'mistakeType'>,
  phase: TutorPhase,
): string[] {
  const hints = buildQuestionHints(question)
  switch (phase) {
    case 'pending':
      return []
    case 'hint_1':
      return [hints[0]]
    case 'hint_2':
      return hints.slice(0, 2)
    case 'hint_3':
    case 'reveal':
    case 'done':
      return [...hints]
  }
}
