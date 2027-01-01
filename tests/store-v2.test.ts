import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  JsonHomeworkStore,
  SqliteHomeworkStore,
  validateBackupPayload,
  type HomeworkStore,
} from '../apps/dsh-plugin/src/store.js'
import type {
  MistakeItemRecord,
  PaperExamRecord,
  PracticeRecord,
} from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-v2-store-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  return {
    id: 'mis_1',
    shortId: 'A7k2Pq',
    notebookId: 'nb_default_math',
    stem: '解方程 2x + 4 = 10',
    answer: 'x = 3',
    solution: '2x = 6',
    wrongAnswer: 'x = 2',
    mistakeType: 'calculation',
    difficulty: 2,
    paperTier: '基础',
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
    nextReviewAt: '2026-12-22T00:00:00.000Z',
    cachedVariant: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  }
}

function makePractice(overrides: Partial<PracticeRecord> = {}): PracticeRecord {
  return {
    id: 'pr_1',
    mistakeId: 'mis_1',
    source: 'manual',
    result: 'correct',
    variantStem: null,
    variantAnswer: null,
    gradingSource: 'deterministic',
    examId: null,
    note: null,
    ts: '2026-12-22T01:00:00.000Z',
    ...overrides,
  }
}

function makeExam(overrides: Partial<PaperExamRecord> = {}): PaperExamRecord {
  return {
    id: 'exam_1',
    title: '错题练习',
    status: 'generated',
    items: [{
      mistakeId: 'mis_1', shortId: 'A7k2Pq', order: 0, stem: '解方程 2x + 4 = 10', answer: 'x = 3',
      solution: '2x = 6', questionType: 'fill', attempts: [],
    }],
    createdAt: '2026-12-22T02:00:00.000Z',
    completedAt: null,
    ...overrides,
  }
}

function runSharedSuite(label: string, createStore: (dir: string) => HomeworkStore): void {
  it(`${label}: seeds default notebook/preferences and persists v2 collections across restarts`, () => {
    const dir = makeTempDir()
    const store = createStore(dir)
    try {
      const notebooks = store.listNotebooks()
      expect(notebooks).toHaveLength(1)
      expect(notebooks[0]).toMatchObject({ name: '数学', subject: 'math' })
      expect(store.getPreferences()).toMatchObject({
        confirmBeforeImport: true,
        dedupThreshold: 0.9,
        masteryThreshold: 50,
        enableSvgAnimation: false,
        aiRunTimeoutMs: 3600000,
        decisionModelName: 'gemini-decision-2',
        decisionTopicMinConfidence: 0.5,
      })
      const savedPrefs = store.savePreferences({ dedupThreshold: 0.85, confirmBeforeImport: false, aiRunTimeoutMs: 7200000 })
      expect(savedPrefs.dedupThreshold).toBe(0.85)
      expect(savedPrefs.confirmBeforeImport).toBe(false)
      expect(savedPrefs.aiRunTimeoutMs).toBe(7200000)
      expect(() => store.savePreferences({ aiRunTimeoutMs: -1 })).toThrowError(/aiRunTimeoutMs/)
      expect(() => store.savePreferences({ aiRunTimeoutMs: 86_400_001 })).toThrowError(/aiRunTimeoutMs/)
      const decisionPrefs = store.savePreferences({ decisionModelName: 'gemini-decision-1', decisionTopicMinConfidence: 0.6 })
      expect(decisionPrefs.decisionModelName).toBe('gemini-decision-1')
      expect(decisionPrefs.decisionTopicMinConfidence).toBe(0.6)
      expect(() => store.savePreferences({ decisionTopicMinConfidence: 1.5 })).toThrowError(/decisionTopicMinConfidence/)
      expect(() => store.savePreferences({ decisionModelName: '  ' })).toThrowError(/decisionModelName/)

      const notebook = store.createNotebook({ name: '英语', stage: '上海五四制', subject: 'english' })
      expect(store.getNotebook(notebook.id)?.name).toBe('英语')

      const created = store.createMistake(makeMistake())
      expect(created.id).toBe('mis_1')
      expect(store.getMistakeByShortId('A7k2Pq')?.stem).toContain('解方程')
      expect(() => store.createMistake(makeMistake({ id: 'mis_2' }))).toThrowError(/Short ID/)
      const updated = store.updateMistake('mis_1', { masteryProb: 70, masterySource: 'rule' })
      expect(updated?.masteryProb).toBe(70)
      expect(updated?.createdAt).toBe('2026-12-22T00:00:00.000Z')

      store.addPractice(makePractice())
      expect(store.listPractices('mis_1')).toHaveLength(1)
      expect(store.getPractice('pr_1')?.result).toBe('correct')
      expect(() => store.addPractice(makePractice())).toThrowError(/already exists/)

      store.createExam(makeExam())
      expect(store.getExam('exam_1')?.items).toHaveLength(1)
      const updatedExam = store.updateExam('exam_1', { status: 'completed', completedAt: '2026-12-22T03:00:00.000Z' })
      expect(updatedExam?.status).toBe('completed')

      store.close()
      const reopened = createStore(dir)
      try {
        expect(reopened.getMistake('mis_1')?.masteryProb).toBe(70)
        expect(reopened.listPractices('mis_1')).toHaveLength(1)
        expect(reopened.getExam('exam_1')?.status).toBe('completed')
        expect(reopened.getPreferences().dedupThreshold).toBe(0.85)
        expect(reopened.listNotebooks()).toHaveLength(2)
      } finally {
        reopened.close()
      }
    } catch (error) {
      try { store.close() } catch { /* already closed */ }
      throw error
    }
  })

  it(`${label}: deletes mistake practice history and restores a complete backup`, () => {
    const store = createStore(makeTempDir())
    try {
      store.createMistake(makeMistake())
      store.addPractice(makePractice())
      store.addPractice(makePractice({ id: 'pr_2', result: 'wrong', ts: '2026-12-22T02:00:00.000Z' }))
      store.createExam(makeExam())
      const activity = {
        id: 'ract_1', kind: 'print' as const, ts: '2026-12-22T03:00:00.000Z', date: '2026-12-22', questionCount: 2,
      }
      store.addReviewActivity(activity)
      store.addReviewActivity(activity)
      expect(store.listReviewActivities()).toHaveLength(1)
      const backup = store.exportBackup(new Date('2026-12-22T04:00:00.000Z'))
      expect(backup.schemaVersion).toBe(2)
      expect(backup.mistakes).toHaveLength(1)
      expect(backup.practices).toHaveLength(2)
      expect(backup.exams).toHaveLength(1)
      expect(backup.reviewActivities).toHaveLength(1)

      expect(store.deleteMistake('mis_1')).toBe(true)
      expect(store.listMistakes()).toHaveLength(0)
      expect(store.listPractices('mis_1')).toHaveLength(0)

      const summary = store.importBackup(backup)
      expect(summary.imported).toBe(true)
      expect(summary.counts.mistakes).toBe(1)
      expect(summary.counts.practices).toBe(2)
      expect(store.getMistake('mis_1')?.shortId).toBe('A7k2Pq')
      expect(store.listPractices('mis_1')).toHaveLength(2)
      expect(store.getExam('exam_1')?.title).toBe('错题练习')
      expect(store.listReviewActivities()).toHaveLength(1)
    } finally {
      store.close()
    }
  })
}

