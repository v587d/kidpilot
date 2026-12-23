'use strict'

const React = require('react')
const h = React.createElement
const { useState, useEffect, useCallback, useRef } = React

const ENTRY_NAME = 'kidpilot'
const PANEL_ID = 'kidpilot:workbench'
const STYLE_ATTR = 'data-kidpilot-v2-css'
const ROUTE = '/kidpilot'
const API_BASE = `${ROUTE}/api`
const DEFAULT_MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_INTAKE_IMAGES = 200

const DEFAULT_PREFS = {
  confirmBeforeImport: true,
  dedupThreshold: 0.9,
  masteryThreshold: 50,
  enableSvgAnimation: false,
  enableGeoGebra: false,
  paperTierLabels: ['基础', '提高', '其他'],
}

const STATUS_META = {
  new: { label: '待复习', tone: 'amber' },
  reviewing: { label: '复习中', tone: 'indigo' },
  mastered: { label: '已掌握', tone: 'green' },
}
const MISTAKE_LABELS = {
  careless: '粗心',
  calculation: '计算失误',
  concept: '概念不清',
  prerequisite_gap: '先修缺失',
  reading: '审题不清',
}
const MISTAKE_TYPES = ['careless', 'calculation', 'concept', 'prerequisite_gap', 'reading']
const GRADE_TERMS = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '七年级', '八年级', '九年级', '高一', '高二', '高三']
  .reduce((all, grade) => all.concat([`${grade}上`, `${grade}下`]), [])
const SUBJECT_OPTIONS = ['语文', '数学', '英语', '物理', '化学', '生物', '道德与法治', '历史', '地理', '科学', '其他']
const GRADING_LABELS = { deterministic: '旧版直比', llm_inferred: 'AI 判定' }
const SOURCE_LABELS = {
  tutor: '启发辅导',
  variant: '举一反三',
  exam: '试卷回填',
  manual: '手动补录',
  dedup_reerror: '重复再错',
}
const RESULT_LABELS = { correct: '做对', wrong: '做错', unknown: '待确认' }
const PHASE_LABELS = {
  pending: '准备中',
  hint_1: '第 1 步思路',
  hint_2: '第 2 步线索',
  hint_3: '第 3 步关键一步',
  reveal: '查看解析',
  done: '已完成',
}
const QUESTION_TYPE_LABELS = { choice: '选择题', fill: '填空题', judge: '判断题', essay: '解答题' }
const SUBJECT_LABELS = { math: '数学', mathematics: '数学', english: '英语', chinese: '语文', physics: '物理', chemistry: '化学', biology: '生物', history: '历史', geography: '地理' }
const BLANK_LABELS = { auto: '按题型自动', none: '无留白', sm: '小留白', md: '中留白', lg: '大留白' }
const RANGE_LABELS = { '7d': '近 7 天', '30d': '近 30 天', '6m': '近 6 个月', all: '全部' }
const NAV_ITEMS = [
  { key: 'intake', label: '录入', icon: 'plusSquare' },
  { key: 'notebook', label: '错题本', icon: 'notebook' },
  { key: 'review', label: '复习', icon: 'review' },
  { key: 'tags', label: '知识点', icon: 'topics' },
  { key: 'stats', label: '统计', icon: 'stats' },
  { key: 'exams', label: '试卷', icon: 'exam' },
]

const ICON_PATHS = {
  plus: ['M12 5v14', 'M5 12h14'],
  book: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z', 'M8 8h8M8 12h5'],
  refresh: ['M20 11a8 8 0 1 0 2 5.3', 'M20 4v7h-7'],
  layers: ['m12 3 9 5-9 5-9-5 9-5Z', 'm3 13 9 5 9-5', 'm3 17 9 5 9-5'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  file: ['M6 3h8l4 4v14H6V3Z', 'M14 3v5h5', 'M9 13h6M9 17h4'],
  settings: ['M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.7a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.7a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2Z'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21a8 8 0 0 1 16 0'],
  camera: ['M4 7h3l1.5-2h7L17 7h3v12H4V7Z', 'M12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z'],
  upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M4 20h16'],
  clipboard: ['M8 4h8v3H8V4Z', 'M6 6H4v15h16V6h-2', 'M8 11h8M8 15h5'],
  screen: ['M3 5h18v12H3V5Z', 'M8 21h8M12 17v4'],
  close: ['M6 6l12 12M18 6 6 18'],
  check: ['m5 12 4 4L19 6'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M7 7l1 14h8l1-14', 'M10 11v6M14 11v6'],
  edit: ['M4 20h4L20 8l-4-4L4 16v4Z', 'm14 6 4 4'],
  arrowLeft: ['M19 12H5', 'm11 18-6-6 6-6'],
  arrowRight: ['M5 12h14', 'm13 6 6 6-6 6'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7v5l3 2'],
  bulb: ['M9 18h6', 'M10 22h4', 'M12 2a6 6 0 0 0-3.5 10.9c.7.5 1 1.2 1 2.1h5c0-.9.3-1.6 1-2.1A6 6 0 0 0 12 2Z'],
  play: ['m8 5 11 7-11 7V5Z'],
  download: ['M12 3v12', 'm7 11 5 5 5-5', 'M4 21h16'],
  print: ['M6 9V3h12v6', 'M6 18H4V9h16v9h-2', 'M6 14h12v7H6v-7Z'],
  copy: ['M8 8h12v12H8V8Z', 'M4 16V4h12'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z', 'm16 16 5 5'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'],
  eyeOff: ['m3 3 18 18', 'M10.6 5.2A11 11 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3 4', 'M6.2 6.2A18 18 0 0 0 2 12s4 7 10 7c1.4 0 2.7-.3 3.9-.8'],
  alert: ['M12 3 2 21h20L12 3Z', 'M12 9v5', 'M12 17h.01'],
  lock: ['M6 11h12v10H6V11Z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  sparkles: ['m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3Z', 'm19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronRight: ['m9 6 6 6-6 6'],
  filter: ['M3 5h18l-7 8v6l-4 2v-8L3 5Z'],
  plusSquare: ['M7.5 3.75h9A3.75 3.75 0 0 1 20.25 7.5v9a3.75 3.75 0 0 1-3.75 3.75h-9A3.75 3.75 0 0 1 3.75 16.5v-9A3.75 3.75 0 0 1 7.5 3.75Z', 'M12 8.25v7.5', 'M8.25 12h7.5'],
  notebook: ['M6.75 3.5h10.5a2.25 2.25 0 0 1 2.25 2.25v12.5a2.25 2.25 0 0 1-2.25 2.25H6.75a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 6.75 3.5Z', 'M8.5 3.5v17', 'M12.25 8h4.25', 'M12.25 11.5h3'],
  review: ['M20 12a8 8 0 0 1-13.66 5.66L4 15.3', 'M4 20v-4.7h4.7', 'M4 12a8 8 0 0 1 13.66-5.66L20 8.7', 'M20 4v4.7h-4.7'],
  topics: ['M12 3.6a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M6 16.2a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M18 16.2a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M11 7.6 6.9 14.4', 'M13 7.6l4.1 6.8', 'M8.4 18.3h7.2'],
  stats: ['M5 20V13', 'M12 20V4', 'M19 20v-9.5'],
  exam: ['M13.5 3.5H7.25A2.25 2.25 0 0 0 5 5.75v12.5a2.25 2.25 0 0 0 2.25 2.25h9.5A2.25 2.25 0 0 0 19 18.25V9.5l-5.5-6Z', 'M13.5 3.5V9.5H19', 'M8.5 13.5h7', 'M8.5 17h4.5'],
}
const ICON_STROKES = { stats: 2.3, plusSquare: 1.7, notebook: 1.7, review: 1.7, topics: 1.7, exam: 1.7 }

function cx() {
  return Array.prototype.slice.call(arguments).filter(Boolean).join(' ')
}

function Icon({ name, size = 18 }) {
  const paths = ICON_PATHS[name] || ICON_PATHS.book
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: ICON_STROKES[name] || 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
  }, paths.map((d, i) => h('path', { key: i, d })))
}

function Select({ value, onChange, options, className, ariaLabel, disabled, placeholder }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onDocDown = (event) => {
      const el = rootRef.current
      if (el && !el.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    return () => document.removeEventListener('mousedown', onDocDown)
  }, [open])
  const list = options || []
  const currentValue = value === undefined || value === null ? '' : String(value)
  const current = list.find((option) => String(option.value) === currentValue)
  const label = current ? current.label : (placeholder || '')
  return h('div', {
    className: cx('kp-dd', open ? 'kp-dd-open' : '', className),
    ref: rootRef,
    onKeyDown: (event) => { if (event.key === 'Escape') setOpen(false) },
  },
  h('button', {
    type: 'button', className: 'kp-dd-trigger', disabled: !!disabled,
    'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': ariaLabel,
    onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } if (!disabled) setOpen(!open) },
    onKeyDown: (event) => {
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) { event.preventDefault(); setOpen(true) }
    },
  },
  h('span', { className: 'kp-dd-value' }, label),
  h('span', { className: 'kp-dd-caret', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))),
  open ? h('div', { className: 'kp-dd-menu', role: 'listbox', 'aria-label': ariaLabel },
    list.map((option) => {
      const optionValue = String(option.value)
      const selected = optionValue === currentValue
      return h('button', {
        key: optionValue, type: 'button', role: 'option', 'aria-selected': selected ? 'true' : 'false',
        className: cx('kp-dd-option', selected ? 'kp-dd-option-selected' : ''),
        onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } setOpen(false); if (onChange) onChange(optionValue) },
      },
      h('span', { className: 'kp-dd-option-label' }, option.label),
      selected ? h(Icon, { name: 'check', size: 14 }) : null)
    })) : null)
}

function starsText(level) {
  const n = Math.max(1, Math.min(5, Number(level) || 1))
  return '★'.repeat(n) + '☆'.repeat(5 - n)
}

function formatDate(value, withTime) {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return String(value)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  if (!withTime) return `${y}/${m}/${d}`
  return `${y}/${m}/${d} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function formatShortDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`
}

function dayDiffFromToday(iso) {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const target = new Date(date)
  target.setHours(0, 0, 0, 0)
  return Math.round((target.getTime() - start.getTime()) / 86400000)
}

function dueText(item) {
  if (!item.nextReviewAt) return '已完成全部复习轮次'
  const diff = dayDiffFromToday(item.nextReviewAt)
  const date = formatShortDate(item.nextReviewAt)
  if (diff === null) return '等待排期'
  if (diff < 0) return `${date} 起已到期 · 已超过 ${Math.abs(diff)} 天`
  if (diff === 0) return `今天到期 · ${date}`
  return `${date} 到期 · 还有 ${diff} 天`
}

function reviewRoundText(item) {
  if (item.reviewRound === 0) return '尚未开始复习'
  return `第 ${item.reviewRound} / 6 轮`
}

function subjectLabel(subject, fallback) {
  const key = String(subject || '').toLowerCase()
  return SUBJECT_LABELS[key] || fallback || subject || '其他'
}

function toSuperscript(value) {
  const map = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ' }
  return Array.from(String(value)).map((ch) => map[ch] || ch).join('')
}

function toSubscript(value) {
  const map = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' }
  return Array.from(String(value)).map((ch) => map[ch] || ch).join('')
}

function formatMath(expr) {
  let s = String(expr || '').trim()
  let guard = 0
  while (/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/.test(s) && guard < 8) {
    s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)')
    guard += 1
  }
  const symbols = {
    cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥',
    ne: '≠', neq: '≠', approx: '≈', pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', theta: 'θ',
    lambda: 'λ', mu: 'μ', sigma: 'σ', omega: 'ω', degree: '°', circ: '°', to: '→',
    rightarrow: '→', leftarrow: '←', because: '∵', therefore: '∴', in: '∈', notin: '∉',
    infty: '∞', angle: '∠', triangle: '△', perp: '⊥', parallel: '∥', sum: '∑', prod: '∏',
    int: '∫', lim: 'lim', log: 'log', ln: 'ln', sin: 'sin', cos: 'cos', tan: 'tan',
  }
  s = s
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)')
    .replace(/\\text\s*\{([^{}]+)\}/g, '$1')
    .replace(/\\mathrm\s*\{([^{}]+)\}/g, '$1')
    .replace(/\\mathbb\s*\{R\}/g, 'ℝ')
    .replace(/\\left|\\right/g, '')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/\\([A-Za-z]+)/g, (match, name) => symbols[name] || name)
    .replace(/\^\{([^{}]+)\}/g, (_, p) => toSuperscript(p))
    .replace(/\^([0-9+\-n])/g, (_, p) => toSuperscript(p))
    .replace(/_\{([^{}]+)\}/g, (_, p) => toSubscript(p))
    .replace(/_([0-9+\-])/g, (_, p) => toSubscript(p))
    .replace(/[{}]/g, '')
  return s.replace(/\\\\/g, '\n')
}

function RichText({ text, className, onImageClick }) {
  const raw = String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]{0,3}[-*+][ \t]+/gm, '• ')
  const pattern = /(!\[[^\]\n]*\]\([^)\n]+\)|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\*\*[^*\n]+\*\*|`[^`\n]+`|\[图\])/g
  const nodes = []
  let last = 0
  let match
  let key = 0
  while ((match = pattern.exec(raw))) {
    if (match.index > last) nodes.push(raw.slice(last, match.index))
    const token = match[0]
    if (token.startsWith('![')) {
      const imageMatch = /^!\[([^\]]*)\]\(([^)\n]+)\)$/.exec(token)
      const alt = imageMatch ? imageMatch[1].trim() : ''
      const src = imageMatch ? imageMatch[2].trim() : ''
      if (!src || /^kp-figure:/i.test(src)) {
        nodes.push(h('span', { key: key++, className: 'kp-figure-chip', title: 'OCR 识别到插图，请对照原题图' }, '图'))
      } else {
        nodes.push(h('img', {
          key: key++,
          className: 'kp-rich-img',
          src,
          alt: alt || '题目插图',
          title: onImageClick ? '点击放大' : undefined,
          onClick: onImageClick ? () => onImageClick(src) : undefined,
        }))
      }
    } else if (token === '[图]') {
      nodes.push(h('span', { key: key++, className: 'kp-figure-chip', title: 'OCR 识别到插图，请对照原题图' }, '图'))
    } else if (token.startsWith('**')) {
      nodes.push(h('strong', { key: key++ }, token.slice(2, -2)))
    } else if (token.startsWith('`')) {
      nodes.push(h('code', { key: key++, className: 'kp-inline-code' }, token.slice(1, -1)))
    } else {
      let inner = token
      if (token.startsWith('$$')) inner = token.slice(2, -2)
      else if (token.startsWith('$')) inner = token.slice(1, -1)
      else if (token.startsWith('\\(')) inner = token.slice(2, -2)
      else if (token.startsWith('\\[')) inner = token.slice(2, -2)
      nodes.push(h('span', { key: key++, className: 'kp-math' }, formatMath(inner)))
    }
    last = match.index + token.length
  }
  if (last < raw.length) nodes.push(raw.slice(last))
  return h('span', { className: cx('kp-rich', className) }, nodes)
}

async function api(method, path, body) {
  const init = { method, credentials: 'same-origin', cache: 'no-store', headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response
  try {
    response = await fetch(`${API_BASE}${path}`, init)
  } catch (error) {
    const err = new Error('网络连接失败，请检查本机服务是否仍在运行。')
    err.code = 'KIDPILOT_NETWORK_ERROR'
    throw err
  }
  let payload = null
  try { payload = await response.json() } catch (_) { payload = null }
  if (!response.ok || !payload || payload.ok !== true) {
    const errInfo = payload && payload.error ? payload.error : payload
    const err = new Error((errInfo && errInfo.message) || `请求失败（HTTP ${response.status}）`)
    err.code = errInfo && errInfo.code
    err.details = errInfo && errInfo.details
    throw err
  }
  return payload.data !== undefined ? payload.data : payload
}

function humanError(error) {
  if (!error) return ''
  const code = error.code
  if (code === 'KIDPILOT_STORAGE_ERROR') return '本地保存失败：暂时无法写入学习记录，你的草稿仍保留在当前页面，请稍后重试。'
  if (code === 'KIDPILOT_NETWORK_ERROR') return '网络连接失败：请确认本机服务仍在运行，草稿没有丢失。'
  if (code === 'KIDPILOT_DUPLICATE_DETECTED') return '发现相似题目，请先选择合并为原题的新一次做错记录，或仍作为新题保存。'
  if (code === 'KIDPILOT_INVALID_INPUT' || code === 'KIDPILOT_INVALID_CANONICAL_ID') return `内容校验未通过：${error.message || '请检查填写内容。'}`
  if (code === 'KIDPILOT_MISTAKE_NOT_FOUND' || code === 'KIDPILOT_EXAM_NOT_FOUND' || code === 'KIDPILOT_SESSION_NOT_FOUND') return '这条记录可能已被删除或移动，请刷新页面后重试。'
  if (code === 'KIDPILOT_OCR_UNAVAILABLE') return '自动识别暂不可用：可以先用「手动输入」或「直接录入」补录这道题；如需自动识别，请让管理员在 DSH 中启用 OCR 识别服务并配置访问密钥（PADDLE_OCR_TOKEN）。'
  if (code === 'KIDPILOT_OCR_FAILED') {
    const detail = error.details && error.details.ocrMessage ? String(error.details.ocrMessage).replace(/[。.]$/, '') : ''
    return detail
      ? `AI 识别失败：${detail}。已添加的图片和草稿不会丢失，可稍后重试。`
      : '自动识别没有完成：可能是识别服务暂时不可用或网络问题，请稍后重试；已添加的图片和草稿不会丢失。'
  }
  if (code === 'KIDPILOT_LLM_UNAVAILABLE') return '当前 DSH 里还没有可用的模型服务：AI 判定和自动生成解答暂时用不了。请在 DSH 里登录账号或配置模型后再试；变式练习可先用「家长判定：做对 / 做错」手动记录。'
  if (code === 'KIDPILOT_LLM_FAILED') return error.message || 'AI 请求失败，请稍后重试；变式练习也可以先用「家长判定」手动记录。'
  if (code === 'KIDPILOT_CURRICULUM_UNAVAILABLE') return '课标知识点服务还没有挂载：暂时没法从知识点库里搜索。请确认 DSH 里的 curriculum MCP 服务已启用，或先把概念写成自定义知识点。'
  if (code === 'KIDPILOT_CURRICULUM_FAILED') return '知识点库请求失败，请稍后重试；也可以先把概念写成自定义知识点。'
  if (code === 'KIDPILOT_STORAGE_ERROR') return '本地保存失败，请稍后重试。'
  return error.message || String(error)
}

function copyText(text, onDone) {
  const value = String(text || '')
  const finish = () => { if (typeof onDone === 'function') onDone() }
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(value).then(finish).catch(() => finish())
  } else {
    try {
      const area = document.createElement('textarea')
      area.value = value
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    } catch (_) { /* clipboard is optional */ }
    finish()
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择。'))
    reader.readAsDataURL(file)
  })
}

function uploadLimitBytes(ctx) {
  const value = ctx && ctx.overview && ctx.overview.maxUploadImageBytes
  return typeof value === 'number' && value > 0 ? value : DEFAULT_MAX_UPLOAD_IMAGE_BYTES
}

