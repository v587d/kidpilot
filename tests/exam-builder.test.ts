import { describe, expect, it } from 'vitest'
import {
  AUTO_BLANK_HEIGHTS,
  buildPaperExam,
  computeBlankHeight,
  escapeHtml,
  inferQuestionType,
  renderExamHtml,
} from '../apps/dsh-plugin/src/exam-builder.js'
import type { MistakeItemRecord, PaperExamRecord } from '../apps/dsh-plugin/src/types.js'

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

function makeExam(overrides: Partial<PaperExamRecord> = {}): PaperExamRecord {
  return {
    id: 'exam_1',
    title: '期末错题练习',
    status: 'generated',
    items: [{
      mistakeId: 'm1',
      shortId: 'A7k2Pq',
      order: 0,
      stem: '1 + 1 = ?',
      answer: '2',
      solution: '把两个 1 合起来',
      questionType: 'fill',
      blankHeightPx: null,
      attempts: [],
    }],
    createdAt: '2026-12-22T00:00:00.000Z',
    completedAt: null,
    ...overrides,
  }
}

describe('exam builder', () => {
  it('infers common question layouts and resolves automatic blank heights', () => {
    expect(inferQuestionType('下列说法正确的是 A. 1 B. 2 C. 3 D. 4')).toBe('choice')
    expect(inferQuestionType('判断：0 是自然数。')).toBe('judge')
    expect(inferQuestionType('填空：2 + 2 = ____')).toBe('fill')
    expect(inferQuestionType('请写出完整的证明过程。')).toBe('essay')
    expect(AUTO_BLANK_HEIGHTS).toEqual({ choice: 36, judge: 36, fill: 64, essay: 128 })
    expect(computeBlankHeight({ questionType: 'essay', blankHeightPx: null }, 'auto')).toBe(128)
    expect(computeBlankHeight({ questionType: 'essay', blankHeightPx: 220 }, 'auto')).toBe(220)
    expect(computeBlankHeight({ questionType: 'essay', blankHeightPx: 220 }, 'none')).toBe(0)
    expect(computeBlankHeight({ questionType: 'choice', blankHeightPx: null }, 'md')).toBe(96)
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

  it('escapes HTML in stems, titles, answers and solutions', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    const exam = makeExam({
      title: '<img src=x onerror=alert(1)>',
      items: [{
        mistakeId: 'm1', shortId: '<b>123</b>', order: 0, stem: '<script>steal()</script>',
        answer: '<b>2</b>', solution: '<i>because</i>', questionType: 'essay', blankHeightPx: null, attempts: [],
      }],
    })
    const html = renderExamHtml(exam, { includeAnswerSheet: true })
    expect(html).not.toContain('<script>steal()</script>')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;steal()&lt;/script&gt;')
    expect(html).toContain('&lt;b&gt;2&lt;/b&gt;')
  })

  it('omits the answer sheet by default and includes source IDs', () => {
    const exam = makeExam()
    const html = renderExamHtml(exam)
    expect(html).toContain('来源 ID: A7k2Pq')
    expect(html).not.toContain('参考答案与解析')
    expect(html).not.toContain('把两个 1 合起来')
    expect(html).not.toContain('>2<')
    const withAnswers = renderExamHtml(exam, { includeAnswerSheet: true })
    expect(withAnswers).toContain('参考答案与解析')
    expect(withAnswers).toContain('把两个 1 合起来')
  })

  it('renders self-contained A4 styles and requested blank mode heights', () => {
    const html = renderExamHtml(makeExam(), { blankMode: 'lg' })
    expect(html).toContain('@page')
    expect(html).toContain('A4')
    expect(html).toContain('min-height:160px')
    expect(html).not.toMatch(/<script[^>]+src=/)
    expect(html).not.toMatch(/<link[^>]+href=/)
  })
})
