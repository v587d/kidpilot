import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface FakeElement {
  type: unknown
  props: Record<string, unknown>
  children: unknown[]
}

interface HookStore {
  cursor: number
  states: unknown[]
}

function loadClient() {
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
  let capturedMain: ((props: Record<string, unknown>) => unknown) | null = null
  const ctx = {
    effect(callback: () => unknown) { try { callback() } catch { /* no DOM */ } },
    get() { return undefined },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(options: { name: string }, component: (props: Record<string, unknown>) => unknown) {
        if (options.name === 'main') capturedMain = component
        return () => {}
      },
    },
    logger: { info() {} },
  }
  const module = { exports: {} as Record<string, unknown> }
  new Function('require', 'exports', 'module', source)(
    (id: string) => {
      if (id === 'react') return React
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
  const rerender = () => {
    hostElements = []
    return render({ type: capturedMain, props: {}, children: [] }, '/')
  }
  const storeOf = (name: string) => {
    const key = [...stores.keys()].find((entry) => entry.endsWith(`:${name}`))
    if (!key) throw new Error(`component store not found: ${name}`)
    return stores.get(key)!
  }
  const hostElementsOf = (tag: string) => hostElements.filter((element) => element.type === tag)
  rerender()
  return { render, rerender, rootStore, storeOf, hostElementsOf }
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
  items: [{ mistakeId: 'mis_1', shortId: 'A7k2Pq', order: 0, stem: item.stem, answer: 'x=3', solution: '移项', questionType: 'fill', blankHeightPx: null, attempts: [{ ts: now, result: 'wrong' }] }],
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
  it('renders all six views and key modals with realistic data and friendly labels', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 1, dueCount: 1, masteredCount: 1, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }

    root.states[0] = 'notebook'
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
    expect(html).toContain('全部标签')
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

    root.states[0] = 'detail'
    root.states[1] = 'parent'
    root.states[10] = 'mis_1'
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
    expect(html).toContain('手动关联知识点')
    expect(html).toContain('AI 判断知识点')
    expect(html).not.toContain('手动关联先修知识点')
    expect(html).not.toContain('AI 判断知识点与先修')
    expect(html).toContain('直接关联知识点（1）')
    expect(html).toContain('先修知识点（1）')
    expect(html).toContain('自定义知识点（0）')
    expect(html).not.toContain('移除知识点')
    expect(html).not.toContain('移除先修知识点')
    expect(html).toContain('筛选标签')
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
    expect(html).toContain('取消不会保存这次的勾选；保存后会替换这道题当前的三类知识点。')
    detailView.states[9] = false
    detailView.states[13] = []
    detailView.states[17] = []
    detailView.states[20] = []
    detailView.states[22] = []
    detailView.states[3] = true
    detailView.states[4] = {
      stem: detail.stem, wrongAnswer: detail.wrongAnswer, answer: detail.answer,
      mistakeTypes: ['calculation'], subject: '数学', difficulty: 3, gradeTerm: '七年级上', paperTier: '基础', topicTags: '#一元一次方程',
    }
    html = app.rerender()
    expect(html).toContain('保存修改')
    expect(html).toContain('错因（可多选）')
    expect(html).toContain('筛选标签')
    expect(app.hostElementsOf('button').some((element) => element.props['aria-haspopup'] === 'listbox')).toBe(true)
    const gradeTrigger = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '年级/学期')
    expect(gradeTrigger).toBeTruthy()
    ;(gradeTrigger!.props.onClick as () => void)()
    html = app.rerender()
    expect(html).toContain('高三下')
    expect(html).not.toContain('<select>')
    detailView.states[3] = false
    root.states[1] = 'student'

    root.states[0] = 'review'
    app.rerender()
    const review = app.storeOf('ReviewView')
    review.states[0] = { dueCount: 1, items: [item] }
    review.states[1] = false
    html = app.rerender()
    expect(html).toContain('今日待复习 1 道')
    expect(html).toContain('开始复习')

    root.states[0] = 'tags'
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

    root.states[0] = 'stats'
    app.rerender()
    const stats = app.storeOf('StatsView')
    stats.states[3] = errorStats
    stats.states[5] = false
    expect(app.rerender()).toContain('薄弱知识点 Top 10')
    stats.states[0] = 'practice'
    stats.states[4] = practiceStats
    stats.states[5] = false
    expect(app.rerender()).toContain('26 周学习日历')

    root.states[0] = 'exams'
    root.states[9] = null
    app.rerender()
    const exams = app.storeOf('ExamsView')
    exams.states[0] = [exam]
    exams.states[1] = false
    expect(app.rerender()).toContain('周末练习')
    root.states[9] = 'exam_1'
    app.rerender()
    exams.states[2] = exam
    exams.states[3] = false
    html = app.rerender()
    expect(html).toContain('A4 打印设置')
    expect(html).toContain('包含答案页')
    expect(html).toContain('来源 A7k2Pq')
    exams.states[7] = { mis_1: 'correct' }
    expect(app.rerender()).toContain('保存回填结果')

    root.states[0] = 'notebook'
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
    root.states[0] = 'intake'
    app.rerender()
    const intake = app.storeOf('IntakeView')
    html = app.rerender()
    expect(html).toContain('录入错题')
    expect(html).toContain('选择图片（可多选）')
    expect(html).toContain('最多 200 张')
    expect(html).not.toContain('在对话中识别')
    const intakeDraft = { ...item, include: true, stem: item.stem, topicTags: '一元一次方程', canonicalTopicIds: '', prerequisiteIds: '', mistakeType: 'calculation', mistakeTypes: ['calculation'], subject: '数学', gradingSource: 'deterministic', ocrConfidence: 0.7, paperTier: '', gradeTerm: '七年级上', answer: 'x=3', solution: '', wrongAnswer: 'x=2', difficulty: 3, notebookId: '' }
    intake.states[4] = [{ localId: 'intake_1', file: null, previewUrl: '', name: '作业.png', size: 1024, status: 'done', ref: 'img_test.png', drafts: [intakeDraft], warnings: [], error: null }]
    html = app.rerender()
    expect(html).toContain('核对并确认入库')
    const modalDraft = { ...intakeDraft, id: 'img_test.png:1:1', stem: '看图列式\n[图]' }
    intake.states[5] = { drafts: [modalDraft], images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }], image: null, autoConfirm: false }
    html = app.rerender()
    expect(html).toContain('确认录入错题')
    expect(html).toContain('题干预览')
    expect(html).toContain('<span>看图列式\n<span>图</span></span>')
    expect(html).toContain('仅修复公式排版')
    expect(html).toContain('重新生成解答（覆盖前确认）')
    expect(html).toContain('放入错题本（当前题）')
    expect(html).toContain('批量放入错题本')
    expect(html).toContain('只改已勾选的 1 道题')
    expect(html).toContain('点击放大')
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
    expect(html).toContain('科目')
    const starButtons = app.hostElementsOf('button').filter((element) => String(element.props['aria-label'] || '').endsWith('星'))
    expect(starButtons).toHaveLength(5)
    const resizableAreas = app.hostElementsOf('textarea').filter((element) => String(element.props.className || '').includes('kp-textarea-resizable'))
    expect(resizableAreas.length).toBeGreaterThanOrEqual(2)
    expect(app.hostElementsOf('input').some((element) => element.props.type === 'checkbox')).toBe(true)
    expect(app.hostElementsOf('button').some((element) => element.props['aria-label'] === '删除这道题')).toBe(true)
    const typeChip = app.hostElementsOf('button').find((element) => element.children.includes('审题不清'))
    expect(typeChip).toBeTruthy()
    ;(typeChip!.props.onClick as () => void)()
    app.rerender()
    const importModal = app.storeOf('ImportModal')
    expect((importModal.states[0] as Array<Record<string, unknown>>)[0]!.mistakeTypes).toEqual(['calculation', 'reading'])
    ;(importModal.states[0] as Array<Record<string, unknown>>)[0]!.topicTags = '#一元一次方程 #去分母'
    html = app.rerender()
    const filterInput = app.hostElementsOf('input').find((element) => String(element.props.placeholder || '').includes('如：#一元一次方程 #去分母'))
    expect(filterInput!.props.value).toBe('#一元一次方程 #去分母')
    importModal.states[7] = true
    html = app.rerender()
    expect(html).toContain('缩小')
    expect(html).toContain('100%')
    expect(html).toContain('还原')
    expect(html).toContain('可拖动')
    expect(app.hostElementsOf('div').some((element) => element.props.className === 'kp-lightbox-toolbar'
      && String(element.props.title || '').includes('右下角拖动可调整窗口大小'))).toBe(true)
    expect(app.hostElementsOf('div').some((element) => String(element.props.className || '').includes('kp-lightbox-floating') && element.props['aria-modal'] === 'false')).toBe(true)
    importModal.states[7] = false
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
    intake.states[5] = null
    root.states[0] = 'notebook'
    app.rerender()
    expect(app.storeOf('IntakeView').states[4]).toHaveLength(1)
    root.states[0] = 'intake'
    html = app.rerender()
    expect(html).toContain('已识别 1 道题，下一步：核对并确认入库')
    root.states[8] = true
    html = app.rerender()
    expect(html).toContain('错题本管理')
    expect(html).toContain('导出完整 JSON 备份')
  })

  it('renders markdown figure images in the stem preview and lets the lightbox zoom below 100%', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[0] = 'intake'
    app.rerender()
    const intake = app.storeOf('IntakeView')
    intake.states[5] = {
      drafts: [{
        id: 'd1', include: true, stem: '看图列式\n![图](/kidpilot/api/uploads/img_fig-abc.png)', wrongAnswer: '', answer: '',
        mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3, paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
        gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
      }],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    }
    let html = app.rerender()
    expect(html).toContain('确认录入错题')
    expect(html).toContain('<img></img>')
    expect(html).not.toContain('<span>图</span>')

    const importModal = app.storeOf('ImportModal')
    importModal.states[7] = true
    html = app.rerender()
    expect(html).toContain('100%')
    const clickButton = (label: string) => {
      const button = app.hostElementsOf('button').find((element) => element.children.includes(label))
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
  })

  it('removes X-deleted drafts from the pending intake list so they do not reappear', () => {
    const app = loadClient()
    const root = app.rootStore()
    root.states[3] = {
      notebookCount: 1, mistakeCount: 0, dueCount: 0, masteredCount: 0, reviewingCount: 0, newCount: 0,
      notebooks: [{ id: 'nb_default_math', name: '数学', subject: 'math', stage: '上海五四制' }],
    }
    root.states[2] = { confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false, enableGeoGebra: false, paperTierLabels: ['基础', '提高', '其他'] }
    root.states[0] = 'intake'
    app.rerender()
    const intake = app.storeOf('IntakeView')
    const baseDraft = {
      include: true, wrongAnswer: '', answer: '', mistakeType: '', mistakeTypes: [], subject: '数学', difficulty: 3,
      paperTier: '', gradeTerm: '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
      gradingSource: 'deterministic', ocrConfidence: null, originalImageRef: 'img_test.png', sourceName: '作业.png', sourcePage: 1,
    }
    const draftOne = { ...baseDraft, id: 'img_test.png:1:1', stem: '第一题' }
    const draftTwo = { ...baseDraft, id: 'img_test.png:1:2', stem: '第二题' }
    const intakeItem = { localId: 'intake_1', file: null, previewUrl: '', name: '作业.png', size: 1024, status: 'done', ref: 'img_test.png', drafts: [draftOne, draftTwo], warnings: [], error: null }
    intake.states[4] = [intakeItem]
    intake.states[9] = { current: [intakeItem] }
    intake.states[5] = {
      drafts: [draftOne, draftTwo],
      images: [{ ref: 'img_test.png', previewUrl: 'blob:preview', name: '作业.png' }],
      image: null, autoConfirm: false,
    }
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
    expect((intake.states[4] as Array<{ drafts: Array<{ id: string }> }>)[0]!.drafts).toHaveLength(2)
    // 再点 X 并确认移除
    const firstDeleteAgain = app.hostElementsOf('button').filter((element) => element.props['aria-label'] === '删除这道题')[0]!
    ;(firstDeleteAgain.props.onClick as () => void)()
    app.rerender()
    const confirmRemove = app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))
    expect(confirmRemove).toBeTruthy()
    ;(confirmRemove!.props.onClick as () => void)()
    app.rerender()
    const remainingDrafts = (intake.states[4] as Array<{ drafts: Array<{ id: string }> }>)[0]!.drafts
    expect(remainingDrafts.map((draft) => draft.id)).toEqual(['img_test.png:1:2'])
    const lastDelete = app.hostElementsOf('button').find((element) => element.props['aria-label'] === '删除这道题')
    ;(lastDelete!.props.onClick as () => void)()
    app.rerender()
    const lastConfirm = app.hostElementsOf('button').find((element) => element.children.includes('确认移除'))
    ;(lastConfirm!.props.onClick as () => void)()
    app.rerender()
    expect(intake.states[4]).toEqual([])
    expect(app.rerender()).toContain('已移除全部题目')
  })
})