function formatUploadLimit(bytes) {
  const megabytes = bytes / (1024 * 1024)
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`
}

function intakeMaxImages(ctx, config) {
  if (config && typeof config.maxImages === 'number' && config.maxImages > 0) return config.maxImages
  const value = ctx && ctx.overview && ctx.overview.maxIntakeImages
  return typeof value === 'number' && value > 0 ? value : DEFAULT_MAX_INTAKE_IMAGES
}

let intakeSeq = 0
let draftSeq = 0

function nextIntakeId() {
  intakeSeq += 1
  return `intake_${Date.now()}_${intakeSeq}`
}

function nextDraftId() {
  draftSeq += 1
  return `draft_${Date.now()}_${draftSeq}`
}

function filePreviewUrl(file) {
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') return URL.createObjectURL(file)
  } catch (_) { /* preview is optional */ }
  return ''
}

function releasePreview(url) {
  try {
    if (url && typeof url === 'string' && url.indexOf('blob:') === 0 && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url)
    }
  } catch (_) { /* preview cleanup is best effort */ }
}

function humanSize(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  if (value >= 1024) return `${Math.round(value / 1024)} KB`
  return `${value} B`
}

function downloadText(text, filename, mimeType) {
  const blob = new Blob([text], { type: mimeType || 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function readStoredRole() {
  try {
    const value = window.localStorage.getItem('kidpilot.role')
    return value === 'parent' ? 'parent' : 'student'
  } catch (_) { return 'student' }
}

function storeRole(role) {
  try { window.localStorage.setItem('kidpilot.role', role) } catch (_) { /* ignore */ }
}

function readStoredValue(key, fallback) {
  try {
    const value = window.localStorage.getItem(key)
    return value && String(value).trim() ? String(value) : fallback
  } catch (_) { return fallback }
}

function storeValue(key, value) {
  try {
    if (value) window.localStorage.setItem(key, String(value))
  } catch (_) { /* storage is optional */ }
}

function readStoredGradeTerm() {
  return readStoredValue('kidpilot.gradeTerm', '')
}

function storeGradeTerm(value) {
  storeValue('kidpilot.gradeTerm', value)
}

function readStoredSubject() {
  return readStoredValue('kidpilot.subject', '')
}

function storeSubject(value) {
  storeValue('kidpilot.subject', value)
}

function mistakeTypesOf(item) {
  if (!item) return []
  if (Array.isArray(item.mistakeTypes) && item.mistakeTypes.length > 0) return item.mistakeTypes.filter(Boolean)
  return item.mistakeType ? [item.mistakeType] : []
}

function optionsWithCurrent(options, current) {
  const value = String(current || '').trim()
  if (!value || options.indexOf(value) >= 0) return options
  return [value].concat(options)
}

function readVariantDraft(mistakeId) {
  try {
    const raw = window.localStorage.getItem(`kidpilot.variant.${mistakeId}`)
    return raw ? JSON.parse(raw) : null
  } catch (_) { return null }
}

function writeVariantDraft(mistakeId, draft) {
  try {
    const key = `kidpilot.variant.${mistakeId}`
    if (draft && (draft.variantStem || draft.variantAnswer || draft.variantSolution)) {
      window.localStorage.setItem(key, JSON.stringify(draft))
    } else {
      window.localStorage.removeItem(key)
    }
  } catch (_) { /* storage is optional */ }
}

function parseQuickText(text) {
  const raw = String(text || '').trim()
  if (!raw) return []
  const byBlank = raw.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  const chunks = byBlank.length > 1 ? byBlank : raw.split(/\n(?=\s*(?:\d+[.、)]|第\s*\d+\s*题))/).map((part) => part.trim()).filter(Boolean)
  return chunks.map((chunk) => {
    let stem = chunk
    let wrongAnswer = ''
    const answerMatch = chunk.match(/(?:我的答案|学生作答|错误作答|作答)\s*[:：]\s*([^\n]+)/)
    if (answerMatch) {
      wrongAnswer = answerMatch[1].trim()
      stem = chunk.replace(answerMatch[0], '').trim()
    }
    stem = stem.replace(/^\s*(?:\d+[.、)]|第\s*\d+\s*题)\s*/, '').trim()
    return {
      include: true, stem, wrongAnswer, answer: '', mistakeTypes: [], mistakeType: '', subject: readStoredSubject() || '数学', difficulty: 3,
      paperTier: '', gradeTerm: readStoredGradeTerm() || '七年级上', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
      gradingSource: null, ocrConfidence: null,
    }
  })
}

function decodeHtmlEntities(text) {
  const named = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…', mdash: '—', ndash: '–',
    times: '×', divide: '÷', minus: '−',
  }
  return String(text || '').replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body.charAt(0) === '#') {
      const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X'
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    const key = body.toLowerCase()
    return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : match
  })
}

function normalizeStemMarkup(text) {
  let s = String(text || '').replace(/\r\n?/g, '\n')
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  s = s.replace(/!\[[^\]]*\]\(\s*(?:\.?\/)?imgs\/[^)]*\)/gi, '[图]')
  s = s.replace(/!\[[^\]]*\]\(\s*[^)]*img_in_image_box_[^)]*\)/gi, '[图]')
  s = s.replace(/<img\b[^>]*>/gi, '[图]')
  s = s.replace(/<br\s*\/?>(?![ \t]*\n)/gi, '\n')
  s = s.replace(/<\/(?:p|div|li|h[1-6])\s*>(?![ \t]*\n)/gi, '\n')
  s = s.replace(/<\/?(?:p|div|section|article|header|footer|main|figure|figcaption|center|li|ul|ol|h[1-6])\b[^>]*>/gi, '')
  s = s.replace(/<\s*(?:strong|b)\b[^>]*>([\s\S]*?)<\s*\/\s*(?:strong|b)\s*>/gi, '**$1**')
  s = s.replace(/<\s*(?:em|i)\b[^>]*>([\s\S]*?)<\s*\/\s*(?:em|i)\s*>/gi, '*$1*')
  s = s.replace(/<\s*sup\b[^>]*>([\s\S]*?)<\s*\/\s*sup\s*>/gi, '^{$1}')
  s = s.replace(/<\s*sub\b[^>]*>([\s\S]*?)<\s*\/\s*sub\s*>/gi, '_{$1}')
  s = s.replace(/<\s*(?:td|th)\b[^>]*>/gi, '| ').replace(/<\s*\/\s*(?:td|th)\s*>/gi, ' ').replace(/<\s*\/\s*tr\s*>/gi, '\n')
  s = s.replace(/<\/?(?:table|thead|tbody|tfoot|tr|colgroup|col|caption)\b[^>]*>/gi, '')
  s = s.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>\n]*)?\/?>/g, '')
  s = decodeHtmlEntities(s)
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => `$${inner.trim()}$`)
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `$$${inner.trim()}$$`)
  s = s.replace(/\\left(?=[\s([{|.])/g, '').replace(/\\right(?=[)\]}|.])/g, '')
  s = s.replace(/\\(frac|sqrt|text|mathrm|mathbf|mathbb|overline|vec|begin|end)\s*\{/g, '\\$1{')
  s = s.replace(/\$\s+([^$\n]+?)\s+\$/g, (match, inner) => `$${inner}$`)
  s = s.split('\n').map((line) => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+$/g, '')).join('\n')
  s = s.replace(/[ \t]{2,}/g, ' ')
  s = s.replace(/\n{3,}/g, '\n\n')
  return s.trim()
}

function makeDraft(overrides) {
  const draft = Object.assign({
    id: nextDraftId(), include: true, stem: '', wrongAnswer: '', answer: '', mistakeType: '', mistakeTypes: [], subject: '', difficulty: 3,
    paperTier: '', gradeTerm: '', notebookId: '', topicTags: '', canonicalTopicIds: '', prerequisiteIds: '',
    gradingSource: null, ocrConfidence: null, originalImageRef: '', sourceName: '', sourcePage: 1,
  }, overrides || {})
  if (!Array.isArray(draft.mistakeTypes)) draft.mistakeTypes = mistakeTypesOf(draft)
  else if (draft.mistakeTypes.length === 0 && draft.mistakeType) draft.mistakeTypes = [draft.mistakeType]
  if (!String(draft.gradeTerm || '').trim()) draft.gradeTerm = readStoredGradeTerm() || '七年级上'
  if (!String(draft.subject || '').trim()) draft.subject = readStoredSubject() || '数学'
  return draft
}

function splitComma(value) {
  return String(value || '').split(/[,，、\n]+/).map((item) => item.trim()).filter(Boolean)
}

function parseHashTags(value) {
  const seen = new Set()
  const tags = []
  String(value || '').split('#').forEach((part) => {
    const tag = part.trim().replace(/^[,，、\s]+|[,，、\s]+$/g, '')
    if (!tag || seen.has(tag)) return
    seen.add(tag)
    tags.push(tag)
  })
  return tags
}

function Banner({ error, notice, onDismiss }) {
  if (!error && !notice) return null
  return h('div', { className: error ? 'kp-banner kp-banner-error' : 'kp-banner kp-banner-ok', role: error ? 'alert' : 'status' },
    h('div', { className: 'kp-banner-text' }, error ? humanError(error) : notice),
    h('button', { type: 'button', className: 'kp-icon-btn kp-icon-btn-sm', onClick: onDismiss, 'aria-label': '关闭提示' }, h(Icon, { name: 'close', size: 14 })))
}

function EmptyState({ title, text, actionLabel, onAction, icon }) {
  return h('div', { className: 'kp-empty-state' },
    h('div', { className: 'kp-empty-art' }, h('div', { className: 'kp-empty-circle' }, h(Icon, { name: icon || 'book', size: 34 }))),
    h('h3', { className: 'kp-empty-title' }, title),
    text ? h('p', { className: 'kp-empty-text' }, text) : null,
    actionLabel ? h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: onAction }, actionLabel) : null)
}

function Modal({ title, subtitle, onClose, children, wide, footer, className }) {
  return h('div', { className: 'kp-modal-backdrop', role: 'presentation', onMouseDown: (event) => { if (event.target === event.currentTarget && onClose) onClose() } },
    h('div', { className: cx('kp-modal', wide ? 'kp-modal-wide' : '', className || ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { className: 'kp-modal-head' },
        h('div', null,
          h('h2', { className: 'kp-modal-title' }, title),
          subtitle ? h('p', { className: 'kp-modal-sub' }, subtitle) : null),
        onClose ? h('button', { type: 'button', className: 'kp-icon-btn', onClick: onClose, 'aria-label': '关闭弹窗' }, h(Icon, { name: 'close', size: 18 })) : null),
      h('div', { className: 'kp-modal-body' }, children),
      footer ? h('div', { className: 'kp-modal-footer' }, footer) : null))
}

function Stars({ value, size }) {
  return h('span', { className: cx('kp-stars', size === 'sm' ? 'kp-stars-sm' : ''), title: `${value} 星难度` }, starsText(value))
}

function StarRating({ value, onChange, disabled }) {
  const level = Math.max(1, Math.min(5, Number(value) || 3))
  return h('div', { className: 'kp-star-rating', role: 'radiogroup', 'aria-label': '难度（1–5 星）' },
    [1, 2, 3, 4, 5].map((n) => h('button', {
      key: n, type: 'button', role: 'radio', 'aria-checked': level === n, 'aria-label': `${n} 星`,
      title: `${n} 星`, disabled: Boolean(disabled),
      className: cx('kp-star-btn', n <= level ? 'kp-star-btn-active' : ''),
      onClick: () => { if (!disabled) onChange(n) },
    }, n <= level ? '★' : '☆')),
    h('span', { className: 'kp-star-rating-label' }, `${level} 星`))
}

function MistakeTypeTags({ value, onChange }) {
  const selected = Array.isArray(value) ? value : []
  const toggle = (type) => {
    const next = selected.indexOf(type) >= 0
      ? selected.filter((entry) => entry !== type)
      : selected.concat([type])
    onChange(next)
  }
  return h('div', { className: 'kp-type-tags', role: 'group', 'aria-label': '错因（可多选）' },
    MISTAKE_TYPES.map((type) => h('button', {
      key: type, type: 'button', 'aria-pressed': selected.indexOf(type) >= 0,
      className: cx('kp-chip', selected.indexOf(type) >= 0 ? 'kp-chip-active' : ''),
      onClick: () => toggle(type),
    }, MISTAKE_LABELS[type] || type)))
}

function StatusBadge({ state, size }) {
  const meta = STATUS_META[state] || STATUS_META.new
  return h('span', { className: `kp-badge kp-badge-${meta.tone}${size === 'lg' ? ' kp-badge-status-lg' : ''}` }, meta.label)
}

function Segmented({ options, value, onChange, small }) {
  return h('div', { className: cx('kp-segmented', small ? 'kp-segmented-sm' : ''), role: 'tablist' },
    options.map((option) => h('button', {
      key: option.value, type: 'button', role: 'tab', 'aria-selected': value === option.value,
      className: cx('kp-segmented-btn', value === option.value ? 'kp-segmented-active' : ''),
      onClick: () => onChange(option.value),
    }, option.label)))
}

function CopyChip({ text, onCopied, label }) {
  return h('button', {
    type: 'button', className: 'kp-shortid', title: '点击复制短 ID',
    onClick: (event) => { event.stopPropagation(); copyText(text, () => { if (onCopied) onCopied(text) }) },
  }, h('span', null, label || text), h(Icon, { name: 'copy', size: 12 }))
}

function KidPilotMarkSvg(edge) {
  const size = typeof edge === 'number' && edge > 0 ? edge : 38
  const white = "M 248.395 214.410 C 246.648 215.181, 245.014 216.813, 244.659 218.141 C 244.312 219.438, 244.021 296.827, 244.014 390.115 L 244 559.730 246.073 562.365 L 248.145 565 272.323 564.985 C 297.448 564.969, 297.964 564.900, 299.850 561.316 L 301 559.131 301 498.766 L 301 438.400 302.200 437.200 C 302.860 436.540, 303.964 436, 304.653 436 C 305.342 436, 334.329 464.542, 369.068 499.427 C 403.808 534.311, 433.417 563.343, 434.866 563.942 L 437.500 565.030 473 564.765 L 508.500 564.500 508.500 561.864 L 508.500 559.228 432.509 482.578 C 390.713 440.420, 356.190 405.044, 355.791 403.964 C 355.391 402.884, 355.387 401.142, 355.782 400.092 C 356.177 399.043, 375.738 378.762, 399.250 355.022 L 442 311.860 442 309.169 L 442 306.479 424.740 289.239 L 407.479 272 404.486 272 L 401.492 272 354.496 319.062 C 328.648 344.945, 306.744 366.545, 305.819 367.060 L 304.139 367.996 302.569 366.427 L 301 364.857 301 291.539 L 301 218.222 299.123 215.904 L 297.247 213.586 274.373 213.312 L 251.500 213.038 248.395 214.410"
  const blue = "M 494 216.655 C 468.255 219.123, 466.118 219.689, 453.068 227.504 C 441.153 234.639, 430.478 244.053, 429.429 248.351 L 428.733 251.202 430.116 254.069 C 433.966 262.045, 458.481 285, 463.150 285 C 465.717 285, 472.463 281.498, 477.923 277.331 C 480.356 275.474, 484.815 273.237, 487.833 272.360 L 493.320 270.765 504.910 271.231 L 516.500 271.697 521.573 273.685 C 527.255 275.912, 536.306 282.671, 539.619 287.162 C 540.820 288.789, 543.728 294.706, 546.081 300.310 L 550.360 310.500 550.402 317.665 L 550.444 324.830 545.150 335.481 L 539.855 346.133 524.604 361.816 C 516.217 370.442, 494.471 392.415, 476.280 410.644 L 443.205 443.788 442.546 446.790 L 441.887 449.793 443.435 453.500 L 444.984 457.206 494.242 506.662 C 521.334 533.863, 544.715 556.766, 546.200 557.559 C 549.463 559.300, 553.721 559.362, 556.691 557.711 C 560.112 555.809, 578.978 537.943, 582.150 533.600 L 585 529.700 585 525.500 L 585 521.300 582.129 517.400 C 580.550 515.255, 567.048 501.246, 552.125 486.268 C 523.203 457.240, 521.010 454.595, 521.004 448.741 L 521 444.983 526.698 438.741 C 529.832 435.309, 543.276 421.609, 556.574 408.298 L 580.752 384.096 586.245 375.798 C 593.657 364.603, 594.517 362.775, 599.755 347.090 L 604.294 333.500 604.326 315 L 604.359 296.500 601.298 289.500 C 599.614 285.650, 597.673 280.700, 596.983 278.500 C 594.046 269.131, 583.581 252.746, 575.856 245.423 C 567.223 237.240, 557.766 229.815, 554 228.263 C 552.075 227.469, 548.406 225.492, 545.847 223.868 C 539.856 220.067, 537.031 219.295, 522.530 217.490 C 511.395 216.104, 502.477 215.843, 494 216.655"
  return h('svg', {
    width: size, height: size, viewBox: '0 0 512 512', role: 'img',
    'aria-label': 'KidPilot',
  },
    h('rect', { width: 512, height: 512, rx: 114, fill: '#020203' }),
    h('g', { transform: 'translate(-94.59 -66.54) scale(0.83)' },
      h('path', { d: white, fill: '#FFFFFF', fillRule: 'evenodd' }),
      h('path', { d: blue, fill: '#23ABE2', fillRule: 'evenodd' }),
    ),
  )
}

function Topbar({ view, overview, role, onNavigate, onToggleRole, onOpenSettings }) {
  const due = overview ? overview.dueCount : 0
  return h('header', { className: 'kp-topbar' },
    h('div', { className: 'kp-brand' },
      h('div', { className: 'kp-logo' }, KidPilotMarkSvg(38)),
      h('div', { className: 'kp-brand-copy' },
        h('div', { className: 'kp-brand-title' }, 'KidPilot'),
        h('div', { className: 'kp-brand-sub' }, '家庭学习工作台'))),
    h('nav', { className: 'kp-topnav', 'aria-label': '主导航' },
      NAV_ITEMS.map((item) => h('button', {
        key: item.key, type: 'button',
        className: cx('kp-navbtn', view === item.key || (view === 'detail' && item.key === 'notebook') ? 'kp-navbtn-active' : ''),
        onClick: () => onNavigate(item.key),
      }, h(Icon, { name: item.icon, size: 17 }), h('span', null, item.label),
      item.key === 'review' && due > 0 ? h('span', { className: 'kp-nav-badge' }, due > 99 ? '99+' : String(due)) : null))),
    h('div', { className: 'kp-top-actions' },
      h('button', { type: 'button', className: 'kp-role-pill', onClick: onToggleRole, title: '切换学生/家长视角' },
        h('span', { className: 'kp-role-avatar' }, role === 'student' ? '学' : '家'),
        h('span', { className: 'kp-role-label' }, role === 'student' ? '学生视角' : '家长视角')),
      h('button', { type: 'button', className: 'kp-icon-btn kp-settings-btn', onClick: onOpenSettings, 'aria-label': '打开设置', title: '设置' }, h(Icon, { name: 'settings', size: 19 }))))
}

function BottomNav({ view, overview, onNavigate }) {
  const due = overview ? overview.dueCount : 0
  return h('nav', { className: 'kp-bottomnav', 'aria-label': '移动端导航' },
    NAV_ITEMS.map((item) => h('button', {
      key: item.key, type: 'button',
      className: cx('kp-bottomnav-btn', view === item.key || (view === 'detail' && item.key === 'notebook') ? 'kp-bottomnav-active' : ''),
      onClick: () => onNavigate(item.key),
    }, h('span', { className: 'kp-bottomnav-icon' }, h(Icon, { name: item.icon, size: 20 }),
      item.key === 'review' && due > 0 ? h('span', { className: 'kp-bottomnav-badge' }, due > 99 ? '99+' : String(due)) : null),
    h('span', null, item.label))))
}

/* ------------------------------- Intake view ------------------------------- */

function ImageLightbox({ src, alt, onClose }) {
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState(null)
  const dragRef = useRef(null)
  const changeZoom = (delta) => setZoom((value) => Math.max(0.25, Math.min(4, Math.round((value + delta) * 100) / 100)))
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onKey = (event) => {
      const target = event.target
      const tag = target && target.tagName ? String(target.tagName).toLowerCase() : ''
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)
      if (typing) return
      if (event.key === 'Escape') { if (onClose) onClose() }
      else if (event.key === '+' || event.key === '=') changeZoom(0.25)
      else if (event.key === '-') changeZoom(-0.25)
      else if (event.key === '0') setZoom(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  if (!src) return null
  const startDrag = (event) => {
    if (typeof window === 'undefined') return
    if (event.button !== undefined && event.button !== 0) return
    const target = event.target
    if (target && target.closest && target.closest('button')) return
    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const panel = event.currentTarget && event.currentTarget.parentElement
    const rect = panel && panel.getBoundingClientRect ? panel.getBoundingClientRect() : { left: 0, top: 0 }
    const originX = pos ? pos.x : rect.left
    const originY = pos ? pos.y : rect.top
    const onMove = (moveEvent) => {
      const x = Math.max(4, Math.min((window.innerWidth || 1280) - 80, originX + moveEvent.clientX - startX))
      const y = Math.max(4, Math.min((window.innerHeight || 800) - 60, originY + moveEvent.clientY - startY))
      dragRef.current = { x, y }
      setPos({ x, y })
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const style = pos ? { left: `${pos.x}px`, top: `${pos.y}px`, right: 'auto' } : undefined
  return h('div', {
    className: 'kp-lightbox kp-lightbox-floating', role: 'dialog', 'aria-modal': 'false', 'aria-label': '原题图片放大预览',
    style,
  },
  h('div', { className: 'kp-lightbox-toolbar', onMouseDown: startDrag, title: '按住空白处拖动窗口；右下角拖动可调整窗口大小' },
    h('span', { className: 'kp-lightbox-title' }, '原题图 · 可拖动'),
    h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '缩小（最低 25%）', onClick: () => changeZoom(-0.25) }, '缩小'),
    h('span', { className: 'kp-lightbox-zoom' }, `${Math.round(zoom * 100)}%`),
    h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '放大（最高 400%）', onClick: () => changeZoom(0.25) }, '放大'),
    h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '还原到默认 100%', onClick: () => setZoom(1) }, '还原'),
    h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary', onClick: onClose }, '关闭')),
  h('div', { className: 'kp-lightbox-stage', style: { justifyContent: zoom > 1 ? 'flex-start' : 'center' } },
    h('div', { className: 'kp-lightbox-canvas', style: { width: `${Math.round(zoom * 100)}%` } },
      h('img', { src, alt: alt || '原题图片放大预览', className: 'kp-lightbox-img' }))))
}

function cropImageRegion(imgEl, rect) {
  if (typeof document === 'undefined' || !imgEl || !rect) return null
  const naturalWidth = imgEl.naturalWidth || imgEl.width || 0
  const naturalHeight = imgEl.naturalHeight || imgEl.height || 0
  if (!naturalWidth || !naturalHeight) return null
  const sx = Math.max(0, Math.round(rect.x * naturalWidth))
  const sy = Math.max(0, Math.round(rect.y * naturalHeight))
  const sw = Math.max(1, Math.min(naturalWidth - sx, Math.round(rect.w * naturalWidth)))
  const sh = Math.max(1, Math.min(naturalHeight - sy, Math.round(rect.h * naturalHeight)))
  const scale = Math.min(1, 1800 / Math.max(sw, sh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sw * scale))
  canvas.height = Math.max(1, Math.round(sh * scale))
  const context = canvas.getContext ? canvas.getContext('2d') : null
  if (!context) return null
  context.drawImage(imgEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.92)
}

function ImportModal({ drafts: initialDrafts, image, images, autoConfirm, ctx, onClose, onDone, onDraftRemoved }) {
  const [drafts, setDrafts] = useState(() => (initialDrafts || []).map((item) => makeDraft(item)))
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [dup, setDup] = useState(null)
  const [resolutions, setResolutions] = useState({})
  const [modalError, setModalError] = useState(null)
  const [legacyRef, setLegacyRef] = useState(null)
  const [zoomOpen, setZoomOpen] = useState(false)
  const [solving, setSolving] = useState(false)
  const [solveError, setSolveError] = useState(null)
  const [zoomSrc, setZoomSrc] = useState(null)
  const [handwriteOpen, setHandwriteOpen] = useState(false)
  const [handwriteBusy, setHandwriteBusy] = useState(false)
  const [handwriteError, setHandwriteError] = useState(null)
  const [handwriteRect, setHandwriteRect] = useState(null)
  const handwriteImgRef = useRef(null)
  const handwriteDragRef = useRef(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const openLightbox = (src) => {
    if (!src) return
    setZoomSrc(src)
    setZoomOpen(true)
  }
  const closeLightbox = () => {
    setZoomOpen(false)
    setZoomSrc(null)
  }
  const startHandwriteSelect = (event) => {
    if (handwriteBusy || typeof window === 'undefined') return
    if (event.button !== undefined && event.button !== 0) return
    const stage = event.currentTarget
    const bounds = stage && stage.getBoundingClientRect ? stage.getBoundingClientRect() : null
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return
    event.preventDefault()
    const pointOf = (ev) => ({
      x: Math.max(0, Math.min(1, (ev.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (ev.clientY - bounds.top) / bounds.height)),
    })
    const start = pointOf(event)
    const apply = (ev) => {
      const now = pointOf(ev)
      const rect = {
        x: Math.min(start.x, now.x),
        y: Math.min(start.y, now.y),
        w: Math.abs(now.x - start.x),
        h: Math.abs(now.y - start.y),
      }
      handwriteDragRef.current = rect
      setHandwriteRect(rect)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', apply)
      window.removeEventListener('mouseup', onUp)
      const rect = handwriteDragRef.current
      if (!rect || rect.w < 0.02 || rect.h < 0.02) setHandwriteRect(null)
    }
    apply(event)
    window.addEventListener('mousemove', apply)
    window.addEventListener('mouseup', onUp)
  }
  const recognizeHandwrite = async () => {
    if (handwriteBusy || busy || solving) return
    const img = handwriteImgRef.current
    const rect = handwriteRect
    if (!img || !rect || rect.w < 0.02 || rect.h < 0.02) {
      ctx.showToast('请先在原图上按住鼠标拖动框选学生手写区域。')
      return
    }
    const dataUrl = cropImageRegion(img, rect)
    if (!dataUrl) {
      ctx.showToast('当前环境无法裁剪图片，请直接手动填写错误作答。')
      return
    }
    setHandwriteError(null)
    setHandwriteBusy(true)
    try {
      const result = await api('POST', '/intake/recognize-region', { dataUrl, mode: 'ocr' })
      const text = String(result && result.text ? result.text : '').trim()
      if (!text) {
        ctx.showToast('框选区域没有识别到文字，请调整范围后重试。')
      } else {
        setField('wrongAnswer', text)
        ctx.showToast('已识别手写内容并填入「错误作答」，请核对。')
      }
    } catch (error) {
      setHandwriteError(error)
    } finally {
      setHandwriteBusy(false)
    }
  }
  const current = drafts[index] || drafts[0] || makeDraft()
  const notebooks = (ctx.overview && ctx.overview.notebooks) || []
  const imageList = Array.isArray(images) && images.length > 0
    ? images
    : image && (image.ref || image.dataUrl) ? [image] : []
  const imageByRef = {}
  imageList.forEach((entry) => { if (entry && entry.ref) imageByRef[entry.ref] = entry })
  const currentImage = (current.originalImageRef && imageByRef[current.originalImageRef])
    || (image && image.dataUrl ? image : null)
    || imageList[0]
    || null
  const imageSrc = (entry) => entry
    ? (entry.previewUrl || entry.dataUrl || (entry.ref ? `${API_BASE}/uploads/${encodeURIComponent(entry.ref)}` : ''))
    : ''
  const currentImageSrc = imageSrc(currentImage)
  const currentImageOrdinal = Math.max(1, imageList.findIndex((entry) => currentImage && entry.ref === currentImage.ref) + 1)

  let labelImageNo = 0
  let labelQuestionNo = 0
  let previousRef = '__start__'
  const draftLabels = drafts.map((draft) => {
    const ref = draft.originalImageRef || '__single__'
    if (ref !== previousRef) {
      previousRef = ref
      labelImageNo += 1
      labelQuestionNo = 0
    }
    labelQuestionNo += 1
    return { imageNo: labelImageNo, questionNo: labelQuestionNo }
  })

  const setField = (field, value) => {
    setDrafts((items) => items.map((item, i) => (i === index ? Object.assign({}, item, { [field]: value }) : item)))
    if (dup) setDup(null)
    if (resolutions[index]) {
      const next = Object.assign({}, resolutions)
      delete next[index]
      setResolutions(next)
    }
  }

  const patchCurrent = (patch) => {
    setDrafts((items) => items.map((item, i) => (i === index ? Object.assign({}, item, patch) : item)))
    if (dup) setDup(null)
    if (resolutions[index]) {
      const next = Object.assign({}, resolutions)
      delete next[index]
      setResolutions(next)
    }
  }

  const fixFormula = () => {
    const before = String(current.stem || '')
    const after = normalizeStemMarkup(before)
    if (after === before) {
      ctx.showToast('题干排版没有需要修复的地方。')
      return
    }
    setField('stem', after)
    ctx.showToast('已整理题干排版：HTML 转为 Markdown/LaTeX，并规范了公式。')
  }

  const regenerateSolution = async () => {
    if (solving || busy) return
    const stem = String(current.stem || '').trim()
    if (!stem) {
      ctx.showToast('请先填写题干，再重新生成解答。')
      return
    }
    setSolveError(null)
    setSolving(true)
    try {
      const result = await api('POST', '/intake/solve', { stem })
      const hasExisting = Boolean(String(current.answer || '').trim())
      if (hasExisting && typeof window !== 'undefined' && typeof window.confirm === 'function'
        && !window.confirm('重新生成参考答案会覆盖当前答案，确定继续吗？')) {
        return
      }
      patchCurrent({
        answer: result.answer || current.answer || '',
        solution: result.solution || current.solution || '',
      })
      ctx.showToast(`已生成参考答案${result.model ? `（${result.model}）` : ''}，请核对后入库。`)
    } catch (error) {
      setSolveError(error)
    } finally {
      setSolving(false)
    }
  }

  const addDraft = () => {
    setDrafts((items) => items.concat([makeDraft({
      gradeTerm: current.gradeTerm || readStoredGradeTerm() || '七年级上',
      subject: current.subject || readStoredSubject() || '数学',
      originalImageRef: current.originalImageRef || '',
      sourceName: current.sourceName || '',
      notebookId: current.notebookId || '',
    })]))
    setIndex(drafts.length)
    setDup(null)
    setResolutions({})
    setPendingDelete(null)
  }

  const removeDraft = (i) => {
    const removed = drafts[i]
    setDrafts((items) => items.filter((_, idx) => idx !== i))
    setIndex((old) => Math.max(0, Math.min(old > i ? old - 1 : old, drafts.length - 2)))
    setDup(null)
    setResolutions({})
    setPendingDelete(null)
    if (removed && removed.id && typeof onDraftRemoved === 'function') onDraftRemoved(removed.id)
  }

  const toggleAll = (checked) => {
    setDrafts((items) => items.map((item) => Object.assign({}, item, { include: checked })))
  }

  const applyBulkNotebook = (value) => {
    if (!value) return
    const notebookId = value === '__default__' ? '' : value
    const target = notebookId ? notebooks.find((notebook) => notebook.id === notebookId) : null
    setDrafts((items) => items.map((item) => (item.include ? Object.assign({}, item, { notebookId }) : item)))
    ctx.showToast(`已把勾选的 ${includedCount} 道题批量放入「${target ? target.name : '默认错题本'}」。`)
  }

  const jumpToImage = (ref) => {
    const firstIndex = drafts.findIndex((draft) => draft.originalImageRef === ref)
    if (firstIndex >= 0) {
      setIndex(firstIndex)
      setDup(null)
    }
  }

  const saveAll = async (chosenResolutions) => {
    setBusy(true)
    setModalError(null)
    try {
      const includedIndexes = []
      for (let i = 0; i < drafts.length; i += 1) {
        const draft = drafts[i]
        if (!draft.include) continue
        if (!String(draft.stem || '').trim()) {
          setIndex(i)
          throw new Error(`第 ${i + 1} 题的题干不能为空。`)
        }
        includedIndexes.push(i)
      }
      if (includedIndexes.length === 0) throw new Error('请至少勾选一道题再加入错题本。')

      const unresolved = []
      for (const i of includedIndexes) {
        const draft = drafts[i]
        const stem = String(draft.stem || '').trim()
        const check = await api('POST', '/mistakes/check-dup', { stem, wrongAnswer: draft.wrongAnswer || undefined })
        if (check.duplicate && !chosenResolutions[i]) {
          unresolved.push({ index: i, candidate: check.candidate, threshold: check.threshold, stem, wrongAnswer: draft.wrongAnswer || '' })
        }
      }
      if (unresolved.length > 0) {
        const first = unresolved[0]
        setIndex(first.index)
        setDup(Object.assign({}, first, { remaining: unresolved.length - 1, unresolved }))
        setBusy(false)
        return
      }

      let fallbackRef = legacyRef
      if (!fallbackRef && image && image.dataUrl && drafts.some((draft) => !draft.originalImageRef)) {
        const uploaded = await api('POST', '/uploads', { dataUrl: image.dataUrl, fileName: image.name || 'question.png' })
        fallbackRef = uploaded.ref
        setLegacyRef(fallbackRef)
      }

      const results = []
      const savedIds = []
      for (const i of includedIndexes) {
        const draft = drafts[i]
        const stem = String(draft.stem || '').trim()
        const payload = {
          stem,
          wrongAnswer: draft.wrongAnswer || undefined,
          answer: draft.answer || undefined,
          solution: draft.solution || undefined,
          mistakeTypes: mistakeTypesOf(draft),
          subject: draft.subject || undefined,
          difficulty: Number(draft.difficulty) || 3,
          paperTier: draft.paperTier || undefined,
          gradeTerm: draft.gradeTerm || undefined,
          topicTags: parseHashTags(draft.topicTags),
          canonicalTopicIds: splitComma(draft.canonicalTopicIds),
          prerequisiteIds: splitComma(draft.prerequisiteIds),
          gradingSource: draft.gradingSource || undefined,
          ocrConfidence: draft.ocrConfidence,
          mergeIfDuplicate: chosenResolutions[i] === 'merge',
        }
        const ref = draft.originalImageRef || fallbackRef
        if (ref) payload.originalImageRef = ref
        if (draft.notebookId) payload.notebookId = draft.notebookId
        if (draft.ocrConfidence !== null && draft.ocrConfidence !== '' && draft.ocrConfidence !== undefined) {
          payload.ocrConfidence = Number(draft.ocrConfidence)
        }
        const result = await api('POST', '/mistakes', payload)
        results.push(result)
        if (draft.id) savedIds.push(draft.id)
      }
      setBusy(false)
      if (onDone) onDone(results, savedIds)
    } catch (error) {
      setBusy(false)
      setModalError(error)
    }
  }

  useEffect(() => {
    if (autoConfirm) void saveAll({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const includedDrafts = drafts.filter((draft) => draft.include)
  const includedCount = includedDrafts.length
  const commonNotebookId = includedDrafts.length > 0
    && includedDrafts.every((draft) => (draft.notebookId || '') === (includedDrafts[0].notebookId || ''))
    ? (includedDrafts[0].notebookId || '__default__')
    : ''
  const subtitle = `共 ${imageList.length || 0} 张图 · ${drafts.length} 道题 · 已选 ${includedCount} 道。核对后才写入本地错题本。`

  return h(React.Fragment, null,
  h(Modal, {
    title: '确认录入错题',
    subtitle,
    onClose: busy ? null : onClose,
    wide: true,
    className: zoomOpen ? 'kp-modal-zoom-open' : '',
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || solving || includedCount === 0, onClick: () => saveAll(resolutions) },
        busy ? '正在保存…' : `确认入库（${includedCount} 题）`)),
  },
  modalError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, humanError(modalError))) : null,
  h('div', { className: 'kp-import-layout' },
    h('div', { className: 'kp-import-side' },
      currentImageSrc ? h('div', { className: 'kp-original-preview' },
        h('button', {
          type: 'button', className: 'kp-original-zoom', title: '点击放大查看原图', 'aria-label': '放大查看原题图片',
          onClick: () => openLightbox(currentImageSrc),
        },
          h('img', { src: currentImageSrc, alt: '原题图片预览' }),
          h('span', { className: 'kp-original-zoom-hint' }, h(Icon, { name: 'search', size: 12 }), '点击放大')),
        h('div', { className: 'kp-preview-note' }, h(Icon, { name: 'lock', size: 12 }), imageList.length > 1 ? `图 ${currentImageOrdinal} / ${imageList.length} · 仅本地预览` : '仅本地预览，入库时只保存受控文件名')) : null,
      imageList.length > 1 ? h('div', { className: 'kp-import-image-strip' },
        imageList.map((entry, i) => h('button', {
          key: entry.ref || i, type: 'button',
          className: cx('kp-import-image-thumb', currentImage && entry.ref === currentImage.ref ? 'kp-import-image-thumb-active' : ''),
          title: entry.name || `图 ${i + 1}`,
          onClick: () => jumpToImage(entry.ref),
        }, h('img', { src: imageSrc(entry), alt: `图 ${i + 1}` }), h('span', null, `图 ${i + 1}`)))) : null,
      drafts.length > 0 ? h('div', { className: 'kp-import-bulk' },
        h('label', { className: 'kp-check' },
          h('input', { type: 'checkbox', checked: includedCount === drafts.length && drafts.length > 0, onChange: (event) => toggleAll(event.target.checked) }),
          h('span', null, '全选')),
        h('span', { className: 'kp-hint' }, `已选 ${includedCount} / ${drafts.length} 道`),
        h('label', { className: 'kp-import-bulk-select' },
          h('span', { className: 'kp-mini-label' }, '批量放入错题本'),
          h(Select, { className: 'kp-dd-sm kp-dd-full', value: commonNotebookId, onChange: (value) => applyBulkNotebook(value), ariaLabel: '批量放入错题本', options: [{ value: '', label: '每道题分别设置…' }, { value: '__default__', label: '默认错题本' }].concat(notebooks.map((notebook) => ({ value: notebook.id, label: `${notebook.name} · ${notebook.stage}` }))) })),
        h('span', { className: 'kp-hint' }, `只改已勾选的 ${includedCount} 道题；右侧「放入错题本」只改当前题。`)) : null,
      drafts.length > 0 ? h('div', { className: 'kp-import-tabs kp-import-tabs-scroll' },
        drafts.map((draft, i) => h('div', { key: draft.id || i, className: cx('kp-import-tab', i === index ? 'kp-import-tab-active' : '', pendingDelete === i ? 'kp-import-tab-pending' : '') },
          h('label', { className: 'kp-check' }, h('input', { type: 'checkbox', checked: draft.include, onChange: (event) => setDrafts((items) => items.map((it, idx) => idx === i ? Object.assign({}, it, { include: event.target.checked }) : it)) })),
          h('button', { type: 'button', className: 'kp-linkbtn', title: draft.sourceName || '', onClick: () => { setIndex(i); setDup(null); setPendingDelete(null) } },
            imageList.length > 1 ? `图 ${draftLabels[i].imageNo} · 题 ${draftLabels[i].questionNo}` : `第 ${i + 1} 题`),
          h('button', {
            type: 'button', className: cx('kp-icon-btn kp-icon-btn-sm', pendingDelete === i ? 'kp-icon-btn-danger' : ''),
            title: pendingDelete === i ? '再点一次取消，或点下方「确认移除」' : '这道题不需要录入？点 X 后还需确认移除',
            'aria-label': '删除这道题',
            onClick: () => { setIndex(i); setDup(null); setPendingDelete((old) => (old === i ? null : i)) },
          }, h(Icon, { name: 'close', size: 12 }))))) : null,
      pendingDelete !== null && drafts[pendingDelete] ? h('div', { className: 'kp-delete-confirm', role: 'alertdialog', 'aria-label': '确认移除这道题' },
        h('div', { className: 'kp-delete-confirm-text' },
          `确定不录入${imageList.length > 1 ? `图 ${draftLabels[pendingDelete].imageNo} · 题 ${draftLabels[pendingDelete].questionNo}` : `第 ${pendingDelete + 1} 题`}吗？移除后不会再出现在录入列表。`),
        h('div', { className: 'kp-row kp-row-wrap' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', onClick: () => { const target = pendingDelete; setPendingDelete(null); removeDraft(target) } }, '确认移除'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setPendingDelete(null) }, '取消'))) : null,
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-dashed', onClick: addDraft }, h(Icon, { name: 'plus', size: 14 }), '拆出另一道题'),
      h('div', { className: 'kp-privacy-mini' }, h(Icon, { name: 'lock', size: 13 }), '上传前请裁剪姓名、学校与班级。外部识别时，图片或文字会发送到你配置的服务端点。')),
    h('div', { className: 'kp-import-form' },
      dup ? h('div', { className: 'kp-dup-card' },
        h('div', { className: 'kp-dup-title' }, h(Icon, { name: 'alert', size: 16 }), `发现相似题目 · 相似度 ${Math.round(dup.candidate.similarity * 100)}%${dup.remaining > 0 ? ` · 还有 ${dup.remaining} 道待确认` : ''}`),
        h('div', { className: 'kp-dup-grid' },
          h('div', { className: 'kp-dup-box' },
            h('div', { className: 'kp-mini-label' }, `已有错题 · ${dup.candidate.shortId}`),
            h('div', { className: 'kp-dup-stem' }, h(RichText, { text: dup.candidate.stem })),
            dup.candidate.wrongAnswer ? h('div', { className: 'kp-dup-wrong' }, h('div', { className: 'kp-mini-label' }, '错误作答'), h('div', { className: 'kp-dup-wrong-text' }, h(RichText, { text: dup.candidate.wrongAnswer }))) : null),
          h('div', { className: 'kp-dup-box kp-dup-box-new' },
            h('div', { className: 'kp-mini-label' }, '本次录入'),
            h('div', { className: 'kp-dup-stem' }, h(RichText, { text: dup.stem, onImageClick: openLightbox })),
            dup.wrongAnswer ? h('div', { className: 'kp-dup-wrong' }, h('div', { className: 'kp-mini-label' }, '错误作答'), h('div', { className: 'kp-dup-wrong-text' }, h(RichText, { text: dup.wrongAnswer }))) : null)),
        dup.candidate.wrongAnswerSame === false
          ? h('div', { className: 'kp-dup-note' }, '题干相同，但错误作答不同：合并时会保留原错误作答，并把本次错答单独记录在错题详情中，方便以后回顾。')
          : null,
        h('div', { className: 'kp-dup-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => { const next = Object.assign({}, resolutions, { [dup.index]: 'merge' }); setResolutions(next); setDup(null); void saveAll(next) } }, dup.candidate.wrongAnswerSame === false ? '合并到原题并记录本次错答' : '合并为原题的新一次做错记录'),
          h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: () => { const next = Object.assign({}, resolutions, { [dup.index]: 'new' }); setResolutions(next); setDup(null); void saveAll(next) } }, '仍作为新题保存'),
          dup.unresolved && dup.unresolved.length > 1 ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => {
            const next = Object.assign({}, resolutions)
            dup.unresolved.forEach((entry) => { next[entry.index] = 'merge' })
            setResolutions(next); setDup(null); void saveAll(next)
          } }, `其余 ${dup.remaining} 道全部合并`) : null,
          dup.unresolved && dup.unresolved.length > 1 ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => {
            const next = Object.assign({}, resolutions)
            dup.unresolved.forEach((entry) => { next[entry.index] = 'new' })
            setResolutions(next); setDup(null); void saveAll(next)
          } }, `其余 ${dup.remaining} 道全部作为新题`) : null)) : null,
      current.ocrConfidence !== null && current.ocrConfidence !== '' && Number(current.ocrConfidence) < 0.85 ? h('div', { className: 'kp-low-confidence' },
        h(Icon, { name: 'alert', size: 15 }),
        h('span', null, '这一题识别把握较低，请重点核对题干与公式；也可以关闭后重试整张图片。')) : null,
      drafts.length === 0 ? h('div', { className: 'kp-soft-empty' }, '已移除全部题目。可以点击左侧「拆出另一道题」重新添加，或关闭窗口。') : h('div', { className: 'kp-form-grid' },
        h('label', { className: 'kp-field kp-field-full' },
          h('span', { className: 'kp-label' }, '题干（支持 Markdown / LaTeX）'),
          h('textarea', { className: 'kp-input kp-textarea', rows: 4, value: current.stem, onChange: (e) => setField('stem', e.target.value), placeholder: '例如：解方程 $\\frac{x+2}{3}-\\frac{x-1}{2}=1$' })),
        h('div', { className: 'kp-stem-preview kp-field-full' },
          h('div', { className: 'kp-stem-preview-head' },
            h('span', { className: 'kp-mini-label' }, '题干预览'),
            h('span', { className: 'kp-hint' }, '按 Markdown / LaTeX 渲染；点击插图可在浮动窗口放大，不挡住右侧输入')),
          h('div', { className: 'kp-stem-preview-body' }, String(current.stem || '').trim()
            ? h(RichText, { text: current.stem, onImageClick: openLightbox })
            : h('span', { className: 'kp-hint' }, '填写题干后这里会显示渲染效果。'))),
        h('div', { className: 'kp-row kp-row-wrap kp-field-full' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || solving, title: '把 OCR 的 HTML 片段转为 Markdown/LaTeX，并规范公式写法', onClick: fixFormula }, h(Icon, { name: 'sparkles', size: 14 }), '仅修复公式排版'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || solving, title: '调用当前 DSH 配置的模型生成参考答案', onClick: () => { void regenerateSolution() } }, h(Icon, { name: 'bulb', size: 14 }), solving ? '正在生成参考答案…' : '重新生成解答（覆盖前确认）')),
        solveError ? h('div', { className: 'kp-inline-error kp-field-full' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(solveError))) : null,
        h('div', { className: 'kp-field kp-field-full' },
          h('div', { className: 'kp-field-head' },
            h('span', { className: 'kp-label' }, '错误作答'),
            h('button', {
              type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || solving || !currentImageSrc,
              title: '在原图上框选学生手写内容，只识别这一块并填入错误作答',
              onClick: () => { setHandwriteError(null); setHandwriteOpen((open) => !open) },
            }, h(Icon, { name: handwriteOpen ? 'close' : 'search', size: 14 }), handwriteOpen ? '关闭识别' : '识别手写作答')),
          h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: current.wrongAnswer, onChange: (e) => setField('wrongAnswer', e.target.value), placeholder: '写下当时的错误答案或卡住的地方（可拖动右下角调整高度）' }),
          handwriteOpen ? h('div', { className: 'kp-handwrite-panel' },
            h('div', { className: 'kp-handwrite-head' },
              h('span', { className: 'kp-mini-label' }, '识别手写作答'),
              h('div', { className: 'kp-row kp-row-wrap kp-handwrite-actions' },
                h('button', {
                  type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary',
                  disabled: handwriteBusy || busy || solving || !handwriteRect || !currentImageSrc,
                  onClick: () => { void recognizeHandwrite() },
                }, handwriteBusy ? '正在识别手写…' : '识别所选区域'),
                handwriteRect ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: handwriteBusy, onClick: () => setHandwriteRect(null) }, '清除框选') : null)),
            h('span', { className: 'kp-hint' }, handwriteBusy ? '正在调用 OCR 识别框选区域…' : '在原图上按住鼠标拖动框出学生手写答案，再点「识别所选区域」；结果会覆盖「错误作答」，可再手动修改。'),
            currentImageSrc ? h('div', { className: 'kp-handwrite-canvas' },
              h('img', { ref: handwriteImgRef, src: currentImageSrc, alt: '框选学生手写作答的原图', className: 'kp-handwrite-img', draggable: false }),
              h('div', {
                className: 'kp-handwrite-stage', title: '按住鼠标拖动框选学生手写区域', onMouseDown: startHandwriteSelect,
              }, handwriteRect ? h('div', {
                className: 'kp-handwrite-rect',
                style: {
                  left: `${handwriteRect.x * 100}%`, top: `${handwriteRect.y * 100}%`,
                  width: `${handwriteRect.w * 100}%`, height: `${handwriteRect.h * 100}%`,
                },
              }) : null)) : h('div', { className: 'kp-hint' }, '当前题目没有可用的原图，无法框选，请直接手动填写错误作答。'),
            handwriteError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(handwriteError))) : null) : null),
        h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '参考答案'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: current.answer, onChange: (e) => setField('answer', e.target.value), placeholder: '如：x = 1（可拖动右下角调整高度）' })),
        h('div', { className: 'kp-field kp-field-full' },
          h('span', { className: 'kp-label' }, '错因（可多选）'),
          h(MistakeTypeTags, { value: mistakeTypesOf(current), onChange: (next) => patchCurrent({ mistakeTypes: next, mistakeType: next[0] || '' }) })),
        h('div', { className: 'kp-field kp-field-full' },
          h('span', { className: 'kp-label' }, '难度'),
          h(StarRating, { value: Number(current.difficulty) || 3, onChange: (n) => setField('difficulty', n) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '年级/学期'),
          h(Select, { className: 'kp-dd-full', value: current.gradeTerm, ariaLabel: '年级/学期', onChange: (value) => { setField('gradeTerm', value); storeGradeTerm(value) }, options: optionsWithCurrent(GRADE_TERMS, current.gradeTerm).map((term) => ({ value: term, label: term })) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '科目'),
          h(Select, { className: 'kp-dd-full', value: current.subject, ariaLabel: '科目', onChange: (value) => { setField('subject', value); storeSubject(value) }, options: optionsWithCurrent(SUBJECT_OPTIONS, current.subject).map((subject) => ({ value: subject, label: subject })) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '筛选标签'), h('input', { className: 'kp-input', value: current.topicTags, onChange: (e) => setField('topicTags', e.target.value), placeholder: '如：#一元一次方程 #去分母' })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '放入错题本（当前题）'), h(Select, { className: 'kp-dd-full', value: current.notebookId, ariaLabel: '放入错题本（当前题）', onChange: (value) => setField('notebookId', value), options: [{ value: '', label: '默认错题本' }].concat(notebooks.map((notebook) => ({ value: notebook.id, label: `${notebook.name} · ${notebook.stage}` }))) })))))),
  zoomOpen && (zoomSrc || currentImageSrc) ? h(ImageLightbox, {
    src: zoomSrc || currentImageSrc, alt: '原题图片放大预览', onClose: closeLightbox,
  }) : null)
}

function IntakeView({ ctx, active }) {
  const [tab, setTab] = useState('photo')
  const [photoError, setPhotoError] = useState(null)
  const [quickText, setQuickText] = useState('')
  const [direct, setDirect] = useState(() => makeDraft({}))
  const [images, setImages] = useState([])
  const [importState, setImportState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [intakeConfig, setIntakeConfig] = useState(null)
  const [paused, setPaused] = useState(false)
  const imagesRef = useRef([])
  const importStateRef = useRef(null)
  const queueRef = useRef([])
  const processingRef = useRef(false)
  const pausedRef = useRef(false)
  const aliveRef = useRef(true)
  const removedPreviewUrlsRef = useRef([])
  const prefs = ctx.prefs || DEFAULT_PREFS
  const uploadLimitLabel = formatUploadLimit(uploadLimitBytes(ctx))
  const maxImages = intakeMaxImages(ctx, intakeConfig)
  const notebooks = (ctx.overview && ctx.overview.notebooks) || []

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      imagesRef.current.forEach((item) => releasePreview(item.previewUrl))
      removedPreviewUrlsRef.current.forEach((url) => releasePreview(url))
      removedPreviewUrlsRef.current = []
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api('GET', '/intake/config')
      .then((result) => { if (!cancelled) setIntakeConfig(result) })
      .catch(() => { /* OCR status is advisory; uploads still work */ })
    return () => { cancelled = true }
  }, [ctx.dataVersion])

  const updateImages = (updater) => {
    const next = typeof updater === 'function' ? updater(imagesRef.current) : updater
    imagesRef.current = next
    if (aliveRef.current) setImages(next)
  }

  const updateImage = (localId, patch) => {
    updateImages((items) => items.map((item) => item.localId === localId
      ? Object.assign({}, item, typeof patch === 'function' ? patch(item) : patch)
      : item))
  }

  const setImport = (next) => {
    importStateRef.current = next
    if (aliveRef.current) setImportState(next)
  }

  const maybeAutoOpenConfirm = () => {
    if (importStateRef.current) return
    const done = imagesRef.current.filter((item) => item.status === 'done' && item.drafts && item.drafts.length > 0)
    const drafts = done.flatMap((item) => item.drafts)
    if (drafts.length === 0) return
    const referenced = new Set(drafts.map((draft) => draft.originalImageRef).filter(Boolean))
    const imageList = imagesRef.current
      .filter((item) => item.ref && referenced.has(item.ref))
      .map((item) => ({ ref: item.ref, previewUrl: item.previewUrl, name: item.name }))
    setImport({ drafts, images: imageList, image: null, autoConfirm: false })
  }

  const processOne = async (localId) => {
    const currentItem = imagesRef.current.find((item) => item.localId === localId)
    if (!currentItem) return
    try {
      let ref = currentItem.ref
      if (!ref) {
        updateImage(localId, { status: 'uploading', error: null })
        const dataUrl = await readFileAsDataUrl(currentItem.file)
        const uploaded = await api('POST', '/uploads', { dataUrl, fileName: currentItem.name || 'question.png' })
        ref = uploaded.ref
        updateImage(localId, { status: 'recognizing', ref, error: null })
      } else {
        updateImage(localId, { status: 'recognizing', error: null })
      }
      if (intakeConfig && intakeConfig.ocrAvailable === false) {
        const unavailable = new Error('OCR service is not available.')
        unavailable.code = 'KIDPILOT_OCR_UNAVAILABLE'
        throw unavailable
      }
      const result = await api('POST', '/intake/recognize', { ref, fileName: currentItem.name || 'question.png' })
      updateImage(localId, {
        status: 'done',
        drafts: Array.isArray(result.drafts) ? result.drafts : [],
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        engine: result.engine || null,
        backend: result.backend || null,
        error: null,
      })
    } catch (error) {
      updateImage(localId, { status: 'error', error })
    }
  }

  const drainQueue = async () => {
    if (processingRef.current) return
    processingRef.current = true
    try {
      while (queueRef.current.length > 0 && !pausedRef.current) {
        const localId = queueRef.current.shift()
        if (!imagesRef.current.some((item) => item.localId === localId)) continue
        await processOne(localId)
      }
    } finally {
      processingRef.current = false
      if (!pausedRef.current && queueRef.current.length > 0) {
        void drainQueue()
        return
      }
      if (!pausedRef.current) maybeAutoOpenConfirm()
    }
  }

  const handleFiles = (fileList) => {
    const raw = fileList && typeof fileList.length === 'number' ? Array.from(fileList) : []
    if (raw.length === 0) return
    const accepted = /^image\/(png|jpeg|jpg|webp|gif)$/i
    const limit = uploadLimitBytes(ctx)
    const max = intakeMaxImages(ctx, intakeConfig)
    const existingKeys = new Set(imagesRef.current.map((item) => item.dedupeKey))
    const nextItems = []
    let duplicateCount = 0
    let invalidTypeCount = 0
    let tooLargeCount = 0
    let overLimitCount = 0
    for (const file of raw) {
      if (!file) continue
      if (!accepted.test(file.type || '')) { invalidTypeCount += 1; continue }
      if (file.size > limit) { tooLargeCount += 1; continue }
      const key = `${file.name || 'image'}|${file.size || 0}|${file.lastModified || 0}`
      if (existingKeys.has(key)) { duplicateCount += 1; continue }
      if (imagesRef.current.length + nextItems.length >= max) { overLimitCount += 1; continue }
      existingKeys.add(key)
      nextItems.push({
        localId: nextIntakeId(),
        file,
        previewUrl: filePreviewUrl(file),
        name: file.name || '粘贴的图片.png',
        size: file.size || 0,
        status: 'queued',
        ref: null,
        drafts: [],
        warnings: [],
        engine: null,
        backend: null,
        error: null,
        dedupeKey: key,
      })
    }
    if (nextItems.length > 0) {
      updateImages(imagesRef.current.concat(nextItems))
      queueRef.current.push(...nextItems.map((item) => item.localId))
      void drainQueue()
    }
    const ignored = []
    if (invalidTypeCount > 0) ignored.push(`${invalidTypeCount} 张不是支持的图片格式`)
    if (tooLargeCount > 0) ignored.push(`${tooLargeCount} 张超过单张 ${uploadLimitLabel}`)
    if (duplicateCount > 0) ignored.push(`${duplicateCount} 张已经添加过`)
    if (overLimitCount > 0) ignored.push(`${overLimitCount} 张超过本次 ${max} 张上限`)
    if (ignored.length > 0) {
      setPhotoError(`${nextItems.length > 0 ? `已添加 ${nextItems.length} 张；` : ''}已忽略 ${ignored.join('、')}。`)
    } else {
      setPhotoError(null)
    }
  }

  useEffect(() => {
    if (!active || tab !== 'photo' || typeof window === 'undefined') return undefined
    const onPaste = (event) => {
      const items = event.clipboardData && event.clipboardData.items ? Array.from(event.clipboardData.items) : []
      const files = items
        .filter((item) => item.type && item.type.indexOf('image/') === 0)
        .map((item) => item.getAsFile())
        .filter(Boolean)
      if (files.length > 0) {
        event.preventDefault()
        handleFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [active, tab, ctx, intakeConfig])

  const openPicker = () => {
    const input = document.getElementById('kp-photo-files')
    if (input) input.click()
  }

  const openCamera = () => {
    const input = document.getElementById('kp-photo-camera')
    if (input) input.click()
  }

  const pasteFromClipboard = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.read) {
      navigator.clipboard.read().then((items) => {
        const pending = []
        for (const item of items) {
          const imageTypes = (item.types || []).filter((type) => type.indexOf('image/') === 0)
          for (const type of imageTypes) {
            pending.push(item.getType(type).then((blob) => new File([blob], `clipboard-${Date.now()}.png`, { type })))
          }
        }
        if (pending.length === 0) { ctx.showToast('剪贴板里没有图片，可以直接按 Ctrl/⌘ + V 粘贴截图。'); return }
        Promise.all(pending).then((files) => handleFiles(files)).catch(() => ctx.showToast('读取剪贴板图片失败，请直接按 Ctrl/⌘ + V 粘贴。'))
      }).catch(() => ctx.showToast('浏览器未允许读取剪贴板，请直接按 Ctrl/⌘ + V 粘贴。'))
    } else {
      ctx.showToast('请直接按 Ctrl/⌘ + V 粘贴截图。')
    }
  }

  const removeImage = (localId) => {
    const target = imagesRef.current.find((item) => item.localId === localId)
    if (target) releasePreview(target.previewUrl)
    updateImages(imagesRef.current.filter((item) => item.localId !== localId))
  }

  const clearImages = () => {
    imagesRef.current.forEach((item) => releasePreview(item.previewUrl))
    queueRef.current = []
    pausedRef.current = false
    setPaused(false)
    updateImages([])
    setPhotoError(null)
  }

  const retryImage = (localId) => {
    updateImage(localId, { status: 'queued', error: null })
    queueRef.current.push(localId)
    if (pausedRef.current) {
      pausedRef.current = false
      setPaused(false)
    }
    void drainQueue()
  }

  const togglePause = () => {
    const next = !pausedRef.current
    pausedRef.current = next
    setPaused(next)
    if (!next) void drainQueue()
  }

  const openConfirmFromImages = (onlyLocalId) => {
    const done = imagesRef.current.filter((item) =>
      item.status === 'done'
      && item.drafts
      && item.drafts.length > 0
      && (!onlyLocalId || item.localId === onlyLocalId))
    if (done.length === 0) {
      ctx.showToast('还没有可确认的识别结果。')
      return
    }
    const drafts = done.flatMap((item) => item.drafts)
    const referenced = new Set(drafts.map((draft) => draft.originalImageRef).filter(Boolean))
    const imageList = imagesRef.current
      .filter((item) => item.ref && referenced.has(item.ref))
      .map((item) => ({ ref: item.ref, previewUrl: item.previewUrl, name: item.name }))
    setImport({ drafts, images: imageList, image: null, autoConfirm: false })
  }

  const openConfirm = (drafts, image, autoConfirm) => {
    setImport({ drafts, images: [], image: image || null, autoConfirm: autoConfirm === true })
  }

  const onDraftRemoved = (draftId) => {
    if (!draftId) return
    let changed = false
    const next = []
    imagesRef.current.forEach((item) => {
      if (item.status === 'done' && item.drafts && item.drafts.some((draft) => draft.id === draftId)) {
        const kept = item.drafts.filter((draft) => draft.id !== draftId)
        changed = true
        if (kept.length === 0) removedPreviewUrlsRef.current.push(item.previewUrl)
        else next.push(Object.assign({}, item, { drafts: kept }))
      } else {
        next.push(item)
      }
    })
    if (changed) updateImages(next)
  }

  const flushRemovedPreviews = () => {
    const urls = removedPreviewUrlsRef.current.splice(0)
    urls.forEach((url) => releasePreview(url))
  }

  const onImportDone = (results, savedIds) => {
    const created = results.filter((item) => item.action === 'created').length
    const merged = results.filter((item) => item.action === 'merged').length
    const saved = new Set(Array.isArray(savedIds) ? savedIds : [])
    let remaining = 0
    if (saved.size > 0) {
      const next = []
      imagesRef.current.forEach((item) => {
        if (item.status === 'done' && item.drafts && item.drafts.length > 0) {
          const kept = item.drafts.filter((draft) => !saved.has(draft.id))
          remaining += kept.length
          if (kept.length === 0) releasePreview(item.previewUrl)
          else next.push(Object.assign({}, item, { drafts: kept }))
        } else {
          next.push(item)
        }
      })
      updateImages(next)
    } else {
      imagesRef.current.forEach((item) => releasePreview(item.previewUrl))
      updateImages([])
    }
    flushRemovedPreviews()
    setImport(null)
    setQuickText('')
    setDirect(makeDraft({}))
    ctx.showToast(`${merged > 0 ? `已保存 ${created} 道新错题，并合并 ${merged} 条再错记录。` : `已保存 ${created} 道错题。`}${remaining > 0 ? ` 还有 ${remaining} 道待确认。` : ''}`)
    ctx.refreshAll()
    if (remaining === 0) ctx.navigate('notebook')
  }

  const closeImport = () => {
    flushRemovedPreviews()
    setImport(null)
  }

  const saveDirect = () => {
    const draft = Object.assign({}, direct, { include: true })
    if (!String(draft.stem || '').trim()) { ctx.reportError(new Error('请先填写题干。')); return }
    openConfirm([draft], null, !prefs.confirmBeforeImport)
  }

  const saveQuickText = () => {
    const drafts = parseQuickText(quickText)
    if (drafts.length === 0) { ctx.reportError(new Error('请先输入或粘贴题目文字。')); return }
    openConfirm(drafts, null, false)
  }

  const overview = ctx.overview || {}
  const hour = new Date().getHours()
  const greeting = hour < 11 ? '早上好' : hour < 18 ? '下午好' : '晚上好'
  const doneItems = images.filter((item) => item.status === 'done' && item.drafts && item.drafts.length > 0)
  const doneDrafts = doneItems.flatMap((item) => item.drafts)
  const errorCount = images.filter((item) => item.status === 'error').length
  const pendingCount = images.filter((item) => item.status === 'queued' || item.status === 'uploading' || item.status === 'recognizing').length
  const processedCount = doneItems.length + errorCount
  const progressPercent = images.length > 0 ? Math.round((processedCount / images.length) * 100) : 0
  const ocrReady = Boolean(intakeConfig && intakeConfig.ocrAvailable)
  const ocrHealth = intakeConfig && intakeConfig.health
  const ocrHealthy = ocrReady && (!ocrHealth || ocrHealth.ok !== false)
  const ocrStatusText = !intakeConfig
    ? '正在检查自动识别服务…'
    : ocrHealthy
      ? `自动识别已就绪${ocrHealth && (ocrHealth.engine || ocrHealth.backend) ? ` · ${[ocrHealth.engine, ocrHealth.backend].filter(Boolean).join(' / ')}` : ''}`
      : ocrReady
        ? (ocrHealth && ocrHealth.tokenConfigured === false
            ? '自动识别还差一步：还没有填写 OCR 访问密钥（PADDLE_OCR_TOKEN）。请让管理员在 DSH 的凭据文件或 .env 中补上后重启。'
            : ocrHealth && ocrHealth.endpointConfigured === false
              ? '自动识别还差一步：还没有配置识别服务地址（PADDLE_JOB_URL）。请让管理员检查 OCR 配置后重试。'
              : ocrHealth && Number(ocrHealth.missingAllowedDirsCount) > 0
                ? '自动识别还差一步：图片暂存目录不可用。请让管理员检查 KIDPILOT_OCR_ALLOWED_DIRS 或目录权限后重试。'
                : '自动识别服务已连接，但配置还不完整，暂时不能识别图片。请让管理员检查 OCR 配置后重试。')
        : '自动识别还没有开启，图片不会自动转成文字。你仍然可以用「手动输入」或「直接录入」；如需自动识别，请让管理员在 DSH 中启用 OCR 识别服务（需要配置 PADDLE_OCR_TOKEN）。'

  return h('section', { className: 'kp-view kp-intake' },
    h('div', { className: 'kp-hero' },
      h('div', { className: 'kp-hero-copy' },
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'sparkles', size: 15 }), '批量录入，先核对再入库'),
        h('h1', { className: 'kp-hero-title' }, `${greeting}，把今天的错题一起收进来吧`),
        h('p', { className: 'kp-hero-text' }, '支持一次拖入或选择多张作业、试卷图片，自动识别拆题；确认后才写入错题本。手动输入和直接录入不需要 AI 识别。')),
      h('div', { className: 'kp-hero-stats' },
        h('div', { className: 'kp-hero-stat' }, h('span', { className: 'kp-hero-stat-label' }, '错题本'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.notebookCount == null ? '—' : overview.notebookCount))),
        h('div', { className: 'kp-hero-stat' }, h('span', { className: 'kp-hero-stat-label' }, '累计错题'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.mistakeCount == null ? '—' : overview.mistakeCount))),
        h('div', { className: 'kp-hero-stat kp-hero-stat-warm' }, h('span', { className: 'kp-hero-stat-label' }, '今日待复习'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.dueCount == null ? '—' : overview.dueCount))))),
    h('div', { className: 'kp-intake-card kp-card' },
      h('div', { className: 'kp-card-head kp-card-head-stack' },
        h('div', null, h('h2', { className: 'kp-card-title-lg' }, '录入错题')),
        h('div', { className: 'kp-segmented kp-segmented-wide' },
          [{ value: 'photo', label: '图片上传' }, { value: 'text', label: '手动输入' }, { value: 'direct', label: '直接录入' }].map((option) =>
            h('button', { key: option.value, type: 'button', className: cx('kp-segmented-btn', tab === option.value ? 'kp-segmented-active' : ''), onClick: () => setTab(option.value) }, option.label)))),
      tab === 'photo' ? h('div', { className: 'kp-intake-panel' },
        h('div', {
          className: cx('kp-dropzone', images.length > 0 ? 'kp-dropzone-compact' : ''),
          role: 'button', tabIndex: 0, 'aria-label': '选择或拖入错题图片',
          onClick: openPicker,
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPicker() } },
          onDragOver: (event) => { event.preventDefault() },
          onDrop: (event) => { event.preventDefault(); handleFiles(event.dataTransfer && event.dataTransfer.files) },
        },
        h('div', { className: 'kp-dropzone-icon' }, h(Icon, { name: 'camera', size: images.length > 0 ? 22 : 30 })),
        h('div', { className: 'kp-dropzone-title' }, images.length > 0 ? '继续拖入图片，或点击添加' : '把错题图片拖到这里，或点击选择图片'),
        h('div', { className: 'kp-dropzone-sub' }, `支持 PNG / JPEG / WebP / GIF，单张不超过 ${uploadLimitLabel}，最多 ${maxImages} 张；也可按 Ctrl/⌘ + V 粘贴`)),
        h('input', { id: 'kp-photo-files', type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, className: 'kp-hidden-file', onChange: (event) => { handleFiles(event.target.files); event.target.value = '' } }),
        h('input', { id: 'kp-photo-camera', type: 'file', accept: 'image/*', capture: 'environment', className: 'kp-hidden-file', onChange: (event) => { handleFiles(event.target.files); event.target.value = '' } }),
        photoError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 15 }), photoError) : null,
        h('div', { className: 'kp-intake-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: openPicker }, h(Icon, { name: 'upload', size: 16 }), '选择图片（可多选）'),
          h('button', { type: 'button', className: 'kp-btn', onClick: pasteFromClipboard }, h(Icon, { name: 'clipboard', size: 16 }), '从剪贴板粘贴'),
          h('button', { type: 'button', className: 'kp-btn', onClick: openCamera }, h(Icon, { name: 'screen', size: 16 }), '拍照'),
          images.length > 0 ? h('button', { type: 'button', className: 'kp-btn', onClick: clearImages }, '清空全部') : null),
        h('div', { className: cx('kp-ai-callout', ocrHealthy ? '' : 'kp-ai-callout-warn') },
          h('div', { className: 'kp-ai-callout-icon' }, h(Icon, { name: 'sparkles', size: 20 })),
          h('div', { className: 'kp-ai-callout-copy' },
            h('strong', null, ocrHealthy ? '图片添加后自动进行 AI 识别' : (!intakeConfig ? '正在检查自动识别服务…' : (ocrReady ? '自动识别还差一步' : '自动识别未开启'))),
            h('p', null, ocrStatusText)),
          intakeConfig && !ocrHealthy ? h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => { setIntakeConfig(null); api('GET', '/intake/config').then(setIntakeConfig).catch(() => {}) } }, '重新检查') : null),
        images.length > 0 ? h('div', { className: 'kp-intake-batch' },
          h('div', { className: 'kp-intake-batch-head' },
            h('div', null,
              h('strong', null, pendingCount > 0 ? `正在上传并识别 ${processedCount} / ${images.length} 张…` : `共 ${images.length} 张，已识别 ${doneItems.length} 张${errorCount > 0 ? `，${errorCount} 张失败` : ''}`),
              h('span', { className: 'kp-hint' }, doneDrafts.length > 0 ? `已拆出 ${doneDrafts.length} 道题，确认前不会写入错题本。` : '图片会自动逐张上传并调用 OCR。')),
            h('div', { className: 'kp-row kp-row-wrap' },
              (pendingCount > 0 || paused) ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: togglePause }, paused ? '继续识别' : '暂停识别') : null)),
          h('div', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-blue', style: { width: `${progressPercent}%` } })),
          h('div', { className: 'kp-intake-grid' }, images.map((item) => h('div', { key: item.localId, className: 'kp-intake-item' },
            h('div', { className: 'kp-intake-item-thumb' },
              item.previewUrl ? h('img', { src: item.previewUrl, alt: item.name }) : h('div', { className: 'kp-intake-item-placeholder' }, h(Icon, { name: 'camera', size: 24 }))),
            h('div', { className: 'kp-intake-item-body' },
              h('div', { className: 'kp-intake-item-name', title: item.name }, item.name),
              h('div', { className: 'kp-intake-item-meta' }, `${humanSize(item.size)} · ${item.status === 'done' ? `识别出 ${(item.drafts || []).length} 道题` : item.status === 'error' ? '识别失败' : item.status === 'queued' ? '等待识别' : item.status === 'uploading' ? '上传中…' : 'AI 识别中…'}`),
              item.status === 'error' && item.error ? h('div', { className: 'kp-intake-item-error' }, humanError(item.error)) : null,
              item.status === 'done' && item.warnings && item.warnings.length > 0 ? h('div', { className: 'kp-intake-item-warn' }, item.warnings[0]) : null,
              h('div', { className: 'kp-intake-item-actions' },
                item.status === 'error' ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => retryImage(item.localId) }, '重试') : null,
                item.status === 'done' && item.drafts && item.drafts.length > 0 ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: () => openConfirmFromImages(item.localId) }, '核对') : null,
                h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-ghost', onClick: () => removeImage(item.localId) }, '移除'))))))) : null,
        doneDrafts.length > 0 ? h('div', { className: 'kp-intake-next' },
          h('div', { className: 'kp-intake-next-copy' },
            h('strong', null, `已识别 ${doneDrafts.length} 道题，下一步：核对并确认入库`),
            h('span', null, '逐题检查题干、公式和错题本；只有点击确认后才会保存。')),
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => openConfirmFromImages() }, h(Icon, { name: 'check', size: 16 }), '核对并确认入库')) : null) : null,
      tab === 'text' ? h('div', { className: 'kp-intake-panel' },
        h('div', { className: 'kp-label-row' }, h('span', { className: 'kp-label' }, '粘贴或输入题目（支持 Markdown / LaTeX）'), h('span', { className: 'kp-hint' }, '不同题目之间空一行；这里不调用 AI 识别')),
        h('textarea', { className: 'kp-input kp-textarea kp-textarea-lg', rows: 7, value: quickText, onChange: (e) => setQuickText(e.target.value), placeholder: '例如：\n解方程 $\\frac{x+2}{3}-\\frac{x-1}{2}=1$\n我的答案：x = 5\n\n一个等腰梯形的上底是 6 cm，下底是 10 cm，腰长 5 cm，求周长。' }),
        h('div', { className: 'kp-intake-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: saveQuickText }, '整理为草稿并核对'),
          h('button', { type: 'button', className: 'kp-btn', onClick: () => setQuickText('') }, '清空文字'))) : null,
      tab === 'direct' ? h('div', { className: 'kp-intake-panel' },
        h('div', { className: 'kp-form-grid' },
          h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '题干（支持 Markdown / LaTeX）'), h('textarea', { className: 'kp-input kp-textarea', rows: 4, value: direct.stem, onChange: (e) => setDirect(Object.assign({}, direct, { stem: e.target.value })), placeholder: '例如：解方程 $2x + 4 = 10$' })),
          h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '错误作答'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: direct.wrongAnswer, onChange: (e) => setDirect(Object.assign({}, direct, { wrongAnswer: e.target.value })), placeholder: '如：x = 2（可拖动右下角调整高度）' })),
          h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '参考答案'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: direct.answer, onChange: (e) => setDirect(Object.assign({}, direct, { answer: e.target.value })), placeholder: '如：x = 3（可拖动右下角调整高度）' })),
          h('div', { className: 'kp-field kp-field-full' },
            h('span', { className: 'kp-label' }, '错因（可多选）'),
            h(MistakeTypeTags, { value: mistakeTypesOf(direct), onChange: (next) => setDirect(Object.assign({}, direct, { mistakeTypes: next, mistakeType: next[0] || '' })) })),
          h('div', { className: 'kp-field kp-field-full' },
            h('span', { className: 'kp-label' }, '难度'),
            h(StarRating, { value: Number(direct.difficulty) || 3, onChange: (n) => setDirect(Object.assign({}, direct, { difficulty: n })) })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '年级/学期'),
            h(Select, { className: 'kp-dd-full', value: direct.gradeTerm, ariaLabel: '年级/学期', onChange: (value) => { setDirect(Object.assign({}, direct, { gradeTerm: value })); storeGradeTerm(value) }, options: optionsWithCurrent(GRADE_TERMS, direct.gradeTerm).map((term) => ({ value: term, label: term })) })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '科目'),
            h(Select, { className: 'kp-dd-full', value: direct.subject, ariaLabel: '科目', onChange: (value) => { setDirect(Object.assign({}, direct, { subject: value })); storeSubject(value) }, options: optionsWithCurrent(SUBJECT_OPTIONS, direct.subject).map((subject) => ({ value: subject, label: subject })) })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '筛选标签'), h('input', { className: 'kp-input', value: direct.topicTags, onChange: (e) => setDirect(Object.assign({}, direct, { topicTags: e.target.value })), placeholder: '如：#一元一次方程 #移项' })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '放入错题本'), h(Select, { className: 'kp-dd-full', value: direct.notebookId, ariaLabel: '放入错题本', onChange: (value) => setDirect(Object.assign({}, direct, { notebookId: value })), options: [{ value: '', label: '默认错题本' }].concat(notebooks.map((notebook) => ({ value: notebook.id, label: `${notebook.name} · ${notebook.stage}` }))) }))),
        h('div', { className: 'kp-intake-actions' }, h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: saveDirect }, '保存到错题本 →'))) : null),
    h('div', { className: 'kp-boundary-note' }, h(Icon, { name: 'lock', size: 15 }), '数据边界：题目与学习记录保存在本地；图片添加后会自动发送到你配置的 OCR 服务端点，请先裁剪姓名、学校、班级等信息。确认前不会写入错题本。'),
    importState ? h(ImportModal, {
      drafts: importState.drafts, image: importState.image || null, images: importState.images || [],
      autoConfirm: importState.autoConfirm === true, ctx,
      onDraftRemoved: onDraftRemoved,
      onClose: closeImport,
      onDone: onImportDone,
    }) : null)
}

/* ------------------------------- Notebook view ----------------------------- */

function CompareModal({ pairs, threshold, onClose }) {
  return h(Modal, { title: '题目相似度比较', subtitle: `当前判重阈值 ${Math.round(threshold * 100)}%，相似度达到阈值时会在导入前提示。`, onClose, wide: true },
    h('div', { className: 'kp-compare-list' }, pairs.length === 0 ? h('p', { className: 'kp-hint' }, '至少选择两道题才能比较相似度。') : pairs.map((pair, index) => h('div', { key: index, className: cx('kp-compare-row', pair.similarity >= threshold ? 'kp-compare-row-hit' : '') },
      h('div', { className: 'kp-compare-pair' },
        h('div', { className: 'kp-compare-item' }, h('span', { className: 'kp-shortid kp-shortid-static' }, pair.a.shortId), h(RichText, { text: pair.a.stem })),
        h('div', { className: 'kp-compare-vs' }, '对比'),
        h('div', { className: 'kp-compare-item' }, h('span', { className: 'kp-shortid kp-shortid-static' }, pair.b.shortId), h(RichText, { text: pair.b.stem }))),
      h('div', { className: 'kp-compare-score' }, h('strong', null, `${Math.round(pair.similarity * 100)}%`), h('span', null, pair.similarity >= threshold ? '可能重复' : '视为不同题'))))))
}

function NotebookView({ ctx, jumpFilter }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ q: '', gradeTerm: '', status: '', tag: '', paperTier: '' })
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState([])
  const [compare, setCompare] = useState(null)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)

  useEffect(() => {
    if (jumpFilter && jumpFilter.filter) {
      setFilters(Object.assign({ q: '', gradeTerm: '', status: '', tag: '', paperTier: '' }, jumpFilter.filter))
    }
  }, [jumpFilter])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api('GET', `/mistakes?role=${ctx.role}`)
      setItems(data.items || [])
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [ctx.role])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const gradeTerms = Array.from(new Set(items.map((item) => item.gradeTerm).filter(Boolean))).sort()
  const tags = Array.from(new Set(items.reduce((all, item) => all.concat(item.topicTags || []), []))).sort()
  const tierLabels = (ctx.prefs && ctx.prefs.paperTierLabels) || DEFAULT_PREFS.paperTierLabels
  const hasActiveFilters = Boolean(filters.q || filters.gradeTerm || filters.status || filters.tag || filters.paperTier)
  const clearFilters = () => setFilters({ q: '', gradeTerm: '', status: '', tag: '', paperTier: '' })
  const filterField = (label, value, onChange, options) => h('div', { className: 'kp-filter-field' },
    h('span', { className: 'kp-filter-label' }, label),
    h(Select, { className: 'kp-dd-flat', value, ariaLabel: label, onChange, options }))
  const filtered = items.filter((item) => {
    if (filters.gradeTerm && item.gradeTerm !== filters.gradeTerm) return false
    if (filters.status && item.reviewState !== filters.status) return false
    if (filters.tag && !(item.topicTags || []).includes(filters.tag)) return false
    if (filters.paperTier && item.paperTier !== filters.paperTier) return false
    if (filters.q) {
      const haystack = [item.stem, item.shortId].join('\n').toLowerCase()
      if (!haystack.includes(filters.q.toLowerCase())) return false
    }
    return true
  })

  const toggleSelect = (id) => {
    setSelected((list) => list.includes(id) ? list.filter((entry) => entry !== id) : list.concat([id]))
  }

  const createExamFromIds = async (ids) => {
    if (!ids || ids.length === 0) { ctx.showToast('请先选择要组卷的错题。'); return }
    setBusy(true)
    try {
      const title = `错题练习 · ${formatDate(new Date().toISOString()).slice(0, 10)}`
      const result = await api('POST', '/exams', { title, mistakeIds: ids })
      ctx.showToast(`已生成试卷，共 ${result.itemCount} 题。`)
      setSelected([])
      setSelectMode(false)
      ctx.refreshAll()
      ctx.openExam(result.examId)
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const compareSelected = async () => {
    if (selected.length < 2) { ctx.showToast('请至少选择两道题再比较相似度。'); return }
    setBusy(true)
    try {
      const result = await api('POST', '/mistakes/compare', { ids: selected })
      setCompare(result)
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const reidentifySelected = () => {
    const ids = selected.length > 0 ? selected : []
    const chosen = items.filter((item) => ids.includes(item.id))
    if (chosen.length === 0) { ctx.showToast('请先选择需要重新识别标签的错题。'); return }
    const prompt = `请帮我重新识别这些错题的知识点标签，保留原题不改动，并把建议的中文知识点和课标规范 ID 返回给我：\n${chosen.map((item, index) => `${index + 1}. ${item.stem}`).join('\n')}`
    if (ctx.openConversation) ctx.openConversation(prompt)
    else copyText(prompt, () => ctx.showToast('已复制标签识别引导语。'))
  }

  const deleteSelected = async () => {
    if (selected.length === 0) return
    if (typeof window !== 'undefined' && !window.confirm(`确定删除选中的 ${selected.length} 道错题吗？相关练习记录也会一起删除。`)) return
    setBusy(true)
    try {
      for (const id of selected) await api('DELETE', `/mistakes/${encodeURIComponent(id)}`)
      ctx.showToast(`已删除 ${selected.length} 道错题。`)
      setSelected([])
      setSelectMode(false)
      ctx.refreshAll()
      await load()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const exportPrint = () => {
    const ids = selected.length > 0 ? selected : filtered.map((item) => item.id)
    void createExamFromIds(ids)
  }

  return h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'book', size: 15 }), '错题本'),
        h('h1', { className: 'kp-page-title' }, '把每一次卡住，变成下一次会做'),
        h('p', { className: 'kp-page-sub' }, `共 ${items.length} 道错题 · 点击卡片查看知识点、启发辅导或练习历史`)),
      h('div', { className: 'kp-head-actions' },
        h('button', { type: 'button', className: cx('kp-btn kp-btn-sm', selectMode ? 'kp-btn-soft' : ''), onClick: () => { setSelectMode(!selectMode); setSelected([]) } }, h(Icon, { name: 'check', size: 15 }), selectMode ? '退出多选' : '多选'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: exportPrint }, h(Icon, { name: 'print', size: 15 }), '导出打印'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void compareSelected() }, '比较相似度'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: reidentifySelected }, '重新识别标签'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.navigate('intake') }, h(Icon, { name: 'plus', size: 15 }), '录入错题'))),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-toolbar kp-card' },
      h('div', { className: 'kp-toolbar-top' },
        h('div', { className: 'kp-searchbox' },
          h(Icon, { name: 'search', size: 16 }),
          h('input', { className: 'kp-search-input', value: filters.q, onChange: (e) => setFilters(Object.assign({}, filters, { q: e.target.value })), placeholder: '搜索题目或 6 位短 ID…', 'aria-label': '搜索题目或短 ID' }),
          filters.q ? h('button', { type: 'button', className: 'kp-search-clear', onClick: () => setFilters(Object.assign({}, filters, { q: '' })), 'aria-label': '清空搜索' }, '×') : null),
        h('span', { className: 'kp-toolbar-count' }, hasActiveFilters ? `筛选出 ${filtered.length} / ${items.length} 道` : `共 ${items.length} 道错题`)),
      h('div', { className: 'kp-toolbar-filters' },
        filterField('年级/学期', filters.gradeTerm, (value) => setFilters(Object.assign({}, filters, { gradeTerm: value })), [{ value: '', label: '全部' }].concat(optionsWithCurrent(gradeTerms, filters.gradeTerm).map((term) => ({ value: term, label: term })))),
        filterField('状态', filters.status, (value) => setFilters(Object.assign({}, filters, { status: value })), [{ value: '', label: '全部' }].concat(Object.keys(STATUS_META).map((key) => ({ value: key, label: STATUS_META[key].label })))),
        filterField('标签筛选', filters.tag, (value) => setFilters(Object.assign({}, filters, { tag: value })), [{ value: '', label: tags.length > 0 ? '全部标签' : '暂无标签' }].concat(optionsWithCurrent(tags, filters.tag).map((tag) => ({ value: tag, label: tag })))),
        h('div', { className: 'kp-tier-row' },
          h('span', { className: 'kp-mini-label', title: '按难度自动分组：1–3 星为「基础」，4–5 星为「提高」，可手动修改' }, '难度分组'),
          h('div', { className: 'kp-chips' },
            ['', ...tierLabels].map((tier) => h('button', { key: tier || 'all', type: 'button', className: cx('kp-chip', filters.paperTier === tier ? 'kp-chip-active' : ''), onClick: () => setFilters(Object.assign({}, filters, { paperTier: tier })) }, tier || '全部')))),
        hasActiveFilters ? h('button', { type: 'button', className: 'kp-linkbtn kp-filter-clear', onClick: clearFilters }, '清空筛选') : null)),
    loading ? h('div', { className: 'kp-loading' }, '正在整理错题本…') : filtered.length === 0 ? h(EmptyState, {
      title: items.length === 0 ? '错题本还是空的' : '没有符合筛选条件的错题',
      text: items.length === 0 ? '从第一道错题开始吧。录入后可以在这里搜索、筛选、组卷和复习。' : '换一个筛选条件，或去录入一道新错题。',
      actionLabel: items.length === 0 ? '去录入第一道错题' : '录入新错题',
      onAction: () => ctx.navigate('intake'), icon: 'book',
    }) : h('div', { className: 'kp-mistake-grid' }, filtered.map((item) => {
      const isSelected = selected.includes(item.id)
      const statusMeta = STATUS_META[item.reviewState] || STATUS_META.new
      const tagsList = item.topicTags || []
      const shownTags = tagsList.slice(0, 3)
      return h('article', {
        key: item.id, className: cx('kp-mistake-card', `kp-status-${item.reviewState}`, isSelected ? 'kp-mistake-card-selected' : ''),
        onClick: () => { if (selectMode) toggleSelect(item.id); else ctx.openDetail(item.id, 'notebook') },
      },
      h('div', { className: 'kp-card-strip', 'aria-hidden': 'true' }),
      h('div', { className: 'kp-mistake-top' },
        h('div', { className: 'kp-row' },
          selectMode ? h('input', { type: 'checkbox', className: 'kp-checkbox', checked: isSelected, onClick: (event) => event.stopPropagation(), onChange: () => toggleSelect(item.id), 'aria-label': `选择 ${item.shortId}` }) : h('span', { className: 'kp-status-dot' }),
          h('span', { className: 'kp-mistake-date' }, formatDate(item.createdAt))),
        h('div', { className: 'kp-mistake-meta' },
          h('span', { className: 'kp-mastery-mini', title: '掌握概率' }, item.masteryProb === null ? '--' : `${Math.round(item.masteryProb)}%`),
          h(CopyChip, { text: item.shortId, onCopied: (id) => ctx.showToast(`已复制短 ID：${id}`) }))),
      h('div', { className: 'kp-mistake-stem' }, h(RichText, { text: item.stem })),
      h('div', { className: 'kp-mistake-badges' },
        h('span', { className: `kp-badge kp-badge-${statusMeta.tone}` }, statusMeta.label),
        mistakeTypesOf(item).map((type) => h('span', { key: type, className: 'kp-badge kp-badge-amber' }, MISTAKE_LABELS[type] || type)),
        h('span', { className: 'kp-badge kp-badge-gray' }, item.gradeTerm || '未指定')),
      h('div', { className: 'kp-mistake-bottom' },
        h('div', { className: 'kp-tag-row' },
          shownTags.map((tag) => h('span', { key: tag, className: 'kp-tag' }, `#${tag}`)),
          tagsList.length > shownTags.length ? h('span', { className: 'kp-tag kp-tag-more' }, `+${tagsList.length - shownTags.length}`) : null,
          tagsList.length === 0 ? h('span', { className: 'kp-tag kp-tag-empty' }, '待添加标签') : null),
        h('div', { className: 'kp-mistake-foot' },
          h(Stars, { value: item.difficulty, size: 'sm' }),
          h('span', { className: 'kp-hint' }, `${item.practiceCount || 0} 次练习`))))
    })),
    selectMode && selected.length > 0 ? h('div', { className: 'kp-batch-bar' },
      h('span', { className: 'kp-batch-count' }, `已选 ${selected.length} 题`),
      h('div', { className: 'kp-row kp-row-wrap' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy, onClick: () => void createExamFromIds(selected) }, h(Icon, { name: 'print', size: 14 }), '批量打印 / 组卷'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void compareSelected() }, '比较相似度'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: reidentifySelected }, '重新识别标签'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', disabled: busy, onClick: () => void deleteSelected() }, h(Icon, { name: 'trash', size: 14 }), '删除'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { setSelected([]); setSelectMode(false) } }, '取消'))) : null,
    compare ? h(CompareModal, { pairs: compare.pairs || [], threshold: compare.threshold || 0.9, onClose: () => setCompare(null) }) : null)
}

