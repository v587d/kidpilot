import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { createExam, recordPractice, submitExamResults } from '../apps/dsh-plugin/src/domain.js'
import { buildPaperExamFromSources } from '../apps/dsh-plugin/src/exam-builder.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { CachedVariant, MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-variant-exam-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const now = '2026-12-25T08:00:00.000Z'

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  return {
    id: 'mis_1',
    shortId: 'A7k2Pq',
    notebookId: 'nb_default_math',
    stem: '解方程 $2x+4=10$',
    answer: 'x=3',
    solution: '移项得 $2x=6$，所以 $x=3$。',
    wrongAnswer: 'x=2',
    mistakeType: 'calculation',
    mistakeTypes: ['calculation'],
    subject: '数学',
    difficulty: 2,
    paperTier: '基础',
    gradeTerm: '七年级上',
    topicTags: ['一元一次方程'],
    canonicalTopicIds: [],
    customKnowledgePoints: [],
    prerequisiteIds: [],
    gradingSource: 'deterministic',
    originalImageRef: null,
    sourceSessionId: null,
    masteryProb: null,
    masterySource: null,
    masteryNote: null,
    reviewRound: 0,
    nextReviewAt: null,
    cachedVariant: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

const cachedVariant: CachedVariant = {
  stem: '解方程 $3x-5=10$',
  answer: 'x=5',
  solution: '移项得 $3x=15$，所以 $x=5$。',
  difficulty: 4,
  knowledgePoints: ['一元一次方程', '移项'],
  rationale: '换了数字与常数项',
  runId: 'airun_variant_source',
  createdAt: '2026-12-25T09:00:00.000Z',
}

function setup(): { store: JsonHomeworkStore; config: ReturnType<typeof resolveKidPilotConfig> } {
  const storageDir = tempDir()
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  store.createMistake(makeMistake({ id: 'mis_1', shortId: 'A7k2Pq' }))
  store.createMistake(makeMistake({ id: 'mis_2', shortId: 'B8m3Qr', stem: '解方程 $5x+1=16$', answer: 'x=3', cachedVariant, variants: [cachedVariant] }))
  store.createMistake(makeMistake({ id: 'mis_3', shortId: 'C9n4Rs', stem: '没有变式题的错题' }))
  return { store, config: resolveKidPilotConfig({ storageDir }) }
}

describe('variants in paper exams', () => {
  it('builds variant exam items from cached variants while keeping the source mistake link', () => {
    const mistake = makeMistake({ id: 'mis_2', shortId: 'B8m3Qr', cachedVariant })
    const exam = buildPaperExamFromSources([
      { mistake, kind: 'mistake' },
      { mistake, kind: 'variant', variant: cachedVariant },
    ], { title: '混合练习', now: new Date('2026-12-25T10:00:00.000Z') })
    expect(exam.items).toHaveLength(2)
    expect(exam.items[0]).toMatchObject({ mistakeId: 'mis_2', shortId: 'B8m3Qr', order: 0, stem: mistake.stem, answer: mistake.answer, questionType: 'essay' })
    expect(exam.items[0]!.kind).toBeUndefined()
    expect(exam.items[1]).toMatchObject({
      mistakeId: 'mis_2', shortId: 'B8m3Qr', order: 1, stem: cachedVariant.stem, answer: cachedVariant.answer,
      solution: cachedVariant.solution, kind: 'variant', sourceRunId: 'airun_variant_source',
    })
  })

  it('creates exams from original mistakes plus cached variants and validates the selection', () => {
    const { store } = setup()
    const created = createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_2'], title: '周末混合卷' }, new Date('2026-12-25T10:00:00.000Z'))
    expect(created).toMatchObject({ status: 'generated', itemCount: 2, title: '周末混合卷' })
    const exam = store.getExam(created.examId)!
    expect(exam.items.map((item) => item.kind ?? 'mistake')).toEqual(['mistake', 'variant'])
    expect(exam.items.map((item) => item.mistakeId)).toEqual(['mis_1', 'mis_2'])
    expect(exam.items[1]).toMatchObject({
      stem: cachedVariant.stem, answer: cachedVariant.answer, solution: cachedVariant.solution,
      sourceRunId: 'airun_variant_source',
    })

    // The same mistake can appear once as the original and once as its variant.
    const both = createExam(store, { mistakeIds: ['mis_2'], variantMistakeIds: ['mis_2'] })
    expect(store.getExam(both.examId)!.items.map((item) => item.kind ?? 'mistake')).toEqual(['mistake', 'variant'])

    // Variant-only exams are allowed.
    const variantOnly = createExam(store, { mistakeIds: [], variantMistakeIds: ['mis_2'] })
    expect(variantOnly.itemCount).toBe(1)
    expect(store.getExam(variantOnly.examId)!.items[0]).toMatchObject({ kind: 'variant', order: 0 })

    expect(() => createExam(store, { mistakeIds: [], variantMistakeIds: [] })).toThrowError(/at least one/)
    expect(() => createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_3'] })).toThrowError(/no generated variant/)
    expect(() => createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_2', 'mis_2'] })).toThrowError(/Duplicate/)
  })

  it('backfills results by item order and records variant attempts against the source mistake', () => {
    const { store, config } = setup()
    const created = createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_2'], title: '混合卷' }, new Date('2026-12-25T10:00:00.000Z'))
    const result = submitExamResults(store, config, {
      examId: created.examId,
      results: [
        { mistakeId: 'mis_1', order: 0, result: 'correct' },
        { mistakeId: 'mis_2', order: 1, result: 'wrong' },
      ],
    }, new Date('2026-12-25T11:00:00.000Z'))
    expect(result).toMatchObject({ status: 'completed', updatedMistakeIds: ['mis_1', 'mis_2'] })
    const exam = store.getExam(created.examId)!
    expect(exam.status).toBe('completed')
    expect(exam.items[0]!.attempts).toEqual([{ ts: '2026-12-25T11:00:00.000Z', result: 'correct' }])
    expect(exam.items[1]!.attempts).toEqual([{ ts: '2026-12-25T11:00:00.000Z', result: 'wrong' }])

    const variantPractice = store.listPractices('mis_2').find((entry) => entry.examId === created.examId)!
    expect(variantPractice).toMatchObject({
      source: 'exam', result: 'wrong', note: '试卷回填（变式）：混合卷',
      variantStem: cachedVariant.stem, variantAnswer: cachedVariant.answer,
    })
    const originalPractice = store.listPractices('mis_1').find((entry) => entry.examId === created.examId)!
    expect(originalPractice).toMatchObject({ source: 'exam', result: 'correct', note: '试卷回填：混合卷', variantStem: null })
    // Exam backfill must not overwrite the cached variant metadata.
    expect(store.getMistake('mis_2')!.cachedVariant).toEqual(cachedVariant)

    // Out-of-order submissions still map by index, and mismatched indexes are rejected.
    const second = createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_2'] }, new Date('2026-12-25T12:00:00.000Z'))
    expect(() => submitExamResults(store, config, {
      examId: second.examId, results: [{ mistakeId: 'mis_1', order: 1, result: 'correct' }],
    })).toThrowError(/does not match/)
    const reversed = submitExamResults(store, config, {
      examId: second.examId,
      results: [
        { mistakeId: 'mis_2', order: 1, result: 'correct' },
        { mistakeId: 'mis_1', order: 0, result: 'wrong' },
      ],
    }, new Date('2026-12-25T12:30:00.000Z'))
    expect(reversed.updatedMistakeIds).toEqual(['mis_2', 'mis_1'])
    expect(store.getExam(second.examId)!.items[0]!.attempts[0]!.result).toBe('wrong')
    expect(store.getExam(second.examId)!.items[1]!.attempts[0]!.result).toBe('correct')
  })

  it('round-trips extended cachedVariant and variant exam items through backup validation', () => {
    const { store } = setup()
    const created = createExam(store, { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_2'] })
    const backup = store.exportBackup(new Date('2026-12-25T13:00:00.000Z'))
    const variantExam = backup.exams.find((exam) => exam.id === created.examId)!
    expect(variantExam.items[1]).toMatchObject({ kind: 'variant', sourceRunId: 'airun_variant_source' })
    const backupMistake = backup.mistakes.find((item) => item.id === 'mis_2')!
    expect(backupMistake.cachedVariant).toMatchObject({
      difficulty: 4, knowledgePoints: ['一元一次方程', '移项'], rationale: '换了数字与常数项', runId: 'airun_variant_source',
    })
    expect(backupMistake.variants).toEqual([cachedVariant])

    expect(store.deleteExam(created.examId)).toBe(true)
    expect(store.deleteMistake('mis_2')).toBe(true)
    const summary = store.importBackup(backup)
    expect(summary.imported).toBe(true)
    expect(store.getMistake('mis_2')!.cachedVariant).toEqual(cachedVariant)
    expect(store.getMistake('mis_2')!.variants).toEqual([cachedVariant])
    expect(store.getExam(created.examId)!.items[1]).toMatchObject({ kind: 'variant', sourceRunId: 'airun_variant_source' })

    const broken = JSON.parse(JSON.stringify(backup)) as typeof backup
    ;(broken.mistakes.find((item) => item.id === 'mis_2')!.cachedVariant as unknown as Record<string, unknown>).difficulty = 9
    expect(() => store.importBackup(broken)).toThrowError()
    const brokenVariants = JSON.parse(JSON.stringify(backup)) as typeof backup
    ;((brokenVariants.mistakes.find((item) => item.id === 'mis_2')!.variants as unknown[])[0] as Record<string, unknown>).difficulty = 9
    expect(() => store.importBackup(brokenVariants)).toThrowError()
    const brokenItem = JSON.parse(JSON.stringify(backup)) as typeof backup
    ;(brokenItem.exams.find((exam) => exam.id === created.examId)!.items[1] as unknown as Record<string, unknown>).kind = 'ghost'
    expect(() => store.importBackup(brokenItem)).toThrowError()
  })

  it('keeps variant metadata when practicing an existing variant and appends new manual variants', () => {
    const { store, config } = setup()
    recordPractice(store, config, {
      mistakeId: 'mis_2', source: 'variant', result: 'correct',
      variantStem: cachedVariant.stem, variantAnswer: cachedVariant.answer,
      gradingSource: 'llm_inferred', note: '举一反三变式练习（AI 判定）',
    }, new Date('2026-12-25T14:00:00.000Z'))
    const afterExisting = store.getMistake('mis_2')!
    expect(afterExisting.cachedVariant).toEqual(cachedVariant)
    expect(afterExisting.variants).toEqual([cachedVariant])

    recordPractice(store, config, {
      mistakeId: 'mis_2', source: 'variant', result: 'wrong',
      variantStem: '自己输入的变式题 $x+9=12$', variantAnswer: 'x=3', variantSolution: '两边减 9',
      gradingSource: null, note: '举一反三变式练习（家长判定）',
    }, new Date('2026-12-25T14:05:00.000Z'))
    const afterManual = store.getMistake('mis_2')!
    expect(afterManual.variants).toHaveLength(2)
    expect(afterManual.variants![0]).toMatchObject({ stem: '自己输入的变式题 $x+9=12$', answer: 'x=3', solution: '两边减 9' })
    expect(afterManual.variants![1]).toEqual(cachedVariant)
    expect(afterManual.cachedVariant).toEqual(afterManual.variants![0])
  })
})
