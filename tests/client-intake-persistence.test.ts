import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

interface FakeElement {
  type: unknown
  props: Record<string, unknown>
  children: unknown[]
}

type Cleanup = () => void

interface EffectSlot {
  kind: 'effect'
  deps: unknown[] | undefined
  cleanup: Cleanup | undefined
  nextFn: (() => Cleanup | void) | null
}

interface ValueSlot {
  kind: 'state' | 'ref'
  value: unknown
}

type Slot = EffectSlot | ValueSlot

interface Instance {
  slots: Slot[]
  cursor: number
}

interface IntakeDraftShape {
  id: string
  include: boolean
  stem: string
  wrongAnswer?: string
  answer?: string
  mistakeType?: string
  mistakeTypes?: string[]
  originalImageRef?: string
}

interface StoreImage {
  localId: string
  previewUrl: string
  ref: string | null
  status: string
  drafts: IntakeDraftShape[]
}

interface WorkbenchStore {
  getState(): {
    view: string
    tab: string
    examId: string | null
    detailId: string | null
    quickText: string
    direct: { stem: string }
    images: StoreImage[]
    importState: { drafts: IntakeDraftShape[]; index: number; autoConfirm: boolean } | null
  }
  patch(partial: Record<string, unknown>): void
  setIntakeTab(tab: string): void
  setQuickText(text: string): void
  setDirect(value: { stem: string } | ((prev: { stem: string }) => { stem: string })): void
  openImport(payload: Record<string, unknown>): void
  navigate(view: string): void
  openDetail(id: string, from?: string): void
  openExam(id: string): void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | null = null
  const promise = new Promise<T>((res) => { resolveFn = res })
  return { promise, resolve: (value: T) => resolveFn!(value) }
}

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, data }),
  }
}

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) await new Promise((res) => setTimeout(res, 0))
}