describe('v2 store contract', () => {
  runSharedSuite('JSON', (dir) => new JsonHomeworkStore(dir))
  runSharedSuite('SQLite', (dir) => new SqliteHomeworkStore(dir))

  it('JSON writes atomically without leaving temporary files', () => {
    const dir = makeTempDir()
    const store = new JsonHomeworkStore(dir)
    store.listNotebooks()
    store.createMistake(makeMistake())
    store.addPractice(makePractice())
    store.createExam(makeExam())
    store.savePreferences({ masteryThreshold: 60 })
    const leftovers = readdirSync(dir).filter((name) => name.endsWith('.tmp'))
    expect(leftovers).toEqual([])
    expect(readdirSync(dir)).toEqual(expect.arrayContaining([
      'mistakes.json', 'practices.json', 'exams.json', 'notebooks.json', 'preferences.json',
    ]))
  })

  it('restores a JSON backup in a staged pass without leaving temporary or backup files', () => {
    const dir = makeTempDir()
    const store = new JsonHomeworkStore(dir)
    try {
      store.createMistake(makeMistake())
      store.addPractice(makePractice())
      store.savePreferences({ masteryThreshold: 60 })
      const backup = store.exportBackup()
      store.deleteMistake('mis_1')
      expect(store.listMistakes()).toHaveLength(0)
      store.importBackup(backup)
      expect(store.getMistake('mis_1')?.shortId).toBe('A7k2Pq')
      expect(store.getPreferences().masteryThreshold).toBe(60)
      const leftovers = readdirSync(dir).filter((name) => name.endsWith('.tmp') || name.endsWith('.bak'))
      expect(leftovers).toEqual([])
      // All restored collection files are complete JSON documents.
      for (const name of ['homework-state.json', 'notebooks.json', 'mistakes.json', 'practices.json', 'preferences.json']) {
        expect(() => JSON.parse(readFileSync(join(dir, name), 'utf8'))).not.toThrow()
      }
    } finally {
      store.close()
    }
  })

  it('rejects malformed or unknown-field backups before replacing data', () => {
    expect(() => validateBackupPayload({ schemaVersion: 1 })).toThrowError(/schemaVersion/)
    expect(() => validateBackupPayload({
      schemaVersion: 2, exportedAt: new Date().toISOString(), notebooks: [], mistakes: [], practices: [],
      exams: [], preferences: { confirmBeforeImport: true, studentCollapseAnswers: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['A卷'] },
      sessions: [], unexpected: true,
    })).toThrowError(/unknown field/)
    const store = new JsonHomeworkStore(makeTempDir())
    store.createMistake(makeMistake())
    expect(() => store.importBackup({ schemaVersion: 2 })).toThrowError()
    expect(store.listMistakes()).toHaveLength(1)
  })

  it('migrates legacy A卷/B卷 difficulty groups and preference labels to 基础/提高 on read', () => {
    const dir = makeTempDir()
    writeFileSync(join(dir, 'mistakes.json'), JSON.stringify([
      makeMistake({ paperTier: 'A卷' }),
      makeMistake({ id: 'mis_2', shortId: 'B8k3Qr', paperTier: 'B卷' }),
    ]))
    writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ paperTierLabels: ['A卷', 'B卷', '其他'] }))
    const store = new JsonHomeworkStore(dir)
    try {
      expect(store.listMistakes().map((item) => item.paperTier)).toEqual(['基础', '提高'])
      expect(store.getPreferences().paperTierLabels).toEqual(['基础', '提高', '其他'])
      store.updateMistake('mis_1', { masteryProb: 60 })
      const persisted = JSON.parse(readFileSync(join(dir, 'mistakes.json'), 'utf8')) as Array<{ paperTier: string }>
      expect(persisted.map((item) => item.paperTier)).toEqual(['基础', '提高'])
    } finally {
      store.close()
    }
  })
})
