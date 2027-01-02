import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)

interface FakeElement {
  type: unknown
  props: Record<string, unknown>
  children: unknown[]
}

interface HookStore {
  cursor: number
  states: unknown[]
}

function loadClient(options: {
  withPreviewLibs?: boolean
  workspace?: { startSession?: (...args: unknown[]) => void }
  sessions?: { refresh?: () => unknown }
  reactDom?: { createPortal: (node: unknown, container: unknown) => unknown }
} = {}) {
  const source = readFileSync(
    resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'),
    'utf8',
  )
  const stores = new Map<string, HookStore>()
  let hookContext: HookStore | null = null
  const Fragment = 'Fragment'
  const React = {
    Fragment,
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): FakeElement {
      return { type, props: props || {}, children: children.flat(Infinity) }
    },
    useState(initial: unknown) {
      const ctx = hookContext!
      const index = ctx.cursor++
      if (!(index in ctx.states)) {
        ctx.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      return [ctx.states[index], (value: unknown) => {
        ctx.states[index] = typeof value === 'function' ? (value as (old: unknown) => unknown)(ctx.states[index]) : value
      }]
    },
    useEffect() { /* effects are not run in this render-only harness */ },
    useCallback(callback: unknown) { return callback },
    useRef(initial: unknown) {
      const ctx = hookContext!
      const index = ctx.cursor++
      if (!(index in ctx.states)) ctx.states[index] = { current: initial }
      return ctx.states[index]
    },
  }
  interface StoreSnapshot {
    view: string
    images: Array<{ id?: string; drafts?: Array<{ id: string; mistakeTypes?: string[]; topicTags?: string }> }>
    importState: { index?: number; drafts: Array<{ mistakeTypes?: string[]; topicTags?: string }> } | null
  }
  interface WorkbenchStoreLike {
    getState(): StoreSnapshot
    patch(partial: Record<string, unknown>): void
    navigate(view: string): void
    openDetail(id: string, from?: string): void
    openExam(id: string): void
    setExamId(value: string | null): void
    openImport(payload: Record<string, unknown>): void
    closeImport(): void
  }
  let capturedMain: ((props: Record<string, unknown>) => unknown) | null = null
  let capturedMainOptions: { name: string; inject?: () => Record<string, unknown> } | null = null
  const ctx = {
    effect(callback: () => unknown) { try { callback() } catch { /* no DOM */ } },
    get(name: string) {
      if (name === 'uiWorkspace') return options.workspace
      if (name === 'sessions') return options.sessions
      return undefined
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(options: { name: string; inject?: () => Record<string, unknown> }, component: (props: Record<string, unknown>) => unknown) {
        if (options.name === 'main') {
          capturedMain = component
          capturedMainOptions = options
        }
        return () => {}
      },
    },
    logger: { info() {} },
  }
  const module = { exports: {} as Record<string, unknown> }
  new Function('require', 'exports', 'module', source)(
    (id: string) => {
      if (id === 'react') return React
      if (id === 'react-dom') {
        if (options.reactDom) return options.reactDom
        throw new Error('react-dom not provided')
      }
      if (options.withPreviewLibs) {
        if (id === 'katex') return nodeRequire('katex')
        if (id === 'marked') return nodeRequire('marked')
        if (id === 'virtual:katex-css') return ''
      }
      throw new Error(`unexpected require ${id}`)
    },
    module.exports,
    module,
  )
  ;(module.exports.apply as (ctx: unknown) => void)(ctx)
  expect(capturedMain).toBeTruthy()

  let hostElements: FakeElement[] = []

  function render(node: unknown, path: string): string {
    if (node === null || node === undefined || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map((child, i) => render(child, `${path}/${i}`)).join('')
    const element = node as FakeElement
    if (typeof element.type === 'function') {
      if (element.type === Fragment) return render(element.children, path)
      const name = (element.type as { name?: string }).name || 'anon'
      const key = `${path}:${name}`
      let store = stores.get(key)
      if (!store) {
        store = { cursor: 0, states: [] }
        stores.set(key, store)
      }
      const previous = hookContext
      store.cursor = 0
      hookContext = store
      let output: unknown
      try {
        output = (element.type as (props: Record<string, unknown>) => unknown)({ ...element.props, children: element.children })
      } finally {
        hookContext = previous
      }
      return render(output, `${path}/${name}`)
    }
    hostElements.push(element)
    return `<${String(element.type)}>${render(element.children, path)}</${String(element.type)}>`
  }

  const rootStore = () => stores.get('/:KidPilotApp')!
  const mainProps = () => {
    const options = capturedMainOptions as { inject?: () => Record<string, unknown> } | null
    return options && typeof options.inject === 'function' ? options.inject() : {}
  }
  const workbenchStore = mainProps().workbenchStore as WorkbenchStoreLike
  const rerender = () => {
    hostElements = []
    return render({ type: capturedMain, props: mainProps(), children: [] }, '/')
  }
  const storeOf = (name: string) => {
    const key = [...stores.keys()].find((entry) => entry.endsWith(`:${name}`))
    if (!key) throw new Error(`component store not found: ${name}`)
    return stores.get(key)!
  }
  const hostElementsOf = (tag: string) => hostElements.filter((element) => element.type === tag)
  rerender()
  return { render, rerender, rootStore, storeOf, hostElementsOf, store: workbenchStore, mainProps }
}

const now = '2026-12-22T08:00:00.000Z'
const DEFAULT_PREFS_TEST = {
  confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50,
  enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'],
  reviewPlanSize: 3, reviewPlanMinutes: 10, reviewAutonomy: 'auto', reviewPausedSubjects: [],
}
const activePlanForTest = {
  id: 'rp_1', title: '三年级数学 · 期中复习', kind: 'midterm', subject: '数学', gradeTerm: '三年级上',
  startDate: '2026-10-20', endDate: '2027-01-08', dailyTasks: 3, dailyMinutes: 10, skipWeekdays: [0],
  status: 'active', source: 'ai', replanRemaining: 3, canReplan: true, replanCount: 0,
  coverage: [{ topicId: 'topic_fraction', topicName: '分数的意义', state: 'learning', plannedCount: 1, doneCount: 0, covered: true, hasQuestions: true }],
  context: { topics: [{ id: 'topic_fraction', name: '分数的意义' }], materials: [] },
  range: { unitIds: ['u1'], topicIds: ['topic_fraction'] }, sprints: [],
}
const activeProgressForTest = {
  id: 'tp_1', subject: '数学', gradeTerm: '三年级上', status: 'active',
  dates: { start: '2026-10-20', midterm: '2026-11-04', end: '2027-01-08' },
  units: [{ chapterId: 'u1', title: '分数的意义', stage: 1, topics: [{ id: 'topic_fraction', name: '分数的意义' }] }],
  textbook: null, updatedAt: '2026-12-22T08:00:00.000Z',
}
const item = {
  id: 'mis_1', shortId: 'A7k2Pq', notebookId: 'nb_default_math', stem: '解方程 $2x+4=10$', wrongAnswer: 'x=2',
  mistakeType: 'calculation', mistakeTypes: ['calculation'], subject: '数学', difficulty: 3, paperTier: '基础', gradeTerm: '七年级上',
  topicTags: ['一元一次方程', '移项'], canonicalTopicIds: ['@author/project:raw_1'], prerequisiteIds: ['@author/project:raw_0'],
  gradingSource: 'deterministic', masteryProb: 56, masterySource: 'rule', masteryNote: '规则兜底', reviewRound: 1,
  nextReviewAt: now, cachedVariant: null, createdAt: now, updatedAt: now,
  reviewState: 'mastered', practiceCount: 1, lastPracticedAt: now, answersHidden: false,
}
const practice = {
  id: 'pr_1', mistakeId: 'mis_1', source: 'tutor', result: 'correct', variantStem: '变式题 $x+1=2$',
  variantAnswer: 'x=1', gradingSource: 'deterministic', examId: 'exam_1', note: '辅导记录', ts: now,
}
const detail = {
  ...item, answer: 'x=3', solution: '移项得 $2x=6$', practices: [practice],
  notebook: { id: 'nb_default_math', name: '数学', stage: '上海五四制', subject: 'math' },
  prerequisiteChain: [{ id: '@author/project:raw_0', label: '先修知识点 1' }], masteryThreshold: 50, role: 'parent', canRevealAnswers: false,
}
const exam = {
  id: 'exam_1', title: '周末练习', status: 'generated', itemCount: 1, answeredCount: 0, createdAt: now, completedAt: null,
  items: [{ mistakeId: 'mis_1', shortId: 'A7k2Pq', order: 0, stem: item.stem, answer: 'x=3', solution: '移项', questionType: 'fill', attempts: [{ ts: now, result: 'wrong' }] }],
}
const errorStats = {
  totalMistakes: 1, masteredCount: 1, reviewingCount: 0, newCount: 0, masteryRate: 100,
  stateDistribution: { new: 0, reviewing: 0, mastered: 1 },
  subjectDistribution: [{ subject: 'math', label: '数学', count: 1, percent: 100 }],
  trend: [{ label: '12/22', start: now, added: 1, mastered: 1 }],
  mistakeTypeDistribution: [{ type: 'calculation', count: 1 }],
  difficultyDistribution: [1, 2, 3, 4, 5].map((difficulty) => ({ difficulty, count: difficulty === 3 ? 1 : 0 })),
  weakTopics: [{ tag: '一元一次方程', count: 1, masteredCount: 1, wrongCount: 1, masteryRate: 100 }],
}
const practiceStats = {
  totalPractices: 1, correctCount: 1, wrongCount: 0, unknownCount: 0, accuracy: 100, activeDays: 1,
  heatmap: Array.from({ length: 182 }, (_, i) => ({ date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, count: i % 3, level: i % 5 })),
  repeatedWrong: [{ mistakeId: 'mis_1', shortId: 'A7k2Pq', stem: item.stem, wrongCount: 2, practiceCount: 3, masteryProb: 56, reviewState: 'reviewing' }],
}

describe('KidPilot v2 client render smoke', () => {
  it('notebook keeps only 录入错题 / 导出试卷 and shows the in-KidPilot AI typesetting action for selected mistakes', () => {
    const sessionCalls: unknown[][] = []
    const app = loadClient({ workspace: { startSession: (...args: unknown[]) => { sessionCalls.push(args) } } })
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 3, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    const first = { ...item, answer: 'x=3' }
    const second = { ...item, id: 'mis_2', shortId: 'B8m3Qr', stem: '解方程 $3x-1=8$', answer: 'x=3' }
    const third = { ...item, id: 'mis_3', shortId: 'C9n4Rs', stem: '另一道八年级错题', gradeTerm: '八年级上' }

    app.store.navigate('notebook')
    app.rerender()
    const notebook = app.storeOf('NotebookView')
    notebook.states[0] = [first, second, third]
    notebook.states[1] = false
    notebook.states[2] = { q: '', gradeTerm: '七年级上', status: '', tag: '', paperTier: '' }
    let html = app.rerender()

    expect(html).toContain('把每一次卡住，变成下一次会做')
    expect(html).not.toContain('点击卡片查看知识点、启发辅导或练习历史')
    expect(html).not.toContain('导出打印')
    expect(html).not.toContain('比较相似度')
    expect(html).not.toContain('重新识别标签')
    const buttons = () => app.hostElementsOf('button')
    expect(buttons().some((element) => element.children.includes('多选') || element.children.includes('退出多选'))).toBe(false)
    const buttonHasText = (text: string) => buttons().find((element) => element.children.includes(text))
    const headActionLabels = () => {
      const headActions = app.hostElementsOf('div').find((element) => element.props.className === 'kp-head-actions')
      expect(headActions).toBeTruthy()
      const labels: string[] = []
      const walk = (node: unknown) => {
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (!node || typeof node !== 'object') return
        const element = node as FakeElement
        if (element.type === 'button') {
          labels.push(element.children.filter((entry) => typeof entry === 'string').join(''))
          return
        }
        walk(element.children)
      }
      walk(headActions!.children)
      return labels
    }
    expect(headActionLabels()).toEqual(['录入错题', '导出试卷'])

    ;(buttonHasText('导出试卷')!.props.onClick as () => void)()
    html = app.rerender()
    expect(notebook.states[3]).toBe(true)
    expect(notebook.states[4]).toEqual(['mis_1', 'mis_2'])
    expect(html).toContain('AI 排版试卷（2 道）')
    expect(html).toContain('取消')
    expect(buttonHasText('导出试卷')).toBeUndefined()
    expect(buttonHasText('录入错题')).toBeUndefined()
    expect(headActionLabels()).toEqual(['AI 排版试卷（2 道）', '取消'])
    const checkboxes = app.hostElementsOf('input').filter((element) => element.props.type === 'checkbox')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes.every((element) => element.props.checked === true)).toBe(true)

    ;(buttonHasText('取消')!.props.onClick as () => void)()
    app.rerender()
    expect(notebook.states[3]).toBe(false)
    expect(notebook.states[4]).toEqual([])
    expect(buttonHasText('导出试卷')).toBeTruthy()
    expect(buttonHasText('录入错题')).toBeTruthy()

    ;(buttonHasText('导出试卷')!.props.onClick as () => void)()
    app.rerender()
    const secondCheckbox = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '选择 B8m3Qr')
    expect(secondCheckbox).toBeTruthy()
    ;(secondCheckbox!.props.onChange as () => void)()
    app.rerender()
    expect(notebook.states[4]).toEqual(['mis_1'])
    expect(buttonHasText('AI 排版试卷（1 道）')).toBeTruthy()
    // AI typesetting is now started inside KidPilot through the AI runtime API (covered by the next test);
    // selecting mistakes must never open a DSH conversation or copy a prompt.
    expect(sessionCalls).toHaveLength(0)
    expect(first.id).toBe('mis_1')
    expect(second.id).toBe('mis_2')
    expect(third.id).toBe('mis_3')
  })

  it('toggles notebook sort on the search row, filters by created date and mistake type, and omits the empty tag placeholder', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 2, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    const older = {
      ...item, id: 'mis_old', shortId: 'Old001', stem: '旧创建新修改这道题', topicTags: [],
      mistakeTypes: ['careless'], mistakeType: 'careless',
      canonicalTopicIds: ['@author/project:raw_1'], customKnowledgePoints: ['连乘应用题'],
      createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-25T08:00:00.000Z',
    }
    const newer = {
      ...item, id: 'mis_new', shortId: 'New001', stem: '新创建旧修改这道题', topicTags: [],
      mistakeTypes: ['calculation'], mistakeType: 'calculation',
      canonicalTopicIds: [], customKnowledgePoints: ['移项'],
      createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z',
    }
    const todayItem = {
      ...newer, id: 'mis_today', shortId: 'Tod001', stem: '今天新建的这道题',
      createdAt: new Date().toISOString(), updatedAt: '2026-12-01T08:00:00.000Z',
    }
    app.store.navigate('notebook')
    app.rerender()
    const notebook = app.storeOf('NotebookView')
    notebook.states[0] = [older, newer]
    notebook.states[1] = false
    notebook.states[6] = { '@author/project:raw_1': '乘法应用题' }
    let html = app.rerender()

    expect(html.indexOf('新创建旧修改这道题')).toBeLessThan(html.indexOf('旧创建新修改这道题'))
    expect(html).not.toContain('待添加标签')
    expect(html).toContain('创建日期')
    expect(html).toContain('错因')
    expect(html).toContain('知识点')
    expect(html).not.toContain('自定义')
    const triggerLabel = (ariaLabel: string) => {
      const trigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === ariaLabel)
      expect(trigger).toBeTruthy()
      const value = (trigger!.children as FakeElement[]).find((child) => child.props && child.props.className === 'kp-dd-value')
      return value ? value.children.join('') : ''
    }
    expect(triggerLabel('错因')).toBe('全部')
    expect(triggerLabel('知识点')).toBe('全部')
    expect(triggerLabel('标签筛选')).toBe('全部')
    expect(triggerLabel('创建日期')).toBe('全部')
    expect(app.hostElementsOf('input').filter((element) => element.props.type === 'date')).toHaveLength(0)
    const sortButton = () => app.hostElementsOf('button').find((element) => element.props.className === 'kp-sort-toggle')
    expect(sortButton()).toBeTruthy()
    expect(sortButton()!.children).toHaveLength(1)
    expect(sortButton()!.children).toContain('创建时间 ↓')
    ;(sortButton()!.props.onClick as () => void)()
    html = app.rerender()
    expect(sortButton()!.children).toContain('修改时间 ↓')
    expect(html.indexOf('旧创建新修改这道题')).toBeLessThan(html.indexOf('新创建旧修改这道题'))
    ;(sortButton()!.props.onClick as () => void)()
    html = app.rerender()
    expect(sortButton()!.children).toContain('创建时间 ↓')
    expect(html.indexOf('新创建旧修改这道题')).toBeLessThan(html.indexOf('旧创建新修改这道题'))

    notebook.states[2] = {
      q: '', gradeTerm: '', status: '', tag: '', paperTier: '', mistakeType: '',
      sortBy: 'createdAt', createdRange: 'today',
    }
    notebook.states[0] = [older, newer, todayItem]
    html = app.rerender()
    expect(html).toContain('今天新建的这道题')
    expect(html).not.toContain('旧创建新修改这道题')
    expect(html).not.toContain('新创建旧修改这道题')

    notebook.states[2] = {
      q: '', gradeTerm: '', status: '', tag: '', paperTier: '', mistakeType: 'careless', knowledgePoint: '',
      sortBy: 'createdAt', createdRange: '',
    }
    html = app.rerender()
    expect(html).toContain('旧创建新修改这道题')
    expect(html).not.toContain('新创建旧修改这道题')
    expect(html).not.toContain('今天新建的这道题')

    notebook.states[0] = [older, newer]
    notebook.states[2] = {
      q: '', gradeTerm: '', status: '', tag: '', paperTier: '', mistakeType: '', knowledgePoint: '乘法应用题',
      sortBy: 'createdAt', createdRange: '',
    }
    html = app.rerender()
    expect(html).toContain('旧创建新修改这道题')
    expect(html).not.toContain('新创建旧修改这道题')
    expect(html).not.toContain('今天新建的这道题')

    notebook.states[2] = {
      q: '', gradeTerm: '', status: '', tag: '', paperTier: '', mistakeType: '', knowledgePoint: '移项',
      sortBy: 'createdAt', createdRange: '',
    }
    html = app.rerender()
    expect(html).toContain('新创建旧修改这道题')
    expect(html).not.toContain('旧创建新修改这道题')
    expect(html).not.toContain('今天新建的这道题')
  })

  it('exports notebook mistakes in the current created/updated descending order', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const run = {
      id: 'airun_sort_test', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 2 道题',
      status: 'queued', createdAt: now, updatedAt: now, startedAt: null, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeIds: ['mis_new', 'mis_old'], title: null }, promptVersion: 'exam-typeset/test',
      yields: [], artifacts: [], result: null, error: null, stages: [],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/ai/exam-typeset/runs')) return { ok: true, status: 201, json: async () => ({ ok: true, data: { run } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      const root = app.rootStore()
      root.states[3] = {
        notebookCount: 1, mistakeCount: 2, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
        notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
      }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      const older = { ...item, id: 'mis_old', shortId: 'Old001', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-25T08:00:00.000Z' }
      const newer = { ...item, id: 'mis_new', shortId: 'New001', createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z' }
      app.store.navigate('notebook')
      app.rerender()
      const notebook = app.storeOf('NotebookView')
      notebook.states[0] = [older, newer]
      notebook.states[1] = false
      notebook.states[2] = {
        q: '', gradeTerm: [], subject: [], status: [], tag: [], paperTier: [], mistakeType: [], knowledgePoint: [],
        sortBy: 'createdAt', createdRange: '',
      }
      app.rerender()
      const buttonHasText = (text: string) => app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes(text)))
      const clickExportAndTypeset = async () => {
        ;(buttonHasText('导出试卷')!.props.onClick as () => void)()
        app.rerender()
        ;(buttonHasText('AI 排版试卷')!.props.onClick as () => void)()
        await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/ai/exam-typeset/runs'))).toBe(true))
        await new Promise((resolve) => setTimeout(resolve, 0))
        return requests.filter((entry) => entry.url.endsWith('/ai/exam-typeset/runs')).pop()!.body
      }
      expect(await clickExportAndTypeset()).toEqual({ mistakeIds: ['mis_new', 'mis_old'] })
      ;(app.hostElementsOf('button').find((element) => element.props.className === 'kp-sort-toggle')!.props.onClick as () => void)()
      app.rerender()
      expect(await clickExportAndTypeset()).toEqual({ mistakeIds: ['mis_old', 'mis_new'] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('scopes notebook AI typesetting to currently filtered mistakes and keeps the button count in sync', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const run = {
      id: 'airun_filter_scope', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 1 道题',
      status: 'queued', createdAt: now, updatedAt: now, startedAt: null, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeIds: ['mis_eng'], title: null }, promptVersion: 'exam-typeset/test',
      yields: [], artifacts: [], result: null, error: null, stages: [],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/ai/exam-typeset/runs')) return { ok: true, status: 201, json: async () => ({ ok: true, data: { run } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      const root = app.rootStore()
      root.states[3] = {
        notebookCount: 1, mistakeCount: 3, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
        notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
      }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      const mathVariant = {
        ...item, id: 'mis_math_1', shortId: 'Mat001', subject: '数学',
        cachedVariant: { stem: '变式题', answer: 'x=5', solution: '移项', difficulty: 4, knowledgePoints: ['一元一次方程'], runId: 'airun_variant_1' },
      }
      const mathPlain = { ...item, id: 'mis_math_2', shortId: 'Mat002', subject: '数学', cachedVariant: null }
      const english = { ...item, id: 'mis_eng', shortId: 'Eng001', subject: '英语', cachedVariant: null }
      app.store.navigate('notebook')
      app.rerender()
      const notebook = app.storeOf('NotebookView')
      notebook.states[0] = [mathVariant, mathPlain, english]
      notebook.states[1] = false
      notebook.states[2] = {
        q: '', gradeTerm: [], subject: [], status: [], tag: [], paperTier: [], mistakeType: [], knowledgePoint: [],
        sortBy: 'createdAt', createdRange: '',
      }
      notebook.states[3] = false
      notebook.states[4] = []
      notebook.states[8] = []
      app.rerender()
      const buttonHasText = (text: string) => app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes(text)))
      ;(buttonHasText('导出试卷')!.props.onClick as () => void)()
      app.rerender()
      expect(buttonHasText('AI 排版试卷（3 道）')).toBeTruthy()
      const addVariant = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-variant-add-btn'))!
      ;(addVariant.props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation() {} })
      app.rerender()
      expect(buttonHasText('AI 排版试卷（4 道）')).toBeTruthy()

      notebook.states[2] = { ...notebook.states[2], subject: ['英语'] }
      let html = app.rerender()
      expect(html).toContain('筛选出 1 / 3 道')
      expect(buttonHasText('AI 排版试卷（1 道）')).toBeTruthy()
      expect(html).toContain('AI 排版试卷（1 道）')

      notebook.states[2] = { ...notebook.states[2], subject: ['数学'] }
      html = app.rerender()
      expect(html).toContain('筛选出 2 / 3 道')
      expect(html).toContain('AI 排版试卷（3 道）')

      notebook.states[2] = { ...notebook.states[2], subject: ['英语'] }
      app.rerender()
      ;(buttonHasText('AI 排版试卷（1 道）')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/ai/exam-typeset/runs') && entry.method === 'POST')).toBe(true))
      const post = requests.find((entry) => entry.url.endsWith('/ai/exam-typeset/runs') && entry.method === 'POST')!
      expect(post.body).toEqual({ mistakeIds: ['mis_eng'] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('supports subject filtering and multi-select filters in the notebook', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 2, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 1,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    const mathItem = {
      ...item, id: 'mis_math', shortId: 'Mat001', stem: '数学基础题', subject: '数学', gradeTerm: '七年级上', paperTier: '基础',
      mistakeTypes: ['calculation'], mistakeType: 'calculation', topicTags: ['移项'], reviewState: 'mastered', customKnowledgePoints: [],
    }
    const englishItem = {
      ...item, id: 'mis_eng', shortId: 'Eng001', stem: '英语提高题', subject: '英语', gradeTerm: '八年级上', paperTier: '提高',
      mistakeTypes: ['careless'], mistakeType: 'careless', topicTags: ['时态'], reviewState: 'new', canonicalTopicIds: [], customKnowledgePoints: ['一般现在时'],
    }
    app.store.navigate('notebook')
    app.rerender()
    const notebook = app.storeOf('NotebookView')
    notebook.states[0] = [mathItem, englishItem]
    notebook.states[1] = false
    notebook.states[6] = { '@author/project:raw_1': '乘法应用题' }
    let html = app.rerender()

    const triggerLabel = (ariaLabel: string) => {
      const trigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === ariaLabel)
      expect(trigger).toBeTruthy()
      const value = (trigger!.children as FakeElement[]).find((child) => child.props && child.props.className === 'kp-dd-value')
      return value ? value.children.join('') : ''
    }
    const buttonText = (node: unknown): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(buttonText).join('')
      if (!node || typeof node !== 'object') return ''
      return buttonText((node as FakeElement).children || [])
    }
    const openFilterOptions = (ariaLabel: string) => {
      const trigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === ariaLabel)
      expect(trigger).toBeTruthy()
      ;(trigger!.props.onClick as () => void)()
      app.rerender()
      return app.hostElementsOf('button').filter((element) => element.props.role === 'option' && element.props['aria-multiselectable'] === undefined)
    }

    expect(triggerLabel('科目')).toBe('全部')
    expect(html).toContain('数学基础题')
    expect(html).toContain('英语提高题')

    const fullDefaults = {
      q: '', gradeTerm: [], subject: [], status: [], tag: [], paperTier: [], mistakeType: [], knowledgePoint: [],
      sortBy: 'createdAt', createdRange: '',
    }
    notebook.states[2] = { ...fullDefaults, subject: ['英语'] }
    html = app.rerender()
    expect(html).not.toContain('数学基础题')
    expect(html).toContain('英语提高题')
    expect(triggerLabel('科目')).toBe('英语')

    notebook.states[2] = { ...fullDefaults, subject: ['英语', '数学'], mistakeType: ['calculation', 'careless'], tag: ['移项', '时态'], knowledgePoint: ['乘法应用题', '一般现在时'], paperTier: ['基础', '提高'], gradeTerm: ['七年级上', '八年级上'] }
    html = app.rerender()
    expect(html).toContain('数学基础题')
    expect(html).toContain('英语提高题')
    expect(triggerLabel('科目')).toBe('已选 2 项')
    expect(triggerLabel('错因')).toBe('已选 2 项')

    const statusOptions = openFilterOptions('状态')
    const masteredOption = statusOptions.find((element) => buttonText(element) === '已掌握')
    expect(masteredOption).toBeTruthy()
    ;(masteredOption!.props.onClick as () => void)()
    html = app.rerender()
    expect(notebook.states[2].status).toEqual(['mastered'])
    expect(triggerLabel('状态')).toBe('已掌握')
    expect(html).toContain('数学基础题')
    expect(html).not.toContain('英语提高题')
    const stillOpenOptions = app.hostElementsOf('button').filter((element) => element.props.role === 'option')
    const newOption = stillOpenOptions.find((element) => buttonText(element) === '待复习')
    expect(newOption).toBeTruthy()
    ;(newOption!.props.onClick as () => void)()
    html = app.rerender()
    expect(notebook.states[2].status).toEqual(['mastered', 'new'])
    expect(triggerLabel('状态')).toBe('已选 2 项')
    expect(html).toContain('数学基础题')
    expect(html).toContain('英语提高题')

    notebook.states[2] = { ...fullDefaults }
    app.rerender()
    const chip = (text: string) => app.hostElementsOf('button').find((element) => String(element.props.className || '').split(' ').includes('kp-chip') && element.children.includes(text))
    ;(chip('基础')!.props.onClick as () => void)()
    app.rerender()
    ;(chip('提高')!.props.onClick as () => void)()
    html = app.rerender()
    expect(notebook.states[2].paperTier).toEqual(['基础', '提高'])
    expect(html).toContain('数学基础题')
    expect(html).toContain('英语提高题')
  })

  it('renders all six views and key modals with realistic data and friendly labels', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 1, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }

    app.store.navigate('notebook')
    app.rerender()
    const notebook = app.storeOf('NotebookView')
    notebook.states[0] = [item]
    notebook.states[1] = false
    let html = app.rerender()
    expect(html).toContain('A7k2Pq')
    expect(html).toContain('已掌握')
    expect(html).not.toContain('@author/project')
    expect(html).not.toContain('hint_1')
    expect(app.hostElementsOf('input').some((element) => String(element.props.placeholder || '') === '搜索题目或 6 位短 ID…')).toBe(true)
    expect(app.hostElementsOf('input').some((element) => String(element.props.placeholder || '').includes('知识点'))).toBe(false)
    expect(html).toContain('标签筛选')
    expect(html).not.toContain('全部标签')
    expect(html).not.toContain('暂无标签')
    expect(html).toContain('难度分组')
    expect(html).not.toContain('全部知识点')
    expect(html).not.toContain('搜索题目、知识点')
    notebook.states[2] = { q: '一元一次方程', gradeTerm: '', status: '', tag: '', paperTier: '' }
    html = app.rerender()
    expect(html).toContain('没有符合筛选条件的错题')
    notebook.states[2] = { q: 'A7k2Pq', gradeTerm: '', status: '', tag: '', paperTier: '' }
    html = app.rerender()
    expect(html).toContain('A7k2Pq')
    expect(html).toContain('清空筛选')
    notebook.states[2] = { q: '', gradeTerm: '', status: '', tag: '', paperTier: '' }
    html = app.rerender()

    root.states[1] = 'parent'
    app.store.openDetail('mis_1', 'notebook')
    app.rerender()
    const detailView = app.storeOf('DetailView')
    detailView.states[0] = detail
    detailView.states[1] = false
    html = app.rerender()
    expect(html).toContain('已掌握概率')
    expect(html).not.toContain('先修知识链')
    expect(html).not.toContain('先修链')
    expect(html).toContain('x=3')
    expect(html).toContain('规则兜底')
    expect(html).toContain('错误作答')
    expect(html).not.toContain('我的错误作答')
    expect(html).toContain('科目')
    expect(html).toContain('难度分组')
    expect(html).not.toContain('卷别')
    expect(html).not.toContain('还没有录入完整解析')
    expect(html).toContain('手动关联')
    expect(html).toContain('AI 判断')
    // Upload/replace original image lives inside the edit form together with Edit.
    const treeHasText = (node: unknown, text: string): boolean => {
      if (typeof node === 'string') return node === text
      if (!node || typeof node !== 'object') return false
      if (Array.isArray(node)) return node.some((child) => treeHasText(child, text))
      return ((node as FakeElement).children || []).some((child) => treeHasText(child, text))
    }
    const stemCardHead = app.hostElementsOf('div').find((el) => el.props.className === 'kp-card-head' && treeHasText(el.children, '题目'))
    expect(stemCardHead).toBeTruthy()
    expect(treeHasText(stemCardHead, '编辑')).toBe(true)
    expect(treeHasText(stemCardHead, '上传原题图') || treeHasText(stemCardHead, '更换原题图')).toBe(false)
    expect(app.hostElementsOf('button').filter((btn) => btn.children.includes('上传原题图') || btn.children.includes('更换原题图'))).toHaveLength(0)
    expect(html).toContain('手动关联知识点')
    expect(html).toContain('AI 判断知识点')
    expect(html).not.toContain('手动关联先修知识点')
    expect(html).not.toContain('AI 判断知识点与先修')
    expect(html).toContain('直接关联知识点（1）')
    expect(html).toContain('先修知识点（1）')
    expect(html).toContain('自定义知识点（0）')
    expect(html).not.toContain('没有自定义知识点，课标里查不到')
    expect(html).not.toContain('移除知识点')
    expect(html).not.toContain('移除先修知识点')
    expect(html).toContain('筛选标签')
    expect(html).not.toContain('还没有筛选标签')
    expect(html).toContain('方便在错题集中筛选本题。')
    expect(html).not.toContain('（# 话题）')
    expect(html).toContain('#一元一次方程')
    expect(html).toContain('raw_1')
    expect(html).toContain('仅供参考')
    expect(html).toContain('练习与变式历史（1）')
    expect(html).not.toContain('查看来源试卷')
    detailView.states[6] = true
    html = app.rerender()
    expect(html).toContain('查看来源试卷')
    detailView.states[6] = false
    detailView.states[9] = true
    detailView.states[13] = [
      { id: '@xiaoyang111222/cn-math-taxonomy:cnm_p038', name: '乘法的初步认识', subject: 'math', grade: '2', semester: '上', domain: '数与代数' },
      { id: '@xiaoyang111222/cn-math-taxonomy:cnm_p039', name: '乘法口诀', subject: 'math', grade: '2', semester: '上', domain: '数与代数' },
    ]
    detailView.states[14] = 83
    detailView.states[17] = ['@xiaoyang111222/cn-math-taxonomy:cnm_p038', '@xiaoyang111222/cn-math-taxonomy:cnm_p039']
    detailView.states[20] = ['自编口诀']
    detailView.states[22] = ['@author/project:raw_0']
    html = app.rerender()
    expect(html).toContain('设为先修')
    expect(html).toContain('勾选结果会实时显示在上面的三个分类里，点「保存知识点」后生效。')
    expect(html).toContain('直接关联知识点（2）')
    expect(html).toContain('先修知识点（1）')
    expect(html).toContain('自定义知识点（1）')
    expect(html).not.toContain('已选知识点')
    expect(html).not.toContain('已选先修知识点')
    expect(html).toContain('保存知识点（已选 4）')
    expect(html).not.toContain('取消不会保存这次的勾选')
    expect(html).not.toContain('还没有自定义知识点')
    expect(html).toContain('共 83 个匹配。')
    expect(html).not.toContain('显示前')
    expect(html).not.toContain('勾选或设为先修后会实时反映')
    expect(html).not.toContain('kp-dd-full')
    detailView.states[9] = false
    detailView.states[13] = []
    detailView.states[17] = []
    detailView.states[20] = []
    detailView.states[22] = []
    detailView.states[3] = true
    detailView.states[4] = {
      stem: detail.stem, wrongAnswer: detail.wrongAnswer, answer: detail.answer,
      mistakeTypes: ['calculation'], subject: '数学', difficulty: 3, gradeTerm: '七年级上', paperTier: '基础', topicTags: '#一元一次方程',
      originalImageRef: 'img_old.png',
    }
    html = app.rerender()
    expect(html).toContain('保存修改')
    expect(html).toContain('错因（可多选）')
    expect(html).toContain('筛选标签')
    expect(html).toContain('原题图')
    expect(html).toContain('更换原题图')
    expect(html).not.toContain('保存修改后更新原题图')
    expect(html).not.toContain('可选：上传题目原图')
    expect(app.hostElementsOf('button').filter((btn) => btn.children.includes('上传原题图') || btn.children.includes('更换原题图'))).toHaveLength(1)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-haspopup'] === 'listbox')).toBe(true)
    const gradeTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '年级/学期')
    expect(gradeTrigger).toBeTruthy()
    ;(gradeTrigger!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('高三下')
    expect(html).not.toContain('<select>')
    detailView.states[3] = false
    root.states[1] = 'student'

    app.store.navigate('review')
    app.rerender()
    const review = app.storeOf('ReviewView')
    const activePlan = {
      id: 'rp_1', title: '三年级数学 · 期中复习', kind: 'midterm', subject: '数学', gradeTerm: '三年级上',
      startDate: '2026-10-20', endDate: '2027-01-08', dailyTasks: 3, dailyMinutes: 10, skipWeekdays: [0],
      status: 'active', source: 'ai', replanRemaining: 3, canReplan: true, replanCount: 0,
      coverage: [{ topicId: 'topic_fraction', topicName: '分数的意义', state: 'learning', plannedCount: 1, doneCount: 0, covered: true, hasQuestions: true }],
      context: { topics: [{ id: 'topic_fraction', name: '分数的意义' }], materials: [] },
      sprints: [],
    }
    const activeProgress = {
      id: 'tp_1', subject: '数学', gradeTerm: '三年级上', status: 'active',
      dates: { start: '2026-10-20', midterm: '2026-11-04', end: '2027-01-08' },
      units: [{ chapterId: 'u1', title: '分数的意义', stage: 1, topics: [{ id: 'topic_fraction', name: '分数的意义' }] }],
      textbook: null, updatedAt: '2026-12-22T08:00:00.000Z',
    }
    review.states[0] = 'today'
    review.states[1] = {
      date: '2026-12-22', badgeCount: 1, totalMinutes: 4, truncatedCount: 0, autoReplanNotice: false,
      activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'student',
      plans: [{ planId: 'rp_1', title: '三年级数学 · 期中复习', kind: 'midterm', subject: '数学', endDate: '2027-01-08', daysLeft: 12, itemCount: 1, pendingRequiredCount: 1, totalMinutes: 4, truncated: 0 }],
      generatingPlans: [],
      items: [{
        id: 'pi_1', planId: 'rp_1', planTitle: '三年级数学 · 期中复习', planKind: 'midterm', subject: '数学', gradeTerm: '三年级上',
        topicId: 'topic_fraction', topicName: '分数的意义', taskKind: 'practice', tier: 'focus', mode: 'solo',
        reason: '错过一次，今天再稳一稳', reasonCodes: ['practice'], estMinutes: 4, state: 'pending', result: null,
        planEndDate: '2027-01-08', daysLeft: 12,
        questions: [{ refKind: 'bank', questionId: 'q1', stem: '把 1 个蛋糕平均分成 4 份，每份是它的几分之几？', choices: [{ key: 'A', text: '1/4' }], knowledgePointIds: ['topic_fraction'] }],
      }],
    }
    review.states[2] = false
    review.states[4] = [activePlan]
    review.states[7] = []
    review.states[10] = [activeProgress]
    review.states[11] = true
    review.states[12] = true
    html = app.rerender()
    expect(html).toContain('复习</div><h1>跟着每天的计划，把学过的再过一遍</h1>')
    expect(html).toContain('今天')
    expect(html).toContain('计划')
    expect(html).toContain('材料库')
    expect(html).toContain('今天 1 道题')
    expect(html).toContain('约 4 分钟')
    expect(html).toContain('开始今天的复习')
    expect(html).toContain('期中复习')
    expect(html).not.toContain('知识点：分数的意义')
    expect(html).not.toContain('错过一次，今天再稳一稳')
    expect(html).not.toContain('为什么这样排')
    expect(html).not.toContain('全部到期题')
    expect(html).not.toContain('趁记忆还在，轻轻复习一下')
    const shellInner = app.hostElementsOf('div').find((el) => String(el.props.className || '').includes('kp-shell-review'))
    expect(shellInner).toBeTruthy()
    const filterPanel = () => app.hostElementsOf('div').find((el) => el.props.id === 'today-filter-fields')!
    expect(String(filterPanel().props.className)).toContain('is-collapsed')
    const filterToggle = app.hostElementsOf('button').find((el) => el.props['aria-controls'] === 'today-filter-fields')!
    ;(filterToggle.props.onClick as () => void)()
    app.rerender()
    expect(String(filterPanel().props.className)).toContain('is-open')

    root.states[1] = 'parent'
    html = app.rerender()
    expect(html).toContain('复习设置')
    expect(html).toContain('错过一次，今天再稳一稳')
    expect(html).toContain('为什么这样排')
    expect(html).not.toContain('修改')
    expect(html).toContain('约 4 分钟')
    root.states[1] = 'student'

    review.states[0] = 'plans'
    html = app.rerender()
    expect(html).not.toContain('整个复习周期')
    expect(html).toContain('当前计划')
    expect(html).toContain('创建复习计划')
    expect(html).not.toContain('新增学科计划')
    expect(html).not.toContain('新建专项计划')
    expect(html).toContain('三年级数学 · 期中复习')
    expect(html).toContain('查看详情')

    review.states[0] = 'materials'
    html = app.rerender()
    expect(html).toContain('讲义试卷')
    expect(html).toContain('还没有材料')
    expect(html).toContain('上传教辅材料')

    review.states[0] = 'today'
    review.states[1] = { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'student', plans: [], generatingPlans: [], items: [] }
    review.states[4] = []
    review.states[10] = []
    html = app.rerender()
    expect(html).toContain('开始复习')
    expect(html).toContain('复习类型')
    expect(html).toContain('日常巩固')
    expect(html).toContain('自动选中上半部分单元')
    expect(html).toContain('自动选中全部单元')
    expect(html).toContain('AI生成复习计划')
    expect(html).not.toContain('更多选项')
    expect(html).toContain('日期范围')
    expect(html).not.toContain('时间范围')
    expect(html).toContain('每天节奏')
    expect(html).toContain('跳过周几')
    expect(html).not.toContain('排除周几')
    expect(html).not.toContain('计划名称')
    expect(html).toContain('复习单元')
    expect(html).not.toContain('教材和教辅')
    expect(html).not.toContain('上传教辅')
    expect(html).not.toContain('本地 PDF/OCR')
    expect(app.hostElementsOf('span').some((element) => element.props.role === 'img' && String(element.props['aria-label'] || '').includes('复习科目'))).toBe(true)
    expect(app.hostElementsOf('span').some((element) => element.props.role === 'tooltip' && JSON.stringify(element.children).includes('错题和题库'))).toBe(true)
    expect(html).not.toContain('选好复习类型和学科，直接排好今天。')
    expect(html).not.toContain('先花 1 分钟，排好这学期的复习')
    expect(html).not.toContain('改日期')
    expect(html).not.toContain('收起日期')
    const kindRadios = app.hostElementsOf('input').filter((element) => element.props.type === 'radio' && element.props.name === 'start-kind')
    expect(kindRadios.map((element) => element.props.value)).toEqual(['daily', 'midterm', 'final'])
    expect(kindRadios[0]!.props.checked).toBe(true)
    const startCard = app.storeOf('StartReviewCard')
    for (const kindValue of ['midterm', 'final', 'daily']) {
      const radio = app.hostElementsOf('input').find((element) => element.props.type === 'radio' && element.props.value === kindValue)!
      ;(radio.props.onChange as () => void)()
      app.rerender()
    }
    expect(startCard.states[1]).toEqual(['数学'])
    expect(app.hostElementsOf('input').filter((element) => String(element.props['aria-label'] || '').includes('计划名称'))).toHaveLength(1)
    const startGradeTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '年级学期')!
    expect(startGradeTrigger).toBeTruthy()
    expect(JSON.stringify(startGradeTrigger.children)).toContain('请选择年级学期')
    const weekdayTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '跳过周几')!
    expect(weekdayTrigger).toBeTruthy()
    expect(weekdayTrigger.children.some((child) => child && typeof child === 'object' && child.props && String(child.props.className || '').includes('kp-dd-caret'))).toBe(true)
    expect(startGradeTrigger.children.some((child) => child && typeof child === 'object' && child.props && String(child.props.className || '').includes('kp-dd-caret'))).toBe(true)
    expect(html).toContain('周日休息')
    expect(html).toContain('更多科目')
    expect(html).not.toContain('道德与法治')
    expect(html).toContain('先选择年级学期，再加载复习单元')
    const planNameInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '数学计划名称')!
    expect(planNameInput.props.value).toMatch(/^\d{8}复习计划 001$/)
    const startDateInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '开始日期')!
    const endDateInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '结束日期')!
    expect(startDateInput.props.type).toBe('date')
    expect(endDateInput.props.type).toBe('date')
    const today = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    const formatDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    const termEnd = today.getMonth() + 1 <= 6 ? `${today.getFullYear()}-06-30` : `${today.getFullYear() + 1}-01-31`
    const maxEnd = formatDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 59))
    const expectedDefaultEnd = termEnd > maxEnd ? maxEnd : termEnd
    expect(startCard.states[4]).toBe(expectedDefaultEnd)
    ;(startDateInput.props.onChange as (event: unknown) => void)({ target: { value: '2026-12-20' } })
    html = app.rerender()
    expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '开始日期')!.props.value).toBe('2026-12-20')

    app.store.navigate('tags')
    app.rerender()
    const tags = app.storeOf('TagsView')
    tags.states[1] = [item]
    tags.states[2] = false
    tags.states[5] = '一元一次方程'
    expect(app.rerender()).toContain('先修知识点 1')
    tags.states[0] = 'custom'
    expect(app.rerender()).toContain('自定义标签')
    tags.states[0] = 'usage'
    expect(app.rerender()).toContain('知识点使用统计')

    app.store.navigate('stats')
    app.rerender()
    const stats = app.storeOf('StatsView')
    stats.states[3] = errorStats
    stats.states[5] = false
    expect(app.rerender()).toContain('薄弱知识点 Top 10')
    stats.states[0] = 'practice'
    stats.states[4] = practiceStats
    stats.states[5] = false
    expect(app.rerender()).toContain('26 周学习日历')

    app.store.navigate('exams')
    app.rerender()
    const exams = app.storeOf('ExamsView')
    exams.states[0] = [exam]
    exams.states[1] = false
    expect(app.rerender()).toContain('周末练习')
    app.store.openExam('exam_1')
    app.rerender()
    exams.states[2] = exam
    exams.states[3] = false
    html = app.rerender()
    expect(html).toContain('纸笔结果回填')
    expect(html).toContain('来源 A7k2Pq')
    expect(html).not.toContain('A4 打印设置')
    expect(html).not.toContain('A4 预览')
    expect(html).not.toContain('包含答案页')
    expect(html).not.toContain('打印 / 保存 PDF')
    expect(html).not.toContain('下载离线 HTML')
    expect(html).not.toContain('留白模式')
    exams.states[5] = { mis_1: 'correct' }
    expect(app.rerender()).toContain('保存回填结果')

    app.store.navigate('notebook')
    const smokeTutorRun = {
      id: 'airun_tutor_smoke', feature: 'tutor', featureTitle: '启发辅导', mode: 'conversation',
      title: '启发辅导 · A7k2Pq', status: 'waiting_user', createdAt: now, updatedAt: now, sessionId: 'ds_tutor_smoke',
      input: { mistakeId: 'mis_1', shortId: 'A7k2Pq' }, yields: [], artifacts: [], result: { reply: '先想想移项' }, turnCount: 1,
      stages: [{ key: 'diagnose', label: '诊断卡点' }, { key: 'guide', label: '启发引导' }, { key: 'review', label: '反馈与巩固' }],
    }
    app.store.patch({
      aiTask: {
        runId: smokeTutorRun.id, initialRun: smokeTutorRun, collapsed: false,
        conversation: {
          shortId: 'A7k2Pq', stem: item.stem, wrongAnswer: 'x=2', phase: 'hint_2', attemptCount: 1, maxAttempts: 3,
          unlockedSolution: false, promptHints: [], prerequisiteIds: [], canonicalTopicIds: [], turns: [], lastTurnError: null, activeTurn: null,
        },
      },
    })
    html = app.rerender()
    expect(html).toContain('第 2 步线索')
    expect(html).toContain('答案与完整解析暂时收起')
    expect(html).not.toContain('hint_2')
    const smokeConvo = (app.store.getState().aiTask as { conversation: Record<string, unknown> }).conversation
    const unlockedConvo = {
      ...smokeConvo, phase: 'done', attemptCount: 2, unlockedSolution: true, standardAnswer: 'x=3', fullSolution: '2x=6',
    }
    app.store.updateAiTaskRun(smokeTutorRun, unlockedConvo)
    app.storeOf('AiRunDrawer').states[8] = unlockedConvo
    expect(app.rerender()).toContain('你独立答对了')
    app.store.dismissAiTask({ ...smokeTutorRun, status: 'succeeded' })
    app.rerender()

    root.states[7] = { type: 'variant', item }
    app.rerender()
    const variant = app.storeOf('VariantDrawer')
    variant.states[0] = detail
    variant.states[1] = false
    variant.states[3] = '变式题 $x+1=2$'
    variant.states[4] = 'x=1'
    variant.states[7] = 'correct'
    variant.states[8] = 'manual'
    variant.states[13] = 'practice'
    variant.states[15] = 'correct'
    html = app.rerender()
    expect(html).toContain('AI 判定')
    expect(html).toContain('家长判定：做对')
    expect(html).not.toContain('标准答案直比')

    root.states[7] = null
    app.store.navigate('intake')
    html = app.rerender()
    expect(html).toContain('录入错题')
    expect(html).toContain('选择图片（可多选）')
    expect(html).toContain('最多 200 张')
    expect(html).not.toContain('在对话中识别')
    const intakeDraft = { ...item, include: true, stem: item.stem, topicTags: '一元一次方程', canonicalTopicIds: '', prerequisiteIds: '', mistakeType: 'calculation', mistakeTypes: ['calculation'], subject: '数学', gradingSource: 'deterministic', ocrConfidence: 0.7, paperTier: '', gradeTerm: '七年级上', answer: 'x=3', solution: '', wrongAnswer: 'x=2', difficulty: 3, notebookId: '' }
    app.store.patch({ images: [{ localId: 'intake_1', file: null, previewUrl: '', name: '作业.png', size: 1024, status: 'done', ref: 'img_test.png', drafts: [intakeDraft], warnings: [], error: null }] })
    html = app.rerender()
    expect(html).toContain('核对并确认入库')
    const modalDraft = { ...intakeDraft, id: 'img_test.png:1:1', stem: '看图列式\n[图]' }
    app.store.openImport({ drafts: [modalDraft], images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }], image: null, autoConfirm: false })
    html = app.rerender()
    expect(html).toContain('确认录入错题')
    // Regression: clicking the dimmed backdrop must not dismiss the confirmation modal and lose intake progress.
    const modalBackdrop = app.hostElementsOf('div').find((element) => element.props.className === 'kp-modal-backdrop')
    expect(modalBackdrop).toBeTruthy()
    expect(modalBackdrop!.props.onMouseDown).toBeUndefined()
    expect(app.store.getState().importState).not.toBeNull()
    expect(html).toContain('编辑题干')
    expect(html).toContain('支持 Markdown / LaTeX')
    expect(html).not.toContain('题干预览')
    expect(html).not.toContain('仅本地预览')
    const stemTextarea = app.hostElementsOf('textarea').find((element) => element.props['aria-label'] === '编辑题干')
    expect(stemTextarea).toBeTruthy()
    expect(stemTextarea!.props.value).toBe('看图列式\n[图]')
    expect(html).not.toContain('<span>看图列式\n<span>图</span></span>')
    const stemPreviewButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '预览题干')
    expect(stemPreviewButton).toBeTruthy()
    expect(stemPreviewButton!.children).toContain('预览')
    ;(stemPreviewButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('<span>看图列式\n<span>图</span></span>')
    expect(app.hostElementsOf('textarea').some((element) => element.props['aria-label'] === '编辑题干')).toBe(false)
    const stemEditButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '返回编辑题干')
    expect(stemEditButton).toBeTruthy()
    expect(stemEditButton!.children).toContain('返回编辑')
    ;(stemEditButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('textarea').some((element) => element.props['aria-label'] === '编辑题干')).toBe(true)
    expect(html).toContain('仅修复公式排版')
    expect(html).toContain('重新生成解答（覆盖前确认）')
    expect(html).toContain('放入错题集（当前题）')
    expect(html).not.toContain('批量放入错题集')
    expect(html).not.toContain('批量修改全部题目')
    expect(html).not.toContain('全选')
    expect(html).not.toContain('已选')
    expect(html).toContain('确认入库（1 题）')
    expect(html).toContain('原题图片')
    expect(html).toContain('悬停局部放大')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-layout')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-viewer')).toBe(true)
    expect(app.hostElementsOf('img').some((element) => element.props.className === 'kp-import-viewer-img')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-tabs' && element.props.role === 'tablist')).toBe(true)
    expect(app.hostElementsOf('button').filter((element) => element.props.role === 'tab')).toHaveLength(1)
    expect(html).toContain('错误作答')
    expect(html).not.toContain('我的错误作答')
    expect(html).not.toContain('卷别')
    expect(html).not.toContain('查看溯源信息')
    expect(html).not.toContain('课标知识点 ID')
    expect(html).not.toContain('先修知识点 ID')
    expect(html).not.toContain('OCR 置信度')
    expect(html).not.toContain('判分来源')
    expect(html).toContain('筛选标签')
    expect(app.hostElementsOf('input').some((element) => String(element.props.placeholder || '').includes('如：#一元一次方程 #去分母'))).toBe(true)
    expect(html).toContain('识别手写作答')
    expect(html).not.toContain('识别所选区域')
    const handwriteToggle = app.hostElementsOf('button').find((element) => element.children.includes('识别手写作答'))
    expect(handwriteToggle).toBeTruthy()
    ;(handwriteToggle!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('关闭识别')
    expect(html).toContain('识别所选区域')
    const closeToggle = app.hostElementsOf('button').find((element) => element.children.includes('关闭识别'))
    expect(closeToggle).toBeTruthy()
    expect((closeToggle!.children as Array<Record<string, unknown>>).some((child) => child && child.props && child.props.name === 'close')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-handwrite-stage'
      && String(element.props.title || '').includes('按住鼠标拖动框选学生手写区域'))).toBe(true)
    expect(app.hostElementsOf('img').some((element) => element.props.className === 'kp-handwrite-img')).toBe(true)
    const recognizeRegionButton = app.hostElementsOf('button').find((element) => element.children.includes('识别所选区域'))
    expect(recognizeRegionButton!.props.disabled).toBe(true)
    expect(html).not.toContain('学生视角默认折叠')
    expect(html).not.toContain('解析（可选）')
    expect(html).toContain('错因（可多选）')
    expect(html).toContain('七年级上')
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '年级/学期' && element.props['aria-haspopup'] === 'listbox')).toBe(true)
    const importGradeTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '年级/学期')
    ;(importGradeTrigger!.props.onClick as (event: unknown) => void)({ preventDefault() {}, stopPropagation() {} })
    app.rerender()
    expect(app.hostElementsOf('div').some((element) => String(element.props.className || '').includes('kp-dd-menu-up')
      && element.props.role === 'listbox' && element.props['aria-label'] === '年级/学期')).toBe(true)
    const importGradeTriggerOpen = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '年级/学期')
    ;(importGradeTriggerOpen!.props.onClick as (event: unknown) => void)({ preventDefault() {}, stopPropagation() {} })
    app.rerender()
    expect(html).toContain('科目')
    const starButtons = app.hostElementsOf('button').filter((element) => String(element.props['aria-label'] || '').endsWith('星'))
    expect(starButtons).toHaveLength(5)
    const resizableAreas = app.hostElementsOf('textarea').filter((element) => String(element.props.className || '').includes('kp-textarea-resizable'))
    expect(resizableAreas.length).toBeGreaterThanOrEqual(2)
    expect(app.hostElementsOf('input').some((element) => element.props.type === 'checkbox')).toBe(false)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '删除这道题')).toBe(true)
    const typeChip = app.hostElementsOf('button').find((element) => element.children.includes('审题不清'))
    expect(typeChip).toBeTruthy()
    ;(typeChip!.props.onClick as () => void)()
    app.rerender()
    const importModal = app.storeOf('ImportModal')
    expect(app.store.getState().importState!.drafts[0]!.mistakeTypes).toEqual(['calculation', 'reading'])
    const customToggle = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '自定义错因')
    expect(customToggle).toBeTruthy()
    ;(customToggle!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).not.toContain('kp-type-custom-form')
    expect(app.hostElementsOf('div').some((element) => String(element.props.className || '').includes('kp-type-custom-form'))).toBe(false)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '自定义错因')).toBe(false)
    let customInput = app.hostElementsOf('input').find((element) => String(element.props['aria-label'] || '').includes('自定义错因（最多 10 个字）'))
    expect(customInput).toBeTruthy()
    expect(String(customInput!.props.className || '')).toContain('kp-type-custom-input')
    expect(customInput!.props.maxLength).toBe(10)
    ;(customInput!.props.onChange as (event: unknown) => void)({ target: { value: '  审题漏条件  ' } })
    app.rerender()
    customInput = app.hostElementsOf('input').find((element) => String(element.props['aria-label'] || '').includes('自定义错因（最多 10 个字）'))
    ;(customInput!.props.onKeyDown as (event: unknown) => void)({ key: 'Enter', preventDefault() {} })
    html = app.rerender()
    expect(app.store.getState().importState!.drafts[0]!.mistakeTypes).toEqual(['calculation', 'reading', '审题漏条件'])
    expect(html).toContain('审题漏条件')
    expect(app.hostElementsOf('input').some((element) => String(element.props['aria-label'] || '').includes('自定义错因（最多 10 个字）'))).toBe(false)
    const reopenCustom = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '自定义错因')
    expect(reopenCustom).toBeTruthy()
    ;(reopenCustom!.props.onClick as () => void)()
    app.rerender()
    const emptyInput = app.hostElementsOf('input').find((element) => String(element.props['aria-label'] || '').includes('自定义错因（最多 10 个字）'))
    ;(emptyInput!.props.onBlur as () => void)()
    html = app.rerender()
    expect(app.store.getState().importState!.drafts[0]!.mistakeTypes).toEqual(['calculation', 'reading', '审题漏条件'])
    expect(app.hostElementsOf('input').some((element) => String(element.props['aria-label'] || '').includes('自定义错因（最多 10 个字）'))).toBe(false)
    const tagInput = app.hostElementsOf('input').find((element) => String(element.props.placeholder || '').includes('如：#一元一次方程 #去分母'))
    ;(tagInput!.props.onChange as (event: unknown) => void)({ target: { value: '#一元一次方程 #去分母' } })
    html = app.rerender()
    const filterInput = app.hostElementsOf('input').find((element) => String(element.props.placeholder || '').includes('如：#一元一次方程 #去分母'))
    expect(filterInput!.props.value).toBe('#一元一次方程 #去分母')
    importModal.states[2] = true
    html = app.rerender()
    expect(html).toContain('缩小')
    expect(html).toContain('100%')
    expect(html).toContain('还原')
    expect(html).toContain('滚轮缩放 · 拖拽平移 · 双击切换 · R 右旋 / Shift+R 左旋 · Esc 关闭')
    expect(html).not.toContain('可拖动')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-toolbar'
      && element.props['data-lightbox-ui'] === 'true')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox'
      && element.props.role === 'dialog' && element.props['aria-modal'] === 'true')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-backdrop')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => String(element.props.className || '').includes('kp-lightbox-floating'))).toBe(false)
    expect(app.hostElementsOf('div').some((element) => String(element.props.className || '').includes('kp-modal-zoom-open'))).toBe(false)
    const closePreviewButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '关闭预览')
    expect(closePreviewButton).toBeTruthy()
    ;(closePreviewButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('确认录入错题')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-backdrop')).toBe(false)
    importModal.states[2] = false
    const deleteButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '删除这道题')
    ;(deleteButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('确认移除')
    expect(html).not.toContain('已移除全部题目')
    const confirmRemoveButton = app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))
    expect(confirmRemoveButton).toBeTruthy()
    ;(confirmRemoveButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('已移除全部题目')
    expect(html).toContain('确认入库（0 题）')
    app.store.closeImport()
    app.store.navigate('notebook')
    app.rerender()
    expect(app.store.getState().images).toHaveLength(1)
    app.store.navigate('intake')
    html = app.rerender()
    expect(html).toContain('已识别 1 道题，下一步：核对并确认入库')
    root.states[8] = true
    html = app.rerender()
    expect(html).toContain('错题集管理')
    expect(html).toContain('导出完整 JSON 备份')
  })

  it('renders the detail original image with the intake viewer, loupe, zoom and controlled-directory path', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[1] = 'parent'
    app.store.openDetail('mis_1', 'notebook')
    app.rerender()
    const detailView = app.storeOf('DetailView')
    const imagePath = 'C:\\Users\\kid\\.dsh\\kidpilot\\uploads\\img_abc.png'
    detailView.states[0] = {
      ...detail,
      originalImageRef: 'img_abc.png',
      originalImagePath: imagePath,
    }
    detailView.states[1] = false
    let html = app.rerender()
    expect(html).toContain('原题图片')
    expect(html).toContain('悬停局部放大')
    expect(html).toContain(imagePath)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-detail-viewer')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-viewer')).toBe(true)
    expect(app.hostElementsOf('img').some((element) => element.props.className === 'kp-import-viewer-img'
      && String(element.props.src).includes('img_abc.png'))).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '缩小原图')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '放大原图')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '还原原图')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '逆时针旋转原图90度')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '顺时针旋转原图90度')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '全屏查看原图')).toBe(true)

    const stage = app.hostElementsOf('div').find((element) => String(element.props.className || '').startsWith('kp-import-viewer-stage'))
    expect(stage).toBeTruthy()
    const stageRect = { left: 0, top: 0, width: 520, height: 640 }
    ;(stage!.props.onMouseMove as (event: unknown) => void)({
      clientX: 180, clientY: 240,
      currentTarget: { getBoundingClientRect: () => stageRect },
    })
    html = app.rerender()
    const loupe = app.hostElementsOf('div').find((element) => element.props.className === 'kp-import-loupe')
    expect(loupe).toBeTruthy()
    expect(String((loupe!.props.style as Record<string, string>).backgroundImage)).toContain('img_abc.png')
    const stageAfterHover = app.hostElementsOf('div').find((element) => String(element.props.className || '').startsWith('kp-import-viewer-stage'))
    ;(stageAfterHover!.props.onMouseLeave as () => void)()
    app.rerender()

    const zoomIn = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '放大原图')
    ;(zoomIn!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('125%')
    const viewerImgStyle = () => app.hostElementsOf('img').find((element) => element.props.className === 'kp-import-viewer-img')!.props.style as Record<string, string>
    const rotateRight = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === '顺时针旋转原图90度')!
    const rotateLeft = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === '逆时针旋转原图90度')!
    ;(rotateRight().props.onClick as () => void)()
    app.rerender()
    expect(viewerImgStyle().transform).toContain('rotate(90deg)')
    expect(viewerImgStyle().maxWidth).toBe('100cqh')
    expect(viewerImgStyle().maxHeight).toBe('100cqw')
    const viewerReset = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '还原原图')!
    ;(viewerReset.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('100%')
    expect(viewerImgStyle().transform).toContain('rotate(90deg)')
    ;(rotateLeft().props.onClick as () => void)()
    app.rerender()
    expect(viewerImgStyle().transform).toContain('rotate(0deg)')
    expect(viewerImgStyle().maxWidth).toBeUndefined()
    ;(rotateLeft().props.onClick as () => void)()
    app.rerender()
    expect(viewerImgStyle().transform).toContain('rotate(270deg)')
    expect(viewerImgStyle().maxWidth).toBe('100cqh')
    ;(rotateRight().props.onClick as () => void)()
    app.rerender()
    expect(viewerImgStyle().transform).toContain('rotate(0deg)')
    const fullscreen = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '全屏查看原图')
    ;(fullscreen!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-backdrop')).toBe(true)
    const closePreview = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '关闭预览')
    ;(closePreview!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-backdrop')).toBe(false)
  })

  it('renders markdown figure images in the stem preview and lets the lightbox zoom below 100%', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    app.store.openImport({
      drafts: [{
        id: 'd1', include: true, stem: '看图列式\n![图](/kidpilot/api/uploads/img_fig-abc.png)', wrongAnswer: '', answer: '',
        mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
        gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
      }],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    let html = app.rerender()
    expect(html).toContain('确认录入错题')
    const stemPreviewButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '预览题干')
    expect(stemPreviewButton).toBeTruthy()
    ;(stemPreviewButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('<img></img>')
    expect(html).not.toContain('<span>图</span>')

    const importModal = app.storeOf('ImportModal')
    importModal.states[2] = true
    html = app.rerender()
    expect(html).toContain('100%')
    const clickButton = (label: string) => {
      const button = app.hostElementsOf('button').find((element) => element.props['aria-label'] === label)
      expect(button, `button ${label} should exist`).toBeTruthy()
      ;(button!.props.onClick as () => void)()
      return app.rerender()
    }
    expect(clickButton('缩小')).toContain('75%')
    expect(clickButton('缩小')).toContain('50%')
    expect(clickButton('放大')).toContain('75%')
    expect(clickButton('放大')).toContain('100%')
    expect(clickButton('放大')).toContain('125%')
    expect(clickButton('还原')).toContain('100%')

    // Regression: pan offsets reset at <=100% and clear on lost pointer capture.
    clickButton('放大') // 125%
    const stageProps = () => {
      const stage = app.hostElementsOf('div').find((element) => String(element.props.className || '').startsWith('kp-lightbox-stage'))
      expect(stage).toBeTruthy()
      return stage!.props
    }
    const imgTransform = () => {
      const img = app.hostElementsOf('img').find((element) => element.props.className === 'kp-lightbox-img')
      return (img!.props.style as { transform: string }).transform
    }
    const pointerEvent = (extra: Record<string, unknown>) => ({
      button: 0, pointerId: 7, pointerType: 'mouse', buttons: 1, clientX: 100, clientY: 100,
      target: { closest: () => null }, currentTarget: {}, preventDefault() {}, ...extra,
    })
    ;(stageProps().onPointerDown as (event: unknown) => void)(pointerEvent({}))
    ;(stageProps().onPointerMove as (event: unknown) => void)(pointerEvent({ clientX: 140, clientY: 130 }))
    app.rerender()
    expect(imgTransform()).toContain('translate3d(40px, 30px, 0)')
    clickButton('缩小') // back to 100% -> pan resets to origin
    expect(imgTransform()).toBe('translate3d(0px, 0px, 0) rotate(0deg) scale(1)')
    clickButton('放大') // 125% again
    ;(stageProps().onPointerDown as (event: unknown) => void)(pointerEvent({ pointerId: 8 }))
    app.rerender()
    expect(String(stageProps().className)).toContain('is-panning')
    ;(stageProps().onLostPointerCapture as (event: unknown) => void)(pointerEvent({ pointerId: 8 }))
    app.rerender()
    expect(String(stageProps().className)).not.toContain('is-panning')

    // Rotate right/left by 90°, keep the rotation on zoom reset, and cycle back to upright.
    const lightboxImgStyle = () => app.hostElementsOf('img').find((element) => element.props.className === 'kp-lightbox-img')!.props.style as Record<string, string>
    expect(clickButton('顺时针旋转90度')).toContain('100%')
    expect(imgTransform()).toContain('rotate(90deg)')
    expect(lightboxImgStyle().maxWidth).toBe('100cqh')
    expect(lightboxImgStyle().maxHeight).toBe('100cqw')
    clickButton('顺时针旋转90度')
    expect(imgTransform()).toContain('rotate(180deg)')
    expect(lightboxImgStyle().maxWidth).toBeUndefined()
    clickButton('逆时针旋转90度')
    expect(imgTransform()).toContain('rotate(90deg)')
    expect(lightboxImgStyle().maxWidth).toBe('100cqh')
    clickButton('逆时针旋转90度')
    expect(imgTransform()).toContain('rotate(0deg)')
    expect(lightboxImgStyle().maxWidth).toBeUndefined()
    clickButton('逆时针旋转90度')
    expect(imgTransform()).toContain('rotate(270deg)')
    expect(lightboxImgStyle().maxWidth).toBe('100cqh')
    clickButton('顺时针旋转90度')
    expect(imgTransform()).toContain('rotate(0deg)')
    expect(lightboxImgStyle().maxWidth).toBeUndefined()
  })

  it('remembers per-image rotation across the inline viewer, lightbox and next launch', () => {
    const memory = new Map<string, string>()
    const storage = {
      getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
      setItem: (key: string, value: string) => { memory.set(key, String(value)) },
      removeItem: (key: string) => { memory.delete(key) },
      clear: () => { memory.clear() },
    }
    vi.stubGlobal('localStorage', storage)
    try {
      const bootIntakeImport = () => {
        const app = loadClient()
        const root = app.rootStore()
        root.states[3] = {
          notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
          notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
        }
        root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
        app.store.navigate('intake')
        app.rerender()
        app.store.openImport({
          drafts: [{
            id: 'd1', include: true, stem: '看图作答', wrongAnswer: '', answer: '',
            mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
            gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_rot.png', sourceName: '作业.png', sourcePage: 1,
          }],
          images: [{ ref: 'img_rot.png', previewUrl: 'blob:preview', name: '作业.png' }],
          image: null, autoConfirm: false,
        })
        app.rerender()
        return app
      }
      const imgStyle = (app: ReturnType<typeof loadClient>, className: string) =>
        app.hostElementsOf('img').find((element) => element.props.className === className)!.props.style as Record<string, string>
      const button = (app: ReturnType<typeof loadClient>, label: string) =>
        app.hostElementsOf('button').find((element) => element.props['aria-label'] === label)!

      const first = bootIntakeImport()
      ;(button(first, '顺时针旋转原图90度').props.onClick as () => void)()
      first.rerender()
      expect(imgStyle(first, 'kp-import-viewer-img').transform).toContain('rotate(90deg)')
      expect(memory.get('kidpilot.imageRotation.ref:img_rot.png')).toBe('90')

      // Fullscreen lightbox shares the same saved angle for that image.
      ;(button(first, '全屏查看原图').props.onClick as () => void)()
      first.rerender()
      expect(imgStyle(first, 'kp-lightbox-img').transform).toContain('rotate(90deg)')
      ;(button(first, '逆时针旋转90度').props.onClick as () => void)()
      first.rerender()
      expect(imgStyle(first, 'kp-lightbox-img').transform).toContain('rotate(0deg)')
      expect(memory.has('kidpilot.imageRotation.ref:img_rot.png')).toBe(false)
      ;(button(first, '逆时针旋转90度').props.onClick as () => void)()
      first.rerender()
      expect(imgStyle(first, 'kp-lightbox-img').transform).toContain('rotate(270deg)')
      expect(memory.get('kidpilot.imageRotation.ref:img_rot.png')).toBe('270')

      // Next launch restores the saved angle for the same image.
      const second = bootIntakeImport()
      expect(imgStyle(second, 'kp-import-viewer-img').transform).toContain('rotate(270deg)')
      expect(imgStyle(second, 'kp-import-viewer-img').maxWidth).toBe('100cqh')

      // Detail view uses the same per-image key and restores it as well.
      const detailApp = loadClient()
      const root = detailApp.rootStore()
      root.states[3] = {
        notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 1,
        notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
      }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      root.states[1] = 'parent'
      detailApp.store.openDetail('mis_1', 'notebook')
      detailApp.rerender()
      const detailView = detailApp.storeOf('DetailView')
      detailView.states[0] = { ...detail, originalImageRef: 'img_rot.png', originalImagePath: 'C:\\tmp\\img_rot.png' }
      detailView.states[1] = false
      detailApp.rerender()
      expect(imgStyle(detailApp, 'kp-import-viewer-img').transform).toContain('rotate(270deg)')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders markdown and LaTeX through marked + KaTeX when preview libraries are bundled', () => {
    const app = loadClient({ withPreviewLibs: true })
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    app.store.openImport({
      drafts: [{
        id: 'd1', include: true,
        stem: '(1) $84 \\rightarrow{-25} \\boxed{59} \\xrightarrow{-18} \\boxed{41}$\n\n**粗体** 和 `code` 以及 [图]\n\n- 第一项\n- 第二项\n\n<script>alert(1)</script>',
        wrongAnswer: '', answer: '',
        mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
        gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
      }],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    app.rerender()
    const previewButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '预览题干')
    ;(previewButton!.props.onClick as () => void)()
    app.rerender()
    const rich = app.hostElementsOf('span').find((element) => String(element.props.className || '').includes('kp-rich-md'))
    expect(rich).toBeTruthy()
    const html = (rich!.props.dangerouslySetInnerHTML as { __html: string }).__html
    expect(html).toContain('class="katex"')
    expect(html).toContain('→')
    expect(html).not.toContain('\\xrightarrow')
    expect(html).toContain('<strong>粗体</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('kp-figure-chip')
    expect(html).toContain('<ul>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('renders bare LaTeX arrays without delimiters and fenced ketex blocks', () => {
    const app = loadClient({ withPreviewLibs: true })
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    const bareArray = '\\begin{array}{ccc}\n & \\boxed{\\phantom{0}} & 2\\\\\n- & 2 & 6\\\\ \\hline\n & 3 & \\boxed{\\phantom{0}}\n\\end{array}\n\\qquad\n\\begin{array}{ccc}\n & 5 & \\boxed{\\phantom{0}}\\\\\n- & \\boxed{\\phantom{0}} & 7\\\\ \\hline\n & & 6\n\\end{array}'
    app.store.openImport({
      drafts: [{
        id: 'd1', include: true, stem: bareArray, wrongAnswer: '', answer: '',
        mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
        gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
      }],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    app.rerender()
    const previewButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '预览题干')
    ;(previewButton!.props.onClick as () => void)()
    app.rerender()
    const rich = app.hostElementsOf('span').find((element) => String(element.props.className || '').includes('kp-rich-md'))
    const html = (rich!.props.dangerouslySetInnerHTML as { __html: string }).__html
    expect(html).toContain('class="katex-display"')
    expect(html).toContain('mtable')
    expect(html).not.toContain('\\begin{array}')
    expect(html).not.toContain('\\boxed')

    app.storeOf('ImportModal').states[16] = false
    app.store.openImport({
      drafts: [{
        id: 'd2', include: true, stem: '```ketex\n\\frac{1}{2}+\\sqrt{3}\n```', wrongAnswer: '', answer: '',
        mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
        gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
      }],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    app.rerender()
    const previewButton2 = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '预览题干')
    ;(previewButton2!.props.onClick as () => void)()
    app.rerender()
    const rich2 = app.hostElementsOf('span').find((element) => String(element.props.className || '').includes('kp-rich-md'))
    const html2 = (rich2!.props.dangerouslySetInnerHTML as { __html: string }).__html
    expect(html2).toContain('class="katex"')
    expect(html2).not.toContain('ketex')
    expect(html2).not.toContain('<pre>')
  })

  it('removes X-deleted drafts from the pending intake list so they do not reappear', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    const baseDraft = {
      include: true, wrongAnswer: '', answer: '', mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3,
      paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
      gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
    }
    const draftOne = { ...baseDraft, id: 'img_test.png:1:1', stem: '第一题' }
    const draftTwo = { ...baseDraft, id: 'img_test.png:1:2', stem: '第二题' }
    const intakeItem = { localId: 'intake_1', file: null, previewUrl: '', name: '作业.png', size: 1024, status: 'done', ref: 'img_test.png', drafts: [draftOne, draftTwo], warnings: [], error: null }
    app.store.patch({ images: [intakeItem] })
    app.store.openImport({
      drafts: [draftOne, draftTwo],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    app.rerender()
    const deleteButtons = app.hostElementsOf('button').filter((element) => element.props['aria-label'] === '删除这道题')
    expect(deleteButtons).toHaveLength(2)
    expect(String(deleteButtons[0]!.props.title || '')).toContain('点 X 后还需确认移除')
    ;(deleteButtons[0]!.props.onClick as () => void)()
    app.rerender()
    expect(app.rerender()).toContain('确定不录入第 1 题吗')
    // 取消不会删除
    const cancelDelete = app.hostElementsOf('button').find((element) => element.children.includes('取消')
      && String(element.props.className || '').includes('kp-btn-sm'))
    expect(cancelDelete).toBeTruthy()
    ;(cancelDelete!.props.onClick as () => void)()
    app.rerender()
    expect(app.store.getState().images[0]!.drafts).toHaveLength(2)
    // 再点 X 并确认移除
    const firstDeleteAgain = app.hostElementsOf('button').filter((element) => element.props['aria-label'] === '删除这道题')[0]!
    ;(firstDeleteAgain.props.onClick as () => void)()
    app.rerender()
    const confirmRemove = app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))
    expect(confirmRemove).toBeTruthy()
    ;(confirmRemove!.props.onClick as () => void)()
    app.rerender()
    const remainingDrafts = app.store.getState().images[0]!.drafts
    expect(remainingDrafts!.map((draft) => draft.id)).toEqual(['img_test.png:1:2'])
    // Stable numbering: removing 第 1 题 must not renumber the remaining question.
    const remainingTabs = app.hostElementsOf('button').filter((element) => element.props.role === 'tab')
    expect(remainingTabs).toHaveLength(1)
    expect(remainingTabs[0]!.children).toContain('第 2 题')
    const lastDelete = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '删除这道题')
    ;(lastDelete!.props.onClick as () => void)()
    app.rerender()
    expect(app.rerender()).toContain('确定不录入第 2 题吗')
    const lastConfirm = app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))
    ;(lastConfirm!.props.onClick as () => void)()
    app.rerender()
    expect(app.store.getState().images).toEqual([])
    expect(app.rerender()).toContain('已移除全部题目')
  })

  it('batch-selects drafts and removes them after confirmation without disturbing remaining tabs', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    const baseDraft = {
      include: true, wrongAnswer: '', answer: '', mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3,
      paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
      gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
    }
    const drafts = [
      { ...baseDraft, id: 'img_test.png:1:1', stem: '第一题' },
      { ...baseDraft, id: 'img_test.png:1:2', stem: '第二题' },
      { ...baseDraft, id: 'img_test.png:1:3', stem: '第三题' },
    ]
    const intakeItem = { localId: 'intake_1', file: null, previewUrl: '', name: '作业.png', size: 1024, status: 'done', ref: 'img_test.png', drafts, warnings: [], error: null }
    app.store.patch({ images: [intakeItem] })
    app.store.openImport({
      drafts,
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    let html = app.rerender()
    // Normal mode has no selection UI.
    expect(app.hostElementsOf('input').filter((element) => element.props.type === 'checkbox')).toHaveLength(0)
    expect(html).not.toContain('已选')
    const selectModeButton = app.hostElementsOf('button').find((element) => element.children.includes('多选'))
    expect(selectModeButton).toBeTruthy()
    ;(selectModeButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('已选 0 / 3 题')
    const checkboxes = () => app.hostElementsOf('input').filter((element) => element.props.type === 'checkbox')
    expect(checkboxes()).toHaveLength(3)
    const removeSelectedButton = () => app.hostElementsOf('button').find((element) => String(element.children || '').includes('移除所选'))
    expect(removeSelectedButton()!.props.disabled).toBe(true)

    // Clicking a tab in selection mode toggles its checkbox instead of switching the current question.
    const tabs = app.hostElementsOf('button').filter((element) => element.props.role === 'tab')
    ;(tabs[0]!.props.onClick as () => void)()
    app.rerender()
    ;(checkboxes()[2]!.props.onChange as () => void)()
    html = app.rerender()
    expect(html).toContain('已选 2 / 3 题')
    expect(app.store.getState().importState!.index).toBe(0)
    ;(removeSelectedButton()!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('确定不录入已选的 2 道题吗')
    // Cancelling the confirmation keeps everything selected.
    const cancelButtons = app.hostElementsOf('button').filter((element) => element.children.includes('取消')
      && String(element.props.className || '').includes('kp-btn-sm'))
    ;(cancelButtons[cancelButtons.length - 1]!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).not.toContain('确定不录入已选的 2 道题吗')
    expect(html).toContain('已选 2 / 3 题')
    expect(app.store.getState().importState!.drafts).toHaveLength(3)

    // Select all and remove in one go.
    const selectAll = app.hostElementsOf('button').find((element) => element.children.includes('全选'))
    expect(selectAll).toBeTruthy()
    ;(selectAll!.props.onClick as () => void)()
    app.rerender()
    expect(app.rerender()).toContain('已选 3 / 3 题')
    ;(app.hostElementsOf('button').find((element) => element.children.includes('取消全选'))!.props.onClick as () => void)()
    app.rerender()
    expect(app.rerender()).toContain('已选 0 / 3 题')
    ;(tabs[0]!.props.onClick as () => void)()
    app.rerender()
    ;(checkboxes()[1]!.props.onChange as () => void)()
    app.rerender()
    ;(removeSelectedButton()!.props.onClick as () => void)()
    app.rerender()
    const confirmRemove = app.hostElementsOf('button').filter((element) => element.children.includes('确认移除'))
    ;(confirmRemove[0]!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.store.getState().images[0]!.drafts!.map((draft) => draft.id)).toEqual(['img_test.png:1:3'])
    expect(app.store.getState().importState!.drafts.map((draft) => draft.id)).toEqual(['img_test.png:1:3'])
    expect(app.store.getState().importState!.index).toBe(0)
    expect(app.hostElementsOf('button').filter((element) => element.props.role === 'tab')[0]!.children).toContain('第 3 题')
    // Selection mode ends after deletion and per-question delete buttons return.
    expect(html).not.toContain('移除所选')
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '删除这道题')).toBe(true)

    // Removing every selected draft exits selection mode and shows the empty state.
    ;(app.hostElementsOf('button').find((element) => element.children.includes('多选'))!.props.onClick as () => void)()
    app.rerender()
    ;(checkboxes()[0]!.props.onChange as () => void)()
    app.rerender()
    ;(removeSelectedButton()!.props.onClick as () => void)()
    app.rerender()
    ;(app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.store.getState().images).toEqual([])
    expect(html).toContain('已移除全部题目')
    expect(html).not.toContain('移除所选')
  })

  it('splits intake confirmation into a large image viewer and numbered question tabs with inline zoom and hover loupe', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    app.store.navigate('intake')
    app.rerender()
    const baseDraft = {
      include: true, wrongAnswer: '', answer: '', mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3,
      paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
      gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_a.png', sourceName: '作业.png', sourcePage: 1,
    }
    app.store.openImport({
      drafts: [
        { ...baseDraft, id: 'img_a.png:1:1', stem: '第一题' },
        { ...baseDraft, id: 'img_a.png:1:2', stem: '第二题' },
      ],
      images: [{ ref: 'img_a.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    })
    let html = app.rerender()
    expect(html).toContain('确认录入错题')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-layout')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-viewer')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-pane')).toBe(true)
    expect(app.hostElementsOf('img').some((element) => element.props.className === 'kp-import-viewer-img')).toBe(true)
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-tabs' && element.props.role === 'tablist')).toBe(true)
    const tabs = app.hostElementsOf('button').filter((element) => element.props.role === 'tab')
    expect(tabs).toHaveLength(2)
    expect(tabs[0]!.children).toContain('第 1 题')
    expect(tabs[1]!.children).toContain('第 2 题')
    expect(tabs[0]!.props['aria-selected']).toBe(true)
    ;(tabs[1]!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.store.getState().importState!.index).toBe(1)
    expect(app.hostElementsOf('button').filter((element) => element.props.role === 'tab')[1]!.props['aria-selected']).toBe(true)

    // Inline zoom stays inside the left viewer and never opens a blocking lightbox.
    const zoomIn = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '放大原图')
    expect(zoomIn).toBeTruthy()
    ;(zoomIn!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('125%')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-backdrop')).toBe(false)
    const zoomReset = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '还原原图')
    expect(zoomReset).toBeTruthy()
    ;(zoomReset!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('100%')

    // Inline viewer rotates right/left by 90° and keeps fitting the stage while sideways.
    expect(html).toContain('左右旋转 90°')
    const rotateInlineRight = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === '顺时针旋转原图90度')!
    const rotateInlineLeft = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === '逆时针旋转原图90度')!
    const inlineImgStyle = () => app.hostElementsOf('img').find((element) => element.props.className === 'kp-import-viewer-img')!.props.style as Record<string, string>
    ;(rotateInlineRight().props.onClick as () => void)()
    app.rerender()
    expect(inlineImgStyle().transform).toContain('rotate(90deg)')
    expect(inlineImgStyle().maxWidth).toBe('100cqh')
    expect(inlineImgStyle().maxHeight).toBe('100cqw')
    ;(rotateInlineLeft().props.onClick as () => void)()
    app.rerender()
    expect(inlineImgStyle().transform).toContain('rotate(0deg)')
    expect(inlineImgStyle().maxWidth).toBeUndefined()
    ;(rotateInlineLeft().props.onClick as () => void)()
    app.rerender()
    expect(inlineImgStyle().transform).toContain('rotate(270deg)')
    expect(inlineImgStyle().maxWidth).toBe('100cqh')
    ;(rotateInlineRight().props.onClick as () => void)()
    app.rerender()
    expect(inlineImgStyle().transform).toContain('rotate(0deg)')

    // Stem region OCR uses the same drag-to-select flow as handwriting recognition.
    const stemRegionButton = app.hostElementsOf('button').find((element) => element.children.includes('区域识别'))
    expect(stemRegionButton).toBeTruthy()
    ;(stemRegionButton!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-handwrite-stage'
      && String(element.props.title || '').includes('按住鼠标拖动框选题目区域'))).toBe(true)
    expect(html).toContain('识别所选区域')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-handwrite-panel')).toBe(true)
    const closeStemRegion = app.hostElementsOf('button').find((element) => element.children.includes('关闭识别'))
    expect(closeStemRegion).toBeTruthy()
    ;(closeStemRegion!.props.onClick as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-handwrite-panel')).toBe(false)

    // Hovering the left image shows a Taobao-style loupe that follows the cursor and hides on leave.
    const stage = app.hostElementsOf('div').find((element) => String(element.props.className || '').startsWith('kp-import-viewer-stage'))
    expect(stage).toBeTruthy()
    expect(typeof stage!.props.onMouseMove).toBe('function')
    const stageRect = { left: 0, top: 0, width: 520, height: 640 }
    ;(stage!.props.onMouseMove as (event: unknown) => void)({
      clientX: 180, clientY: 240,
      currentTarget: { getBoundingClientRect: () => stageRect },
    })
    html = app.rerender()
    const loupe = app.hostElementsOf('div').find((element) => element.props.className === 'kp-import-loupe')
    expect(loupe).toBeTruthy()
    const loupeStyle = loupe!.props.style as Record<string, string>
    expect(loupeStyle.backgroundImage).toContain('blob:preview')
    expect(String(loupeStyle.width || '')).toMatch(/px$/)
    expect(String(loupeStyle.backgroundSize || '')).toContain('px')
    const stageAfterHover = app.hostElementsOf('div').find((element) => String(element.props.className || '').startsWith('kp-import-viewer-stage'))
    ;(stageAfterHover!.props.onMouseLeave as () => void)()
    html = app.rerender()
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-import-loupe')).toBe(false)
  })

  it('opens settings as a right-side drawer with presets, tag editing, section nav and unsaved-change protection', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[3] = {
      notebookCount: 2, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [
        { id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' },
        { id: 'nb_en', name: '英语', subject: 'english', stage: '上海五四制' },
      ],
    }
    app.rerender()
    const settingsButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '打开设置')
    expect(settingsButton!.props['aria-expanded']).toBe('false')
    ;(settingsButton!.props.onClick as () => void)()
    let html = app.rerender()

    expect(app.hostElementsOf('button').find((element) => element.props['aria-label'] === '打开设置')!.props['aria-expanded']).toBe('true')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-modal-backdrop')).toBe(false)
    const backdrop = app.hostElementsOf('div').find((element) => element.props.className === 'kp-settings-backdrop')
    expect(backdrop).toBeTruthy()
    expect(backdrop!.props.onMouseDown).toBeUndefined()
    expect(backdrop!.props.onClick).toBeUndefined()
    const drawer = app.hostElementsOf('div').find((element) => element.props.id === 'kp-settings-drawer')
    expect(drawer!.props.role).toBe('dialog')
    expect(drawer!.props['aria-modal']).toBe('true')
    expect(drawer!.props['aria-label']).toBe('设置')
    expect(app.hostElementsOf('section').filter((element) => String(element.props.className || '').split(' ')[0] === 'kp-settings-card')).toHaveLength(5)
    expect(html).toContain('判重与掌握')
    expect(html).toContain('AI 模型与运行')
    expect(html).toContain('AI 单次运行上限')
    expect(html).toContain('默认 60 分钟')
    expect(html).toContain('本地优先')
    expect(html).not.toContain('今日复习计划')
    expect(html).not.toContain('每天做几道')
    expect(html).not.toContain('仅对 KidPilot 生效')
    root.states[1] = 'parent'
    html = app.rerender()
    expect(html).toContain('去复习设置')
    root.states[1] = 'student'
    app.rerender()
    const modelSelect = app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'KidPilot AI 模型')
    expect(modelSelect).toBeTruthy()
    expect(String(modelSelect!.props.className)).toContain('kp-dd-trigger')
    const timeoutInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === 'AI 单次运行上限（分钟）')
    expect(timeoutInput).toBeTruthy()
    expect(timeoutInput!.props.type).toBe('number')
    expect(timeoutInput!.props.value).toBe('60')
    expect(timeoutInput!.props.min).toBe(0)
    expect(timeoutInput!.props.max).toBe(1440)
    const decisionModelInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '错题知识点关联决策模型')
    expect(decisionModelInput).toBeTruthy()
    expect(decisionModelInput!.props.type).toBe('text')
    expect(decisionModelInput!.props.value).toBe('gemini-decision-2')
    ;(decisionModelInput!.props.onChange as (event: unknown) => void)({ target: { value: 'gemini-decision-1' } })
    app.rerender()
    expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '错题知识点关联决策模型')!.props.value).toBe('gemini-decision-1')
    ;(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '错题知识点关联决策模型')!.props.onChange as (event: unknown) => void)({ target: { value: 'gemini-decision-2' } })
    app.rerender()
    const decisionRange = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '知识点自动关联置信度')
    expect(decisionRange).toBeTruthy()
    expect(decisionRange!.props.type).toBe('range')
    expect(decisionRange!.props.value).toBe('50')
    const decisionPreset = app.hostElementsOf('button').find((element) => element.children.includes('标准 60%'))
    expect(decisionPreset).toBeTruthy()
    ;(decisionPreset!.props.onClick as () => void)()
    app.rerender()
    expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '知识点自动关联置信度')!.props.value).toBe('60')
    const decisionResetPreset = app.hostElementsOf('button').find((element) => element.children.includes('宽松 50%'))
    expect(decisionResetPreset).toBeTruthy()
    ;(decisionResetPreset!.props.onClick as () => void)()
    app.rerender()
    expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '知识点自动关联置信度')!.props.value).toBe('50')
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    expect(source).toMatch(/\.kp-settings-drawer \{[^}]*transform: translate3d\(104%, 0, 0\) !important;[^}]*transition: transform \.42s/)
    expect(source).toContain('.kp-settings-drawer-open { transform: translate3d(0, 0, 0) !important; }')
    expect(source).toContain('focusTarget.focus({ preventScroll: true })')

    // Section quick navigation updates the active pill.
    const navButton = app.hostElementsOf('button').find((element) => element.props.className === 'kp-settings-nav-btn' && element.children.includes('判重规则'))
    ;(navButton!.props.onClick as () => void)()
    app.rerender()
    expect(app.hostElementsOf('button').find((element) => element.children.includes('判重规则'))!.props['aria-current']).toBe('true')

    // Toggle switch flips state and marks the footer dirty.
    const toggle = app.hostElementsOf('button').find((element) => element.props.role === 'switch' && element.props['aria-label'] === '导入前人工确认')
    expect(toggle!.props['aria-checked']).toBe(true)
    ;(toggle!.props.onClick as () => void)()
    app.rerender()
    expect(app.hostElementsOf('button').find((element) => element.props.role === 'switch' && element.props['aria-label'] === '导入前人工确认')!.props['aria-checked']).toBe(false)
    expect(app.rerender()).toContain('1 项偏好待保存')

    // Threshold presets and custom range values update the gradient fill and hint copy.
    const preset = app.hostElementsOf('button').find((element) => element.children.includes('严格 96%'))
    ;(preset!.props.onClick as () => void)()
    app.rerender()
    let range = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '题目判重相似度阈值')!
    expect(range.props.value).toBe('96')
    expect((range.props.style as Record<string, string>)['--kp-range-pct']).toBe('92.00%')
    expect(app.rerender()).toContain('极严手感')
    ;(range.props.onChange as (event: unknown) => void)({ target: { value: '78' } })
    app.rerender()
    range = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '题目判重相似度阈值')!
    expect(range.props.value).toBe('78')
    expect(app.rerender()).toContain('宽松手感')

    // Difficulty labels support comma-batched input, Enter to add, and safe removal.
    let tierInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '难度分组标签')!
    ;(tierInput.props.onChange as (event: unknown) => void)({ target: { value: '压轴,' } })
    html = app.rerender()
    expect(html).toContain('压轴')
    tierInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '难度分组标签')!
    ;(tierInput.props.onChange as (event: unknown) => void)({ target: { value: '竞赛' } })
    app.rerender()
    tierInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '难度分组标签')!
    ;(tierInput.props.onKeyDown as (event: unknown) => void)({ key: 'Enter', preventDefault() {} })
    html = app.rerender()
    expect(html).toContain('竞赛')
    const removeLabel = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '移除难度标签 竞赛')!
    ;(removeLabel.props.onClick as () => void)()
    expect(app.rerender()).not.toContain('移除难度标签 竞赛')

    // Cancel / Esc never silently discard unsaved preferences; explicit discard or Continue is required.
    const cancel = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-settings-cancel-btn'))!
    ;(cancel.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('还有未保存的更改')
    expect(app.hostElementsOf('div').find((element) => element.props.id === 'kp-settings-drawer')).toBeTruthy()
    const keepEditing = app.hostElementsOf('button').find((element) => element.children.includes('继续编辑'))!
    ;(keepEditing.props.onClick as () => void)()
    expect(app.rerender()).not.toContain('还有未保存的更改')

    const drawerAfter = app.hostElementsOf('div').find((element) => element.props.id === 'kp-settings-drawer')!
    ;(drawerAfter.props.onKeyDown as (event: unknown) => void)({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    expect(app.rerender()).toContain('还有未保存的更改')
    const discard = app.hostElementsOf('button').find((element) => element.children.includes('放弃修改'))!
    ;(discard.props.onClick as () => void)()
    expect(app.rerender()).not.toContain('kp-settings-drawer')
    expect(app.hostElementsOf('button').find((element) => element.props['aria-label'] === '打开设置')!.props['aria-expanded']).toBe('false')
  })

  it('mounts the settings drawer into document.body through react-dom createPortal when available', () => {
    const body = { nodeName: 'BODY' }
    const portalTargets: unknown[] = []
    vi.stubGlobal('document', { body })
    try {
      const app = loadClient({
        reactDom: {
          createPortal: (node: unknown, container: unknown) => {
            portalTargets.push(container)
            return node
          },
        },
      })
      app.rerender()
      ;(app.hostElementsOf('button').find((element) => element.props['aria-label'] === '打开设置')!.props.onClick as () => void)()
      app.rerender()
      expect(portalTargets.length).toBeGreaterThan(0)
      expect(portalTargets[portalTargets.length - 1]).toBe(body)
      expect(app.hostElementsOf('div').some((element) => element.props.id === 'kp-settings-drawer')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('creates notebooks from the drawer and saves preferences through the API', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const savedPrefs = { confirmBeforeImport: false, dedupThreshold: 0.85, masteryThreshold: 70, enableSvgAnimation: true, enableGeoGebra: false, paperTierLabels: ['基础', '冲刺'], aiRunTimeoutMs: 7200000 }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/preferences')) return { ok: true, status: 200, json: async () => ({ ok: true, data: savedPrefs }) }
      if (url.endsWith('/notebooks') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'nb_new', ...body } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.rerender()
      ;(app.hostElementsOf('button').find((element) => element.props['aria-label'] === '打开设置')!.props.onClick as () => void)()
      app.rerender()

      const nameInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '新错题集名称')!
      ;(nameInput.props.onChange as (event: unknown) => void)({ target: { value: ' 英语拓展 ' } })
      expect(app.rerender()).toContain('预览：英语拓展')
      const nameInputAfter = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '新错题集名称')!
      ;(nameInputAfter.props.onKeyDown as (event: unknown) => void)({ key: 'Enter', preventDefault() {} })
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/notebooks') && entry.method === 'POST')).toBe(true))
      const createReq = requests.find((entry) => entry.url.endsWith('/notebooks'))!
      expect(createReq.body).toEqual({ name: '英语拓展', subject: 'math', stage: '上海五四制' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      app.rerender()

      const switchButton = app.hostElementsOf('button').find((element) => element.props.role === 'switch' && element.props['aria-label'] === '导入前人工确认')!
      ;(switchButton.props.onClick as () => void)()
      app.rerender()
      const timeoutInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === 'AI 单次运行上限（分钟）')!
      ;(timeoutInput.props.onChange as (event: unknown) => void)({ target: { value: '120' } })
      app.rerender()
      expect(app.hostElementsOf('div').some((element) => element.props.className && String(element.props.className).includes('kp-settings-body'))).toBe(true)
      expect(app.rerender()).toContain('当前上限 2 小时')
      const saveButton = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-settings-save-btn'))!
      ;(saveButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(app.rootStore().states[8]).toBe(false))
      const saveReq = requests.find((entry) => entry.url.endsWith('/preferences') && entry.method === 'PUT')!
      expect(saveReq.body).toMatchObject({ confirmBeforeImport: false, paperTierLabels: ['基础', '提高', '其他'], aiRunTimeoutMs: 7200000 })
      expect(app.rootStore().states[2]).toEqual(savedPrefs)
      expect(app.rerender()).toContain('设置已保存。')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('starts AI exam typesetting inside KidPilot and shows the key-node run panel without opening a DSH conversation', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const run = {
      id: 'airun_client_test_1', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 1 道题',
      status: 'queued', createdAt: now, updatedAt: now, startedAt: null, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeIds: ['mis_1'], title: null }, promptVersion: 'exam-typeset/test',
      yields: [{ seq: 1, ts: now, stage: 'prepare', title: '已整理 1 道错题与完整上下文', detail: '任务、题目、原图与交付要求已准备就绪', status: 'done' }],
      artifacts: [], result: null, error: null,
      stages: [
        { key: 'prepare', label: '整理题目' }, { key: 'study', label: '研读题目与原图' }, { key: 'compose', label: '编排试卷' },
        { key: 'build', label: '生成 Word 试卷' }, { key: 'verify', label: '逐页验收' }, { key: 'deliver', label: '交付产物' },
      ],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/ai/exam-typeset/runs')) return { ok: true, status: 201, json: async () => ({ ok: true, data: { run } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const sessionCalls: unknown[][] = []
      const refreshCalls: number[] = []
      const app = loadClient({
        workspace: { startSession: (...args: unknown[]) => { sessionCalls.push(args) } },
        sessions: { refresh: () => { refreshCalls.push(Date.now()); return Promise.resolve() } },
      })
      const root = app.rootStore()
      root.states[3] = { notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 1, notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }] }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      app.store.navigate('notebook')
      app.rerender()
      const notebook = app.storeOf('NotebookView')
      notebook.states[0] = [{ ...item, answer: 'x=3' }]
      notebook.states[1] = false
      notebook.states[2] = { q: '', gradeTerm: '', status: '', tag: '', paperTier: '' }
      notebook.states[3] = true
      notebook.states[4] = ['mis_1']
      app.rerender()
      const startButton = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('AI 排版试卷')))
      expect(startButton).toBeTruthy()
      ;(startButton!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/ai/exam-typeset/runs') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const html = app.rerender()
      const post = requests.find((entry) => entry.url.endsWith('/ai/exam-typeset/runs'))!
      expect(post.body).toEqual({ mistakeIds: ['mis_1'] })
      expect(sessionCalls).toHaveLength(0)
      expect(app.store.getState().aiTask).toEqual({ runId: run.id, initialRun: run, collapsed: false })
      expect(refreshCalls.length).toBeGreaterThanOrEqual(1)
      const hasClass = (tag: string, name: string) => app.hostElementsOf(tag).some((element) => String(element.props.className || '').split(/\s+/).includes(name))
      expect(html).toContain('1 道题')
      expect(html).not.toContain('错题排版 · 1 道题')
      expect(html).toContain('AI 正在处理中')
      expect(html).toContain('当前正在执行')
      expect(html).toContain('已整理 1 道错题与完整上下文')
      expect(html).toContain('整理题目')
      expect(html).toContain('停止本次运行')
      expect(html).toContain('AI 排版已开始')
      expect(html).not.toContain('试卷已排版完成')
      expect(hasClass('div', 'kp-ai-live-hero')).toBe(true)
      expect(hasClass('div', 'kp-ai-done-hero')).toBe(false)

      // 右上角收起按钮使用双箭头而不是 "-" 横线。
      const headCollapse = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '收起到右上角')
      expect(headCollapse).toBeTruthy()
      const collapseIcon = (headCollapse!.children as Array<{ props?: { name?: string } }>)[0]
      expect(collapseIcon?.props?.name).toBe('chevronsRight')

      // 收起 → 常驻 Agent 图标仍在家长/学生视角右侧：图标本身恒定，仅外围 loading 环提示运行中，不弹气泡。
      const collapseButton = app.hostElementsOf('button').find((element) => element.children.some((child) => child === '收起后台继续'))
      expect(collapseButton).toBeTruthy()
      ;(collapseButton!.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiTask.collapsed).toBe(true)
      expect(hasClass('button', 'kp-agent-top-btn')).toBe(true)
      expect(hasClass('span', 'kp-agent-blocks')).toBe(true)
      expect(hasClass('div', 'kp-ai-notice')).toBe(false)
      const collapsedDrawer = app.hostElementsOf('div').find((element) => element.props.id === 'kp-ai-run-drawer')
      expect(collapsedDrawer?.props['aria-hidden']).toBe('true')

      // 收起期间收到新 yield：图标 glyph 不变，仅 tooltip 与屏幕阅读器实时文本更新，不反复弹气泡。
      const nextRun = {
        ...run, status: 'running', updatedAt: '2026-12-22T08:01:00.000Z',
        yields: [...run.yields, { seq: 2, ts: '2026-12-22T08:01:00.000Z', stage: 'study', title: '正在核对第 1 题原图', detail: '检查题干完整性', status: 'running' }],
      }
      app.storeOf('AiRunDrawer').states[0] = nextRun
      app.store.updateAiTaskRun(nextRun)
      const collapsedHtml = app.rerender()
      const agentButton = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      const iconOf = (btn: { children?: unknown[] }) => {
        const box = (btn.children as Array<{ children?: Array<{ props?: { name?: string } }> }>)[0]
        return box?.children?.[0]?.props?.name
      }
      expect(iconOf(agentButton())).toBe('agent')
      expect(String(agentButton().props.title)).toContain('正在核对第 1 题原图')
      expect(collapsedHtml).toContain('Agent 最新进展：正在核对第 1 题原图')
      expect(hasClass('div', 'kp-ai-notice')).toBe(false)

      // 点右上角常驻 Agent 图标：始终推出 Agent 交互记录抽屉，而不是单条排版详情。
      ;(agentButton().props.onClick as () => void)()
      let hubHtml = app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(true)
      expect(app.store.getState().aiTask.collapsed).toBe(true)
      expect(hubHtml).toContain('交互记录')
      expect(hubHtml).toContain('把 1 道错题排成 A4 试卷')

      // 点记录进入详情 → 点详情左上角「Agent」返回列表。
      const recordCard = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-agent-record'))!
      expect(recordCard).toBeTruthy()
      ;(recordCard.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(false)
      expect(app.store.getState().aiTask.collapsed).toBe(false)
      const backToAgent = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-ai-back-list'))!
      expect(backToAgent).toBeTruthy()
      ;(backToAgent.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(true)
      app.store.closeAiHub()
      app.rerender()
      const stillHiddenDrawer = app.hostElementsOf('div').find((element) => element.props.id === 'kp-ai-run-drawer')
      expect(stillHiddenDrawer?.props['aria-hidden']).toBe('true')
      expect(app.hostElementsOf('div').some((element) => element.props.id === 'kp-agent-hub-drawer')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows a distinct delivery-first layout after completion with folded run logs and a persistent header AI button', async () => {
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    // Single drawer scroll container (no nested timeline scrollbar), link-button color override,
    // and !important guards against dsh-claude-style's [role=dialog] overlay rules (48px bottom gap).
    expect(source).toContain('.kp-ai-drawer-body { flex: 1; min-height: 0; overflow-y: auto;')
    expect(source).not.toMatch(/\.kp-ai-timeline \{[^}]*overflow-y:/)
    expect(source).toContain('.kp-ai-drawer a.kp-btn-primary:visited')
    expect(source).toMatch(/\.kp-ai-drawer \{[^}]*max-height: none !important;[^}]*margin-top: 0 !important;[^}]*margin-bottom: 0 !important;[^}]*overflow: hidden !important;/)
    expect(source).toMatch(/\.kp-ai-drawer-backdrop \{[^}]*inset: 0 !important;[^}]*height: 100% !important;[^}]*padding: 0 !important;/)
    expect(source).toContain('8000)')

    const yields = Array.from({ length: 22 }, (_, index) => ({
      seq: index + 1, ts: now, stage: index < 8 ? 'study' : index < 18 ? 'verify' : 'deliver',
      title: `关键节点 ${index + 1}`, detail: index === 21 ? '全部产物已校验' : null,
      status: index === 1 || index === 10 ? 'running' : 'done',
    }))
    yields[21] = { seq: 22, ts: now, stage: 'deliver', title: '排版完成，产物已就绪', detail: '6 个产物已保存，可在本次运行中查看和下载', status: 'done' }
    const completedRun = {
      id: 'airun_client_test_done', status: 'succeeded', startedAt: now, completedAt: now,
      sessionId: 'kp-airun_client_test_done', yields,
      feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 3 道题',
      createdAt: now, updatedAt: now,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeIds: ['mis_1', 'mis_2', 'mis_3'], title: null }, promptVersion: 'exam-typeset/test',
      stages: [
        { key: 'prepare', label: '整理题目' }, { key: 'study', label: '研读题目与原图' }, { key: 'compose', label: '编排试卷' },
        { key: 'build', label: '生成 Word 试卷' }, { key: 'verify', label: '逐页验收' }, { key: 'deliver', label: '交付产物' },
      ],
      error: null,
      result: { summary: '已完成 3 道题的 A4 Word 排版', checks: [], artifactCount: 3 },
      artifacts: [
        { id: 'art_student', path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷（纯题目）', description: '可直接打印', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 29581, sha256: 'a'.repeat(64), createdAt: now, runId: 'airun_client_test_done', url: '/kidpilot/api/ai/artifacts/art_student/content', downloadUrl: '/kidpilot/api/ai/artifacts/art_student/content?download=1' },
        { id: 'art_notes', path: 'artifacts/核对说明.md', kind: 'markdown', title: '核对说明（家长）', description: '记录核对要点', mime: 'text/markdown', size: 1200, sha256: 'b'.repeat(64), createdAt: now, runId: 'airun_client_test_done', url: '/kidpilot/api/ai/artifacts/art_notes/content', downloadUrl: '/kidpilot/api/ai/artifacts/art_notes/content?download=1' },
        { id: 'art_preview', path: 'artifacts/preview/page-0001.png', kind: 'png', title: '学生卷第 1 页预览', description: null, mime: 'image/png', size: 46595, sha256: 'c'.repeat(64), createdAt: now, runId: 'airun_client_test_done', url: '/kidpilot/api/ai/artifacts/art_preview/content', downloadUrl: '/kidpilot/api/ai/artifacts/art_preview/content?download=1' },
      ],
    }
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/overview')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { notebookCount: 1, mistakeCount: 3, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 3 } }) }
      if (url.endsWith('/preferences')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const refreshCalls: number[] = []
      const hasClass = (tag: string, name: string) => app.hostElementsOf(tag).some((element) => String(element.props.className || '').split(/\s+/).includes(name))
      const app = loadClient({ sessions: { refresh: () => { refreshCalls.push(Date.now()); return Promise.resolve() } } })
      app.store.openAiTask(completedRun)
      let html = app.rerender()
      expect(html).toContain('试卷已排版完成')
      expect(html).toContain('交付产物')
      expect(html).toContain('学生卷（纯题目）')
      expect(html).toContain('核对说明（家长）')
      expect(html).not.toContain('逐页预览')
      expect(html).toContain('2 个文件已校验')
      expect(html).toContain('查看运行过程')
      // 完成后默认收起运行过程，界面聚焦交付文件；展开后仍保留完整关键节点与时间线。
      expect(html).not.toContain('关键节点 1')
      expect(html).not.toContain('关键节点 21')
      expect(hasClass('div', 'kp-ai-done-hero')).toBe(true)
      expect(hasClass('div', 'kp-ai-live-hero')).toBe(false)
      expect(hasClass('div', 'kp-ai-preview-block')).toBe(false)
      const foldTrigger = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-ai-fold-trigger'))
      expect(foldTrigger?.props['aria-expanded']).toBe('false')
      ;(foldTrigger!.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('关键节点 1')
      expect(html).toContain('关键节点 21')
      const downloadLinks = app.hostElementsOf('a').filter((element) => String(element.props.className || '').includes('kp-btn-primary'))
      expect(downloadLinks).toHaveLength(1)
      expect(String(downloadLinks[0].props.className)).toContain('kp-btn-primary')

      // 收起到右上角：Agent 图标仍然不变形、不换颜色；仅移除 loading 环。因为已查看结果，不重复弹提醒。
      // Simulate the drawerOpen useEffect acknowledgement (effects are skipped in this harness).
      app.storeOf('AgentTopbarEntry').states[0] = `${completedRun.id}:${completedRun.status}`
      app.store.collapseAiTask()
      app.rerender()
      const topAgentButton = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      const iconOf = (btn: { children?: unknown[] }) => {
        const box = (btn.children as Array<{ children?: Array<{ props?: { name?: string } }> }>)[0]
        return box?.children?.[0]?.props?.name
      }
      expect(iconOf(topAgentButton())).toBe('agent')
      expect(hasClass('button', 'kp-agent-top-btn')).toBe(true)
      expect(hasClass('span', 'kp-agent-blocks')).toBe(false)
      expect(hasClass('div', 'kp-ai-notice')).toBe(false)
      const collapsedDrawer = app.hostElementsOf('div').find((element) => element.props.id === 'kp-ai-run-drawer')
      expect(collapsedDrawer?.props['aria-hidden']).toBe('true')

      // 详情打开时点右上角 Agent 图标：回到 Agent 交互记录面板（详情抽屉收起但后台继续挂载）。
      app.store.expandAiTask()
      app.rerender()
      ;(topAgentButton().props.onClick as () => void)()
      const hubHtml = app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(true)
      expect(app.store.getState().aiTask.collapsed).toBe(true)
      expect(app.hostElementsOf('div').some((element) => element.props.id === 'kp-agent-hub-drawer')).toBe(true)
      expect(hubHtml).toContain('交互记录')
      expect(hubHtml).toContain('把 3 道错题排成 A4 试卷')
      expect(hubHtml).toContain('2 份交付文件')

      // 从交互记录点进详情再点「完成」清除当前任务：Agent 图标依然常驻且 icon 不变。
      const recordCard = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-agent-record'))!
      ;(recordCard.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(false)
      const finishButton = app.hostElementsOf('button').find((element) => element.children.some((child) => child === '完成'))!
      ;(finishButton.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiTask).toBeNull()
      expect(hasClass('div', 'kp-ai-drawer')).toBe(false)
      expect(iconOf(topAgentButton())).toBe('agent')
      const hubClose = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '收起 Agent 面板')
      expect(hubClose).toBeUndefined()

      // 空闲时点 Agent 图标打开空态记录面板；关闭按钮可收起。
      ;(topAgentButton().props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(true)
      const closeBtn = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '收起 Agent 面板')
      expect(closeBtn).toBeTruthy()
      ;(closeBtn!.props.onClick as () => void)()
      expect(app.store.getState().aiHubOpen).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('auto-pops a completion notice only when a collapsed background run finishes, counts deliverables only, and can be dismissed', () => {
    const running = {
      id: 'airun_bg_notice', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 3 道题',
      status: 'running', createdAt: now, updatedAt: now, sessionId: 'sess_bg',
      yields: [{ seq: 1, ts: now, stage: 'study', title: '正在研读第 2 题原图', detail: null, status: 'running' }],
      stages: [{ key: 'prepare', label: '整理题目' }, { key: 'study', label: '研读题目与原图' }, { key: 'deliver', label: '交付产物' }],
      artifacts: [], result: null, error: null,
    }
    const done = {
      ...running, status: 'succeeded', updatedAt: '2026-12-22T08:05:00.000Z',
      result: { summary: '已完成 3 道题的 A4 Word 排版', artifactCount: 3 },
      yields: [...running.yields, { seq: 2, ts: '2026-12-22T08:05:00.000Z', stage: 'deliver', title: '排版完成，产物已就绪', detail: '6 个产物已保存', status: 'done' }],
      artifacts: [
        { id: 'a1', kind: 'docx', title: '学生卷', path: 'artifacts/a.docx', size: 100, url: '/a', downloadUrl: '/a?download=1' },
        { id: 'a2', kind: 'docx', title: '答案卷', path: 'artifacts/b.docx', size: 100, url: '/b', downloadUrl: '/b?download=1' },
        { id: 'a3', kind: 'markdown', title: '核对说明', path: 'artifacts/c.md', size: 50, url: '/c', downloadUrl: '/c?download=1' },
        ...[4, 5, 6].map((n) => ({ id: `p${n}`, kind: 'png', title: `第 ${n} 页预览`, path: `artifacts/p${n}.png`, size: 50, url: `/p${n}`, downloadUrl: `/p${n}?download=1` })),
      ],
    }
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/overview')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { notebookCount: 1, mistakeCount: 3, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 3 } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    const textOf = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') return ''
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      return (((node as { children?: unknown[] }).children) || []).map(textOf).join('')
    }
    const app = loadClient()
    try {
      app.store.openAiTask(running)
      app.store.collapseAiTask()
      app.rerender()
      const findNotice = () => app.hostElementsOf('div').find((element) => String(element.props.className || '').split(/\s+/).includes('kp-ai-notice'))
      expect(findNotice()).toBeUndefined()

      // 后台运行转为完成：自动弹出完成提醒，文件数按交付文件计（3 份），不把预览图算成 6 个产物。
      app.store.updateAiTaskRun(done)
      app.rerender()
      expect(findNotice()).toBeTruthy()
      const noticeText = textOf(findNotice())
      expect(noticeText).toContain('排版完成，3 份文件可下载')
      expect(noticeText).not.toContain('6 个产物已保存')
      app.rerender()
      const topAgentBtn = app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      expect(String(topAgentBtn.props.title)).toContain('上次任务已完成')
      expect(app.hostElementsOf('span').some((element) => element.props.className === 'kp-agent-blocks')).toBe(false)

      // 手动关闭提醒立即消失，不影响后台任务与顶栏完成入口。
      const closeNotice = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '关闭完成提醒')
      expect(closeNotice).toBeTruthy()
      ;(closeNotice!.props.onClick as () => void)()
      app.rerender()
      expect(findNotice()).toBeUndefined()
      expect(app.store.getState().aiTask).not.toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens the cross-feature Agent interaction list from a fixed-shape icon and lists non-exam features', async () => {
    const requestedUrls: string[] = []
    const records = [
      {
        id: 'airun_typeset_list', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 2 道题',
        status: 'succeeded', createdAt: '2026-12-24T08:00:00.000Z', updatedAt: '2026-12-24T08:05:00.000Z',
        input: { mistakeIds: ['mis_1', 'mis_2'] }, yields: [],
        result: { summary: '已生成 2 道题的试卷' }, error: null,
        artifacts: [{ id: 'a1', kind: 'docx', title: '学生卷', path: 'artifacts/a.docx', size: 100, url: '/a', downloadUrl: '/a?d=1' }],
      },
      {
        id: 'airun_variant_list', feature: 'similar-practice', featureTitle: '举一反三', title: '举一反三 · 一元一次方程',
        status: 'running', createdAt: '2026-12-25T08:00:00.000Z', updatedAt: '2026-12-25T08:01:00.000Z',
        input: {}, yields: [{ seq: 1, ts: now, stage: 'gen', title: '正在生成第 2 道变式题', detail: null, status: 'running' }],
        result: null, error: null, artifacts: [],
      },
    ]
    vi.stubGlobal('fetch', async (url: string) => {
      requestedUrls.push(url)
      if (url.includes('/ai/runs?')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: records, total: 2 } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
      // Fixed 36x36 icon button; no status-dependent icon color classes or variable-width label in the button.
      expect(source).toMatch(/\.kp-agent-top-btn \{[^}]*width: 36px !important;[^}]*min-width: 36px;/)
      expect(source).not.toContain('kp-ai-top-task-succeeded')
      expect(source).not.toContain('kp-ai-top-latest')

      const app = loadClient()
      // Idle state: top button is always rendered with aria-label "Agent" and the bot glyph.
      const topBtn = () => app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      expect(topBtn()).toBeTruthy()
      ;(topBtn().props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiHubOpen).toBe(true)

      // Simulate the hub fetch completing (effects are skipped in the render-only harness).
      const hub = app.storeOf('AgentHubDrawer')
      hub.states[0] = records
      hub.states[1] = false
      const refreshBtn = app.hostElementsOf('button').find((element) => element.props.title === '刷新交互记录')!
      ;(refreshBtn.props.onClick as () => void)()
      await vi.waitFor(() => expect(requestedUrls.some((url) => url.includes('/ai/runs?'))).toBe(true))
      const html = app.rerender()
      expect(requestedUrls.some((url) => url.includes('/ai/runs?limit=50') && !url.includes('feature='))).toBe(true)
      expect(html).toContain('举一反三')
      expect(html).toContain('一元一次方程')
      expect(html).not.toContain('举一反三 · 一元一次方程')
      expect(html).toContain('正在生成第 2 道变式题')
      expect(html).toContain('把 2 道错题排成 A4 试卷')
      expect(html).toContain('全部记录 2')
      // Agent hub shows only the enlarged heading (no duplicate serif h2) and no launch card.
      expect(source).toContain('kp-agent-hub-heading')
      expect(source).toMatch(/\.kp-agent-hub-heading \{[^}]*font-size: 20px !important;/)
      expect(html).not.toContain('错题试卷排版')
      expect(html).not.toContain('去发起')
      expect(app.hostElementsOf('h2').some((el) => String(el.props.className || '').includes('kp-ai-drawer-title'))).toBe(false)
      expect(app.hostElementsOf('span').some((el) => String(el.props.className || '').includes('kp-agent-hub-heading'))).toBe(true)

      // Filter to active tasks only.
      const activeTab = app.hostElementsOf('button').find((element) => element.props.role === 'tab' && element.children.some((child) => typeof child === 'string' && child.startsWith('进行中')))!
      ;(activeTab.props.onClick as () => void)()
      const activeHtml = app.rerender()
      expect(activeHtml).toContain('一元一次方程')
      expect(activeHtml).not.toContain('举一反三 · 一元一次方程')
      expect(activeHtml).not.toContain('把 2 道错题排成 A4 试卷')
      expect(app.store.getState().aiTask).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens the variant drawer in setup mode, defaults to the source difficulty, and starts an AI variant run', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const variantRun = {
      id: 'airun_client_variant_1', feature: 'variant', featureTitle: '举一反三', title: '举一反三 · 解方程：2x+4=10',
      status: 'queued', createdAt: now, updatedAt: now, startedAt: null, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeId: 'mis_1', shortId: 'A7k2Pq', difficulty: 5, prompt: '给「解方程：2x+4=10」出 1 道 5 星变式题' },
      promptVersion: 'variant/test',
      yields: [{ seq: 1, ts: now, stage: 'prepare', title: '已整理原题与错因', detail: '目标难度 5 星 · 同知识点变式', status: 'done' }],
      artifacts: [], result: null, error: null,
      stages: [
        { key: 'prepare', label: '准备题目' }, { key: 'analyze', label: '分析知识点与难度' },
        { key: 'compose', label: '设计变式题' }, { key: 'verify', label: '核对答案与难度' }, { key: 'deliver', label: '生成变式题' },
      ],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/ai/variant/runs')) return { ok: true, status: 201, json: async () => ({ ok: true, data: { run: variantRun } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const refreshCalls: number[] = []
      const app = loadClient({ sessions: { refresh: () => { refreshCalls.push(Date.now()); return Promise.resolve() } } })
      const root = app.rootStore()
      root.states[3] = { notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 1, notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }] }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      app.store.navigate('notebook')
      app.rerender()
      root.states[7] = { type: 'variant', item }
      app.rerender()
      const variantDrawer = app.storeOf('VariantDrawer')
      variantDrawer.states[1] = false
      let html = app.rerender()

      expect(html).toContain('举一反三')
      expect(html).toContain('换个数、换个情境，看看是不是真的会了')
      expect(html).toContain('让 AI 出题')
      expect(html).toContain('自己输入变式题')
      expect(html).toContain('与原题同一知识点，难度越接近越稳')
      expect(app.hostElementsOf('div').some((element) => element.props.id === 'kp-variant-drawer')).toBe(true)
      const star = (n: number) => app.hostElementsOf('button').find((element) => element.props['aria-label'] === `变式题难度 ${n} 星`)!
      expect(star(3).props['aria-pressed']).toBe('true')
      expect(star(5).props['aria-pressed']).toBe('false')
      ;(star(5).props.onClick as () => void)()
      html = app.rerender()
      expect(star(5).props['aria-pressed']).toBe('true')
      expect(star(3).props['aria-pressed']).toBe('false')

      const startButton = app.hostElementsOf('button').find((element) => element.children.includes('让 AI 出题'))!
      ;(startButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/ai/variant/runs') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const post = requests.find((entry) => entry.url.endsWith('/ai/variant/runs'))!
      expect(post.body).toEqual({ mistakeId: 'mis_1', difficulty: 5 })
      expect(app.store.getState().aiTask).toEqual({ runId: variantRun.id, initialRun: variantRun, collapsed: false })
      expect(refreshCalls.length).toBeGreaterThanOrEqual(1)
      html = app.rerender()
      expect(html).toContain('正在出题')
      expect(html).toContain('已整理原题与错因')
      expect(html).toContain('变式题生成后会出现在这里；可随时收起，任务在后台继续。')
      expect(html).toContain('AI 正在处理中')
      expect(html).not.toContain('正在排版')
      expect(html).not.toContain('学生卷、含答案卷与核对说明生成后会出现在这里')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows a structured variant result card, starts practice with the generated variant, and saves an AI-judged attempt', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const variant = {
      stem: '解方程 $3x-5=10$', answer: 'x=5', solution: '移项得 $3x=15$，所以 $x=5$。',
      difficulty: 4, knowledgePoints: ['一元一次方程', '移项'], rationale: '换了数字与常数项',
    }
    const variantRun = {
      id: 'airun_client_variant_done', feature: 'variant', featureTitle: '举一反三', title: '举一反三 · 解方程：2x+4=10',
      status: 'succeeded', createdAt: now, updatedAt: now, startedAt: now, completedAt: now, sessionId: 'kp-airun_client_variant_done',
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeId: 'mis_1', shortId: 'A7k2Pq', difficulty: 4, prompt: '给「解方程：2x+4=10」出 1 道 4 星变式题' },
      promptVersion: 'variant/test',
      yields: [{ seq: 1, ts: now, stage: 'deliver', title: '变式题已生成', detail: '变式题已保存到这道错题上，可以开始练习', status: 'done' }],
      artifacts: [], error: null,
      stages: [
        { key: 'prepare', label: '准备题目' }, { key: 'analyze', label: '分析知识点与难度' },
        { key: 'compose', label: '设计变式题' }, { key: 'verify', label: '核对答案与难度' }, { key: 'deliver', label: '生成变式题' },
      ],
      result: { summary: '已为这道题生成 1 道 4 星变式题', checks: {}, artifactCount: 0, variant },
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/grade-answer')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { verdict: 'correct', reason: '答案一致' } }) }
      if (url.endsWith('/mistakes/mis_1/practices')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'pr_new' } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.store.openAiTask(variantRun)
      let html = app.rerender()
      expect(html).toContain('变式题已生成')
      expect(html).toContain('生成的变式题')
      expect(html).toContain('3x-5=10')
      expect(html).toContain('★★★★☆')
      expect(app.hostElementsOf('span').some((element) => element.props['aria-label'] === '4 星难度')).toBe(true)
      expect(html).toContain('一元一次方程')
      expect(html).toContain('AI 生成')
      expect(html).toContain('出题思路：换了数字与常数项')
      expect(html).toContain('开始做这道题')
      expect(html).not.toContain('交付产物')
      expect(html).not.toContain('分步解析')
      expect(html).not.toContain('3x=15')
      const reveal = () => app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-ai-variant-reveal'))!
      expect(reveal().props['aria-expanded']).toBe('false')
      ;(reveal().props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('收起答案与解析')
      expect(html).toContain('参考答案')
      expect(html).toContain('分步解析')
      expect(html).toContain('3x=15')

      const startPractice = app.hostElementsOf('button').find((element) => element.children.includes('开始做这道题'))!
      ;(startPractice.props.onClick as () => void)()
      app.rerender()
      expect(app.rootStore().states[7]).toMatchObject({
        type: 'variant',
        item: { id: 'mis_1', shortId: 'A7k2Pq', cachedVariant: variant },
      })
      expect(app.store.getState().aiTask).toBeNull()
      const drawer = app.storeOf('VariantDrawer')
      drawer.states[1] = false
      html = app.rerender()
      expect(html).toContain('做这道变式题')
      expect(html).toContain('来源：A7k2Pq · 第 1 次练习')
      expect(html).toContain('换一道')
      expect(html).toContain('我的答案')
      expect(html).toContain('保存这次练习')
      expect(drawer.states[3]).toBe('解方程 $3x-5=10$')
      expect(drawer.states[4]).toBe('x=5')

      drawer.states[6] = 'x=5'
      app.rerender()
      const judgeButton = app.hostElementsOf('button').find((element) => element.children.includes('AI 判定'))!
      ;(judgeButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/grade-answer'))).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const gradeReq = requests.find((entry) => entry.url.endsWith('/grade-answer'))!
      expect(gradeReq.body).toEqual({ stem: '解方程 $3x-5=10$', studentAnswer: 'x=5', referenceAnswer: 'x=5' })
      html = app.rerender()
      expect(html).toContain('AI 判定：答案正确')
      expect(html).toContain('理由：答案一致')
      expect(html).toContain('AI 判定')
      const saveButton = () => app.hostElementsOf('button').find((element) => element.children.includes('保存这次练习'))!
      expect(saveButton().props.disabled).toBe(false)
      ;(saveButton().props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/mistakes/mis_1/practices') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const saveReq = requests.find((entry) => entry.url.endsWith('/mistakes/mis_1/practices'))!
      expect(saveReq.body).toEqual({
        source: 'variant', result: 'correct', variantStem: '解方程 $3x-5=10$', variantAnswer: 'x=5',
        variantSolution: '移项得 $3x=15$，所以 $x=5$。', gradingSource: 'llm_inferred', note: '举一反三变式练习（AI 判定）',
      })
      html = app.rerender()
      expect(app.rootStore().states[7]).toBeNull()
      expect(html).toContain('变式练习已保存，掌握度与复习计划已更新。')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('lets a parent judge a variant attempt manually and saves it as a manual result', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'pr_manual' } }) }
    })
    try {
      const app = loadClient()
      app.store.navigate('notebook')
      app.rerender()
      app.rootStore().states[7] = { type: 'variant', item }
      app.rerender()
      const drawer = app.storeOf('VariantDrawer')
      drawer.states[1] = false
      drawer.states[13] = 'practice'
      drawer.states[3] = '自己输入的变式题'
      drawer.states[4] = 'x=7'
      drawer.states[6] = 'x=8'
      let html = app.rerender()
      const partialButton = app.hostElementsOf('button').find((element) => element.children.includes('部分正确'))!
      ;(partialButton.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('家长判定：部分正确，按做错记录')
      expect(html).toContain('由家长人工判定，请留意复核。')
      expect(html).toContain('家长判定')
      const saveButton = app.hostElementsOf('button').find((element) => element.children.includes('保存这次练习'))!
      expect(saveButton.props.disabled).toBe(false)
      ;(saveButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/mistakes/mis_1/practices') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const saveReq = requests.find((entry) => entry.url.endsWith('/mistakes/mis_1/practices'))!
      expect(saveReq.body).toMatchObject({
        source: 'variant', result: 'wrong', variantStem: '自己输入的变式题', variantAnswer: 'x=7',
        gradingSource: null, note: '举一反三变式练习（家长判定）',
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('auto-pops a variant completion notice without exam-specific wording', () => {
    const running = {
      id: 'airun_variant_notice', feature: 'variant', featureTitle: '举一反三', title: '举一反三 · 解方程：2x+4=10',
      status: 'running', createdAt: now, updatedAt: now, sessionId: 'sess_variant',
      input: { mistakeId: 'mis_1', shortId: 'A7k2Pq', difficulty: 4 },
      yields: [{ seq: 1, ts: now, stage: 'compose', title: '设计变式题', detail: null, status: 'running' }],
      stages: [{ key: 'prepare', label: '准备题目' }, { key: 'compose', label: '设计变式题' }, { key: 'deliver', label: '生成变式题' }],
      artifacts: [], result: null, error: null,
    }
    const done = {
      ...running, status: 'succeeded', updatedAt: '2026-12-25T08:05:00.000Z', completedAt: '2026-12-25T08:05:00.000Z',
      result: { summary: '已为这道题生成 1 道 4 星变式题', artifactCount: 0, variant: { stem: '解方程 $3x-5=10$', answer: 'x=5', solution: '移项', difficulty: 4, knowledgePoints: ['一元一次方程'] } },
      yields: [...running.yields, { seq: 2, ts: '2026-12-25T08:05:00.000Z', stage: 'deliver', title: '变式题已生成', detail: '变式题已保存到这道错题上，可以开始练习', status: 'done' }],
    }
    const textOf = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') return ''
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      return (((node as { children?: unknown[] }).children) || []).map(textOf).join('')
    }
    const app = loadClient()
    try {
      app.store.openAiTask(running)
      app.store.collapseAiTask()
      app.rerender()
      app.store.updateAiTaskRun(done)
      app.rerender()
      const notice = app.hostElementsOf('div').find((element) => String(element.props.className || '').split(/\s+/).includes('kp-ai-notice'))
      expect(notice).toBeTruthy()
      const noticeText = textOf(notice)
      expect(noticeText).toContain('变式题已生成')
      expect(noticeText).toContain('点击开始练习；变式题已保存在这道错题上')
      expect(noticeText).not.toContain('排版')
      expect(noticeText).not.toContain('份文件')
      const topAgentBtn = app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      expect(String(topAgentBtn.props.title)).toContain('上次任务已完成')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('lists linked variants on the mistake detail page and opens the chosen variant for practice', async () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[1] = 'parent'
    app.store.openDetail('mis_1', 'notebook')
    app.rerender()
    const detailView = app.storeOf('DetailView')
    const latest = { stem: '解方程 $3x-5=10$', answer: 'x=5', solution: '移项', difficulty: 4, knowledgePoints: ['一元一次方程'], rationale: '换数字', runId: 'airun_v2', createdAt: now }
    const older = { stem: '解方程 $2x-6=8$', answer: 'x=7', solution: '移项', difficulty: 3, knowledgePoints: ['移项'], runId: 'airun_v1', createdAt: now }
    detailView.states[0] = { ...detail, cachedVariant: latest, variants: [latest, older] }
    detailView.states[1] = false
    const html = app.rerender()
    expect(html).toContain('变式题（2）')
    expect(html).toContain('3x-5=10')
    expect(html).toContain('2x-6=8')
    expect(html).toContain('知识点')
    expect(html).not.toContain('最新')
    const sideColumn = app.hostElementsOf('div').find((element) => element.props.className === 'kp-detail-side')!
    const containsVariantsCard = (node: unknown): boolean => {
      if (Array.isArray(node)) return node.some(containsVariantsCard)
      if (!node || typeof node !== 'object') return false
      const element = node as FakeElement
      if (element.props && String(element.props.className || '').includes('kp-variants-card')) return true
      return containsVariantsCard(element.children)
    }
    expect(containsVariantsCard(sideColumn.children)).toBe(true)
    const openButtons = app.hostElementsOf('button').filter((element) => element.children.includes('做这道题'))
    expect(openButtons).toHaveLength(2)
    ;(openButtons[1]!.props.onClick as () => void)()
    expect(root.states[7]).toMatchObject({ type: 'variant', item: { id: 'mis_1', selectedVariant: { runId: 'airun_v1', stem: '解方程 $2x-6=8$' } } })
    app.rerender()
    const drawer = app.storeOf('VariantDrawer')
    expect(drawer.states[3]).toBe('解方程 $2x-6=8$')
    expect(drawer.states[4]).toBe('x=7')
    expect(drawer.states[13]).toBe('practice')
  })

  it('distinguishes curriculum MCP knowledge points from custom ones on variant cards', async () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[1] = 'parent'
    app.store.openDetail('mis_1', 'notebook')
    app.rerender()
    const detailView = app.storeOf('DetailView')
    const canonicalId = '@xiaoyang111222/cn-math-taxonomy:eq-fraction'
    const variant = {
      stem: '解方程 $4x-3=13$', answer: 'x=4', solution: '移项', difficulty: 4,
      knowledgePoints: [{ canonicalId, name: '一元一次方程' }, { name: '去分母漏乘' }],
      rationale: '换数字', runId: 'airun_kp', createdAt: now,
    }
    detailView.states[0] = { ...detail, cachedVariant: variant, variants: [variant] }
    detailView.states[1] = false
    const html = app.rerender()
    expect(html).toContain('举一反三AI生成')
    expect(html).not.toContain('AI 根据这道错题生成的同类题')
    const canonicalChips = app.hostElementsOf('span').filter((element) => String(element.props.className || '').includes('kp-tag-canonical'))
    expect(canonicalChips).toHaveLength(1)
    expect(String(canonicalChips[0]!.props.title)).toContain(canonicalId)
    expect(canonicalChips[0]!.children).toContain('一元一次方程')
    const customChips = app.hostElementsOf('span').filter((element) => String(element.props.className || '').includes('kp-tag-custom') && element.children.includes('去分母漏乘'))
    expect(customChips).toHaveLength(1)
    expect(String(customChips[0]!.props.title)).toContain('自定义知识点')
  })

  it('shows a friendly empty state when a mistake has no variants yet', async () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 0, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[1] = 'parent'
    app.store.openDetail('mis_1', 'notebook')
    app.rerender()
    const detailView = app.storeOf('DetailView')
    detailView.states[0] = { ...detail, cachedVariant: null, variants: [] }
    detailView.states[1] = false
    const html = app.rerender()
    expect(html).toContain('变式题（0）')
    expect(html).toContain('还没有变式题')
  })

  it('adds generated variants to the AI typesetting selection from the notebook', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const variantRun = {
      id: 'airun_typeset_variant', feature: 'exam-typeset', featureTitle: 'AI 试卷排版', title: '错题排版 · 2 道题',
      status: 'queued', createdAt: now, updatedAt: now, startedAt: null, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { mistakeIds: ['mis_1'], variantMistakeIds: ['mis_1'], title: null }, promptVersion: 'exam-typeset/test',
      yields: [], artifacts: [], result: null, error: null,
      stages: [{ key: 'prepare', label: '整理题目' }],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/ai/exam-typeset/runs')) return { ok: true, status: 201, json: async () => ({ ok: true, data: { run: variantRun } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      const root = app.rootStore()
      root.states[3] = { notebookCount: 1, mistakeCount: 2, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 2, notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }] }
      root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
      app.store.navigate('notebook')
      app.rerender()
      const notebook = app.storeOf('NotebookView')
      const withVariant = { ...item, answer: 'x=3', cachedVariant: { stem: '解方程 $3x-5=10$', answer: 'x=5', solution: '移项', difficulty: 4, knowledgePoints: ['一元一次方程'], runId: 'airun_variant_1' } }
      const plain = { ...item, id: 'mis_2', shortId: 'B8m3Qr', stem: '没有变式题的错题', answer: 'x=3' }
      notebook.states[0] = [withVariant, plain]
      notebook.states[1] = false
      notebook.states[2] = { q: '', gradeTerm: '', status: '', tag: '', paperTier: '' }
      notebook.states[3] = false
      notebook.states[4] = []
      notebook.states[8] = []
      let html = app.rerender()
      expect(app.hostElementsOf('span').some((element) => element.children.includes('变式题'))).toBe(false)
      expect(app.hostElementsOf('button').some((element) => element.children.includes('做变式题'))).toBe(false)
      const variantCounts = app.hostElementsOf('span').filter((element) => String(element.props.className || '').includes('kp-variant-count'))
      expect(variantCounts).toHaveLength(1)
      expect(variantCounts[0]!.children).toContain('1 道变式题')
      notebook.states[3] = true
      notebook.states[4] = ['mis_1']
      html = app.rerender()
      expect(html).toContain('AI 排版试卷（1 道）')
      const variantButtons = () => app.hostElementsOf('button').filter((element) => String(element.props.className || '').includes('kp-variant-add-btn'))
      expect(variantButtons()).toHaveLength(1)
      expect(variantButtons()[0]!.children).toContain('加入变式题')
      expect(variantButtons()[0]!.props['aria-pressed']).toBe('false')
      ;(variantButtons()[0]!.props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation() {} })
      html = app.rerender()
      expect(notebook.states[8]).toEqual(['mis_1'])
      expect(variantButtons()[0]!.children).toContain('已加入变式题')
      expect(variantButtons()[0]!.props['aria-pressed']).toBe('true')
      expect(html).toContain('AI 排版试卷（2 道）')
      const startButton = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('AI 排版试卷')))!
      ;(startButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/ai/exam-typeset/runs') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const post = requests.find((entry) => entry.url.endsWith('/ai/exam-typeset/runs'))!
      expect(post.body).toEqual({ mistakeIds: ['mis_1'], variantMistakeIds: ['mis_1'] })
      app.rerender()
      expect(notebook.states[8]).toEqual([])
      expect(notebook.states[4]).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('backfills exam results by item index and marks variant items in the exams view', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const variantExam = {
      ...exam,
      itemCount: 2,
      items: [
        exam.items[0],
        { mistakeId: 'mis_2', shortId: 'B8m3Qr', order: 1, stem: '解方程 $3x-5=10$', answer: 'x=5', solution: '移项', questionType: 'essay', kind: 'variant', sourceRunId: 'airun_variant_1', attempts: [] },
      ],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/exams/exam_1/results')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { examId: 'exam_1', status: 'completed', updatedMistakeIds: ['mis_1', 'mis_2'] } }) }
      if (url.endsWith('/exams/exam_1')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { ...variantExam, status: 'completed' } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.store.navigate('exams')
      app.rerender()
      app.store.openExam('exam_1')
      app.rerender()
      const exams = app.storeOf('ExamsView')
      exams.states[2] = variantExam
      exams.states[3] = false
      exams.states[5] = { '0': 'correct', '1': 'wrong' }
      const html = app.rerender()
      expect(html).toContain('来源 A7k2Pq')
      expect(html).toContain('变式来源 B8m3Qr')
      expect(html).toContain('变式题')
      expect(html).toContain('3x-5=10')
      const saveButton = app.hostElementsOf('button').find((element) => element.children.includes('保存回填结果'))!
      expect(saveButton.props.disabled).toBe(false)
      ;(saveButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/exams/exam_1/results') && entry.method === 'POST')).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const post = requests.find((entry) => entry.url.endsWith('/exams/exam_1/results'))!
      expect(post.body).toEqual({
        results: [
          { mistakeId: 'mis_1', order: 0, result: 'correct' },
          { mistakeId: 'mis_2', order: 1, result: 'wrong' },
        ],
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('AI tutor conversation workspace (M2)', () => {
  const tutorStages = [
    { key: 'diagnose', label: '诊断卡点' },
    { key: 'guide', label: '启发引导' },
    { key: 'review', label: '反馈与巩固' },
  ]

  const makeTutorRun = (overrides: Record<string, unknown> = {}) => ({
    id: 'airun_tutor_1', feature: 'tutor', featureTitle: '启发辅导', mode: 'conversation',
    title: '启发辅导 · A7k2Pq', status: 'waiting_user', createdAt: now, updatedAt: now,
    sessionId: 'ds_tutor_sess_1', previousSessionIds: [],
    model: { provider: 'prov', model: 'deepseek-chat' }, modelSource: 'agentDefault',
    input: { mistakeId: 'mis_1', shortId: 'A7k2Pq', prompt: '陪孩子把 A7k2Pq 这道题想明白' },
    yields: [{ seq: 1, ts: now, stage: 'diagnose', title: '已定位错因：移项时符号没有变', detail: null, status: 'done' }],
    result: { summary: '已给出第一步启发', reply: '你先把 2x 看成什么？左边怎样才能只剩它？', turnToken: 'ttok_1' },
    error: null, artifacts: [], turnCount: 1, activeTurn: null, lastTurnError: null,
    stages: tutorStages,
    ...overrides,
  })

  const makeLockedConvo = (overrides: Record<string, unknown> = {}) => ({
    tutorSessionId: 'sess_tutor_1', questionKey: 'mistake', shortId: 'A7k2Pq',
    stem: '解方程 $2x+4=10$', wrongAnswer: 'x=2', phase: 'hint_2', attemptCount: 1, maxAttempts: 3,
    unlockedSolution: false,
    // Deliberately include secrets in the fixture while locked: the component must never render them.
    standardAnswer: 'x=3', fullSolution: '移项得 $2x=6$',
    prerequisiteIds: ['@author/project:raw_0'], canonicalTopicIds: [],
    promptHints: ['先看左边的 +4'], activeTurn: null, lastTurnError: null, completedRun: false,
    turns: [
      { turnToken: 'ttok_start', action: 'start', studentReplySummary: null, tutorReply: '我们先一起看看哪一步卡住了。', phaseBefore: 'pending', phaseAfter: 'hint_1', source: 'ai' },
      { turnToken: 'ttok_1', action: 'message', studentReplySummary: '2x=6', tutorReply: '很好，接下来怎样让左边只剩 x？', phaseBefore: 'hint_1', phaseAfter: 'hint_2', source: 'fallback', guardApplied: true },
    ],
    ...overrides,
  })

  const hasClass = (app: ReturnType<typeof loadClient>, tag: string, name: string) =>
    app.hostElementsOf(tag).some((el) => String(el.props.className || '').split(/\s+/).includes(name))

  const buttonByText = (app: ReturnType<typeof loadClient>, text: string) =>
    app.hostElementsOf('button').find((el) => el.children.some((child) => child === text || (typeof child === 'string' && child.includes(text))))

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  const stubTutorFetch = (handler: (url: string, method: string, body?: Record<string, unknown>) => unknown) => {
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method, body })
      const data = handler(url, method, body) || {}
      return { ok: true, status: 200, json: async () => ({ ok: true, data }) }
    })
    return requests
  }

  it('opens tutor from detail entry in the shared Agent drawer (never a modal) and guards double clicks', async () => {
    const run = makeTutorRun({ status: 'running' })
    const requests = stubTutorFetch((url, method) => {
      if (method === 'POST' && url.includes('/ai/tutor/runs')) return { run, reused: false, tutorSessionId: 'sess_tutor_1' }
      return {}
    })
    try {
      const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
      expect(source).not.toContain('function TutorModal')
      expect(source).not.toContain('/tutor/start')
      expect(source).not.toContain('/tutor/advance')

      const app = loadClient()
      app.store.openDetail('mis_1', 'notebook')
      app.rerender()
      const detailView = app.storeOf('DetailView')
      detailView.states[0] = detail
      detailView.states[1] = false
      app.rerender()

      const entryBtn = buttonByText(app, '启发辅导')!
      expect(entryBtn).toBeTruthy()
      const first = (entryBtn.props.onClick as () => Promise<void>)()
      const second = (entryBtn.props.onClick as () => Promise<void>)()
      await Promise.all([first, second])
      await flush()

      const postCalls = requests.filter((r) => r.method === 'POST' && r.url.endsWith('/ai/tutor/runs'))
      expect(postCalls).toHaveLength(1)
      expect(postCalls[0].body).toEqual({ mistakeId: 'mis_1' })
      const task = app.store.getState().aiTask as { runId: string; collapsed: boolean; initialRun: Record<string, unknown> }
      expect(task.runId).toBe(run.id)
      expect(task.collapsed).toBe(false)
      expect(app.store.getState().view).toBe('detail')

      const html = app.rerender()
      expect(app.hostElementsOf('div').some((el) => el.props.id === 'kp-ai-run-drawer')).toBe(true)
      expect(rootModalOf(app)).toBeNull()
      expect(hasClass(app, 'div', 'kp-modal-backdrop')).toBe(false)
      expect(html).toContain('老师正在回复')
      expect(html).toContain('AI 老师正在思考…')
      expect(html).not.toContain('AI 正在处理中 · 关键节点实时更新')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  function rootModalOf(app: ReturnType<typeof loadClient>) {
    return (app.rootStore().states[7] as { type?: string } | null) ?? null
  }

  it('keeps answers out of DOM while locked and renders context, lock, thread, and audit fold', () => {
    const turnBodies: Array<Record<string, unknown>> = []
    let turnCounter = 0
    stubTutorFetch((url, method, body) => {
      if (method === 'POST' && url.endsWith('/turns')) {
        turnBodies.push(body || {})
        turnCounter += 1
        const action = String(body?.action || 'message')
        const running = makeTutorRun({
          status: 'running', turnCount: 1,
          activeTurn: { turnToken: `ttok_next_${turnCounter}`, turnIndex: 2, action, text: String(body?.text || ''), startedAt: now },
          lastTurnError: null,
        })
        return { run: running, turnToken: `ttok_next_${turnCounter}` }
      }
      if (method === 'GET' && url.includes('/events')) {
        const active = makeTutorRun({ status: 'running' }).activeTurn || {
          turnToken: `ttok_next_${turnCounter || 1}`, turnIndex: 2, action: 'message', text: '移项试试', startedAt: now,
        }
        return { run: makeTutorRun({ status: 'running', activeTurn: active }), nextAfter: 1, conversation: makeLockedConvo({ activeTurn: active, turns: makeLockedConvo().turns }) }
      }
      if (method === 'GET' && url.includes('/curriculum/resolve')) {
        return { items: [{ id: '@author/project:raw_0', name: '有理数加法' }] }
      }
      return {}
    })

    try {
      const app = loadClient()
      const run = makeTutorRun()
      const convo = makeLockedConvo()
      app.store.patch({ aiTask: { runId: run.id, initialRun: run, collapsed: false, conversation: convo } })
      let html = app.rerender()

      expect(html).toContain('这道题 · A7k2Pq')
      expect(html).toContain('当时的作答：x=2')
      expect(html).toContain('第 1 步思路')
      expect(html).toContain('第 2 步线索')
      expect(html).toContain('查看解析')
      expect(html).toContain('已尝试 1 / 3 次')
      expect(html).toContain('等你回复')
      expect(html).toContain('答案与完整解析暂时收起，跟着提示再想一想。')
      expect(html).toContain('2x=6')
      expect(html).toContain('安全提示兜底')
      expect(html).not.toContain('x=3')
      expect(html).not.toContain('移项得')
      expect(html).not.toContain('standardAnswer')
      expect(html).not.toContain('fullSolution')
      expect(html).not.toContain('去练举一反三')
      expect(hasClass(app, 'div', 'kp-ai-tutor-lock')).toBe(true)
      expect(hasClass(app, 'span', 'kp-ai-badge-waiting')).toBe(true)
      expect(hasClass(app, 'div', 'kp-ai-live-hero')).toBe(false)
      expect(html).not.toContain('关闭')
      const allButtons = app.hostElementsOf('button')
      expect(allButtons.every((b) => !String(b.props.title || '').includes('关闭') && !String(b.props['aria-label'] || '').includes('关闭'))).toBe(true)

      // Folded audit section by default, expandable on demand.
      const fold = app.hostElementsOf('button').find((el) => String(el.props.className || '').includes('kp-ai-fold-trigger'))!
      expect(fold.props['aria-expanded']).toBe('false')
      expect(html).not.toContain('ds_tutor_sess_1')
      ;(fold.props.onClick as () => void)()
      const foldHtml = app.rerender()
      expect(foldHtml).toContain('ds_tutor_sess_1')
      expect(hasClass(app, 'div', 'kp-ai-stages')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
    void turnBodies
  })

  it('sends messages via Enter/button, hint/reveal chips, expands prereq inline, and retries failed turns', async () => {
    const turnBodies: Array<Record<string, unknown>> = []
    let turnCounter = 0
    let failNextTurn = false
    stubTutorFetch((url, method, body) => {
      if (method === 'POST' && url.endsWith('/turns')) {
        turnBodies.push(body || {})
        if (failNextTurn) {
          failNextTurn = false
          throw new Error('模型繁忙')
        }
        turnCounter += 1
        const action = String(body?.action || 'message')
        const activeTurn = { turnToken: `ttok_live_${turnCounter}`, turnIndex: 3, action, text: String(body?.text || ''), startedAt: now }
        return { run: makeTutorRun({ status: 'running', activeTurn }), turnToken: activeTurn.turnToken }
      }
      if (method === 'GET' && url.includes('/events')) {
        return {
          run: makeTutorRun({ status: 'running', activeTurn: { turnToken: 'ttok_live_last', turnIndex: 3, action: 'message', text: '', startedAt: now } }),
          nextAfter: 2,
          conversation: makeLockedConvo({ activeTurn: { turnToken: 'ttok_live_last', turnIndex: 3, action: 'message', text: '', startedAt: now } }),
        }
      }
      if (url.includes('/curriculum/resolve')) return { items: [{ id: '@author/project:raw_0', name: '有理数加法' }] }
      return {}
    })

    try {
      const app = loadClient()
      const run = makeTutorRun()
      const convo = makeLockedConvo()
      app.store.patch({ aiTask: { runId: run.id, initialRun: run, collapsed: false, conversation: convo } })
      app.rerender()
      const drawer = app.storeOf('AiRunDrawer')

      // Toggle prereq card inline without sending a turn request.
      ;(buttonByText(app, '看看前置知识点')!.props.onClick as () => void)()
      const prereqHtml = app.rerender()
      expect(prereqHtml).toContain('前置知识点')
      expect(hasClass(app, 'section', 'kp-ai-tutor-prereq')).toBe(true)
      expect(turnBodies).toHaveLength(0)
      // Effects are skipped in this harness: simulate /curriculum/resolve result landing in topicNames.
      const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
      expect(source).toContain('/curriculum/resolve?ids=')
      const drawerStoreForTopics = app.storeOf('AiRunDrawer')
      drawerStoreForTopics.states[14] = { '@author/project:raw_0': '有理数加法' }
      expect(app.rerender()).toContain('有理数加法')
      ;(buttonByText(app, '问老师：帮我讲讲先修概念')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(turnBodies.length).toBe(1))
      expect(turnBodies[0]).toEqual({ action: 'message', text: '我对这道题用到的前置概念还不太熟，能帮我讲讲最关键的那一个吗？' })

      // Reset to waiting_user with a clean input for keyboard tests.
      drawer.states[0] = makeTutorRun()
      drawer.states[8] = makeLockedConvo()
      drawer.states[10] = null
      drawer.states[11] = false
      app.rerender()

      const inputEl = () => app.hostElementsOf('input').find((el) => String(el.props.className || '').includes('kp-ai-tutor-input'))!
      ;(inputEl().props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '移过去要变号吗？' } })
      app.rerender()
      expect(inputEl().props.value).toBe('移过去要变号吗？')
      ;(inputEl().props.onKeyDown as (e: Record<string, unknown>) => void)({ key: 'Enter', shiftKey: true, preventDefault() {} })
      expect(turnBodies).toHaveLength(1)
      ;(inputEl().props.onKeyDown as (e: Record<string, unknown>) => void)({ key: 'Enter', shiftKey: false, preventDefault() {} })
      await vi.waitFor(() => expect(turnBodies.length).toBe(2))
      expect(turnBodies[1]).toEqual({ action: 'message', text: '移过去要变号吗？' })

      // Optimistic bubble is shown immediately after sending and input is cleared.
      expect(app.rerender()).toContain('移过去要变号吗？')
      expect(drawer.states[9]).toBe('')
      await flush()

      // hint chip sends action hint; reveal chip sends action reveal.
      drawer.states[0] = makeTutorRun()
      drawer.states[8] = makeLockedConvo()
      drawer.states[10] = null
      app.rerender()
      ;(buttonByText(app, '再给点提示')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(turnBodies.length).toBe(3))
      expect(turnBodies[2]).toEqual({ action: 'hint' })
      await flush()

      drawer.states[0] = makeTutorRun()
      drawer.states[10] = null
      app.rerender()
      ;(buttonByText(app, '我想直接看解析')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(turnBodies.length).toBe(4))
      expect(turnBodies[3]).toEqual({ action: 'reveal' })
      await flush()

      // Failure restores input text and surfaces inline error.
      drawer.states[0] = makeTutorRun()
      drawer.states[10] = null
      app.rerender()
      failNextTurn = true
      ;(buttonByText(app, '再给点提示')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(drawer.states[12]).toBeTruthy())
      expect(app.rerender()).toContain('发送失败')

      // Failed turn retry button re-sends lastTurnError action/text.
      const failedConvo = makeLockedConvo({
        lastTurnError: { turnToken: 'ttok_bad', code: 'KIDPILOT_AI_TIMEOUT', message: '这一轮超过 180 秒未完成', action: 'message', text: '我的原话回答' },
      })
      drawer.states[0] = makeTutorRun({ status: 'waiting_user', lastTurnError: failedConvo.lastTurnError })
      drawer.states[8] = failedConvo
      drawer.states[12] = null
      app.rerender()
      expect(app.rerender()).toContain('这句回复没生成成功：这一轮超过 180 秒未完成')
      ;(buttonByText(app, '重试这一句')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(turnBodies.length).toBe(6))
      expect(turnBodies[5]).toEqual({ action: 'message', text: '我的原话回答' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('hides the thinking row when a stale activeTurn already has its committed reply in turns', () => {
    const app = loadClient()
    const activeTurn = { turnToken: 'ttok_committed', turnIndex: 3, action: 'message', text: '我觉得两边减 4', startedAt: now }
    const committed = {
      turnToken: 'ttok_committed', action: 'message', studentReplySummary: '我觉得两边减 4',
      tutorReply: '答对啦，接下来只差最后一步。', phaseBefore: 'hint_1', phaseAfter: 'hint_2', source: 'ai',
    }
    const run = makeTutorRun({ status: 'running', activeTurn })
    const convo = makeLockedConvo({
      activeTurn,
      turns: [...makeLockedConvo().turns, committed],
    })
    app.store.patch({ aiTask: { runId: run.id, initialRun: run, collapsed: false, conversation: convo }, aiHubOpen: false })
    const html = app.rerender()
    expect(html).toContain('答对啦，接下来只差最后一步。')
    expect(html).not.toContain('AI 老师正在思考…')
  })

  it('shows busy stop/collapse actions without live hero, unlocks solution and jumps to variant, replays terminal and restarts', async () => {
    const requests = stubTutorFetch((url, method) => {
      if (method === 'POST' && url.endsWith('/interrupt')) {
        return { run: makeTutorRun({ status: 'waiting_user', lastTurnError: { turnToken: 'ttok_x', code: 'KIDPILOT_AI_TURN_INTERRUPTED', message: '已停止本轮思考', action: 'message', text: 'x' } }) }
      }
      if (method === 'POST' && url.endsWith('/ai/tutor/runs')) return { run: makeTutorRun({ id: 'airun_tutor_new', status: 'running' }), reused: false }
      return {}
    })
    try {
      const app = loadClient()
      const activeTurn = { turnToken: 'ttok_busy', turnIndex: 2, action: 'message', text: '我觉得两边减 4', startedAt: now }
      const busyRun = makeTutorRun({
        status: 'running', activeTurn,
        yields: [{ seq: 2, ts: now, stage: 'guide', title: '正在分析这一步错因', detail: null, status: 'running' }],
      })
      const busyConvo = makeLockedConvo({ activeTurn })
      app.store.patch({ aiTask: { runId: busyRun.id, initialRun: busyRun, collapsed: false, conversation: busyConvo } })
      let html = app.rerender()
      expect(html).toContain('AI 老师正在思考…')
      expect(html).toContain('正在分析这一步错因')
      expect(html).toContain('停止本轮思考')
      expect(html).toContain('停止思考')
      expect(html).toContain('收起后台继续')
      expect(hasClass(app, 'div', 'kp-ai-live-hero')).toBe(false)
      expect(html).not.toContain('关闭')

      // Interrupt current turn via footer button.
      ;(buttonByText(app, '停止本轮思考')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((r) => r.url.endsWith('/interrupt') && r.method === 'POST')).toBe(true))

      // Collapse via backdrop click keeps drawer mounted and aria-hidden.
      const drawer = app.storeOf('AiRunDrawer')
      drawer.states[0] = busyRun
      drawer.states[8] = busyConvo
      app.rerender()
      ;(buttonByText(app, '收起后台继续')!.props.onClick as () => void)()
      app.rerender()
      expect(app.store.getState().aiTask.collapsed).toBe(true)
      const collapsedEl = app.hostElementsOf('div').find((el) => el.props.id === 'kp-ai-run-drawer')
      expect(collapsedEl?.props['aria-hidden']).toBe('true')

      // Unlocked done state shows answer, encouragement, variant chip, and follow-up prompt.
      const doneConvo = makeLockedConvo({
        phase: 'done', unlockedSolution: true, attemptCount: 2,
        turns: [...makeLockedConvo().turns, { turnToken: 'ttok_done', action: 'message', studentReplySummary: '两边减 4 再除以 2，x=3', tutorReply: '完全正确！你自己推出来了。', phaseBefore: 'hint_3', phaseAfter: 'done', source: 'ai' }],
      })
      const doneRun = makeTutorRun({ status: 'waiting_user', turnCount: 4 })
      drawer.states[0] = doneRun
      drawer.states[8] = doneConvo
      app.store.expandAiTask()
      html = app.rerender()
      expect(html).toContain('你独立答对了，解析已展开')
      expect(html).toContain('参考答案')
      expect(html).toContain('x=3')
      expect(html).toContain('2x=6')
      expect(html).toContain('现在可以继续问老师没看懂的地方，或者去练一道举一反三。')
      expect(html).toContain('去练举一反三')
      expect(html).not.toContain('我想直接看解析')
      const inputEl = app.hostElementsOf('input').find((el) => String(el.props.className || '').includes('kp-ai-tutor-input'))!
      expect(inputEl.props.placeholder).toBe('继续追问解析里的问题…')
      expect(buttonByText(app, '继续提问')).toBeTruthy()
      expect(html).toContain('已解锁解析')

      // Reveal phase (unlocked but not done) uses reveal title.
      drawer.states[8] = { ...doneConvo, phase: 'reveal' }
      expect(app.rerender()).toContain('解析已展开')

      // Variant chip opens VariantDrawer modal and collapses the Agent drawer.
      drawer.states[8] = doneConvo
      app.rerender()
      ;(buttonByText(app, '去练举一反三')!.props.onClick as () => void)()
      app.rerender()
      const modal = rootModalOf(app)
      expect(modal).not.toBeNull()
      expect(modal!.type).toBe('variant')
      expect(app.store.getState().aiTask.collapsed).toBe(true)
      expect(app.storeOf('VariantDrawer')).toBeTruthy()
      // Close variant modal without triggering refresh side effects.
      app.rootStore().states[7] = null
      app.store.patch({ aiTask: null })
      app.rerender()

      // Terminal state: read-only thread, no input, restart requires confirmation and sends restart:true.
      const terminalRun = makeTutorRun({ status: 'succeeded', turnCount: 4, completedAt: now })
      const terminalConvo = { ...doneConvo, completedRun: true }
      app.store.patch({ aiTask: { runId: terminalRun.id, initialRun: terminalRun, collapsed: false, conversation: terminalConvo } })
      drawer.states[0] = terminalRun
      drawer.states[8] = terminalConvo
      drawer.states[10] = null
      drawer.states[15] = ''
      html = app.rerender()
      expect(html).toContain('已结束')
      expect(html).toContain('对话与练习记录已保存在错题中')
      expect(html).toContain('重新发起辅导')
      expect(html).toContain('完成')
      expect(app.hostElementsOf('input').some((el) => String(el.props.className || '').includes('kp-ai-tutor-input'))).toBe(false)
      expect(html).not.toContain('结束辅导')
      expect(html).toContain('完全正确！你自己推出来了。')

      const confirmMock = vi.fn(() => false)
      vi.stubGlobal('window', { confirm: confirmMock })
      const postsBefore = requests.filter((r) => r.method === 'POST' && r.url.endsWith('/ai/tutor/runs')).length
      ;(buttonByText(app, '重新发起辅导')!.props.onClick as () => void)()
      await flush()
      expect(confirmMock).toHaveBeenCalledWith('会保留这次对话记录，并新开一段从头辅导的对话，继续吗？')
      expect(requests.filter((r) => r.method === 'POST' && r.url.endsWith('/ai/tutor/runs'))).toHaveLength(postsBefore)

      confirmMock.mockReturnValue(true)
      ;(buttonByText(app, '重新发起辅导')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((r) => r.method === 'POST' && r.url.endsWith('/ai/tutor/runs') && r.body?.restart === true)).toBe(true))
      await flush()
      expect(app.store.getState().aiTask.runId).toBe('airun_tutor_new')
      expect(app.rootStore().states[7]).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('pops AI 老师回复了 notice on background running→waiting_user transition and lists Hub status without counting busy', async () => {
    const waitingRun = makeTutorRun({ status: 'waiting_user', turnCount: 2, result: { summary: '已回复', reply: '先试试把等号左边的 4 移到右边看看会发生什么？' } })
    const examBusy = {
      id: 'airun_exam_busy', feature: 'exam-typeset', featureTitle: '错题排版', title: '错题排版 · 1 道题',
      status: 'running', createdAt: now, updatedAt: now, input: { mistakeIds: ['mis_1'] },
      yields: [{ seq: 1, ts: now, stage: 'study', title: '正在整理错题', status: 'running' }], artifacts: [], result: null, stages: [],
    }
    stubTutorFetch((url) => {
      if (url.includes('/ai/runs?')) return { items: [waitingRun, examBusy], total: 2 }
      return {}
    })
    try {
      const app = loadClient()
      const busyRun = makeTutorRun({ status: 'running' })
      app.store.patch({ aiTask: { runId: busyRun.id, initialRun: busyRun, collapsed: true } })
      let html = app.rerender()
      expect(hasClass(app, 'div', 'kp-ai-notice')).toBe(false)
      expect(hasClass(app, 'span', 'kp-agent-blocks')).toBe(true)

      // Background turn completes while drawer is collapsed: notice appears, loading ring stops.
      app.store.updateAiTaskRun(waitingRun, makeLockedConvo())
      html = app.rerender()
      expect(hasClass(app, 'div', 'kp-ai-notice')).toBe(true)
      expect(hasClass(app, 'div', 'kp-ai-notice-waiting')).toBe(true)
      expect(html).toContain('AI 老师回复了')
      expect(html).toContain('先试试把等号左边的 4 移到右边看看会发生什么？')
      expect(html).toContain('查看并继续回复')
      expect(hasClass(app, 'span', 'kp-agent-blocks')).toBe(false)

      // Clicking the notice expands the Agent drawer (expandAiTask), not a brand-new route or Hub.
      ;(buttonByText(app, '查看并继续回复')!.props.onClick as () => void)()
      html = app.rerender()
      expect(app.store.getState().aiTask.collapsed).toBe(false)
      expect(app.store.getState().aiHubOpen).toBe(false)
      expect(hasClass(app, 'div', 'kp-ai-notice')).toBe(false)
      expect(html).toContain('这道题 · A7k2Pq')

      // Hub shows one record with 等你回复 badge, reply summary, round count, and active count excludes waiting_user.
      app.store.openAiHub()
      app.rerender()
      const hub = app.storeOf('AgentHubDrawer')
      hub.states[0] = [waitingRun, examBusy]
      hub.states[1] = false
      const hubHtml = app.rerender()
      expect(hubHtml).toContain('等你回复')
      expect(hubHtml).toContain('先试试把等号左边的 4 移到右边看看会发生什么？')
      expect(hubHtml).toContain('陪孩子把 A7k2Pq 这道题想明白')
      expect(hubHtml).toContain('2 轮对话')
      expect(hubHtml).toContain('继续对话')
      expect(hubHtml).toContain('进行中 1')
      expect(hubHtml).toContain('全部记录 2')
      expect(hasClass(app, 'span', 'kp-ai-badge-waiting')).toBe(true)

      const activeTab = app.hostElementsOf('button').find((el) => el.props.role === 'tab' && String(el.children[0] || '').startsWith('进行中'))!
      ;(activeTab.props.onClick as () => void)()
      const activeHtml = app.rerender()
      expect(activeHtml).not.toContain('陪孩子把 A7k2Pq 这道题想明白')
      expect(activeHtml).toContain('把 1 道错题排成 A4 试卷')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps tutor CSS single-scroll and !important guarded against external themes', () => {
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    expect(source).toContain('.kp-ai-drawer-body { flex: 1; min-height: 0; overflow-y: auto;')
    expect(source).toContain('.kp-ai-drawer-title { flex: 1 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;')
    expect(source).toContain('function aiRunDisplayTitle(run)')
    expect(source).toContain('h(\'h2\', { className: \'kp-ai-drawer-title\', title: displayTitle }, displayTitle)')
    expect(source).not.toMatch(/\.kp-ai-tutor-thread\s*\{[^}]*overflow/)
    expect(source).toMatch(/\.kp-ai-tutor-msg-body\s*\{[^}]*background:\s*#FFFFFF\s*!important;[^}]*color:\s*var\(--kp-ink\)\s*!important;/)
    expect(source).toMatch(/\.kp-ai-tutor-unlocked\s*\{[^}]*background:\s*#F0FDF4\s*!important;/)
    expect(source).toMatch(/\.kp-ai-tutor-input\s*\{[^}]*background:\s*#FFFFFF\s*!important;[^}]*color:\s*var\(--kp-ink\)\s*!important;/)
    expect(source).toContain('.kp-ai-badge-waiting')
    expect(source).toContain('@media (max-width: 560px)')
  })
})

describe('AI study features in the shared Agent drawer', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const makeFeatureRun = (feature: string, featureTitle: string, result: Record<string, unknown>, input: Record<string, unknown> = {}) => ({
    id: `airun_${feature.replace('-', '_')}_1`,
    feature, featureTitle, status: 'succeeded',
    title: `${featureTitle} · 测试`,
    createdAt: now, updatedAt: now, startedAt: now, completedAt: now, sessionId: `kp-airun_${feature}_1`,
    model: { provider: 'prov', model: 'deepseek-chat' }, modelSource: 'agentDefault',
    input: { mistakeId: 'mis_1', shortId: 'A7k2Pq', prompt: `${featureTitle}请求`, ...input },
    yields: [], artifacts: [], result, error: null,
    stages: [{ key: 'prepare', label: '准备' }, { key: 'deliver', label: '完成' }],
  })

  it('starts topics, prerequisite explanation, mastery, and solution runs from detail/tags without DSH conversation injection', async () => {
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
    const runFor = (feature: string) => makeFeatureRun(feature, '测试', {})
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method, body })
      let data: unknown = {}
      if (method === 'POST' && url.includes('/ai/topics/runs')) data = { run: runFor('topics') }
      else if (method === 'POST' && url.includes('/ai/topic-explain/runs')) data = { run: runFor('topic-explain') }
      else if (method === 'POST' && url.includes('/ai/mastery/runs')) data = { run: runFor('mastery') }
      else if (method === 'POST' && url.includes('/ai/solution/runs')) data = { run: runFor('solution') }
      else if (method === 'GET' && url.includes('/curriculum/resolve')) data = { items: [{ id: '@author/project:raw_0', name: '移项' }] }
      return { ok: true, status: 200, json: async () => ({ ok: true, data }) }
    })
    try {
      const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
      expect(source).not.toContain('openConversation')
      expect(source).not.toContain('uiWorkspace')
      expect(source).not.toContain('mcp__kidpilot__search_topics')

      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.openDetail('mis_1', 'notebook')
      app.rerender()
      const detailView = app.storeOf('DetailView')
      detailView.states[0] = detail
      detailView.states[1] = false
      app.rerender()

      const buttonByText = (text: string) => app.hostElementsOf('button').find((el) => el.children.some((child) => child === text || (typeof child === 'string' && child.includes(text))))
      const clickAndFlush = async (text: string) => {
        const button = buttonByText(text)
        expect(button).toBeTruthy()
        expect(button!.props.disabled).toBeFalsy()
        ;(button!.props.onClick as () => void)()
        await flush()
        app.rerender()
      }

      await clickAndFlush('AI 判断知识点')
      expect(requests.find((entry) => entry.url.endsWith('/ai/topics/runs'))).toMatchObject({
        method: 'POST', body: { mistakeId: 'mis_1' },
      })
      expect((app.store.getState().aiTask as { initialRun: { feature: string } }).initialRun.feature).toBe('topics')
      expect(app.hostElementsOf('div').some((el) => el.props.id === 'kp-ai-run-drawer')).toBe(true)

      await clickAndFlush('AI 讲解先修')
      expect(requests.find((entry) => entry.url.endsWith('/ai/topic-explain/runs'))).toMatchObject({
        method: 'POST', body: { mistakeId: 'mis_1' },
      })

      await clickAndFlush('AI 评估掌握度')
      expect(requests.find((entry) => entry.url.endsWith('/ai/mastery/runs'))).toMatchObject({
        method: 'POST', body: { mistakeId: 'mis_1' },
      })

      await clickAndFlush('重新生成解答')
      expect(requests.find((entry) => entry.url.endsWith('/ai/solution/runs'))).toMatchObject({
        method: 'POST', body: { mistakeId: 'mis_1' },
      })

      // Knowledge tree entry: AI explains the selected tag's prerequisites in the shared drawer.
      app.store.navigate('tags')
      app.rerender()
      const tags = app.storeOf('TagsView')
      tags.states[1] = [item]
      tags.states[2] = false
      tags.states[5] = '一元一次方程'
      app.rerender()
      const explainButton = buttonByText('AI 讲解先修知识点')
      expect(explainButton).toBeTruthy()
      expect(source).not.toContain('在对话中查看先修知识点')
      ;(explainButton!.props.onClick as () => void)()
      await flush()
      const tagPost = requests.find((entry) => entry.url.endsWith('/ai/topic-explain/runs') && entry.body?.topic === '一元一次方程')
      expect(tagPost).toMatchObject({
        method: 'POST',
        body: {
          topic: '一元一次方程',
          canonicalTopicIds: ['@author/project:raw_1'],
          prerequisiteIds: ['@author/project:raw_0'],
          subject: '数学',
          gradeTerm: '七年级上',
        },
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows local textbook source status in the flat start card and cycle drawer', () => {
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    expect(source).toContain("const TEXTBOOK_LOCAL_STATUS_LABEL = { ready: '已缓存 Markdown', pdf_only: '已有 PDF，待 OCR', missing: '暂未找到', invalid: '本地文件校验失败' }")
    expect(source).toContain("api('GET', `/curriculum/textbook-source?textbookId=${encodeURIComponent(textbookId)}`)")
    expect(source).toContain('data.source.official_url')
    expect(source).toContain('target_pdf_path')
    expect(source).toContain('data.md_path')
    expect(source).toContain('data.warnings')
    expect(source).toContain('RevTextbookSource')
  })

  it('links the OCR warning to the README setup section with current wording', () => {
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    expect(source).toContain("const OCR_SETUP_DOC_URL = 'https://github.com/v587d/kidpilot/blob/main/README.zh-CN.md#enable-ocr'")
    expect(source).not.toContain('管理员')
    expect(source).toContain("'查看配置说明'")
    expect(source).toContain('请在 DSH 中挂载 KidPilot OCR MCP 服务并配置 PADDLE_OCR_TOKEN')
  })

  it('implements the flat stage-review layout and removes the old wizard flows', () => {
    const source = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'), 'utf8')
    expect(source).toContain('function StartReviewCard')
    expect(source).toContain('function ReviewSettingsDrawer')
    expect(source).toContain('function CreatePlanModal')
    expect(source).not.toContain('function PlanAddModal')
    expect(source).not.toContain('function PlanNewModal')
    expect(source).toContain('function CycleDrawer')
    expect(source).not.toContain('function ProgressWizard')
    expect(source).not.toContain('function PlanWizard')
    expect(source).not.toContain('先花 1 分钟，排好这学期的复习')
    expect(source).not.toContain('.kp-rev .page-head h1')
    expect(source).not.toContain('page-head-title-group')
    expect(source).toContain('跟着每天的计划，把学过的再过一遍')
    expect(source).toContain("className: cx('kp-segmented-btn', selected ? 'kp-segmented-active' : '')")
    expect(source).toContain('.kp-cycle-bar')
    expect(source).toContain('.kp-rev-backdrop')
    expect(source).toContain('.kp-rev-drawer')
    expect(source).toContain('.kp-rev-modal')
    expect(source).toContain('.sr-row-3 .sr-scope-subjects { grid-column: 1; min-width: 0; }')
    expect(source).toContain('.sr-row-3 .sr-grade { grid-column: 2; width: 100%; }')
    expect(source).not.toContain('.sr-row-3 { display: flex')
    expect(source).not.toContain('sr-more-subjects-field')
    expect(source).not.toContain('replanRemaining: true')
  })

  it('centers the generating hint without a duplicate progress entry', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }))
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = {
        date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
        activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], items: [],
        generatingPlans: [{ planId: 'rp_gen', title: '日常巩固 · 数学', aiStatus: 'running', pendingAiRunId: 'airun_review_plan_1' }],
      }
      review.states[2] = false
      review.states[3] = null
      review.states[4] = []
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      const html = app.rerender()
      expect(html).toContain('正在排今天的复习，完成后会自动出现。')
      expect(html).toContain('查看生成过程')
      expect(html).not.toContain('查看进展')
      expect(html).not.toContain('kp-sr-generate-spinner')
      const card = app.hostElementsOf('section').find((el) => String(el.props.className || '').includes('kp-sr-generating'))
      expect(card).toBeTruthy()
      expect(app.hostElementsOf('div').some((el) => String(el.props.className || '').includes('kp-sr-skel'))).toBe(false)
      const center = app.hostElementsOf('div').find((el) => String(el.props.className || '').includes('kp-sr-generating-center'))
      expect(center?.props.role).toBe('status')
      // The generating card reuses the same block-matrix loader as the top-right Agent icon.
      expect(app.hostElementsOf('span').some((el) => String(el.props.className || '') === 'kp-agent-blocks')).toBe(true)
      expect(app.hostElementsOf('span').some((el) => String(el.props.className || '') === 'kp-sr-agent-loader')).toBe(true)
      expect(app.hostElementsOf('button').some((el) => String(el.props.className || '').includes('kp-sr-generating-link'))).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows the next scheduled day preview instead of a blank empty state when today has no tasks', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }))
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = {
        date: '2026-12-31', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
        activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [{ planId: 'rp_future', paused: false }], items: [], generatingPlans: [],
        nextSprint: {
          date: '2027-01-01', daysUntil: 1, planCount: 1, itemCount: 8, totalMinutes: 24,
          items: [
            { id: 'pi_future_1', planId: 'rp_future', planTitle: '20270101复习计划 001', planKind: 'custom', subject: '数学', topicName: '口算减法', taskKind: 'diagnose', tier: 'focus', estMinutes: 3 },
            { id: 'pi_future_2', planId: 'rp_future', planTitle: '20270101复习计划 001', planKind: 'custom', subject: '数学', topicName: '笔算减法', taskKind: 'practice', tier: 'core', estMinutes: 4 },
          ],
        },
      }
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      const html = app.rerender()
      expect(html).toContain('今天没有安排，明天开始')
      expect(html).toContain('明天开始第一次练习：8 道题 · 约 24 分钟')
      expect(html).toContain('口算减法')
      expect(html).toContain('笔算减法')
      expect(html).toContain('还有 6 道题')
      expect(html).toContain('数学 · 摸底')
      expect(html).not.toContain('专项训练')
      expect(html).not.toContain('今天没有计划，明天继续')
      expect(html).not.toContain('今天没有计划，明天继续')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('starts review from the flat card, selects units by type, fans out progress + plan per subject, and tracks the run at top-right', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const generatedRun = {
      id: 'airun_review_generated_math', feature: 'review-plan', featureTitle: 'AI 排复习计划', title: '数学期中冲刺',
      status: 'running', createdAt: now, updatedAt: now, startedAt: now, completedAt: null, sessionId: null,
      model: { provider: 'prov', model: 'model-a' }, modelSource: 'agentDefault',
      input: { planId: 'rp_tp_math', mode: 'generate' }, promptVersion: 'review-plan/test',
      yields: [{ seq: 1, ts: now, stage: 'prepare', title: '已整理范围与材料', detail: null, status: 'done' }],
      artifacts: [], result: null, error: null, stages: [{ key: 'prepare', label: '整理范围' }],
    }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string; signal?: AbortSignal }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/review/progress') && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: body?.subject === '数学' ? 'tp_math' : 'tp_cn', progress: { id: body?.subject === '数学' ? 'tp_math' : 'tp_cn' } } }) }
      }
      if (url.includes('/review/plans') && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { planId: `rp_${body?.progressId}`, plan: { id: `rp_${body?.progressId}`, status: 'generating' }, aiStatus: 'running', pendingAiRunId: generatedRun.id, runId: generatedRun.id } }) }
      }
      if (url.includes(`/ai/runs/${generatedRun.id}/events`)) {
        return await new Promise((_resolve, reject) => {
          const signal = init?.signal
          if (signal) signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
        })
      }
      if (url.endsWith(`/ai/runs/${generatedRun.id}`)) return { ok: true, status: 200, json: async () => ({ ok: true, data: { run: generatedRun } }) }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 2, progressCount: 2, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).toContain('开始复习')
      expect(html).toContain('AI生成复习计划')

      const start = app.storeOf('StartReviewCard')
      start.states[2] = '三年级上'
      start.states[8] = {
        数学: [{ chapterId: 'u1', title: '分数的意义', order: 0, topics: [{ id: 't1', name: '分数的意义' }] }],
        语文: [{ chapterId: 'y1', title: '第一单元', order: 0, topics: [{ id: 'y-t1', name: '第一单元' }] }],
      }
      start.states[9] = { 数学: ['u1'], 语文: ['y1'] }
      start.states[10] = { 数学: 'tb1', 语文: '' }
      start.states[11] = {
        数学: { key: '数学|三年级上', status: 'ready', books: [{ textbook_id: 'tb1', dataset: 'ds', textbook_title: '数学三上', publisher: '人教版', edition: '1' }] },
        语文: { key: '语文|三年级上', status: 'ready', books: [] },
      }
      app.rerender()
      expect(html = app.rerender()).toContain('复习单元（1/1）')
      expect(html).not.toContain('数学单元')
      // Default is daily (no auto units); switching to midterm selects the first half of loaded units.
      const midtermRadio = app.hostElementsOf('input').find((element) => element.props.type === 'radio' && element.props.value === 'midterm')!
      ;(midtermRadio.props.onChange as () => void)()
      expect(start.states[9]).toMatchObject({ 数学: ['u1'] })
      start.states[3] = '2026-12-01'
      start.states[4] = '2026-12-10'
      app.rerender()
      const mathNameInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '数学计划名称')!
      expect(mathNameInput.props.value).toBe('20261201复习计划 001')
      ;(mathNameInput.props.onChange as (event: unknown) => void)({ target: { value: '数学期中冲刺' } })
      // Subject is required single-select: picking 语文 replaces 数学 instead of adding a second plan.
      const chineseCheckbox = app.hostElementsOf('input').find((element) => element.props.type === 'checkbox' && element.props.value === '语文')!
      ;(chineseCheckbox.props.onChange as () => void)()
      app.rerender()
      expect(start.states[1]).toEqual(['语文'])
      expect(start.states[9]).toMatchObject({ 语文: ['y1'] })
      expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '语文计划名称')!.props.value).toBe('20261201复习计划 001')
      expect(app.hostElementsOf('input').some((element) => element.props['aria-label'] === '数学计划名称')).toBe(false)
      const mathCheckbox = app.hostElementsOf('input').find((element) => element.props.type === 'checkbox' && element.props.value === '数学')!
      ;(mathCheckbox.props.onChange as () => void)()
      app.rerender()
      expect(start.states[1]).toEqual(['数学'])
      expect(app.hostElementsOf('input').find((element) => element.props['aria-label'] === '数学计划名称')!.props.value).toBe('数学期中冲刺')
      const generateButton = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('AI生成复习计划')))!
      expect(generateButton).toBeTruthy()
      ;(generateButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.filter((entry) => entry.url.includes('/review/progress') && entry.method === 'POST')).toHaveLength(1))
      await vi.waitFor(() => expect(requests.filter((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')).toHaveLength(1))
      const progressPosts = requests.filter((entry) => entry.url.includes('/review/progress') && entry.method === 'POST')
      const planPosts = requests.filter((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')
      expect(progressPosts.map((entry) => entry.body?.subject)).toEqual(['数学'])
      expect(progressPosts[0]!.body).toMatchObject({ gradeTerm: '三年级上', dates: { start: '2026-12-01', midterm: null, end: '2026-12-10' } })
      expect(Array.isArray(progressPosts[0]!.body?.units)).toBe(true)
      expect(progressPosts[0]!.body).not.toHaveProperty('textbook')
      expect(planPosts.map((entry) => entry.body?.kind)).toEqual(['midterm'])
      expect(planPosts.map((entry) => entry.body?.title)).toEqual(['数学期中冲刺'])
      expect(planPosts[0]!.body).toMatchObject({
        progressId: 'tp_math', startDate: '2026-12-01', endDate: '2026-12-10',
        dailyTasks: 3, dailyMinutes: 10, skipWeekdays: [0], materialIds: [], range: { unitIds: ['u1'] },
      })
      expect(planPosts[0]!.body).not.toHaveProperty('replanRemaining')
      // Starting AI generation immediately attaches the run collapsed at top-right, so the loading ring shows without opening Agent.
      await vi.waitFor(() => expect(app.store.getState().aiTask?.runId).toBe(generatedRun.id))
      expect(app.store.getState().aiTask?.collapsed).toBe(true)
      app.rerender()
      const topAgent = app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'Agent')!
      expect(String(topAgent.props.title)).toContain('Agent 正在处理')
      expect(app.hostElementsOf('span').some((element) => String(element.props.className || '').split(/\s+/).includes('kp-agent-blocks'))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('remembers the grade term, supports weekday dropdown multiselect, and names each plan', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    let savedPrefs: Record<string, unknown> = Object.assign({}, DEFAULT_PREFS_TEST, { reviewGradeTerm: '' })
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/preferences') && init?.method === 'PUT') {
        savedPrefs = Object.assign({}, savedPrefs, body)
        return { ok: true, status: 200, json: async () => ({ ok: true, data: savedPrefs }) }
      }
      if (url.endsWith('/preferences')) return { ok: true, status: 200, json: async () => ({ ok: true, data: savedPrefs }) }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    const mountEmptyReview = (app: ReturnType<typeof loadClient>) => {
      app.rootStore().states[1] = 'parent'
      app.rootStore().states[2] = Object.assign({}, savedPrefs)
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      return app.storeOf('StartReviewCard')
    }
    try {
      const app = loadClient()
      const start = mountEmptyReview(app)
      const gradeTrigger = () => app.hostElementsOf('button').find((el) => el.props['aria-label'] === '年级学期')!
      const gradeText = () => {
        const trigger = gradeTrigger()
        const span = (trigger.children as Array<{ props?: { className?: string }; children?: unknown[] }>).find((child) => child && child.props && String(child.props.className || '').includes('kp-dd-value'))
        return span ? (span.children || []).join('') : ''
      }
      expect(gradeText()).toBe('请选择年级学期')
      const weekdayTrigger = app.hostElementsOf('button').find((el) => el.props['aria-label'] === '跳过周几')!
      expect(app.rerender()).toContain('周日休息')
      ;(weekdayTrigger.props.onClick as () => void)()
      let html = app.rerender()
      const optionLabel = (el: { children?: unknown[] }) => {
        const span = (el.children || []).find((child) => child && typeof child === 'object' && (child as { type?: unknown }).type === 'span') as { children?: unknown[] } | undefined
        return span ? (span.children || []).join('') : ''
      }
      const options = app.hostElementsOf('button').filter((el) => el.props.role === 'option')
      expect(options.map(optionLabel)).toEqual(['周一', '周二', '周三', '周四', '周五', '周六', '周日'])
      expect(options.find((el) => optionLabel(el) === '周日')!.props['aria-selected']).toBe('true')
      const saturday = options.find((el) => optionLabel(el) === '周六')!
      ;(saturday.props.onClick as () => void)()
      html = app.rerender()
      expect(start.states[7]).toEqual([0, 6])
      expect(html).toContain('周六、周日休息')
      ;(app.hostElementsOf('button').find((el) => el.props['aria-label'] === '跳过周几')!.props.onClick as () => void)()
      app.rerender()

      const moreTrigger = app.hostElementsOf('button').find((el) => el.props['aria-label'] === '更多科目')!
      ;(moreTrigger.props.onClick as () => void)()
      app.rerender()
      const moreOptions = app.hostElementsOf('button').filter((el) => el.props.role === 'option')
      expect(moreOptions.map(optionLabel)).toEqual(['道德与法治'])
      ;(moreOptions[0]!.props.onClick as () => void)()
      app.rerender()
      expect(start.states[1]).toEqual(['道德与法治'])
      const moreTriggerAfter = app.hostElementsOf('button').find((el) => el.props['aria-label'] === '更多科目')!
      expect(JSON.stringify(moreTriggerAfter.children)).toContain('道德与法治')

      ;(gradeTrigger().props.onClick as () => void)()
      app.rerender()
      const gradeOptions = app.hostElementsOf('button').filter((el) => el.props.role === 'option')
      const gradeOption = gradeOptions.find((el) => optionLabel(el) === '二年级上')!
      expect(gradeOption).toBeTruthy()
      ;(gradeOption.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/preferences') && entry.method === 'PUT' && entry.body?.reviewGradeTerm === '二年级上')).toBe(true))
      expect(start.states[2]).toBe('二年级上')
      app.rerender()
      expect(gradeText()).toBe('二年级上')

      const second = loadClient()
      mountEmptyReview(second)
      const secondTrigger = second.hostElementsOf('button').find((el) => el.props['aria-label'] === '年级学期')!
      expect(JSON.stringify(secondTrigger.children)).toContain('二年级上')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not tie parsed teaching materials into the start card plan settings', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 2, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    const material = (id: string, title: string, subject: string) => ({
      id, title, subject, gradeTerm: '三年级上', kind: 'supplement', text: '', imageRefs: [], required: false, note: null,
      createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z',
      parsed: { version: 1, text: '', title, kind: 'supplement', summary: null, knowledgePoints: [], questions: [], parseRunId: null, status: 'parsed', parsedAt: '2026-12-29T00:00:00.000Z' },
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.rootStore().states[2] = Object.assign({}, DEFAULT_PREFS_TEST, { reviewGradeTerm: '三年级上' })
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 2, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = [material('m_math', '数学口算教辅', '数学'), material('m_cn', '语文阅读教辅', '语文')]
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      const html = app.rerender()
      expect(html).not.toContain('数学口算教辅')
      expect(html).not.toContain('语文阅读教辅')
      expect(html).not.toContain('教材和教辅')
      expect(html).not.toContain('上传教辅')
      expect(app.hostElementsOf('input').some((el) => el.props['aria-label'] === '数学口算教辅')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('disables AI生成复习计划 until dates are filled and at least one review unit is selected', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.rootStore().states[2] = Object.assign({}, DEFAULT_PREFS_TEST, { reviewGradeTerm: '三年级上' })
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const start = app.storeOf('StartReviewCard')
      start.states[2] = '三年级上'
      start.states[8] = {
        数学: ['u1', 'u2'].map((chapterId, order) => ({ chapterId, title: `单元${order + 1}`, order, topics: [] })),
      }
      start.states[9] = { 数学: ['u1'] }
      start.states[3] = ''
      start.states[4] = ''
      let html = app.rerender()
      const button = () => app.hostElementsOf('button').find((el) => el.children.some((child) => typeof child === 'string' && child.includes('AI生成复习计划')))!
      expect(button().props.disabled).toBe(true)
      expect(html).toContain('请填写开始和结束日期')
      start.states[3] = '2026-12-29'
      start.states[4] = '2027-01-05'
      start.states[9] = { 数学: [] }
      html = app.rerender()
      expect(button().props.disabled).toBe(true)
      expect(html).toContain('请为「数学」至少选 1 个复习单元')
      start.states[9] = { 数学: ['u1'] }
      app.rerender()
      expect(button().props.disabled).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('auto-selects review units by type without changing the date range', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const start = app.storeOf('StartReviewCard')
      start.states[2] = '三年级上'
      start.states[8] = {
        数学: ['u1', 'u2', 'u3', 'u4', 'u5'].map((chapterId, order) => ({ chapterId, title: `单元${order + 1}`, order, topics: [] })),
      }
      start.states[9] = { 数学: [] }
      app.rerender()
      const initialStart = start.states[3]
      const initialEnd = start.states[4]
      const clickKind = (kindValue: string) => {
        const radio = app.hostElementsOf('input').find((element) => element.props.type === 'radio' && element.props.value === kindValue)!
        ;(radio.props.onChange as () => void)()
        app.rerender()
      }
      clickKind('midterm')
      expect(start.states[9]).toEqual({ 数学: ['u1', 'u2', 'u3'] })
      expect(start.states[3]).toBe(initialStart)
      expect(start.states[4]).toBe(initialEnd)
      clickKind('final')
      expect(start.states[9]).toEqual({ 数学: ['u1', 'u2', 'u3', 'u4', 'u5'] })
      clickKind('daily')
      expect(start.states[9]).toEqual({ 数学: [] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows a parent consent for unreviewed bank questions and sends allowUnreviewedQuestions', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/review/progress') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'tp_unreviewed' } }) }
      if (url.includes('/review/plans') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, data: { planId: 'rp_unreviewed', plan: { id: 'rp_unreviewed', status: 'generating' }, aiStatus: 'running' } }) }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = []
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const start = app.storeOf('StartReviewCard')
      start.states[2] = '三年级上'
      start.states[3] = '2026-12-29'
      start.states[4] = '2027-01-10'
      start.states[8] = { 数学: [{ chapterId: 'u1', title: '表内乘法', order: 0, topics: [
        { id: 't_curated', name: '综合运用', questionCount: 4 },
        { id: 't_draft', name: '乘法口诀', questionCount: 4, caveat: 'inherited_draft' },
      ] }] }
      start.states[9] = { 数学: ['u1'] }
      let html = app.rerender()
      expect(html).toContain('允许使用待复核知识点的题库题（1 个）')
      expect(html).toContain('待复核知识点默认不出题：不勾选时可用题库题约 4 道，勾选后约 8 道。')
      const consent = app.hostElementsOf('input').find((el) => el.props['aria-label'] === '允许使用待复核知识点的题库题')!
      expect(consent).toBeTruthy()
      expect(consent.props.checked).toBe(false)
      ;(consent.props.onChange as (event: unknown) => void)({ target: { checked: true } })
      app.rerender()
      expect(app.hostElementsOf('input').find((el) => el.props['aria-label'] === '允许使用待复核知识点的题库题')!.props.checked).toBe(true)
      const generateButton = app.hostElementsOf('button').find((el) => el.children.some((child) => typeof child === 'string' && child.includes('AI生成复习计划')))!
      ;(generateButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.filter((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')).toHaveLength(1))
      const planPost = requests.find((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')!
      expect(planPost.body).toMatchObject({ kind: 'custom', title: '20261229复习计划 001', allowUnreviewedQuestions: true, range: { unitIds: ['u1'] } })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('omits the legacy cycle bar and edit-cycle action from the prefilled start state', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }))
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[3] = null
      review.states[4] = []
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      const html = app.rerender()
      expect(html).toContain('按这个周期开始复习')
      expect(html).not.toContain('当前复习周期')
      expect(html).not.toContain('待生成')
      expect(app.hostElementsOf('button').some((el) => el.children.includes('删除周期'))).toBe(false)
      expect(app.hostElementsOf('button').some((el) => el.children.some((child) => typeof child === 'string' && child.includes('修改周期')))).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps module review settings inside a single dialog and saves only review preference fields', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.endsWith('/preferences') && init?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: Object.assign({}, DEFAULT_PREFS_TEST, body) }) }
      }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] } }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [activeProgressForTest] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [activePlanForTest] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    try {
      const app = loadClient()
      const root = app.rootStore()
      root.states[1] = 'parent'
      root.states[2] = Object.assign({}, DEFAULT_PREFS_TEST)
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const settingsButton = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '复习设置')!
      expect(settingsButton).toBeTruthy()
      ;(settingsButton.props.onClick as () => void)()
      let html = app.rerender()
      expect(html).toContain('当前复习周期')
      expect(html).toContain('以后新计划的默认节奏')
      expect(html).toContain('参与方式')
      expect(html).toContain('暂停复习的学科')
      expect(app.hostElementsOf('div').filter((element) => element.props.role === 'dialog')).toHaveLength(1)
      const openCycle = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('修改周期')))!
      ;(openCycle.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('返回复习设置')
      expect(html).not.toContain('期中日期')
      expect(html).toContain('计划最长支持 60 天')
      expect(app.hostElementsOf('div').filter((element) => element.props.role === 'dialog')).toHaveLength(1)
      const back = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '返回复习设置')!
      ;(back.props.onClick as () => void)()
      app.rerender()
      const plus = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '增加每天默认题量')!
      ;(plus.props.onClick as () => void)()
      app.rerender()
      const save = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('保存复习设置')))!
      ;(save.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/preferences') && entry.method === 'PUT')).toBe(true))
      const prefPut = requests.find((entry) => entry.url.endsWith('/preferences') && entry.method === 'PUT')!
      expect(prefPut.body).toEqual({ reviewPlanSize: 4, reviewPlanMinutes: 10, reviewAutonomy: 'auto', reviewPausedSubjects: [] })
      expect(prefPut.body).not.toHaveProperty('confirmBeforeImport')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('hides the cycle bar on today and plans once a plan exists', () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }))
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      const todayData = { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [{ id: 'pi_1', tier: 'core', taskKind: 'practice', topicName: '分数的意义', state: 'pending', questions: [] }] }
      review.states[0] = 'today'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).toContain('分数的意义')
      expect(html).not.toContain('当前复习周期')
      expect(app.hostElementsOf('button').some((el) => el.children.includes('修改'))).toBe(false)

      review.states[0] = 'plans'
      html = app.rerender()
      expect(html).toContain('计划')
      expect(html).toContain('创建复习计划')
      expect(html).not.toContain('当前复习周期')
      expect(app.hostElementsOf('button').some((el) => el.children.includes('修改周期'))).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows 当前计划 with create action and keeps a single 修改计划 entry in plan detail', () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }))
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      const customPlan = Object.assign({}, activePlanForTest, { kind: 'custom', title: '20261230复习计划 001' })
      const dailyProgress = Object.assign({}, activeProgressForTest, { dates: { start: '2026-12-30', midterm: null, end: '2027-01-31' } })
      review.states[0] = 'plans'
      review.states[1] = { date: '2026-12-30', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = [customPlan]
      review.states[5] = null
      review.states[6] = null
      review.states[7] = []
      review.states[10] = [dailyProgress]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).not.toContain('当前复习周期')
      expect(html).not.toContain('专项训练')
      expect(html).toContain('当前计划')
      expect(html).toContain('创建复习计划')
      expect(html).not.toContain('修改周期')

      review.states[5] = customPlan
      review.states[6] = customPlan.id
      html = app.rerender()
      expect(html).toContain('修改计划')
      expect(html).toContain('返回计划')
      const editButtons = app.hostElementsOf('button').filter((el) => el.children.some((child) => typeof child === 'string' && child.includes('修改')))
      expect(editButtons).toHaveLength(1)
      expect(editButtons[0]!.children).toContain('修改计划')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders the review execution heatmap on 计划 and records task starts when opening a task', async () => {
    const isoOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const kindsOf = (date: string) => date === '2026-12-30'
      ? { login: 1, task_start: 2, answer: 1, print: 2 }
      : (date === '2026-12-29' ? { login: 1, task_start: 1, answer: 1, print: 1 } : { login: 0, task_start: 0, answer: 0, print: 0 })
    const heatDays = Array.from({ length: 14 }, (_, index) => {
      const date = isoOf(new Date(2026, 11, 21 + index))
      const kinds = kindsOf(date)
      const count = kinds.login + kinds.task_start + kinds.answer + kinds.print
      return { date, count, level: count >= 5 ? 3 : (count >= 3 ? 2 : (count > 0 ? 1 : 0)), kinds }
    })
    const activity = {
      weeks: 2, today: '2026-12-30', startDate: '2026-12-21', endDate: '2027-01-03', rangeLabel: '近 2 周',
      totalCount: 10, activeDays: 2, todayCount: 6, currentStreak: 2, longestStreak: 2,
      kindTotals: { login: 2, task_start: 3, answer: 2, print: 3 }, days: heatDays,
    }
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/review/activity') && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ ok: true, data: { recorded: true, activity: { id: 'ract_1' } } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'plans'
      review.states[2] = false
      review.states[4] = []
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      review.states[35] = activity
      let html = app.rerender()
      expect(html).toContain('计划')
      expect(html).not.toContain('计划与周期')
      expect(html).toContain('复习执行热力图')
      expect(html).toContain('连续执行')
      expect(html).toContain('12月30日 · 周三')
      expect(html).toContain('共执行 6 次')
      const cellButton = (date: string) => app.hostElementsOf('button').find((el) => String(el.props['aria-label'] || '').includes(date) && String(el.props.className || '').includes('kp-activity-cell'))!
      expect(cellButton('12月30日').props['aria-label']).toContain('执行 6 次')
      ;(cellButton('12月29日').props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('12月29日 · 周二')
      expect(html).toContain('共执行 4 次')
      expect(cellButton('12月29日').props['aria-pressed']).toBe('true')

      review.states[0] = 'today'
      const todayData = {
        date: '2026-12-30', badgeCount: 1, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
        activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [],
        items: [{
          id: 'pi_1', planId: 'rp_1', planTitle: '计划 A', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't1', topicName: '笔算减法', taskKind: 'practice', tier: 'core',
          mode: 'solo', reason: '练笔算', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'bank', questionId: 'q1', stem: '36 - 18 = ?', answer: '18', solution: '', knowledgePointIds: [] }],
        }],
      }
      review.states[1] = todayData
      review.states[3] = null
      review.states[4] = [activePlanForTest]
      review.states[10] = [activeProgressForTest]
      review.states[13] = null
      app.rerender()
      const card = app.hostElementsOf('article').find((el) => String(el.props.className || '').includes('task-card'))!
      ;(card.props.onClick as (event?: unknown) => void)(undefined)
      await vi.waitFor(() => expect(requests.some((entry) => entry.method === 'POST' && entry.url.includes('/review/activity'))).toBe(true))
      const startPost = requests.find((entry) => entry.method === 'POST' && entry.url.includes('/review/activity'))!
      expect(startPost.url).toContain('role=parent')
      expect(startPost.body).toEqual({ kind: 'task_start', planId: 'rp_1', planItemId: 'pi_1' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('lets today enter print selection mode with select all / invert and starts the exam typeset pipeline', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/ai/exam-typeset/runs') && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ ok: true, data: { run: { id: 'airun_today_print', feature: 'exam-typeset', title: body?.title, status: 'queued' } } }) }
      }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: todayData }) }
      if (url.includes('/review/progress')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/plans')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      if (url.includes('/review/materials')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }
    })
    const todayData = {
      date: '2026-12-30', badgeCount: 2, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
      activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [],
      items: [
        {
          id: 'pi_1', planId: 'rp_1', planTitle: '20261230复习计划 001', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't1', topicName: '笔算减法', taskKind: 'practice', tier: 'core',
          mode: 'solo', reason: '接着摸底笔算减法', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'bank', questionId: 'q1', stem: '笔算：36 - 18 = ?', answer: '18', solution: '退一当十', knowledgePointIds: [] }],
        },
        {
          id: 'pi_2', planId: 'rp_1', planTitle: '20261230复习计划 001', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't2', topicName: '乘法的初步认识', taskKind: 'practice', tier: 'bonus',
          mode: 'solo', reason: '认识乘法', reasonCodes: [], estMinutes: 3, state: 'done', result: 'correct',
          questions: [{
            refKind: 'material', materialId: 'm1', materialQuestionId: 'mq1', stem: '3 × 4 等于多少？',
            choices: [{ key: 'A', text: '7' }, { key: 'B', text: '12' }], answer: 'B', solution: '三四十二', knowledgePointIds: [],
          }],
        },
      ],
    }
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).not.toContain('今日操作')
      const buttons = () => app.hostElementsOf('button')
      const buttonHasText = (text: string) => buttons().find((element) => element.children.some((child) => typeof child === 'string' && child.includes(text)))
      ;(buttonHasText('打印练习')!.props.onClick as () => void)()
      html = app.rerender()
      expect(html).not.toContain('选择要打印的题目')
      expect(html).toContain('全选')
      expect(html).toContain('反选')
      let checkboxes = app.hostElementsOf('input').filter((element) => element.props.type === 'checkbox')
      expect(checkboxes).toHaveLength(2)
      expect(checkboxes.every((element) => element.props.checked === true)).toBe(true)
      expect(buttonHasText('打印（2 道）')).toBeTruthy()

      ;(buttonHasText('反选')!.props.onClick as () => void)()
      app.rerender()
      checkboxes = app.hostElementsOf('input').filter((element) => element.props.type === 'checkbox')
      expect(checkboxes.every((element) => element.props.checked === false)).toBe(true)
      expect(buttonHasText('打印（0 道）')!.props.disabled).toBe(true)

      ;(buttonHasText('全选')!.props.onClick as () => void)()
      app.rerender()
      const secondCheckbox = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '选择练习：乘法的初步认识')!
      ;(secondCheckbox.props.onChange as () => void)()
      app.rerender()
      ;(buttonHasText('打印（1 道）')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.includes('/ai/exam-typeset/runs') && entry.method === 'POST')).toBe(true))
      const post = requests.find((entry) => entry.url.includes('/ai/exam-typeset/runs') && entry.method === 'POST')!
      expect(post.url).toContain('role=parent')
      expect(post.body?.title).toBe('今日练习 · 2026-12-30')
      expect(post.body?.questions).toEqual([{
        id: 'pi_1::0', stem: '笔算：36 - 18 = ?', choices: [], answer: '18', solution: '退一当十',
        subject: '数学', gradeTerm: '二年级上', topicName: '笔算减法',
      }])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('scopes today print selection to the active today filters after entering print mode', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/ai/exam-typeset/runs') && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ ok: true, data: { run: { id: 'airun_today_filtered_print', feature: 'exam-typeset', title: body?.title, status: 'queued' } } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
    })
    const todayData = {
      date: '2026-12-30', badgeCount: 2, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
      activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [],
      items: [
        {
          id: 'pi_1', planId: 'rp_1', planTitle: '20261230复习计划 001', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't1', topicName: '笔算减法', taskKind: 'practice', tier: 'core',
          mode: 'solo', reason: '接着摸底', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'bank', questionId: 'q1', stem: '笔算：36 - 18 = ?', answer: '18', solution: '退一当十', knowledgePointIds: [] }],
        },
        {
          id: 'pi_2', planId: 'rp_1', planTitle: '20261230复习计划 001', planKind: 'final', subject: '英语', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't2', topicName: '单词认读', taskKind: 'practice', tier: 'bonus',
          mode: 'solo', reason: '巩固单词', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'material', materialId: 'm1', materialQuestionId: 'mq1', stem: '选出 apple 的中文意思', choices: [{ key: 'A', text: '苹果' }], answer: 'A', solution: '', knowledgePointIds: [] }],
        },
      ],
    }
    const textOf = (node: unknown): string => {
      if (typeof node === 'string') return node
      if (Array.isArray(node)) return node.map(textOf).join('')
      if (!node || typeof node !== 'object') return ''
      return textOf((node as FakeElement).children || [])
    }
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const buttonHasText = (text: string) => app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes(text)))
      ;(buttonHasText('打印练习')!.props.onClick as () => void)()
      app.rerender()
      expect(buttonHasText('打印（2 道）')).toBeTruthy()
      const subjectTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '学科')!
      ;(subjectTrigger.props.onClick as () => void)()
      app.rerender()
      const mathOption = app.hostElementsOf('button').filter((element) => element.props.role === 'option' && textOf(element.children) === '数学')[0]!
      ;(mathOption.props.onClick as () => void)()
      let html = app.rerender()
      expect(html).toContain('筛选出 1 / 2 项')
      expect(html).toContain('打印（1 道）')
      ;(buttonHasText('打印（1 道）')!.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.includes('/ai/exam-typeset/runs') && entry.method === 'POST')).toBe(true))
      const post = requests.find((entry) => entry.url.includes('/ai/exam-typeset/runs') && entry.method === 'POST')!
      expect(post.body?.questions).toEqual([{
        id: 'pi_1::0', stem: '笔算：36 - 18 = ?', choices: [], answer: '18', solution: '退一当十',
        subject: '数学', gradeTerm: '二年级上', topicName: '笔算减法',
      }])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('filters today tasks like the notebook filter bar across subject, plan, kind, tier, state, source and topic', () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }))
    const todayData = {
      date: '2026-12-30', badgeCount: 2, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
      activePlanCount: 2, progressCount: 2, materialCount: 0, role: 'parent', plans: [], generatingPlans: [],
      items: [
        {
          id: 'pi_1', planId: 'rp_1', planTitle: '计划 A', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't1', topicName: '笔算减法', taskKind: 'practice', tier: 'core',
          mode: 'solo', reason: '练笔算', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'bank', questionId: 'q1', stem: '36 - 18 = ?', answer: '18', solution: '', knowledgePointIds: [] }],
        },
        {
          id: 'pi_2', planId: 'rp_1', planTitle: '计划 A', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't2', topicName: '乘法', taskKind: 'practice', tier: 'bonus',
          mode: 'solo', reason: '加餐', reasonCodes: [], estMinutes: 3, state: 'done', result: 'correct',
          questions: [{ refKind: 'material', materialId: 'm1', materialQuestionId: 'mq1', stem: '3 × 4 = ?', answer: '12', solution: '', knowledgePointIds: [] }],
        },
        {
          id: 'pi_3', planId: 'rp_2', planTitle: '计划 B', planKind: 'custom', subject: '语文', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't3', topicName: '古诗背诵', taskKind: 'check', tier: 'core',
          mode: 'solo', reason: '复测', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'mistake', mistakeId: 'mis_1', stem: '背诵《静夜思》', answer: '床前明月光', solution: '', knowledgePointIds: [] }],
        },
      ],
    }
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      app.rerender()
      const textOf = (node: unknown): string => {
        if (typeof node === 'string') return node
        if (Array.isArray(node)) return node.map(textOf).join('')
        if (!node || typeof node !== 'object') return ''
        return textOf((node as FakeElement).children || [])
      }
      let html = app.rerender()
      expect(html).toContain('今日共 3 项')
      expect(app.hostElementsOf('section').some((el) => el.props['aria-label'] === '筛选今日题目')).toBe(true)
      for (const label of ['学科', '复习计划', '复习类型', '分层', '状态', '题目来源', '知识点']) {
        expect(html).toContain(label)
      }
      const trigger = (label: string) => app.hostElementsOf('button').find((el) => el.props['aria-label'] === label)!
      ;(trigger('学科').props.onClick as () => void)()
      app.rerender()
      const subjectOption = app.hostElementsOf('button').filter((el) => el.props.role === 'option' && textOf(el.children) === '语文')[0]!
      ;(subjectOption.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('筛选出 1 / 3 项')
      expect(html).toContain('古诗背诵')
      expect(html).not.toContain('笔算减法')
      const subjectOptions = app.hostElementsOf('button').filter((el) => el.props.role === 'option').map((el) => textOf(el.children))
      expect(subjectOptions).toEqual(['全部', '数学', '语文'])
      const clear = () => app.hostElementsOf('button').find((el) => el.children.includes('清空筛选'))!
      ;(clear().props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('今日共 3 项')
      expect(html).toContain('笔算减法')

      ;(trigger('题目来源').props.onClick as () => void)()
      app.rerender()
      const sourceOption = app.hostElementsOf('button').filter((el) => el.props.role === 'option' && textOf(el.children) === '教辅材料')[0]!
      ;(sourceOption.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('筛选出 1 / 3 项')
      expect(html).toContain('乘法')
      expect(html).not.toContain('古诗背诵')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens task details from the card, moves skip into details, and lets parents reveal answers', () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }))
    const todayData = {
      date: '2026-12-30', badgeCount: 1, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false,
      activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [],
      items: [
        {
          id: 'pi_1', planId: 'rp_1', planTitle: '计划 A', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't1', topicName: '笔算减法', taskKind: 'practice', tier: 'core',
          mode: 'solo', reason: '练笔算', reasonCodes: [], estMinutes: 3, state: 'pending', result: null,
          questions: [{ refKind: 'bank', questionId: 'q1', stem: '36 - 18 = ?', answer: '18', solution: '退一当十', knowledgePointIds: [] }],
        },
        {
          id: 'pi_2', planId: 'rp_1', planTitle: '计划 A', planKind: 'final', subject: '数学', gradeTerm: '二年级上',
          planEndDate: '2027-01-10', daysLeft: 10, topicId: 't2', topicName: '乘法', taskKind: 'practice', tier: 'bonus',
          mode: 'solo', reason: '加餐', reasonCodes: [], estMinutes: 3, state: 'done', result: 'correct',
          questions: [{ refKind: 'bank', questionId: 'q2', stem: '3 × 4 = ?', answer: '12', solution: '三四十二', knowledgePointIds: [] }],
        },
      ],
    }
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'today'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).not.toContain('今天先跳过')
      expect(html).toContain('做对了')
      expect(app.hostElementsOf('article').some((el) => String(el.props.className || '').includes('task-card-compact'))).toBe(true)
      const cards = () => app.hostElementsOf('article').filter((el) => String(el.props.className || '').includes('task-card'))
      expect(cards()).toHaveLength(2)
      ;(cards()[0]!.props.onClick as (event?: unknown) => void)(undefined)
      html = app.rerender()
      expect(html).toContain('返回')
      expect(html).toContain('查看答案')
      expect(html).toContain('今天先跳过')
      expect(html).not.toContain('先回去')
      expect(html).not.toContain('回到今天')
      expect(html).not.toContain('参考答案：')
      const buttons = () => app.hostElementsOf('button')
      const buttonHasText = (text: string) => buttons().find((el) => el.children.some((child) => typeof child === 'string' && child.includes(text)))
      ;(buttonHasText('查看答案')!.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('参考答案：')
      expect(html).toContain('退一当十')
      ;(buttonHasText('收起答案')!.props.onClick as () => void)()
      ;(buttonHasText('返回')!.props.onClick as () => void)()
      app.rerender()
      ;(cards()[1]!.props.onClick as (event?: unknown) => void)(undefined)
      html = app.rerender()
      expect(html).toContain('查看答案')
      expect(html).not.toContain('提交答案')
      expect(html).not.toContain('今天先跳过')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('creates a review plan from the plans page in a modal matching the fresh Today setup', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const todayData = { date: '2026-12-22', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/curriculum/study-outline')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { books: [{ textbook_id: 'tb_math', dataset: 'ds', textbook_title: '数学三上', nodes: [{ chapter_id: 'u1', title: '单元1', page_start: 1, page_end: 8, topics: [] }] }] } }) }
      if (url.includes('/review/progress') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'tp_new', progress: { id: 'tp_new' } } }) }
      if (url.includes('/review/plans') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, data: { planId: 'rp_new', plan: { id: 'rp_new', status: 'generating' }, aiStatus: 'running' } }) }
      if (url.includes('/review/today')) return { ok: true, status: 200, json: async () => ({ ok: true, data: todayData }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'plans'
      review.states[1] = todayData
      review.states[2] = false
      review.states[4] = [activePlanForTest]
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).not.toContain('新增学科计划')
      expect(html).not.toContain('新建专项计划')
      expect(html).not.toContain('已结束')
      const createButton = app.hostElementsOf('button').find((el) => el.children.some((child) => typeof child === 'string' && child.includes('创建复习计划')))!
      expect(createButton).toBeTruthy()
      ;(createButton.props.onClick as () => void)()
      html = app.rerender()
      expect(app.hostElementsOf('div').filter((el) => el.props.role === 'dialog')).toHaveLength(1)
      expect(html).toContain('创建复习计划')
      expect(html).not.toContain('计划名称')
      expect(app.hostElementsOf('input').some((el) => el.props['aria-label'] === '数学计划名称')).toBe(true)
      expect(html).toContain('复习类型')
      expect(html).toContain('日常巩固')
      expect(html).toContain('日期范围')
      expect(html).toContain('每天节奏')
      expect(html).toContain('复习单元')
      expect(html).toContain('AI生成复习计划')
      const start = app.storeOf('StartReviewCard')
      start.states[2] = '三年级上'
      start.states[8] = { 数学: [{ chapterId: 'u1', title: '单元1', order: 0, topics: [] }] }
      start.states[9] = { 数学: ['u1'] }
      start.states[3] = '2026-12-22'
      start.states[4] = '2027-01-05'
      app.rerender()
      const submit = app.hostElementsOf('button').find((el) => el.children.some((child) => typeof child === 'string' && child.includes('AI生成复习计划')))!
      expect(submit.props.disabled).toBe(false)
      ;(submit.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')).toBe(true))
      const progressPost = requests.find((entry) => entry.url.includes('/review/progress') && entry.method === 'POST')!
      const planPost = requests.find((entry) => entry.url.includes('/review/plans') && entry.method === 'POST')!
      expect(progressPost.body).toMatchObject({ subject: '数学', gradeTerm: '三年级上' })
      expect(planPost.body).toMatchObject({ kind: 'custom', title: '20261222复习计划 001', skipWeekdays: [0], materialIds: [] })
      await vi.waitFor(() => {
        app.rerender()
        expect(app.hostElementsOf('div').filter((el) => el.props.role === 'dialog')).toHaveLength(0)
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders plan detail calendar rest days and replans without the replanRemaining bypass', async () => {
    const requests: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = []
    const planDetail = Object.assign({}, activePlanForTest, {
      startDate: '2020-01-01', endDate: '2030-12-31',
      sprints: [{ date: new Date().toISOString().slice(0, 10), items: [{ id: 'pi_1', tier: 'focus', taskKind: 'practice', topicName: '分数的意义', state: 'pending', reason: '今天先稳一稳', estMinutes: 5, questions: [] }] }],
    })
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      requests.push({ url, method: init?.method, body })
      if (url.includes('/replan')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { plan: Object.assign({}, planDetail, { replanRemaining: 2 }), aiStatus: 'none' } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { plan: planDetail } }) }
    })
    try {
      const app = loadClient()
      app.rootStore().states[1] = 'parent'
      app.store.navigate('review')
      app.rerender()
      const review = app.storeOf('ReviewView')
      review.states[0] = 'plans'
      review.states[1] = { date: new Date().toISOString().slice(0, 10), badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 1, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] }
      review.states[2] = false
      review.states[4] = [planDetail]
      review.states[5] = planDetail
      review.states[6] = 'rp_1'
      review.states[7] = []
      review.states[10] = [activeProgressForTest]
      review.states[11] = true
      review.states[12] = true
      let html = app.rerender()
      expect(html).toContain('返回计划')
      expect(html).toContain('修改计划')
      expect(html).toContain('从明天起重排')
      expect(html).toContain('休')
      const replanButton = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('从明天起重排')))!
      ;(replanButton.props.onClick as () => void)()
      html = app.rerender()
      expect(html).toContain('只重排明天起的题，今天不变')
      const confirm = app.hostElementsOf('button').find((element) => element.children.some((child) => typeof child === 'string' && child.includes('确认重排')))!
      ;(confirm.props.onClick as () => void)()
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.includes('/replan'))).toBe(true))
      const replanReq = requests.find((entry) => entry.url.includes('/replan'))!
      expect(replanReq.method).toBe('POST')
      expect(replanReq.body).toEqual({})
      expect(requests.every((entry) => JSON.stringify(entry.body || {}).indexOf('replanRemaining') < 0)).toBe(true)
      app.rootStore().states[1] = 'student'
      html = app.rerender()
      expect(html).not.toContain('修改计划')
      expect(html).not.toContain('计划依据')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders structured result cards for topics, explanation, mastery, and solution without deliverable wording', () => {
    const cases: Array<{ run: Record<string, unknown>; expected: string[] }> = [
      {
        run: makeFeatureRun('topics', '知识点判断', {
          summary: '已更新知识点',
          topicJudgement: {
            canonicalTopicIds: ['@author/project:raw_1'], customKnowledgePoints: ['去括号'],
            prerequisiteIds: ['@author/project:raw_0'], rationale: '本题考查一元一次方程，移项是直接先修。',
          },
        }),
        expected: ['知识点判断结果', '直接关联知识点（1）', '先修知识点（1）', '去括号', '移项是直接先修'],
      },
      {
        run: makeFeatureRun('topic-explain', '先修讲解', {
          summary: '已生成先修讲解',
          explanation: {
            markdown: '## 先补哪一节\n先复习移项，再解方程。',
            citedTopicIds: ['@author/project:raw_1'], followUps: ['先复习移项'],
          },
        }),
        expected: ['先修讲解', '先复习移项', '参考课标知识点', '下一步可以这样练'],
      },
      {
        run: makeFeatureRun('mastery', '掌握度评估', {
          summary: '已评估掌握度约为 64%',
          mastery: { masteryProb: 64, confidence: 0.7, reason: '练习有对有错，需要继续巩固。' },
        }),
        expected: ['掌握度评估结果', 'AI 评估', '64', '置信度 70%', '需要继续巩固', '间隔复习排期保持不变'],
      },
      {
        run: makeFeatureRun('solution', '重新生成解答', {
          summary: '已重新生成参考答案与解析',
          regeneratedSolution: { answer: '63', solution: '先算 $6+7=13$，再算 $30+20+13=63$。' },
        }),
        expected: ['重新生成的解答', '参考答案', '63', '分步解析', '已覆盖写入'],
      },
    ]
    for (const entry of cases) {
      const app = loadClient()
      app.store.patch({ aiTask: { runId: entry.run.id, initialRun: entry.run, collapsed: false }, aiHubOpen: false })
      const html = app.rerender()
      for (const text of entry.expected) expect(html).toContain(text)
      const titleEl = app.hostElementsOf('h2').find((el) => String(el.props.className || '').includes('kp-ai-drawer-title'))
      expect(titleEl).toBeTruthy()
      expect(titleEl!.props.title).toBe('测试')
      const titleText = Array.isArray(titleEl!.children) ? titleEl!.children.join('') : String(titleEl!.children || '')
      expect(titleText).toBe('测试')
      expect(html).not.toContain('交付产物')
      expect(html).not.toContain('个文件已校验')
      expect(html).not.toContain('下载 Word')
    }
  })
})
