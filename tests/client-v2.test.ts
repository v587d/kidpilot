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
    expect(html).toContain('方便在错题本中筛选本题。')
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
    review.states[0] = { dueCount: 1, items: [item] }
    review.states[1] = false
    html = app.rerender()
    expect(html).toContain('今日待复习 1 道')
    expect(html).toContain('开始复习')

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
    root.states[7] = { type: 'tutor', item }
    app.rerender()
    const tutor = app.storeOf('TutorModal')
    tutor.states[0] = 'sess_1'
    tutor.states[1] = { tutorPhase: 'hint_2', attemptCount: 1, maxAttempts: 3, promptHints: ['先移项', '再合并同类项'], unlockedSolution: false }
    tutor.states[2] = false
    html = app.rerender()
    expect(html).toContain('第 2 步线索')
    expect(html).toContain('答案与完整解析暂时收起')
    expect(html).not.toContain('hint_2')
    tutor.states[1] = { tutorPhase: 'done', attemptCount: 2, maxAttempts: 3, promptHints: [], unlockedSolution: true, standardAnswer: 'x=3', fullSolution: '2x=6' }
    expect(app.rerender()).toContain('你独立答对了')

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
    expect(html).toContain('放入错题本（当前题）')
    expect(html).not.toContain('批量放入错题本')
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
    expect(html).toContain('滚轮缩放 · 拖拽平移 · 双击切换 · Esc 关闭')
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
    expect(html).toContain('错题本管理')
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
    expect(imgTransform()).toBe('translate3d(0px, 0px, 0) scale(1)')
    clickButton('放大') // 125% again
    ;(stageProps().onPointerDown as (event: unknown) => void)(pointerEvent({ pointerId: 8 }))
    app.rerender()
    expect(String(stageProps().className)).toContain('is-panning')
    ;(stageProps().onLostPointerCapture as (event: unknown) => void)(pointerEvent({ pointerId: 8 }))
    app.rerender()
    expect(String(stageProps().className)).not.toContain('is-panning')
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

    app.storeOf('ImportModal').states[13] = false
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
    expect(app.hostElementsOf('section').filter((element) => String(element.props.className || '').split(' ')[0] === 'kp-settings-card')).toHaveLength(4)
    expect(html).toContain('判重与掌握')
    expect(html).toContain('本地优先')
    expect(html).not.toContain('仅对 KidPilot 生效')
    const modelSelect = app.hostElementsOf('button').find((element) => element.props['aria-label'] === 'KidPilot AI 模型')
    expect(modelSelect).toBeTruthy()
    expect(String(modelSelect!.props.className)).toContain('kp-dd-trigger')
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
    const savedPrefs = { confirmBeforeImport: false, dedupThreshold: 0.85, masteryThreshold: 70, enableSvgAnimation: true, enableGeoGebra: false, paperTierLabels: ['基础', '冲刺'] }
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

      const nameInput = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '新错题本名称')!
      ;(nameInput.props.onChange as (event: unknown) => void)({ target: { value: ' 英语拓展 ' } })
      expect(app.rerender()).toContain('预览：英语拓展')
      const nameInputAfter = app.hostElementsOf('input').find((element) => element.props['aria-label'] === '新错题本名称')!
      ;(nameInputAfter.props.onKeyDown as (event: unknown) => void)({ key: 'Enter', preventDefault() {} })
      await vi.waitFor(() => expect(requests.some((entry) => entry.url.endsWith('/notebooks') && entry.method === 'POST')).toBe(true))
      const createReq = requests.find((entry) => entry.url.endsWith('/notebooks'))!
      expect(createReq.body).toEqual({ name: '英语拓展', subject: 'math', stage: '上海五四制' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      app.rerender()

      const switchButton = app.hostElementsOf('button').find((element) => element.props.role === 'switch' && element.props['aria-label'] === '导入前人工确认')!
      ;(switchButton.props.onClick as () => void)()
      app.rerender()
      const saveButton = app.hostElementsOf('button').find((element) => String(element.props.className || '').includes('kp-settings-save-btn'))!
      ;(saveButton.props.onClick as () => void)()
      await vi.waitFor(() => expect(app.rootStore().states[8]).toBe(false))
      const saveReq = requests.find((entry) => entry.url.endsWith('/preferences') && entry.method === 'PUT')!
      expect(saveReq.body).toMatchObject({ confirmBeforeImport: false, paperTierLabels: ['基础', '提高', '其他'] })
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
      expect(html).toContain('错题排版 · 1 道题')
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
      expect(html).toContain('举一反三 · 一元一次方程')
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
      expect(activeHtml).toContain('举一反三 · 一元一次方程')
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