function mountWorkbenchApp(ocrDeferreds: Map<string, Deferred<unknown>>, options: {
  duplicateStem?: string
  topicLinkStatuses?: Record<string, unknown[]>
  review?: {
    today?: Record<string, unknown>
    progresses?: unknown[]
    plans?: unknown[]
    outline?: Record<string, unknown>
  }
} = {}) {
  const source = readFileSync(
    resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'),
    'utf8',
  )

  const instances = new Map<string, Instance>()
  let current: Instance | null = null
  const Fragment = 'Fragment'

  const React = {
    Fragment,
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): FakeElement {
      return { type, props: props || {}, children: children.flat(Infinity) }
    },
    useState(initial: unknown) {
      const inst = current!
      const index = inst.cursor++
      if (!inst.slots[index]) {
        inst.slots[index] = { kind: 'state', value: typeof initial === 'function' ? (initial as () => unknown)() : initial }
      }
      const slot = inst.slots[index] as ValueSlot
      return [slot.value, (next: unknown) => {
        slot.value = typeof next === 'function' ? (next as (old: unknown) => unknown)(slot.value) : next
      }]
    },
    useRef(initial: unknown) {
      const inst = current!
      const index = inst.cursor++
      if (!inst.slots[index]) inst.slots[index] = { kind: 'ref', value: { current: initial } }
      return (inst.slots[index] as ValueSlot).value
    },
    useCallback(callback: unknown) { return callback },
    useEffect(fn: () => Cleanup | void, deps?: unknown[]) {
      const inst = current!
      const index = inst.cursor++
      const prev = inst.slots[index] as EffectSlot | undefined
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps![i]))
      const slot: EffectSlot = {
        kind: 'effect',
        deps,
        cleanup: prev ? prev.cleanup : undefined,
        nextFn: changed ? fn : null,
      }
      inst.slots[index] = slot
    },
  }

  let capturedMain: ((props: Record<string, unknown>) => unknown) | null = null
  let capturedOptions: { name: string; inject?: () => Record<string, unknown> } | null = null
  const ctxCleanups: Cleanup[] = []
  const ctx = {
    effect(callback: () => unknown) {
      const cleanup = callback()
      if (typeof cleanup === 'function') ctxCleanups.push(cleanup as Cleanup)
    },
    get() { return undefined },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(options: { name: string; inject?: () => Record<string, unknown> }, component: (props: Record<string, unknown>) => unknown) {
        if (options.name === 'main') {
          capturedMain = component
          capturedOptions = options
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
      throw new Error(`unexpected require ${id}`)
    },
    module.exports,
    module,
  )
  ;(module.exports.apply as (ctx: unknown) => void)(ctx)
  const mainProps = () => (capturedOptions && capturedOptions.inject ? capturedOptions.inject() : {})
  const store = mainProps().workbenchStore as WorkbenchStore

  let hostElements: FakeElement[] = []

  function runCleanups(inst: Instance) {
    for (const slot of inst.slots) {
      if (slot && slot.kind === 'effect' && slot.cleanup) {
        try { slot.cleanup() } catch { /* ignore */ }
        slot.cleanup = undefined
        slot.nextFn = null
      }
    }
  }

  function render(node: unknown, path: string, seen: Set<string>) {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (Array.isArray(node)) {
      node.forEach((child, i) => render(child, `${path}[${i}]`, seen))
      return
    }
    if (typeof node !== 'object') return
    const element = node as FakeElement
    if (typeof element.type === 'function') {
      if (element.type === Fragment) { render(element.children, path, seen); return }
      const name = (element.type as { name?: string }).name || 'anon'
      const id = `${path}:${name}`
      seen.add(id)
      let inst = instances.get(id)
      if (!inst) { inst = { slots: [], cursor: 0 }; instances.set(id, inst) }
      inst.cursor = 0
      const prev = current
      current = inst
      let output: unknown
      try {
        output = (element.type as (props: Record<string, unknown>) => unknown)({ ...element.props, children: element.children })
      } finally {
        current = prev
      }
      render(output, `${path}/${name}`, seen)
      return
    }
    if (typeof element.type === 'string') hostElements.push(element)
    render(element.children, path, seen)
  }

  function flush() {
    for (let round = 0; round < 5; round += 1) {
      hostElements = []
      const seen = new Set<string>()
      render({ type: capturedMain, props: mainProps(), children: [] }, '/', seen)
      // Drop instances that disappeared from the tree (like closing a modal).
      for (const [id, inst] of [...instances.entries()]) {
        if (!seen.has(id)) { runCleanups(inst); instances.delete(id) }
      }
      let ranEffect = false
      for (const inst of instances.values()) {
        for (const slot of inst.slots) {
          if (slot && slot.kind === 'effect' && slot.nextFn) {
            if (slot.cleanup) { try { slot.cleanup() } catch { /* ignore */ } }
            slot.cleanup = undefined
            const fn = slot.nextFn
            slot.nextFn = null
            ranEffect = true
            const cleanup = fn()
            slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
          }
        }
      }
      if (!ranEffect) break
    }
  }

  function unmountAll() {
    for (const inst of instances.values()) runCleanups(inst)
    instances.clear()
    hostElements = []
  }

  function disposePlugin() {
    unmountAll()
    ctxCleanups.forEach((fn) => fn())
  }

  function findButton(text: string) {
    const btn = hostElementsOf('button').find((el) => el.children.includes(text))
    if (!btn) throw new Error(`button not found: ${text}; buttons=${hostElementsOf('button').map((el) => el.children.join('')).join('|')}`)
    return btn
  }

  function hostElementsOf(tag: string) {
    return hostElements.filter((el) => el.type === tag)
  }

  // Patch fetch globally for API calls made by KidPilotApp and the store.
  const originalFetch = globalThis.fetch
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = []
  let uploadSeq = 0
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input)
    const method = (init && init.method) || 'GET'
    const path = url.replace('/kidpilot/api', '')
    const body = init && init.body ? JSON.parse(init.body) as Record<string, unknown> : {}
    calls.push({ method, path, body })
    if (path === '/preferences') return jsonResponse({ confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50 })
    if (path === '/overview') return jsonResponse({ notebookCount: 1, mistakeCount: 1, dueCount: 1, notebooks: [{ id: 'nb1', name: '数学', subject: 'math', stage: '上海' }] })
    if (options.review) {
      if (path.startsWith('/curriculum/study-outline')) return jsonResponse(options.review.outline || { books: [] })
      if (path.startsWith('/review/today')) return jsonResponse(options.review.today || { date: '2026-12-29', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 0, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] })
      if (path.startsWith('/review/progress')) return jsonResponse({ items: options.review.progresses || [] })
      if (path.startsWith('/review/plans')) return jsonResponse({ items: options.review.plans || [] })
      if (path.startsWith('/review/materials')) return jsonResponse({ items: [] })
      if (path.startsWith('/review/activity')) return jsonResponse({ items: [] })
    }
    if (path === '/intake/config') return jsonResponse({ ocrAvailable: true, maxImages: 20, health: { ok: true } })
    if (path === '/uploads') {
      uploadSeq += 1
      const ref = `img_${uploadSeq}.png`
      return jsonResponse({ ref, url: `/kidpilot/api/uploads/${ref}` })
    }
    if (path === '/intake/recognize') {
      const ref = String(body.ref || '')
      if (ocrDeferreds.has(ref)) return ocrDeferreds.get(ref)!.promise
      return jsonResponse({ imageRef: ref, drafts: [], warnings: [] })
    }
    if (path === '/mistakes/check-dup') {
      if (options.duplicateStem && body.stem === options.duplicateStem) {
        return jsonResponse({
          duplicate: true,
          threshold: 0.9,
          candidate: {
            id: 'mis_dup', shortId: 'DUP123', stem: String(body.stem), wrongAnswer: '',
            similarity: 1, wrongAnswerSame: true,
          },
        })
      }
      return jsonResponse({ duplicate: false })
    }
    if (path === '/mistakes') return jsonResponse({ action: 'created', id: 'mis_new', mistakeId: 'mis_new' })
    if (/^\/mistakes\/[^/]+\/topic-link$/.test(path)) {
      const id = path.split('/')[2]!
      const queue = options.topicLinkStatuses && options.topicLinkStatuses[id]
      if (queue && queue.length > 0) {
        const status = queue.length > 1 ? queue.shift() : queue[0]
        return jsonResponse(status || { status: 'unknown' })
      }
      return jsonResponse({ status: 'unknown' })
    }
    if (path.startsWith('/mistakes/')) {
      const id = path.split('/')[2]
      return jsonResponse({
        id, shortId: 'ABC123', stem: `题目 ${id} 的题干`, answer: 'x=3', notebookId: 'nb1', subject: '数学',
        mistakeTypes: [], topicTags: [], canonicalTopicIds: [], prerequisiteIds: [], customKnowledgePoints: [],
        practices: [], masteryProb: 50, reviewState: 'reviewing', gradingSource: null,
      })
    }
    return jsonResponse({})
  }) as typeof fetch

  // FileReader is a browser-only API; supply a minimal async stub for uploads.
  const originalFileReader = (globalThis as Record<string, unknown>).FileReader
  ;(globalThis as Record<string, unknown>).FileReader = class {
    result: string | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(file: File) {
      this.result = `data:${file.type || 'image/png'};base64,ZmFrZQ==`
      setTimeout(() => { if (this.onload) this.onload() }, 0)
    }
  }

  flush()
  return {
    store,
    flush,
    unmountAll,
    disposePlugin,
    findButton,
    hostElementsOf,
    calls,
    restore: () => {
      disposePlugin()
      globalThis.fetch = originalFetch
      ;(globalThis as Record<string, unknown>).FileReader = originalFileReader
    },
  }
}