/* -------------------------------- Detail view ------------------------------ */

const CURRICULUM_SUBJECT_BY_LABEL = { '数学': 'math', '语文': 'chinese', '英语': 'english', '生物': 'biology', math: 'math', chinese: 'chinese', english: 'english', biology: 'biology' }
const CURRICULUM_SUBJECT_OPTIONS = [
  { value: '', label: '全部科目' },
  { value: 'math', label: '数学' },
  { value: 'chinese', label: '语文' },
  { value: 'english', label: '英语' },
  { value: 'biology', label: '生物' },
]
const CURRICULUM_GRADE_LABELS = ['一', '二', '三', '四', '五', '六', '七', '八', '九']
const CURRICULUM_GRADE_OPTIONS = [{ value: '', label: '全部年级' }, { value: '学前', label: '学前' }]
  .concat(CURRICULUM_GRADE_LABELS.map((label, index) => ({ value: String(index + 1), label: `${label}年级` })))

function curriculumSubjectOf(subject) {
  return CURRICULUM_SUBJECT_BY_LABEL[String(subject || '').trim()] || ''
}

function curriculumGradeOf(gradeTerm) {
  const term = String(gradeTerm || '').trim()
  if (!term) return ''
  if (term.includes('学前')) return '学前'
  const numerals = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }
  const chinese = /([一二三四五六七八九])年级/.exec(term)
  if (chinese) return String(numerals[chinese[1]])
  const digits = /(\d{1,2})\s*年级/.exec(term)
  if (digits) return String(Number(digits[1]))
  const junior = /初([一二三])/.exec(term)
  if (junior) return String(6 + numerals[junior[1]])
  const senior = /高([一二三])/.exec(term)
  if (senior) return String(9 + numerals[senior[1]])
  return ''
}

