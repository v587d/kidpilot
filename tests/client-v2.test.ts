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
    get(name: string) { return name === 'uiWorkspace' ? options.workspace : undefined },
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
  it('notebook keeps only 录入错题 / 导出试卷 and hands selected filtered mistakes to an AI A4 typesetting session', () => {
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
    expect(html).toContain('交给AI排版试卷')
    expect(html).toContain('取消')
    expect(buttonHasText('导出试卷')).toBeUndefined()
    expect(buttonHasText('录入错题')).toBeUndefined()
    expect(headActionLabels()).toEqual(['交给AI排版试卷', '取消'])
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
    ;(buttonHasText('交给AI排版试卷')!.props.onClick as () => void)()
    app.rerender()
    expect(notebook.states[3]).toBe(false)
    expect(notebook.states[4]).toEqual([])
    expect(sessionCalls).toHaveLength(1)
    expect(sessionCalls[0]![0]).toBeUndefined()
    const sessionOptions = sessionCalls[0]![1] as { prompt: string; whenDraftExists: string }
    expect(sessionOptions.whenDraftExists).toBe('append')
    expect(sessionOptions.prompt).toContain('1 道错题')
    expect(sessionOptions.prompt).toContain(first.stem)
    expect(sessionOptions.prompt).not.toContain(second.stem)
    expect(sessionOptions.prompt).not.toContain(third.stem)
    expect(sessionOptions.prompt).toContain('参考答案：x=3')
    expect(sessionOptions.prompt).toContain('exam-paper-typesetter')
    expect(sessionOptions.prompt).toContain('.docx')
    expect(sessionOptions.prompt).toContain('A4 打印格式')
    expect(sessionOptions.prompt).toContain('不要用 Markdown')
    expect(sessionOptions.prompt).toContain('#000000')
    expect(sessionOptions.prompt).toContain('不要使用灰色')
    expect(sessionOptions.prompt).toContain('一半题目在这一页、另一半在下一页')
    expect(sessionOptions.prompt).toContain('短ID：A7k2Pq')
    expect(sessionOptions.prompt).toContain('年级学期「七年级上」')
    expect(sessionOptions.prompt).toContain('不要安装 Python')
    expect(sessionOptions.prompt).not.toContain('@page { size: A4')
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
    const variant = app.storeOf('VariantModal')
    variant.states[0] = detail
    variant.states[2] = '变式题 $x+1=2$'
    variant.states[3] = 'x=1'
    variant.states[10] = false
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
})
