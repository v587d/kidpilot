import { describe, expect, it } from 'vitest'
import {
  computeStemSimilarity,
  defaultPaperTier,
  findDuplicateMistake,
  generateShortId,
  migratePaperTierLabel,
  normalizeStem,
  wrongAnswersDiffer,
} from '../apps/dsh-plugin/src/dedup.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

function makeItem(id: string, stem: string): MistakeItemRecord {
  return {
    id,
    shortId: id,
    notebookId: 'nb-math',
    stem,
    answer: null,
    solution: null,
    wrongAnswer: null,
    mistakeType: null,
    difficulty: 3,
    paperTier: '基础',
    gradeTerm: '七年级上',
    topicTags: [],
    canonicalTopicIds: [],
    prerequisiteIds: [],
    gradingSource: null,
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
  }
}

describe('normalizeStem & computeStemSimilarity', () => {
  it('treats full-width and ASCII math symbols as identical', () => {
    expect(normalizeStem('解方程：（x＋2）÷3 − 1 ＝ 0')).toBe(
      normalizeStem('解方程:(x+2)/3 - 1 = 0'),
    )
    expect(
      computeStemSimilarity('解方程：(x + 2) ÷ 3 − 1 = 0', '解方程: (x+2)/3 - 1 = 0'),
    ).toBe(1)
  })

  it('scores distinct questions well below the default 0.90 threshold', () => {
    const sim = computeStemSimilarity(
      '解方程：(x + 2)/3 - (x - 1)/2 = 1',
      '一个等腰梯形的上底是 6 cm，下底是 10 cm，求周长。',
    )
    expect(sim).toBeLessThan(0.2)
  })
})

describe('wrongAnswersDiffer', () => {
  it('treats whitespace and full-width symbol variants as the same answer', () => {
    expect(wrongAnswersDiffer('$8 + 5 = 13$（支）', '$8+5＝13$（支）')).toBe(false)
  })

  it('detects genuinely different wrong answers', () => {
    expect(wrongAnswersDiffer('$8 + 5 = 13$（支）', '$8 \\times 5 = 40$（支）')).toBe(true)
  })

  it('never reports a conflict when either side is empty', () => {
    expect(wrongAnswersDiffer(null, '$13$')).toBe(false)
    expect(wrongAnswersDiffer('$13$', '   ')).toBe(false)
    expect(wrongAnswersDiffer(null, null)).toBe(false)
  })
})

describe('findDuplicateMistake', () => {
  it('matches items at or above threshold and returns null otherwise', () => {
    const existing = [
      makeItem('m1', '解方程：(x + 2)/3 - (x - 1)/2 = 1'),
      makeItem('m2', '从 A、B、C、D、E 五名同学中选出 2 名班长'),
    ]
    const hit = findDuplicateMistake('解方程: (x+2)/3 − (x−1)/2 ＝ 1', existing, 0.9)
    expect(hit).not.toBeNull()
    expect(hit?.item.id).toBe('m1')
    expect(hit?.similarity).toBe(1)

    const miss = findDuplicateMistake('修一条路，已修了 2/5，还剩 60 米', existing, 0.9)
    expect(miss).toBeNull()
  })
})

describe('defaultPaperTier', () => {
  it('maps 1..3 stars to 基础 and 4..5 stars to 提高', () => {
    expect(defaultPaperTier(1)).toBe('基础')
    expect(defaultPaperTier(2)).toBe('基础')
    expect(defaultPaperTier(3)).toBe('基础')
    expect(defaultPaperTier(4)).toBe('提高')
    expect(defaultPaperTier(5)).toBe('提高')
  })
})

describe('migratePaperTierLabel', () => {
  it('renames legacy A卷/B卷 labels to 基础/提高 and leaves custom labels alone', () => {
    expect(migratePaperTierLabel('A卷')).toBe('基础')
    expect(migratePaperTierLabel('B卷')).toBe('提高')
    expect(migratePaperTierLabel('基础')).toBe('基础')
    expect(migratePaperTierLabel('提高')).toBe('提高')
    expect(migratePaperTierLabel('其他')).toBe('其他')
    expect(migratePaperTierLabel('压轴卷')).toBe('压轴卷')
  })
})

describe('generateShortId', () => {
  it('produces unique 6-character IDs without confusing characters', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 50; i += 1) {
      const id = generateShortId(seen)
      expect(id).toHaveLength(6)
      expect(id).not.toMatch(/[0O1Il]/)
      expect(seen.has(id)).toBe(false)
      seen.add(id)
    }
  })
})