function topicShortId(id) {
  const text = String(id || '')
  const index = text.lastIndexOf(':')
  return index >= 0 ? text.slice(index + 1) : text
}

function DetailView({ ctx, mistakeId, backTarget }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [localError, setLocalError] = useState(null)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState(null)
  const [tagInput, setTagInput] = useState('')
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [prereqOpen, setPrereqOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [kpPickerOpen, setKpPickerOpen] = useState(false)
  const [kpQuery, setKpQuery] = useState('')
  const [kpSubject, setKpSubject] = useState('')
  const [kpGrade, setKpGrade] = useState('')
  const [kpResults, setKpResults] = useState([])
  const [kpTotal, setKpTotal] = useState(0)
  const [kpSearching, setKpSearching] = useState(false)
  const [kpSearchError, setKpSearchError] = useState(null)
  const [kpSelected, setKpSelected] = useState([])
  const [kpMeta, setKpMeta] = useState({})
  const [customInput, setCustomInput] = useState('')
  const [customDraft, setCustomDraft] = useState([])
  const [kpLoosened, setKpLoosened] = useState('')
  const [kpPrereqSelected, setKpPrereqSelected] = useState([])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api('GET', `/mistakes/${encodeURIComponent(mistakeId)}?role=${ctx.role}`)
      setDetail(data)
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [mistakeId, ctx.role])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const topicIdsKey = ((detail && detail.canonicalTopicIds ? detail.canonicalTopicIds : []).concat(detail && detail.prerequisiteIds ? detail.prerequisiteIds : [])).join(',')
  useEffect(() => {
    if (!topicIdsKey) return
    let cancelled = false
    const ids = Array.from(new Set(topicIdsKey.split(',').filter(Boolean))).slice(0, 30)
    api('GET', `/curriculum/resolve?ids=${encodeURIComponent(ids.join(','))}`).then((data) => {
      if (cancelled) return
      const resolved = {}
      for (const entry of (data && data.items) || []) {
        if (entry && entry.id && entry.name) resolved[entry.id] = entry
      }
      if (Object.keys(resolved).length > 0) setKpMeta((prev) => Object.assign({}, prev, resolved))
    }).catch(() => { /* 名称解析失败时退回显示规范 ID 的短名 */ })
    return () => { cancelled = true }
  }, [topicIdsKey])

  const startEdit = () => {
    if (!detail) return
    setEditDraft({
      stem: detail.stem || '', wrongAnswer: detail.wrongAnswer || '', answer: detail.answer || '',
      mistakeTypes: mistakeTypesOf(detail), subject: detail.subject || '数学',
      difficulty: detail.difficulty || 3, gradeTerm: detail.gradeTerm || '',
      paperTier: detail.paperTier || '', topicTags: (detail.topicTags || []).map((tag) => `#${tag}`).join(' '),
    })
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!editDraft) return
    setBusy(true)
    try {
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, {
        stem: editDraft.stem, wrongAnswer: editDraft.wrongAnswer, answer: editDraft.answer,
        mistakeTypes: editDraft.mistakeTypes || [], subject: editDraft.subject,
        difficulty: Number(editDraft.difficulty), gradeTerm: editDraft.gradeTerm,
        paperTier: editDraft.paperTier, topicTags: parseHashTags(editDraft.topicTags),
      })
      setDetail(updated)
      setEditing(false)
      ctx.showToast('错题信息已更新。')
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const addTag = async () => {
    const value = tagInput.trim().replace(/^#+/, '').trim()
    if (!value) return
    const tags = Array.from(new Set((detail.topicTags || []).concat([value])))
    setTagInput('')
    setBusy(true)
    try {
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, { topicTags: tags })
      setDetail(updated)
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const removeTag = async (tag) => {
    setBusy(true)
    try {
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, { topicTags: (detail.topicTags || []).filter((entry) => entry !== tag) })
      setDetail(updated)
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const uploadImage = async (files) => {
    const file = files && files[0]
    if (!file) return
    const limit = uploadLimitBytes(ctx)
    if (file.size > limit) { ctx.reportError(new Error(`图片超过 ${formatUploadLimit(limit)}，请裁剪或压缩后再试。`)); return }
    setBusy(true)
    try {
      const dataUrl = await readFileAsDataUrl(file)
      const uploaded = await api('POST', '/uploads', { dataUrl, fileName: file.name || 'question.png' })
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, { originalImageRef: uploaded.ref })
      setDetail(updated)
      ctx.showToast('原题图已保存到受控目录。')
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const deleteItem = async () => {
    if (typeof window !== 'undefined' && !window.confirm('确定删除这道错题吗？相关练习记录也会一起删除。')) return
    setBusy(true)
    try {
      await api('DELETE', `/mistakes/${encodeURIComponent(detail.id)}`)
      ctx.showToast('错题已删除。')
      ctx.refreshAll()
      ctx.navigate(backTarget || 'notebook')
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const recordManual = async (result) => {
    if (busy) return
    setBusy(true)
    setLocalError(null)
    try {
      const response = await api('POST', `/mistakes/${encodeURIComponent(detail.id)}/practices`, {
        source: 'manual',
        result,
        note: result === 'correct' ? '手动记录：重新做对' : '手动记录：重新做错',
      })
      if (result === 'correct') {
        ctx.showToast(response && response.reviewState === 'mastered' ? '已记录为做对，这道题跨过掌握线啦。' : '已记录为做对，掌握度和复习计划已更新。')
      } else {
        ctx.showToast('已记录为做错，复习计划已重新安排。')
      }
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const searchCurriculumTopics = async (options) => {
    const query = String(options && options.query !== undefined ? options.query : kpQuery).trim()
    const subject = options && options.subject !== undefined ? options.subject : kpSubject
    const grade = options && options.grade !== undefined ? options.grade : kpGrade
    const params = new URLSearchParams()
    if (query) params.set('query', query)
    if (subject) params.set('subject', subject)
    if (grade) params.set('grade', grade)
    params.set('limit', '30')
    setKpSearching(true)
    try {
      const data = await api('GET', `/curriculum/topics?${params.toString()}`)
      const items = (data && Array.isArray(data.items)) ? data.items : []
      setKpResults(items)
      setKpTotal(data && typeof data.total === 'number' ? data.total : items.length)
      setKpLoosened(data && data.loosenedQuery ? String(data.loosenedQuery) : '')
      setKpMeta((prev) => {
        const next = Object.assign({}, prev)
        for (const topic of items) next[topic.id] = topic
        return next
      })
      setKpSearchError(null)
    } catch (error) {
      setKpResults([])
      setKpTotal(0)
      setKpLoosened('')
      setKpSearchError(humanError(error))
    } finally { setKpSearching(false) }
  }

  const scrollToKpPicker = () => {
    try {
      if (typeof document === 'undefined') return
      const node = document.getElementById('kp-kp-picker')
      if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    } catch (_) { /* ignore */ }
  }

  const openKpPicker = (options) => {
    const focus = options && options.focus === 'prereq'
    if (kpPickerOpen) {
      if (focus) scrollToKpPicker()
      else setKpPickerOpen(false)
      return
    }
    const subject = curriculumSubjectOf(detail.subject)
    const grade = curriculumGradeOf(detail.gradeTerm)
    setKpQuery('')
    setKpSubject(subject)
    setKpGrade(grade)
    setKpSelected((detail.canonicalTopicIds || []).slice())
    setKpPrereqSelected((detail.prerequisiteIds || []).slice())
    setCustomDraft((detail.customKnowledgePoints || []).slice())
    setCustomInput('')
    setKpLoosened('')
    setKpSearchError(null)
    setKpPickerOpen(true)
    void searchCurriculumTopics({ query: '', subject, grade })
    setTimeout(scrollToKpPicker, 60)
  }

  const toggleKpSelected = (topic) => {
    setKpSelected((prev) => (prev.indexOf(topic.id) >= 0 ? prev.filter((id) => id !== topic.id) : prev.concat([topic.id])))
    setKpMeta((prev) => Object.assign({}, prev, { [topic.id]: topic }))
  }

  const togglePrereqSelected = (topic) => {
    setKpPrereqSelected((prev) => (prev.indexOf(topic.id) >= 0 ? prev.filter((id) => id !== topic.id) : prev.concat([topic.id])))
    setKpMeta((prev) => Object.assign({}, prev, { [topic.id]: topic }))
  }

  const addCustomDraft = () => {
    const value = customInput.trim()
    if (!value) return
    if (value.length > 80) { ctx.showToast('自定义知识点最多 80 个字。'); return }
    if (customDraft.indexOf(value) >= 0) { setCustomInput(''); return }
    if (customDraft.length >= 30) { ctx.showToast('自定义知识点最多 30 个。'); return }
    setCustomDraft(customDraft.concat([value]))
    setCustomInput('')
  }

  const saveKnowledgePoints = async (canonicalIds, customPoints, prerequisiteIds) => {
    setBusy(true)
    setLocalError(null)
    try {
      const payload = { canonicalTopicIds: canonicalIds, customKnowledgePoints: customPoints }
      if (Array.isArray(prerequisiteIds)) payload.prerequisiteIds = prerequisiteIds
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, payload)
      setDetail(updated)
      ctx.showToast('知识点已更新。')
      ctx.refreshAll()
      return true
    } catch (error) { setLocalError(error); return false } finally { setBusy(false) }
  }

  const saveKpPicker = async () => {
    if (busy) return
    const saved = await saveKnowledgePoints(kpSelected.slice(), customDraft.slice(), kpPrereqSelected.slice())
    if (saved) setKpPickerOpen(false)
  }

  const judgeKnowledgePointsByAi = () => {
    const lines = [
      '请帮我判断这道错题涉及的知识点和先修知识点，并把结果一起写回 KidPilot（不要修改题目本身）。',
      '',
      `错题 ID：${detail.id}（短 ID：${detail.shortId}）`,
      `科目：${detail.subject || '未指定'}；年级/学期：${detail.gradeTerm || '未指定'}`,
      `题目：${detail.stem}`,
    ]
    if (detail.wrongAnswer) lines.push(`当时的错误作答：${detail.wrongAnswer}`)
    lines.push(
      `当前已关联的课标知识点 ID：${(detail.canonicalTopicIds || []).join('、') || '无'}`,
      `当前自定义知识点：${(detail.customKnowledgePoints || []).join('、') || '无'}`,
      `当前先修知识点 ID：${(detail.prerequisiteIds || []).join('、') || '无'}`,
      '',
      '要求：',
      '1. 先调用 mcp__kidpilot__search_topics（response_format 用 json）在课标知识点数据里查找与这道题相关的知识点，可以用题目关键词、科目、年级做筛选；需要确认时用 mcp__kidpilot__get_topic 查看详情。',
      '2. 只保留这道题真正会考到的知识点（通常 1–4 个），不要凑数，也不要把泛泛的章节名当成知识点。',
      '3. 再判断这道题需要的先修知识点：对选中的每个知识点调用 mcp__kidpilot__get_topic（或 mcp__kidpilot__get_prerequisites，direction 用 prerequisites，depth 用 1）查看它直接的前置知识点，挑出 1–3 个最直接、最该先补稳的作为先修知识点；如果数据里没有可用的先修，就传空数组，不要编造 ID。',
      `4. 调用 kidpilot_set_mistake_topics，mistakeId 传 "${detail.id}"，canonicalTopicIds 传匹配到的知识点规范 ID，prerequisiteIds 传选出的先修知识点规范 ID，customKnowledgePoints 传课标数据里查不到的概念（简短中文名称，最多 30 个；都有对应规范 ID 时传空数组）。所有规范 ID 都必须是 @author/project:raw_id 格式且来自 search_topics / get_topic / get_prerequisites 的返回结果。`,
      '5. 写回后用两三句话告诉我：你选了哪些知识点、哪些先修知识点，以及为什么。',
    )
    const prompt = lines.join('\n')
    if (ctx.openConversation) ctx.openConversation(prompt)
    else copyText(prompt, () => ctx.showToast('已复制 AI 判断知识点与先修知识点的提示语。'))
  }

  if (loading && !detail) return h('section', { className: 'kp-view' }, h('div', { className: 'kp-loading' }, '正在打开错题详情…'))
  if (!detail) return h('section', { className: 'kp-view' }, h(EmptyState, { title: '没有找到这道错题', text: humanError(localError), actionLabel: '返回错题本', onAction: () => ctx.navigate('notebook'), icon: 'book' }))

  const state = detail.reviewState
  const stateMeta = STATUS_META[state] || STATUS_META.new
  const practices = (detail.practices || []).slice().sort((a, b) => b.ts.localeCompare(a.ts))
  const primaryWrongAnswer = String(detail.wrongAnswer || '').trim()
  const wrongAnswerHistory = []
  const seenWrongAnswers = new Set(primaryWrongAnswer ? [primaryWrongAnswer.replace(/\s+/g, ' ')] : [])
  for (const practice of practices) {
    const text = String(practice.wrongAnswer || '').trim()
    if (!text) continue
    const key = text.replace(/\s+/g, ' ')
    if (seenWrongAnswers.has(key)) continue
    seenWrongAnswers.add(key)
    wrongAnswerHistory.push({ id: practice.id, text, ts: practice.ts, source: practice.source })
  }
  const masteryNote = detail.masteryNote || (detail.masteryProb === null ? '还没有练习记录，先试试启发辅导吧。' : state === 'mastered' ? '已经跨过掌握线，继续保持间隔复习。' : '再独立做对一次，掌握度会更稳。')
  const canEdit = ctx.role === 'parent'
  const canonicalTopicIds = detail.canonicalTopicIds || []
  const customPoints = detail.customKnowledgePoints || []
  const draftVisible = kpPickerOpen && canEdit
  const directTopicIds = draftVisible ? kpSelected : canonicalTopicIds
  const prereqTopicIds = draftVisible ? kpPrereqSelected : (detail.prerequisiteIds || [])
  const customPointList = draftVisible ? customDraft : customPoints
  const topicTagChips = (ids, tagClass) => h('div', { className: 'kp-tag-row kp-tag-row-lg' }, ids.map((id) => {
    const meta = kpMeta[id] || {}
    const label = meta.name || topicShortId(id)
    return h('span', { key: id, className: `kp-tag kp-tag-lg ${tagClass}`, title: id }, h(Icon, { name: 'layers', size: 13 }), label)
  }))
  const gradeOptions = CURRICULUM_GRADE_OPTIONS.some((option) => option.value === kpGrade) ? CURRICULUM_GRADE_OPTIONS : CURRICULUM_GRADE_OPTIONS.concat([{ value: kpGrade, label: kpGrade }])

  return h('section', { className: 'kp-view kp-detail' },
    h('div', { className: 'kp-detail-head' },
      h('div', { className: 'kp-row kp-row-wrap' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-ghost kp-btn-sm', onClick: () => ctx.navigate(backTarget || 'notebook') }, h(Icon, { name: 'arrowLeft', size: 15 }), '返回'),
        h('h1', { className: 'kp-page-title kp-page-title-sm' }, '错题详情'),
        h(CopyChip, { text: detail.shortId, onCopied: (id) => ctx.showToast(`已复制短 ID：${id}`) }),
        h(Stars, { value: detail.difficulty })),
      h('div', { className: 'kp-head-actions' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => ctx.openTutor(detail) }, h(Icon, { name: 'bulb', size: 16 }), '启发辅导'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => ctx.openVariant(detail) }, h(Icon, { name: 'sparkles', size: 16 }), '举一反三'),
        canEdit ? h('button', { type: 'button', className: 'kp-btn kp-btn-danger-ghost', disabled: busy, onClick: () => void deleteItem() }, h(Icon, { name: 'trash', size: 15 }), '删除') : null)),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-detail-layout' },
      h('div', { className: 'kp-detail-main' },
        h('div', { className: 'kp-card kp-detail-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '题目'), canEdit && !editing ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: startEdit }, h(Icon, { name: 'edit', size: 14 }), '编辑') : null),
          editing ? h('div', { className: 'kp-form-grid' },
            h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '题干'), h('textarea', { className: 'kp-input kp-textarea', rows: 4, value: editDraft.stem, onChange: (e) => setEditDraft(Object.assign({}, editDraft, { stem: e.target.value })) })),
            h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '错误作答'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: editDraft.wrongAnswer, onChange: (e) => setEditDraft(Object.assign({}, editDraft, { wrongAnswer: e.target.value })) })),
            h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '参考答案'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: editDraft.answer, onChange: (e) => setEditDraft(Object.assign({}, editDraft, { answer: e.target.value })) })),
            h('div', { className: 'kp-field kp-field-full' },
              h('span', { className: 'kp-label' }, '错因（可多选）'),
              h(MistakeTypeTags, { value: editDraft.mistakeTypes, onChange: (next) => setEditDraft(Object.assign({}, editDraft, { mistakeTypes: next })) })),
            h('div', { className: 'kp-field kp-field-full' },
              h('span', { className: 'kp-label' }, '难度'),
              h(StarRating, { value: Number(editDraft.difficulty) || 3, onChange: (n) => setEditDraft(Object.assign({}, editDraft, { difficulty: n })) })),
            h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '年级/学期'),
              h(Select, { className: 'kp-dd-full', value: editDraft.gradeTerm, ariaLabel: '年级/学期', onChange: (value) => { setEditDraft(Object.assign({}, editDraft, { gradeTerm: value })); storeGradeTerm(value) }, options: optionsWithCurrent(GRADE_TERMS, editDraft.gradeTerm).map((term) => ({ value: term, label: term })) })),
            h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '科目'),
              h(Select, { className: 'kp-dd-full', value: editDraft.subject, ariaLabel: '科目', onChange: (value) => { setEditDraft(Object.assign({}, editDraft, { subject: value })); storeSubject(value) }, options: optionsWithCurrent(SUBJECT_OPTIONS, editDraft.subject).map((subject) => ({ value: subject, label: subject })) })),
            h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '难度分组'), h('input', { className: 'kp-input', value: editDraft.paperTier, placeholder: '如：基础 / 提高', onChange: (e) => setEditDraft(Object.assign({}, editDraft, { paperTier: e.target.value })) })),
            h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '筛选标签'), h('input', { className: 'kp-input', value: editDraft.topicTags, onChange: (e) => setEditDraft(Object.assign({}, editDraft, { topicTags: e.target.value })), placeholder: '如：#乘法应用题 #期末易错' })),
            h('div', { className: 'kp-row kp-field-full' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => void saveEdit() }, busy ? '保存中…' : '保存修改'),
              h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: () => setEditing(false) }, '取消'))) : h(React.Fragment, null,
            h('div', { className: 'kp-detail-stem' }, h(RichText, { text: detail.stem })),
            detail.wrongAnswer ? h('div', { className: 'kp-wrong-answer-line' }, h('span', { className: 'kp-mini-label' }, '错误作答'), h('div', { className: 'kp-wrong-answer-box' }, h(RichText, { text: detail.wrongAnswer }))) : null,
            detail.originalImageRef ? h('div', { className: 'kp-original-image' },
              h('img', { src: `${API_BASE}/uploads/${encodeURIComponent(detail.originalImageRef)}`, alt: '原题图片' }),
              h('div', { className: 'kp-preview-note' }, h(Icon, { name: 'lock', size: 12 }), `原题图已保存在受控目录：${detail.originalImageRef}`)) : null,
            canEdit ? h('div', { className: 'kp-row kp-row-wrap' },
              h('input', { id: 'kp-detail-image', type: 'file', accept: 'image/*', className: 'kp-hidden-file', onChange: (event) => { void uploadImage(event.target.files); event.target.value = '' } }),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-ghost', disabled: busy, onClick: () => { const input = document.getElementById('kp-detail-image'); if (input) input.click() } }, h(Icon, { name: 'camera', size: 14 }), detail.originalImageRef ? '更换原题图' : '上传原题图')) : null)),
        h('div', { className: 'kp-card kp-detail-card kp-kp-card' },
          h('div', { className: 'kp-card-head' },
            h('div', { className: 'kp-card-title-wrap' },
              h('h2', { className: 'kp-card-title' }, '知识点'),
              h('span', { className: 'kp-help-wrap kp-title-help' },
                h('span', { className: 'kp-help-dot', tabIndex: 0, role: 'img', 'aria-label': '查看知识点分类说明' }, '?'),
                h('span', { className: 'kp-help-tip kp-help-tip-left', role: 'tooltip' },
                  h('strong', null, '三类知识点怎么分？'),
                  h('span', null, '直接关联知识点：和这道题直接相关的课标知识点；'),
                  h('span', null, '先修知识点：更基础、建议先掌握的知识点；'),
                  h('span', null, '自定义知识点：课标数据里没有的补充。')))),
            canEdit ? h('div', { className: 'kp-row kp-row-wrap' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: busy, onClick: () => openKpPicker() }, h(Icon, { name: 'layers', size: 14 }), kpPickerOpen ? '收起手动关联' : '手动关联知识点'),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: judgeKnowledgePointsByAi }, h(Icon, { name: 'sparkles', size: 14 }), 'AI 判断知识点')) : null),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `直接关联知识点（${directTopicIds.length}）`),
            directTopicIds.length === 0
              ? h('div', { className: 'kp-hint' }, canEdit ? '还没有直接关联知识点，点右上角「手动关联知识点」或「AI 判断知识点」添加。' : '还没有直接关联知识点。')
              : topicTagChips(directTopicIds, 'kp-tag-topic')),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `先修知识点（${prereqTopicIds.length}）`),
            prereqTopicIds.length === 0
              ? h('div', { className: 'kp-hint' }, canEdit ? '还没有先修知识点，可在「手动关联知识点」里点「设为先修」添加。' : '还没有先修知识点。')
              : topicTagChips(prereqTopicIds, 'kp-tag-prereq')),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `自定义知识点（${customPointList.length}）`),
            customPointList.length === 0
              ? h('div', { className: 'kp-hint' }, canEdit ? '没有自定义知识点，课标里查不到的概念可在「手动关联知识点」里手动添加。' : '没有自定义知识点。')
              : h('div', { className: 'kp-tag-row kp-tag-row-lg' },
                customPointList.map((point) => h('span', { key: point, className: 'kp-tag kp-tag-lg kp-tag-custom' }, point)))),
          kpPickerOpen && canEdit ? h('div', { className: 'kp-kp-picker', id: 'kp-kp-picker' },
            h('div', { className: 'kp-kp-picker-head' },
              h('strong', null, '手动关联知识点'),
              h('span', { className: 'kp-hint' }, '在课标知识点库里搜索：勾选左侧勾选框加入「直接关联知识点」，点右侧「设为先修」加入「先修知识点」，同一条可以两边都选。勾选结果会实时显示在上面的三个分类里，点「保存知识点」后生效。')),
            h('div', { className: 'kp-kp-filter-row' },
              h('input', { className: 'kp-input', value: kpQuery, placeholder: '搜索知识点，例如：一元一次方程、分数乘法…', onChange: (e) => setKpQuery(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void searchCurriculumTopics() } } }),
              h(Select, { className: 'kp-dd-full', value: kpSubject, ariaLabel: '科目', onChange: (value) => { setKpSubject(value); void searchCurriculumTopics({ subject: value }) }, options: CURRICULUM_SUBJECT_OPTIONS.map((option) => ({ value: option.value, label: option.label })) }),
              h(Select, { className: 'kp-dd-full', value: kpGrade, ariaLabel: '年级', onChange: (value) => { setKpGrade(value); void searchCurriculumTopics({ grade: value }) }, options: gradeOptions.map((option) => ({ value: option.value, label: option.label })) }),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: kpSearching, onClick: () => void searchCurriculumTopics() }, kpSearching ? '搜索中…' : '搜索')),
            kpSearchError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), kpSearchError) : null,
            h('div', { className: 'kp-kp-results' },
              kpSearching && kpResults.length === 0 ? h('div', { className: 'kp-hint' }, '正在加载知识点…')
                : kpResults.length === 0 ? h('div', { className: 'kp-soft-empty' }, '没有找到匹配的知识点。可以换个关键词，或把它写成下面的自定义知识点。')
                  : h(React.Fragment, null,
                    h('div', { className: 'kp-kp-results-meta' }, kpLoosened
                      ? `没有找到完整短语的精确匹配，已按关键词「${kpLoosened}」为你找到 ${kpTotal} 个相关知识点（显示前 ${kpResults.length} 个）。`
                      : `共 ${kpTotal} 个匹配，显示前 ${kpResults.length} 个；勾选或设为先修后会实时反映在上面的分类里。`),
                    kpResults.map((topic) => {
                      const checked = kpSelected.indexOf(topic.id) >= 0
                      const prereqChecked = kpPrereqSelected.indexOf(topic.id) >= 0
                      const name = topic.name || topicShortId(topic.id)
                      const metaText = [topic.grade ? `${topic.grade}` : '', topic.semester || '', topic.domain || ''].filter(Boolean).join(' · ')
                      return h('div', { key: topic.id, className: cx('kp-kp-option', checked ? 'kp-kp-option-checked' : '', prereqChecked ? 'kp-kp-option-prereq' : '') },
                        h('input', { type: 'checkbox', checked, onChange: () => toggleKpSelected(topic), 'aria-label': `把「${name}」加入直接关联知识点` }),
                        h('div', { className: 'kp-kp-option-body', onClick: () => toggleKpSelected(topic) },
                          h('span', { className: 'kp-kp-option-name' }, name),
                          metaText ? h('span', { className: 'kp-kp-option-meta' }, metaText) : null),
                        h('button', { type: 'button', className: cx('kp-kp-prereq-btn', prereqChecked ? 'kp-kp-prereq-btn-on' : ''), 'aria-pressed': prereqChecked, onClick: () => togglePrereqSelected(topic) }, prereqChecked ? '✓ 已设为先修' : '设为先修'))
                    }))),
            h('div', { className: 'kp-kp-custom' },
              h('div', { className: 'kp-mini-label' }, '自定义知识点（不在课标数据中）'),
              h('div', { className: 'kp-tag-add-row' },
                h('input', { className: 'kp-input', value: customInput, maxLength: 80, placeholder: '输入课标数据里没有的知识点，按回车添加…', onChange: (e) => setCustomInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomDraft() } } }),
                h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: !customInput.trim(), onClick: addCustomDraft }, '添加')),
              customDraft.length === 0
                ? h('div', { className: 'kp-hint' }, '还没有自定义知识点。')
                : h('div', { className: 'kp-tag-row kp-tag-row-lg' },
                  customDraft.map((point) => h('span', { key: point, className: 'kp-tag kp-tag-lg kp-tag-custom' }, point,
                    h('button', { type: 'button', className: 'kp-tag-remove', onClick: () => setCustomDraft(customDraft.filter((entry) => entry !== point)), 'aria-label': `移除 ${point}` }, '×'))))),
            h('div', { className: 'kp-row kp-row-wrap kp-kp-picker-actions' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy || kpSearching, onClick: () => void saveKpPicker() }, busy ? '保存中…' : `保存知识点（已选 ${kpSelected.length + customDraft.length + kpPrereqSelected.length}）`),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setKpPickerOpen(false) }, '取消'),
              h('span', { className: 'kp-hint' }, '取消不会保存这次的勾选；保存后会替换这道题当前的三类知识点。'))) : null,
          canonicalTopicIds.length > 0 || (detail.prerequisiteIds || []).length > 0 ? h('details', { className: 'kp-advanced kp-trace-details' },
            h('summary', null, '查看规范 ID'),
            h('div', { className: 'kp-trace-grid' },
              h('div', null, h('div', { className: 'kp-mini-label' }, '直接关联知识点规范 ID'), canonicalTopicIds.map((id) => h('code', { key: id, className: 'kp-code-block' }, id))),
              h('div', null, h('div', { className: 'kp-mini-label' }, '先修知识点规范 ID'), (detail.prerequisiteIds || []).map((id) => h('code', { key: id, className: 'kp-code-block' }, id))))) : null),
        h('div', { className: 'kp-card kp-detail-card kp-info-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '试题信息')),
          h('div', { className: 'kp-info-grid' },
            h('div', null, h('div', { className: 'kp-mini-label' }, '错题本'), h('div', { className: 'kp-info-value' }, detail.notebook ? detail.notebook.name : '未分类')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '科目'), h('div', { className: 'kp-info-value' }, detail.subject || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '年级 / 学期'), h('div', { className: 'kp-info-value' }, detail.gradeTerm || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '难度分组'), h('div', { className: 'kp-info-value' }, detail.paperTier || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '创建日期'), h('div', { className: 'kp-info-value' }, formatDate(detail.createdAt))),
            h('div', null, h('div', { className: 'kp-mini-label' }, '最近更新'), h('div', { className: 'kp-info-value' }, formatDate(detail.updatedAt, true)))),
          h('div', { className: 'kp-info-tags' },
            h('div', { className: 'kp-mini-label' }, '筛选标签'),
            (detail.topicTags || []).length === 0
              ? h('div', { className: 'kp-hint' }, '还没有筛选标签。用 # 开头给这道题做自己的分类，方便以后在错题本里筛选。')
              : h('div', { className: 'kp-tag-row' }, detail.topicTags.map((tag) => h('span', { key: tag, className: 'kp-tag kp-tag-hash' }, `#${tag}`, canEdit ? h('button', { type: 'button', className: 'kp-tag-remove', disabled: busy, onClick: () => void removeTag(tag), 'aria-label': `移除 ${tag}` }, '×') : null))),
            canEdit ? h('div', { className: 'kp-tag-add-row kp-tag-add-row-tight' },
              h('input', { className: 'kp-input', value: tagInput, onChange: (e) => setTagInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void addTag() } }, placeholder: '输入标签后按回车添加，例如：乘法应用题' }),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || !tagInput.trim(), onClick: () => void addTag() }, '添加')) : null)),
        h('div', { className: 'kp-card kp-detail-card kp-answer-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '参考答案'), h('span', { className: 'kp-badge kp-badge-gray' }, '仅供参考')),
          h('div', { className: 'kp-answer-content' },
            h('div', { className: 'kp-answer-block' }, h('div', { className: 'kp-mini-label' }, '答案'), h('div', { className: 'kp-answer-text' }, detail.answer ? h(RichText, { text: detail.answer }) : '还没有录入参考答案。'))))),
      h('div', { className: 'kp-detail-side' },
        h('div', { className: 'kp-card kp-mastery-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '已掌握概率'),
            detail.masterySource === 'rule'
              ? h('span', { className: 'kp-help-wrap' },
                h('span', { className: 'kp-badge kp-badge-gray kp-badge-help' }, '规则兜底', h('span', { className: 'kp-help-dot', tabIndex: 0, role: 'img', 'aria-label': '查看规则兜底说明' }, '?')),
                h('span', { className: 'kp-help-tip', role: 'tooltip' },
                  h('strong', null, '“规则兜底”是什么意思？'),
                  h('span', null, '没有 AI 评分时，系统根据最近几次做对、做错的情况，帮你估一个“掌握程度”分数（仅供参考，不是考试分数）。'),
                  h('span', null, '· 做错会拉低分数，越近的练习影响越大；'),
                  h('span', null, '· 连续做对分数会慢慢升高，做对一次不会直接给满分；'),
                  h('span', null, '· 达到 50% 就记为“已掌握”，低于 50% 继续留在“复习中”；'),
                  h('span', null, '· 分数最低显示 5%，最高 96%。')))
              : h('span', { className: `kp-badge ${detail.masterySource === 'ai' ? 'kp-badge-blue' : 'kp-badge-amber'}` }, detail.masterySource === 'ai' ? 'AI 评估' : '待评估')),
          h('div', { className: 'kp-mastery-headline' },
            h('div', { className: 'kp-mastery-number' }, detail.masteryProb === null ? '--' : Math.round(detail.masteryProb), h('span', null, '%')),
            h(StatusBadge, { state, size: 'lg' })),
          h('div', { className: 'kp-progress' }, h('div', { className: cx('kp-progress-fill', `kp-progress-${state}`), style: { width: `${Math.max(0, Math.min(100, detail.masteryProb || 0))}%` } })),
          h('p', { className: 'kp-mastery-note' }, masteryNote),
          h('div', { className: 'kp-mastery-meta' }, h('span', null, reviewRoundText(detail)), h('span', null, dueText(detail))),
          h('div', { className: 'kp-manual-record' },
            h('div', { className: 'kp-manual-record-label' }, '又重新做了一遍？'),
            h('div', { className: 'kp-row kp-row-wrap' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy, onClick: () => void recordManual('correct') }, '记一次做对'),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void recordManual('wrong') }, '记一次做错')))),
        h('div', { className: 'kp-card kp-wrong-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '错误解答与错因'),
            mistakeTypesOf(detail).map((type) => h('span', { key: type, className: 'kp-badge kp-badge-amber' }, MISTAKE_LABELS[type] || type))),
          h('div', { className: 'kp-wrong-answer-box' }, detail.wrongAnswer ? h(RichText, { text: detail.wrongAnswer }) : '还没有记录当时的错误作答。'),
          wrongAnswerHistory.length > 0 ? h('div', { className: 'kp-wrong-history' },
            h('div', { className: 'kp-mini-label' }, `历史错误作答（${wrongAnswerHistory.length}）`),
            wrongAnswerHistory.map((entry) => h('div', { key: entry.id, className: 'kp-wrong-history-row' },
              h('span', { className: 'kp-wrong-history-date' }, formatDate(entry.ts, true)),
              h('div', { className: 'kp-wrong-history-text' }, h(RichText, { text: entry.text }))))) : null,
          h('div', { className: 'kp-row kp-row-wrap kp-mt' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.openTutor(detail) }, h(Icon, { name: 'bulb', size: 15 }), '开始启发辅导'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => ctx.openVariant(detail) }, '举一反三'))),
        h('div', { className: 'kp-card kp-detail-card kp-timeline-card' },
          h('div', { className: 'kp-card-head' },
            h('h2', { className: 'kp-card-title' }, `练习与变式历史（${practices.length}）`),
            h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => setTimelineOpen(!timelineOpen) }, timelineOpen ? '收起' : '展开')),
          !timelineOpen ? null : practices.length === 0 ? h('div', { className: 'kp-soft-empty' }, '还没有练习记录。完成一次启发辅导、变式或试卷回填后，这里会留下时间线。') : h('div', { className: 'kp-timeline' },
            practices.map((practice) => h('div', { key: practice.id, className: 'kp-timeline-row' },
              h('div', { className: cx('kp-timeline-dot', practice.result === 'correct' ? 'kp-timeline-dot-good' : practice.result === 'wrong' ? 'kp-timeline-dot-bad' : '') }),
              h('div', { className: 'kp-timeline-content' },
                h('div', { className: 'kp-timeline-head' },
                  h('div', { className: 'kp-row kp-row-wrap' },
                    h('span', { className: 'kp-badge kp-badge-blue' }, SOURCE_LABELS[practice.source] || '练习'),
                    h('span', { className: `kp-badge ${practice.result === 'correct' ? 'kp-badge-green' : practice.result === 'wrong' ? 'kp-badge-red' : 'kp-badge-gray'}` }, RESULT_LABELS[practice.result] || '待确认'),
                    practice.gradingSource ? h('span', { className: 'kp-badge kp-badge-gray' }, GRADING_LABELS[practice.gradingSource]) : null),
                  h('span', { className: 'kp-timeline-date' }, formatDate(practice.ts, true))),
                practice.variantStem ? h('div', { className: 'kp-timeline-variant' }, h('span', { className: 'kp-mini-label' }, '变式题'), h('div', null, h(RichText, { text: practice.variantStem }))) : null,
                practice.wrongAnswer ? h('div', { className: 'kp-timeline-variant' }, h('span', { className: 'kp-mini-label' }, '本次错误作答'), h('div', null, h(RichText, { text: practice.wrongAnswer }))) : null,
                practice.note ? h('div', { className: 'kp-timeline-note' }, practice.note) : null,
                practice.examId ? h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => ctx.openExam(practice.examId) }, '查看来源试卷 →') : null))))))))
}