describe('KidPilot cross-panel intake state persistence (Plan A)', () => {
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  const revoked: string[] = []

  afterEach(() => {
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  })

  it('keeps OCR queue running while KidPilotApp is unmounted and renders results on fresh mount', async () => {
    URL.createObjectURL = () => `blob:mock-${revoked.length}-${Math.random().toString(36).slice(2)}`
    URL.revokeObjectURL = (url: string) => { revoked.push(url) }

    const ocr1 = deferred<unknown>()
    const ocr2 = deferred<unknown>()
    const map = new Map<string, Deferred<unknown>>([['img_1.png', ocr1], ['img_2.png', ocr2]])
    const app = mountWorkbenchApp(map)
    try {
      const fileInput = app.hostElementsOf('input').find((el) => el.props.id === 'kp-photo-files')!
      const files = [
        new File(['a'], '作业A.png', { type: 'image/png', lastModified: 101 }),
        new File(['b'], '作业B.png', { type: 'image/png', lastModified: 102 }),
      ]
      ;(fileInput.props.onChange as (e: unknown) => void)({ target: { files, value: '' } })
      app.flush()
      await flushMicrotasks(4)

      // Uploads run and OCR is sequential; image 1 is recognizing while image 2 queues.
      expect(app.store.getState().images.map((i) => i.status)).toEqual(['recognizing', 'queued'])
      expect(app.store.getState().images[0]!.ref).toBe('img_1.png')
      const previews = app.store.getState().images.map((i) => i.previewUrl)
      expect(previews[0]).toMatch(/^blob:/)
      app.unmountAll()
      expect(revoked).toEqual([])

      // OCR completes while KidPilot panel is completely unmounted.
      ocr1.resolve(jsonResponse({
        imageRef: 'img_1.png',
        drafts: [
          { id: 'd1', stem: '识别题 1A', include: true },
          { id: 'd2', stem: '识别题 1B', include: true },
        ],
        warnings: [],
        engine: 'paddle',
      }))
      ocr2.resolve(jsonResponse({
        imageRef: 'img_2.png',
        drafts: [{ id: 'd3', stem: '识别题 2A', include: true }],
        warnings: [],
      }))
      await flushMicrotasks(8)

      expect(revoked).toEqual([])
      expect(app.store.getState().images.map((i) => i.status)).toEqual(['done', 'done'])
      // Queue drained while unmounted and auto-opened the confirm modal in store.
      expect(app.store.getState().importState).not.toBeNull()
      expect(app.store.getState().importState!.drafts).toHaveLength(3)
      app.store.closeImport()

      // Return to KidPilot: a brand new KidPilotApp tree mounts against the same store.
      app.flush()
      const imgSources = app.hostElementsOf('img').map((el) => String(el.props.src)).join(' ')
      expect(imgSources).toContain(previews[0]!)
      expect(app.hostElementsOf('div').some((el) => el.children.some((c) => String(c).includes('识别出 1 道题')))).toBe(true)
      expect(app.hostElementsOf('span').some((el) => el.children.some((c) => String(c).includes('已拆出 3 道题')))).toBe(true)

      // Open the confirm modal after returning and verify OCR drafts are intact.
      ;(app.findButton('核对并确认入库').props.onClick as () => void)()
      app.flush()
      expect(app.store.getState().importState!.drafts.map((d) => d.stem)).toEqual(['识别题 1A', '识别题 1B', '识别题 2A'])
      expect(revoked).toEqual([])
    } finally {
      app.restore()
    }
  })

  it('preserves ImportModal edits, navigation and text/direct drafts across full unmount', async () => {
    const app = mountWorkbenchApp(new Map())
    try {
      app.store.setQuickText('手动输入的题目文字')
      app.store.setDirect((prev) => ({ ...prev, stem: '直接录入的题干' }))
      app.store.openImport({
        drafts: [
          { id: 'm1', include: true, stem: '原始题干一', wrongAnswer: 'x=1' },
          { id: 'm2', include: true, stem: '原始题干二', wrongAnswer: 'x=2' },
        ],
        images: [{ ref: 'img_1.png', previewUrl: '', name: '作业.png' }],
        image: null,
        autoConfirm: false,
      })
      app.flush()

      // Edit stem of draft 0 and toggle mistake type chip.
      const stemArea = app.hostElementsOf('textarea').find((el) => el.props.value === '原始题干一')!
      ;(stemArea.props.onChange as (e: unknown) => void)({ target: { value: '家长修改后的题干' } })
      const chip = app.hostElementsOf('button').find((el) => el.children.includes('审题不清'))!
      ;(chip.props.onClick as () => void)()
      // Move to draft index 1.
      const secondTab = app.hostElementsOf('button').find((el) => el.children.some((c) => String(c).includes('第 2 题')))!
      ;(secondTab.props.onClick as () => void)()
      app.flush()
      expect(app.store.getState().importState!.index).toBe(1)

      app.unmountAll()
      app.flush()

      // Modal is still open and shows the edited draft when clicking back to 第 1 题.
      expect(app.hostElementsOf('h2').some((el) => el.props.className === 'kp-modal-title' && el.children.includes('确认录入错题'))).toBe(true)
      const drafts = app.store.getState().importState!.drafts
      expect(drafts[0]!.stem).toBe('家长修改后的题干')
      expect(drafts[0]!.mistakeTypes).toEqual(['reading'])
      expect(app.store.getState().importState!.index).toBe(1)
      expect(app.store.getState().quickText).toBe('手动输入的题目文字')
      expect(app.store.getState().direct.stem).toBe('直接录入的题干')

      // Inner navigation state also survives switching away and back.
      app.store.closeImport()
      app.store.setIntakeTab('direct')
      app.store.navigate('exams')
      app.store.openExam('exam_42')
      app.unmountAll()
      app.flush()
      expect(app.store.getState().view).toBe('exams')
      expect(app.store.getState().examId).toBe('exam_42')
      expect(app.store.getState().tab).toBe('direct')

      app.store.openDetail('mis_777', 'notebook')
      app.unmountAll()
      app.flush()
      await flushMicrotasks(4)
      app.flush()
      expect(app.store.getState().view).toBe('detail')
      expect(app.store.getState().detailId).toBe('mis_777')
      expect(app.calls.some((c) => c.path.startsWith('/mistakes/mis_777'))).toBe(true)
    } finally {
      app.restore()
    }
  })

  it('saves direct-entry drafts immediately without opening the confirmation modal', async () => {
    const app = mountWorkbenchApp(new Map())
    try {
      app.store.setIntakeTab('direct')
      app.store.setDirect((prev) => ({
        ...prev,
        stem: '直接录入题干',
        wrongAnswer: 'x = 1',
        answer: 'x = 2',
        mistakeTypes: ['calculation'],
        mistakeType: 'calculation',
        subject: '数学',
        gradeTerm: '七年级上',
        topicTags: '#整式 #合并同类项',
      }))
      app.flush()
      const saveButton = app.findButton('保存到错题集 →')
      ;(saveButton.props.onClick as () => void)()
      await flushMicrotasks(10)
      app.flush()

      expect(app.store.getState().importState).toBeNull()
      expect(app.store.getState().direct.stem).toBe('')
      expect(app.store.getState().view).toBe('notebook')
      const dupCalls = app.calls.filter((c) => c.method === 'POST' && c.path === '/mistakes/check-dup')
      expect(dupCalls).toHaveLength(1)
      expect(dupCalls[0]!.body).toMatchObject({ stem: '直接录入题干', wrongAnswer: 'x = 1' })
      const createCalls = app.calls.filter((c) => c.method === 'POST' && c.path === '/mistakes')
      expect(createCalls).toHaveLength(1)
      expect(createCalls[0]!.body).toMatchObject({
        stem: '直接录入题干',
        wrongAnswer: 'x = 1',
        answer: 'x = 2',
        mistakeTypes: ['calculation'],
        subject: '数学',
        gradeTerm: '七年级上',
        topicTags: ['整式', '合并同类项'],
        mergeIfDuplicate: false,
      })
    } finally {
      app.restore()
    }
  })

  it('polls the auto topic-link result after direct save and surfaces the linked topic', async () => {
    const app = mountWorkbenchApp(new Map(), {
      topicLinkStatuses: {
        mis_new: [{ status: 'linked', topicId: '@author/project:a', topicName: '口算减法', confidence: 0.9 }],
      },
    })
    try {
      app.store.setIntakeTab('direct')
      app.store.setDirect((prev) => ({ ...prev, stem: '自动关联知识点的直接录入题干', subject: '数学', gradeTerm: '二年级上' }))
      app.flush()
      ;(app.findButton('保存到错题集 →').props.onClick as () => void)()
      await flushMicrotasks(12)
      app.flush()

      expect(app.calls.some((c) => c.method === 'GET' && c.path === '/mistakes/mis_new/topic-link')).toBe(true)
      expect(app.hostElementsOf('span').some((el) => el.children.some((c) => String(c).includes('已自动关联知识点：口算减法')))).toBe(true)
    } finally {
      app.restore()
    }
  })

  it('expands legacy progress units to the full textbook catalog in the review start form', async () => {
    const progress = {
      id: 'tp_1', subject: '数学', gradeTerm: '二年级上', status: 'active',
      dates: { start: '2027-01-01', midterm: null, end: '2027-01-03' },
      units: [{ chapterId: 'u1', title: '1 100以内数的加减法（二）', stage: 1, topics: [] }],
      updatedAt: '2027-01-01T07:05:17.530Z',
    }
    const outline = {
      books: [{
        textbook_id: 'tb_math', title: '数学二上', volume_label: '二年级上册', publisher: '上海教育出版社', edition: '2024',
        nodes: [
          { chapter_id: 'u1', title: '1 100以内数的加减法（二）', page_start: 1, page_end: 10, topics: [] },
          { chapter_id: 'u2', title: '2 欢乐购物街', page_start: 11, page_end: 20, topics: [] },
          { chapter_id: 'u3', title: '3 表内乘法', page_start: 21, page_end: 30, topics: [] },
        ],
      }],
    }
    const app = mountWorkbenchApp(new Map(), {
      review: {
        today: { date: '2027-01-01', badgeCount: 0, totalMinutes: 0, truncatedCount: 0, autoReplanNotice: false, activePlanCount: 0, progressCount: 1, materialCount: 0, role: 'parent', plans: [], generatingPlans: [], items: [] },
        progresses: [progress],
        plans: [],
        outline,
      },
    })
    try {
      app.store.navigate('review')
      app.flush()
      await flushMicrotasks(16)
      app.flush()
      await flushMicrotasks(8)
      app.flush()
      expect(app.calls.some((entry) => entry.path.startsWith('/curriculum/study-outline'))).toBe(true)
      const html = app.hostElementsOf('label').map((el) => el.children.map((child) => typeof child === 'string' ? child : '').join('')).join('|')
      const text = app.hostElementsOf('span').map((el) => el.children.join('')).join('|')
      expect(html + '|' + text).toContain('1 100以内数的加减法（二）')
      expect(html + '|' + text).toContain('2 欢乐购物街')
      expect(html + '|' + text).toContain('3 表内乘法')
      expect(app.hostElementsOf('input').some((el) => el.props.type === 'checkbox' && el.props.checked === true)).toBe(true)
    } finally {
      app.restore()
    }
  })

  it('only opens the confirmation modal for a direct entry when a duplicate is detected', async () => {
    const app = mountWorkbenchApp(new Map(), { duplicateStem: '重复的直接录入题干' })
    try {
      app.store.setIntakeTab('direct')
      app.store.setDirect((prev) => ({ ...prev, stem: '重复的直接录入题干', wrongAnswer: 'x = 1' }))
      app.flush()
      const saveButton = app.findButton('保存到错题集 →')
      ;(saveButton.props.onClick as () => void)()
      await flushMicrotasks(10)
      app.flush()

      expect(app.store.getState().importState).not.toBeNull()
      expect(app.store.getState().importState!.drafts.map((draft) => draft.stem)).toEqual(['重复的直接录入题干'])
      expect(app.store.getState().view).toBe('intake')
      expect(app.calls.filter((c) => c.method === 'POST' && c.path === '/mistakes')).toHaveLength(0)
    } finally {
      app.restore()
    }
  })

  it('runs autoConfirm only once across rapid unmount/remount and cleans up on plugin dispose', async () => {
    URL.createObjectURL = () => 'blob:auto-confirm-test'
    URL.revokeObjectURL = (url: string) => { revoked.push(url) }
    const app = mountWorkbenchApp(new Map())
    try {
      app.store.patch({
        images: [{ localId: 'l1', previewUrl: 'blob:keep-me', name: 'a.png', size: 10, status: 'done', ref: 'img_keep.png', drafts: [], warnings: [] }],
      })
      app.store.openImport({
        drafts: [{ id: 'ac1', include: true, stem: '自动确认题干', wrongAnswer: 'x' }],
        images: [],
        autoConfirm: true,
      })
      // First mount effect starts saveAll and clears autoConfirm.
      app.flush()
      // Unmount and remount immediately before the save loop finishes.
      app.unmountAll()
      app.flush()
      await flushMicrotasks(10)
      app.flush()

      const createCalls = app.calls.filter((c) => c.method === 'POST' && c.path === '/mistakes')
      expect(createCalls).toHaveLength(1)
      expect(app.store.getState().importState).toBeNull()

      // Disposing the plugin ctx releases live blob URLs and stops accepting writes.
      app.disposePlugin()
      expect(revoked).toContain('blob:keep-me')
      app.store.patch({ quickText: 'should be ignored after dispose' })
      expect(app.store.getState().quickText).toBe('')
    } finally {
      app.restore()
    }
  })
})
