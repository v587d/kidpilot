import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseDataDir } from '../apps/mcp-server/src/config.js'
import { loadDataStore, inferSubject } from '../apps/mcp-server/src/data/loader.js'
import { gradeAnswer } from '../apps/mcp-server/src/data/grading.js'
import {
  explorePrerequisites,
  filterQuestions,
  filterTextbookEntries,
  groupTextbookUnits,
  listTextbookMappings,
  searchStandards,
  searchTopics,
  topicFacets,
} from '../apps/mcp-server/src/data/query.js'
import { fitPage } from '../apps/mcp-server/src/format.js'
import type { Question, RawQuestion } from '../apps/mcp-server/src/data/types.js'

const dataDir = fileURLToPath(new URL('../data/', import.meta.url))
const store = loadDataStore(dataDir)
const xy = store.resolveDatasetRef('@xiaoyang111222/cn-math-taxonomy')
const mh = store.resolveDatasetRef('momoheal/studyhard')

describe('data directory resolution', () => {
  it('prefers env, then repository data, then bundled package data', () => {
    const root = mkdtempSync(join(tmpdir(), 'kidpilot-data-'))
    try {
      const repoDir = join(root, 'repo-data')
      const packageDir = join(root, 'package-data')
      mkdirSync(repoDir)
      mkdirSync(packageDir)
      writeFileSync(join(repoDir, 'catalog.json'), '{}')
      writeFileSync(join(packageDir, 'catalog.json'), '{}')

      expect(
        chooseDataDir({ envDir: join(root, 'override'), repoDataDir: repoDir, packageDataDir: packageDir }),
      ).toBe(join(root, 'override'))
      expect(chooseDataDir({ repoDataDir: repoDir, packageDataDir: packageDir })).toBe(repoDir)
      rmSync(join(repoDir, 'catalog.json'))
      expect(chooseDataDir({ repoDataDir: repoDir, packageDataDir: packageDir })).toBe(packageDir)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('data loader and canonical IDs', () => {
  it('loads both complementary datasets with expected counts', () => {
    expect(store.datasets).toHaveLength(2)
    expect(xy.namespace).toBe('@xiaoyang111222/cn-math-taxonomy')
    expect(mh.namespace).toBe('@momoheal/studyhard')
    expect(xy.topics).toHaveLength(1893)
    expect(xy.questions).toHaveLength(7719)
    expect(xy.standardsById.size).toBe(1158)
    expect(xy.mappingFiles).toHaveLength(5)
    expect(xy.questionsWithFigure).toBeGreaterThan(500)
    expect(mh.topics).toHaveLength(652)
    expect(mh.questions).toHaveLength(4064)
    expect(mh.standardsById.size).toBe(249)
    expect(mh.mappingFiles).toHaveLength(0)
    expect(mh.questionsWithFigure).toBe(0)
    expect(mh.topics.filter((topic) => topic.tutoring).length).toBe(640)
    expect(xy.topics.filter((topic) => topic.mappings.length > 0)).toHaveLength(647)
  })

  it('infers subjects from raw ID prefixes', () => {
    expect(inferSubject('cnm_p001')).toBe('math')
    expect(inferSubject('cne_j001')).toBe('english')
    expect(inferSubject('cnc_p001')).toBe('chinese')
    expect(inferSubject('cnb_j001')).toBe('biology')
    expect(inferSubject('other_001')).toBe('unknown')
  })

  it('resolves dataset aliases and rejects unknown datasets', () => {
    expect(store.resolveDatasetRef('momoheal/studyhard')).toBe(mh)
    expect(store.resolveDatasetRef('@momoheal/studyhard')).toBe(mh)
    expect(() => store.resolveDatasetRef('missing/dataset')).toThrow(/Unknown dataset/)
  })

  it('keeps colliding raw topic IDs dataset-scoped', () => {
    expect(xy.topicsById.has('cnm_001')).toBe(true)
    expect(mh.topicsById.has('cnm_001')).toBe(true)
    expect(xy.topicsById.get('cnm_001')?.name).not.toBe(mh.topicsById.get('cnm_001')?.name)

    expect(() => store.resolveTopic('cnm_001')).toThrow(/Ambiguous topic ID/)
    try {
      store.resolveTopic('cnm_001')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toContain('@xiaoyang111222/cn-math-taxonomy:cnm_001')
      expect(message).toContain('@momoheal/studyhard:cnm_001')
    }

    const left = store.resolveTopic('cnm_001', 'xiaoyang111222/cn-math-taxonomy')
    const right = store.resolveTopic('cnm_001', '@momoheal/studyhard')
    expect(left.kind).toBe('topic')
    expect(right.kind).toBe('topic')
    if (left.kind === 'topic' && right.kind === 'topic') {
      expect(left.topic.dataset).toBe(xy)
      expect(right.topic.dataset).toBe(mh)
      expect(left.topic.id).toBe('@xiaoyang111222/cn-math-taxonomy:cnm_001')
      expect(right.topic.id).toBe('@momoheal/studyhard:cnm_001')
    }
  })

  it('resolves unique raw IDs and rejects canonical/dataset conflicts', () => {
    const unique = store.resolveTopic('cnm_p001')
    expect(unique.kind).toBe('topic')
    if (unique.kind === 'topic') {
      expect(unique.topic.id).toBe('@xiaoyang111222/cn-math-taxonomy:cnm_p001')
    }
    expect(() =>
      store.resolveTopic('@xiaoyang111222/cn-math-taxonomy:cnm_p001', 'momoheal/studyhard'),
    ).toThrow(/conflicts with dataset/)
  })

  it('resolves historical aliases and marks unresolved targets', () => {
    const alias = store.resolveTopic('cnm_ext_001', '@xiaoyang111222/cn-math-taxonomy')
    expect(alias.kind).toBe('alias')
    if (alias.kind === 'alias') {
      expect(alias.targets.length).toBeGreaterThan(0)
      expect(alias.targets.every((target) => target.id.startsWith('@xiaoyang111222/cn-math-taxonomy:'))).toBe(true)
      expect(alias.targets.every((target) => target.resolved)).toBe(true)
    }
    const dangling = store.resolveTopic('cns_p007', '@xiaoyang111222/cn-math-taxonomy')
    expect(dangling.kind).toBe('alias')
    if (dangling.kind === 'alias') {
      expect(dangling.targets[0]?.resolved).toBe(false)
    }
  })

  it('requires canonical IDs for colliding question and standard IDs', () => {
    const commonQuestion = [...xy.questionsById.keys()].find((id) => mh.questionsById.has(id))
    expect(commonQuestion).toBeDefined()
    if (commonQuestion) {
      expect(() => store.resolveQuestion(commonQuestion)).toThrow(/Ambiguous question ID/)
      const resolved = store.resolveQuestion(`@momoheal/studyhard:${commonQuestion}`)
      expect(resolved.question.id).toBe(`@momoheal/studyhard:${commonQuestion}`)
    }
    const commonStandard = [...xy.standardsById.keys()].find((id) => mh.standardsById.has(id))
    expect(commonStandard).toBeDefined()
    if (commonStandard) {
      expect(() => store.resolveStandard(commonStandard)).toThrow(/Ambiguous standard ID/)
      const resolved = store.resolveStandard(`@xiaoyang111222/cn-math-taxonomy:${commonStandard}`)
      expect(resolved.standard.rawId).toBe(commonStandard)
    }
  })
})

describe('topic search and prerequisites', () => {
  it('searches across all datasets by default and narrows with dataset', () => {
    const cards = searchTopics(store.datasets, { query: '分数' })
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => card.id.startsWith('@'))).toBe(true)
    const datasets = new Set(cards.map((card) => card.dataset))
    expect(datasets.size).toBeGreaterThan(0)

    const onlyMh = searchTopics([mh], { query: '分数' })
    expect(onlyMh.every((card) => card.dataset === mh.namespace)).toBe(true)
    const infinite = searchTopics(store.datasets, { subject: 'chinese', grade: 1 })
    expect(infinite.length).toBeGreaterThan(0)
    expect(infinite.every((card) => card.subject === 'chinese' && card.grade === 1)).toBe(true)
    const facets = topicFacets(store.datasets)
    expect(facets).toHaveLength(2)
  })

  it('traverses prerequisites inside one dataset with canonical IDs', () => {
    const topic = xy.topics.find((item) => item.prerequisiteCount > 0)
    expect(topic).toBeDefined()
    if (!topic) return
    const result = explorePrerequisites(topic, { direction: 'prerequisites', depth: 2, strength: 'all' })
    expect(result.nodes.length).toBeGreaterThan(1)
    expect(result.nodes.every((node) => node.id.startsWith('@xiaoyang111222/cn-math-taxonomy:'))).toBe(true)
    expect(result.edges.every((edge) => edge.from.startsWith(`${xy.namespace}:`))).toBe(true)
    expect(result.learning_order?.at(-1)).toBe(topic.id)
    expect(result.learning_order?.length).toBe(new Set(result.learning_order).size)
    expect(Array.isArray(result.roots)).toBe(true)

    const dependents = explorePrerequisites(topic, { direction: 'dependents', depth: 1, strength: 'hard' })
    expect(dependents.edges.every((edge) => edge.strength === 'hard')).toBe(true)
  })
})

describe('textbook mappings', () => {
  it('lists textbooks, groups units, and filters mapped topics', () => {
    const overviews = listTextbookMappings(store.datasets)
    expect(overviews).toHaveLength(5)
    expect(overviews.every((item) => item.dataset === xy.namespace)).toBe(true)
    expect(overviews.some((item) => item.subject === 'math')).toBe(true)
    expect(overviews.every((item) => item.status === 'draft')).toBe(true)

    const entries = filterTextbookEntries(store.datasets, { subject: 'math', grade: 1, semester: '上' })
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every((entry) => entry.topic_id.startsWith(`${xy.namespace}:`))).toBe(true)
    const units = groupTextbookUnits(entries)
    expect(units.length).toBeGreaterThan(0)
    expect(units.reduce((sum, unit) => sum + unit.topic_count, 0)).toBe(entries.length)

    const unit = units[0]!.unit!
    const unitEntries = filterTextbookEntries(store.datasets, {
      subject: 'math',
      grade: 1,
      semester: '上',
      unit,
    })
    expect(unitEntries.length).toBeGreaterThan(0)
    expect(unitEntries.every((entry) => entry.unit?.includes(unit))).toBe(true)
  })
})

describe('questions, standards, and grading', () => {
  it('filters questions and resolves standards', () => {
    const topic = xy.topics.find((item) => item.questionCount > 0)!
    const questions = filterQuestions(xy.questionsByTopic.get(topic.rawId) ?? [], {})
    expect(questions.length).toBe(topic.questionCount)
    const choice = filterQuestions(xy.questions, { subject: 'math', type: 'choice' })
    expect(choice.length).toBeGreaterThan(0)
    expect(choice.every((question) => question.raw.type === 'choice')).toBe(true)

    const standards = searchStandards(store.datasets, { subject: 'math', query: '' })
    expect(standards.length).toBeGreaterThan(0)
    expect(standards.every((standard) => standard.subjects.includes('math'))).toBe(true)
  })

  it('grades objective answers deterministically and defers subjective ones', () => {
    const make = (raw: Partial<RawQuestion>): Question => {
      const full: RawQuestion = {
        id: 'q1',
        topicId: 't1',
        prompt: 'p',
        answer: 'A',
        ...raw,
      }
      return { dataset: xy, raw: full, rawId: 'q1', id: `${xy.namespace}:q1` }
    }
    expect(gradeAnswer(make({ type: 'choice', answer: 'A', choices: [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }] }), 'a').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'choice', answer: 'A', choices: [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }] }), '正确').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'choice', answer: 'A', choices: [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }] }), 'B').verdict).toBe('incorrect')

    expect(gradeAnswer(make({ type: 'numeric', answer: '1/4' }), '0.25').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'numeric', answer: '-1/2' }), '-0.5').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'numeric', answer: '1/4' }), '1/5').verdict).toBe('incorrect')
    expect(gradeAnswer(make({ type: 'numeric', answer: '2，3' }), '2, 3').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'numeric', answer: '2，3', unordered: true }), '3, 2').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'numeric', answer: '2，3' }), '3, 2').verdict).toBe('incorrect')
    expect(gradeAnswer(make({ type: 'numeric', answer: '4' }), '４').verdict).toBe('correct')

    expect(gradeAnswer(make({ type: 'short', answer: 'hi', accept: ['hi', 'Hi'] }), 'HI').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'short', answer: 'hi', accept: ['hi', 'Hi'] }), 'hello').verdict).toBe('incorrect')
    expect(gradeAnswer(make({ type: 'short', answer: '自由回答' }), '另一种回答').verdict).toBe('needs_self_check')
    expect(gradeAnswer(make({ type: 'self', answer: '参考答案' }), '参考答案').verdict).toBe('correct')
    expect(gradeAnswer(make({ type: 'self', answer: '参考答案' }), '不同答案').verdict).toBe('needs_self_check')
  })

  it('shrinks pages to stay under the character limit', () => {
    const items = Array.from({ length: 20 }, (_, index) => index)
    const result = fitPage({
      items,
      offset: 0,
      total: 20,
      format: 'markdown',
      build: (pageItems, meta) => ({
        markdown: pageItems.map((item) => `- item ${item} ${'x'.repeat(2000)}`).join('\n'),
        json: { items: pageItems, meta },
      }),
    })
    expect(result.text.length).toBeLessThanOrEqual(25_000)
    expect(result.pageItems.length).toBeLessThan(20)
    expect(result.meta.next_offset).toBe(result.pageItems.length)
  })
})