/* -------------------------------- Tutor modal ------------------------------ */

function TutorModal({ ctx, item, onClose }) {
  const [sessionId, setSessionId] = useState(null)
  const [context, setContext] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')
  const [localError, setLocalError] = useState(null)
  const [prereqOpen, setPrereqOpen] = useState(false)

  const start = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api('POST', `/mistakes/${encodeURIComponent(item.id)}/tutor/start`, {})
      setSessionId(result.sessionId)
      setContext(result.context)
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [item.id])

  useEffect(() => { void start() }, [start])

  const advance = async (outcome) => {
    if (!sessionId || busy) return
    setBusy(true)
    setLocalError(null)
    try {
      const result = await api('POST', `/mistakes/${encodeURIComponent(item.id)}/tutor/advance`, {
        sessionId, outcome, studentReplySummary: reply.trim() || undefined,
      })
      setContext(result.context)
      setReply('')
      if (result.practice) {
        ctx.showToast(result.practice.reviewState === 'mastered' ? '已记录这次练习，这道题跨过掌握线啦。' : '已记录这次练习，复习计划已更新。')
        ctx.refreshAll()
      }
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const askPrereq = () => {
    setPrereqOpen(true)
  }

  const openPrereqConversation = () => {
    const prompt = `请用 curriculum 工具帮我查看这道题的先修知识点，并用孩子能听懂的话讲清前置概念：\n${item.stem}\n${(item.prerequisiteIds || []).join('、') || (item.canonicalTopicIds || []).join('、') || ''}`
    if (ctx.openConversation) ctx.openConversation(prompt)
    else copyText(prompt, () => ctx.showToast('已复制先修知识点引导语。'))
  }

  const phase = context ? context.tutorPhase : 'hint_1'
  const unlocked = context ? context.unlockedSolution === true : false
  const steps = [{ key: 'hint_1', label: '第 1 步思路' }, { key: 'hint_2', label: '第 2 步线索' }, { key: 'hint_3', label: '第 3 步关键一步' }, { key: 'reveal', label: '查看解析' }]
  const stepIndex = phase === 'pending' || phase === 'hint_1' ? 0 : phase === 'hint_2' ? 1 : phase === 'hint_3' ? 2 : 3
  const hints = context && context.promptHints ? context.promptHints : []

  return h(Modal, {
    title: '启发辅导',
    subtitle: `${item.shortId} · 一步一步来，答案先替你收好`,
    onClose: busy ? null : onClose,
    wide: true,
    className: 'kp-tutor-modal',
  },
  loading ? h('div', { className: 'kp-loading' }, '正在准备第一步思路…') : h(React.Fragment, null,
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-tutor-steps' }, steps.map((step, index) => h(React.Fragment, { key: step.key },
      h('div', { className: cx('kp-tutor-step', index < stepIndex || phase === 'done' ? 'kp-tutor-step-done' : '', index === stepIndex && phase !== 'done' ? 'kp-tutor-step-current' : '') },
        h('span', { className: 'kp-tutor-step-num' }, index < stepIndex || phase === 'done' ? '✓' : String(index + 1)),
        h('span', null, step.label)),
      index < steps.length - 1 ? h('span', { className: 'kp-tutor-step-line', 'aria-hidden': 'true' }) : null))),
    h('div', { className: 'kp-tutor-stem' }, h('div', { className: 'kp-mini-label' }, '这道题'), h('div', { className: 'kp-tutor-stem-text' }, h(RichText, { text: item.stem }))),
    unlocked ? h('div', { className: 'kp-tutor-unlocked' },
      h('div', { className: 'kp-tutor-unlocked-title' }, h(Icon, { name: 'check', size: 17 }), phase === 'done' ? '你独立答对了' : '解析已展开'),
      context.standardAnswer ? h('div', { className: 'kp-answer-block' }, h('div', { className: 'kp-mini-label' }, '参考答案'), h('div', { className: 'kp-answer-text' }, h(RichText, { text: context.standardAnswer }))) : null,
      context.fullSolution ? h('div', { className: 'kp-answer-block' }, h('div', { className: 'kp-mini-label' }, '完整解析'), h('div', { className: 'kp-answer-text' }, h(RichText, { text: context.fullSolution }))) : null) : h('div', { className: 'kp-tutor-lock' }, h(Icon, { name: 'lock', size: 16 }), '答案与完整解析暂时收起，跟着提示再想一想。'),
    h('div', { className: 'kp-tutor-chat' },
      hints.map((hint, index) => h('div', { key: index, className: 'kp-chat-bubble' },
        h('div', { className: 'kp-chat-avatar' }, 'KP'),
        h('div', { className: 'kp-chat-text' }, h(RichText, { text: hint })))),
      phase === 'done' ? h('div', { className: 'kp-chat-bubble kp-chat-bubble-success' },
        h('div', { className: 'kp-chat-avatar' }, '✓'),
        h('div', { className: 'kp-chat-text' }, '已经记录为独立做对，掌握度和复习计划都更新了。')) : null,
      phase === 'reveal' ? h('div', { className: 'kp-chat-bubble kp-chat-bubble-warn' },
        h('div', { className: 'kp-chat-avatar' }, 'KP'),
        h('div', { className: 'kp-chat-text' }, '解析已经展开。看懂后，可以试着一道同类变式题，看看是不是真的会了。')) : null),
    prereqOpen ? h('div', { className: 'kp-tutor-prereq' },
      h('strong', null, '先修知识提示'),
      h('p', null, '先确认前置概念是否稳固，再回来做这道题。先修知识点可由课标知识图谱补充。'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: openPrereqConversation }, '在对话中查看先修知识点 →')) : null,
    h('div', { className: 'kp-tutor-chips' },
      h('button', { type: 'button', className: 'kp-chip', disabled: busy || phase === 'done', onClick: () => void advance('incorrect') }, '还是没懂，再给提示'),
      h('button', { type: 'button', className: 'kp-chip', onClick: askPrereq }, '看看前置知识点'),
      h('button', { type: 'button', className: 'kp-chip kp-chip-warn', disabled: busy || phase === 'done' || phase === 'reveal', onClick: () => void advance('request_reveal') }, '我想直接看解析'),
      h('button', { type: 'button', className: 'kp-chip kp-chip-ok', disabled: busy || phase === 'done', onClick: () => void advance('correct') }, '我答对了')),
    phase !== 'done' && phase !== 'reveal' ? h('div', { className: 'kp-tutor-input-row' },
      h('input', { className: 'kp-input', value: reply, onChange: (e) => setReply(e.target.value), placeholder: '写下你的想法或这一步的结果…', onKeyDown: (e) => { if (e.key === 'Enter' && !busy) void advance('incorrect') } }),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => void advance('incorrect') }, '发送并继续')) : null,
    h('div', { className: 'kp-tutor-footer' },
      h('span', { className: 'kp-hint' }, `已经尝试 ${context ? context.attemptCount : 0} / ${context ? context.maxAttempts : 3} 次`),
      phase === 'done' ? h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: onClose }, '完成本次辅导') : null)))
}

/* ------------------------------- Variant modal ----------------------------- */

