import { describe, expect, it } from 'vitest'
import { buildPaperExam, inferQuestionType } from '../apps/dsh-plugin/src/exam-builder.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  return {
    id: 'm1',
    shortId: 'A7k2Pq',
    notebookId: 'nb_default_math',
    stem: '解方程 $x+1=2$',
    answer: 'x = 1',
    solution: '移项得 x = 1',
    wrongAnswer: 'x = 3',
    mistakeType: 'calculation',
    difficulty: 2,
    paperTier: 'A卷',
    gradeTerm: '七年级上',
    topicTags: ['一元一次方程'],
    canonicalTopicIds: [],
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
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  }
}

describe('exam builder', () => {
  it('infers common question types from stems', () => {
    expect(inferQuestionType('下列说法正确的是 A. 1 B. 2 C. 3 D. 4')).toBe('choice')
    expect(inferQuestionType('判断：0 是自然数。')).toBe('judge')
    expect(inferQuestionType('填空：2 + 2 = ____')).toBe('fill')
    expect(inferQuestionType('请写出完整的证明过程。')).toBe('essay')
  })

  it('builds a generated exam snapshot with ordered items and source short IDs', () => {
    const exam = buildPaperExam(
      [makeMistake({ id: 'm1', shortId: 'abc234' }), makeMistake({ id: 'm2', shortId: 'def567', stem: '判断：1+1=2' })],
      { title: '周末练习', now: new Date('2026-12-22T08:00:00.000Z') },
    )
    expect(exam.title).toBe('周末练习')
    expect(exam.status).toBe('generated')
    expect(exam.items.map((item) => item.order)).toEqual([0, 1])
    expect(exam.items.map((item) => item.shortId)).toEqual(['abc234', 'def567'])
    expect(exam.items[1]!.questionType).toBe('judge')
    expect(exam.completedAt).toBeNull()
  })
})