function VariantModal({ ctx, item, onClose }) {
  const savedDraft = readVariantDraft(item.id)
  const [fullItem, setFullItem] = useState(item)
  const [difficulty, setDifficulty] = useState(savedDraft && savedDraft.difficulty ? savedDraft.difficulty : 3)
  const [variantStem, setVariantStem] = useState(savedDraft && savedDraft.variantStem ? savedDraft.variantStem : (item.cachedVariant ? item.cachedVariant.stem || '' : ''))
  const [variantAnswer, setVariantAnswer] = useState(savedDraft && savedDraft.variantAnswer ? savedDraft.variantAnswer : (item.cachedVariant ? item.cachedVariant.answer || '' : ''))
  const [variantSolution, setVariantSolution] = useState(savedDraft && savedDraft.variantSolution ? savedDraft.variantSolution : (item.cachedVariant && item.cachedVariant.solution ? item.cachedVariant.solution : ''))
  const [myAnswer, setMyAnswer] = useState('')
  const [result, setResult] = useState('')
  const [gradingSource, setGradingSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [gradeReason, setGradeReason] = useState('')
  const [judging, setJudging] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const detail = await api('GET', `/mistakes/${encodeURIComponent(item.id)}?role=parent`)
        if (cancelled) return
        setFullItem(detail)
        if (detail.cachedVariant && !savedDraft) {
          setVariantStem(detail.cachedVariant.stem || '')
          setVariantAnswer(detail.cachedVariant.answer || '')
          setVariantSolution(detail.cachedVariant.solution || '')
        }
      } catch (error) { if (!cancelled) setLocalError(error) } finally { if (!cancelled) setLoading(false) }
    }
    void load()
    return () => { cancelled = true }
  }, [item.id])

  useEffect(() => {
    if (!loading) {
      writeVariantDraft(item.id, { difficulty, variantStem, variantAnswer, variantSolution })
    }
  }, [item.id, difficulty, variantStem, variantAnswer, variantSolution, loading])

  const askAiVariant = () => {
    const prompt = `请根据下面这道错题，用同一知识点生成 1 道 ${difficulty} 星难度的变式题（只给题目，先不要给答案）：\n${fullItem.stem}\n知识点：${(fullItem.topicTags || []).join('、') || '由你判断'}\n生成后请让我先独立完成，再核对答案。`
    if (ctx.openConversation) ctx.openConversation(prompt)
    else copyText(prompt, () => ctx.showToast('已复制变式题生成引导语。'))
  }

  const resetJudgement = () => { setResult(''); setGradingSource(''); setGradeReason('') }

  const aiJudge = async () => {
    if (judging || busy) return
    if (!variantStem.trim()) { setLocalError(new Error('请先填入或生成变式题。')); return }
    if (!myAnswer.trim()) { setLocalError(new Error('请先写下你的答案。')); return }
    setLocalError(null)
    setJudging(true)
    resetJudgement()
    try {
      const graded = await api('POST', '/grade-answer', {
        stem: variantStem.trim(),
        studentAnswer: myAnswer.trim(),
        referenceAnswer: variantAnswer.trim() || undefined,
      })
      const verdict = graded && graded.verdict
      setResult(verdict === 'correct' ? 'correct' : 'wrong')
      setGradingSource('llm_inferred')
      setGradeReason(graded && graded.reason ? String(graded.reason) : '')
      ctx.showToast(verdict === 'correct' ? 'AI 判定：答案正确，记为做对。' : verdict === 'partial' ? 'AI 判定：部分正确，按做错记录。' : 'AI 判定：答案有误，记为做错。')
    } catch (error) { setLocalError(error) } finally { setJudging(false) }
  }

  const markByParent = (value) => {
    setResult(value)
    setGradingSource('manual')
    setGradeReason('')
    setLocalError(null)
    ctx.showToast('已由家长人工判定，请留意复核。')
  }

  const save = async () => {
    if (!variantStem.trim()) { setLocalError(new Error('请先填入或生成变式题。')); return }
    if (!result) { setLocalError(new Error('请先完成判定，再保存这次变式练习。')); return }
    setBusy(true)
    setLocalError(null)
    try {
      await api('POST', `/mistakes/${encodeURIComponent(item.id)}/practices`, {
        source: 'variant', result, variantStem: variantStem.trim(), variantAnswer: variantAnswer.trim() || null,
        variantSolution: variantSolution.trim() || null,
        gradingSource: gradingSource === 'llm_inferred' ? 'llm_inferred' : null,
        note: gradingSource === 'llm_inferred' ? '举一反三变式练习（AI 判定）' : '举一反三变式练习（家长判定）',
      })
      writeVariantDraft(item.id, null)
      ctx.showToast('变式练习已保存，掌握度与复习计划已更新。')
      ctx.refreshAll()
      onClose()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  return h(Modal, {
    title: '举一反三',
    subtitle: '用同一知识点换一道题，确认自己真的会了。',
    onClose: busy ? null : onClose,
    wide: true,
  },
  localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
  loading ? h('div', { className: 'kp-loading' }, '正在读取题目信息…') : h(React.Fragment, null,
    h('div', { className: 'kp-variant-origin' },
      h('div', { className: 'kp-mini-label' }, '原题'),
      h('div', { className: 'kp-variant-origin-stem' }, h(RichText, { text: fullItem.stem })),
      h('div', { className: 'kp-tag-row' }, (fullItem.topicTags || []).map((tag) => h('span', { key: tag, className: 'kp-tag' }, tag)))),
    h('div', { className: 'kp-variant-ai' },
      h('div', null, h('strong', null, '让 AI 出 1 道同知识点变式题'), h('p', null, '支持选择难度；生成结果可以粘贴到下方，确认后再练习。')),
      h('div', { className: 'kp-row kp-row-wrap' },
        h(Select, { className: 'kp-dd-sm', value: String(difficulty), ariaLabel: '变式题难度', onChange: (value) => setDifficulty(Number(value)), options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} 星难度` })) }),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: askAiVariant }, h(Icon, { name: 'sparkles', size: 14 }), '在对话中生成变式题'))),
    h('div', { className: 'kp-form-grid' },
      h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '变式题题干'), h('textarea', { className: 'kp-input kp-textarea', rows: 3, value: variantStem, onChange: (e) => { setVariantStem(e.target.value); resetJudgement() }, placeholder: '把 AI 生成的变式题粘贴到这里，或自己输入…' })),
      h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '变式题参考答案（选填）'), h('input', { className: 'kp-input', value: variantAnswer, onChange: (e) => { setVariantAnswer(e.target.value); resetJudgement() }, placeholder: '只交给 AI 作辅助参考' })),
      h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '解析（可选）'), h('input', { className: 'kp-input', value: variantSolution, onChange: (e) => setVariantSolution(e.target.value), placeholder: '保存后可在解锁时查看' }))),
    variantStem.trim() ? h('div', { className: 'kp-variant-practice' },
      h('div', { className: 'kp-card-head' }, h('h3', { className: 'kp-card-title' }, '独立做一遍'), result ? h('span', { className: `kp-badge ${result === 'correct' ? 'kp-badge-green' : 'kp-badge-red'}` }, RESULT_LABELS[result]) : null),
      h('div', { className: 'kp-variant-stem-box' }, h(RichText, { text: variantStem })),
      h('div', { className: 'kp-tutor-input-row' },
        h('input', { className: 'kp-input', value: myAnswer, onChange: (e) => { setMyAnswer(e.target.value); resetJudgement() }, placeholder: '写下你的答案…', onKeyDown: (e) => { if (e.key === 'Enter') void aiJudge() } }),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || judging, onClick: () => void aiJudge() }, judging ? 'AI 判定中…' : 'AI 判定')),
      h('div', { className: 'kp-row kp-row-wrap kp-variant-ai-actions' },
        h('span', { className: 'kp-hint' }, 'AI 不可用时，可由家长人工判定：'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: judging, onClick: () => markByParent('correct') }, '家长判定：做对'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: judging, onClick: () => markByParent('wrong') }, '家长判定：做错')),
      result ? h('div', { className: 'kp-variant-result-line' },
        h('span', { className: `kp-badge ${gradingSource === 'llm_inferred' ? 'kp-badge-blue' : 'kp-badge-amber'}` }, gradingSource === 'llm_inferred' ? 'AI 判定' : '家长判定'),
        h('span', null, gradeReason ? `理由：${gradeReason}` : (gradingSource === 'llm_inferred' ? 'AI 结合题目判断，参考答案仅作辅助参考。' : '由家长人工判定，请留意复核。'))) : null) : null,
    h('div', { className: 'kp-modal-actions-right' },
      h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: onClose }, '稍后再练'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || judging || !result, onClick: () => void save() }, busy ? '保存中…' : '保存这次变式练习'))))
}

/* --------------------------------- Review view ----------------------------- */

function ReviewView({ ctx }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [localError, setLocalError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api('GET', '/review/today')
      setData(result)
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const items = data && data.items ? data.items : []
  const dueCount = data ? data.dueCount : 0

  return h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'refresh', size: 15 }), '今日复习'),
        h('h1', { className: 'kp-page-title' }, '趁记忆还在，轻轻复习一下'),
        h('p', { className: 'kp-page-sub' }, '按 1、2、4、7、15、30 天安排复习。做对进入下一轮，做错从头开始。')),
      h('div', { className: 'kp-review-count' }, h(Icon, { name: 'clock', size: 17 }), `今日待复习 ${dueCount} 道`)),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    loading ? h('div', { className: 'kp-loading' }, '正在整理今日复习队列…') : items.length === 0 ? h(EmptyState, {
      title: '今天的复习队列已经清空啦',
      text: '没有到期错题。可以回错题本看看，或者录入今天的新发现。',
      actionLabel: '去错题本看看',
      onAction: () => ctx.navigate('notebook'),
      icon: 'refresh',
    }) : h('div', { className: 'kp-review-list' }, items.map((item) => h('article', { key: item.id, className: cx('kp-review-card', `kp-status-${item.reviewState}`) },
      h('div', { className: 'kp-card-strip', 'aria-hidden': 'true' }),
      h('div', { className: 'kp-review-main' },
        h('div', { className: 'kp-review-top' },
          h('div', { className: 'kp-row kp-row-wrap' },
            h(StatusBadge, { state: item.reviewState }),
            h(CopyChip, { text: item.shortId, onCopied: (id) => ctx.showToast(`已复制短 ID：${id}`) }),
            h('span', { className: 'kp-badge kp-badge-gray' }, reviewRoundText(item))),
          h('div', { className: 'kp-review-mastery' }, item.masteryProb === null ? '--%' : `${Math.round(item.masteryProb)}%`)),
        h('div', { className: 'kp-review-stem', onClick: () => ctx.openDetail(item.id, 'review') }, h(RichText, { text: item.stem })),
        h('div', { className: 'kp-review-meta' },
          h('span', { className: 'kp-due-text' }, h(Icon, { name: 'clock', size: 14 }), dueText(item)),
          h(Stars, { value: item.difficulty, size: 'sm' }),
          (item.topicTags || []).slice(0, 3).map((tag) => h('span', { key: tag, className: 'kp-tag' }, tag)))),
      h('div', { className: 'kp-review-actions' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => ctx.openTutor(item) }, h(Icon, { name: 'bulb', size: 16 }), '开始复习'),
        h('button', { type: 'button', className: 'kp-btn', onClick: () => ctx.openVariant(item) }, '举一反三'))))))
}

/* --------------------------------- Tags view ------------------------------- */

function TagsView({ ctx }) {
  const [tab, setTab] = useState('standard')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [localError, setLocalError] = useState(null)
  const [expanded, setExpanded] = useState({})
  const [selectedTag, setSelectedTag] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api('GET', `/mistakes?role=${ctx.role}`)
      setItems(result.items || [])
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [ctx.role])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const notebooks = (ctx.overview && ctx.overview.notebooks) || []
  const notebookById = {}
  notebooks.forEach((notebook) => { notebookById[notebook.id] = notebook })
  const tagInfo = {}
  const tree = {}
  items.forEach((item) => {
    const notebook = notebookById[item.notebookId]
    const subject = subjectLabel(notebook ? notebook.subject : '', notebook ? notebook.name : '其他')
    const grade = item.gradeTerm || '未指定年级'
    const module = (item.canonicalTopicIds && item.canonicalTopicIds.length > 0) ? '课标关联主题' : '自定义整理'
    const tags = (item.topicTags && item.topicTags.length > 0) ? item.topicTags : ['待补充知识点']
    const theme = tags[0]
    if (!tree[subject]) tree[subject] = {}
    if (!tree[subject][grade]) tree[subject][grade] = {}
    if (!tree[subject][grade][module]) tree[subject][grade][module] = {}
    if (!tree[subject][grade][module][theme]) tree[subject][grade][module][theme] = {}
    tags.forEach((tag) => {
      tree[subject][grade][module][theme][tag] = true
      if (!tagInfo[tag]) tagInfo[tag] = { count: 0, mastered: 0, wrongCount: 0, canonicalIds: new Set(), prerequisites: new Set(), items: [] }
      const info = tagInfo[tag]
      if (!info.items.some((entry) => entry.id === item.id)) {
        info.count += 1
        if (item.reviewState === 'mastered') info.mastered += 1
        ;(item.canonicalTopicIds || []).forEach((id) => info.canonicalIds.add(id))
        ;(item.prerequisiteIds || []).forEach((id) => info.prerequisites.add(id))
        info.items.push(item)
      }
    })
  })

  const allTags = Object.keys(tagInfo).sort((a, b) => tagInfo[b].count - tagInfo[a].count || a.localeCompare(b))
  const selected = selectedTag ? tagInfo[selectedTag] : null
  const isOpen = (key) => expanded[key] !== false
  const toggle = (key) => setExpanded(Object.assign({}, expanded, { [key]: !isOpen(key) }))
  const openTagConversation = (tag) => {
    const info = tagInfo[tag]
    const prompt = `请用 curriculum 工具查看知识点“${tag}”及其先修知识点，优先参考这些规范 ID：${info ? Array.from(info.canonicalIds).join('、') : ''}。请用适合孩子的语言说明先补哪一节。`
    if (ctx.openConversation) ctx.openConversation(prompt)
    else copyText(prompt, () => ctx.showToast('已复制知识点引导语。'))
  }

  return h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'layers', size: 15 }), '知识点'),
        h('h1', { className: 'kp-page-title' }, '顺着知识点，找到卡住的那一节'),
        h('p', { className: 'kp-page-sub' }, '按学科、年级、章节、主题逐层展开；点击知识点可以查看先修知识点并筛出相关错题。'))),
    h('div', { className: 'kp-tabs-row' }, h(Segmented, { options: [{ value: 'standard', label: '标准课标库' }, { value: 'custom', label: '自定义标签' }, { value: 'usage', label: '使用统计' }], value: tab, onChange: setTab })),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    loading ? h('div', { className: 'kp-loading' }, '正在整理知识点…') : items.length === 0 ? h(EmptyState, { title: '还没有知识点记录', text: '录入错题时添加知识点标签，这里就会自动长成知识树。', actionLabel: '去录入第一道错题', onAction: () => ctx.navigate('intake'), icon: 'layers' }) : tab === 'standard' ? h('div', { className: 'kp-tags-layout' },
      h('div', { className: 'kp-card kp-tree-card' },
        h('div', { className: 'kp-tree-note' }, h(Icon, { name: 'sparkles', size: 15 }), '知识树由已入库错题的课标关联与标签自动汇总；完整上海五四制课标树可在对话中通过 curriculum MCP 展开。'),
        Object.keys(tree).map((subject) => h('div', { key: subject, className: 'kp-tree-subject' },
          h('button', { type: 'button', className: 'kp-tree-head kp-tree-head-subject', onClick: () => toggle(subject) }, h(Icon, { name: isOpen(subject) ? 'chevronDown' : 'chevronRight', size: 16 }), h('span', null, subject), h('span', { className: 'kp-tree-count' }, `${Object.keys(tree[subject]).length} 个年级`)),
          isOpen(subject) ? Object.keys(tree[subject]).map((grade) => {
            const gradeKey = `${subject}/${grade}`
            return h('div', { key: grade, className: 'kp-tree-grade' },
              h('button', { type: 'button', className: 'kp-tree-head', onClick: () => toggle(gradeKey) }, h(Icon, { name: isOpen(gradeKey) ? 'chevronDown' : 'chevronRight', size: 15 }), h('span', null, grade)),
              isOpen(gradeKey) ? Object.keys(tree[subject][grade]).map((module) => {
                const moduleKey = `${gradeKey}/${module}`
                return h('div', { key: module, className: 'kp-tree-module' },
                  h('button', { type: 'button', className: 'kp-tree-head kp-tree-head-module', onClick: () => toggle(moduleKey) }, h(Icon, { name: isOpen(moduleKey) ? 'chevronDown' : 'chevronRight', size: 14 }), h('span', null, module)),
                  isOpen(moduleKey) ? Object.keys(tree[subject][grade][module]).map((theme) => {
                    const themeKey = `${moduleKey}/${theme}`
                    return h('div', { key: theme, className: 'kp-tree-theme' },
                      h('button', { type: 'button', className: 'kp-tree-head kp-tree-head-theme', onClick: () => toggle(themeKey) }, h(Icon, { name: isOpen(themeKey) ? 'chevronDown' : 'chevronRight', size: 13 }), h('span', null, theme)),
                      isOpen(themeKey) ? h('div', { className: 'kp-tree-leaves' }, Object.keys(tree[subject][grade][module][theme]).map((tag) =>
                        h('button', { key: tag, type: 'button', className: cx('kp-tag kp-tag-leaf', selectedTag === tag ? 'kp-tag-selected' : ''), onClick: () => setSelectedTag(tag) }, tag, h('span', { className: 'kp-tag-count' }, String(tagInfo[tag] ? tagInfo[tag].count : 0))))) : null)
                  }) : null)
              }) : null)
          }) : null))),
      h('div', { className: 'kp-card kp-tag-detail' },
        selected ? h(React.Fragment, null,
          h('div', { className: 'kp-mini-label' }, '知识点'),
          h('h2', { className: 'kp-card-title-lg' }, selectedTag),
          h('div', { className: 'kp-tag-stats-row' },
            h('div', null, h('strong', null, String(selected.count)), h('span', null, '相关错题')),
            h('div', null, h('strong', null, `${selected.count > 0 ? Math.round((selected.mastered / selected.count) * 100) : 0}%`), h('span', null, '掌握率')),
            h('div', null, h('strong', null, String(selected.prerequisites.size)), h('span', null, '先修关联'))),
          selected.prerequisites.size > 0 ? h('div', { className: 'kp-prereq-chain' }, Array.from(selected.prerequisites).map((id, index) => h('div', { key: id, className: 'kp-prereq-node' }, h('span', { className: 'kp-prereq-index' }, String(index + 1)), h('span', { className: 'kp-prereq-label' }, `先修知识点 ${index + 1}`)))) : h('p', { className: 'kp-hint' }, '暂未关联先修知识点，可在对话中用课标图谱继续查找。'),
          h('div', { className: 'kp-row kp-row-wrap kp-mt' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.goNotebookWith({ tag: selectedTag }) }, '查看相关错题 →'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: () => openTagConversation(selectedTag) }, '在对话中查看先修知识点'))) : h('div', { className: 'kp-soft-empty' }, h(Icon, { name: 'layers', size: 28 }), h('p', null, '点击左侧任意知识点胶囊，这里会展示先修知识点和关联错题。')))) : tab === 'custom' ? h('div', { className: 'kp-card' },
      h('div', { className: 'kp-card-head' }, h('div', null, h('h2', { className: 'kp-card-title' }, '自定义标签'), h('p', { className: 'kp-card-sub' }, '在错题详情页的知识点处按回车即可添加自定义标签。'))),
      h('div', { className: 'kp-custom-tags' }, allTags.map((tag) => h('button', { key: tag, type: 'button', className: 'kp-custom-tag', onClick: () => { setSelectedTag(tag); setTab('standard') } }, h('span', null, tag), h('strong', null, String(tagInfo[tag].count)), h('span', { className: 'kp-hint' }, `掌握 ${Math.round((tagInfo[tag].mastered / tagInfo[tag].count) * 100)}%`))))) : h('div', { className: 'kp-card' },
      h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '知识点使用统计')),
      h('div', { className: 'kp-usage-list' }, allTags.map((tag) => {
        const info = tagInfo[tag]
        const rate = info.count > 0 ? Math.round((info.mastered / info.count) * 100) : 0
        return h('button', { key: tag, type: 'button', className: 'kp-usage-row', onClick: () => ctx.goNotebookWith({ tag }) },
          h('div', { className: 'kp-usage-main' }, h('strong', null, tag), h('div', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-mastered', style: { width: `${rate}%` } }))),
          h('div', { className: 'kp-usage-nums' }, h('span', null, `${info.count} 题`), h('strong', null, `${rate}%`)))
      }))))
}

/* --------------------------------- Stats view ------------------------------ */

function TrendChart({ points }) {
  const data = points || []
  if (data.length === 0) return h('div', { className: 'kp-soft-empty' }, '这段时间还没有趋势数据。')
  const width = 360
  const height = 150
  const pad = 24
  const maxValue = Math.max(1, ...data.map((p) => Math.max(p.added, p.mastered)))
  const stepX = data.length > 1 ? (width - pad * 2) / (data.length - 1) : 0
  const x = (i) => pad + i * stepX
  const y = (v) => height - pad - (v / maxValue) * (height - pad * 2)
  const line = (key) => data.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ')
  const labels = [0, Math.floor((data.length - 1) / 2), data.length - 1].filter((v, i, arr) => arr.indexOf(v) === i)
  return h('div', { className: 'kp-chart-wrap' },
    h('svg', { viewBox: `0 0 ${width} ${height}`, className: 'kp-line-chart', role: 'img', 'aria-label': '新增错题与新掌握趋势' },
      [0, 0.5, 1].map((ratio, index) => h('line', { key: index, x1: pad, x2: width - pad, y1: y(maxValue * ratio), y2: y(maxValue * ratio), stroke: '#e5e9f0', strokeWidth: 1, strokeDasharray: '3 4' })),
      h('path', { d: line('added'), fill: 'none', stroke: '#3B5BDB', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      h('path', { d: line('mastered'), fill: 'none', stroke: '#16A34A', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      data.map((p, i) => h(React.Fragment, { key: i },
        h('circle', { cx: x(i), cy: y(p.added), r: 2.6, fill: '#3B5BDB' }),
        h('circle', { cx: x(i), cy: y(p.mastered), r: 2.6, fill: '#16A34A' }))),
      labels.map((i) => h('text', { key: `label-${i}`, x: x(i), y: height - 6, textAnchor: 'middle', fontSize: 9, fill: '#64748b' }, data[i] ? data[i].label : ''))),
    h('div', { className: 'kp-chart-legend' }, h('span', null, h('i', { className: 'kp-legend-dot kp-legend-blue' }), '新增错题'), h('span', null, h('i', { className: 'kp-legend-dot kp-legend-green' }), '新掌握')))
}

function DonutChart({ slices, total }) {
  const colors = ['#3B5BDB', '#6366F1', '#D97706', '#16A34A', '#E11D48', '#0EA5E9', '#8B5CF6']
  if (!slices || slices.length === 0) return h('div', { className: 'kp-soft-empty' }, '暂无科目分布数据。')
  let cursor = 0
  const stops = slices.map((slice, index) => {
    const start = cursor
    cursor += slice.percent
    return `${colors[index % colors.length]} ${start}% ${Math.min(100, cursor)}%`
  })
  const background = `conic-gradient(${stops.join(', ')})`
  return h('div', { className: 'kp-donut-wrap' },
    h('div', { className: 'kp-donut', style: { background } }, h('div', { className: 'kp-donut-hole' }, h('strong', null, String(total)), h('span', null, '错题'))),
    h('div', { className: 'kp-donut-legend' }, slices.map((slice, index) => h('div', { key: slice.subject, className: 'kp-donut-legend-row' },
      h('span', { className: 'kp-legend-dot', style: { background: colors[index % colors.length] } }),
      h('span', { className: 'kp-donut-legend-name' }, slice.label),
      h('strong', null, `${slice.count} 题`),
      h('span', { className: 'kp-hint' }, `${slice.percent}%`)))))
}

function StatsView({ ctx }) {
  const [tab, setTab] = useState('error')
  const [range, setRange] = useState('30d')
  const [subject, setSubject] = useState('all')
  const [errorStats, setErrorStats] = useState(null)
  const [practiceStats, setPracticeStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [localError, setLocalError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      if (tab === 'error') {
        const data = await api('GET', `/stats/errors?range=${range}&subject=${encodeURIComponent(subject)}`)
        setErrorStats(data)
      } else {
        const data = await api('GET', `/stats/practices?range=${range}&subject=${encodeURIComponent(subject)}`)
        setPracticeStats(data)
      }
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoading(false) }
  }, [tab, range, subject])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const notebooks = (ctx.overview && ctx.overview.notebooks) || []
  const subjectOptions = Array.from(new Set(notebooks.map((notebook) => notebook.subject).filter(Boolean)))

  return h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'chart', size: 15 }), '统计'),
        h('h1', { className: 'kp-page-title' }, '看见进步，不制造焦虑'),
        h('p', { className: 'kp-page-sub' }, '错题统计看存量，练习统计看动作。这里没有排名，也没有永久标签。')),
      h('div', { className: 'kp-head-actions' },
        h(Select, { value: range, ariaLabel: '时间范围', onChange: setRange, options: Object.keys(RANGE_LABELS).map((key) => ({ value: key, label: RANGE_LABELS[key] })) }),
        h(Select, { value: subject, ariaLabel: '学科', onChange: setSubject, options: [{ value: 'all', label: '全部学科' }].concat(subjectOptions.map((key) => ({ value: key, label: subjectLabel(key) }))) }))),
    h('div', { className: 'kp-tabs-row' }, h(Segmented, { options: [{ value: 'error', label: '错题统计' }, { value: 'practice', label: '练习统计' }], value: tab, onChange: setTab })),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    loading ? h('div', { className: 'kp-loading' }, '正在汇总学习数据…') : tab === 'error' && errorStats && errorStats.totalMistakes === 0 ? h(EmptyState, { title: '还没有错题统计', text: '录入第一道错题并完成一次练习后，这里会出现趋势和薄弱知识点。', actionLabel: '去录入第一道错题', onAction: () => ctx.navigate('intake'), icon: 'chart' }) : tab === 'practice' && practiceStats && practiceStats.totalPractices === 0 ? h(EmptyState, { title: '还没有练习记录', text: '完成一次启发辅导、变式或试卷回填，学习日历就会亮起来。', actionLabel: '去今日复习', onAction: () => ctx.navigate('review'), icon: 'chart' }) : tab === 'error' ? (errorStats ? h(React.Fragment, null,
      h('div', { className: 'kp-kpi-grid' },
        h('div', { className: 'kp-kpi-card' }, h('span', { className: 'kp-kpi-label' }, '累计错题'), h('strong', { className: 'kp-kpi-num' }, String(errorStats.totalMistakes)), h('span', { className: 'kp-kpi-sub' }, '当前时间范围内')),
        h('button', { type: 'button', className: 'kp-kpi-card kp-kpi-card-btn', onClick: () => ctx.goNotebookWith({ status: 'mastered' }) }, h('span', { className: 'kp-kpi-label' }, '已掌握'), h('strong', { className: 'kp-kpi-num kp-num-green' }, String(errorStats.masteredCount)), h('span', { className: 'kp-kpi-sub' }, '点击查看已掌握错题')),
        h('div', { className: 'kp-kpi-card' }, h('span', { className: 'kp-kpi-label' }, '掌握率'), h('strong', { className: 'kp-kpi-num kp-num-blue' }, `${errorStats.masteryRate}%`), h('span', { className: 'kp-kpi-sub' }, `掌握线 ${(ctx.prefs && ctx.prefs.masteryThreshold) || 50}%`))),
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '三态进度'), h('span', { className: 'kp-hint' }, '状态由练习记录自动推导')),
        h('div', { className: 'kp-state-strip' },
          errorStats.totalMistakes === 0 ? h('div', { className: 'kp-state-segment kp-state-new', style: { width: '100%' } }) : h(React.Fragment, null,
            errorStats.newCount > 0 ? h('div', { className: 'kp-state-segment kp-state-new', style: { width: `${(errorStats.newCount / errorStats.totalMistakes) * 100}%` } }) : null,
            errorStats.reviewingCount > 0 ? h('div', { className: 'kp-state-segment kp-state-reviewing', style: { width: `${(errorStats.reviewingCount / errorStats.totalMistakes) * 100}%` } }) : null,
            errorStats.masteredCount > 0 ? h('div', { className: 'kp-state-segment kp-state-mastered', style: { width: `${(errorStats.masteredCount / errorStats.totalMistakes) * 100}%` } }) : null)),
        h('div', { className: 'kp-state-legend' },
          h('button', { type: 'button', className: 'kp-legend-btn', onClick: () => ctx.goNotebookWith({ status: 'new' }) }, h('i', { className: 'kp-legend-dot kp-legend-amber' }), `待复习 ${errorStats.newCount}`),
          h('button', { type: 'button', className: 'kp-legend-btn', onClick: () => ctx.goNotebookWith({ status: 'reviewing' }) }, h('i', { className: 'kp-legend-dot kp-legend-indigo' }), `复习中 ${errorStats.reviewingCount}`),
          h('button', { type: 'button', className: 'kp-legend-btn', onClick: () => ctx.goNotebookWith({ status: 'mastered' }) }, h('i', { className: 'kp-legend-dot kp-legend-green' }), `已掌握 ${errorStats.masteredCount}`))),
      h('div', { className: 'kp-stats-grid' },
        h('div', { className: 'kp-card' }, h('h2', { className: 'kp-card-title' }, '科目分布'), h(DonutChart, { slices: errorStats.subjectDistribution, total: errorStats.totalMistakes })),
        h('div', { className: 'kp-card' }, h('h2', { className: 'kp-card-title' }, '新增 vs 新掌握趋势'), h(TrendChart, { points: errorStats.trend })),
        h('div', { className: 'kp-card' },
          h('h2', { className: 'kp-card-title' }, '错因分布'),
          errorStats.mistakeTypeDistribution.length === 0 ? h('div', { className: 'kp-soft-empty' }, '暂无错因记录。') : h('div', { className: 'kp-bar-list' }, errorStats.mistakeTypeDistribution.map((row) => h('div', { key: row.type, className: 'kp-bar-row' },
            h('div', { className: 'kp-bar-head' }, h('span', null, row.type === 'unknown' ? '暂未归因' : (MISTAKE_LABELS[row.type] || row.type)), h('strong', null, String(row.count))),
            h('div', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-blue', style: { width: `${errorStats.totalMistakes > 0 ? (row.count / errorStats.totalMistakes) * 100 : 0}%` } })))))),
        h('div', { className: 'kp-card' },
          h('h2', { className: 'kp-card-title' }, '难度分布'),
          h('div', { className: 'kp-difficulty-bars' }, errorStats.difficultyDistribution.map((row) => h('div', { key: row.difficulty, className: 'kp-difficulty-col' },
            h('div', { className: 'kp-difficulty-track' }, h('div', { className: 'kp-difficulty-fill', style: { height: `${Math.max(4, errorStats.totalMistakes > 0 ? (row.count / errorStats.totalMistakes) * 100 : 4)}%` } })),
            h('span', { className: 'kp-difficulty-label' }, `${row.difficulty} 星`),
            h('strong', null, String(row.count))))))),
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '薄弱知识点 Top 10'), h('span', { className: 'kp-hint' }, '点击可跳到错题本继续练')),
        errorStats.weakTopics.length === 0 ? h('div', { className: 'kp-soft-empty' }, '还没有知识点数据，录入错题时添加标签即可看到。') : h('div', { className: 'kp-weak-list' }, errorStats.weakTopics.map((row, index) => h('button', { key: row.tag, type: 'button', className: 'kp-weak-row', onClick: () => ctx.goNotebookWith({ tag: row.tag }) },
          h('span', { className: 'kp-rank-num' }, String(index + 1)),
          h('span', { className: 'kp-weak-name' }, row.tag),
          h('span', { className: 'kp-weak-counts' }, `${row.count} 道错题`),
          h('span', { className: 'kp-weak-wrongs' }, `累计错 ${row.wrongCount} 次`),
          h('span', { className: 'kp-weak-rate' }, h('span', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-indigo', style: { width: `${row.masteryRate}%` } })), `${row.masteryRate}%`)))))) : null) : (practiceStats ? h(React.Fragment, null,
      h('div', { className: 'kp-kpi-grid' },
        h('div', { className: 'kp-kpi-card' }, h('span', { className: 'kp-kpi-label' }, '累计练习'), h('strong', { className: 'kp-kpi-num' }, String(practiceStats.totalPractices)), h('span', { className: 'kp-kpi-sub' }, '包括辅导、变式、试卷与补录')),
        h('div', { className: 'kp-kpi-card' }, h('span', { className: 'kp-kpi-label' }, '正确率'), h('strong', { className: 'kp-kpi-num kp-num-green' }, `${practiceStats.accuracy}%`), h('span', { className: 'kp-kpi-sub' }, `做对 ${practiceStats.correctCount} · 做错 ${practiceStats.wrongCount}`)),
        h('div', { className: 'kp-kpi-card' }, h('span', { className: 'kp-kpi-label' }, '活跃天数'), h('strong', { className: 'kp-kpi-num kp-num-blue' }, String(practiceStats.activeDays)), h('span', { className: 'kp-kpi-sub' }, '有练习记录的天数'))),
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '26 周学习日历'), h('span', { className: 'kp-hint' }, '颜色越深，练习次数越多')),
        h('div', { className: 'kp-heatmap-wrap' },
          h('div', { className: 'kp-heatmap' }, practiceStats.heatmap.map((day) => h('div', { key: day.date, className: `kp-heat-cell kp-heat-${day.level}`, title: `${day.date} · ${day.count} 次练习` }))),
          h('div', { className: 'kp-heatmap-legend' }, h('span', null, '少'), [0, 1, 2, 3, 4].map((level) => h('i', { key: level, className: `kp-heat-cell kp-heat-${level}` })), h('span', null, '多')))),
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '反复错题目 Top 10'), h('span', { className: 'kp-hint' }, '只做提醒，不贴标签')),
        practiceStats.repeatedWrong.length === 0 ? h('div', { className: 'kp-soft-empty' }, '这段时间还没有反复错的题目。') : h('div', { className: 'kp-repeat-list' }, practiceStats.repeatedWrong.map((row, index) => h('button', { key: row.mistakeId, type: 'button', className: 'kp-repeat-row', onClick: () => ctx.openDetail(row.mistakeId, 'stats') },
          h('span', { className: 'kp-rank-num' }, String(index + 1)),
          h('span', { className: 'kp-shortid kp-shortid-static' }, row.shortId),
          h('span', { className: 'kp-repeat-stem' }, h(RichText, { text: row.stem })),
          h('span', { className: 'kp-badge kp-badge-red' }, `做错 ${row.wrongCount} 次`),
          h(StatusBadge, { state: row.reviewState })))))) : null))
}

/* --------------------------------- Exams view ------------------------------ */

function examPrintUrl(examId, answers, blank) {
  return `${API_BASE}/exams/${encodeURIComponent(examId)}/print?answers=${answers ? '1' : '0'}&blank=${encodeURIComponent(blank || 'auto')}`
}

function ExamsView({ ctx, examId, setExamId }) {
  const [list, setList] = useState([])
  const [loadingList, setLoadingList] = useState(true)
  const [exam, setExam] = useState(null)
  const [loadingExam, setLoadingExam] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [answers, setAnswers] = useState(false)
  const [blank, setBlank] = useState('auto')
  const [results, setResults] = useState({})
  const [busy, setBusy] = useState(false)

  const loadList = useCallback(async () => {
    setLoadingList(true)
    try {
      const data = await api('GET', '/exams')
      setList(data.items || [])
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoadingList(false) }
  }, [])

  const loadExam = useCallback(async () => {
    if (!examId) { setExam(null); return }
    setLoadingExam(true)
    try {
      const data = await api('GET', `/exams/${encodeURIComponent(examId)}`)
      setExam(data)
      setResults({})
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setLoadingExam(false) }
  }, [examId])

  useEffect(() => { if (!examId) void loadList() }, [loadList, examId, ctx.dataVersion])
  useEffect(() => { if (examId) void loadExam() }, [loadExam, ctx.dataVersion])

  const printExam = () => {
    if (!exam) return
    const url = examPrintUrl(exam.id, answers, blank)
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer')
    } else { ctx.showToast('请在新窗口打开打印预览。') }
  }

  const downloadOffline = async () => {
    if (!exam) return
    setBusy(true)
    try {
      const response = await fetch(examPrintUrl(exam.id, answers, blank), { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new Error('离线试卷生成失败。')
      const html = await response.text()
      downloadText(html, `${exam.title || 'KidPilot试卷'}.html`, 'text/html;charset=utf-8')
      ctx.showToast('已下载可离线打开的 A4 试卷 HTML。')
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const saveLayout = async () => {
    if (!exam) return
    setBusy(true)
    try {
      const updated = await api('PATCH', `/exams/${encodeURIComponent(exam.id)}`, {
        items: exam.items.map((item) => ({ mistakeId: item.mistakeId, blankHeightPx: item.blankHeightPx })),
      })
      setExam(updated)
      ctx.showToast('单题留白设置已保存。')
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const submitResults = async () => {
    if (!exam) return
    const missing = exam.items.filter((item) => !results[item.mistakeId])
    if (missing.length > 0) { ctx.showToast(`还有 ${missing.length} 道题没有录入结果。`); return }
    setBusy(true)
    try {
      await api('POST', `/exams/${encodeURIComponent(exam.id)}/results`, {
        results: exam.items.map((item) => ({ mistakeId: item.mistakeId, result: results[item.mistakeId] })),
      })
      ctx.showToast('试卷结果已回填，掌握度和复习计划已更新。')
      ctx.refreshAll()
      await loadExam()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  if (!examId) {
    return h('section', { className: 'kp-view' },
      h('div', { className: 'kp-page-head' },
        h('div', null,
          h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'file', size: 15 }), '试卷'),
          h('h1', { className: 'kp-page-title' }, '把错题组一张纸，回到纸笔练习'),
          h('p', { className: 'kp-page-sub' }, '支持 A4 打印、离线 HTML 和按来源短 ID 回填结果。')),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => ctx.navigate('notebook') }, h(Icon, { name: 'plus', size: 16 }), '从错题本组卷')),
      localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
      loadingList ? h('div', { className: 'kp-loading' }, '正在整理试卷列表…') : list.length === 0 ? h(EmptyState, {
        title: '还没有生成试卷',
        text: '去错题本多选几道题，点击“批量打印 / 组卷”，就能生成可打印的 A4 练习卷。',
        actionLabel: '去错题本选题目',
        onAction: () => ctx.navigate('notebook'),
        icon: 'file',
      }) : h('div', { className: 'kp-exam-list' }, list.map((entry) => h('article', { key: entry.id, className: 'kp-exam-card' },
        h('div', { className: 'kp-exam-card-main' },
          h('div', { className: 'kp-row kp-row-wrap' },
            h('span', { className: `kp-badge ${entry.status === 'completed' ? 'kp-badge-green' : 'kp-badge-blue'}` }, entry.status === 'completed' ? '已完成' : '已生成'),
            h('span', { className: 'kp-hint' }, `${entry.itemCount} 道题 · ${entry.answeredCount} 道已回填`)),
          h('h2', { className: 'kp-exam-title' }, entry.title),
          h('div', { className: 'kp-exam-meta' }, `生成于 ${formatDate(entry.createdAt, true)}${entry.completedAt ? ` · 完成于 ${formatDate(entry.completedAt, true)}` : ''}`)),
        h('div', { className: 'kp-exam-card-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => setExamId(entry.id) }, entry.status === 'completed' ? '查看与打印' : '继续 / 打印'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { ctx.showToast('打开试卷详情后可预览 A4 打印版。'); setExamId(entry.id) } }, '打印预览'))))))
  }

  if (loadingExam && !exam) return h('section', { className: 'kp-view' }, h('div', { className: 'kp-loading' }, '正在打开试卷…'))
  if (!exam) return h('section', { className: 'kp-view' }, h(EmptyState, { title: '没有找到这张试卷', text: humanError(localError), actionLabel: '返回试卷列表', onAction: () => setExamId(null), icon: 'file' }))

  const status = exam.status
  return h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-row kp-row-wrap' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-ghost kp-btn-sm', onClick: () => setExamId(null) }, h(Icon, { name: 'arrowLeft', size: 15 }), '返回试卷列表'),
          h('span', { className: `kp-badge ${status === 'completed' ? 'kp-badge-green' : 'kp-badge-blue'}` }, status === 'completed' ? '已完成' : '已生成')),
        h('h1', { className: 'kp-page-title kp-page-title-sm' }, exam.title),
        h('p', { className: 'kp-page-sub' }, `${exam.items.length} 道题 · 生成于 ${formatDate(exam.createdAt, true)}${exam.completedAt ? ` · 完成于 ${formatDate(exam.completedAt, true)}` : ''}`)),
      h('div', { className: 'kp-head-actions' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: printExam }, h(Icon, { name: 'print', size: 16 }), '打印 / 保存 PDF'),
        h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: () => void downloadOffline() }, h(Icon, { name: 'download', size: 16 }), '下载离线 HTML'))),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-exam-detail-layout' },
      h('div', { className: 'kp-exam-preview-col' },
        h('div', { className: 'kp-card kp-print-settings' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, 'A4 打印设置'), h('span', { className: 'kp-hint' }, '默认不包含答案页，避免偷看')),
          h('div', { className: 'kp-print-controls' },
            h('label', { className: 'kp-check kp-check-lg' }, h('input', { type: 'checkbox', checked: answers, onChange: (e) => setAnswers(e.target.checked) }), '包含答案页'),
            h('label', { className: 'kp-field kp-field-inline' }, h('span', { className: 'kp-label' }, '留白模式'), h(Select, { value: blank, ariaLabel: '留白模式', onChange: setBlank, options: Object.keys(BLANK_LABELS).map((key) => ({ value: key, label: BLANK_LABELS[key] })) })))),
        h('div', { className: 'kp-card kp-preview-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, 'A4 预览'), h('span', { className: 'kp-hint' }, '打印 / 另存 PDF 会使用这份排版')),
          h('iframe', { className: 'kp-print-frame', title: 'A4 打印预览', src: examPrintUrl(exam.id, answers, blank) })),
        h('div', { className: 'kp-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '单题留白微调'), h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void saveLayout() }, '保存留白')),
          h('div', { className: 'kp-blank-list' }, exam.items.map((item, index) => h('div', { key: item.mistakeId, className: 'kp-blank-row' },
            h('span', { className: 'kp-blank-num' }, `${index + 1}.`),
            h('span', { className: 'kp-blank-stem' }, h(RichText, { text: item.stem })),
            h('input', { className: 'kp-input kp-blank-input', type: 'number', min: '0', max: '2000', value: item.blankHeightPx === null ? '' : String(item.blankHeightPx), placeholder: '自动', onChange: (e) => setExam(Object.assign({}, exam, { items: exam.items.map((it) => it.mistakeId === item.mistakeId ? Object.assign({}, it, { blankHeightPx: e.target.value === '' ? null : Number(e.target.value) }) : it) })) }),
            h('span', { className: 'kp-hint' }, 'px'))))),
      h('div', { className: 'kp-exam-result-col' },
        h('div', { className: 'kp-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '纸笔结果回填'), h('span', { className: `kp-badge ${status === 'completed' ? 'kp-badge-green' : 'kp-badge-amber'}` }, status === 'completed' ? '已回填' : '等待回填')),
          h('p', { className: 'kp-hint' }, '每题右上角都有来源 ID。做完后按题录入结果，会自动回写到来源错题的时间线、掌握度和复习周期。'),
          h('div', { className: 'kp-result-list' }, exam.items.map((item, index) => h('div', { key: item.mistakeId, className: 'kp-result-item' },
            h('div', { className: 'kp-result-item-head' },
              h('span', { className: 'kp-result-num' }, `${index + 1}.`),
              h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => ctx.openDetail(item.mistakeId, 'exams') }, `来源 ${item.shortId}`),
              h('span', { className: 'kp-badge kp-badge-gray' }, QUESTION_TYPE_LABELS[item.questionType] || '题目'),
              item.attempts.map((attempt, i) => h('span', { key: i, className: `kp-badge ${attempt.result === 'correct' ? 'kp-badge-green' : 'kp-badge-red'}` }, `第 ${i + 1} 次 ${formatShortDate(attempt.ts)} ${RESULT_LABELS[attempt.result]}`))),
            h('div', { className: 'kp-result-stem' }, h(RichText, { text: item.stem })),
            h('div', { className: 'kp-result-buttons' },
              h('button', { type: 'button', className: cx('kp-result-btn', results[item.mistakeId] === 'correct' ? 'kp-result-btn-correct' : ''), onClick: () => setResults(Object.assign({}, results, { [item.mistakeId]: 'correct' })) }, '做对'),
              h('button', { type: 'button', className: cx('kp-result-btn', results[item.mistakeId] === 'wrong' ? 'kp-result-btn-wrong' : ''), onClick: () => setResults(Object.assign({}, results, { [item.mistakeId]: 'wrong' })) }, '做错'),
              h('button', { type: 'button', className: cx('kp-result-btn', results[item.mistakeId] === 'wrong' ? 'kp-result-btn-wrong' : ''), onClick: () => setResults(Object.assign({}, results, { [item.mistakeId]: 'wrong' })) }, '不会做')))))),
          h('div', { className: 'kp-result-footer' },
            h('span', { className: 'kp-hint' }, `已选择 ${Object.keys(results).length} / ${exam.items.length} 题`),
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || Object.keys(results).length !== exam.items.length, onClick: () => void submitResults() }, busy ? '正在回填…' : '保存回填结果'))))))
}

/* -------------------------------- Settings -------------------------------- */

function Toggle({ checked, onChange, label, desc }) {
  return h('label', { className: 'kp-setting-row' },
    h('div', { className: 'kp-setting-copy' }, h('strong', null, label), desc ? h('span', null, desc) : null),
    h('button', { type: 'button', role: 'switch', 'aria-checked': checked, className: cx('kp-switch', checked ? 'kp-switch-on' : ''), onClick: () => onChange(!checked) }, h('span', { className: 'kp-switch-knob' })))
}

function SettingsModal({ ctx, prefs, onClose, onSaved }) {
  const [draft, setDraft] = useState(Object.assign({}, DEFAULT_PREFS, prefs || {}))
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [newNotebookName, setNewNotebookName] = useState('')
  const [newNotebookSubject, setNewNotebookSubject] = useState('math')
  const [notebookBusy, setNotebookBusy] = useState(false)
  const set = (patch) => setDraft(Object.assign({}, draft, patch))
  const notebooks = (ctx.overview && ctx.overview.notebooks) || []

  const createNotebook = async () => {
    const name = newNotebookName.trim()
    if (!name) { setLocalError(new Error('请填写错题本名称，例如“英语”。')); return }
    setNotebookBusy(true)
    setLocalError(null)
    try {
      await api('POST', '/notebooks', { name, subject: newNotebookSubject, stage: '上海五四制' })
      setNewNotebookName('')
      ctx.showToast(`已新建错题本：${name}`)
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setNotebookBusy(false) }
  }

  const save = async () => {
    setBusy(true)
    setLocalError(null)
    try {
      const saved = await api('PUT', '/preferences', draft)
      onSaved(saved)
      ctx.showToast('设置已保存。')
      onClose()
    } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }

  const exportBackup = async () => {
    setBackupBusy(true)
    try {
      const backup = await api('GET', '/backup/export')
      downloadText(JSON.stringify(backup, null, 2), `kidpilot-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8')
      ctx.showToast('完整备份已导出。')
    } catch (error) { setLocalError(error) } finally { setBackupBusy(false) }
  }

  const importBackup = async (files) => {
    const file = files && files[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { setLocalError(new Error('备份文件超过 5 MB 上限。')); return }
    setImporting(true)
    setLocalError(null)
    try {
      const text = await file.text()
      let payload
      try { payload = JSON.parse(text) } catch (_) { throw new Error('备份文件不是有效的 JSON。') }
      const summary = await api('POST', '/backup/import', payload)
      ctx.showToast(`备份已导入：${summary.counts.mistakes} 道错题、${summary.counts.practices} 条练习记录。`)
      ctx.refreshAll()
      ctx.reloadPrefs()
      onClose()
    } catch (error) { setLocalError(error) } finally { setImporting(false) }
  }

  return h(Modal, {
    title: '设置',
    subtitle: '把学习节奏调成适合自己家的样子。',
    onClose: busy || importing ? null : onClose,
    wide: true,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => void save() }, busy ? '保存中…' : '保存设置')),
  },
  localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
  h('div', { className: 'kp-settings-section' },
    h('h3', { className: 'kp-settings-title' }, '学习与视角'),
    h('div', { className: 'kp-settings-row-static' }, h('span', null, '语言 / 时区'), h('strong', null, '简体中文 · 跟随本机时区')),
    h(Toggle, { checked: draft.confirmBeforeImport, onChange: (value) => set({ confirmBeforeImport: value }), label: '导入前人工确认', desc: '关闭后手动/直接录入可直接保存；AI 识别的图片结果始终需要确认。' }),
    h(Toggle, { checked: draft.enableSvgAnimation, onChange: (value) => set({ enableSvgAnimation: value }), label: 'SVG 分步动画讲解（可选增强）', desc: '默认关闭，避免 AI 演示误导；开启后也请结合原题核对。' }),
    h(Toggle, { checked: draft.enableGeoGebra, onChange: (value) => set({ enableGeoGebra: value }), label: 'GeoGebra 动态几何（预留）', desc: '当前版本仅保存偏好，后续演进接入。' })),
  h('div', { className: 'kp-settings-section' },
    h('h3', { className: 'kp-settings-title' }, '错题本管理'),
    h('div', { className: 'kp-notebook-list' }, notebooks.map((notebook) => h('span', { key: notebook.id, className: 'kp-notebook-chip' }, h(Icon, { name: 'book', size: 13 }), `${notebook.name} · ${notebook.stage}`))),
    h('div', { className: 'kp-row kp-row-wrap' },
      h('input', { className: 'kp-input', style: { maxWidth: '180px' }, value: newNotebookName, onChange: (e) => setNewNotebookName(e.target.value), placeholder: '新错题本名称，如英语' }),
      h(Select, { value: newNotebookSubject, ariaLabel: '错题本学科', onChange: setNewNotebookSubject, options: Object.keys(SUBJECT_LABELS).filter((key) => key !== 'mathematics').map((key) => ({ value: key, label: SUBJECT_LABELS[key] })) }),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: notebookBusy, onClick: () => void createNotebook() }, h(Icon, { name: 'plus', size: 14 }), notebookBusy ? '创建中…' : '新建错题本'))),
  h('div', { className: 'kp-settings-section' },
    h('h3', { className: 'kp-settings-title' }, '判重与掌握'),
    h('div', { className: 'kp-settings-grid' },
      h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, `题目判重相似度阈值：${Math.round(draft.dedupThreshold * 100)}%`), h('input', { type: 'range', min: '50', max: '100', step: '1', value: String(Math.round(draft.dedupThreshold * 100)), onChange: (e) => set({ dedupThreshold: Number(e.target.value) / 100 }), className: 'kp-range' })),
      h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, `掌握判定阈值：${draft.masteryThreshold}%`), h('input', { type: 'range', min: '30', max: '95', step: '1', value: String(draft.masteryThreshold), onChange: (e) => set({ masteryThreshold: Number(e.target.value) }), className: 'kp-range' })),
      h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '难度分组标签（逗号分隔）'), h('input', { className: 'kp-input', value: (draft.paperTierLabels || []).join('，'), onChange: (e) => set({ paperTierLabels: splitComma(e.target.value) }), placeholder: '基础，提高，其他' })))),
  h('div', { className: 'kp-settings-section' },
    h('h3', { className: 'kp-settings-title' }, '数据与隐私'),
    h('p', { className: 'kp-privacy-text' }, '本地保存题目与学习记录；调用外部 OCR / 大模型时，对应题目图片或文字会发送至已配置的服务端点。上传前请裁剪姓名与学校信息。密钥只通过凭据存储提供，不会出现在本页面或备份里。'),
    h('div', { className: 'kp-backup-actions' },
      h('button', { type: 'button', className: 'kp-btn', disabled: backupBusy || importing, onClick: () => void exportBackup() }, h(Icon, { name: 'download', size: 15 }), backupBusy ? '正在导出…' : '导出完整 JSON 备份'),
      h('label', { className: cx('kp-btn', importing ? 'kp-btn-disabled' : '') }, h(Icon, { name: 'upload', size: 15 }), importing ? '正在导入…' : '导入 JSON 备份', h('input', { type: 'file', accept: 'application/json,.json', className: 'kp-hidden-file', disabled: importing, onChange: (e) => { void importBackup(e.target.files); e.target.value = '' } })))),
  h('div', { className: 'kp-settings-section kp-settings-section-last' },
    h('div', { className: 'kp-boundary-note' }, h(Icon, { name: 'lock', size: 15 }), '导入备份会先校验格式版本与字段，再整体替换本地数据；建议先导出一份当前备份。')))
}

/* --------------------------------- App shell ------------------------------- */

function KidPilotApp(props) {
  const openConversation = props.openConversation
  const [view, setView] = useState('intake')
  const [role, setRole] = useState(readStoredRole)
  const [prefs, setPrefs] = useState(DEFAULT_PREFS)
  const [overview, setOverview] = useState(null)
  const [toast, setToast] = useState(null)
  const [error, setError] = useState(null)
  const [dataVersion, setDataVersion] = useState(0)
  const [modal, setModal] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [examId, setExamId] = useState(null)
  const [detailId, setDetailId] = useState(null)
  const [detailBack, setDetailBack] = useState('notebook')
  const [notebookJump, setNotebookJump] = useState(null)

  const showToast = useCallback((message) => { setToast(message) }, [])
  const reportError = useCallback((err) => { setError(err); setToast(null) }, [])

  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  const reloadPrefs = useCallback(async () => {
    try {
      const result = await api('GET', '/preferences')
      setPrefs(result)
    } catch (err) { reportError(err) }
  }, [reportError])

  const refreshOverview = useCallback(async () => {
    try {
      const result = await api('GET', '/overview')
      setOverview(result)
    } catch (err) { reportError(err) }
  }, [reportError])

  const refreshAll = useCallback(() => {
    setDataVersion((value) => value + 1)
    void refreshOverview()
    void reloadPrefs()
  }, [refreshOverview, reloadPrefs])

  useEffect(() => {
    void reloadPrefs()
    void refreshOverview()
  }, [reloadPrefs, refreshOverview])

  const scrollTop = () => {
    if (typeof document !== 'undefined') {
      const shell = document.querySelector('.kp-shell')
      if (shell && typeof shell.scrollTo === 'function') shell.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  const navigate = useCallback((next) => {
    setError(null)
    if (next === 'exams') setExamId(null)
    setView(next)
    scrollTop()
  }, [])

  const openDetail = useCallback((id, from) => {
    setDetailId(id)
    setDetailBack(from || view)
    setError(null)
    setView('detail')
    scrollTop()
  }, [view])

  const openExam = useCallback((id) => {
    setExamId(id)
    setError(null)
    setView('exams')
    scrollTop()
  }, [])

  const goNotebookWith = useCallback((filter) => {
    setNotebookJump({ filter, nonce: Date.now() })
    setError(null)
    setView('notebook')
    scrollTop()
  }, [])

  const openTutor = useCallback((item) => setModal({ type: 'tutor', item }), [])
  const openVariant = useCallback((item) => setModal({ type: 'variant', item }), [])

  const toggleRole = () => {
    const next = role === 'student' ? 'parent' : 'student'
    setRole(next)
    storeRole(next)
    showToast(next === 'parent' ? '已切换到家长视角。' : '已切换到学生视角。')
  }

  const closeActionModal = () => {
    setModal(null)
    refreshAll()
  }

  const ctx = {
    role, prefs, overview, dataVersion, openConversation,
    showToast, reportError, refreshAll, refreshOverview, reloadPrefs,
    navigate, openDetail, openExam, goNotebookWith, openTutor, openVariant,
  }

  let body
  if (view === 'notebook') body = h(NotebookView, { ctx, jumpFilter: notebookJump })
  else if (view === 'detail') body = h(DetailView, { ctx, mistakeId: detailId, backTarget: detailBack })
  else if (view === 'review') body = h(ReviewView, { ctx })
  else if (view === 'tags') body = h(TagsView, { ctx })
  else if (view === 'stats') body = h(StatsView, { ctx })
  else if (view === 'exams') body = h(ExamsView, { ctx, examId, setExamId })
  else body = null

  return h('div', { className: 'kp-root' },
    h(Topbar, { view, overview, role, onNavigate: navigate, onToggleRole: toggleRole, onOpenSettings: () => setSettingsOpen(true) }),
    h('main', { className: 'kp-shell' },
      h('div', { className: 'kp-shell-inner' },
        h(Banner, { error, notice: null, onDismiss: () => setError(null) }),
        // Keep the intake workbench mounted while navigating so selected files,
        // uploads, OCR progress, and unconfirmed drafts survive page switches.
        h('div', { className: 'kp-intake-host', hidden: view !== 'intake' }, h(IntakeView, { ctx, active: view === 'intake' })),
        body)),
    h(BottomNav, { view, overview, onNavigate: navigate }),
    toast ? h('div', { className: 'kp-toast', role: 'status' }, h(Icon, { name: 'check', size: 16 }), h('span', null, toast)) : null,
    settingsOpen ? h(SettingsModal, { ctx, prefs, onClose: () => setSettingsOpen(false), onSaved: (saved) => { setPrefs(saved); refreshAll() } }) : null,
    modal && modal.type === 'tutor' ? h(TutorModal, { ctx, item: modal.item, onClose: closeActionModal }) : null,
    modal && modal.type === 'variant' ? h(VariantModal, { ctx, item: modal.item, onClose: closeActionModal }) : null)
}

const STYLES = `
.kp-root {
  --kp-bg: #F4F6FA; --kp-card: #FFFFFF; --kp-ink: #1F2937; --kp-muted: #64748B; --kp-faint: #94A3B8;
  --kp-border: #E5E9F0; --kp-primary: #3B5BDB; --kp-primary-hover: #2F4BC0; --kp-primary-soft: #EEF2FF;
  --kp-green: #16A34A; --kp-green-soft: #F0FDF4; --kp-amber: #D97706; --kp-amber-soft: #FFFBEB;
  --kp-indigo: #4F46E5; --kp-indigo-soft: #EEF2FF; --kp-red: #E11D48; --kp-red-soft: #FEF2F2;
  --kp-shadow: 0 1px 2px rgba(15, 23, 42, .04), 0 8px 24px rgba(15, 23, 42, .04);
  height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  background: var(--kp-bg); color: var(--kp-ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px; line-height: 1.55; color-scheme: light;
}
.kp-root *, .kp-root *::before, .kp-root *::after { box-sizing: border-box; }
.kp-root button, .kp-root input, .kp-root select, .kp-root textarea { font-family: inherit; }
:where(.kp-root button) { color: inherit; }
.kp-root button:focus-visible, .kp-root a:focus-visible, .kp-root [tabindex]:focus-visible { outline: 2px solid #93A7F5; outline-offset: 2px; }
.kp-topbar { flex: none; min-height: 64px; display: flex; align-items: center; gap: 22px; padding: 0 24px; background: var(--kp-card); border-bottom: 1px solid var(--kp-border); z-index: 5; }
.kp-brand { display: flex; align-items: center; gap: 10px; flex: none; }
.kp-logo { width: 38px; height: 38px; display: grid; place-items: center; flex: none; }
.kp-brand-title { font-size: 17px; font-weight: 800; letter-spacing: -.02em; line-height: 1.2; }
.kp-brand-sub { font-size: 11px; color: var(--kp-muted); margin-top: 1px; }
.kp-topnav { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; }
.kp-navbtn { position: relative; display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; padding: 9px 13px; border-radius: 10px; color: #475569; cursor: pointer; font-size: 13.5px; font-weight: 500; white-space: nowrap; transition: background .15s, color .15s; }
.kp-navbtn:hover { background: #F1F5F9; color: var(--kp-ink); }
.kp-navbtn-active { background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; }
.kp-nav-badge { min-width: 18px; height: 18px; padding: 0 5px; display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; background: var(--kp-red); color: #fff; font-size: 10px; font-weight: 700; }
.kp-top-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.kp-role-pill { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--kp-border); background: #fff; border-radius: 999px; padding: 4px 11px 4px 5px; cursor: pointer; font-size: 12px; font-weight: 600; color: #475569; }
.kp-role-pill:hover { background: #F8FAFC; }
.kp-role-avatar { width: 25px; height: 25px; border-radius: 50%; display: grid; place-items: center; background: var(--kp-primary-soft); color: var(--kp-primary); font-size: 11px; font-weight: 700; }
.kp-icon-btn { width: 36px; height: 36px; display: inline-grid; place-items: center; border: 1px solid transparent; background: transparent; border-radius: 10px; cursor: pointer; color: #475569; }
.kp-icon-btn:hover { background: #F1F5F9; color: var(--kp-ink); }
.kp-icon-btn-sm { width: 24px; height: 24px; border-radius: 7px; }
.kp-shell { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; scroll-behavior: smooth; }
.kp-shell-inner { width: 100%; max-width: 1200px; margin: 0 auto; padding: 22px 28px 52px; display: flex; flex-direction: column; gap: 16px; }
.kp-view { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.kp-bottomnav { display: none; }
.kp-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-radius: 12px; padding: 10px 12px 10px 15px; font-size: 13px; }
.kp-banner-error { background: var(--kp-red-soft); color: #B91C1C; border: 1px solid #FECDD3; }
.kp-banner-ok { background: var(--kp-green-soft); color: #166534; border: 1px solid #BBF7D0; }
.kp-banner-text { flex: 1; }
.kp-toast { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 80; display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 32px); padding: 10px 16px; border-radius: 999px; background: #1F2937; color: #fff; font-size: 13px; box-shadow: 0 12px 32px rgba(15, 23, 42, .22); }
.kp-toast svg { color: #86EFAC; flex: none; }
.kp-card { background: var(--kp-card); border: 1px solid var(--kp-border); border-radius: 14px; padding: 18px; box-shadow: var(--kp-shadow); min-width: 0; }
.kp-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.kp-card-head-stack { align-items: flex-start; }
.kp-card-title { font-size: 15px; font-weight: 700; margin: 0; }
.kp-card-title-lg { font-size: 19px; font-weight: 750; margin: 0; letter-spacing: -.01em; }
.kp-card-sub { font-size: 12.5px; color: var(--kp-muted); margin: 4px 0 0; }
.kp-page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.kp-eyebrow { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--kp-primary); letter-spacing: .02em; margin-bottom: 4px; }
.kp-page-title { font-size: 25px; line-height: 1.25; letter-spacing: -.025em; margin: 0; font-weight: 800; }
.kp-page-title-sm { font-size: 21px; }
.kp-page-sub { margin: 6px 0 0; font-size: 13px; color: var(--kp-muted); }
.kp-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-row { display: flex; align-items: center; gap: 8px; }
.kp-row-wrap { flex-wrap: wrap; }
.kp-mt { margin-top: 12px; }
.kp-hint { font-size: 12px; color: var(--kp-muted); }
.kp-mini-label { font-size: 11px; font-weight: 700; color: var(--kp-muted); letter-spacing: .02em; }
.kp-label { font-size: 12px; font-weight: 600; color: #475569; }
.kp-label-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.kp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid #D7DEE9; background: #fff; color: #334155; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; transition: background .15s, border-color .15s, box-shadow .15s, transform .1s; white-space: nowrap; }
.kp-btn:hover:not(:disabled) { background: #F8FAFC; border-color: #C7D2E3; }
.kp-btn:active:not(:disabled) { transform: translateY(1px); }
.kp-btn:disabled, .kp-btn-disabled { opacity: .55; cursor: not-allowed; pointer-events: none; }
.kp-btn-primary { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; box-shadow: 0 5px 14px rgba(59, 91, 219, .2); }
.kp-btn-primary:hover:not(:disabled) { background: var(--kp-primary-hover); border-color: var(--kp-primary-hover); color: #fff; }
.kp-btn-primary:active:not(:disabled) { background: #2740A8; border-color: #2740A8; color: #fff; }
.kp-btn-soft { background: var(--kp-primary-soft); border-color: #D8E0FF; color: var(--kp-primary); }
.kp-btn-soft:hover:not(:disabled) { background: #E3E9FF; }
.kp-btn-ghost { border-color: transparent; background: transparent; color: #475569; padding-left: 8px; padding-right: 8px; }
.kp-btn-ghost:hover:not(:disabled) { background: #EEF2F7; border-color: transparent; }
.kp-btn-danger { color: var(--kp-red); border-color: #FECDD3; background: #FFF7F8; }
.kp-btn-danger-ghost { border-color: transparent; background: transparent; color: var(--kp-red); }
.kp-btn-danger-ghost:hover:not(:disabled) { background: var(--kp-red-soft); }
.kp-btn-dashed { border-style: dashed; color: var(--kp-muted); }
.kp-btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
.kp-linkbtn { border: 0; background: transparent; padding: 2px 3px; color: var(--kp-primary); cursor: pointer; font-size: 12.5px; font-weight: 600; }
.kp-linkbtn:hover { text-decoration: underline; }
.kp-segmented { display: inline-flex; align-items: center; gap: 3px; background: #EEF2F7; border-radius: 10px; padding: 3px; flex-wrap: wrap; }
.kp-segmented-wide { padding: 4px; }
.kp-segmented-btn { border: 0; background: transparent; padding: 7px 14px; border-radius: 8px; color: #64748B; cursor: pointer; font-size: 13px; font-weight: 600; white-space: nowrap; }
.kp-segmented-btn:hover { color: var(--kp-ink); }
.kp-segmented-active { background: #fff; color: var(--kp-primary); box-shadow: 0 1px 3px rgba(15, 23, 42, .1); }
.kp-segmented-sm .kp-segmented-btn { padding: 5px 9px; font-size: 12px; }
.kp-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; line-height: 1.55; white-space: nowrap; }
.kp-badge-green { background: var(--kp-green-soft); color: #15803D; }
.kp-badge-amber { background: var(--kp-amber-soft); color: #B45309; }
.kp-badge-indigo { background: var(--kp-indigo-soft); color: #4338CA; }
.kp-badge-blue { background: #EFF6FF; color: #1D4ED8; }
.kp-badge-red { background: var(--kp-red-soft); color: #BE123C; }
.kp-badge-gray { background: #F1F5F9; color: #475569; }
.kp-help-wrap { position: relative; display: inline-flex; align-items: center; }
.kp-badge-help { gap: 4px; padding-right: 5px; }
.kp-help-dot { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 50%; background: #CBD5E1; color: #334155; font-size: 10px; font-weight: 700; line-height: 1; cursor: help; }
.kp-help-wrap:hover .kp-help-dot, .kp-help-wrap:focus-within .kp-help-dot { background: #94A3B8; color: #fff; }
.kp-help-tip { position: absolute; top: calc(100% + 8px); right: 0; width: 270px; max-width: min(270px, 78vw); padding: 10px 12px; border-radius: 10px; background: #1F2937; color: #F8FAFC; font-size: 12px; line-height: 1.65; font-weight: 400; text-align: left; white-space: normal; box-shadow: 0 10px 28px rgba(15, 23, 42, .22); z-index: 30; display: flex; flex-direction: column; gap: 4px; opacity: 0; visibility: hidden; transform: translateY(-3px); transition: opacity .12s ease, transform .12s ease, visibility .12s; pointer-events: none; }
.kp-help-tip strong { font-size: 12px; color: #fff; }
.kp-help-tip-left { left: 0; right: auto; width: 300px; max-width: min(300px, 80vw); }
.kp-help-wrap:hover .kp-help-tip, .kp-help-wrap:focus-within .kp-help-tip { opacity: 1; visibility: visible; transform: translateY(0); }
.kp-card-title-wrap { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.kp-title-help .kp-help-dot { width: 16px; height: 16px; font-size: 10.5px; background: #E8EDF5; color: #64748B; border: 1px solid #CBD5E1; }
.kp-title-help:hover .kp-help-dot, .kp-title-help:focus-within .kp-help-dot { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; }
.kp-tag-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.kp-tag-row-lg { gap: 8px; margin-bottom: 10px; }
.kp-tag { display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px; border-radius: 999px; background: #F1F5F9; color: #475569; font-size: 11.5px; border: 0; white-space: nowrap; }
.kp-tag-lg { padding: 5px 11px; font-size: 12.5px; background: var(--kp-primary-soft); color: #3346B5; }
.kp-tag-more { background: #E2E8F0; color: #475569; }
.kp-tag-empty { background: transparent; border: 1px dashed #CBD5E1; color: var(--kp-faint); }
.kp-tag-remove { border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0 0 0 2px; font-size: 14px; line-height: 1; opacity: .7; }
.kp-tag-remove:hover { opacity: 1; }
.kp-tag-add-row { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
.kp-tag-add-row .kp-input { flex: 1; }
.kp-shortid { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #E2E8F0; background: #F8FAFC; color: #475569; border-radius: 7px; padding: 2px 7px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; font-weight: 600; cursor: pointer; }
.kp-shortid:hover { background: #EEF2FF; border-color: #C7D2FE; color: var(--kp-primary); }
.kp-shortid-static { cursor: default; }
.kp-stars { color: #F59E0B; letter-spacing: 1px; font-size: 14px; white-space: nowrap; }
.kp-stars-sm { font-size: 11.5px; }
.kp-star-rating { display: inline-flex; align-items: center; gap: 2px; min-height: 32px; }
.kp-star-btn { border: 0; background: transparent; cursor: pointer; padding: 0 2px; font-size: 22px; line-height: 1; color: #CBD5E1; transition: transform .12s ease, color .12s ease; }
.kp-star-btn:hover:not(:disabled) { transform: scale(1.12); color: #FBBF24; }
.kp-star-btn-active { color: #F59E0B; }
.kp-star-btn:disabled { cursor: not-allowed; opacity: .6; }
.kp-star-rating-label { margin-left: 6px; font-size: 12px; color: var(--kp-muted); }
.kp-type-tags { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0; }
.kp-chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #D8E0EA; background: #fff; color: #475569; border-radius: 999px; padding: 5px 11px; font-size: 12px; cursor: pointer; }
.kp-chip:hover:not(:disabled) { background: #F8FAFC; border-color: #C7D2E3; }
.kp-chip:disabled { opacity: .5; cursor: not-allowed; }
.kp-chip-active { background: var(--kp-primary-soft); border-color: #BFCBFF; color: var(--kp-primary); font-weight: 700; }
.kp-chip-ok { color: #15803D; border-color: #86EFAC; background: #F0FDF4; }
.kp-chip-warn { color: #B45309; border-color: #FCD34D; background: #FFFBEB; }
.kp-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.kp-input { width: 100%; border: 1px solid #D7DEE9; border-radius: 9px; background: #fff; color: var(--kp-ink); padding: 8px 10px; font-size: 13px; outline: none; transition: border-color .15s, box-shadow .15s; }
.kp-input:focus { border-color: #93A7F5; box-shadow: 0 0 0 3px rgba(59, 91, 219, .11); }
.kp-input::placeholder { color: #A3AFBF; }
.kp-textarea { resize: vertical; min-height: 64px; line-height: 1.6; }
.kp-textarea-resizable { resize: vertical; overflow: auto; min-height: 52px; }
.kp-textarea-lg { min-height: 150px; }
.kp-select { width: auto; min-width: 110px; max-width: 100%; padding-right: 28px; }
.kp-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.kp-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 12px; color: #475569; }
.kp-field-full { grid-column: 1 / -1; }
.kp-field-inline { flex-direction: row; align-items: center; gap: 7px; }
.kp-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-handwrite-panel { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; padding: 10px; border: 1px solid var(--kp-border); border-radius: 10px; background: #FBFCFE; }
.kp-handwrite-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-handwrite-canvas { position: relative; display: block; width: 100%; line-height: 0; border-radius: 8px; overflow: hidden; border: 1px solid var(--kp-border); background: #fff; }
.kp-handwrite-img { display: block; width: 100%; max-width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
.kp-handwrite-stage { position: absolute; inset: 0; cursor: crosshair; touch-action: none; }
.kp-handwrite-rect { position: absolute; border: 2px solid var(--kp-primary); background: rgba(59, 91, 219, .16); box-shadow: 0 0 0 1px rgba(255, 255, 255, .7) inset; pointer-events: none; }
.kp-handwrite-actions { align-items: center; }
.kp-advanced { border: 1px solid var(--kp-border); border-radius: 10px; padding: 9px 11px; background: #FAFBFD; font-size: 12px; color: #475569; }
.kp-advanced summary { cursor: pointer; font-weight: 600; color: #475569; }
.kp-advanced[open] summary { margin-bottom: 10px; }
.kp-code-block { display: block; margin: 4px 0; padding: 4px 7px; border-radius: 6px; background: #F1F5F9; color: #475569; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; word-break: break-all; }
.kp-trace-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.kp-rich { white-space: pre-wrap; overflow-wrap: anywhere; }
.kp-math { font-family: "Cambria Math", "STIX Two Math", Georgia, serif; color: #263B8F; background: #F4F6FF; border-radius: 4px; padding: 0 3px; }
.kp-inline-code { background: #F1F5F9; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.kp-figure-chip { display: inline-flex; align-items: center; padding: 1px 8px; margin: 0 2px; border-radius: 999px; background: #EEF2FF; color: #3B5BDB; border: 1px solid #D7E0FF; font-size: 11px; font-weight: 700; line-height: 1.6; vertical-align: 1px; }
.kp-rich-img { display: inline-block; max-width: 100%; max-height: 200px; margin: 3px 4px; vertical-align: middle; border-radius: 6px; border: 1px solid var(--kp-border); background: #fff; object-fit: contain; }
.kp-rich-img[title] { cursor: zoom-in; }
.kp-hidden-file { position: absolute; width: 1px; height: 1px; overflow: hidden; opacity: 0; pointer-events: none; }
.kp-inline-error { display: flex; align-items: flex-start; gap: 8px; border-radius: 10px; padding: 10px 12px; background: var(--kp-red-soft); border: 1px solid #FECDD3; color: #B91C1C; font-size: 12.5px; line-height: 1.5; }
.kp-inline-error svg { flex: none; margin-top: 1px; }
.kp-loading { padding: 34px 20px; text-align: center; color: var(--kp-muted); font-size: 13px; }
.kp-soft-empty { padding: 22px 16px; text-align: center; color: var(--kp-muted); font-size: 12.5px; background: #FAFBFD; border: 1px dashed #DCE3EC; border-radius: 11px; display: flex; flex-direction: column; align-items: center; gap: 7px; }
.kp-soft-empty p { margin: 0; max-width: 280px; }
.kp-empty-state { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 54px 24px; background: var(--kp-card); border: 1px dashed #D5DDE9; border-radius: 16px; }
.kp-empty-art { margin-bottom: 14px; }
.kp-empty-circle { width: 78px; height: 78px; border-radius: 50%; display: grid; place-items: center; background: linear-gradient(135deg, #EEF2FF, #E0E7FF); color: var(--kp-primary); border: 1px solid #DDE4FF; }
.kp-empty-title { margin: 0 0 6px; font-size: 17px; font-weight: 700; }
.kp-empty-text { margin: 0 0 18px; max-width: 420px; color: var(--kp-muted); font-size: 13px; }
.kp-privacy-mini { display: flex; align-items: flex-start; gap: 6px; font-size: 11.5px; line-height: 1.5; color: #64748B; background: #F8FAFC; border: 1px dashed #DCE3EC; border-radius: 9px; padding: 8px 9px; }
.kp-privacy-mini svg { flex: none; margin-top: 2px; }
.kp-privacy-text { font-size: 12.5px; line-height: 1.7; color: #475569; margin: 0 0 12px; }
.kp-boundary-note { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 1.6; color: #64748B; background: #EEF2FF; border: 1px solid #DDE4FF; border-radius: 11px; padding: 10px 13px; }
.kp-boundary-note svg { flex: none; margin-top: 2px; color: var(--kp-primary); }
/* intake */
.kp-hero { position: relative; overflow: hidden; display: flex; align-items: center; justify-content: space-between; gap: 22px; padding: 24px 26px; border-radius: 18px; background: linear-gradient(120deg, #EEF2FF 0%, #F8FAFF 52%, #FFF7ED 100%); border: 1px solid #E1E7F5; }
.kp-hero::after { content: ""; position: absolute; right: -60px; top: -80px; width: 240px; height: 240px; border-radius: 50%; background: radial-gradient(circle, rgba(99, 102, 241, .12), transparent 65%); pointer-events: none; }
.kp-hero-copy { max-width: 650px; position: relative; z-index: 1; }
.kp-hero-title { margin: 0; font-size: 24px; line-height: 1.3; font-weight: 800; letter-spacing: -.02em; color: #1E2A56; }
.kp-hero-text { margin: 8px 0 0; color: #52607A; font-size: 13px; line-height: 1.7; }
.kp-hero-stats { display: flex; gap: 10px; flex: none; position: relative; z-index: 1; }
.kp-hero-stat { min-width: 86px; padding: 10px 14px; border-radius: 12px; background: rgba(255, 255, 255, .82); border: 1px solid rgba(221, 228, 245, .9); display: flex; flex-direction: column; gap: 2px; box-shadow: 0 4px 14px rgba(59, 91, 219, .06); }
.kp-hero-stat-label { font-size: 11px; color: var(--kp-muted); }
.kp-hero-stat-num { font-size: 24px; line-height: 1.2; font-weight: 800; color: var(--kp-primary); }
.kp-hero-stat-warm .kp-hero-stat-num { color: var(--kp-amber); }
.kp-intake-card { padding: 20px 22px; }
.kp-intake-panel { display: flex; flex-direction: column; gap: 13px; }
.kp-dropzone { position: relative; min-height: 190px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 20px; border: 1.5px dashed #B9C6DE; border-radius: 14px; background: #FAFBFE; text-align: center; cursor: pointer; transition: border-color .15s, background .15s; }
.kp-dropzone:hover { border-color: #93A7F5; background: #F7F9FF; }
.kp-dropzone-has-image { padding: 12px; cursor: default; }
.kp-dropzone-icon { width: 56px; height: 56px; display: grid; place-items: center; border-radius: 16px; background: #EEF2FF; color: var(--kp-primary); margin-bottom: 3px; }
.kp-dropzone-title { font-size: 14px; font-weight: 700; color: #334155; }
.kp-dropzone-sub { font-size: 12px; line-height: 1.7; color: var(--kp-muted); max-width: 560px; }
.kp-dropzone-preview { width: 100%; display: flex; align-items: center; gap: 14px; text-align: left; }
.kp-dropzone-preview img { width: 130px; height: 96px; object-fit: cover; border-radius: 10px; border: 1px solid var(--kp-border); background: #fff; }
.kp-dropzone-preview-info { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.kp-dropzone-preview-info strong { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-dropzone-preview-info span { font-size: 12px; color: var(--kp-muted); }
.kp-intake-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-intake-submit { padding-top: 2px; }
.kp-ai-callout { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px; background: #F7F9FF; border: 1px solid #E0E7FF; flex-wrap: wrap; }
.kp-ai-callout-icon { width: 38px; height: 38px; border-radius: 11px; background: #fff; display: grid; place-items: center; color: var(--kp-primary); border: 1px solid #E1E7FF; flex: none; }
.kp-ai-callout-copy { flex: 1; min-width: 180px; }
.kp-ai-callout-copy strong { display: block; font-size: 13px; color: #334155; }
.kp-ai-callout-copy p { margin: 2px 0 0; font-size: 12px; color: var(--kp-muted); }
.kp-intake-host[hidden] { display: none !important; }
.kp-dropzone-compact { min-height: 118px; padding: 14px; }
.kp-dropzone-compact .kp-dropzone-icon { width: 42px; height: 42px; border-radius: 12px; }
.kp-ai-callout-warn { background: #FFFDF5; border-color: #FDE68A; }
.kp-ai-callout-warn .kp-ai-callout-icon { color: #B45309; border-color: #FDE68A; }
.kp-intake-batch { display: flex; flex-direction: column; gap: 9px; padding: 12px; border: 1px solid var(--kp-border); border-radius: 12px; background: #FCFDFF; }
.kp-intake-batch-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-intake-batch-head strong { display: block; font-size: 13px; color: #334155; }
.kp-intake-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 9px; }
.kp-intake-item { display: flex; gap: 9px; padding: 8px; border: 1px solid var(--kp-border); border-radius: 10px; background: #fff; min-width: 0; }
.kp-intake-item-thumb { width: 62px; height: 62px; flex: none; border-radius: 8px; overflow: hidden; background: #F1F5F9; display: grid; place-items: center; }
.kp-intake-item-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.kp-intake-item-placeholder { color: #94A3B8; }
.kp-intake-item-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.kp-intake-item-name { font-size: 12px; font-weight: 700; color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-intake-item-meta { font-size: 11px; color: var(--kp-muted); }
.kp-intake-item-error { font-size: 11px; color: var(--kp-red); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kp-intake-item-warn { font-size: 11px; color: #B45309; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-intake-item-actions { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px; }
.kp-intake-item .kp-btn { padding: 4px 8px; font-size: 11px; }
.kp-intake-next { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 13px 15px; border-radius: 12px; background: linear-gradient(135deg, #EEF2FF, #F7F9FF); border: 1px solid #D7E0FF; }
.kp-intake-next-copy { display: flex; flex-direction: column; gap: 3px; min-width: 220px; flex: 1; }
.kp-intake-next-copy strong { font-size: 13px; color: #1E2A56; }
.kp-intake-next-copy span { font-size: 12px; color: #52607A; }
/* modal */
.kp-modal-backdrop { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; padding: 22px; background: rgba(15, 23, 42, .38); backdrop-filter: blur(2px); }
.kp-modal { width: min(560px, 100%); max-height: min(88vh, 860px); display: flex; flex-direction: column; background: #fff; border-radius: 18px; box-shadow: 0 24px 70px rgba(15, 23, 42, .24); overflow: hidden; }
.kp-modal-wide { width: min(840px, 100%); }
.kp-modal.kp-modal-zoom-open { width: min(840px, calc(100vw - 520px)); margin-right: 460px; }
.kp-modal-head { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 20px 12px; border-bottom: 1px solid #EEF1F6; }
.kp-modal-title { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -.01em; }
.kp-modal-sub { margin: 4px 0 0; font-size: 12px; color: var(--kp-muted); }
.kp-modal-body { padding: 16px 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
.kp-modal-footer { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px 16px; border-top: 1px solid #EEF1F6; background: #FBFCFE; }
.kp-modal-actions-right { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding-top: 2px; }
.kp-import-layout { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 16px; align-items: start; }
.kp-import-side { display: flex; flex-direction: column; gap: 9px; }
.kp-original-preview { border: 1px solid var(--kp-border); border-radius: 11px; padding: 8px; background: #FAFBFD; }
.kp-original-preview img { width: 100%; max-height: 200px; object-fit: contain; border-radius: 7px; background: #fff; display: block; }
.kp-original-zoom { position: relative; display: block; width: 100%; padding: 0; margin: 0 0 6px; border: 0; border-radius: 7px; background: transparent; cursor: zoom-in; overflow: hidden; }
.kp-original-zoom:focus-visible { outline: 2px solid var(--kp-primary); outline-offset: 2px; }
.kp-original-zoom img { transition: transform .15s; }
.kp-original-zoom:hover img { transform: scale(1.02); }
.kp-original-zoom-hint { position: absolute; right: 5px; bottom: 5px; display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 999px; background: rgba(15, 23, 42, .62); color: #fff; font-size: 10px; line-height: 1.5; pointer-events: none; }
.kp-stem-preview { border: 1px solid var(--kp-border); border-radius: 10px; background: #FBFCFE; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.kp-stem-preview-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-stem-preview-body { font-size: 14px; line-height: 1.75; color: #1F2937; min-height: 22px; }
.kp-lightbox { position: fixed; z-index: 200; display: flex; flex-direction: column; padding: 10px; background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; box-shadow: 0 18px 50px rgba(15, 23, 42, .28); }
.kp-lightbox-floating { top: 16px; right: 16px; width: min(520px, 48vw); height: min(76vh, 680px); min-width: 300px; min-height: 220px; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); resize: both; overflow: hidden; }
.kp-lightbox-toolbar { flex: none; display: flex; align-items: center; justify-content: flex-start; gap: 6px; padding: 2px 2px 8px; flex-wrap: wrap; cursor: move; user-select: none; }
.kp-lightbox-title { font-size: 12px; font-weight: 700; color: #334155; margin-right: auto; white-space: nowrap; }
.kp-lightbox-zoom { color: #334155; font-size: 12px; min-width: 44px; text-align: center; }
.kp-lightbox-stage { flex: 1; min-height: 0; overflow: auto; display: flex; align-items: flex-start; justify-content: center; border-radius: 10px; background: #F8FAFC; border: 1px solid #EEF1F6; padding: 8px; cursor: default; }
.kp-lightbox-canvas { flex: none; max-width: none; }
.kp-lightbox-img { display: block; width: 100%; height: auto; border-radius: 8px; background: #fff; }
.kp-preview-note { display: flex; align-items: flex-start; gap: 5px; font-size: 11px; color: var(--kp-muted); line-height: 1.5; }
.kp-preview-note svg { flex: none; margin-top: 2px; }
.kp-import-tabs { display: flex; flex-direction: column; gap: 4px; }
.kp-import-tab { display: flex; align-items: center; gap: 4px; padding: 5px 7px; border-radius: 8px; border: 1px solid transparent; }
.kp-import-tab-active { background: var(--kp-primary-soft); border-color: #D7E0FF; }
.kp-import-tab-pending { background: #FFF7F8; border-color: #FECDD3; }
.kp-icon-btn-danger { color: var(--kp-red); background: var(--kp-red-soft); }
.kp-delete-confirm { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid #FECDD3; border-radius: 9px; background: #FFF7F8; }
.kp-delete-confirm-text { font-size: 11.5px; line-height: 1.5; color: #9F1239; }
.kp-import-tabs-scroll { max-height: 360px; overflow-y: auto; padding-right: 2px; }
.kp-import-image-strip { display: flex; gap: 5px; overflow-x: auto; padding-bottom: 2px; }
.kp-import-image-thumb { flex: none; width: 52px; border: 1px solid var(--kp-border); border-radius: 8px; background: #fff; padding: 3px; display: flex; flex-direction: column; align-items: center; gap: 2px; cursor: pointer; }
.kp-import-image-thumb img { width: 100%; height: 38px; object-fit: cover; border-radius: 5px; display: block; }
.kp-import-image-thumb span { font-size: 9.5px; color: var(--kp-muted); }
.kp-import-image-thumb-active { border-color: #93A7F5; box-shadow: 0 0 0 2px rgba(59, 91, 219, .1); }
.kp-import-bulk { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--kp-border); border-radius: 9px; background: #FAFBFD; }
.kp-import-bulk-select { display: flex; flex-direction: column; gap: 3px; }
.kp-input-sm { padding: 5px 7px; font-size: 11.5px; }
.kp-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #475569; cursor: pointer; }
.kp-check input { accent-color: var(--kp-primary); }
.kp-check-lg { font-size: 13px; font-weight: 600; }
.kp-import-form { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.kp-dup-card { border: 1px solid #FDE68A; background: #FFFBEB; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.kp-dup-title { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #92400E; }
.kp-dup-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.kp-dup-box { background: #fff; border: 1px solid #F1E3BF; border-radius: 9px; padding: 9px; min-width: 0; }
.kp-dup-box-new { border-color: #D8E0FF; }
.kp-dup-stem { font-size: 12px; color: #475569; max-height: 74px; overflow: auto; margin-top: 3px; }
.kp-dup-wrong { margin-top: 7px; padding-top: 6px; border-top: 1px dashed #E7D7A8; }
.kp-dup-wrong-text { font-size: 12px; color: #9F1239; line-height: 1.55; overflow-wrap: anywhere; }
.kp-dup-note { font-size: 12px; line-height: 1.6; color: #92400E; }
.kp-dup-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.kp-low-confidence { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; border-radius: 9px; padding: 8px 10px; font-size: 12px; }
.kp-compare-list { display: flex; flex-direction: column; gap: 10px; }
.kp-compare-row { border: 1px solid var(--kp-border); border-radius: 11px; padding: 11px; display: flex; flex-direction: column; gap: 9px; background: #FAFBFD; }
.kp-compare-row-hit { border-color: #FCD34D; background: #FFFDF5; }
.kp-compare-pair { display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: center; }
.kp-compare-item { font-size: 12px; color: #475569; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.kp-compare-vs { font-size: 11px; color: var(--kp-faint); }
.kp-compare-score { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--kp-muted); }
.kp-compare-score strong { color: var(--kp-primary); font-size: 14px; }
/* notebook */
.kp-toolbar { padding: 13px 16px 12px; display: flex; flex-direction: column; gap: 11px; }
.kp-toolbar-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.kp-searchbox { display: flex; align-items: center; gap: 7px; flex: 0 1 300px; width: 300px; max-width: 100%; border: 1px solid #D7DEE9; border-radius: 10px; padding: 0 10px; background: #FBFCFE; color: #94A3B8; }
.kp-searchbox:focus-within { border-color: #93A7F5; box-shadow: 0 0 0 3px rgba(59, 91, 219, .09); }
.kp-search-input { flex: 1; border: 0; outline: 0; background: transparent; padding: 8px 0; font-size: 13px; color: var(--kp-ink); min-width: 0; }
.kp-search-clear { flex: none; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%; background: #E8EDF5; color: #64748B; font-size: 12px; line-height: 1; display: grid; place-items: center; cursor: pointer; }
.kp-search-clear:hover { background: #D7DEE9; color: #334155; }
.kp-toolbar-count { margin-left: 2px; padding: 4px 10px; border-radius: 999px; background: #F1F5F9; color: #475569; font-size: 12px; font-weight: 600; white-space: nowrap; }
.kp-toolbar-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px dashed var(--kp-border); }
.kp-filter-field { display: inline-flex; align-items: center; gap: 3px; height: 34px; padding: 0 4px 0 10px; border: 1px solid #DCE3EC; border-radius: 9px; background: #fff; }
.kp-filter-field:focus-within { border-color: #93A7F5; box-shadow: 0 0 0 3px rgba(59, 91, 219, .09); }
.kp-filter-label { font-size: 11.5px; color: var(--kp-muted); white-space: nowrap; }
.kp-filter-select { border: 0; outline: 0; background: transparent; height: 100%; padding: 0 4px; font-size: 12.5px; font-weight: 600; color: #334155; cursor: pointer; max-width: 160px; }
.kp-filter-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.kp-tier-row { display: inline-flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-left: 4px; }
.kp-tier-row .kp-mini-label { margin: 0; }
.kp-filter-clear { margin-left: auto; }
.kp-mistake-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
.kp-mistake-card { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 10px; min-height: 218px; padding: 15px 15px 13px 18px; background: var(--kp-card); border: 1px solid var(--kp-border); border-radius: 14px; box-shadow: 0 2px 8px rgba(15, 23, 42, .035); cursor: pointer; transition: transform .15s, box-shadow .15s, border-color .15s; }
.kp-mistake-card:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgba(15, 23, 42, .09); border-color: #CFD9EA; }
.kp-mistake-card-selected { border-color: #93A7F5; box-shadow: 0 0 0 2px rgba(59, 91, 219, .12); }
.kp-card-strip { position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #D97706; }
.kp-status-mastered .kp-card-strip { background: #16A34A; }
.kp-status-reviewing .kp-card-strip { background: #4F46E5; }
.kp-status-new .kp-card-strip { background: #D97706; }
.kp-mistake-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-mistake-date { font-size: 11px; color: var(--kp-muted); }
.kp-mistake-meta { display: flex; align-items: center; gap: 5px; }
.kp-mastery-mini { font-size: 13px; font-weight: 800; color: var(--kp-primary); }
.kp-mistake-stem { flex: 1; font-size: 14px; font-weight: 600; line-height: 1.6; color: #263247; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.kp-mistake-badges { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.kp-mistake-bottom { display: flex; flex-direction: column; gap: 8px; margin-top: auto; }
.kp-mistake-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-checkbox { width: 15px; height: 15px; accent-color: var(--kp-primary); cursor: pointer; }
.kp-status-dot { width: 7px; height: 7px; border-radius: 50%; background: #D97706; }
.kp-status-mastered .kp-status-dot { background: #16A34A; }
.kp-status-reviewing .kp-status-dot { background: #4F46E5; }
.kp-batch-bar { position: sticky; bottom: 16px; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 14px; background: #1F2937; color: #fff; border-radius: 14px; box-shadow: 0 14px 32px rgba(15, 23, 42, .25); }
.kp-batch-count { font-size: 13px; font-weight: 700; white-space: nowrap; }
.kp-batch-bar .kp-btn { background: rgba(255, 255, 255, .1); border-color: rgba(255, 255, 255, .18); color: #fff; }
.kp-batch-bar .kp-btn:hover:not(:disabled) { background: rgba(255, 255, 255, .2); border-color: rgba(255, 255, 255, .3); color: #fff; }
.kp-batch-bar .kp-btn-primary { background: var(--kp-primary); border-color: var(--kp-primary); }
.kp-batch-bar .kp-btn-primary:hover:not(:disabled) { background: var(--kp-primary-hover); border-color: var(--kp-primary-hover); color: #fff; }
.kp-batch-bar .kp-btn-danger { background: rgba(225, 29, 72, .25); border-color: rgba(253, 164, 175, .35); color: #FFE4E6; }
.kp-batch-bar .kp-btn-danger:hover:not(:disabled) { background: rgba(225, 29, 72, .4); border-color: rgba(253, 164, 175, .5); color: #fff; }
/* detail */
.kp-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.kp-detail-layout { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(280px, .85fr); gap: 16px; align-items: start; }
.kp-detail-main, .kp-detail-side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.kp-detail-card { display: flex; flex-direction: column; }
.kp-detail-stem { font-size: 16px; line-height: 1.8; color: #1F2937; margin-bottom: 10px; }
.kp-wrong-answer-line { margin-top: 2px; }
.kp-wrong-answer-box { margin-top: 5px; padding: 10px 12px; border-radius: 9px; background: var(--kp-red-soft); border: 1px solid #FECDD3; color: #9F1239; font-size: 13px; line-height: 1.65; }
.kp-wrong-history { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.kp-wrong-history-row { display: flex; gap: 8px; align-items: baseline; padding: 8px 10px; border-radius: 8px; background: #FFF7ED; border: 1px solid #FED7AA; font-size: 13px; line-height: 1.6; }
.kp-wrong-history-date { flex: none; font-size: 12px; color: #9A3412; white-space: nowrap; }
.kp-wrong-history-text { min-width: 0; overflow-wrap: anywhere; }
.kp-original-image { margin: 12px 0; border: 1px solid var(--kp-border); border-radius: 11px; padding: 9px; background: #FAFBFD; }
.kp-original-image img { display: block; max-width: 100%; max-height: 320px; border-radius: 8px; margin: 0 auto 6px; }
.kp-info-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.kp-info-value { margin-top: 2px; font-size: 13px; font-weight: 600; color: #334155; }
.kp-info-tags { margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--kp-border); display: flex; flex-direction: column; gap: 8px; }
.kp-tag-add-row-tight { margin-bottom: 0; }
.kp-tag-hash { background: #EFF6FF; color: #1D4ED8; }
.kp-tag-topic { gap: 5px; }
.kp-tag-custom { background: #F5F3FF; color: #5B21B6; }
.kp-tag-prereq { background: #ECFDF5; color: #047857; }
.kp-kp-option-body { flex: 1; cursor: pointer; }
.kp-kp-option-prereq { border-color: #6EE7B7; }
.kp-kp-option-prereq.kp-kp-option-checked { border-color: var(--kp-primary); background: var(--kp-primary-soft); }
.kp-kp-prereq-btn { flex: none; align-self: center; border: 1px solid #D7DEE9; background: #fff; color: #475569; border-radius: 999px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; white-space: nowrap; }
.kp-kp-prereq-btn:hover { border-color: #6EE7B7; color: #047857; }
.kp-kp-prereq-btn-on { background: #ECFDF5; border-color: #6EE7B7; color: #047857; font-weight: 700; }
.kp-kp-intro { font-size: 11.5px; line-height: 1.6; color: var(--kp-muted); margin: 2px 0 10px; }
.kp-prereq-actions { margin-top: 10px; }
.kp-prereq-node .kp-tag-remove { flex: none; }
.kp-kp-section { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.kp-kp-section .kp-mini-label { margin: 0; }
.kp-kp-section .kp-tag-row-lg { margin-bottom: 0; }
.kp-kp-picker { margin: 2px 0 12px; padding: 12px; border: 1px solid #DCE3EC; border-radius: 12px; background: #FAFBFD; display: flex; flex-direction: column; gap: 10px; }
.kp-kp-picker-head { display: flex; flex-direction: column; gap: 2px; }
.kp-kp-picker-head strong { font-size: 13px; color: #1F2937; }
.kp-kp-filter-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.kp-kp-filter-row .kp-input:first-child { flex: 1; min-width: 170px; }
.kp-kp-filter-row .kp-select { flex: none; min-width: 100px; }
.kp-kp-filter-row .kp-dd { flex: none; min-width: 104px; }
.kp-kp-filter-row .kp-dd-trigger { padding: 7px 7px 7px 10px; font-size: 12.5px; }
.kp-kp-results { display: flex; flex-direction: column; gap: 6px; max-height: 300px; overflow-y: auto; padding-right: 2px; }
.kp-kp-results-meta { font-size: 11.5px; color: var(--kp-muted); line-height: 1.5; }
.kp-kp-option { display: flex; align-items: flex-start; gap: 9px; padding: 8px 10px; border-radius: 9px; border: 1px solid #E5EAF2; background: #fff; cursor: pointer; }
.kp-kp-option:hover { border-color: #C7D2FE; }
.kp-kp-option-checked { border-color: var(--kp-primary); background: var(--kp-primary-soft); }
.kp-kp-option input { margin-top: 3px; flex: none; }
.kp-kp-option-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kp-kp-option-name { font-size: 13px; font-weight: 600; color: #1F2937; overflow-wrap: anywhere; }
.kp-kp-option-meta { font-size: 11.5px; color: var(--kp-muted); }
.kp-kp-custom { display: flex; flex-direction: column; gap: 6px; }
.kp-kp-custom .kp-tag-add-row { margin-bottom: 0; }
.kp-kp-custom .kp-tag-row-lg { margin-bottom: 0; }
.kp-kp-picker-actions { margin-top: 2px; align-items: center; }
.kp-kp-card .kp-trace-details { margin-top: 2px; }
.kp-timeline-card .kp-soft-empty { margin-top: 2px; }
.kp-mastery-headline { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 2px 0 10px; }
.kp-mastery-headline .kp-mastery-number { margin: 0; }
.kp-mastery-number { display: flex; align-items: baseline; gap: 3px; font-size: 40px; line-height: 1.15; font-weight: 850; color: #1E2A56; margin: 2px 0 10px; }
.kp-badge-status-lg { padding: 4px 12px; font-size: 13px; font-weight: 700; }
.kp-mastery-number span { font-size: 18px; color: var(--kp-muted); font-weight: 600; }
.kp-progress { height: 8px; border-radius: 999px; background: #EDF1F7; overflow: hidden; }
.kp-progress-sm { height: 5px; }
.kp-progress-fill { height: 100%; border-radius: inherit; background: #D97706; transition: width .3s; }
.kp-progress-mastered { background: #16A34A; }
.kp-progress-reviewing { background: #4F46E5; }
.kp-progress-new { background: #D97706; }
.kp-progress-blue { background: #3B5BDB; }
.kp-progress-indigo { background: #6366F1; }
.kp-mastery-note { margin: 10px 0 4px; font-size: 13px; color: #475569; }
.kp-rule-note { font-size: 11.5px; line-height: 1.6; color: var(--kp-muted); }
.kp-mastery-meta { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--kp-border); font-size: 11.5px; color: var(--kp-muted); }
.kp-manual-record { margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: #F8FAFC; border: 1px solid var(--kp-border); display: flex; flex-direction: column; gap: 8px; }
.kp-manual-record-label { font-size: 12px; font-weight: 600; color: #334155; }
.kp-manual-record-hint { font-size: 11.5px; line-height: 1.6; color: var(--kp-muted); }
/* modern dropdown */
.kp-dd { position: relative; display: inline-flex; min-width: 0; max-width: 100%; vertical-align: middle; }
.kp-dd-full { display: flex; width: 100%; }
.kp-dd-trigger { display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; border: 1px solid #DCE3EC; border-radius: 10px; background: #fff; color: #334155; padding: 7px 7px 7px 11px; font-size: 13px; font-weight: 600; line-height: 1.5; cursor: pointer; transition: border-color .15s, box-shadow .15s, background .15s; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); }
.kp-dd-trigger:hover:not(:disabled) { border-color: #B9C6E3; background: #FBFCFE; }
.kp-dd-open .kp-dd-trigger { border-color: #93A7F5; box-shadow: 0 0 0 3px rgba(59, 91, 219, .1); }
.kp-dd-trigger:disabled { opacity: .55; cursor: not-allowed; }
.kp-dd-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.kp-dd-caret { width: 22px; height: 22px; flex: none; display: grid; place-items: center; border-radius: 7px; background: #F1F5F9; color: #64748B; transition: transform .16s ease, background .15s, color .15s; }
.kp-dd-open .kp-dd-caret { transform: rotate(180deg); background: var(--kp-primary-soft); color: var(--kp-primary); }
.kp-dd-sm .kp-dd-trigger { padding: 5px 5px 5px 9px; font-size: 12px; border-radius: 9px; }
.kp-dd-sm .kp-dd-caret { width: 20px; height: 20px; border-radius: 6px; }
.kp-dd-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 100%; width: max-content; max-width: min(320px, 78vw); max-height: 280px; overflow-y: auto; padding: 5px; border-radius: 12px; border: 1px solid #E3E9F2; background: #fff; box-shadow: 0 14px 36px rgba(15, 23, 42, .14), 0 2px 6px rgba(15, 23, 42, .05); z-index: 60; display: flex; flex-direction: column; gap: 1px; animation: kp-dd-in .12s ease-out; }
@keyframes kp-dd-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
.kp-dd-option { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; border: 0; background: transparent; color: #334155; padding: 7px 9px; border-radius: 8px; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; white-space: nowrap; }
.kp-dd-option:hover { background: #F4F6FB; color: #1E2A56; }
.kp-dd-option-selected { background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; }
.kp-dd-option-selected:hover { background: #E3E9FF; color: var(--kp-primary); }
.kp-dd-option svg { flex: none; }
.kp-dd-flat .kp-dd-trigger { border: 0; background: transparent; box-shadow: none; padding: 0 0 0 3px; height: 32px; font-size: 12.5px; font-weight: 600; gap: 4px; }
.kp-dd-flat .kp-dd-trigger:hover:not(:disabled) { background: transparent; }
.kp-dd-flat.kp-dd-open .kp-dd-trigger { box-shadow: none; }
.kp-dd-flat .kp-dd-caret { width: 20px; height: 20px; border-radius: 6px; }
.kp-filter-field .kp-dd-menu { min-width: 150px; }
.kp-prereq-chain { display: flex; flex-direction: column; gap: 6px; }
.kp-prereq-node { display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: #475569; }
.kp-prereq-index { width: 20px; height: 20px; flex: none; border-radius: 50%; display: grid; place-items: center; background: var(--kp-primary-soft); color: var(--kp-primary); font-size: 11px; font-weight: 700; }
.kp-prereq-label { border: 0; background: transparent; padding: 2px 0; color: #334155; cursor: pointer; text-align: left; font-weight: 600; font-size: 12.5px; }
.kp-prereq-label:hover { color: var(--kp-primary); }
.kp-prereq-popover { margin: 9px 0 4px; padding: 10px 11px; border-radius: 10px; background: #F7F9FF; border: 1px solid #E0E7FF; font-size: 12px; color: #475569; display: flex; flex-direction: column; gap: 6px; }
.kp-prereq-popover p { margin: 0; line-height: 1.6; }
.kp-prereq-popover .kp-btn { align-self: flex-start; }
.kp-answer-content { display: flex; flex-direction: column; gap: 12px; }
.kp-answer-block { display: flex; flex-direction: column; gap: 4px; }
.kp-answer-text { font-size: 13px; line-height: 1.75; color: #334155; background: #FAFBFD; border: 1px solid #EEF1F6; border-radius: 9px; padding: 9px 11px; }
.kp-lock-panel { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; padding: 17px 12px; border-radius: 11px; background: #FFFBEB; border: 1px dashed #FCD34D; }
.kp-lock-icon { width: 38px; height: 38px; border-radius: 50%; background: #FEF3C7; display: grid; place-items: center; color: #B45309; margin-bottom: 2px; }
.kp-lock-panel strong { font-size: 13px; color: #92400E; }
.kp-lock-panel p { margin: 0 0 6px; font-size: 12px; color: #A16207; line-height: 1.55; }
.kp-timeline { display: flex; flex-direction: column; gap: 0; }
.kp-timeline-row { display: flex; gap: 10px; padding: 10px 0; border-bottom: 1px dashed #E8EDF4; }
.kp-timeline-row:last-child { border-bottom: 0; padding-bottom: 0; }
.kp-timeline-dot { width: 9px; height: 9px; border-radius: 50%; background: #CBD5E1; margin-top: 6px; flex: none; }
.kp-timeline-dot-good { background: #16A34A; }
.kp-timeline-dot-bad { background: #E11D48; }
.kp-timeline-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.kp-timeline-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-timeline-date { font-size: 11px; color: var(--kp-faint); white-space: nowrap; }
.kp-timeline-variant { background: #F8FAFC; border: 1px solid #EEF1F6; border-radius: 9px; padding: 7px 9px; font-size: 12.5px; }
.kp-timeline-note { font-size: 12px; color: var(--kp-muted); }
/* tutor */
.kp-tutor-modal .kp-modal-body { gap: 13px; }
.kp-tutor-steps { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.kp-tutor-step { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: #64748B; padding: 4px 8px; border-radius: 999px; background: #F1F5F9; white-space: nowrap; }
.kp-tutor-step-num { width: 17px; height: 17px; border-radius: 50%; display: grid; place-items: center; background: #fff; font-size: 10px; font-weight: 700; color: #64748B; }
.kp-tutor-step-current { background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; }
.kp-tutor-step-current .kp-tutor-step-num { color: var(--kp-primary); }
.kp-tutor-step-done { background: var(--kp-green-soft); color: #15803D; }
.kp-tutor-step-done .kp-tutor-step-num { color: #15803D; }
.kp-tutor-step-line { width: 12px; height: 1px; background: #CBD5E1; }
.kp-tutor-stem { background: #F8FAFC; border: 1px solid #E8EDF4; border-radius: 11px; padding: 11px 13px; }
.kp-tutor-stem-text { font-size: 15px; font-weight: 600; line-height: 1.75; margin-top: 3px; }
.kp-tutor-lock { display: flex; align-items: center; gap: 7px; padding: 9px 11px; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; border-radius: 10px; font-size: 12.5px; }
.kp-tutor-unlocked { background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 11px; padding: 11px 13px; display: flex; flex-direction: column; gap: 9px; }
.kp-tutor-unlocked-title { display: flex; align-items: center; gap: 6px; color: #166534; font-weight: 700; font-size: 13px; }
.kp-tutor-chat { display: flex; flex-direction: column; gap: 8px; }
.kp-chat-bubble { display: flex; gap: 8px; align-items: flex-start; }
.kp-chat-avatar { width: 27px; height: 27px; flex: none; border-radius: 9px; display: grid; place-items: center; background: var(--kp-primary-soft); color: var(--kp-primary); font-size: 10px; font-weight: 800; }
.kp-chat-text { background: #F8FAFC; border: 1px solid #EDF1F6; border-radius: 4px 12px 12px 12px; padding: 8px 11px; font-size: 13px; line-height: 1.65; color: #334155; }
.kp-chat-bubble-success .kp-chat-avatar { background: #DCFCE7; color: #15803D; }
.kp-chat-bubble-success .kp-chat-text { background: #F0FDF4; border-color: #BBF7D0; color: #166534; }
.kp-chat-bubble-warn .kp-chat-text { background: #FFFBEB; border-color: #FDE68A; color: #92400E; }
.kp-tutor-prereq { background: #F7F9FF; border: 1px solid #E0E7FF; border-radius: 10px; padding: 10px 12px; font-size: 12px; color: #475569; }
.kp-tutor-prereq p { margin: 4px 0 8px; line-height: 1.6; }
.kp-tutor-chips { display: flex; flex-wrap: wrap; gap: 7px; }
.kp-tutor-input-row { display: flex; gap: 8px; align-items: center; }
.kp-tutor-input-row .kp-input { flex: 1; }
.kp-tutor-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding-top: 2px; }
/* variant */
.kp-variant-origin { background: #FAFBFD; border: 1px solid #E8EDF4; border-radius: 11px; padding: 11px 13px; }
.kp-variant-origin-stem { font-size: 13.5px; line-height: 1.65; margin: 4px 0 7px; }
.kp-variant-ai { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; background: #F7F9FF; border: 1px solid #E0E7FF; border-radius: 11px; padding: 11px 13px; }
.kp-variant-ai p { margin: 2px 0 0; font-size: 12px; color: var(--kp-muted); }
.kp-variant-practice { border: 1px solid #E0E7FF; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; background: #FCFDFF; }
.kp-variant-stem-box { background: #fff; border: 1px solid #E8EDF4; border-radius: 9px; padding: 10px 12px; font-size: 14px; line-height: 1.7; }
.kp-variant-ai-actions { gap: 7px; }
.kp-variant-result-line { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12px; color: #475569; }
/* review */
.kp-review-count { display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; border-radius: 999px; background: #EEF2FF; border: 1px solid #D8E0FF; color: var(--kp-primary); font-size: 13px; font-weight: 700; }
.kp-review-list { display: flex; flex-direction: column; gap: 12px; }
.kp-review-card { position: relative; overflow: hidden; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 18px 16px 22px; background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; box-shadow: var(--kp-shadow); }
.kp-review-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.kp-review-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.kp-review-mastery { font-size: 16px; font-weight: 800; color: var(--kp-primary); }
.kp-review-stem { font-size: 15px; font-weight: 600; line-height: 1.65; cursor: pointer; }
.kp-review-stem:hover { color: var(--kp-primary); }
.kp-review-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-due-text { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #B45309; font-weight: 600; }
.kp-review-actions { display: flex; flex-direction: column; gap: 7px; flex: none; }
/* tags */
.kp-tabs-row { display: flex; align-items: center; justify-content: flex-start; }
.kp-tags-layout { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(280px, .7fr); gap: 16px; align-items: start; }
.kp-tree-card { padding: 16px 18px; }
.kp-tree-note { display: flex; align-items: flex-start; gap: 7px; font-size: 12px; line-height: 1.6; color: #52607A; background: #F7F9FF; border: 1px solid #E0E7FF; border-radius: 10px; padding: 9px 11px; margin-bottom: 13px; }
.kp-tree-note svg { flex: none; color: var(--kp-primary); margin-top: 2px; }
.kp-tree-head { display: flex; align-items: center; gap: 5px; width: 100%; border: 0; background: transparent; text-align: left; cursor: pointer; color: #334155; padding: 5px 4px; border-radius: 7px; }
.kp-tree-head:hover { background: #F8FAFC; }
.kp-tree-head-subject { font-size: 14px; font-weight: 800; color: #1E2A56; }
.kp-tree-count { margin-left: auto; font-size: 11px; font-weight: 500; color: var(--kp-faint); }
.kp-tree-grade { margin-left: 18px; border-left: 1px solid #E8EDF4; padding-left: 10px; }
.kp-tree-grade > .kp-tree-head { font-size: 13px; font-weight: 700; }
.kp-tree-module { margin-left: 12px; }
.kp-tree-head-module { font-size: 12.5px; font-weight: 600; color: #475569; }
.kp-tree-theme { margin-left: 12px; }
.kp-tree-head-theme { font-size: 12px; color: #64748B; }
.kp-tree-leaves { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 4px 8px 24px; }
.kp-tag-leaf { cursor: pointer; background: #F4F6FB; border: 1px solid transparent; padding: 4px 9px; }
.kp-tag-leaf:hover { border-color: #C7D2FE; color: var(--kp-primary); }
.kp-tag-selected { background: var(--kp-primary-soft); border-color: #BFCBFF; color: var(--kp-primary); font-weight: 700; }
.kp-tag-count { font-size: 10px; opacity: .7; margin-left: 2px; }
.kp-tag-detail { position: sticky; top: 14px; display: flex; flex-direction: column; gap: 8px; }
.kp-tag-stats-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; margin: 4px 0 6px; }
.kp-tag-stats-row > div { background: #F8FAFC; border: 1px solid #EEF1F6; border-radius: 9px; padding: 8px; display: flex; flex-direction: column; gap: 2px; text-align: center; }
.kp-tag-stats-row strong { font-size: 19px; color: var(--kp-primary); line-height: 1.2; }
.kp-tag-stats-row span { font-size: 10.5px; color: var(--kp-muted); }
.kp-custom-tags { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
.kp-custom-tag { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left; border: 1px solid var(--kp-border); background: #FAFBFD; border-radius: 11px; padding: 11px 12px; cursor: pointer; }
.kp-custom-tag:hover { border-color: #BFCBFF; background: #F7F9FF; }
.kp-custom-tag strong { font-size: 20px; color: var(--kp-primary); }
.kp-usage-list { display: flex; flex-direction: column; gap: 3px; }
.kp-usage-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; border: 0; background: transparent; padding: 9px 6px; border-bottom: 1px dashed #E8EDF4; cursor: pointer; text-align: left; border-radius: 7px; }
.kp-usage-row:hover { background: #F8FAFC; }
.kp-usage-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.kp-usage-nums { display: flex; align-items: baseline; gap: 9px; font-size: 12px; color: var(--kp-muted); white-space: nowrap; }
.kp-usage-nums strong { color: var(--kp-primary); font-size: 14px; }
/* stats */
.kp-kpi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.kp-kpi-card { display: flex; flex-direction: column; gap: 2px; background: #fff; border: 1px solid var(--kp-border); border-radius: 13px; padding: 15px 16px; box-shadow: var(--kp-shadow); text-align: left; }
.kp-kpi-card-btn { cursor: pointer; }
.kp-kpi-card-btn:hover { border-color: #BFCBFF; }
.kp-kpi-label { font-size: 12px; color: var(--kp-muted); }
.kp-kpi-num { font-size: 30px; line-height: 1.25; font-weight: 850; color: #1E2A56; letter-spacing: -.02em; }
.kp-num-green { color: #15803D; }
.kp-num-blue { color: var(--kp-primary); }
.kp-kpi-sub { font-size: 11px; color: var(--kp-faint); }
.kp-state-strip { display: flex; height: 12px; border-radius: 999px; overflow: hidden; background: #EDF1F7; margin-bottom: 10px; }
.kp-state-segment { height: 100%; }
.kp-state-new { background: #D97706; }
.kp-state-reviewing { background: #6366F1; }
.kp-state-mastered { background: #16A34A; }
.kp-state-legend { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.kp-legend-btn { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; cursor: pointer; font-size: 12px; color: #475569; padding: 2px 0; }
.kp-legend-btn:hover { color: var(--kp-primary); }
.kp-legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; flex: none; }
.kp-legend-blue { background: #3B5BDB; }
.kp-legend-green { background: #16A34A; }
.kp-legend-amber { background: #D97706; }
.kp-legend-indigo { background: #6366F1; }
.kp-stats-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
.kp-chart-wrap { display: flex; flex-direction: column; gap: 5px; }
.kp-line-chart { width: 100%; height: auto; display: block; }
.kp-chart-legend { display: flex; gap: 12px; font-size: 11px; color: var(--kp-muted); justify-content: flex-end; }
.kp-donut-wrap { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.kp-donut { width: 132px; height: 132px; border-radius: 50%; flex: none; display: grid; place-items: center; padding: 16px; }
.kp-donut-hole { width: 100%; height: 100%; background: #fff; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.2; }
.kp-donut-hole strong { font-size: 24px; color: #1E2A56; }
.kp-donut-hole span { font-size: 11px; color: var(--kp-muted); }
.kp-donut-legend { flex: 1; min-width: 140px; display: flex; flex-direction: column; gap: 7px; }
.kp-donut-legend-row { display: flex; align-items: center; gap: 5px; font-size: 12px; color: #475569; }
.kp-donut-legend-name { flex: 1; }
.kp-bar-list { display: flex; flex-direction: column; gap: 10px; }
.kp-bar-row { display: flex; flex-direction: column; gap: 4px; }
.kp-bar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: #475569; }
.kp-difficulty-bars { display: flex; align-items: flex-end; justify-content: space-around; gap: 10px; height: 154px; padding-top: 8px; }
.kp-difficulty-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 5px; height: 100%; font-size: 11px; color: var(--kp-muted); }
.kp-difficulty-track { flex: 1; width: 100%; max-width: 38px; display: flex; align-items: flex-end; background: #F1F5F9; border-radius: 7px; overflow: hidden; }
.kp-difficulty-fill { width: 100%; background: linear-gradient(180deg, #818CF8, #4F46E5); border-radius: 7px 7px 0 0; min-height: 4px; }
.kp-difficulty-label { white-space: nowrap; }
.kp-weak-list, .kp-repeat-list { display: flex; flex-direction: column; gap: 2px; }
.kp-weak-row, .kp-repeat-row { display: flex; align-items: center; gap: 10px; border: 0; background: transparent; padding: 9px 6px; border-radius: 8px; cursor: pointer; text-align: left; border-bottom: 1px dashed #EDF1F6; }
.kp-weak-row:hover, .kp-repeat-row:hover { background: #F8FAFC; }
.kp-rank-num { width: 21px; height: 21px; flex: none; border-radius: 7px; display: grid; place-items: center; background: #F1F5F9; color: #64748B; font-size: 11px; font-weight: 700; }
.kp-weak-name { flex: 1; min-width: 100px; font-size: 13px; font-weight: 600; color: #334155; }
.kp-weak-counts, .kp-weak-wrongs { font-size: 11.5px; color: var(--kp-muted); white-space: nowrap; }
.kp-weak-rate { display: flex; align-items: center; gap: 6px; width: 112px; font-size: 11.5px; color: #475569; }
.kp-weak-rate .kp-progress { flex: 1; }
.kp-repeat-stem { flex: 1; min-width: 140px; font-size: 12.5px; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kp-heatmap-wrap { display: flex; flex-direction: column; gap: 9px; overflow-x: auto; padding-bottom: 3px; }
.kp-heatmap { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, 13px); grid-auto-columns: 13px; gap: 4px; min-width: max-content; }
.kp-heat-cell { width: 13px; height: 13px; border-radius: 3px; background: #EDF1F7; display: inline-block; }
.kp-heat-1 { background: #C7D2FE; }
.kp-heat-2 { background: #93A5F5; }
.kp-heat-3 { background: #5B6FDC; }
.kp-heat-4 { background: #3146B8; }
.kp-heatmap-legend { display: flex; align-items: center; gap: 4px; font-size: 11px; color: var(--kp-muted); justify-content: flex-end; }
/* exams */
.kp-exam-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px; }
.kp-exam-card { display: flex; flex-direction: column; gap: 13px; background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; padding: 16px; box-shadow: var(--kp-shadow); }
.kp-exam-card-main { display: flex; flex-direction: column; gap: 7px; }
.kp-exam-title { margin: 0; font-size: 16px; font-weight: 750; }
.kp-exam-meta { font-size: 11.5px; color: var(--kp-muted); }
.kp-exam-card-actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: auto; }
.kp-exam-detail-layout { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(310px, .85fr); gap: 16px; align-items: start; }
.kp-exam-preview-col, .kp-exam-result-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.kp-print-settings { padding: 14px 16px; }
.kp-print-controls { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.kp-preview-card { padding: 14px 16px 16px; }
.kp-print-frame { width: 100%; height: 560px; border: 1px solid var(--kp-border); border-radius: 10px; background: #EEF1F6; display: block; }
.kp-blank-list { display: flex; flex-direction: column; gap: 7px; max-height: 280px; overflow-y: auto; }
.kp-blank-row { display: flex; align-items: center; gap: 7px; font-size: 12px; color: #475569; }
.kp-blank-num { width: 20px; flex: none; color: var(--kp-faint); font-size: 11px; }
.kp-blank-stem { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kp-blank-input { width: 66px; flex: none; padding: 5px 7px; font-size: 12px; }
.kp-result-list { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; max-height: 680px; overflow-y: auto; padding-right: 3px; }
.kp-result-item { border: 1px solid var(--kp-border); border-radius: 11px; padding: 10px; background: #FCFDFF; display: flex; flex-direction: column; gap: 7px; }
.kp-result-item-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-result-num { font-size: 12px; font-weight: 700; color: #64748B; }
.kp-result-stem { font-size: 12.5px; line-height: 1.6; color: #334155; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.kp-result-buttons { display: flex; gap: 6px; }
.kp-result-btn { flex: 1; border: 1px solid #D7DEE9; background: #fff; border-radius: 8px; padding: 5px 7px; font-size: 12px; color: #475569; cursor: pointer; font-weight: 600; }
.kp-result-btn:hover { background: #F8FAFC; }
.kp-result-btn-correct { background: #F0FDF4; border-color: #86EFAC; color: #15803D; }
.kp-result-btn-wrong { background: #FEF2F2; border-color: #FCA5A5; color: #BE123C; }
.kp-result-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 12px; padding-top: 11px; border-top: 1px solid #EEF1F6; }
/* settings */
.kp-settings-section { border-bottom: 1px solid #EEF1F6; padding-bottom: 13px; display: flex; flex-direction: column; gap: 4px; }
.kp-settings-section-last { border-bottom: 0; padding-bottom: 0; }
.kp-settings-title { margin: 0 0 4px; font-size: 13px; font-weight: 800; color: #334155; }
.kp-notebook-list { display: flex; flex-wrap: wrap; gap: 7px; margin: 4px 0 8px; }
.kp-notebook-chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 999px; background: #F1F5F9; color: #475569; font-size: 11.5px; }
.kp-settings-row-static, .kp-setting-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 0; }
.kp-settings-row-static { font-size: 12.5px; color: #475569; }
.kp-settings-row-static strong { font-weight: 600; color: #334155; }
.kp-setting-copy { display: flex; flex-direction: column; gap: 2px; }
.kp-setting-copy strong { font-size: 13px; font-weight: 600; color: #334155; }
.kp-setting-copy span { font-size: 11.5px; color: var(--kp-muted); line-height: 1.5; }
.kp-switch { width: 42px; height: 24px; flex: none; border: 0; border-radius: 999px; background: #CBD5E1; padding: 3px; cursor: pointer; transition: background .15s; }
.kp-switch-knob { display: block; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(15, 23, 42, .2); transition: transform .15s; }
.kp-switch-on { background: var(--kp-primary); }
.kp-switch-on .kp-switch-knob { transform: translateX(18px); }
.kp-settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 13px 18px; padding-top: 4px; }
.kp-range { width: 100%; accent-color: var(--kp-primary); }
.kp-backup-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.kp-backup-actions label.kp-btn { position: relative; cursor: pointer; }
/* responsive */
@media (max-width: 1080px) {
  .kp-mistake-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kp-detail-layout, .kp-exam-detail-layout { grid-template-columns: minmax(0, 1fr) minmax(260px, .72fr); }
  .kp-tags-layout { grid-template-columns: minmax(0, 1.1fr) minmax(260px, .9fr); }
}
@media (max-width: 900px) {
  .kp-topbar { gap: 12px; padding: 0 16px; }
  .kp-navbtn { padding: 8px 9px; font-size: 12.5px; }
  .kp-shell-inner { padding: 18px 18px 44px; }
  .kp-hero { flex-direction: column; align-items: flex-start; }
  .kp-hero-stats { width: 100%; }
  .kp-hero-stat { flex: 1; }
  .kp-detail-layout, .kp-exam-detail-layout, .kp-tags-layout { grid-template-columns: 1fr; }
  .kp-tag-detail { position: static; }
  .kp-stats-grid { grid-template-columns: 1fr; }
}
@media (max-width: 819px) {
  .kp-topnav { display: none; }
  .kp-topbar { min-height: 58px; justify-content: space-between; }
  .kp-brand-sub { display: none; }
  .kp-shell-inner { padding-bottom: 92px; }
  .kp-bottomnav { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; background: rgba(255, 255, 255, .97); border-top: 1px solid var(--kp-border); padding: 6px 6px calc(6px + env(safe-area-inset-bottom)); box-shadow: 0 -8px 24px rgba(15, 23, 42, .06); }
  .kp-bottomnav-btn { flex: 1; border: 0; background: transparent; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 2px; color: #7C8AA0; font-size: 10.5px; cursor: pointer; border-radius: 9px; }
  .kp-bottomnav-active { color: var(--kp-primary); font-weight: 700; background: #F4F6FF; }
  .kp-bottomnav-icon { position: relative; display: inline-flex; }
  .kp-bottomnav-badge { position: absolute; top: -5px; right: -11px; min-width: 16px; height: 16px; padding: 0 4px; display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; background: var(--kp-red); color: #fff; font-size: 9px; font-weight: 700; }
  .kp-toast { bottom: 84px; }
  .kp-batch-bar { bottom: 76px; }
  .kp-modal-backdrop { padding: 10px; }
  .kp-modal { max-height: 92vh; border-radius: 16px; }
  .kp-modal.kp-modal-zoom-open { width: min(840px, 100%); margin-right: 0; }
  .kp-lightbox-floating { width: min(46vw, 360px); height: min(60vh, 460px); }
}
@media (max-width: 700px) {
  .kp-mistake-grid, .kp-exam-list, .kp-kpi-grid { grid-template-columns: 1fr; }
  .kp-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .kp-kpi-card { padding: 11px 10px; }
  .kp-kpi-num { font-size: 23px; }
  .kp-hero { padding: 18px; }
  .kp-hero-title { font-size: 21px; }
  .kp-hero-stats { gap: 7px; }
  .kp-hero-stat { min-width: 0; padding: 8px 10px; }
  .kp-hero-stat-num { font-size: 21px; }
  .kp-form-grid, .kp-settings-grid, .kp-info-grid { grid-template-columns: 1fr; }
  .kp-import-layout { grid-template-columns: 1fr; }
  .kp-modal.kp-modal-zoom-open { width: min(840px, 100%); margin-right: 0; }
  .kp-lightbox-floating { width: min(92vw, 420px); height: min(56vh, 480px); top: 12px; right: 12px; }
  .kp-import-side { order: 2; }
  .kp-dup-grid { grid-template-columns: 1fr; }
  .kp-compare-pair { grid-template-columns: 1fr; }
  .kp-compare-vs { display: none; }
  .kp-review-card { flex-direction: column; align-items: stretch; }
  .kp-review-actions { flex-direction: row; }
  .kp-review-actions .kp-btn { flex: 1; }
  .kp-weak-wrongs, .kp-weak-counts { display: none; }
  .kp-weak-rate { width: 84px; }
  .kp-tutor-input-row { flex-direction: column; align-items: stretch; }
  .kp-role-label { display: none; }
  .kp-role-pill { padding: 3px; }
  .kp-shell-inner { padding-left: 13px; padding-right: 13px; gap: 13px; }
  .kp-card { padding: 14px; }
  .kp-page-title { font-size: 22px; }
  .kp-print-frame { height: 430px; }
  .kp-result-list { max-height: none; }
  .kp-modal-head, .kp-modal-body, .kp-modal-footer { padding-left: 15px; padding-right: 15px; }
}
@media print {
  .kp-topbar, .kp-bottomnav, .kp-toast, .kp-modal-backdrop, .kp-batch-bar { display: none !important; }
  .kp-root, .kp-shell { overflow: visible !important; height: auto !important; background: #fff !important; }
  .kp-shell-inner { max-width: none; padding: 0 !important; }
}
`

function installStyles() {
  const doc = globalThis.document
  if (!doc || typeof doc.createElement !== 'function') return undefined
  if (doc.querySelector(`style[${STYLE_ATTR}]`)) return undefined
  const style = doc.createElement('style')
  style.setAttribute(STYLE_ATTR, '')
  style.textContent = STYLES
  const head = doc.head || doc.body
  if (!head || typeof head.appendChild !== 'function') return undefined
  head.appendChild(style)
  return () => { style.remove() }
}

function KidPilotIcon(props) {
  const rawSize = props && typeof props.size === 'number' ? props.size : 18
  const edge = rawSize > 0 ? Math.min(24, Math.round(rawSize * 1.3)) : 22
  const white = "M 248.395 214.410 C 246.648 215.181, 245.014 216.813, 244.659 218.141 C 244.312 219.438, 244.021 296.827, 244.014 390.115 L 244 559.730 246.073 562.365 L 248.145 565 272.323 564.985 C 297.448 564.969, 297.964 564.900, 299.850 561.316 L 301 559.131 301 498.766 L 301 438.400 302.200 437.200 C 302.860 436.540, 303.964 436, 304.653 436 C 305.342 436, 334.329 464.542, 369.068 499.427 C 403.808 534.311, 433.417 563.343, 434.866 563.942 L 437.500 565.030 473 564.765 L 508.500 564.500 508.500 561.864 L 508.500 559.228 432.509 482.578 C 390.713 440.420, 356.190 405.044, 355.791 403.964 C 355.391 402.884, 355.387 401.142, 355.782 400.092 C 356.177 399.043, 375.738 378.762, 399.250 355.022 L 442 311.860 442 309.169 L 442 306.479 424.740 289.239 L 407.479 272 404.486 272 L 401.492 272 354.496 319.062 C 328.648 344.945, 306.744 366.545, 305.819 367.060 L 304.139 367.996 302.569 366.427 L 301 364.857 301 291.539 L 301 218.222 299.123 215.904 L 297.247 213.586 274.373 213.312 L 251.500 213.038 248.395 214.410"
  const blue = "M 494 216.655 C 468.255 219.123, 466.118 219.689, 453.068 227.504 C 441.153 234.639, 430.478 244.053, 429.429 248.351 L 428.733 251.202 430.116 254.069 C 433.966 262.045, 458.481 285, 463.150 285 C 465.717 285, 472.463 281.498, 477.923 277.331 C 480.356 275.474, 484.815 273.237, 487.833 272.360 L 493.320 270.765 504.910 271.231 L 516.500 271.697 521.573 273.685 C 527.255 275.912, 536.306 282.671, 539.619 287.162 C 540.820 288.789, 543.728 294.706, 546.081 300.310 L 550.360 310.500 550.402 317.665 L 550.444 324.830 545.150 335.481 L 539.855 346.133 524.604 361.816 C 516.217 370.442, 494.471 392.415, 476.280 410.644 L 443.205 443.788 442.546 446.790 L 441.887 449.793 443.435 453.500 L 444.984 457.206 494.242 506.662 C 521.334 533.863, 544.715 556.766, 546.200 557.559 C 549.463 559.300, 553.721 559.362, 556.691 557.711 C 560.112 555.809, 578.978 537.943, 582.150 533.600 L 585 529.700 585 525.500 L 585 521.300 582.129 517.400 C 580.550 515.255, 567.048 501.246, 552.125 486.268 C 523.203 457.240, 521.010 454.595, 521.004 448.741 L 521 444.983 526.698 438.741 C 529.832 435.309, 543.276 421.609, 556.574 408.298 L 580.752 384.096 586.245 375.798 C 593.657 364.603, 594.517 362.775, 599.755 347.090 L 604.294 333.500 604.326 315 L 604.359 296.500 601.298 289.500 C 599.614 285.650, 597.673 280.700, 596.983 278.500 C 594.046 269.131, 583.581 252.746, 575.856 245.423 C 567.223 237.240, 557.766 229.815, 554 228.263 C 552.075 227.469, 548.406 225.492, 545.847 223.868 C 539.856 220.067, 537.031 219.295, 522.530 217.490 C 511.395 216.104, 502.477 215.843, 494 216.655"
  return h('svg', {
    width: edge, height: edge, viewBox: '0 0 512 512', role: 'img',
    'aria-label': 'KidPilot',
  },
    h('rect', { width: 512, height: 512, rx: 114, fill: '#020203' }),
    h('g', { transform: 'translate(-94.59 -66.54) scale(0.83)' },
      h('path', { d: white, fill: '#FFFFFF', fillRule: 'evenodd' }),
      h('path', { d: blue, fill: '#23ABE2', fillRule: 'evenodd' }),
    ),
  )
}

function apply(ctx) {
  ctx.effect(installStyles, `${ENTRY_NAME}: styles`)
  const openConversation = (prompt) => {
    try {
      const workspace = ctx.get('uiWorkspace')
      if (workspace && typeof workspace.startSession === 'function') {
        workspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(prompt)
      }
    } catch (_) {
      if (navigator.clipboard) navigator.clipboard.writeText(prompt)
    }
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: () => ({ openConversation }),
  }, KidPilotApp))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 14,
    label: () => 'KidPilot',
  }, KidPilotIcon))
  ctx.logger?.info?.(`${ENTRY_NAME}: 客户端半边已挂载（KidPilot v2 家庭学习工作台）`)
}

exports.name = ENTRY_NAME
exports.inject = ['slots']
exports.apply = apply
