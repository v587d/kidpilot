'use strict'

const React = require('react')
const h = React.createElement
const { useState, useEffect, useCallback, useRef } = React

// Preview engines are bundled into lib/client.js by scripts/build-dsh-plugin-client.mjs.
// Raw-source test harnesses only provide React, so keep these optional and fall
// back to the lightweight renderer when they are unavailable.
let katexLib = null
let markedLib = null
let katexCssText = ''
try { katexLib = require('katex') } catch (_) { katexLib = null }
try { markedLib = require('marked') } catch (_) { markedLib = null }
try { katexCssText = require('virtual:katex-css') } catch (_) { katexCssText = '' }
// Provided by the host module table in DSH; raw-source test harnesses omit it and render inline.
let reactDomCreatePortal = null
try {
  const reactDom = require('react-dom')
  reactDomCreatePortal = reactDom && typeof reactDom.createPortal === 'function' ? reactDom.createPortal : null
} catch (_) { reactDomCreatePortal = null }

const ENTRY_NAME = 'kidpilot'
const PANEL_ID = 'kidpilot:workbench'
const STYLE_ATTR = 'data-kidpilot-v2-css'
const KATEX_STYLE_ATTR = 'data-kidpilot-katex-css'
const ROUTE = '/kidpilot'
const API_BASE = `${ROUTE}/api`
const OCR_SETUP_DOC_URL = 'https://github.com/v587d/kidpilot/blob/main/README.zh-CN.md#enable-ocr'
const DEFAULT_MAX_UPLOAD_IMAGE_BYTES = 50 * 1024 * 1024
const DEFAULT_MAX_INTAKE_IMAGES = 200

const DEFAULT_PREFS = {
  confirmBeforeImport: true,
  dedupThreshold: 0.9,
  masteryThreshold: 50,
  enableSvgAnimation: false,
  enableGeoGebra: false,
  paperTierLabels: ['基础', '提高', '其他'],
  aiRunTimeoutMs: 3600000,
  decisionModelName: 'gemini-decision-2',
  decisionTopicMinConfidence: 0.5,
  reviewPlanSize: 3,
  reviewPlanMinutes: 10,
  reviewAutonomy: 'auto',
  reviewPausedSubjects: [],
  reviewGradeTerm: '',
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
const CUSTOM_MISTAKE_MAX = 10
function mistakeTypeLabel(type) {
  return MISTAKE_LABELS[type] || type
}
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
const RANGE_LABELS = { '7d': '近 7 天', '30d': '近 30 天', '6m': '近 6 个月', all: '全部' }
const NAV_ITEMS = [
  { key: 'intake', label: '录入', icon: 'plusSquare' },
  { key: 'notebook', label: '错题集', icon: 'notebook' },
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
  minimize: ['M5 12h14'],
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
  agent: ['M12 3v3', 'M5 8h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z', 'M2 14h1M21 14h1', 'M9 12.5v3M15 12.5v3'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronRight: ['m9 6 6 6-6 6'],
  chevronsRight: ['m6.5 6 6 6-6 6', 'm12.5 6 6 6-6 6'],
  filter: ['M3 5h18l-7 8v6l-4 2v-8L3 5Z'],
  sliders: ['M3 6h11', 'M18 6h3', 'M3 12h3', 'M10 12h11', 'M3 18h9', 'M16 18h5', 'M14 3v6M6 9v6M12 15v6'],
  shield: ['M12 3 4.5 6v5.5c0 4.6 3.2 8.6 7.5 9.5 4.3-.9 7.5-4.9 7.5-9.5V6L12 3Z', 'm9 12 2 2 4-4'],
  plusSquare: ['M7.5 3.75h9A3.75 3.75 0 0 1 20.25 7.5v9a3.75 3.75 0 0 1-3.75 3.75h-9A3.75 3.75 0 0 1 3.75 16.5v-9A3.75 3.75 0 0 1 7.5 3.75Z', 'M12 8.25v7.5', 'M8.25 12h7.5'],
  notebook: ['M6.75 3.5h10.5a2.25 2.25 0 0 1 2.25 2.25v12.5a2.25 2.25 0 0 1-2.25 2.25H6.75a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 6.75 3.5Z', 'M8.5 3.5v17', 'M12.25 8h4.25', 'M12.25 11.5h3'],
  review: ['M20 12a8 8 0 0 1-13.66 5.66L4 15.3', 'M4 20v-4.7h4.7', 'M4 12a8 8 0 0 1 13.66-5.66L20 8.7', 'M20 4v4.7h-4.7'],
  topics: ['M12 3.6a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M6 16.2a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M18 16.2a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z', 'M11 7.6 6.9 14.4', 'M13 7.6l4.1 6.8', 'M8.4 18.3h7.2'],
  stats: ['M5 20V13', 'M12 20V4', 'M19 20v-9.5'],
  exam: ['M13.5 3.5H7.25A2.25 2.25 0 0 0 5 5.75v12.5a2.25 2.25 0 0 0 2.25 2.25h9.5A2.25 2.25 0 0 0 19 18.25V9.5l-5.5-6Z', 'M13.5 3.5V9.5H19', 'M8.5 13.5h7', 'M8.5 17h4.5'],
  flag: ['M5 21V4', 'M5 4h12l-2 4 2 4H5'],
  chat: ['M4 5h16v11H9l-5 4V5Z'],
  swap: ['M7 7h10l-3-3', 'M17 17H7l3 3'],
  users: ['M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M3 20c0-3 2.7-5 6-5s6 2 6 5', 'M17 11a2.2 2.2 0 1 0 0-4.4', 'M16.5 15.2c2.6.3 4.5 2.1 4.5 4.8'],
  list: ['M8 6h12M8 12h12M8 18h12', 'M4 6h.01M4 12h.01M4 18h.01'],
  calendar: ['M4 6h16v14H4V6Z', 'M8 3v5M16 3v5M4 10h16'],
  image: ['M4 5h16v14H4V5Z', 'M8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'm4 17 5-5 4 4 3-3 4 4'],
  pause: ['M8 5v14M16 5v14'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v5M12 8h.01'],
  target: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z'],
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

function Select({ value, onChange, options, className, ariaLabel, disabled, placeholder, placement }) {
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
    onKeyDown: (event) => {
      if (event.key === 'Escape') {
        if (event.stopPropagation) event.stopPropagation()
        setOpen(false)
      }
    },
  },
  h('button', {
    type: 'button', className: 'kp-dd-trigger', disabled: !!disabled,
    'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': ariaLabel, title: label || undefined,
    onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } if (!disabled) setOpen(!open) },
    onKeyDown: (event) => {
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) { event.preventDefault(); setOpen(true) }
    },
  },
  h('span', { className: 'kp-dd-value' }, label),
  h('span', { className: 'kp-dd-caret', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))),
  open ? h('div', { className: cx('kp-dd-menu', placement === 'up' ? 'kp-dd-menu-up' : ''), role: 'listbox', 'aria-label': ariaLabel },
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

function MultiSelect({ value, onChange, options, className, ariaLabel, disabled, placeholder, placement }) {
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
  const selectedValues = Array.isArray(value)
    ? value.map((entry) => String(entry)).filter(Boolean)
    : (value === undefined || value === null || String(value) === '' ? [] : [String(value)])
  const selectedOptions = selectedValues.map((entry) => list.find((option) => String(option.value) === entry)).filter(Boolean)
  const label = selectedValues.length === 0
    ? (placeholder || '全部')
    : selectedValues.length === 1
      ? ((selectedOptions[0] && selectedOptions[0].label) || selectedValues[0])
      : `已选 ${selectedValues.length} 项`
  const toggle = (optionValue) => {
    if (selectedValues.includes(optionValue)) {
      if (onChange) onChange(selectedValues.filter((entry) => entry !== optionValue))
    } else if (onChange) {
      onChange(selectedValues.concat([optionValue]))
    }
  }
  return h('div', {
    className: cx('kp-dd', open ? 'kp-dd-open' : '', className),
    ref: rootRef,
    onKeyDown: (event) => {
      if (event.key === 'Escape') {
        if (event.stopPropagation) event.stopPropagation()
        setOpen(false)
      }
    },
  },
  h('button', {
    type: 'button', className: 'kp-dd-trigger', disabled: !!disabled,
    'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': ariaLabel, title: label || undefined,
    onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } if (!disabled) setOpen(!open) },
    onKeyDown: (event) => {
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) { event.preventDefault(); setOpen(true) }
    },
  },
  h('span', { className: 'kp-dd-value' }, label),
  h('span', { className: 'kp-dd-caret', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))),
  open ? h('div', { className: cx('kp-dd-menu', placement === 'up' ? 'kp-dd-menu-up' : ''), role: 'listbox', 'aria-label': ariaLabel, 'aria-multiselectable': 'true' },
    h('button', {
      type: 'button', role: 'option', 'aria-selected': selectedValues.length === 0 ? 'true' : 'false',
      className: cx('kp-dd-option', selectedValues.length === 0 ? 'kp-dd-option-selected' : ''),
      onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } if (onChange) onChange([]) },
    },
    h('span', { className: 'kp-dd-option-label' }, placeholder || '全部'),
    selectedValues.length === 0 ? h(Icon, { name: 'check', size: 14 }) : null),
    list.map((option) => {
      const optionValue = String(option.value)
      const selected = selectedValues.includes(optionValue)
      return h('button', {
        key: optionValue, type: 'button', role: 'option', 'aria-selected': selected ? 'true' : 'false',
        className: cx('kp-dd-option', selected ? 'kp-dd-option-selected' : ''),
        onClick: (event) => { if (event) { event.preventDefault(); event.stopPropagation() } toggle(optionValue) },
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

function escapePreviewHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isSafePreviewUrl(url, forImage) {
  const value = String(url || '').trim()
  if (!value) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) {
    if (/^(https?|mailto):/i.test(value)) return true
    if (forImage && /^blob:/i.test(value)) return true
    if (forImage && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(value)) return true
    return false
  }
  return true
}

function renderPreviewMath(tex, displayMode) {
  if (!katexLib || typeof katexLib.renderToString !== 'function') {
    return `<span class="kp-math kp-math-plain">${escapePreviewHtml(formatMath(tex))}</span>`
  }
  try {
    const html = katexLib.renderToString(String(tex == null ? '' : tex), {
      displayMode: Boolean(displayMode),
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'html',
    })
    return `<span class="kp-math${displayMode ? ' kp-math-display' : ''}">${html}</span>`
  } catch (_) {
    return `<span class="kp-math-error">${escapePreviewHtml(tex)}</span>`
  }
}

let previewMarked = null

function getPreviewMarked() {
  if (previewMarked) return previewMarked
  if (!markedLib || typeof markedLib.Marked !== 'function' || !katexLib) return null
  const renderer = {
    html(token) {
      return escapePreviewHtml(token && token.text)
    },
    image(token) {
      const src = String((token && token.href) || '').trim()
      const alt = String((token && token.text) || '').trim()
      if (!src || /^kp-figure:/i.test(src)) {
        return '<span class="kp-figure-chip" title="OCR 识别到插图，请对照原题图">图</span>'
      }
      if (!isSafePreviewUrl(src, true)) {
        return `<span class="kp-figure-chip" title="插图地址不受支持">图</span>`
      }
      return `<img class="kp-rich-img" src="${escapePreviewHtml(src)}" alt="${escapePreviewHtml(alt || '题目插图')}">`
    },
    link(token) {
      const href = String((token && token.href) || '').trim()
      const text = escapePreviewHtml(token && token.text)
      if (!href || !isSafePreviewUrl(href, false)) return text
      return `<a class="kp-rich-link" href="${escapePreviewHtml(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`
    },
  }
  const figureChipExt = {
    name: 'kpFigureChip',
    level: 'inline',
    start(src) {
      const index = src.indexOf('[图]')
      return index < 0 ? undefined : index
    },
    tokenizer(src) {
      const match = /^\[图\]/.exec(src)
      if (match) return { type: 'kpFigureChip', raw: match[0] }
      return undefined
    },
    renderer() {
      return '<span class="kp-figure-chip" title="OCR 识别到插图，请对照原题图">图</span>'
    },
  }
  previewMarked = new markedLib.Marked({
    gfm: true,
    breaks: true,
    renderer,
    extensions: [figureChipExt],
  })
  return previewMarked
}

function looksLikeBareLatex(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed || !trimmed.includes('\\')) return false
  if (/\$|\\\(|\\\[/.test(trimmed)) return false
  // Ignore Chinese text inside \text{...} when deciding whether this is a pure formula.
  const withoutText = trimmed.replace(/\\text\s*\{[^{}]*\}/g, '')
  if (/[\u3400-\u9fff]/.test(withoutText)) return false
  return /\\(begin|end|frac|sqrt|boxed|phantom|qquad|quad|rightarrow|leftarrow|cdots|cdot|times|div|pm|le|ge|ne|approx|sum|int|overline|underline|hat|vec|mathbf|mathrm|mathbb|text)\b/.test(trimmed)
}

// Replace every math segment with an inert placeholder before marked runs, so
// Markdown block rules (for example a LaTeX row starting with "- ") cannot
// split a formula into lists/paragraphs. Math is rendered with KaTeX later.
function protectPreviewMath(src, stash) {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const atLineStart = i === 0 || src[i - 1] === '\n'
    if (atLineStart) {
      let j = i
      while (j < n && (src[j] === ' ' || src[j] === '\t') && j - i < 4) j += 1
      const fenceMatch = /^(`{3,}|~{3,})([^\n]*)\n/.exec(src.slice(j))
      if (fenceMatch) {
        const fence = fenceMatch[1]
        const lang = fenceMatch[2].trim().toLowerCase()
        const bodyStart = j + fenceMatch[0].length
        const closeRe = new RegExp(`(^|\\n)[ \\t]*${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*(?=\\n|$)`)
        const closeMatch = closeRe.exec(src.slice(bodyStart))
        const bodyEnd = closeMatch ? bodyStart + closeMatch.index : n
        const afterFence = closeMatch ? bodyEnd + closeMatch[0].length : n
        if (/^(katex|ketex|latex|tex|math)$/.test(lang)) {
          let content = src.slice(bodyStart, bodyEnd).trim()
          if (content.startsWith('$$') && content.endsWith('$$')) content = content.slice(2, -2).trim()
          else if (content.startsWith('\\[') && content.endsWith('\\]')) content = content.slice(2, -2).trim()
          out += stash(renderPreviewMath(content, true))
        } else {
          out += src.slice(i, afterFence)
        }
        i = afterFence
        continue
      }
    }
    if (src[i] === '`') {
      const run = /^(`+)/.exec(src.slice(i))[1]
      const close = src.indexOf(run, i + run.length)
      if (close >= 0) {
        const end = close + run.length
        out += src.slice(i, end)
        i = end
        continue
      }
    }
    if (src[i] === '\\' && src[i + 1] === '$') {
      out += '\\$'
      i += 2
      continue
    }
    if (src.startsWith('$$', i)) {
      const end = src.indexOf('$$', i + 2)
      if (end >= 0) {
        out += stash(renderPreviewMath(src.slice(i + 2, end), true))
        i = end + 2
        continue
      }
    }
    if (src.startsWith('\\[', i)) {
      const end = src.indexOf('\\]', i + 2)
      if (end >= 0) {
        out += stash(renderPreviewMath(src.slice(i + 2, end), true))
        i = end + 2
        continue
      }
    }
    if (src.startsWith('\\(', i)) {
      const end = src.indexOf('\\)', i + 2)
      if (end >= 0) {
        out += stash(renderPreviewMath(src.slice(i + 2, end), false))
        i = end + 2
        continue
      }
    }
    if (src[i] === '$') {
      const match = /^\$([^$\n]+?)\$/.exec(src.slice(i))
      if (match) {
        out += stash(renderPreviewMath(match[1], false))
        i += match[0].length
        continue
      }
    }
    if (src.startsWith('\\begin{', i)) {
      const open = /^\\begin\{([A-Za-z*]+)\}/.exec(src.slice(i))
      if (open) {
        const endToken = `\\end{${open[1]}}`
        let end = src.indexOf(endToken, i + open[0].length)
        if (end >= 0) {
          end += endToken.length
          // Absorb spacing commands and adjacent environments (e.g. array \qquad array).
          for (;;) {
            let j = end
            while (j < n && /\s/.test(src[j])) j += 1
            const spacing = /^\\(?:qquad|quad|,|;|:|!| )/.exec(src.slice(j))
            if (spacing) {
              end = j + spacing[0].length
              continue
            }
            const nextOpen = /^\\begin\{([A-Za-z*]+)\}/.exec(src.slice(j))
            if (nextOpen) {
              const nextEndToken = `\\end{${nextOpen[1]}}`
              const nextEnd = src.indexOf(nextEndToken, j + nextOpen[0].length)
              if (nextEnd >= 0) {
                end = nextEnd + nextEndToken.length
                continue
              }
            }
            break
          }
          out += stash(renderPreviewMath(src.slice(i, end), true))
          i = end
          continue
        }
      }
    }
    out += src[i]
    i += 1
  }
  return out
}

function renderPreviewMarkdown(rawText, onImageClick) {
  const markedInstance = getPreviewMarked()
  if (!markedInstance) return ''
  const placeholders = []
  const stash = (html) => {
    const token = `KPMATHPLACEHOLDER${placeholders.length}X`
    placeholders.push(html)
    return token
  }
  const source = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n')
  const trimmed = source.trim()
  let prepared
  if (trimmed && !/\$|\\\(|\\\[/.test(trimmed) && looksLikeBareLatex(trimmed)) {
    prepared = stash(renderPreviewMath(trimmed, true))
  } else {
    prepared = protectPreviewMath(source, stash)
  }
  let html = markedInstance.parse(prepared)
  html = html.replace(/<p>\s*KPMATHPLACEHOLDER(\d+)X\s*<\/p>/g, (_, index) => placeholders[Number(index)] || '')
  html = html.replace(/KPMATHPLACEHOLDER(\d+)X/g, (_, index) => placeholders[Number(index)] || '')
  if (onImageClick) {
    html = html.replace(
      /<img class="kp-rich-img"/g,
      '<img class="kp-rich-img" tabindex="0" role="button" title="点击放大"',
    )
  }
  return html
}

function RichText({ text, className, onImageClick }) {
  const rawText = String(text == null ? '' : text)
  const markedInstance = getPreviewMarked()
  if (markedInstance) {
    let html = ''
    try {
      html = renderPreviewMarkdown(rawText, onImageClick)
    } catch (_) {
      html = ''
    }
    if (html) {
      const findPreviewImage = (target) => {
        if (!target || target.tagName !== 'IMG') return null
        const cls = typeof target.className === 'string' ? target.className : ''
        return cls.split(/\s+/).indexOf('kp-rich-img') >= 0 ? target : null
      }
      return h('span', {
        className: cx('kp-rich kp-rich-md', className),
        onClick: onImageClick ? (event) => {
          const image = findPreviewImage(event && event.target)
          if (!image) return
          event.preventDefault()
          onImageClick(image.getAttribute('src'))
        } : undefined,
        onKeyDown: onImageClick ? (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          const image = findPreviewImage(event && event.target)
          if (!image) return
          event.preventDefault()
          onImageClick(image.getAttribute('src'))
        } : undefined,
        dangerouslySetInnerHTML: { __html: html },
      })
    }
  }
  const raw = rawText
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
          tabIndex: onImageClick ? 0 : undefined,
          role: onImageClick ? 'button' : undefined,
          onClick: onImageClick ? () => onImageClick(src) : undefined,
          onKeyDown: onImageClick ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onImageClick(src) }
          } : undefined,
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
      nodes.push(h('span', { key: key++, className: 'kp-math kp-math-plain' }, formatMath(inner)))
    }
    last = match.index + token.length
  }
  if (last < raw.length) nodes.push(raw.slice(last))
  return h('span', { className: cx('kp-rich', className) }, nodes)
}

async function api(method, path, body, options) {
  const init = { method, credentials: 'same-origin', cache: 'no-store', headers: {} }
  if (options && options.signal) init.signal = options.signal
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response
  try {
    response = await fetch(`${API_BASE}${path}`, init)
  } catch (error) {
    if (error && error.name === 'AbortError') throw error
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
  if (code === 'KIDPILOT_OCR_UNAVAILABLE') return '自动识别暂不可用：可以先用「手动输入」或「直接录入」补录这道题；如需自动识别，请在 DSH 中挂载 KidPilot OCR MCP 服务并配置访问密钥（PADDLE_OCR_TOKEN）。'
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
  if (code === 'KIDPILOT_AI_UNAVAILABLE') return error.message || 'AI 服务暂时不可用：请确认 DSH 已登录并配置了可用模型。'
  if (code === 'KIDPILOT_AI_BUSY') return error.message || '同时运行的 AI 任务已达上限，请等待其中一个完成后再试。'
  if (code === 'KIDPILOT_AI_RUN_NOT_FOUND') return '这次 AI 运行记录可能已被清理，请刷新后重试。'
  if (code === 'KIDPILOT_AI_ARTIFACT_NOT_FOUND') return '产物文件已经不在工作区里了，请重新生成。'
  if (code === 'KIDPILOT_AI_RESULT_INVALID') return error.message || 'AI 交付没有通过校验，请重试或查看运行记录。'
  if (code === 'KIDPILOT_AI_TIMEOUT') return error.message || 'AI 运行超时，已自动停止。'
  if (code === 'KIDPILOT_AI_CANCELLED') return '本次运行已取消。'
  if (code === 'KIDPILOT_AI_INTERRUPTED') return error.message || 'KidPilot 重新加载，上次运行被中断。'
  if (code === 'KIDPILOT_AI_FAILED') return error.message || 'AI 运行失败，请稍后重试。'
  if (code === 'KIDPILOT_STORAGE_ERROR') return '本地保存失败，请稍后重试。'
  return error.message || String(error)
}

const AUTO_TOPIC_LINK_POLL_MS = 700
const AUTO_TOPIC_LINK_MAX_WAIT_MS = 24000

/** Poll the background decision-model link result after a mistake is saved. */
async function watchMistakeTopicLink(ctx, mistakeIds, options) {
  const opts = options || {}
  const ids = Array.from(new Set((Array.isArray(mistakeIds) ? mistakeIds : [mistakeIds])
    .filter((id) => typeof id === 'string' && id.length > 0)))
  if (!ctx || ids.length === 0) return null
  const pending = new Set(ids)
  const outcomes = []
  const deadline = Date.now() + AUTO_TOPIC_LINK_MAX_WAIT_MS
  while (pending.size > 0 && Date.now() < deadline) {
    for (const id of Array.from(pending)) {
      try {
        const snapshot = await api('GET', `/mistakes/${encodeURIComponent(id)}/topic-link`)
        if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.status !== 'string') {
          pending.delete(id)
          continue
        }
        if (snapshot.status === 'pending') continue
        pending.delete(id)
        if (snapshot.status !== 'unknown') outcomes.push(snapshot)
      } catch (_) {
        pending.delete(id)
      }
    }
    if (pending.size === 0) break
    await new Promise((resolve) => setTimeout(resolve, AUTO_TOPIC_LINK_POLL_MS))
  }
  const linked = outcomes.filter((entry) => entry.status === 'linked')
  const unmatched = outcomes.filter((entry) => entry.status === 'unmatched')
  const failed = outcomes.filter((entry) => entry.status === 'failed')
  const missingScope = outcomes.filter((entry) => entry.status === 'skipped' && entry.reason === 'missing_scope')
  const timedOut = pending.size
  if (linked.length > 0) {
    if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
    const names = linked.map((entry) => entry.topicName).filter(Boolean)
    const suffix = unmatched.length > 0 ? `；另有 ${unmatched.length} 道未匹配，可手动关联` : ''
    if (typeof ctx.showToast === 'function') {
      ctx.showToast(names.length === 1 && linked.length === 1
        ? `已自动关联知识点：${names[0]}${suffix}`
        : `已自动关联 ${linked.length} 个知识点${suffix}`)
    }
    return { linked, unmatched, failed, timedOut }
  }
  if (!opts.silent && typeof ctx.showToast === 'function') {
    if (missingScope.length > 0) ctx.showToast('未自动关联知识点：请先填写学科和年级学期')
    else if (unmatched.length > 0) ctx.showToast(unmatched.length === 1 ? '决策模型没有找到合适的教材知识点，可在错题详情里手动关联' : `有 ${unmatched.length} 道题没有找到合适的教材知识点，可手动关联`)
    else if (failed.length > 0) ctx.showToast('自动关联知识点失败，请检查设置里的决策模型配置')
    else if (timedOut > 0) ctx.showToast('知识点还在自动关联，稍后刷新可查看')
  }
  return { linked, unmatched, failed, timedOut }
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

const IMAGE_ROTATION_STORAGE_PREFIX = 'kidpilot.imageRotation.'
const IMAGE_ROTATION_EVENT = 'kidpilot:image-rotation'

function imageRotationStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  } catch (_) { /* storage is optional */ }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage
  } catch (_) { /* storage is optional */ }
  return null
}

function normalizeImageRotation(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return ((Math.round(n / 90) * 90) % 360 + 360) % 360
}

function hashImageRotationKey(text) {
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

function imageRotationKeyFromRef(ref) {
  const value = String(ref == null ? '' : ref).trim()
  return value ? `ref:${value}` : ''
}

function imageRotationKeyFromSrc(src) {
  const raw = String(src == null ? '' : src)
  if (!raw) return ''
  const match = /\/uploads\/([^/?#]+)/.exec(raw)
  if (match) {
    let ref = match[1]
    try { ref = decodeURIComponent(ref) } catch (_) { /* keep raw segment */ }
    return `ref:${ref}`
  }
  return raw.length > 300 ? `src-hash:${hashImageRotationKey(raw)}` : `src:${raw}`
}

function resolveImageRotationKey(persistKey, src) {
  const explicit = String(persistKey == null ? '' : persistKey).trim()
  return explicit || imageRotationKeyFromSrc(src)
}

function readStoredImageRotation(key) {
  if (!key) return 0
  try {
    const storage = imageRotationStorage()
    if (!storage) return 0
    return normalizeImageRotation(storage.getItem(`${IMAGE_ROTATION_STORAGE_PREFIX}${key}`))
  } catch (_) { return 0 }
}

function storeImageRotation(key, rotation) {
  if (!key) return
  const normalized = normalizeImageRotation(rotation)
  let stored = false
  try {
    const storage = imageRotationStorage()
    if (storage) {
      const storageKey = `${IMAGE_ROTATION_STORAGE_PREFIX}${key}`
      if (normalized === 0) storage.removeItem(storageKey)
      else storage.setItem(storageKey, String(normalized))
      stored = true
    }
  } catch (_) { /* storage is optional */ }
  if (!stored) return
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      window.dispatchEvent(new Event(IMAGE_ROTATION_EVENT))
    }
  } catch (_) { /* sync is best effort */ }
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

function filterValues(value) {
  if (Array.isArray(value)) return value.map((entry) => String(entry || '').trim()).filter(Boolean)
  const single = String(value == null ? '' : value).trim()
  return single ? [single] : []
}

function optionsWithSelections(options, selected) {
  const values = filterValues(selected)
  if (values.length === 0) return options
  const extras = values.filter((value) => options.indexOf(value) < 0)
  return extras.length > 0 ? extras.concat(options) : options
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

/* --------------------- Cross-panel workbench state store ------------------- */
// DSH renders main slots with entryKey = activePanelId ?? 'conversation', so
// switching to a DSH session unmounts KidPilotApp entirely. This store belongs to
// the plugin client context (created in apply(ctx) and injected via slot props),
// keeping intake images, OCR queue progress, modal edits and navigation alive
// across panel unmount/remount cycles and disposing only on plugin teardown.

function uploadUrl(ref) {
  return ref ? `${API_BASE}/uploads/${encodeURIComponent(ref)}` : ''
}

// Assign stable per-image/per-question numbers once, so removing a draft never renumbers the rest.
function assignDraftLabels(drafts) {
  let lastImageNo = 0
  let lastQuestionNo = 0
  let previousRef = '__start__'
  drafts.forEach((draft) => {
    if (Number.isFinite(draft.labelImageNo) && Number.isFinite(draft.labelQuestionNo)) {
      previousRef = draft.originalImageRef || '__single__'
      lastImageNo = draft.labelImageNo
      lastQuestionNo = draft.labelQuestionNo
      return
    }
    const ref = draft.originalImageRef || '__single__'
    if (ref !== previousRef) {
      previousRef = ref
      lastImageNo += 1
      lastQuestionNo = 0
    }
    lastQuestionNo += 1
    draft.labelImageNo = lastImageNo
    draft.labelQuestionNo = lastQuestionNo
  })
  return drafts
}

function normalizeImportState(value) {
  if (!value) return null
  const drafts = assignDraftLabels((Array.isArray(value.drafts) ? value.drafts : []).map((item) => makeDraft(item)))
  return Object.assign(
    { images: [], image: null, autoConfirm: false, index: 0, resolutions: {}, dup: null, legacyRef: null },
    value,
    {
      drafts,
      images: Array.isArray(value.images) ? value.images : [],
      index: typeof value.index === 'number' ? value.index : 0,
      resolutions: value.resolutions || {},
    },
  )
}

function createWorkbenchStore() {
  let state = {
    view: 'intake',
    examId: null,
    detailId: null,
    detailBack: 'notebook',
    notebookJump: null,
    tab: 'photo',
    photoError: null,
    quickText: '',
    direct: makeDraft({}),
    images: [],
    importState: null,
    intakeConfig: null,
    paused: false,
    aiTask: null,
    aiHubOpen: false,
  }
  const listeners = new Set()
  let queue = []
  let processing = false
  let removedPreviewUrls = []
  let configRequestSeq = 0
  let disposed = false

  const setState = (updater) => {
    if (disposed) return
    const next = typeof updater === 'function' ? updater(state) : updater
    if (!next || next === state) return
    state = next
    listeners.forEach((listener) => listener(state))
  }
  const patch = (partial) => {
    setState((prev) => Object.assign({}, prev, typeof partial === 'function' ? partial(prev) : partial))
  }

  const updateImages = (updater) => {
    setState((prev) => ({ ...prev, images: typeof updater === 'function' ? updater(prev.images) : updater }))
  }
  const updateImage = (localId, imagePatch) => {
    updateImages((items) => items.map((item) => item.localId === localId
      ? Object.assign({}, item, typeof imagePatch === 'function' ? imagePatch(item) : imagePatch)
      : item))
  }

  const openImport = (payload) => {
    setState((prev) => ({ ...prev, importState: normalizeImportState(payload) }))
  }

  const updateImport = (updater) => {
    setState((prev) => {
      if (!prev.importState) return prev
      const resolved = typeof updater === 'function' ? updater(prev.importState) : updater
      if (!resolved) return prev
      return { ...prev, importState: Object.assign({}, prev.importState, resolved) }
    })
  }

  const flushRemovedPreviews = () => {
    const urls = removedPreviewUrls.splice(0)
    urls.forEach((url) => releasePreview(url))
  }

  const maybeAutoOpenConfirm = () => {
    if (state.importState) return
    const done = state.images.filter((item) => item.status === 'done' && item.drafts && item.drafts.length > 0)
    const drafts = done.flatMap((item) => item.drafts)
    if (drafts.length === 0) return
    const referenced = new Set(drafts.map((draft) => draft.originalImageRef).filter(Boolean))
    const imageList = state.images
      .filter((item) => item.ref && referenced.has(item.ref))
      .map((item) => ({ ref: item.ref, previewUrl: item.previewUrl || uploadUrl(item.ref), name: item.name }))
    openImport({ drafts, images: imageList, image: null, autoConfirm: false })
  }

  const processOne = async (localId) => {
    const currentItem = state.images.find((item) => item.localId === localId)
    if (!currentItem) return
    try {
      let ref = currentItem.ref
      if (!ref) {
        updateImage(localId, { status: 'uploading', error: null })
        const dataUrl = await readFileAsDataUrl(currentItem.file)
        const uploaded = await api('POST', '/uploads', { dataUrl, fileName: currentItem.name || 'question.png' })
        ref = uploaded.ref
        // The user may have removed or cleared the image while it was uploading.
        if (!state.images.some((item) => item.localId === localId)) return
        updateImage(localId, { status: 'recognizing', ref, error: null })
      } else {
        updateImage(localId, { status: 'recognizing', error: null })
      }
      if (state.intakeConfig && state.intakeConfig.ocrAvailable === false) {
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
    if (processing) return
    processing = true
    try {
      while (queue.length > 0 && !state.paused) {
        const localId = queue.shift()
        if (!state.images.some((item) => item.localId === localId)) continue
        await processOne(localId)
      }
    } finally {
      processing = false
      if (!state.paused && queue.length > 0) {
        void drainQueue()
        return
      }
      if (!state.paused) maybeAutoOpenConfirm()
    }
  }

  const handleFiles = (fileList, limits) => {
    const opts = limits || {}
    const raw = fileList && typeof fileList.length === 'number' ? Array.from(fileList) : []
    if (raw.length === 0) return
    const accepted = /^image\/(png|jpeg|jpg|webp|gif)$/i
    const limit = typeof opts.maxBytes === 'number' && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_UPLOAD_IMAGE_BYTES
    const currentImages = state.images
    const configMax = state.intakeConfig && state.intakeConfig.maxImages
    const max = typeof opts.maxImages === 'number' && opts.maxImages > 0
      ? opts.maxImages
      : (typeof configMax === 'number' && configMax > 0 ? configMax : DEFAULT_MAX_INTAKE_IMAGES)
    const maxLabel = formatUploadLimit(limit)
    const existingKeys = new Set(currentImages.map((item) => item.dedupeKey))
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
      if (currentImages.length + nextItems.length >= max) { overLimitCount += 1; continue }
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
      updateImages(currentImages.concat(nextItems))
      queue.push(...nextItems.map((item) => item.localId))
      void drainQueue()
    }
    const ignored = []
    if (invalidTypeCount > 0) ignored.push(`${invalidTypeCount} 张不是支持的图片格式`)
    if (tooLargeCount > 0) ignored.push(`${tooLargeCount} 张超过单张 ${maxLabel}`)
    if (duplicateCount > 0) ignored.push(`${duplicateCount} 张已经添加过`)
    if (overLimitCount > 0) ignored.push(`${overLimitCount} 张超过本次 ${max} 张上限`)
    patch({ photoError: ignored.length > 0 ? `${nextItems.length > 0 ? `已添加 ${nextItems.length} 张；` : ''}已忽略 ${ignored.join('、')}。` : null })
  }

  const removeImage = (localId) => {
    const target = state.images.find((item) => item.localId === localId)
    if (target) releasePreview(target.previewUrl)
    queue = queue.filter((id) => id !== localId)
    updateImages(state.images.filter((item) => item.localId !== localId))
  }

  const clearImages = () => {
    state.images.forEach((item) => releasePreview(item.previewUrl))
    queue = []
    updateImages([])
    patch({ photoError: null, paused: false })
  }

  const retryImage = (localId) => {
    updateImage(localId, { status: 'queued', error: null })
    queue.push(localId)
    if (state.paused) patch({ paused: false })
    void drainQueue()
  }

  const togglePause = () => {
    const next = !state.paused
    patch({ paused: next })
    if (!next) void drainQueue()
  }

  const openConfirmFromImages = (onlyLocalId) => {
    const done = state.images.filter((item) =>
      item.status === 'done'
      && item.drafts
      && item.drafts.length > 0
      && (!onlyLocalId || item.localId === onlyLocalId))
    if (done.length === 0) return false
    const drafts = done.flatMap((item) => item.drafts)
    const referenced = new Set(drafts.map((draft) => draft.originalImageRef).filter(Boolean))
    const imageList = state.images
      .filter((item) => item.ref && referenced.has(item.ref))
      .map((item) => ({ ref: item.ref, previewUrl: item.previewUrl || uploadUrl(item.ref), name: item.name }))
    openImport({ drafts, images: imageList, image: null, autoConfirm: false })
    return true
  }

  const onDraftRemoved = (draftId) => {
    if (!draftId) return
    let changed = false
    const next = []
    state.images.forEach((item) => {
      if (item.status === 'done' && item.drafts && item.drafts.some((draft) => draft.id === draftId)) {
        const kept = item.drafts.filter((draft) => draft.id !== draftId)
        changed = true
        // Keep preview alive until the modal closes so its left pane can still render.
        if (kept.length === 0) removedPreviewUrls.push(item.previewUrl)
        else next.push(Object.assign({}, item, { drafts: kept }))
      } else {
        next.push(item)
      }
    })
    if (changed) updateImages(next)
  }

  const closeImport = () => {
    flushRemovedPreviews()
    setState((prev) => ({ ...prev, importState: null }))
  }

  const onImportDone = (results, savedIds, viewCtx) => {
    const list = Array.isArray(results) ? results : []
    const created = list.filter((item) => item.action === 'created').length
    const merged = list.filter((item) => item.action === 'merged').length
    const saved = new Set(Array.isArray(savedIds) ? savedIds : [])
    let remaining = 0
    if (saved.size > 0) {
      const next = []
      state.images.forEach((item) => {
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
      state.images.forEach((item) => releasePreview(item.previewUrl))
      updateImages([])
    }
    flushRemovedPreviews()
    setState((prev) => ({
      ...prev,
      importState: null,
      quickText: '',
      direct: makeDraft({}),
    }))
    if (viewCtx) {
      viewCtx.showToast(`${merged > 0 ? `已保存 ${created} 道新错题，并合并 ${merged} 条再错记录。` : `已保存 ${created} 道错题。`}${remaining > 0 ? ` 还有 ${remaining} 道待确认。` : ''}`)
      viewCtx.refreshAll()
      if (remaining === 0) viewCtx.navigate('notebook')
    }
    return remaining
  }

  const loadIntakeConfig = async (force) => {
    const seq = ++configRequestSeq
    if (force) patch({ intakeConfig: null })
    try {
      const result = await api('GET', '/intake/config')
      if (!disposed && seq === configRequestSeq) patch({ intakeConfig: result })
    } catch (_) { /* OCR status is advisory; uploads still work */ }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    patch,
    navigate: (next) => patch({ view: next, examId: next === 'exams' ? null : state.examId }),
    openDetail: (id, from) => patch({ detailId: id, detailBack: from || state.view || 'notebook', view: 'detail' }),
    openExam: (id) => patch({ examId: id, view: 'exams' }),
    setExamId: (value) => patch((prev) => ({ examId: typeof value === 'function' ? value(prev.examId) : value })),
    goNotebookWith: (filter) => patch({ notebookJump: { filter, nonce: Date.now() }, view: 'notebook' }),
    openAiTask: (run, conversation) => patch((prev) => {
      const cached = conversation !== undefined ? conversation : (prev.aiTask && prev.aiTask.runId === run.id ? prev.aiTask.conversation : undefined)
      const nextTask = { runId: run.id, initialRun: run, collapsed: false }
      if (cached !== undefined) nextTask.conversation = cached
      return { aiTask: nextTask, aiHubOpen: false }
    }),
    openAiHub: () => patch((prev) => ({ aiHubOpen: true, aiTask: prev.aiTask ? { ...prev.aiTask, collapsed: true } : null })),
    closeAiHub: () => patch({ aiHubOpen: false }),
    collapseAiTask: () => patch((prev) => prev.aiTask ? { ...prev, aiTask: { ...prev.aiTask, collapsed: true } } : {}),
    expandAiTask: () => patch((prev) => prev.aiTask ? { ...prev, aiTask: { ...prev.aiTask, collapsed: false } } : {}),
    updateAiTaskRun: (run, conversation) => {
      if (!run || !run.id) return
      setState((prev) => {
        const task = prev.aiTask
        if (!task || task.runId !== run.id) return prev
        const old = task.initialRun || {}
        const same = old.updatedAt === run.updatedAt
          && old.status === run.status
          && old.sessionId === run.sessionId
          && (old.turnCount || 0) === (run.turnCount || 0)
          && (old.yields || []).length === (run.yields || []).length
          && (old.artifacts || []).length === (run.artifacts || []).length
        const convChanged = conversation !== undefined && conversation !== task.conversation
        if (same && !convChanged) return prev
        const nextTask = Object.assign({}, task, { initialRun: run })
        if (conversation !== undefined) nextTask.conversation = conversation
        return Object.assign({}, prev, { aiTask: nextTask })
      })
    },
    dismissAiTask: (run) => {
      setState((prev) => {
        const task = prev.aiTask
        if (!task) return prev
        const status = (run && run.status) || (task.initialRun && task.initialRun.status)
        if (!['succeeded', 'failed', 'cancelled'].includes(status)) return prev
        return { ...prev, aiTask: null }
      })
    },
    openImport,
    updateImport,
    closeImport,
    setIntakeTab: (tab) => patch({ tab }),
    setPhotoError: (photoError) => patch({ photoError }),
    setQuickText: (quickText) => patch({ quickText }),
    setDirect: (direct) => patch((prev) => ({ direct: typeof direct === 'function' ? direct(prev.direct) : direct })),
    handleFiles,
    removeImage,
    clearImages,
    retryImage,
    togglePause,
    openConfirmFromImages,
    openConfirm: (drafts, image, autoConfirm) => openImport({ drafts, images: [], image: image || null, autoConfirm: autoConfirm === true }),
    onDraftRemoved,
    onImportDone,
    loadIntakeConfig,
    dispose: () => {
      if (disposed) return
      queue = []
      listeners.clear()
      state.images.forEach((item) => releasePreview(item.previewUrl))
      removedPreviewUrls.forEach((url) => releasePreview(url))
      removedPreviewUrls = []
      disposed = true
    },
  }
}

function useStoreState(store) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const unsubscribe = store.subscribe(() => setTick((value) => value + 1))
    setTick((value) => value + 1)
    return unsubscribe
  }, [store])
  return store.getState()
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

function draftToMistakePayload(draft, options) {
  const opts = options || {}
  const payload = {
    stem: String(draft.stem || '').trim(),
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
    mergeIfDuplicate: opts.mergeIfDuplicate === true,
  }
  const ref = draft.originalImageRef || opts.fallbackRef
  if (ref) payload.originalImageRef = ref
  if (draft.notebookId) payload.notebookId = draft.notebookId
  if (draft.ocrConfidence !== null && draft.ocrConfidence !== '' && draft.ocrConfidence !== undefined) {
    payload.ocrConfidence = Number(draft.ocrConfidence)
  }
  return payload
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

function Modal({ title, subtitle, onClose, children, wide, footer, className, closeIcon, closeLabel }) {
  // Backdrop clicks never dismiss: modals can hold unsaved intake/settings edits, so closing requires an explicit control.
  const icon = closeIcon || 'close'
  const label = closeLabel || '关闭弹窗'
  return h('div', { className: 'kp-modal-backdrop', role: 'presentation' },
    h('div', { className: cx('kp-modal', wide ? 'kp-modal-wide' : '', className || ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { className: 'kp-modal-head' },
        h('div', null,
          h('h2', { className: 'kp-modal-title' }, title),
          subtitle ? h('p', { className: 'kp-modal-sub' }, subtitle) : null),
        onClose ? h('button', { type: 'button', className: 'kp-icon-btn', onClick: onClose, title: label, 'aria-label': label }, h(Icon, { name: icon, size: 18 })) : null),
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
  const [customOpen, setCustomOpen] = useState(false)
  const [customText, setCustomText] = useState('')
  const customSettledRef = useRef(false)
  const toggle = (type) => {
    const next = selected.indexOf(type) >= 0
      ? selected.filter((entry) => entry !== type)
      : selected.concat([type])
    onChange(next)
  }
  const openCustom = () => {
    customSettledRef.current = false
    setCustomText('')
    setCustomOpen(true)
  }
  const closeCustom = () => {
    customSettledRef.current = true
    setCustomOpen(false)
    setCustomText('')
  }
  // Inline chip input: Enter or blur commits; empty text or Esc cancels.
  const commitCustom = () => {
    if (customSettledRef.current) return
    customSettledRef.current = true
    const raw = String(customText || '').trim()
    setCustomOpen(false)
    setCustomText('')
    if (!raw) return
    const label = Array.from(raw).slice(0, CUSTOM_MISTAKE_MAX).join('')
    const builtin = MISTAKE_TYPES.find((type) => MISTAKE_LABELS[type] === label)
    const entry = builtin || label
    if (selected.indexOf(entry) < 0) onChange(selected.concat([entry]))
  }
  const customSelected = selected.filter((type) => MISTAKE_TYPES.indexOf(type) < 0)
  return h('div', { className: 'kp-type-tags', role: 'group', 'aria-label': '错因（可多选）' },
    MISTAKE_TYPES.map((type) => h('button', {
      key: type, type: 'button', 'aria-pressed': selected.indexOf(type) >= 0,
      className: cx('kp-chip', selected.indexOf(type) >= 0 ? 'kp-chip-active' : ''),
      onClick: () => toggle(type),
    }, MISTAKE_LABELS[type] || type)),
    customSelected.map((type) => h('button', {
      key: `custom:${type}`, type: 'button', 'aria-pressed': 'true', title: '自定义错因（点击取消）',
      className: 'kp-chip kp-chip-active kp-chip-custom',
      onClick: () => toggle(type),
    }, type)),
    customOpen
      ? h('input', {
        className: 'kp-chip kp-chip-active kp-chip-custom kp-type-custom-input', type: 'text',
        maxLength: CUSTOM_MISTAKE_MAX, autoFocus: true,
        'aria-label': `自定义错因（最多 ${CUSTOM_MISTAKE_MAX} 个字）`,
        placeholder: '输入错因，回车确认', value: customText,
        onChange: (e) => setCustomText(e.target.value),
        onKeyDown: (e) => {
          if (e.nativeEvent && e.nativeEvent.isComposing) return
          if (e.key === 'Enter') { e.preventDefault(); commitCustom() } else if (e.key === 'Escape') { e.preventDefault(); closeCustom() }
        },
        onBlur: () => commitCustom(),
      })
      : h('button', {
        type: 'button', className: 'kp-chip kp-chip-custom-add', 'aria-label': '自定义错因',
        onClick: openCustom,
      }, '自定义'))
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

function Topbar({ view, overview, role, onNavigate, onToggleRole, onOpenSettings, settingsOpen, aiTask, aiDrawerOpen, onOpenAiHub, onExpandAiTask }) {
  const due = overview ? (typeof overview.reviewBadgeCount === 'number' ? overview.reviewBadgeCount : overview.dueCount) : 0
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
      h(AgentTopbarEntry, { task: aiTask, drawerOpen: aiDrawerOpen, onOpenHub: onOpenAiHub, onOpenCurrent: onExpandAiTask }),
      h('button', { type: 'button', className: cx('kp-icon-btn', 'kp-settings-btn', settingsOpen ? 'kp-settings-btn-open' : ''), onClick: onOpenSettings, 'aria-label': '打开设置', 'aria-expanded': settingsOpen ? 'true' : 'false', 'aria-controls': 'kp-settings-drawer', title: '设置' }, h(Icon, { name: 'settings', size: 19 }))))
}

/* ------------------------------- Intake view ------------------------------- */

function ImageLightbox({ src, alt, onClose, persistKey }) {
  const rotationKey = resolveImageRotationKey(persistKey, src)
  const [zoom, setZoom] = useState(100)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [rotation, setRotation] = useState(() => readStoredImageRotation(rotationKey))
  const [panning, setPanning] = useState(false)
  const stageRef = useRef(null)
  const closeBtnRef = useRef(null)
  const dialogRef = useRef(null)
  const toolbarRef = useRef(null)
  const dragRef = useRef(null)
  const wheelAccumRef = useRef(0)
  const rotationKeyRef = useRef(rotationKey)
  rotationKeyRef.current = rotationKey
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const latestRef = useRef({ zoom, pan, rotation })
  latestRef.current = { zoom, pan, rotation }

  const applyView = (nextZoom, nextPan, nextRotation) => {
    const nextRot = nextRotation === undefined ? latestRef.current.rotation : nextRotation
    if (nextZoom <= 100 && (panning || dragRef.current)) {
      dragRef.current = null
      setPanning(false)
    }
    latestRef.current = { zoom: nextZoom, pan: nextPan, rotation: nextRot }
    setZoom(nextZoom)
    setPan(nextPan)
    setRotation(nextRot)
  }
  const zoomAt = (nextZoom, clientX, clientY) => {
    const old = latestRef.current.zoom
    const next = Math.min(400, Math.max(25, Math.round(nextZoom)))
    if (next === old) return
    if (next <= 100) {
      applyView(next, { x: 0, y: 0 })
      return
    }
    const stage = stageRef.current
    let v = { x: 0, y: 0 }
    if (clientX !== undefined && clientY !== undefined && stage && typeof stage.getBoundingClientRect === 'function') {
      const rect = stage.getBoundingClientRect()
      if (rect) {
        v = {
          x: clientX - (rect.left + rect.width / 2),
          y: clientY - (rect.top + rect.height / 2),
        }
      }
    }
    const k = next / old
    const prevPan = latestRef.current.pan
    applyView(next, {
      x: v.x - (v.x - prevPan.x) * k,
      y: v.y - (v.y - prevPan.y) * k,
    })
  }
  const changeZoom = (delta) => zoomAt(latestRef.current.zoom + delta)
  const resetZoom = () => applyView(100, { x: 0, y: 0 })
  const rotateBy = (delta) => {
    const rotation = ((latestRef.current.rotation + delta) % 360 + 360) % 360
    storeImageRotation(rotationKeyRef.current, rotation)
    applyView(latestRef.current.zoom, latestRef.current.pan, rotation)
  }
  const stopUiEvent = (event) => { if (event && event.stopPropagation) event.stopPropagation() }
  const isUiTarget = (target) => Boolean(target && typeof target.closest === 'function' && target.closest('[data-lightbox-ui],button'))
  const safeFocus = (el) => {
    if (el && typeof el.focus === 'function') {
      try { el.focus() } catch (err) { /* ignore focus errors */ }
    }
  }

  // Non-passive wheel listener with small-delta accumulation for trackpads.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof el.addEventListener !== 'function') return undefined
    const onWheel = (event) => {
      if (event.preventDefault) event.preventDefault()
      if (event.stopPropagation) event.stopPropagation()
      const dy = typeof event.deltaY === 'number' ? event.deltaY : 0
      if (dy === 0) return
      wheelAccumRef.current += dy
      if (Math.abs(wheelAccumRef.current) < 40) return
      const delta = wheelAccumRef.current < 0 ? 25 : -25
      wheelAccumRef.current = 0
      zoomAt(latestRef.current.zoom + delta, event.clientX, event.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel, { passive: false })
  }, [])

  // Capture-phase keyboard isolation, Tab trap, initial focus & focus restore.
  // Runs once per mount; latest callbacks/state are read through refs.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const prevActive = typeof document !== 'undefined' ? document.activeElement : null
    safeFocus(closeBtnRef.current)
    const onKey = (event) => {
      if (event.key === 'Escape') {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        if (event.stopImmediatePropagation) event.stopImmediatePropagation()
        if (onCloseRef.current) onCloseRef.current()
        return
      }
      if (event.key === 'Tab') {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        let focusables = []
        const dialog = dialogRef.current
        if (dialog && typeof dialog.querySelectorAll === 'function') {
          focusables = Array.prototype.slice.call(dialog.querySelectorAll('button:not(:disabled)') || []).filter(Boolean)
        }
        if (!focusables.length) {
          const fallback = [closeBtnRef.current]
          const toolbar = toolbarRef.current
          if (toolbar && typeof toolbar.querySelectorAll === 'function') {
            Array.prototype.slice.call(toolbar.querySelectorAll('button:not(:disabled)') || []).forEach((btn) => fallback.push(btn))
          }
          fallback.forEach((btn) => { if (btn && focusables.indexOf(btn) === -1) focusables.push(btn) })
        }
        if (!focusables.length) return
        const active = typeof document !== 'undefined' ? document.activeElement : null
        const idx = focusables.indexOf(active)
        let nextIdx
        if (event.shiftKey) nextIdx = idx <= 0 ? focusables.length - 1 : idx - 1
        else nextIdx = idx < 0 || idx === focusables.length - 1 ? 0 : idx + 1
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        if (event.stopImmediatePropagation) event.stopImmediatePropagation()
        safeFocus(focusables[nextIdx])
        return
      }
      const target = event.target
      const tag = target && target.tagName ? String(target.tagName).toLowerCase() : ''
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      if (event.key === '+' || event.key === '=') {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        changeZoom(25)
      } else if (event.key === '-') {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        changeZoom(-25)
      } else if (event.key === '0') {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        resetZoom()
      } else if (event.key === 'r' || event.key === 'R') {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        rotateBy(event.shiftKey ? -90 : 90)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (prevActive && prevActive.isConnected !== false && typeof prevActive.focus === 'function') {
        try { prevActive.focus() } catch (err) { /* ignore focus errors */ }
      }
    }
  }, [])

  // Switching image source resets zoom/pan and restores that image's saved rotation.
  useEffect(() => {
    const saved = readStoredImageRotation(rotationKey)
    const current = latestRef.current
    if (current.zoom !== 100 || current.pan.x !== 0 || current.pan.y !== 0 || current.rotation !== saved) {
      applyView(100, { x: 0, y: 0 }, saved)
    }
  }, [src, rotationKey])

  // Keep another mounted viewer of the same image in sync with rotation changes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const onRotationSync = () => {
      const saved = readStoredImageRotation(rotationKeyRef.current)
      if (saved === latestRef.current.rotation) return
      applyView(latestRef.current.zoom, latestRef.current.pan, saved)
    }
    window.addEventListener(IMAGE_ROTATION_EVENT, onRotationSync)
    return () => window.removeEventListener(IMAGE_ROTATION_EVENT, onRotationSync)
  }, [])

  if (!src) return null

  const startPan = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    if (isUiTarget(event.target)) return
    if (latestRef.current.zoom <= 100) return
    if (event.preventDefault) event.preventDefault()
    const currentStage = event.currentTarget
    if (currentStage && typeof currentStage.setPointerCapture === 'function') {
      try { currentStage.setPointerCapture(event.pointerId) } catch (err) { /* ignore capture errors */ }
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: latestRef.current.pan.x,
      originY: latestRef.current.pan.y,
    }
    setPanning(true)
  }
  const endPan = (event) => {
    const drag = dragRef.current
    if (!drag || (event && event.pointerId !== undefined && drag.pointerId !== event.pointerId)) return
    dragRef.current = null
    setPanning(false)
    const currentStage = event && event.currentTarget
    if (currentStage && typeof currentStage.releasePointerCapture === 'function') {
      try { currentStage.releasePointerCapture(drag.pointerId) } catch (err) { /* ignore release errors */ }
    }
  }
  const movePan = (event) => {
    if (event.pointerType === 'mouse' && event.buttons === 0) { endPan(event); return }
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    applyView(latestRef.current.zoom, {
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    })
  }

  const cursor = zoom > 100 ? (panning ? 'grabbing' : 'grab') : 'zoom-in'
  const rotatedSideways = rotation % 180 !== 0
  const imgStyle = {
    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) rotate(${rotation}deg) scale(${zoom / 100})`,
    transformOrigin: 'center center',
    transition: panning ? 'none' : 'transform 120ms ease-out',
  }
  if (rotatedSideways) {
    // Swap the fit box so a sideways image still fits the stage at 100%.
    imgStyle.maxWidth = '100cqh'
    imgStyle.maxHeight = '100cqw'
  }
  return h('div', {
    className: 'kp-lightbox-backdrop',
    onMouseDown: (event) => {
      stopUiEvent(event)
      if (event.target === event.currentTarget && onClose) onClose()
    },
    onClick: stopUiEvent,
  },
  h('div', {
    ref: dialogRef,
    className: 'kp-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': '原题图片放大预览', tabIndex: -1,
    onMouseDown: stopUiEvent, onClick: stopUiEvent, onKeyDown: stopUiEvent,
  },
  h('div', {
    ref: stageRef,
    className: panning && zoom > 100 ? 'kp-lightbox-stage is-panning' : 'kp-lightbox-stage',
    style: { cursor },
    onPointerDown: startPan,
    onPointerMove: movePan,
    onPointerUp: endPan,
    onPointerCancel: endPan,
    onLostPointerCapture: endPan,
    onDoubleClick: (event) => {
      if (isUiTarget(event.target)) return
      if (latestRef.current.zoom === 100) zoomAt(200, event.clientX, event.clientY)
      else resetZoom()
    },
  },
  h('img', {
    src, alt: alt || '原题图片放大预览', className: 'kp-lightbox-img', draggable: false,
    style: imgStyle,
    onDragStart: (event) => event.preventDefault(),
  })),
  h('div', { className: 'kp-lightbox-hint', 'data-lightbox-ui': 'true' }, '滚轮缩放 · 拖拽平移 · 双击切换 · R 右旋 / Shift+R 左旋 · Esc 关闭'),
  h('button', {
    type: 'button', className: 'kp-lightbox-close', 'data-lightbox-ui': 'true',
    'aria-label': '关闭预览', title: '关闭预览（Esc）', ref: closeBtnRef,
    onMouseDown: stopUiEvent, onClick: () => { if (onClose) onClose() },
  }, '关闭'),
  h('div', {
    ref: toolbarRef,
    className: 'kp-lightbox-toolbar', 'data-lightbox-ui': 'true',
    onMouseDown: stopUiEvent, onPointerDown: stopUiEvent, onClick: stopUiEvent,
  },
  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '缩小（-）', 'aria-label': '缩小', onClick: () => changeZoom(-25) }, '缩小'),
  h('span', { className: 'kp-lightbox-zoom-label', 'aria-live': 'polite' }, `${zoom}%`),
  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '放大（+）', 'aria-label': '放大', onClick: () => changeZoom(25) }, '放大'),
  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '还原为完整适配（0）', 'aria-label': '还原', onClick: resetZoom }, '还原'),
  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '逆时针旋转 90°（Shift+R）', 'aria-label': '逆时针旋转90度', onClick: () => rotateBy(-90) }, '左旋'),
  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '顺时针旋转 90°（R）', 'aria-label': '顺时针旋转90度', onClick: () => rotateBy(90) }, '右旋'))))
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

const HOVER_LOUPE_SCALE = 2.4

function ImportImageViewer({ src, alt, ordinal, total, onOpenFullscreen, persistKey, children }) {
  const rotationKey = resolveImageRotationKey(persistKey, src)
  const [zoom, setZoom] = useState(100)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [rotation, setRotation] = useState(() => readStoredImageRotation(rotationKey))
  const [panning, setPanning] = useState(false)
  const [hover, setHover] = useState(null)
  const stageRef = useRef(null)
  const imgRef = useRef(null)
  const dragRef = useRef(null)
  const wheelAccumRef = useRef(0)
  const rotationKeyRef = useRef(rotationKey)
  rotationKeyRef.current = rotationKey
  const latestRef = useRef({ zoom, pan, rotation })
  latestRef.current = { zoom, pan, rotation }

  const applyView = (nextZoom, nextPan, nextRotation) => {
    const nextRot = nextRotation === undefined ? latestRef.current.rotation : nextRotation
    if (nextZoom <= 100 && (panning || dragRef.current)) {
      dragRef.current = null
      setPanning(false)
    }
    if (nextZoom !== 100 || nextRot !== latestRef.current.rotation) setHover(null)
    latestRef.current = { zoom: nextZoom, pan: nextPan, rotation: nextRot }
    setZoom(nextZoom)
    setPan(nextPan)
    setRotation(nextRot)
  }
  const zoomAt = (nextZoom, clientX, clientY) => {
    const old = latestRef.current.zoom
    const next = Math.min(400, Math.max(25, Math.round(nextZoom)))
    if (next === old) return
    if (next <= 100) {
      applyView(next, { x: 0, y: 0 })
      return
    }
    const stage = stageRef.current
    let v = { x: 0, y: 0 }
    if (clientX !== undefined && clientY !== undefined && stage && typeof stage.getBoundingClientRect === 'function') {
      const rect = stage.getBoundingClientRect()
      if (rect) {
        v = {
          x: clientX - (rect.left + rect.width / 2),
          y: clientY - (rect.top + rect.height / 2),
        }
      }
    }
    const k = next / old
    const prevPan = latestRef.current.pan
    applyView(next, {
      x: v.x - (v.x - prevPan.x) * k,
      y: v.y - (v.y - prevPan.y) * k,
    })
  }
  const changeZoom = (delta) => zoomAt(latestRef.current.zoom + delta)
  const resetZoom = () => applyView(100, { x: 0, y: 0 })
  const rotateBy = (delta) => {
    const rotation = ((latestRef.current.rotation + delta) % 360 + 360) % 360
    storeImageRotation(rotationKeyRef.current, rotation)
    applyView(latestRef.current.zoom, latestRef.current.pan, rotation)
  }

  // Non-passive wheel listener so zooming the original image never scrolls the form.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof el.addEventListener !== 'function') return undefined
    const onWheel = (event) => {
      if (event.preventDefault) event.preventDefault()
      if (event.stopPropagation) event.stopPropagation()
      const dy = typeof event.deltaY === 'number' ? event.deltaY : 0
      if (dy === 0) return
      wheelAccumRef.current += dy
      if (Math.abs(wheelAccumRef.current) < 40) return
      const delta = wheelAccumRef.current < 0 ? 25 : -25
      wheelAccumRef.current = 0
      zoomAt(latestRef.current.zoom + delta, event.clientX, event.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel, { passive: false })
  }, [])

  // Switching questions/images resets zoom/pan and restores that image's saved rotation.
  useEffect(() => {
    const saved = readStoredImageRotation(rotationKey)
    const current = latestRef.current
    if (current.zoom !== 100 || current.pan.x !== 0 || current.pan.y !== 0 || current.rotation !== saved) {
      applyView(100, { x: 0, y: 0 }, saved)
    }
    setHover(null)
  }, [src, rotationKey])

  // Keep another mounted viewer of the same image in sync with rotation changes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const onRotationSync = () => {
      const saved = readStoredImageRotation(rotationKeyRef.current)
      if (saved === latestRef.current.rotation) return
      applyView(latestRef.current.zoom, latestRef.current.pan, saved)
    }
    window.addEventListener(IMAGE_ROTATION_EVENT, onRotationSync)
    return () => window.removeEventListener(IMAGE_ROTATION_EVENT, onRotationSync)
  }, [])

  if (!src) {
    return h('div', { className: 'kp-import-viewer' },
      h('div', { className: 'kp-import-viewer-head' },
        h('div', { className: 'kp-import-viewer-title' }, h('span', { className: 'kp-mini-label' }, '原题图片'))),
      h('div', { className: 'kp-import-viewer-stage' },
        h('div', { className: 'kp-import-viewer-empty' }, h(Icon, { name: 'eye', size: 26 }), h('span', null, '当前题目没有可预览的原图'))),
      h('div', { className: 'kp-import-viewer-foot' }, children))
  }

  const startPan = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    if (latestRef.current.zoom <= 100) return
    if (event.preventDefault) event.preventDefault()
    setHover(null)
    const currentStage = event.currentTarget
    if (currentStage && typeof currentStage.setPointerCapture === 'function') {
      try { currentStage.setPointerCapture(event.pointerId) } catch (err) { /* ignore capture errors */ }
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: latestRef.current.pan.x,
      originY: latestRef.current.pan.y,
    }
    setPanning(true)
  }
  const endPan = (event) => {
    const drag = dragRef.current
    if (!drag || (event && event.pointerId !== undefined && drag.pointerId !== event.pointerId)) return
    dragRef.current = null
    setPanning(false)
    const currentStage = event && event.currentTarget
    if (currentStage && typeof currentStage.releasePointerCapture === 'function') {
      try { currentStage.releasePointerCapture(drag.pointerId) } catch (err) { /* ignore release errors */ }
    }
  }
  const movePan = (event) => {
    if (event.pointerType === 'mouse' && event.buttons === 0) { endPan(event); return }
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    applyView(latestRef.current.zoom, {
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    })
  }
  // Taobao-style hover loupe: magnifies the area under the cursor inside the left pane
  // without blocking the form on the right.
  const handleHoverMove = (event) => {
    if (latestRef.current.zoom !== 100 || panning || dragRef.current) {
      if (hover) setHover(null)
      return
    }
    const stage = event.currentTarget || stageRef.current
    if (!stage || typeof stage.getBoundingClientRect !== 'function') return
    const stageRect = stage.getBoundingClientRect()
    if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return
    const img = imgRef.current
    const imgRect = img && typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : stageRect
    if (!imgRect || imgRect.width <= 0 || imgRect.height <= 0) return
    const cx = typeof event.clientX === 'number' ? event.clientX : 0
    const cy = typeof event.clientY === 'number' ? event.clientY : 0
    if (cx < imgRect.left || cx > imgRect.right || cy < imgRect.top || cy > imgRect.bottom) {
      if (hover) setHover(null)
      return
    }
    const rotation = latestRef.current.rotation
    const rad = rotation * Math.PI / 180
    const cos = Math.round(Math.cos(rad))
    const sin = Math.round(Math.sin(rad))
    const sideways = rotation % 180 !== 0
    const imgW = sideways ? imgRect.height : imgRect.width
    const imgH = sideways ? imgRect.width : imgRect.height
    const dx = cx - (imgRect.left + imgRect.width / 2)
    const dy = cy - (imgRect.top + imgRect.height / 2)
    const ux = cos * dx + sin * dy
    const uy = -sin * dx + cos * dy
    const x = Math.max(0, Math.min(imgW, ux + imgW / 2))
    const y = Math.max(0, Math.min(imgH, uy + imgH / 2))
    const stageW = stageRect.width
    const stageH = stageRect.height
    const size = Math.max(150, Math.min(240, Math.round(Math.min(stageW, stageH) * 0.46)))
    const bgW = imgW * HOVER_LOUPE_SCALE
    const bgH = imgH * HOVER_LOUPE_SCALE
    const clampBg = (value, total) => (total >= size ? Math.min(0, Math.max(size - total, value)) : (size - total) / 2)
    const bgX = clampBg(-(x * HOVER_LOUPE_SCALE - size / 2), bgW)
    const bgY = clampBg(-(y * HOVER_LOUPE_SCALE - size / 2), bgH)
    const px = x * HOVER_LOUPE_SCALE
    const py = y * HOVER_LOUPE_SCALE
    const rx = cos * px - sin * py
    const ry = sin * px + cos * py
    const innerTransform = rotation === 0 ? null : `translate(${size / 2 - rx}px, ${size / 2 - ry}px) rotate(${rotation}deg)`
    const sx = cx - stageRect.left
    const sy = cy - stageRect.top
    const gap = 18
    const margin = 8
    let left = sx + gap
    if (left + size > stageW - margin) left = sx - gap - size
    let top = sy + gap
    if (top + size > stageH - margin) top = sy - gap - size
    left = stageW - size - margin < margin ? Math.max(0, (stageW - size) / 2) : Math.max(margin, Math.min(stageW - size - margin, left))
    top = stageH - size - margin < margin ? Math.max(0, (stageH - size) / 2) : Math.max(margin, Math.min(stageH - size - margin, top))
    setHover({ size, left, top, bgW, bgH, bgX, bgY, url: src, rotation, innerTransform })
  }

  const cursor = zoom > 100 ? (panning ? 'grabbing' : 'grab') : 'zoom-in'
  const rotatedSideways = rotation % 180 !== 0
  const imgStyle = {
    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) rotate(${rotation}deg) scale(${zoom / 100})`,
    transformOrigin: 'center center',
    transition: panning ? 'none' : 'transform 120ms ease-out',
  }
  if (rotatedSideways) {
    // Swap the fit box so a sideways image still fits the stage at 100%.
    imgStyle.maxWidth = '100cqh'
    imgStyle.maxHeight = '100cqw'
  }
  const loupeUrl = String(hover && hover.url ? hover.url : src).replace(/"/g, '\\"')
  let loupeStyle = null
  if (hover) {
    loupeStyle = {
      left: `${hover.left}px`, top: `${hover.top}px`, width: `${hover.size}px`, height: `${hover.size}px`,
    }
    if (hover.rotation !== 0) {
      loupeStyle.overflow = 'hidden'
    } else {
      loupeStyle.backgroundImage = `url("${loupeUrl}")`
      loupeStyle.backgroundSize = `${hover.bgW}px ${hover.bgH}px`
      loupeStyle.backgroundPosition = `${hover.bgX}px ${hover.bgY}px`
    }
  }
  const loupeImageStyle = hover && hover.rotation !== 0 ? {
    position: 'absolute', left: 0, top: 0, width: `${hover.bgW}px`, height: `${hover.bgH}px`,
    maxWidth: 'none', maxHeight: 'none', transform: hover.innerTransform, transformOrigin: '0 0',
    pointerEvents: 'none', userSelect: 'none', WebkitUserDrag: 'none',
  } : null
  return h('div', { className: 'kp-import-viewer' },
    h('div', { className: 'kp-import-viewer-head' },
      h('div', { className: 'kp-import-viewer-title' },
        h('span', { className: 'kp-mini-label' }, '原题图片'),
        total > 1 ? h('span', { className: 'kp-import-viewer-badge' }, `图 ${ordinal || 1} / ${total}`) : null),
      h('div', { className: 'kp-import-viewer-tools' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '缩小原图（-）', 'aria-label': '缩小原图', disabled: zoom <= 25, onClick: () => changeZoom(-25) }, '缩小'),
        h('span', { className: 'kp-import-zoom-label', 'aria-live': 'polite' }, `${zoom}%`),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '放大原图（+）', 'aria-label': '放大原图', disabled: zoom >= 400, onClick: () => changeZoom(25) }, '放大'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '还原为完整适配', 'aria-label': '还原原图', onClick: resetZoom }, '还原'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '逆时针旋转原图 90°', 'aria-label': '逆时针旋转原图90度', onClick: () => rotateBy(-90) }, '左旋'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '顺时针旋转原图 90°', 'aria-label': '顺时针旋转原图90度', onClick: () => rotateBy(90) }, '右旋'),
        onOpenFullscreen ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', title: '全屏查看原图（Esc 关闭）', 'aria-label': '全屏查看原图', onClick: onOpenFullscreen }, '全屏') : null)),
    h('div', {
      ref: stageRef,
      className: panning && zoom > 100 ? 'kp-import-viewer-stage is-panning' : 'kp-import-viewer-stage',
      style: { cursor },
      onPointerDown: startPan, onPointerMove: movePan, onPointerUp: endPan, onPointerCancel: endPan, onLostPointerCapture: endPan,
      onMouseMove: handleHoverMove, onMouseLeave: () => { if (hover) setHover(null) },
      onDoubleClick: (event) => {
        if (latestRef.current.zoom === 100) zoomAt(200, event.clientX, event.clientY)
        else resetZoom()
      },
    },
    h('img', {
      ref: imgRef, src, alt: alt || '原题图片预览', className: 'kp-import-viewer-img', draggable: false,
      style: imgStyle,
      onDragStart: (event) => event.preventDefault(),
    }),
    hover ? h('div', {
      className: 'kp-import-loupe', 'aria-hidden': 'true',
      style: loupeStyle,
    }, loupeImageStyle ? h('img', {
      src, alt: '', draggable: false, 'aria-hidden': 'true', style: loupeImageStyle,
      onDragStart: (event) => event.preventDefault(),
    }) : null) : null),
    h('div', { className: 'kp-import-viewer-foot' },
      h('div', { className: 'kp-import-viewer-hint' }, '悬停局部放大 · 滚轮缩放 · 拖拽平移 · 双击切换 · 左右旋转 90°'),
      children))
}

function ImportModal({ importState, onUpdateImport, image, images, autoConfirm, ctx, onClose, onDone, onDraftRemoved }) {
  const draftState = importState || {}
  const drafts = Array.isArray(draftState.drafts) ? draftState.drafts : []
  const index = typeof draftState.index === 'number' ? draftState.index : 0
  const dup = draftState.dup || null
  const resolutions = draftState.resolutions || {}
  const legacyRef = draftState.legacyRef || null
  // Draft edits, selection index and dedup resolutions live in workbenchStore so
  // they survive the whole KidPilot panel being unmounted by DSH.
  const bindField = (key) => (value) => onUpdateImport((current) => ({
    [key]: typeof value === 'function' ? value(current[key]) : value,
  }))
  const setDrafts = bindField('drafts')
  const setIndex = bindField('index')
  const setResolutions = bindField('resolutions')
  const setDup = bindField('dup')
  const setLegacyRef = bindField('legacyRef')
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState(null)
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
  const [selectMode, setSelectMode] = useState(false)
  const [selectedDrafts, setSelectedDrafts] = useState([])
  const [pendingBatchDelete, setPendingBatchDelete] = useState(false)
  const [stemPreview, setStemPreview] = useState(false)
  const [stemRegionOpen, setStemRegionOpen] = useState(false)
  const openLightbox = useCallback((src, persistKey) => {
    if (!src) return
    setZoomSrc({ src, key: String(persistKey || '').trim() || imageRotationKeyFromSrc(src) })
    setZoomOpen(true)
  }, [])
  const closeLightbox = useCallback(() => {
    setZoomOpen(false)
    setZoomSrc(null)
  }, [])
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
  const toggleRegionPanel = (target) => {
    setHandwriteError(null)
    setHandwriteRect(null)
    if (target === 'stem') {
      const opening = !stemRegionOpen
      setHandwriteOpen(false)
      setStemRegionOpen(opening)
      if (opening) setStemPreview(false)
    } else {
      const opening = !handwriteOpen
      setStemRegionOpen(false)
      setHandwriteOpen(opening)
    }
  }
  const recognizeRegion = async (target) => {
    if (handwriteBusy || busy || solving) return
    const img = handwriteImgRef.current
    const rect = handwriteRect
    if (!img || !rect || rect.w < 0.02 || rect.h < 0.02) {
      ctx.showToast('请先在原图上按住鼠标拖动框选要识别的区域。')
      return
    }
    const dataUrl = cropImageRegion(img, rect)
    if (!dataUrl) {
      ctx.showToast('当前环境无法裁剪图片，请直接手动填写。')
      return
    }
    setHandwriteError(null)
    setHandwriteBusy(true)
    try {
      const result = await api('POST', '/intake/recognize-region', { dataUrl, mode: 'ocr' })
      const text = String(result && result.text ? result.text : '').trim()
      if (!text) {
        ctx.showToast('框选区域没有识别到文字，请调整范围后重试。')
      } else if (target === 'stem') {
        setField('stem', text)
        ctx.showToast('已识别所选区域并填入「题干」，请核对。')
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
  const renderRegionPanel = (target, title, hint, stageTitle, emptyHint) => h('div', { className: 'kp-handwrite-panel' },
    h('div', { className: 'kp-handwrite-head' },
      h('span', { className: 'kp-mini-label' }, title),
      h('div', { className: 'kp-row kp-row-wrap kp-handwrite-actions' },
        h('button', {
          type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary',
          disabled: handwriteBusy || busy || solving || !handwriteRect || !currentImageSrc,
          onClick: () => { void recognizeRegion(target) },
        }, handwriteBusy ? '正在识别…' : '识别所选区域'),
        handwriteRect ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: handwriteBusy, onClick: () => setHandwriteRect(null) }, '清除框选') : null)),
    h('span', { className: 'kp-hint' }, handwriteBusy ? '正在调用 OCR 识别框选区域…' : hint),
    currentImageSrc ? h('div', { className: 'kp-handwrite-canvas' },
      h('img', { ref: handwriteImgRef, src: currentImageSrc, alt: target === 'stem' ? '框选题目区域的原图' : '框选学生手写作答的原图', className: 'kp-handwrite-img', draggable: false }),
      h('div', {
        className: 'kp-handwrite-stage', title: stageTitle, onMouseDown: startHandwriteSelect,
      }, handwriteRect ? h('div', {
        className: 'kp-handwrite-rect',
        style: {
          left: `${handwriteRect.x * 100}%`, top: `${handwriteRect.y * 100}%`,
          width: `${handwriteRect.w * 100}%`, height: `${handwriteRect.h * 100}%`,
        },
      }) : null)) : h('div', { className: 'kp-hint' }, emptyHint),
    handwriteError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(handwriteError))) : null)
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
  const currentImageKey = imageRotationKeyFromRef(currentImage && currentImage.ref) || imageRotationKeyFromSrc(currentImageSrc)
  const currentImageOrdinal = Math.max(1, imageList.findIndex((entry) => currentImage && entry.ref === currentImage.ref) + 1)
  const zoomTarget = zoomSrc && typeof zoomSrc === 'object'
    ? (zoomSrc.src ? zoomSrc : null)
    : (zoomSrc ? { src: zoomSrc, key: imageRotationKeyFromSrc(zoomSrc) } : null)

  const draftLabel = (draft, fallbackIndex) => ({
    imageNo: Number(draft && draft.labelImageNo) || 1,
    questionNo: Number(draft && draft.labelQuestionNo) || (fallbackIndex + 1),
  })
  const labelText = (draft, fallbackIndex) => {
    const label = draftLabel(draft, fallbackIndex)
    return imageList.length > 1 ? `图 ${label.imageNo} · 题 ${label.questionNo}` : `第 ${label.questionNo} 题`
  }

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
    const ref = current.originalImageRef || ''
    const sameImage = drafts.filter((draft) => (draft.originalImageRef || '') === ref)
    const nextImageNo = Number(current.labelImageNo) || (sameImage.length ? Number(sameImage[0].labelImageNo) || 1 : 1)
    const nextQuestionNo = sameImage.reduce((max, draft) => Math.max(max, Number(draft.labelQuestionNo) || 0), 0) + 1
    setDrafts((items) => items.concat([makeDraft({
      gradeTerm: current.gradeTerm || readStoredGradeTerm() || '七年级上',
      subject: current.subject || readStoredSubject() || '数学',
      originalImageRef: ref,
      sourceName: current.sourceName || '',
      notebookId: current.notebookId || '',
      labelImageNo: nextImageNo,
      labelQuestionNo: nextQuestionNo,
    })]))
    setIndex(drafts.length)
    setDup(null)
    setResolutions({})
    setPendingDelete(null)
    setPendingBatchDelete(false)
    setSelectedDrafts([])
  }

  const selectedValid = selectedDrafts.filter((i) => Number.isInteger(i) && i >= 0 && i < drafts.length)
  const allSelected = drafts.length > 0 && selectedValid.length === drafts.length

  const removeDrafts = (targets) => {
    const removeSet = new Set(targets.filter((i) => Number.isInteger(i) && i >= 0 && i < drafts.length))
    if (removeSet.size === 0) return
    const removed = drafts.filter((_, idx) => removeSet.has(idx))
    const remaining = drafts.filter((_, idx) => !removeSet.has(idx))
    let nextIndex = 0
    if (remaining.length > 0) {
      if (!removeSet.has(index)) {
        nextIndex = index - Array.from(removeSet).filter((i) => i < index).length
      } else {
        let probe = index
        while (probe < drafts.length && removeSet.has(probe)) probe += 1
        nextIndex = probe < drafts.length
          ? probe - Array.from(removeSet).filter((i) => i < probe).length
          : remaining.length - 1
      }
    }
    setDrafts(remaining)
    setIndex(Math.max(0, Math.min(nextIndex, remaining.length - 1)))
    setDup(null)
    setResolutions({})
    setPendingDelete(null)
    setPendingBatchDelete(false)
    setSelectedDrafts([])
    setSelectMode(false)
    removed.forEach((draft) => {
      if (draft && draft.id && typeof onDraftRemoved === 'function') onDraftRemoved(draft.id)
    })
  }

  const removeDraft = (i) => removeDrafts([i])

  const toggleSelectMode = () => {
    setSelectMode((open) => !open)
    setSelectedDrafts([])
    setPendingBatchDelete(false)
    setPendingDelete(null)
  }

  const toggleDraftSelected = (i) => {
    setPendingBatchDelete(false)
    setSelectedDrafts((list) => (list.includes(i)
      ? list.filter((entry) => entry !== i)
      : list.concat([i]).sort((a, b) => a - b)))
  }

  const toggleSelectAllDrafts = () => {
    setPendingBatchDelete(false)
    setSelectedDrafts(allSelected ? [] : drafts.map((_, i) => i))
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
        if (!String(draft.stem || '').trim()) {
          setIndex(i)
          throw new Error(`${labelText(draft, i)}的题干不能为空。`)
        }
        includedIndexes.push(i)
      }
      if (includedIndexes.length === 0) throw new Error('请至少保留一道题再加入错题集。')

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
        const payload = draftToMistakePayload(draft, {
          fallbackRef,
          mergeIfDuplicate: chosenResolutions[i] === 'merge',
        })
        const result = await api('POST', '/mistakes', payload)
        results.push(result)
        if (draft.id) savedIds.push(draft.id)
      }
      setBusy(false)
      if (onDone) onDone(results, savedIds)
      const savedMistakeIds = results
        .map((entry) => entry && (entry.mistakeId || entry.id))
        .filter((id) => typeof id === 'string' && id.length > 0)
      if (savedMistakeIds.length > 0) void watchMistakeTopicLink(ctx, savedMistakeIds)
    } catch (error) {
      setBusy(false)
      setModalError(error)
    }
  }

  useEffect(() => {
    if (autoConfirm) {
      // Clear the flag before saving so remounting the panel never re-submits.
      onUpdateImport({ autoConfirm: false })
      void saveAll({})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Switching questions returns the stem field to edit mode and closes region panels.
  useEffect(() => {
    setStemPreview(false)
    setStemRegionOpen(false)
    setHandwriteOpen(false)
    setHandwriteRect(null)
    setHandwriteError(null)
  }, [index])

  const subtitle = `共 ${imageList.length || 0} 张图 · ${drafts.length} 道题。核对后才写入本地错题集。`

  return h(React.Fragment, null,
  h(Modal, {
    title: '确认录入错题',
    subtitle,
    onClose: busy ? null : onClose,
    className: 'kp-import-modal',
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || solving || drafts.length === 0, onClick: () => saveAll(resolutions) },
        busy ? '正在保存…' : `确认入库（${drafts.length} 题）`)),
  },
  h('div', { className: 'kp-import-layout' },
    h(ImportImageViewer, {
      src: currentImageSrc, alt: '原题图片预览', ordinal: currentImageOrdinal, total: imageList.length,
      persistKey: currentImageKey,
      onOpenFullscreen: () => openLightbox(currentImageSrc, currentImageKey),
    },
      imageList.length > 1 ? h('div', { className: 'kp-import-image-strip' },
        imageList.map((entry, i) => h('button', {
          key: entry.ref || i, type: 'button',
          className: cx('kp-import-image-thumb', currentImage && entry.ref === currentImage.ref ? 'kp-import-image-thumb-active' : ''),
          title: entry.name || `图 ${i + 1}`,
          onClick: () => jumpToImage(entry.ref),
        }, h('img', { src: imageSrc(entry), alt: `图 ${i + 1}` }), h('span', null, `图 ${i + 1}`)))) : null),
    h('div', { className: 'kp-import-pane' },
      h('div', { className: 'kp-import-pane-head' },
        h('div', { className: 'kp-import-tabs-row' },
          drafts.length > 0 ? h('div', { className: 'kp-import-tabs', role: 'tablist', 'aria-label': '待录入题目' },
            drafts.map((draft, i) => {
              const checked = selectMode && selectedDrafts.includes(i)
              return h('div', {
                key: draft.id || i,
                className: cx(
                  'kp-import-tab',
                  !selectMode && i === index ? 'kp-import-tab-active' : '',
                  checked ? 'kp-import-tab-selected' : '',
                  pendingDelete === i ? 'kp-import-tab-pending' : '',
                ),
              },
              selectMode ? h('input', {
                type: 'checkbox', className: 'kp-checkbox', checked,
                'aria-label': `选择${labelText(draft, i)}`,
                onClick: (event) => event.stopPropagation(),
                onChange: () => toggleDraftSelected(i),
              }) : null,
              h('button', {
                type: 'button', role: 'tab', 'aria-selected': selectMode ? checked : i === index,
                className: cx('kp-linkbtn', 'kp-import-tab-label', !selectMode && i === index ? 'kp-import-tab-label-active' : ''), title: draft.sourceName || '',
                onClick: () => {
                  if (selectMode) { toggleDraftSelected(i); return }
                  setIndex(i); setDup(null); setPendingDelete(null)
                },
              }, labelText(draft, i)),
              selectMode ? null : h('button', {
                type: 'button', className: cx('kp-icon-btn kp-icon-btn-sm', pendingDelete === i ? 'kp-icon-btn-danger' : ''),
                title: pendingDelete === i ? '再点一次取消，或点下方「确认移除」' : '这道题不需要录入？点 X 后还需确认移除',
                'aria-label': '删除这道题',
                onClick: () => { setIndex(i); setDup(null); setPendingDelete((old) => (old === i ? null : i)) },
              }, h(Icon, { name: 'close', size: 12 })))
            })) : null,
          drafts.length > 0 ? h('button', {
            type: 'button', className: cx('kp-btn kp-btn-sm', selectMode ? 'kp-btn-soft' : ''), 'aria-pressed': selectMode,
            title: selectMode ? '退出多选' : '多选题目并批量移除',
            onClick: toggleSelectMode,
          }, h(Icon, { name: selectMode ? 'check' : 'trash', size: 14 }), selectMode ? '完成' : '多选') : null,
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-dashed kp-import-add', onClick: addDraft }, h(Icon, { name: 'plus', size: 14 }), '拆出另一道题')),
        selectMode && drafts.length > 0 ? h('div', { className: 'kp-import-batch-bar', role: 'group', 'aria-label': '批量移除题目' },
          h('span', { className: 'kp-import-batch-count' }, `已选 ${selectedValid.length} / ${drafts.length} 题`),
          h('button', { type: 'button', className: 'kp-linkbtn', onClick: toggleSelectAllDrafts }, allSelected ? '取消全选' : '全选'),
          h('div', { className: 'kp-row kp-row-wrap kp-import-batch-actions' },
            h('button', {
              type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', disabled: selectedValid.length === 0,
              onClick: () => { setPendingDelete(null); setPendingBatchDelete(true) },
            }, h(Icon, { name: 'trash', size: 14 }), `移除所选（${selectedValid.length}）`),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: toggleSelectMode }, '取消'))) : null,
        pendingBatchDelete && selectedValid.length > 0 ? h('div', { className: 'kp-delete-confirm', role: 'alertdialog', 'aria-label': '确认批量移除所选题目' },
          h('div', { className: 'kp-delete-confirm-text' },
            `确定不录入已选的 ${selectedValid.length} 道题吗？移除后不会再出现在录入列表。`),
          h('div', { className: 'kp-row kp-row-wrap' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', onClick: () => { const targets = selectedValid.slice(); setPendingBatchDelete(false); removeDrafts(targets) } }, '确认移除'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setPendingBatchDelete(false) }, '取消'))) : null,
        pendingDelete !== null && drafts[pendingDelete] ? h('div', { className: 'kp-delete-confirm', role: 'alertdialog', 'aria-label': '确认移除这道题' },
          h('div', { className: 'kp-delete-confirm-text' },
            `确定不录入${labelText(drafts[pendingDelete], pendingDelete)}吗？移除后不会再出现在录入列表。`),
          h('div', { className: 'kp-row kp-row-wrap' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', onClick: () => { const target = pendingDelete; setPendingDelete(null); removeDraft(target) } }, '确认移除'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setPendingDelete(null) }, '取消'))) : null),
      h('div', { className: 'kp-import-pane-body' },
        modalError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, humanError(modalError))) : null,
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
      drafts.length === 0 ? h('div', { className: 'kp-soft-empty' }, '已移除全部题目。可以点击上方「拆出另一道题」重新添加，或关闭窗口。') : h('div', { className: 'kp-form-grid' },
        h('div', { className: 'kp-field kp-field-full' },
          h('div', { className: 'kp-field-head' },
            h('span', { className: 'kp-label' }, '编辑题干', h('span', { className: 'kp-label-hint' }, '支持 Markdown / LaTeX')),
            h('div', { className: 'kp-row kp-row-wrap' },
              h('button', {
                type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || solving || !currentImageSrc,
                title: '在原图上框选题目区域，重新调用 OCR 识别并填入题干',
                onClick: () => toggleRegionPanel('stem'),
              }, h(Icon, { name: stemRegionOpen ? 'close' : 'search', size: 14 }), stemRegionOpen ? '关闭识别' : '区域识别'),
              h('button', {
                type: 'button', className: 'kp-btn kp-btn-sm', 'aria-label': stemPreview ? '返回编辑题干' : '预览题干', 'aria-pressed': stemPreview,
                title: stemPreview ? '返回编辑题干' : '按 Markdown / LaTeX 渲染查看题干效果',
                onClick: () => setStemPreview((open) => !open),
              }, h(Icon, { name: stemPreview ? 'edit' : 'eye', size: 14 }), stemPreview ? '返回编辑' : '预览'))),
          stemPreview
            ? h('div', { className: 'kp-stem-preview-body kp-stem-preview-box' }, String(current.stem || '').trim()
              ? h(RichText, { text: current.stem, onImageClick: openLightbox })
              : h('span', { className: 'kp-hint' }, '填写题干后这里会显示渲染效果。'))
            : h('textarea', { className: 'kp-input kp-textarea', rows: 4, 'aria-label': '编辑题干', value: current.stem, onChange: (e) => setField('stem', e.target.value), placeholder: '例如：解方程 $\\frac{x+2}{3}-\\frac{x-1}{2}=1$' }),
          stemRegionOpen ? renderRegionPanel('stem', '区域识别',
            '在原图上按住鼠标拖动框出题目区域，再点「识别所选区域」；识别结果会覆盖「编辑题干」，可再手动修改。',
            '按住鼠标拖动框选题目区域', '当前题目没有可用的原图，无法框选，请直接手动填写题干。') : null),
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
              onClick: () => toggleRegionPanel('wrongAnswer'),
            }, h(Icon, { name: handwriteOpen ? 'close' : 'search', size: 14 }), handwriteOpen ? '关闭识别' : '识别手写作答')),
          h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: current.wrongAnswer, onChange: (e) => setField('wrongAnswer', e.target.value), placeholder: '写下当时的错误答案或卡住的地方（可拖动右下角调整高度）' }),
          handwriteOpen ? renderRegionPanel('wrongAnswer', '识别手写作答',
            '在原图上按住鼠标拖动框出学生手写答案，再点「识别所选区域」；结果会覆盖「错误作答」，可再手动修改。',
            '按住鼠标拖动框选学生手写区域', '当前题目没有可用的原图，无法框选，请直接手动填写错误作答。') : null),
        h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '参考答案'), h('textarea', { className: 'kp-input kp-textarea kp-textarea-resizable', rows: 2, value: current.answer, onChange: (e) => setField('answer', e.target.value), placeholder: '如：x = 1（可拖动右下角调整高度）' })),
        h('div', { className: 'kp-field kp-field-full' },
          h('span', { className: 'kp-label' }, '错因（可多选）'),
          h(MistakeTypeTags, { value: mistakeTypesOf(current), onChange: (next) => patchCurrent({ mistakeTypes: next, mistakeType: next[0] || '' }) })),
        h('div', { className: 'kp-field kp-field-full' },
          h('span', { className: 'kp-label' }, '难度'),
          h(StarRating, { value: Number(current.difficulty) || 3, onChange: (n) => setField('difficulty', n) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '年级/学期'),
          h(Select, { className: 'kp-dd-full', placement: 'up', value: current.gradeTerm, ariaLabel: '年级/学期', onChange: (value) => { setField('gradeTerm', value); storeGradeTerm(value) }, options: optionsWithCurrent(GRADE_TERMS, current.gradeTerm).map((term) => ({ value: term, label: term })) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '科目'),
          h(Select, { className: 'kp-dd-full', placement: 'up', value: current.subject, ariaLabel: '科目', onChange: (value) => { setField('subject', value); storeSubject(value) }, options: optionsWithCurrent(SUBJECT_OPTIONS, current.subject).map((subject) => ({ value: subject, label: subject })) })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '筛选标签'), h('input', { className: 'kp-input', value: current.topicTags, onChange: (e) => setField('topicTags', e.target.value), placeholder: '如：#一元一次方程 #去分母' })),
        h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '放入错题集（当前题）'), h(Select, { className: 'kp-dd-full', placement: 'up', value: current.notebookId, ariaLabel: '放入错题集（当前题）', onChange: (value) => setField('notebookId', value), options: [{ value: '', label: '默认错题集' }].concat(notebooks.map((notebook) => ({ value: notebook.id, label: `${notebook.name} · ${notebook.stage}` }))) }))),
        h('div', { className: 'kp-privacy-mini' }, h(Icon, { name: 'lock', size: 13 }), '上传前请裁剪姓名、学校与班级。外部识别时，图片或文字会发送到你配置的服务端点。'))))),
  zoomOpen && (zoomTarget || currentImageSrc) ? h(ImageLightbox, {
    src: zoomTarget ? zoomTarget.src : currentImageSrc,
    persistKey: zoomTarget ? zoomTarget.key : currentImageKey,
    alt: '原题图片放大预览', onClose: closeLightbox,
  }) : null)
}

function IntakeView({ ctx, active, store }) {
  const intakeState = useStoreState(store)
  const { tab, photoError, quickText, direct, images, importState, intakeConfig, paused } = intakeState
  const [directSaving, setDirectSaving] = useState(false)
  const prefs = ctx.prefs || DEFAULT_PREFS
  const uploadLimitLabel = formatUploadLimit(uploadLimitBytes(ctx))
  const maxImages = intakeMaxImages(ctx, intakeConfig)
  const notebooks = (ctx.overview && ctx.overview.notebooks) || []

  // Intentionally no unmount cleanup here: OCR queue and preview URLs belong to
  // the workbench store and keep running while the panel is switched away.
  useEffect(() => {
    void store.loadIntakeConfig(false)
  }, [store, ctx.dataVersion])

  const handleFiles = (fileList) => store.handleFiles(fileList, {
    maxBytes: uploadLimitBytes(ctx),
    maxImages: intakeMaxImages(ctx, store.getState().intakeConfig),
  })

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
  }, [active, tab, store])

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

  const removeImage = store.removeImage
  const clearImages = store.clearImages
  const retryImage = store.retryImage
  const togglePause = store.togglePause
  const setQuickText = store.setQuickText
  const setDirect = store.setDirect
  const openConfirm = store.openConfirm

  const openConfirmFromImages = (onlyLocalId) => {
    if (!store.openConfirmFromImages(onlyLocalId)) ctx.showToast('还没有可确认的识别结果。')
  }

  const saveDirect = async () => {
    if (directSaving) return
    const draft = Object.assign({}, direct, { include: true })
    const stem = String(draft.stem || '').trim()
    if (!stem) { ctx.reportError(new Error('请先填写题干。')); return }
    setDirectSaving(true)
    try {
      const check = await api('POST', '/mistakes/check-dup', { stem, wrongAnswer: draft.wrongAnswer || undefined })
      if (check && check.duplicate) {
        // Duplicate stems still need an explicit merge/new choice; ordinary direct entries save immediately.
        openConfirm([draft], null, false)
        return
      }
      const result = await api('POST', '/mistakes', draftToMistakePayload(draft))
      store.setDirect(makeDraft({}))
      ctx.showToast(result && result.action === 'merged' ? '已合并到原题，并记录本次错答。' : '已保存到错题集。')
      ctx.refreshAll()
      ctx.navigate('notebook')
      const savedMistakeId = result && (result.mistakeId || result.id)
      if (savedMistakeId) void watchMistakeTopicLink(ctx, [savedMistakeId], { silent: Boolean(result && result.action === 'merged') })
    } catch (error) {
      ctx.reportError(error)
    } finally {
      setDirectSaving(false)
    }
  }

  const saveQuickText = () => {
    const drafts = parseQuickText(quickText)
    if (drafts.length === 0) { ctx.reportError(new Error('请先输入或粘贴题目文字。')); return }
    openConfirm(drafts, null, !prefs.confirmBeforeImport)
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
            ? '自动识别还差一步：还没有配置 OCR 访问密钥（PADDLE_OCR_TOKEN）。请在 DSH 的 OCR MCP 配置或环境变量中补上后重启。'
            : ocrHealth && ocrHealth.endpointConfigured === false
              ? '自动识别还差一步：识别服务地址（PADDLE_JOB_URL）无效。请检查 DSH 的 OCR MCP 配置后重试。'
              : ocrHealth && Number(ocrHealth.missingAllowedDirsCount) > 0
                ? '自动识别还差一步：图片暂存目录不可用。请检查 KIDPILOT_OCR_ALLOWED_DIRS 指向的目录是否存在且可写。'
                : '自动识别服务已连接，但配置不完整，暂时无法识别图片。请检查 DSH 的 OCR MCP 配置后重试。')
        : '自动识别还没有开启，图片不会自动转成文字。你仍然可以用「手动输入」或「直接录入」；如需自动识别，请在 DSH 中挂载 KidPilot OCR MCP 服务并配置 PADDLE_OCR_TOKEN。'

  return h('section', { className: 'kp-view kp-intake' },
    h('div', { className: 'kp-hero' },
      h('div', { className: 'kp-hero-copy' },
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'sparkles', size: 15 }), '批量录入，先核对再入库'),
        h('h1', { className: 'kp-hero-title' }, `${greeting}，把今天的错题一起收进来吧`),
        h('p', { className: 'kp-hero-text' }, '支持一次拖入或选择多张作业、试卷图片，自动识别拆题；确认后才写入错题集。手动输入和直接录入不需要 AI 识别。')),
      h('div', { className: 'kp-hero-stats' },
        h('div', { className: 'kp-hero-stat' }, h('span', { className: 'kp-hero-stat-label' }, '错题集'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.notebookCount == null ? '—' : overview.notebookCount))),
        h('div', { className: 'kp-hero-stat' }, h('span', { className: 'kp-hero-stat-label' }, '累计错题'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.mistakeCount == null ? '—' : overview.mistakeCount))),
        h('div', { className: 'kp-hero-stat kp-hero-stat-warm' }, h('span', { className: 'kp-hero-stat-label' }, '今日待复习'), h('strong', { className: 'kp-hero-stat-num' }, String(overview.dueCount == null ? '—' : overview.dueCount))))),
    h('div', { className: 'kp-intake-card kp-card' },
      h('div', { className: 'kp-card-head kp-card-head-stack' },
        h('div', null, h('h2', { className: 'kp-card-title-lg' }, '录入错题')),
        h('div', { className: 'kp-segmented kp-segmented-wide' },
          [{ value: 'photo', label: '图片上传' }, { value: 'text', label: '手动输入' }, { value: 'direct', label: '直接录入' }].map((option) =>
            h('button', { key: option.value, type: 'button', className: cx('kp-segmented-btn', tab === option.value ? 'kp-segmented-active' : ''), onClick: () => store.setIntakeTab(option.value) }, option.label)))),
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
          intakeConfig && !ocrHealthy ? h('a', { className: 'kp-btn kp-btn-soft', href: OCR_SETUP_DOC_URL, target: '_blank', rel: 'noopener noreferrer' }, '查看配置说明') : null,
          intakeConfig && !ocrHealthy ? h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => { void store.loadIntakeConfig(true) } }, '重新检查') : null),
        images.length > 0 ? h('div', { className: 'kp-intake-batch' },
          h('div', { className: 'kp-intake-batch-head' },
            h('div', null,
              h('strong', null, pendingCount > 0 ? `正在上传并识别 ${processedCount} / ${images.length} 张…` : `共 ${images.length} 张，已识别 ${doneItems.length} 张${errorCount > 0 ? `，${errorCount} 张失败` : ''}`),
              h('span', { className: 'kp-hint' }, doneDrafts.length > 0 ? `已拆出 ${doneDrafts.length} 道题，确认前不会写入错题集。` : '图片会自动逐张上传并调用 OCR。')),
            h('div', { className: 'kp-row kp-row-wrap' },
              (pendingCount > 0 || paused) ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: togglePause }, paused ? '继续识别' : '暂停识别') : null)),
          h('div', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-blue', style: { width: `${progressPercent}%` } })),
          h('div', { className: 'kp-intake-grid' }, images.map((item) => h('div', { key: item.localId, className: 'kp-intake-item' },
            h('div', { className: 'kp-intake-item-thumb' },
              (item.previewUrl || item.ref) ? h('img', { src: item.previewUrl || uploadUrl(item.ref), alt: item.name }) : h('div', { className: 'kp-intake-item-placeholder' }, h(Icon, { name: 'camera', size: 24 }))),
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
            h('span', null, '逐题检查题干、公式和错题集；只有点击确认后才会保存。')),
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
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '放入错题集'), h(Select, { className: 'kp-dd-full', value: direct.notebookId, ariaLabel: '放入错题集', onChange: (value) => setDirect(Object.assign({}, direct, { notebookId: value })), options: [{ value: '', label: '默认错题集' }].concat(notebooks.map((notebook) => ({ value: notebook.id, label: `${notebook.name} · ${notebook.stage}` }))) }))),
        h('div', { className: 'kp-intake-actions' }, h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: directSaving, onClick: () => { void saveDirect() } }, directSaving ? '正在保存…' : '保存到错题集 →'))) : null),
    h('div', { className: 'kp-boundary-note' }, h(Icon, { name: 'lock', size: 15 }), '数据边界：题目与学习记录保存在本地；图片添加后会自动发送到你配置的 OCR 服务端点，请先裁剪姓名、学校、班级等信息。确认前不会写入错题集。'),
    importState ? h(ImportModal, {
      importState, onUpdateImport: store.updateImport,
      image: importState.image || null, images: importState.images || [],
      autoConfirm: importState.autoConfirm === true, ctx,
      onDraftRemoved: store.onDraftRemoved,
      onClose: store.closeImport,
      onDone: (results, savedIds) => store.onImportDone(results, savedIds, ctx),
    }) : null)
}

/* ------------------------------- Notebook view ----------------------------- */

const CARD_STEM_IMAGE_RE = /!\[[^\]\n]*\]\(([^)\n]+)\)/g
const CARD_STEM_ENV_RE = /\\begin\{([A-Za-z*]+)\}[\s\S]*?\\end\{\1\}(?:\s*(?:\\qquad|\\quad|,|;|:)\s*\\begin\{([A-Za-z*]+)\}[\s\S]*?\\end\{\2\})*/g

// Card preview contract: flatten stem into ONE inline paragraph (no block children,
// no inline images) so CSS line-clamp never overlaps multi-paragraph markdown, while
// keeping simple inline KaTeX formulas. Bulky array/vertical-calculation environments
// collapse to a compact placeholder chip text. Images are returned separately.
function cardStemPreview(stem) {
  const raw = String(stem == null ? '' : stem)
  const images = []
  const withoutImages = raw.replace(CARD_STEM_IMAGE_RE, (_, srcRaw) => {
    const src = String(srcRaw || '').trim()
    if (src && !/^kp-figure:/i.test(src) && images.indexOf(src) < 0) images.push(src)
    return ' '
  })
  const withPlaceholders = withoutImages
    .replace(CARD_STEM_ENV_RE, ' ［算式］ ')
    .replace(/\$[ \t]+([^$\n]+?)[ \t]+\$/g, (_, inner) => `$${inner.trim()}$`)
  const text = withPlaceholders
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .map((line) => line.trim().replace(/^(?:#{1,6}|[-*+>])\s+/, ''))
    .filter(Boolean)
    .join(' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .replace(/^([-#*+>])/, '\\$1')
    .replace(/^(\d+)\./, '$1\\.')
  return { text, images }
}

const NOTEBOOK_FILTER_DEFAULTS = {
  q: '', gradeTerm: [], subject: [], status: [], tag: [], paperTier: [], mistakeType: [], knowledgePoint: [],
  sortBy: 'createdAt',
  createdRange: '',
}
const NOTEBOOK_CREATED_RANGE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

function notebookCreatedBounds(range) {
  if (!range) return null
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (range === '7d') start.setDate(start.getDate() - 6)
  else if (range === '30d') start.setDate(start.getDate() - 29)
  return start.getTime()
}

function knowledgePointNames(item, kpMeta) {
  const names = []
  ;(item.canonicalTopicIds || []).forEach((id) => names.push((kpMeta && kpMeta[id]) || topicShortId(id)))
  ;(item.customKnowledgePoints || []).forEach((name) => { if (name) names.push(name) })
  return names
}

function variantsOfItem(item) {
  if (!item) return []
  if (Array.isArray(item.variants) && item.variants.length > 0) return item.variants
  return item.cachedVariant ? [item.cachedVariant] : []
}

function variantPointsOf(variant) {
  const raw = variant && Array.isArray(variant.knowledgePoints) ? variant.knowledgePoints : []
  const points = []
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const name = entry.trim()
      if (name) points.push({ name, canonicalId: '' })
      continue
    }
    if (entry && typeof entry === 'object' && typeof entry.name === 'string' && entry.name.trim()) {
      points.push({ name: entry.name.trim(), canonicalId: typeof entry.canonicalId === 'string' ? entry.canonicalId.trim() : '' })
    }
  }
  return points
}

function variantPointChip(point, key) {
  if (point.canonicalId) {
    return h('span', { key, className: 'kp-tag kp-tag-canonical', title: `课标知识点 · ${point.canonicalId}` }, h(Icon, { name: 'layers', size: 11 }), point.name)
  }
  return h('span', { key, className: 'kp-tag kp-tag-custom', title: '自定义知识点（课标数据中未找到匹配）' }, point.name)
}

function NotebookView({ ctx, jumpFilter }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState(Object.assign({}, NOTEBOOK_FILTER_DEFAULTS))
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState([])
  const [localError, setLocalError] = useState(null)
  const [kpMeta, setKpMeta] = useState({})
  const [aiStarting, setAiStarting] = useState(false)
  const [variantSelected, setVariantSelected] = useState([])

  useEffect(() => {
    if (jumpFilter && jumpFilter.filter) {
      setFilters(Object.assign({}, NOTEBOOK_FILTER_DEFAULTS, jumpFilter.filter))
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

  useEffect(() => {
    const canonicalIds = Array.from(new Set(items.reduce((all, item) => all.concat(item.canonicalTopicIds || []), [])))
    if (canonicalIds.length === 0) { setKpMeta({}); return undefined }
    let cancelled = false
    const resolveAll = async () => {
      const mapping = {}
      for (let i = 0; i < canonicalIds.length; i += 30) {
        try {
          const data = await api('GET', `/curriculum/resolve?ids=${encodeURIComponent(canonicalIds.slice(i, i + 30).join(','))}`)
          ;(data.items || []).forEach((entry) => { if (entry && entry.id && entry.name) mapping[entry.id] = entry.name })
        } catch (_) { /* curriculum MCP may be unavailable; fall back to short id */ }
      }
      if (!cancelled) setKpMeta(mapping)
    }
    void resolveAll()
    return () => { cancelled = true }
  }, [items])

  const gradeTerms = Array.from(new Set(items.map((item) => item.gradeTerm).filter(Boolean))).sort()
  const subjects = Array.from(new Set(items.map((item) => String(item.subject || '').trim()).filter(Boolean)))
    .sort((a, b) => {
      const ai = SUBJECT_OPTIONS.indexOf(a)
      const bi = SUBJECT_OPTIONS.indexOf(b)
      return (ai < 0 ? SUBJECT_OPTIONS.length : ai) - (bi < 0 ? SUBJECT_OPTIONS.length : bi) || a.localeCompare(b)
    })
  const tags = Array.from(new Set(items.reduce((all, item) => all.concat(item.topicTags || []), []))).sort()
  const mistakeTypes = Array.from(new Set(items.reduce((all, item) => all.concat(mistakeTypesOf(item)), [])))
    .sort((a, b) => {
      const ai = MISTAKE_TYPES.indexOf(a)
      const bi = MISTAKE_TYPES.indexOf(b)
      return (ai < 0 ? MISTAKE_TYPES.length : ai) - (bi < 0 ? MISTAKE_TYPES.length : bi) || a.localeCompare(b)
    })
  const knowledgePoints = Array.from(new Set(items.reduce((all, item) => all.concat(knowledgePointNames(item, kpMeta)), []))).sort()
  const tierLabels = (ctx.prefs && ctx.prefs.paperTierLabels) || DEFAULT_PREFS.paperTierLabels
  const sortBy = filters.sortBy === 'updatedAt' ? 'updatedAt' : 'createdAt'
  const createdStart = notebookCreatedBounds(filters.createdRange)
  const selectedGradeTerms = filterValues(filters.gradeTerm)
  const selectedSubjects = filterValues(filters.subject)
  const selectedStatuses = filterValues(filters.status)
  const selectedTags = filterValues(filters.tag)
  const selectedTiers = filterValues(filters.paperTier)
  const selectedMistakeTypes = filterValues(filters.mistakeType)
  const selectedKnowledgePoints = filterValues(filters.knowledgePoint)
  const hasActiveFilters = Boolean(filters.q || selectedGradeTerms.length > 0 || selectedSubjects.length > 0 || selectedStatuses.length > 0 || selectedTags.length > 0 || selectedTiers.length > 0 || selectedMistakeTypes.length > 0 || selectedKnowledgePoints.length > 0 || createdStart !== null)
  const clearFilters = () => setFilters(Object.assign({}, NOTEBOOK_FILTER_DEFAULTS, { sortBy }))
  const multiFilterField = (label, selected, onChange, options) => h('div', { className: 'kp-filter-field' },
    h('span', { className: 'kp-filter-label' }, label),
    h(MultiSelect, { className: 'kp-dd-flat', value: selected, ariaLabel: label, onChange, options }))
  const singleFilterField = (label, value, onChange, options) => h('div', { className: 'kp-filter-field' },
    h('span', { className: 'kp-filter-label' }, label),
    h(Select, { className: 'kp-dd-flat', value, ariaLabel: label, onChange, options }))
  const sortMistakes = (list) => list.slice().sort((a, b) => {
    const aPrimary = String((sortBy === 'updatedAt' ? a.updatedAt : a.createdAt) || '')
    const bPrimary = String((sortBy === 'updatedAt' ? b.updatedAt : b.createdAt) || '')
    const primary = bPrimary.localeCompare(aPrimary)
    if (primary !== 0) return primary
    const aSecondary = String((sortBy === 'updatedAt' ? a.createdAt : a.updatedAt) || '')
    const bSecondary = String((sortBy === 'updatedAt' ? b.createdAt : b.updatedAt) || '')
    return bSecondary.localeCompare(aSecondary) || String(a.id).localeCompare(String(b.id))
  })
  const filtered = sortMistakes(items.filter((item) => {
    if (selectedGradeTerms.length > 0 && !selectedGradeTerms.includes(item.gradeTerm)) return false
    if (selectedSubjects.length > 0 && !selectedSubjects.includes(String(item.subject || '').trim())) return false
    if (selectedStatuses.length > 0 && !selectedStatuses.includes(item.reviewState)) return false
    if (selectedTags.length > 0 && !(item.topicTags || []).some((tag) => selectedTags.includes(tag))) return false
    if (selectedTiers.length > 0 && !selectedTiers.includes(item.paperTier)) return false
    if (selectedMistakeTypes.length > 0 && !mistakeTypesOf(item).some((type) => selectedMistakeTypes.includes(type))) return false
    if (selectedKnowledgePoints.length > 0 && !knowledgePointNames(item, kpMeta).some((name) => selectedKnowledgePoints.includes(name))) return false
    if (createdStart !== null) {
      const ts = Date.parse(String(item.createdAt))
      if (!Number.isFinite(ts) || ts < createdStart) return false
    }
    if (filters.q) {
      const haystack = [item.stem, item.shortId].join('\n').toLowerCase()
      if (!haystack.includes(filters.q.toLowerCase())) return false
    }
    return true
  }))

  const toggleSelect = (id) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((entry) => entry !== id))
      setVariantSelected(variantSelected.filter((entry) => entry !== id))
      return
    }
    setSelected(selected.concat([id]))
  }

  const toggleVariantSelect = (id) => {
    setVariantSelected((list) => list.includes(id) ? list.filter((entry) => entry !== id) : list.concat([id]))
  }

  const startExportSelection = () => {
    if (filtered.length === 0) { ctx.showToast('当前筛选结果为空，没有可导出的错题。'); return }
    setSelectMode(true)
    setSelected(filtered.map((item) => item.id))
    setVariantSelected([])
  }

  const cancelExportSelection = () => {
    setSelectMode(false)
    setSelected([])
    setVariantSelected([])
  }

  // Export only counts and sends mistakes that are currently visible under the active
  // filters: changing filters while in select mode must never include hidden cards.
  const chosenItems = filtered.filter((item) => selected.includes(item.id))
  const chosenVariants = filtered.filter((item) => variantSelected.includes(item.id) && item.cachedVariant)
  const chosenCount = chosenItems.length + chosenVariants.length

  const startAiTypeset = async () => {
    if (aiStarting) return
    if (chosenItems.length === 0 && chosenVariants.length === 0) { ctx.showToast('请先勾选需要排版的错题。'); return }
    setAiStarting(true)
    setLocalError(null)
    try {
      const body = { mistakeIds: chosenItems.map((item) => item.id) }
      if (chosenVariants.length > 0) body.variantMistakeIds = chosenVariants.map((item) => item.id)
      const data = await api('POST', '/ai/exam-typeset/runs', body)
      ctx.ai.openRun(data.run)
      if (typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
      setSelectMode(false)
      setSelected([])
      setVariantSelected([])
      ctx.showToast('AI 排版已开始，可以在运行面板里看到关键节点。')
      ctx.refreshAll()
    } catch (error) {
      setLocalError(error)
      ctx.showToast(humanError(error))
    } finally { setAiStarting(false) }
  }

  return h(React.Fragment, null,
  h('section', { className: 'kp-view' },
    h('div', { className: 'kp-page-head' },
      h('div', null,
        h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'book', size: 15 }), '错题集'),
        h('h1', { className: 'kp-page-title' }, '把每一次卡住，变成下一次会做')),
      h('div', { className: 'kp-head-actions' },
        selectMode
          ? h(React.Fragment, null,
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: aiStarting || chosenCount === 0, onClick: () => void startAiTypeset() }, h(Icon, { name: 'sparkles', size: 15 }), aiStarting ? '正在启动 AI 排版…' : `AI 排版试卷（${chosenCount} 道）`),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: cancelExportSelection }, '取消'))
          : h(React.Fragment, null,
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.navigate('intake') }, h(Icon, { name: 'plus', size: 15 }), '录入错题'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: startExportSelection }, h(Icon, { name: 'print', size: 15 }), '导出试卷')))),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-toolbar kp-card' },
      h('div', { className: 'kp-toolbar-top' },
        h('div', { className: 'kp-searchbox' },
          h(Icon, { name: 'search', size: 16 }),
          h('input', { className: 'kp-search-input', value: filters.q, onChange: (e) => setFilters(Object.assign({}, filters, { q: e.target.value })), placeholder: '搜索题目或 6 位短 ID…', 'aria-label': '搜索题目或短 ID' }),
          filters.q ? h('button', { type: 'button', className: 'kp-search-clear', onClick: () => setFilters(Object.assign({}, filters, { q: '' })), 'aria-label': '清空搜索' }, '×') : null),
        h('span', { className: 'kp-toolbar-count' }, hasActiveFilters ? `筛选出 ${filtered.length} / ${items.length} 道` : `共 ${items.length} 道错题`),
        h('button', {
          type: 'button', className: 'kp-sort-toggle',
          title: sortBy === 'createdAt' ? '当前按创建时间降序，点击切换为按修改时间降序' : '当前按修改时间降序，点击切换为按创建时间降序',
          'aria-label': sortBy === 'createdAt' ? '按创建时间降序，点击切换为修改时间降序' : '按修改时间降序，点击切换为创建时间降序',
          onClick: () => setFilters(Object.assign({}, filters, { sortBy: sortBy === 'createdAt' ? 'updatedAt' : 'createdAt' })),
        }, sortBy === 'createdAt' ? '创建时间 ↓' : '修改时间 ↓')),
      h('div', { className: 'kp-toolbar-filters' },
        multiFilterField('年级/学期', selectedGradeTerms, (value) => setFilters(Object.assign({}, filters, { gradeTerm: value })), optionsWithSelections(gradeTerms, selectedGradeTerms).map((term) => ({ value: term, label: term }))),
        multiFilterField('科目', selectedSubjects, (value) => setFilters(Object.assign({}, filters, { subject: value })), optionsWithSelections(subjects, selectedSubjects).map((subject) => ({ value: subject, label: subject }))),
        multiFilterField('状态', selectedStatuses, (value) => setFilters(Object.assign({}, filters, { status: value })), Object.keys(STATUS_META).map((key) => ({ value: key, label: STATUS_META[key].label }))),
        multiFilterField('错因', selectedMistakeTypes, (value) => setFilters(Object.assign({}, filters, { mistakeType: value })), optionsWithSelections(mistakeTypes, selectedMistakeTypes).map((type) => ({ value: type, label: mistakeTypeLabel(type) }))),
        multiFilterField('知识点', selectedKnowledgePoints, (value) => setFilters(Object.assign({}, filters, { knowledgePoint: value })), optionsWithSelections(knowledgePoints, selectedKnowledgePoints).map((name) => ({ value: name, label: name }))),
        multiFilterField('标签筛选', selectedTags, (value) => setFilters(Object.assign({}, filters, { tag: value })), optionsWithSelections(tags, selectedTags).map((tag) => ({ value: tag, label: tag }))),
        singleFilterField('创建日期', filters.createdRange || '', (value) => setFilters(Object.assign({}, filters, { createdRange: value })), NOTEBOOK_CREATED_RANGE_OPTIONS),
        hasActiveFilters ? h('button', { type: 'button', className: 'kp-linkbtn kp-filter-clear', onClick: clearFilters }, '清空筛选') : null,
        h('div', { className: 'kp-tier-row' },
          h('span', { className: 'kp-mini-label', title: '按难度自动分组：1–3 星为「基础」，4–5 星为「提高」，可手动修改' }, '难度分组'),
          h('div', { className: 'kp-chips' },
            h('button', {
              key: 'all', type: 'button', className: cx('kp-chip', selectedTiers.length === 0 ? 'kp-chip-active' : ''),
              'aria-pressed': selectedTiers.length === 0 ? 'true' : 'false',
              onClick: () => setFilters(Object.assign({}, filters, { paperTier: [] })),
            }, '全部'),
            optionsWithSelections(tierLabels, selectedTiers).map((tier) => {
              const active = selectedTiers.includes(tier)
              return h('button', {
                key: tier, type: 'button', className: cx('kp-chip', active ? 'kp-chip-active' : ''),
                'aria-pressed': active ? 'true' : 'false',
                onClick: () => setFilters(Object.assign({}, filters, {
                  paperTier: active ? selectedTiers.filter((entry) => entry !== tier) : selectedTiers.concat([tier]),
                })),
              }, tier)
            }))))),
    loading ? h('div', { className: 'kp-loading' }, '正在整理错题集…') : filtered.length === 0 ? h(EmptyState, {
      title: items.length === 0 ? '错题集还是空的' : '没有符合筛选条件的错题',
      text: items.length === 0 ? '从第一道错题开始吧。录入后可以在这里搜索、筛选、组卷和复习。' : '换一个筛选条件，或去录入一道新错题。',
      actionLabel: items.length === 0 ? '去录入第一道错题' : '录入新错题',
      onAction: () => ctx.navigate('intake'), icon: 'book',
    }) : h('div', { className: 'kp-mistake-grid' }, filtered.map((item) => {
      const isSelected = selected.includes(item.id)
      const statusMeta = STATUS_META[item.reviewState] || STATUS_META.new
      const tagsList = item.topicTags || []
      const shownTags = tagsList.slice(0, 3)
      const typesList = mistakeTypesOf(item)
      const shownTypes = typesList.slice(0, 2)
      const preview = cardStemPreview(item.stem)
      const shownImages = preview.images.slice(0, 2)
      return h('article', {
        key: item.id, className: cx('kp-mistake-card', `kp-status-${item.reviewState}`, isSelected ? 'kp-mistake-card-selected' : ''),
        onClick: () => { if (selectMode) toggleSelect(item.id); else ctx.openDetail(item.id, 'notebook') },
      },
      h('div', { className: 'kp-card-strip', 'aria-hidden': 'true' }),
      h('div', { className: 'kp-mistake-top' },
        h('div', { className: 'kp-row' },
          selectMode ? h('input', { type: 'checkbox', className: 'kp-checkbox', checked: isSelected, onClick: (event) => event.stopPropagation(), onChange: () => toggleSelect(item.id), 'aria-label': `选择 ${item.shortId}` }) : h('span', { className: 'kp-status-dot' }),
          h('span', { className: 'kp-mistake-date', title: `创建于 ${formatDate(item.createdAt, true)} · 更新于 ${formatDate(item.updatedAt, true)}` }, formatDate(item.createdAt))),
        h('div', { className: 'kp-mistake-meta' },
          h('span', { className: 'kp-mastery-mini', title: '掌握概率' }, item.masteryProb === null ? '--' : `${Math.round(item.masteryProb)}%`),
          h(CopyChip, { text: item.shortId, onCopied: (id) => ctx.showToast(`已复制短 ID：${id}`) }))),
      h('div', { className: cx('kp-mistake-stem', preview.images.length > 0 && 'kp-mistake-stem-compact') }, h(RichText, { text: preview.text || '（见题图）' })),
      preview.images.length > 0 ? h('div', { className: 'kp-mistake-thumbs' },
        shownImages.map((src, index) => h('div', { key: src, className: 'kp-mistake-thumb' },
          h('img', { src, alt: `题目插图 ${index + 1}`, loading: 'lazy' }),
          index === shownImages.length - 1 && preview.images.length > shownImages.length
            ? h('span', { className: 'kp-mistake-thumb-more' }, `+${preview.images.length - shownImages.length}`)
            : null))) : null,
      h('div', { className: 'kp-mistake-badges' },
        h('span', { className: `kp-badge kp-badge-${statusMeta.tone}` }, statusMeta.label),
        shownTypes.map((type) => h('span', { key: type, className: 'kp-badge kp-badge-amber' }, mistakeTypeLabel(type))),
        typesList.length > shownTypes.length
          ? h('span', { key: '__more_types', className: 'kp-badge kp-badge-gray', title: typesList.slice(shownTypes.length).map(mistakeTypeLabel).join('、') }, `+${typesList.length - shownTypes.length}`)
          : null,
        h('span', { className: 'kp-badge kp-badge-gray' }, item.gradeTerm || '未指定')),
      h('div', { className: 'kp-mistake-bottom' },
        selectMode && item.cachedVariant ? h('button', {
          type: 'button',
          className: cx('kp-variant-add-btn', variantSelected.includes(item.id) ? 'kp-variant-add-btn-active' : ''),
          'aria-pressed': variantSelected.includes(item.id) ? 'true' : 'false',
          onClick: (event) => { event.stopPropagation(); toggleVariantSelect(item.id) },
        }, variantSelected.includes(item.id) ? '已加入变式题' : '加入变式题') : null,
        tagsList.length > 0 ? h('div', { className: 'kp-tag-row kp-mistake-tags' },
          shownTags.map((tag) => h('span', { key: tag, className: 'kp-tag' }, `#${tag}`)),
          tagsList.length > shownTags.length ? h('span', { className: 'kp-tag kp-tag-more' }, `+${tagsList.length - shownTags.length}`) : null) : null,
        h('div', { className: 'kp-mistake-foot' },
          h(Stars, { value: item.difficulty, size: 'sm' }),
          h('div', { className: 'kp-mistake-foot-right' },
            variantsOfItem(item).length > 0 ? h('span', { className: 'kp-hint kp-variant-count' }, `${variantsOfItem(item).length} 道变式题`) : null,
            h('span', { className: 'kp-hint' }, `${item.practiceCount || 0} 次练习`)))))
    }))))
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
  const [zoomOpen, setZoomOpen] = useState(false)
  const [aiStarting, setAiStarting] = useState('')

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
      originalImageRef: detail.originalImageRef || null,
    })
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!editDraft) return
    setBusy(true)
    const needsAutoLink = (detail.canonicalTopicIds ?? []).length === 0 && (
      String(editDraft.stem || '') !== String(detail.stem || '')
      || String(editDraft.subject || '') !== String(detail.subject || '')
      || String(editDraft.gradeTerm || '') !== String(detail.gradeTerm || '')
    )
    try {
      const updated = await api('PATCH', `/mistakes/${encodeURIComponent(detail.id)}?role=${ctx.role}`, {
        stem: editDraft.stem, wrongAnswer: editDraft.wrongAnswer, answer: editDraft.answer,
        mistakeTypes: editDraft.mistakeTypes || [], subject: editDraft.subject,
        difficulty: Number(editDraft.difficulty), gradeTerm: editDraft.gradeTerm,
        paperTier: editDraft.paperTier, topicTags: parseHashTags(editDraft.topicTags),
        originalImageRef: editDraft.originalImageRef || null,
      })
      setDetail(updated)
      setEditing(false)
      ctx.showToast('错题信息已更新。')
      ctx.refreshAll()
      if (needsAutoLink) void watchMistakeTopicLink(ctx, [detail.id])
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
      setEditDraft((prev) => (prev ? Object.assign({}, prev, { originalImageRef: uploaded.ref }) : prev))
      ctx.showToast('原题图已上传，保存修改后生效。')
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

  const startDetailAiRun = async (feature, body) => {
    if (aiStarting) return
    setAiStarting(feature)
    setLocalError(null)
    try {
      await startFeatureRun(ctx, feature, body)
    } catch (error) {
      setLocalError(error)
      ctx.showToast(humanError(error))
    } finally {
      setAiStarting('')
    }
  }

  const judgeKnowledgePointsByAi = () => {
    void startDetailAiRun('topics', { mistakeId: detail.id })
  }

  const explainPrereqsByAi = () => {
    void startDetailAiRun('topic-explain', { mistakeId: detail.id })
  }

  const assessMasteryByAi = () => {
    void startDetailAiRun('mastery', { mistakeId: detail.id })
  }

  const regenerateSolutionByAi = () => {
    const hasExisting = Boolean(String(detail.answer || '').trim())
    if (hasExisting && typeof window !== 'undefined' && typeof window.confirm === 'function'
      && !window.confirm('重新生成参考答案会覆盖当前答案，确定继续吗？')) {
      return
    }
    void startDetailAiRun('solution', { mistakeId: detail.id })
  }

  if (loading && !detail) return h('section', { className: 'kp-view' }, h('div', { className: 'kp-loading' }, '正在打开错题详情…'))
  if (!detail) return h('section', { className: 'kp-view' }, h(EmptyState, { title: '没有找到这道错题', text: humanError(localError), actionLabel: '返回错题集', onAction: () => ctx.navigate('notebook'), icon: 'book' }))

  const state = detail.reviewState
  const stateMeta = STATUS_META[state] || STATUS_META.new
  const practices = (detail.practices || []).slice().sort((a, b) => b.ts.localeCompare(a.ts))
  const variantsList = variantsOfItem(detail)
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
          h('div', { className: 'kp-card-head' },
            h('h2', { className: 'kp-card-title' }, '题目'),
            canEdit && !editing ? h('div', { className: 'kp-row kp-row-wrap' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: startEdit }, h(Icon, { name: 'edit', size: 14 }), '编辑')) : null),
          editing ? h('div', { className: 'kp-form-grid' },
            h('div', { className: 'kp-field kp-field-full' },
              h('span', { className: 'kp-label' }, '原题图'),
              h('div', { className: 'kp-detail-edit-image' },
                h('input', { id: 'kp-detail-image', type: 'file', accept: 'image/*', className: 'kp-hidden-file', onChange: (event) => { void uploadImage(event.target.files); event.target.value = '' } }),
                editDraft.originalImageRef ? h('img', { className: 'kp-detail-edit-thumb', src: uploadUrl(editDraft.originalImageRef), alt: '原题图片预览' }) : null,
                h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => { const input = document.getElementById('kp-detail-image'); if (input) input.click() } }, h(Icon, { name: 'camera', size: 14 }), editDraft.originalImageRef ? '更换原题图' : '上传原题图'))),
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
            detail.originalImageRef ? h('div', { className: 'kp-detail-viewer' },
              h(ImportImageViewer, {
                src: uploadUrl(detail.originalImageRef),
                alt: '原题图片',
                ordinal: 1,
                total: 1,
                persistKey: imageRotationKeyFromRef(detail.originalImageRef),
                onOpenFullscreen: () => setZoomOpen(true),
              },
              h('div', { className: 'kp-preview-note' }, h(Icon, { name: 'lock', size: 12 }), `原题图已保存在受控目录：${detail.originalImagePath || detail.originalImageRef}`))) : null)),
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
            h('div', { className: 'kp-row kp-row-wrap' },
              canEdit ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: busy, onClick: () => openKpPicker() }, h(Icon, { name: 'layers', size: 14 }), kpPickerOpen ? '收起手动关联' : '手动关联知识点'),
                h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: Boolean(aiStarting), onClick: judgeKnowledgePointsByAi }, h(Icon, { name: 'sparkles', size: 14 }), aiStarting === 'topics' ? '正在判断…' : 'AI 判断知识点')) : null,
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: Boolean(aiStarting), onClick: explainPrereqsByAi }, h(Icon, { name: 'bulb', size: 14 }), aiStarting === 'topic-explain' ? '正在讲解…' : 'AI 讲解先修'))),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `直接关联知识点（${directTopicIds.length}）`),
            directTopicIds.length > 0 ? topicTagChips(directTopicIds, 'kp-tag-topic') : null),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `先修知识点（${prereqTopicIds.length}）`),
            prereqTopicIds.length > 0 ? topicTagChips(prereqTopicIds, 'kp-tag-prereq') : null),
          h('div', { className: 'kp-kp-section' },
            h('div', { className: 'kp-mini-label' }, `自定义知识点（${customPointList.length}）`),
            customPointList.length > 0 ? h('div', { className: 'kp-tag-row kp-tag-row-lg' },
              customPointList.map((point) => h('span', { key: point, className: 'kp-tag kp-tag-lg kp-tag-custom' }, point))) : null),
          kpPickerOpen && canEdit ? h('div', { className: 'kp-kp-picker', id: 'kp-kp-picker' },
            h('div', { className: 'kp-kp-picker-head' },
              h('strong', null, '手动关联知识点'),
              h('span', { className: 'kp-hint' }, '在课标知识点库里搜索：勾选左侧勾选框加入「直接关联知识点」，点右侧「设为先修」加入「先修知识点」，同一条可以两边都选。勾选结果会实时显示在上面的三个分类里，点「保存知识点」后生效。')),
            h('div', { className: 'kp-kp-filter-row' },
              h('input', { className: 'kp-input', value: kpQuery, placeholder: '搜索知识点，例如：一元一次方程、分数乘法…', onChange: (e) => setKpQuery(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void searchCurriculumTopics() } } }),
              h(Select, { className: 'kp-kp-filter-dd', value: kpSubject, ariaLabel: '科目', onChange: (value) => { setKpSubject(value); void searchCurriculumTopics({ subject: value }) }, options: CURRICULUM_SUBJECT_OPTIONS.map((option) => ({ value: option.value, label: option.label })) }),
              h(Select, { className: 'kp-kp-filter-dd', value: kpGrade, ariaLabel: '年级', onChange: (value) => { setKpGrade(value); void searchCurriculumTopics({ grade: value }) }, options: gradeOptions.map((option) => ({ value: option.value, label: option.label })) }),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: kpSearching, onClick: () => void searchCurriculumTopics() }, kpSearching ? '搜索中…' : '搜索')),
            kpSearchError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), kpSearchError) : null,
            h('div', { className: 'kp-kp-results' },
              kpSearching && kpResults.length === 0 ? h('div', { className: 'kp-hint' }, '正在加载知识点…')
                : kpResults.length === 0 ? h('div', { className: 'kp-soft-empty' }, '没有找到匹配的知识点。可以换个关键词，或把它写成下面的自定义知识点。')
                  : h(React.Fragment, null,
                    h('div', { className: 'kp-kp-results-meta' }, kpLoosened
                      ? `没有找到完整短语的精确匹配，已按关键词「${kpLoosened}」为你找到 ${kpTotal} 个相关知识点。`
                      : `共 ${kpTotal} 个匹配。`),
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
              customDraft.length > 0
                ? h('div', { className: 'kp-tag-row kp-tag-row-lg' },
                  customDraft.map((point) => h('span', { key: point, className: 'kp-tag kp-tag-lg kp-tag-custom' }, point,
                    h('button', { type: 'button', className: 'kp-tag-remove', onClick: () => setCustomDraft(customDraft.filter((entry) => entry !== point)), 'aria-label': `移除 ${point}` }, '×')))) : null),
            h('div', { className: 'kp-row kp-row-wrap kp-kp-picker-actions' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy || kpSearching, onClick: () => void saveKpPicker() }, busy ? '保存中…' : `保存知识点（已选 ${kpSelected.length + customDraft.length + kpPrereqSelected.length}）`),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setKpPickerOpen(false) }, '取消'))) : null,
          canonicalTopicIds.length > 0 || (detail.prerequisiteIds || []).length > 0 ? h('details', { className: 'kp-advanced kp-trace-details' },
            h('summary', null, '查看规范 ID'),
            h('div', { className: 'kp-trace-grid' },
              h('div', null, h('div', { className: 'kp-mini-label' }, '直接关联知识点规范 ID'), canonicalTopicIds.map((id) => h('code', { key: id, className: 'kp-code-block' }, id))),
              h('div', null, h('div', { className: 'kp-mini-label' }, '先修知识点规范 ID'), (detail.prerequisiteIds || []).map((id) => h('code', { key: id, className: 'kp-code-block' }, id))))) : null),
        h('div', { className: 'kp-card kp-detail-card kp-info-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '试题信息')),
          h('div', { className: 'kp-info-grid' },
            h('div', null, h('div', { className: 'kp-mini-label' }, '错题集'), h('div', { className: 'kp-info-value' }, detail.notebook ? detail.notebook.name : '未分类')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '科目'), h('div', { className: 'kp-info-value' }, detail.subject || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '年级 / 学期'), h('div', { className: 'kp-info-value' }, detail.gradeTerm || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '难度分组'), h('div', { className: 'kp-info-value' }, detail.paperTier || '未指定')),
            h('div', null, h('div', { className: 'kp-mini-label' }, '创建日期'), h('div', { className: 'kp-info-value' }, formatDate(detail.createdAt))),
            h('div', null, h('div', { className: 'kp-mini-label' }, '最近更新'), h('div', { className: 'kp-info-value' }, formatDate(detail.updatedAt, true)))),
          h('div', { className: 'kp-info-tags' },
            h('div', { className: 'kp-mini-label kp-tags-label' }, '筛选标签',
              h('span', { className: 'kp-help-wrap kp-title-help' },
                h('span', { className: 'kp-help-dot', tabIndex: 0, role: 'img', 'aria-label': '查看筛选标签说明' }, '?'),
                h('span', { className: 'kp-help-tip kp-help-tip-left', role: 'tooltip' },
                  h('span', null, '方便在错题集中筛选本题。')))),
            (detail.topicTags || []).length > 0
              ? h('div', { className: 'kp-tag-row' }, detail.topicTags.map((tag) => h('span', { key: tag, className: 'kp-tag kp-tag-hash' }, `#${tag}`, canEdit ? h('button', { type: 'button', className: 'kp-tag-remove', disabled: busy, onClick: () => void removeTag(tag), 'aria-label': `移除 ${tag}` }, '×') : null)))
              : null,
            canEdit ? h('div', { className: 'kp-tag-add-row kp-tag-add-row-tight' },
              h('input', { className: 'kp-input', value: tagInput, onChange: (e) => setTagInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void addTag() } }, placeholder: '输入标签后按回车添加，例如：乘法应用题' }),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || !tagInput.trim(), onClick: () => void addTag() }, '添加')) : null)),
        h('div', { className: 'kp-card kp-detail-card kp-answer-card' },
          h('div', { className: 'kp-card-head' },
            h('h2', { className: 'kp-card-title' }, '参考答案'),
            h('div', { className: 'kp-row kp-row-wrap' },
              h('span', { className: 'kp-badge kp-badge-gray' }, '仅供参考'),
              canEdit ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: Boolean(aiStarting), title: '调用当前 DSH 配置的模型重新生成参考答案与解析', onClick: regenerateSolutionByAi }, h(Icon, { name: 'bulb', size: 14 }), aiStarting === 'solution' ? '正在重新生成…' : '重新生成解答') : null)),
          h('div', { className: 'kp-answer-content' },
            h('div', { className: 'kp-answer-block' }, h('div', { className: 'kp-mini-label' }, '答案'), h('div', { className: 'kp-answer-text' }, detail.answer ? h(RichText, { text: detail.answer }) : '还没有录入参考答案。'))))),
      h('div', { className: 'kp-detail-side' },
        h('div', { className: 'kp-card kp-detail-card kp-variants-card' },
          h('div', { className: 'kp-card-head' },
            h('h2', { className: 'kp-card-title' }, `变式题（${variantsList.length}）`),
            variantsList.length > 0 ? h('span', { className: 'kp-hint' }, '举一反三AI生成') : null),
          variantsList.length === 0
            ? h('div', { className: 'kp-soft-empty' }, '还没有变式题，点右上角「举一反三」生成一道。')
            : h('div', { className: 'kp-variant-list' },
              variantsList.map((variant, index) => h('div', { key: variant.runId || `${variant.stem}-${index}`, className: 'kp-variant-list-item' },
                h('div', { className: 'kp-variant-list-head' },
                  h(Stars, { value: variant.difficulty || detail.difficulty, size: 'sm' }),
                  variant.createdAt ? h('span', { className: 'kp-hint' }, formatDate(variant.createdAt)) : null),
                (variant.knowledgePoints || []).length > 0 ? h('div', { className: 'kp-variant-list-points' },
                  h('span', { className: 'kp-mini-label' }, '知识点'),
                  variantPointsOf(variant).slice(0, 3).map((point, pointIndex) => variantPointChip(point, `${point.canonicalId || 'custom'}-${point.name}-${pointIndex}`))) : null,
                h('div', { className: 'kp-variant-list-stem' }, h(RichText, { text: variant.stem })),
                h('div', { className: 'kp-variant-list-actions' },
                  h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: () => ctx.openVariant(Object.assign({}, detail, { selectedVariant: variant })) }, h(Icon, { name: 'sparkles', size: 13 }), '做这道题')))))),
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
          h('div', { className: 'kp-row kp-row-wrap kp-mt' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', disabled: Boolean(aiStarting), onClick: assessMasteryByAi }, h(Icon, { name: 'chart', size: 14 }), aiStarting === 'mastery' ? '正在评估…' : 'AI 评估掌握度')),
          h('div', { className: 'kp-manual-record' },
            h('div', { className: 'kp-manual-record-label' }, '又重新做了一遍？'),
            h('div', { className: 'kp-row kp-row-wrap' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy, onClick: () => void recordManual('correct') }, '记一次做对'),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void recordManual('wrong') }, '记一次做错')))),
        h('div', { className: 'kp-card kp-wrong-card' },
          h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '错误解答与错因'),
            mistakeTypesOf(detail).map((type) => h('span', { key: type, className: 'kp-badge kp-badge-amber' }, mistakeTypeLabel(type)))),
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
                practice.examId ? h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => ctx.openExam(practice.examId) }, '查看来源试卷 →') : null))))))),
    zoomOpen && detail.originalImageRef ? h(ImageLightbox, { src: uploadUrl(detail.originalImageRef), alt: '原题图片放大预览', persistKey: imageRotationKeyFromRef(detail.originalImageRef), onClose: () => setZoomOpen(false) }) : null)
}

/* ------------------------------ Variant drawer ----------------------------- */

function VariantDrawer({ ctx, item, onClose }) {
  const selectedVariant = item.selectedVariant || null
  const savedDraft = selectedVariant ? null : readVariantDraft(item.id)
  const initialCached = selectedVariant || item.cachedVariant || null
  const [fullItem, setFullItem] = useState(item)
  const [loading, setLoading] = useState(true)
  const [difficulty, setDifficulty] = useState(savedDraft && savedDraft.difficulty ? savedDraft.difficulty : (initialCached && initialCached.difficulty ? initialCached.difficulty : (item.difficulty || 3)))
  const [variantStem, setVariantStem] = useState(savedDraft && savedDraft.variantStem ? savedDraft.variantStem : (initialCached ? initialCached.stem || '' : ''))
  const [variantAnswer, setVariantAnswer] = useState(savedDraft && savedDraft.variantAnswer ? savedDraft.variantAnswer : (initialCached ? initialCached.answer || '' : ''))
  const [variantSolution, setVariantSolution] = useState(savedDraft && savedDraft.variantSolution ? savedDraft.variantSolution : (initialCached && initialCached.solution ? initialCached.solution : ''))
  const [myAnswer, setMyAnswer] = useState('')
  const [result, setResult] = useState('')
  const [gradingSource, setGradingSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [gradeReason, setGradeReason] = useState('')
  const [judging, setJudging] = useState(false)
  const [mode, setMode] = useState(initialCached ? 'practice' : 'setup')
  const [startBusy, setStartBusy] = useState(false)
  const [parentVerdict, setParentVerdict] = useState('')
  const [aiVerdict, setAiVerdict] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const detail = await api('GET', `/mistakes/${encodeURIComponent(item.id)}?role=parent`)
        if (cancelled) return
        setFullItem(detail)
        const activeVariant = selectedVariant || detail.cachedVariant
        if (activeVariant && !savedDraft) {
          setVariantStem(activeVariant.stem || '')
          setVariantAnswer(activeVariant.answer || '')
          setVariantSolution(activeVariant.solution || '')
        }
      } catch (error) { if (!cancelled) setLocalError(error) } finally { if (!cancelled) setLoading(false) }
    }
    void load()
    return () => { cancelled = true }
  }, [item.id, selectedVariant && selectedVariant.runId])

  useEffect(() => {
    if (!loading) {
      writeVariantDraft(item.id, { difficulty, variantStem, variantAnswer, variantSolution })
    }
  }, [item.id, difficulty, variantStem, variantAnswer, variantSolution, loading])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const resetJudgement = () => { setResult(''); setGradingSource(''); setGradeReason(''); setParentVerdict(''); setAiVerdict('') }

  const startAi = async () => {
    if (startBusy) return
    setStartBusy(true)
    setLocalError(null)
    try {
      await startVariantRun(ctx, item.id, difficulty)
      if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      onClose()
    } catch (error) {
      setLocalError(error)
      ctx.showToast(humanError(error))
    } finally { setStartBusy(false) }
  }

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
      setAiVerdict(verdict === 'correct' ? 'correct' : verdict === 'partial' ? 'partial' : 'wrong')
      setResult(verdict === 'correct' ? 'correct' : 'wrong')
      setGradingSource('llm_inferred')
      setGradeReason(graded && graded.reason ? String(graded.reason) : '')
      ctx.showToast(verdict === 'correct' ? 'AI 判定：答案正确，记为做对。' : verdict === 'partial' ? 'AI 判定：部分正确，按做错记录。' : 'AI 判定：答案有误，记为做错。')
    } catch (error) { setLocalError(error) } finally { setJudging(false) }
  }

  const markByParent = (value) => {
    setParentVerdict(value)
    setAiVerdict('')
    setResult(value === 'correct' ? 'correct' : 'wrong')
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

  const cached = selectedVariant || (fullItem && fullItem.cachedVariant) || initialCached || null
  const sourceItem = fullItem || item
  const shortId = sourceItem.shortId || item.shortId || ''
  const practiceCount = Array.isArray(sourceItem.practices) ? sourceItem.practices.length : 0
  const points = variantPointsOf(cached)
  const partial = parentVerdict === 'partial' || aiVerdict === 'partial'

  return h(DrawerPortal, null,
    h('div', {
      className: 'kp-ai-drawer-backdrop kp-ai-drawer-backdrop-open kp-variant-backdrop', role: 'presentation',
      onMouseDown: (event) => { if (event && event.target === event.currentTarget) onClose() },
    },
    h('div', {
      id: 'kp-variant-drawer', className: 'kp-ai-drawer kp-ai-drawer-open kp-variant-drawer',
      role: 'dialog', 'aria-modal': 'true', 'aria-label': '举一反三',
    },
    h('div', { className: 'kp-ai-drawer-head' },
      h('div', { className: 'kp-ai-drawer-head-top' },
        h('div', { className: 'kp-ai-drawer-head-left' },
          h('span', { className: 'kp-ai-drawer-eyebrow' }, h(Icon, { name: 'sparkles', size: 13 }), '举一反三')),
        h('button', { type: 'button', className: 'kp-icon-btn kp-ai-collapse-btn', onClick: onClose, title: '收起举一反三', 'aria-label': '收起举一反三' }, h(Icon, { name: 'close', size: 18 }))),
      h('div', { className: 'kp-ai-drawer-title-row' },
        h('h2', { className: 'kp-ai-drawer-title' }, mode === 'setup' ? '举一反三' : '做这道变式题')),
      h('p', { className: 'kp-ai-drawer-sub' }, mode === 'setup'
        ? `${shortId} · 换个数、换个情境，看看是不是真的会了`
        : `来源：${shortId} · 第 ${practiceCount + 1} 次练习`)),
    h('div', { className: 'kp-ai-drawer-body kp-variant-body' },
      localError ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, humanError(localError))) : null,
      loading ? h('div', { className: 'kp-loading' }, '正在读取题目信息…') : mode === 'setup' ? h(React.Fragment, null,
        h('div', { className: 'kp-variant-origin' },
          h('div', { className: 'kp-mini-label' }, '原题'),
          h('div', { className: 'kp-variant-origin-stem' }, h(RichText, { text: sourceItem.stem || '' })),
          h('div', { className: 'kp-tag-row' }, (sourceItem.topicTags || []).map((tag) => h('span', { key: tag, className: 'kp-tag' }, tag)))),
        h('div', { className: 'kp-variant-setup' },
          h('div', { className: 'kp-mini-label' }, '变式难度'),
          h('div', { className: 'kp-variant-stars-row', role: 'group', 'aria-label': '变式题难度' },
            [1, 2, 3, 4, 5].map((n) => h('button', {
              key: n, type: 'button',
              className: cx('kp-variant-star-btn', Number(difficulty) === n ? 'kp-variant-star-btn-active' : ''),
              'aria-label': `变式题难度 ${n} 星`, 'aria-pressed': Number(difficulty) === n ? 'true' : 'false',
              onClick: () => setDifficulty(n),
            }, variantStarsText(n)))),
          h('p', { className: 'kp-hint' }, '与原题同一知识点，难度越接近越稳'),
          h('div', { className: 'kp-variant-setup-actions' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: startBusy, onClick: () => void startAi() }, h(Icon, { name: 'sparkles', size: 15 }), startBusy ? '正在启动出题…' : '让 AI 出题'),
            h('button', { type: 'button', className: 'kp-btn', disabled: startBusy, onClick: () => { setVariantStem(''); setVariantAnswer(''); setVariantSolution(''); resetJudgement(); setMode('manual') } }, '自己输入变式题'),
            cached ? h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => setMode('practice') }, '返回做这道题') : null))) : h(React.Fragment, null,
        cached ? h('div', { className: 'kp-variant-practice-head' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setMode('setup') }, '换一道')) : null,
        mode === 'manual' ? h('div', { className: 'kp-form-grid' },
          h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '变式题题干'), h('textarea', { className: 'kp-input kp-textarea', rows: 3, 'aria-label': '变式题题干', value: variantStem, onChange: (e) => { setVariantStem(e.target.value); resetJudgement() }, placeholder: '自己输入变式题题干…' })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '参考答案（选填）'), h('input', { className: 'kp-input', 'aria-label': '变式题参考答案', value: variantAnswer, onChange: (e) => { setVariantAnswer(e.target.value); resetJudgement() } })),
          h('label', { className: 'kp-field' }, h('span', { className: 'kp-label' }, '解析（可选）'), h('input', { className: 'kp-input', 'aria-label': '解析', value: variantSolution, onChange: (e) => setVariantSolution(e.target.value) })))
          : h('div', { className: 'kp-variant-stem-box' },
            h('div', { className: 'kp-variant-meta-row' },
              cached && cached.difficulty ? h('span', { className: 'kp-ai-variant-stars', 'aria-label': `${cached.difficulty} 星难度` }, variantStarsText(cached.difficulty)) : null,
              points.map((point, pointIndex) => variantPointChip(point, `${point.canonicalId || 'custom'}-${point.name}-${pointIndex}`))),
            h(RichText, { text: variantStem })),
        mode === 'manual' ? null : h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '参考答案（选填，只交给 AI 作辅助参考）'), h('input', { className: 'kp-input', 'aria-label': '参考答案（选填）', value: variantAnswer, onChange: (e) => { setVariantAnswer(e.target.value); resetJudgement() }, placeholder: '只交给 AI 作辅助参考' })),
        h('label', { className: 'kp-field kp-field-full' }, h('span', { className: 'kp-label' }, '我的答案'), h('textarea', { className: 'kp-input kp-textarea', rows: 3, 'aria-label': '我的答案', value: myAnswer, onChange: (e) => { setMyAnswer(e.target.value); resetJudgement() }, placeholder: '写下你的答案或关键步骤…' })),
        h('div', { className: 'kp-variant-judge-row' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || judging, onClick: () => void aiJudge() }, judging ? 'AI 判定中…' : 'AI 判定')),
        h('div', { className: 'kp-variant-parent-row' },
          h('span', { className: 'kp-hint' }, 'AI 不可用时，可由家长人工判定：'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: judging, onClick: () => markByParent('correct') }, '做对'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: judging, onClick: () => markByParent('partial') }, '部分正确'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: judging, onClick: () => markByParent('wrong') }, '做错')),
        result ? h('div', { className: cx('kp-variant-result-bar', result === 'correct' ? 'kp-variant-result-correct' : partial ? 'kp-variant-result-partial' : 'kp-variant-result-wrong'), role: 'status' },
          h('div', { className: 'kp-variant-result-head' },
            h('span', { className: `kp-badge ${gradingSource === 'llm_inferred' ? 'kp-badge-blue' : 'kp-badge-amber'}` }, gradingSource === 'llm_inferred' ? 'AI 判定' : '家长判定'),
            h('strong', null, result === 'correct'
              ? (gradingSource === 'llm_inferred' ? 'AI 判定：答案正确' : '家长判定：做对')
              : partial
                ? (gradingSource === 'llm_inferred' ? 'AI 判定：部分正确，按做错记录' : '家长判定：部分正确，按做错记录')
                : (gradingSource === 'llm_inferred' ? 'AI 判定：答案有误' : '家长判定：做错'))),
          h('div', { className: 'kp-variant-result-reason' }, gradingSource === 'llm_inferred'
            ? (gradeReason ? `理由：${gradeReason}` : 'AI 结合题目判断，参考答案仅作辅助参考。')
            : '由家长人工判定，请留意复核。')) : null)),
    h('div', { className: 'kp-ai-drawer-footer' },
      h('span', { className: 'kp-ai-footer-hint' }, mode === 'setup' ? '生成过程可收起，任务在后台继续' : (result ? '保存后会更新掌握度与复习计划' : '先完成判定，再保存这次练习')),
      h('div', { className: 'kp-ai-footer-actions' },
        mode === 'setup'
          ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: onClose }, '取消')
          : h(React.Fragment, null,
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: onClose }, '取消'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: busy || judging || !result, onClick: () => void save() }, busy ? '保存中…' : '保存这次练习')))))))
}

/* --------------------------------- Review view ----------------------------- */

const SR_TASK_LABEL = { diagnose: '摸底', practice: '练习', 'mistake-fix': '错题回炉', check: '复测' }
const SR_TIER_LABEL = { focus: '今日主攻', core: '必做', bonus: '加餐' }
const SR_PLAN_KIND_LABEL = { midterm: '期中复习', final: '期末复习', custom: '专项训练', daily: '日常巩固' }
const SR_PLAN_STATUS_LABEL = { generating: '生成中', active: '进行中', completed: '已完成', archived: '已归档' }
const TEXTBOOK_LOCAL_STATUS_LABEL = { ready: '已缓存 Markdown', pdf_only: '已有 PDF，待 OCR', missing: '暂未找到', invalid: '本地文件校验失败' }
const SR_MATERIAL_KIND_LABEL = { supplement: '教辅材料', handout: '讲义/复习提纲', exam: '试卷', worksheet: '作业/专项练习', notes: '课本/笔记', other: '其他' }
const SR_TOPIC_STATE_LABEL = { not_started: '未开始', learning: '学习中', consolidating: '巩固中', mastered: '已掌握' }
const SR_REF_LABEL = { material: '教辅材料 / 材料', bank: '课标题库', mistake: '你的错题' }
const SR_CODE_LABEL = {
  diagnose: '先摸底', practice: '练习', mistake_fix: '错题回炉', check: '隔日复测',
  material_required: '必做材料题', material: '材料题', mistake: '错题回炉', bank: '课标题库',
}
const SR_SUBJECTS = ['数学', '语文', '英语', '道德与法治']
const SR_PRIMARY_SUBJECTS = ['数学', '语文', '英语']
const SR_EXTRA_SUBJECTS = SR_SUBJECTS.filter((subject) => SR_PRIMARY_SUBJECTS.indexOf(subject) < 0)
const SR_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
const SR_WEEKDAY_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const SR_WEEK_PILL_ORDER = [1, 2, 3, 4, 5, 6, 0]
const SR_KIND_LABEL = { midterm: '期中复习', final: '期末复习', daily: '日常巩固', custom: '专项训练' }
const SR_KIND_SUB = { midterm: '自动选中上半部分单元', final: '自动选中全部单元', daily: '不自动选单元，每天练一点' }
const SR_AUTONOMY_LABEL = { auto: '自动安排', together: '一起商量', solo: '孩子自己安排' }
const SR_MAX_PLAN_DAYS = 60
const SR_MAX_DAILY_TASKS = 100
const SR_MAX_DAILY_MINUTES = 120

function srTodayKey() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function srReviewDefaultEndKey(baseKey) {
  const base = baseKey || srTodayKey()
  const d = srParseDateKey(base)
  const year = d.getFullYear()
  const termEnd = d.getMonth() + 1 <= 6 ? `${year}-06-30` : `${year + 1}-01-31`
  const maxEnd = srAddDays(base, SR_MAX_PLAN_DAYS - 1)
  return termEnd > maxEnd ? maxEnd : termEnd
}

/** Auto-select review units for a type: daily none, midterm first half, final all. */
function srUnitsForKindSelection(kind, units) {
  const list = Array.isArray(units) ? units : []
  if (kind === 'final') return list.map((unit) => unit.chapterId)
  if (kind === 'midterm') return list.slice(0, Math.ceil(list.length / 2)).map((unit) => unit.chapterId)
  return []
}

function srParseDateKey(key) {
  const parts = String(key || '').split('-').map(Number)
  return new Date(parts[0] || 1970, (parts[1] || 1) - 1, parts[2] || 1)
}

function srKeyOfDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function srAddDays(key, days) {
  const d = srParseDateKey(key)
  d.setDate(d.getDate() + days)
  return srKeyOfDate(d)
}

function srDiffDays(fromKey, toKey) {
  return Math.round((srParseDateKey(toKey).getTime() - srParseDateKey(fromKey).getTime()) / 86400000)
}

function srDiffInclusive(startKey, endKey) {
  if (!startKey || !endKey || startKey > endKey) return 0
  return srDiffDays(startKey, endKey) + 1
}

function srRangeDays(startKey, endKey) {
  const days = []
  if (!startKey || !endKey || startKey > endKey) return days
  let cur = startKey
  let guard = 0
  while (cur <= endKey && guard < 400) {
    days.push(cur)
    cur = srAddDays(cur, 1)
    guard += 1
  }
  return days
}

function srShortDate(dateKey) {
  const parts = String(dateKey || '').split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ''
  return `${parts[1]}月${parts[2]}日`
}

function srWeekday(dateKey) {
  return SR_WEEKDAY_FULL[srWeekdayNum(dateKey)] || ''
}

function srWeekdayNum(dateKey) {
  return srParseDateKey(dateKey).getDay()
}

function srDateLabel(dateKey) {
  if (!dateKey) return ''
  const wd = srWeekday(dateKey)
  return `${srShortDate(dateKey)}${wd ? ` ${wd}` : ''}`
}

function srFmtRange(startKey, endKey) {
  if (!startKey || !endKey) return '日期未定'
  return `${srShortDate(startKey)} – ${srShortDate(endKey)}`
}

function srRestText(skipWeekdays) {
  const list = Array.isArray(skipWeekdays) ? skipWeekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : []
  if (list.length === 0) return '每天都做'
  if (list.length >= 7) return '全周休息'
  const sorted = list.slice().sort((a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b))
  return `${sorted.map((d) => SR_WEEKDAY_FULL[d]).join('、')}休息`
}

function srShortGrade(gradeTerm) {
  return String(gradeTerm || '三年级上').replace(/[上下]$/, '')
}

/** Attach a newly started background AI run to the collapsed top-right Agent indicator. */
async function srTrackAgentRun(ctx, runId) {
  if (!runId) return
  try {
    const data = await api('GET', `/ai/runs/${encodeURIComponent(runId)}`)
    const run = data && data.run
    if (!run) return
    if (ctx && ctx.ai && typeof ctx.ai.openRun === 'function') {
      ctx.ai.openRun(run)
      if (typeof ctx.ai.collapse === 'function') ctx.ai.collapse()
    } else if (ctx && typeof ctx.openAiTask === 'function') {
      ctx.openAiTask(run)
    }
  } catch {
    // Tracking is best-effort; the run remains visible in the Agent hub and review polling.
  }
}

/** Count selected topics by review status and available bank questions. */
function srUnreviewedStats(topics) {
  let caveatedTopics = 0
  let caveatedQuestions = 0
  let curatedQuestions = 0
  for (const topic of topics || []) {
    if (!topic) continue
    const count = Math.max(0, Number(topic.questionCount) || 0)
    if (topic.caveat) {
      caveatedTopics += 1
      caveatedQuestions += count
    } else {
      curatedQuestions += count
    }
  }
  return { caveatedTopics, caveatedQuestions, curatedQuestions, totalQuestions: curatedQuestions + caveatedQuestions }
}

function srSelectedUnitsStats(unitLists, selectedUnits, subjects) {
  const topics = []
  for (const subject of subjects || []) {
    const units = (unitLists && unitLists[subject]) || []
    const chosen = (selectedUnits && selectedUnits[subject]) || []
    for (const unit of units) {
      if (chosen.indexOf(unit.chapterId) < 0) continue
      for (const topic of unit.topics || []) topics.push(topic)
    }
  }
  return srUnreviewedStats(topics)
}

function srUnitsStats(units, chapterIds) {
  const chosen = chapterIds || []
  const topics = []
  for (const unit of units || []) {
    if (chosen.indexOf(unit.chapterId) < 0) continue
    for (const topic of unit.topics || []) topics.push(topic)
  }
  return srUnreviewedStats(topics)
}

/** Parent confirmation for bank questions whose catalog alignment is not reviewed yet. */
function RevUnreviewedConsent({ stats, checked, onChange, isParent }) {
  const caveated = Number((stats && stats.caveatedTopics) || 0)
  if (caveated <= 0) return null
  const total = Number((stats && stats.totalQuestions) || 0)
  const curated = Number((stats && stats.curatedQuestions) || 0)
  const detail = total > 0
    ? `待复核知识点默认不出题：不勾选时可用题库题约 ${curated} 道，勾选后约 ${total} 道。`
    : '待复核知识点默认不出题；当前目录未提供题量，可勾选后再排题。'
  return h('div', { className: 'kp-note kp-note-amber kp-rev-consent' },
    h('div', { className: 'kp-note-left' },
      h(Icon, { name: 'info', size: 15 }),
      h('div', null,
        isParent
          ? h('label', { className: 'kp-rev-consent-check' },
            h('input', {
              type: 'checkbox', checked: Boolean(checked),
              'aria-label': '允许使用待复核知识点的题库题',
              onChange: (event) => onChange(Boolean(event && event.target ? event.target.checked : !checked)),
            }),
            h('span', null, `允许使用待复核知识点的题库题（${caveated} 个）`))
          : h('strong', null, `${caveated} 个待复核知识点需要家长确认后才能出题`),
        h('span', { className: 'kp-sub', style: { display: 'block', marginTop: '3px' } }, detail))))
}

/** Delete active plans first, then active term progresses, returning counts for toast text. */
async function revDeleteCycleData(progresses, plans) {
  const activePlans = (plans || []).filter((p) => p && (p.status === 'active' || p.status === 'generating'))
  const activeProgresses = (progresses || []).filter((p) => p && p.status === 'active')
  for (const plan of activePlans) await api('DELETE', `/review/plans/${encodeURIComponent(plan.id)}`)
  for (const progress of activeProgresses) await api('DELETE', `/review/progress/${encodeURIComponent(progress.id)}`)
  return { plans: activePlans.length, progresses: activeProgresses.length }
}

function srGradeQuery(gradeTerm) {
  const text = String(gradeTerm || '').trim()
  const match = /(\d+|[一二三四五六七八九])\s*年级/.exec(text)
  const chinese = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  const grade = match ? (chinese[match[1]] || Number(match[1])) : 3
  const term = /下/.test(text) ? 2 : 1
  return { grade, term }
}

function srOutlineBooks(data) {
  return data && Array.isArray(data.books) ? data.books.filter(Boolean) : []
}

function srUnitsFromBook(book) {
  if (!book || !Array.isArray(book.nodes)) return []
  return book.nodes.map((node, index) => {
    const pageStart = typeof node.page_start === 'number' ? node.page_start : undefined
    const pageEnd = typeof node.page_end === 'number' ? node.page_end : undefined
    const pageCount = pageStart !== undefined && pageEnd !== undefined && pageEnd >= pageStart
      ? pageEnd - pageStart + 1
      : pageStart
    return {
      chapterId: String(node.chapter_id || `unit_${index + 1}`),
      title: String(node.title || `单元 ${index + 1}`),
      order: index,
      ...(pageCount !== undefined ? { pageCount } : {}),
      questionCount: Array.isArray(node.topics) ? node.topics.reduce((sum, t) => sum + (Number(t.question_count) || 0), 0) : 0,
      topics: Array.isArray(node.topics)
        ? node.topics.filter((t) => t && t.id && !t.unresolved).map((t) => ({
          id: String(t.id),
          name: String(t.name || t.id),
          ...(Number(t.question_count) > 0 ? { questionCount: Number(t.question_count) } : {}),
          ...(t.alignment && t.alignment.review_status && t.alignment.review_status !== 'curated' ? { caveat: String(t.alignment.review_status) } : {}),
        }))
        : [],
    }
  })
}

function srTextbookFromBook(book) {
  if (!book || !book.textbook_id) return null
  return {
    textbookId: book.textbook_id,
    ...(book.dataset ? { dataset: book.dataset } : {}),
    ...(book.textbook_title || book.title || book.volume_label ? { title: book.textbook_title || book.title || book.volume_label } : {}),
    ...(book.publisher ? { publisher: book.publisher } : {}),
    ...(book.edition !== undefined && book.edition !== null ? { edition: String(book.edition) } : {}),
    ...(book.volume_label ? { volumeLabel: book.volume_label } : {}),
  }
}

function srTextbookLabel(book) {
  const title = book.volume_label || book.textbook_title || book.title || book.textbook_id
  return `${title}${book.publisher ? ` · ${book.publisher}` : ''}${book.edition !== undefined && book.edition !== null ? ` · ${book.edition}` : ''}`
}

function srTextbookSourceNote(subject, book) {
  if (!book) return ''
  const title = String(book.title || book.textbook_title || '').trim()
  const sep = title.lastIndexOf(' · ')
  const candidate = sep >= 0 ? title.slice(sep + 3).trim() : title
  const name = candidate && /(年级|册|学期)/.test(candidate)
    ? candidate
    : (book.volume_label ? String(book.volume_label) : (candidate || String(book.textbook_title || '')))
  const publisher = book.publisher ? String(book.publisher).trim() : ''
  const editionText = String(book.edition !== undefined && book.edition !== null ? book.edition : (book.published_at || '')).trim()
  const yearMatch = /(\d{4})/.exec(editionText)
  const year = yearMatch ? yearMatch[1] : editionText
  return `复习单元来自：${[subject, name, publisher, year].filter(Boolean).join(' · ')}`
}

function srMaterialReady(material) {
  const parsed = material && material.parsed
  return Boolean(parsed && parsed.status === 'parsed' && Number(parsed.version) >= 1)
}

function srPlanSubjectList(progresses) {
  const seen = []
  ;(progresses || []).filter((p) => p && p.status === 'active').forEach((p) => {
    if (p.subject && seen.indexOf(p.subject) < 0) seen.push(p.subject)
  })
  return seen
}

function srDeriveCycle(progresses, plans, prefs) {
  const activeProgresses = (progresses || []).filter((p) => p && p.status === 'active')
  const activePlans = (plans || []).filter((p) => p && (p.status === 'active' || p.status === 'generating'))
  if (activeProgresses.length === 0 && activePlans.length === 0) return null
  const primary = activeProgresses.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null
  const mainPlan = activePlans.find((p) => p.kind === 'midterm') || activePlans.find((p) => p.kind === 'final') || null
  const basePlan = mainPlan || activePlans[0] || null
  let kind = 'custom'
  if (mainPlan) kind = mainPlan.kind
  else if (primary && primary.dates && primary.dates.midterm) kind = 'midterm'
  else if (basePlan && basePlan.kind === 'final') kind = 'final'
  const title = kind === 'midterm' ? '期中复习' : (kind === 'final' ? '期末复习' : '日常巩固')
  const subjects = activeProgresses.length
    ? activeProgresses.map((p) => p.subject).filter((s, i, arr) => s && arr.indexOf(s) === i)
    : activePlans.map((p) => p.subject).filter((s, i, arr) => s && arr.indexOf(s) === i)
  const skip = Array.isArray(basePlan && basePlan.skipWeekdays) ? basePlan.skipWeekdays.slice() : [0]
  const startDate = (primary && primary.dates && primary.dates.start) || (basePlan && basePlan.startDate) || ''
  const endDate = (primary && primary.dates && primary.dates.end) || (basePlan && basePlan.endDate) || ''
  return {
    kind,
    title,
    subjects,
    gradeTerm: (primary && primary.gradeTerm) || (basePlan && basePlan.gradeTerm) || '三年级上',
    startDate,
    endDate,
    dailyTasks: Number((basePlan && basePlan.dailyTasks) || (prefs && prefs.reviewPlanSize) || 3),
    dailyMinutes: Number((basePlan && basePlan.dailyMinutes) || (prefs && prefs.reviewPlanMinutes) || 10),
    skipWeekdays: skip,
    updatedAt: (primary && primary.updatedAt) || (basePlan && basePlan.updatedAt) || '',
  }
}

function revCycleKey(cycle) {
  if (!cycle) return 'none'
  return `${cycle.startDate}|${cycle.endDate}|${cycle.subjects.join(',')}|${cycle.gradeTerm}|${cycle.dailyTasks}|${cycle.dailyMinutes}|${(cycle.skipWeekdays || []).join(',')}`
}

function RevHelp({ label, tip }) {
  return h('span', { className: 'kp-help-wrap kp-title-help' },
    h('span', { className: 'kp-help-dot', tabIndex: 0, role: 'img', 'aria-label': `${label}：${tip}` }, '?'),
    h('span', { className: 'kp-help-tip kp-help-tip-left', role: 'tooltip' },
      h('strong', null, label),
      h('span', null, tip)))
}

function RevNote({ tone, icon, children, actions, role }) {
  const cls = cx('kp-note', tone ? `kp-note-${tone}` : 'kp-note-blue')
  return h('div', { className: cls, role: role || (tone === 'red' ? 'alert' : undefined) },
    h('div', { className: 'kp-note-left' },
      icon ? h(Icon, { name: icon, size: 16 }) : null,
      h('span', null, children)),
    actions ? h('div', { className: 'kp-note-actions' }, actions) : null)
}

function RevStepper({ value, min, max, step, unit, label, onChange, disabled }) {
  const n = Number(value) || 0
  const commit = (raw) => {
    if (disabled || !Number.isFinite(raw)) return
    onChange(Math.max(min, Math.min(max, Math.round(raw))))
  }
  return h('div', { className: 'stepper' },
    h('button', { type: 'button', 'aria-label': `减少${label}`, disabled: disabled || n <= min, onClick: () => commit(n - step) }, '−'),
    h('span', { className: 'stepper-val', 'aria-live': 'off' },
      h('input', {
        className: 'stepper-num', type: 'number', min, max, step, value: n, disabled: !!disabled,
        'aria-label': `${label}数值`, inputMode: 'numeric',
        onChange: (event) => commit(Number(event && event.target ? event.target.value : NaN)),
      }),
      h('span', { className: 'stepper-unit' }, unit)),
    h('button', { type: 'button', 'aria-label': `增加${label}`, disabled: disabled || n >= max, onClick: () => commit(n + step) }, '＋'))
}

function RevDayPills({ selected, onToggle, disabled, ariaLabel }) {
  const list = Array.isArray(selected) ? selected : []
  return h('div', { className: 'pill-group', role: 'group', 'aria-label': ariaLabel || '周几不做' },
    SR_WEEK_PILL_ORDER.map((day) => {
      const on = list.indexOf(day) >= 0
      return h('button', {
        key: day, type: 'button', className: 'day-pill', disabled,
        'aria-pressed': on ? 'true' : 'false',
        onClick: () => { if (!disabled) onToggle(day) },
      }, SR_WEEKDAY_FULL[day])
    }))
}

/** Multi-select weekday dropdown used by the review start card. */
function RevWeekdaySelect({ value, onChange, disabled, ariaLabel }) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef(null)
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onDown = (event) => {
      const box = boxRef.current
      if (box && event && event.target && typeof box.contains === 'function' && !box.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const selected = Array.isArray(value) ? value : []
  const toggle = (day) => {
    if (disabled) return
    const next = selected.indexOf(day) >= 0
      ? selected.filter((d) => d !== day)
      : selected.concat([day]).sort((a, b) => a - b)
    onChange(next)
  }
  return h('div', { className: cx('kp-dd sr-weekday-dd', open ? 'kp-dd-open' : ''), ref: boxRef },
    h('button', {
      type: 'button', className: 'kp-dd-trigger', disabled: !!disabled,
      'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': ariaLabel || '跳过周几',
      onClick: () => { if (!disabled) setOpen((v) => !v) },
      onKeyDown: (event) => { if (event.key === 'Escape' && open) { if (event.stopPropagation) event.stopPropagation(); setOpen(false) } },
    },
    h('span', { className: 'kp-dd-value' }, srRestText(selected)),
    h('span', { className: 'kp-dd-caret', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))),
    open ? h('div', { className: 'kp-dd-menu sr-weekday-menu', role: 'listbox', 'aria-label': ariaLabel || '跳过周几', 'aria-multiselectable': 'true' },
      SR_WEEK_PILL_ORDER.map((day) => {
        const on = selected.indexOf(day) >= 0
        return h('button', {
          key: day, type: 'button', role: 'option', 'aria-selected': on ? 'true' : 'false',
          className: cx('kp-dd-option', on ? 'kp-dd-option-selected' : ''),
          onClick: () => toggle(day),
        }, h('span', { className: 'kp-dd-option-label' }, SR_WEEKDAY_FULL[day]), on ? h(Icon, { name: 'check', size: 14 }) : null)
      })) : null)
}

/** Multi-select "更多科目" dropdown used by the review start card. */
function RevMoreSubjects({ selected, options, onToggle, disabled }) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef(null)
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onDown = (event) => {
      const box = boxRef.current
      if (box && event && event.target && typeof box.contains === 'function' && !box.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const list = Array.isArray(options) ? options : []
  const chosen = list.filter((subject) => selected.indexOf(subject) >= 0)
  return h('div', { className: cx('kp-dd sr-more-subjects', open ? 'kp-dd-open' : '', chosen.length ? 'is-selected' : ''), ref: boxRef },
    h('button', {
      type: 'button', className: 'kp-dd-trigger', disabled: !!disabled,
      'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': '更多科目',
      onClick: () => { if (!disabled) setOpen((v) => !v) },
      onKeyDown: (event) => { if (event.key === 'Escape' && open) { if (event.stopPropagation) event.stopPropagation(); setOpen(false) } },
    },
    h('span', { className: 'kp-dd-value' }, chosen.length ? chosen[0] : '更多科目'),
    h('span', { className: 'kp-dd-caret', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))),
    open ? h('div', { className: 'kp-dd-menu sr-more-subjects-menu', role: 'listbox', 'aria-label': '更多科目' },
      list.length === 0
        ? h('span', { className: 'kp-sub' }, '没有更多科目')
        : list.map((subject) => {
          const on = selected.indexOf(subject) >= 0
          return h('button', {
            key: subject, type: 'button', role: 'option', 'aria-selected': on ? 'true' : 'false',
            className: cx('kp-dd-option', on ? 'kp-dd-option-selected' : ''),
            onClick: () => { if (!disabled) { onToggle(subject); setOpen(false) } },
          }, h('span', { className: 'kp-dd-option-label' }, subject), on ? h(Icon, { name: 'check', size: 14 }) : null)
        })) : null)
}

function RevGradeSelect({ value, onChange, ariaLabel, disabled, placeholder }) {
  const hasPlaceholder = placeholder !== undefined
  const current = value ? String(value) : (hasPlaceholder ? '' : '三年级上')
  const options = GRADE_TERMS.slice()
  if (current && options.indexOf(current) < 0) options.unshift(current)
  return h('select', {
    className: 'kp-input', value: current, 'aria-label': ariaLabel || '年级学期', disabled: !!disabled,
    onChange: (e) => onChange(e.target.value),
  },
  hasPlaceholder ? h('option', { value: '', disabled: true }, placeholder) : null,
  options.map((term) => h('option', { key: term, value: term }, term)))
}

function RevTextbookSource({ textbookId }) {
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!textbookId) { setState(null); return undefined }
    let alive = true
    setState({ busy: true })
    api('GET', `/curriculum/textbook-source?textbookId=${encodeURIComponent(textbookId)}`)
      .then((data) => { if (alive) setState({ data }) })
      .catch((error) => { if (alive) setState({ error: humanError(error) }) })
    return () => { alive = false }
  }, [textbookId])
  if (!state) return null
  if (state.busy) return h('span', { className: 'kp-sub' }, '正在检查本地教材…')
  if (state.error) return h('span', { className: 'kp-sub' }, '本地教材状态暂不可查')
  const data = state.data || {}
  const label = TEXTBOOK_LOCAL_STATUS_LABEL[data.local_status] || data.local_status || '未知'
  let detail = ''
  if (data.local_status === 'ready') detail = data.md_path || `${(data.md_files || []).length} 个 Markdown 文件`
  else if (data.local_status === 'pdf_only') detail = data.pdf_path || ''
  else if (data.local_status === 'missing') detail = data.source && data.source.target_pdf_path ? `如需读取全文，可将 PDF 放到 ${data.source.target_pdf_path}` : ''
  else if (Array.isArray(data.warnings) && data.warnings[0]) detail = data.warnings[0]
  return h('span', { className: 'kp-sub' },
    `本地 PDF/OCR：${label}${detail ? ` · ${detail}` : ''}`,
    data.local_source && data.source && data.source.official_url
      ? h('a', { href: data.source.official_url, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: '6px' } }, '官方来源')
      : null)
}

function RevTextbookSelect({ value, books, existing, onChange, ariaLabel, disabled }) {
  const list = Array.isArray(books) ? books.slice() : []
  const current = value === undefined || value === null ? '' : String(value)
  const hasCurrent = list.some((book) => String(book.textbook_id || book.textbookId) === current)
  return h('select', {
    className: 'kp-input', value: current, 'aria-label': ariaLabel || '教材', disabled: !!disabled,
    onChange: (e) => onChange(e.target.value),
  },
  h('option', { value: '' }, '暂不指定教材'),
  list.map((book) => {
    const id = String(book.textbook_id || book.textbookId)
    return h('option', { key: id, value: id }, srTextbookLabel(book))
  }),
  current && !hasCurrent ? h('option', { value: current }, existing || current) : null)
}

/* ----------------------------- Start review card --------------------------- */

function StartReviewCard({ ctx, progresses, legacy, cycle, onRefresh, onCreated, onWarmup, modal, onClose }) {
  const activeProgresses = (progresses || []).filter((p) => p && p.status === 'active')
  const initProgresses = legacy ? activeProgresses : []
  const initialSubjects = legacy && initProgresses.length
    ? [initProgresses[0].subject || '数学']
    : ['数学']
  const initialKind = legacy && cycle && (cycle.kind === 'midterm' || cycle.kind === 'final') ? cycle.kind : 'daily'
  const initialGradeTerm = legacy
    ? String((cycle && cycle.gradeTerm) || (initProgresses[0] && initProgresses[0].gradeTerm) || '')
    : String((ctx && ctx.prefs && ctx.prefs.reviewGradeTerm) || '')
  const initialStart = legacy && cycle && cycle.startDate ? cycle.startDate : srTodayKey()
  const initialEnd = legacy && cycle && cycle.endDate ? cycle.endDate : srReviewDefaultEndKey(initialStart)
  const initUnits = {}
  const initSelected = {}
  initProgresses.forEach((p) => {
    initUnits[p.subject] = Array.isArray(p.units) ? p.units.slice() : []
    initSelected[p.subject] = (p.units || []).map((u) => u.chapterId)
  })

  const [kind, setKind] = useState(initialKind)
  const [subjects, setSubjects] = useState(initialSubjects)
  const [gradeTerm, setGradeTerm] = useState(initialGradeTerm)
  const [startDate, setStartDate] = useState(initialStart)
  const [endDate, setEndDate] = useState(initialEnd)
  const [dailyTasks, setDailyTasks] = useState(Number((ctx && ctx.prefs && ctx.prefs.reviewPlanSize) || (cycle && cycle.dailyTasks) || 3))
  const [dailyMinutes, setDailyMinutes] = useState(Number((ctx && ctx.prefs && ctx.prefs.reviewPlanMinutes) || (cycle && cycle.dailyMinutes) || 10))
  const [skipWeekdays, setSkipWeekdays] = useState(Array.isArray(cycle && cycle.skipWeekdays) ? cycle.skipWeekdays.slice() : [0])
  const [unitLists, setUnitLists] = useState(initUnits)
  const [selectedUnits, setSelectedUnits] = useState(initSelected)
  const [catalogs, setCatalogs] = useState({})
  const [catalogRetry, setCatalogRetry] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState({})
  const [allowUnreviewed, setAllowUnreviewed] = useState(false)
  const [planNames, setPlanNames] = useState({})
  const kindRef = useRef(kind)
  kindRef.current = kind

  const subjectsKey = subjects.join('|')
  const prefGradeTerm = String((ctx && ctx.prefs && ctx.prefs.reviewGradeTerm) || '')
  useEffect(() => {
    if (!gradeTerm && prefGradeTerm) setGradeTerm(prefGradeTerm)
  }, [prefGradeTerm, gradeTerm])
  useEffect(() => {
    if (!gradeTerm) return undefined
    let cancelled = false
    subjects.forEach((subject) => {
      const key = `${subject}|${gradeTerm}`
      if (catalogs[subject] && catalogs[subject].key === key && catalogs[subject].status !== 'error') return
      const q = srGradeQuery(gradeTerm)
      setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'loading' } }))
      api('GET', `/curriculum/study-outline?subject=${encodeURIComponent(subject)}&grade=${q.grade}&term=${q.term}`)
        .then((data) => {
          if (cancelled) return
          const books = srOutlineBooks(data)
          const first = books[0] || null
          const units = first ? srUnitsFromBook(first) : []
          setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'ready', books, error: '' } }))
          setUnitLists((prev) => (
            units.length > 0
              ? Object.assign({}, prev, { [subject]: units })
              : prev
          ))
          setSelectedUnits((prev) => {
            if (units.length === 0) return prev
            const existing = Array.isArray(prev[subject]) ? prev[subject] : []
            const valid = existing.filter((id) => units.some((unit) => unit.chapterId === id))
            if (valid.length > 0) return Object.assign({}, prev, { [subject]: valid })
            if (legacy && existing.length > 0) return Object.assign({}, prev, { [subject]: [] })
            return Object.assign({}, prev, { [subject]: srUnitsForKindSelection(kindRef.current, units) })
          })
        })
        .catch((err) => {
          if (cancelled) return
          setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'error', error: humanError(err) } }))
        })
    })
    return () => { cancelled = true }
  }, [subjectsKey, gradeTerm, catalogRetry])

  if (!ctx) return null
  const isLegacy = Boolean(legacy)
  const isParent = ctx.role === 'parent'
  const planSubjects = subjects.filter((subject, index, list) => subject && list.indexOf(subject) === index)

  const toggleSubject = (subject) => {
    setError('')
    if (planSubjects.indexOf(subject) >= 0) return
    const units = unitLists[subject] || []
    setSelectedUnits((prev) => Object.assign({}, prev, { [subject]: srUnitsForKindSelection(kindRef.current, units) }))
    setSubjects([subject])
  }
  const changeGradeTerm = (value) => {
    if (!value) return
    setGradeTerm(value)
    setUnitLists({})
    setSelectedUnits({})
    setCatalogs({})
    setError('')
    api('PUT', '/preferences', { reviewGradeTerm: value })
      .then(() => { if (ctx && typeof ctx.reloadPrefs === 'function') ctx.reloadPrefs() })
      .catch(() => { if (ctx && typeof ctx.showToast === 'function') ctx.showToast('年级学期已选好，但默认值暂时没有保存成功') })
  }
  const changeKind = (value) => {
    setKind(value)
    setError('')
    setSelectedUnits((prev) => {
      const next = Object.assign({}, prev)
      for (const subject of planSubjects) {
        next[subject] = srUnitsForKindSelection(value, unitLists[subject] || [])
      }
      return next
    })
  }
  const toggleUnit = (subject, chapterId) => {
    setError('')
    setSelectedUnits((prev) => {
      const list = Array.isArray(prev[subject]) ? prev[subject] : []
      const next = list.indexOf(chapterId) >= 0 ? list.filter((id) => id !== chapterId) : list.concat([chapterId])
      return Object.assign({}, prev, { [subject]: next })
    })
  }
  const selectAllUnits = (subject) => {
    const all = (unitLists[subject] || []).map((u) => u.chapterId)
    setSelectedUnits((prev) => Object.assign({}, prev, { [subject]: all }))
  }
  const clearUnits = (subject) => {
    setSelectedUnits((prev) => Object.assign({}, prev, { [subject]: [] }))
  }
  const defaultPlanName = (subject) => {
    const datePart = String(startDate || srTodayKey()).replace(/[^0-9]/g, '')
    const index = Math.max(0, planSubjects.indexOf(subject))
    return `${datePart}复习计划 ${String(index + 1).padStart(3, '0')}`
  }
  const planNameFor = (subject) => {
    const custom = planNames[subject]
    return custom !== undefined && String(custom).trim() ? String(custom).trim() : defaultPlanName(subject)
  }
  const validate = () => {
    if (planSubjects.length === 0) return '至少选 1 个学科再生成'
    if (!gradeTerm) return '请选择年级学期'
    if (!startDate || !endDate) return '请填写开始和结束日期'
    if (!(startDate < endDate)) return '结束日期要晚于开始日期'
    if (srDiffInclusive(startDate, endDate) > SR_MAX_PLAN_DAYS) return `计划最长支持 ${SR_MAX_PLAN_DAYS} 天，请把结束日期往前调`
    if (skipWeekdays.length >= 7) return '一周至少留一天做复习'
    for (const subject of planSubjects) {
      const named = planNames[subject]
      if (named !== undefined && !String(named).trim()) return `请为「${subject}」填写计划名称`
      const selected = selectedUnits[subject] || []
      if (selected.length === 0) return `请为「${subject}」至少选 1 个复习单元`
    }
    return ''
  }
  const invalidMsg = validate()
  const unreviewedStats = srSelectedUnitsStats(unitLists, selectedUnits, planSubjects)
  const unitSummary = planSubjects.reduce((acc, subject) => {
    const units = unitLists[subject] || []
    const chosen = selectedUnits[subject] || []
    return { chosen: acc.chosen + chosen.length, total: acc.total + units.length }
  }, { chosen: 0, total: 0 })
  const days = srDiffInclusive(startDate, endDate)

  const submit = async () => {
    if (loading) return
    const msg = validate()
    if (msg) { setError(msg); return }
    setError('')
    setLoading(true)
    const nextPartial = Object.assign({}, partial)
    const dates = { start: startDate, midterm: null, end: endDate }
    let pendingAiCount = 0
    try {
      for (const subject of planSubjects) {
        const done = nextPartial[subject] || {}
        if (done.planId) continue
        let progressId = done.progressId
        if (!progressId) {
          const existing = activeProgresses.find((p) => p.subject === subject) || null
          const units = (unitLists[subject] || []).filter((u) => (selectedUnits[subject] || []).indexOf(u.chapterId) >= 0)
          const unitPayload = units.map((unit, index) => ({
            chapterId: unit.chapterId,
            title: unit.title,
            order: index,
            ...(unit.pageCount !== undefined ? { pageCount: unit.pageCount } : {}),
            ...(unit.questionCount !== undefined ? { questionCount: unit.questionCount } : {}),
            stage: 1,
            topics: (unit.topics || []).map((topic) => ({
              id: topic.id,
              name: topic.name,
              ...(topic.questionCount !== undefined ? { questionCount: topic.questionCount } : {}),
              ...(topic.caveat ? { caveat: topic.caveat } : {}),
            })),
          }))
          const saved = await api('POST', '/review/progress', {
            ...(existing ? { id: existing.id } : {}),
            subject,
            gradeTerm,
            dates,
            units: unitPayload,
          })
          progressId = (saved && (saved.id || (saved.progress && saved.progress.id))) || ''
          if (!progressId) throw new Error('进度保存成功但没有返回进度编号。')
          nextPartial[subject] = { progressId }
          setPartial(Object.assign({}, nextPartial))
        }
        const isDaily = kind === 'daily'
        const unitIds = (unitLists[subject] || []).filter((u) => (selectedUnits[subject] || []).indexOf(u.chapterId) >= 0).map((u) => u.chapterId)
        const planBody = {
          progressId,
          kind: isDaily ? 'custom' : kind,
          title: planNameFor(subject),
          startDate,
          endDate,
          dailyMinutes: Number(dailyMinutes),
          dailyTasks: Number(dailyTasks),
          skipWeekdays: skipWeekdays.slice().sort((a, b) => a - b),
          materialIds: [],
          ...(allowUnreviewed && isParent ? { allowUnreviewedQuestions: true } : {}),
        }
        if (unitIds.length > 0) planBody.range = { unitIds }
        const res = await api('POST', '/review/plans', planBody)
        const planId = (res && (res.planId || (res.plan && res.plan.id))) || null
        const pendingRunId = res && (res.pendingAiRunId || res.runId)
        if (pendingRunId) { pendingAiCount += 1; void srTrackAgentRun(ctx, pendingRunId) }
        nextPartial[subject] = { progressId, planId }
        setPartial(Object.assign({}, nextPartial))
      }
      setLoading(false)
      try {
        await api('PUT', '/preferences', { reviewPlanSize: Number(dailyTasks), reviewPlanMinutes: Number(dailyMinutes) })
      } catch { /* 默认偏好保存失败不影响本次计划创建 */ }
      if (typeof onRefresh === 'function') await onRefresh()
      ctx.showToast(pendingAiCount > 0
        ? (planSubjects.length > 1 ? `已开始生成 ${planSubjects.length} 个学科的复习计划，排好后自动出现` : '已开始生成复习计划，排好后自动出现在今天')
        : (planSubjects.length > 1 ? `已为 ${planSubjects.length} 个学科排好今天的复习` : '今天的复习排好了'))
      if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      if (typeof onCreated === 'function') onCreated()
    } catch (err) {
      setLoading(false)
      setPartial(Object.assign({}, nextPartial))
      const made = Object.keys(nextPartial).length
      setError(`${humanError(err)}${made > 0 ? ' 已完成的进度已保留，再点一次只补未完成学科。' : ''}`)
      if (typeof onRefresh === 'function') onRefresh()
    }
  }

  const title = isLegacy ? '按这个周期开始复习' : '开始复习'
  let actions = null
  if (isLegacy && !isParent) {
    actions = h(React.Fragment, null,
      h('span', { className: 'kp-sub' }, '周期已经定好，可以先做几道题热热身'),
      h('div', { className: 'start-actions-btns' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-lg', onClick: onWarmup }, '先做 3 道错题热身')))
  } else {
    const mainLabel = 'AI生成复习计划'
    actions = h(React.Fragment, null,
      h('span', { className: 'kp-sub' }, invalidMsg || '错题和题库自动补题'),
      h('div', { className: 'start-actions-btns' },
        h('button', {
          type: 'button', className: 'kp-btn kp-btn-primary kp-btn-lg',
          disabled: loading || Boolean(invalidMsg),
          'aria-busy': loading ? 'true' : undefined,
          onClick: () => void submit(),
        }, loading ? h('span', { className: 'spinner', 'aria-hidden': 'true' }) : h(Icon, { name: 'sparkles', size: 15 }), loading ? '正在生成复习计划…' : mainLabel)))
  }

  const nameFields = (placeholder) => planSubjects.map((subject) => h('label', { key: subject, className: 'sr-name-field' },
    planSubjects.length > 1 ? h('span', { className: 'sr-name-subject' }, subject) : null,
    h('input', {
      className: 'kp-input', value: planNames[subject] !== undefined ? planNames[subject] : defaultPlanName(subject),
      maxLength: 60, 'aria-label': `${subject}计划名称`, ...(placeholder ? { placeholder } : {}),
      onChange: (e) => { setError(''); setPlanNames((prev) => Object.assign({}, prev, { [subject]: e.target.value })) },
    })))
  const headerNames = planSubjects.length === 0 ? null : h('div', { className: 'kp-create-plan-names' }, nameFields('计划名称'))
  const body = [
    modal ? null : h('section', { className: 'sr-section sr-top-names', 'aria-label': '计划名称' },
      planSubjects.length === 0
        ? h('span', { className: 'kp-sub' }, '先选择至少 1 个复习科目。')
        : h('div', { className: 'sr-name-grid' }, nameFields())),
    h('fieldset', { className: 'kp-fieldset' },
      h('legend', null, '复习类型'),
      h('div', { className: 'kind-grid' },
        ['daily', 'midterm', 'final'].map((k) => {
          const on = kind === k
          return h('label', { key: k, className: cx('kind-label', on ? 'is-selected' : '') },
            h('input', { type: 'radio', name: 'start-kind', value: k, checked: on, onChange: () => changeKind(k) }),
            h('span', null,
              h('span', { className: 'kind-title' }, SR_KIND_LABEL[k]),
              h('span', { className: 'kind-sub' }, SR_KIND_SUB[k])))
        }))),
    h('div', { className: 'sr-row sr-row-2' },
      h('div', { className: 'sr-field sr-range' },
        h('span', { className: 'sr-field-label sr-range-head' }, h('span', null, '日期范围'), h('span', { className: 'sr-range-days' }, `共 ${days || 0} 天`)),
        h('div', { className: 'sr-range-controls' },
          h('input', { className: 'kp-input sr-date-input', type: 'date', value: startDate, 'aria-label': '开始日期', onChange: (e) => { setStartDate(e.target.value); setError('') } }),
          h('span', { className: 'sr-range-sep', 'aria-hidden': 'true' }, '至'),
          h('input', { className: 'kp-input sr-date-input', type: 'date', value: endDate, min: startDate, max: startDate ? srAddDays(startDate, SR_MAX_PLAN_DAYS - 1) : undefined, 'aria-label': '结束日期', onChange: (e) => { setEndDate(e.target.value); setError('') } }))),
      h('div', { className: 'sr-field sr-rhythm' },
        h('span', { className: 'sr-field-label' }, '每天节奏'),
        h('div', { className: 'sr-rhythm-controls' },
          h(RevStepper, { value: dailyTasks, min: 1, max: SR_MAX_DAILY_TASKS, step: 1, unit: '题', label: '每天题量', onChange: setDailyTasks }),
          h(RevStepper, { value: dailyMinutes, min: 5, max: SR_MAX_DAILY_MINUTES, step: 5, unit: '分钟', label: '每天时长', onChange: setDailyMinutes }))),
      h('div', { className: 'sr-field sr-rest' },
        h('span', { className: 'sr-field-label' }, '跳过周几'),
        h(RevWeekdaySelect, { value: skipWeekdays, onChange: (next) => { setError(''); setSkipWeekdays(next) }, disabled: loading, ariaLabel: '跳过周几' }))),
    h('div', { className: 'sr-row sr-row-3' },
      h('fieldset', { className: 'kp-fieldset sr-scope-subjects', id: 'start-subject-fieldset' },
        h('legend', null, '复习科目', h(RevHelp, { label: '复习科目', tip: '错题和题库会自动补题。' })),
        h('div', { className: 'subject-pills' },
          SR_PRIMARY_SUBJECTS.map((subject) => {
            const on = subjects.indexOf(subject) >= 0
            return h('label', { key: subject, className: 'subject-pill' },
              h('input', { type: 'checkbox', value: subject, checked: on, onChange: () => toggleSubject(subject) }),
              h('span', null, subject))
          }),
          h(RevMoreSubjects, { selected: subjects, options: SR_EXTRA_SUBJECTS, onToggle: toggleSubject, disabled: loading }))),
      h('div', { className: 'sr-field sr-grade' },
        h('span', { className: 'sr-field-label' }, '年级学期'),
        h(Select, {
          value: gradeTerm,
          onChange: changeGradeTerm,
          options: GRADE_TERMS.map((term) => ({ value: term, label: term })),
          placeholder: '请选择年级学期',
          ariaLabel: '年级学期',
          className: 'sr-grade-dd',
        }))),
    h('section', { className: 'sr-section', 'aria-label': '复习单元' },
      h('div', { className: 'sr-section-head' }, h('span', { className: 'sr-field-label' }, unitSummary.total > 0 ? `复习单元（${unitSummary.chosen}/${unitSummary.total}）` : '复习单元', h(RevHelp, { label: '复习单元', tip: '单元来自课程 MCP 的教材目录；先选学科和年级学期，再勾选要复习的单元；默认不勾选，可点全选。' }))),
      planSubjects.length === 0
        ? h('span', { className: 'kp-sub' }, '先选择至少 1 个复习科目。')
        : !gradeTerm
          ? h('span', { className: 'kp-sub' }, '先选择年级学期，再加载复习单元。')
          : h('div', { className: 'd-form-stack', style: { gap: '10px' } }, planSubjects.map((subject) => {
            const units = unitLists[subject] || []
            const chosen = selectedUnits[subject] || []
            const catalog = catalogs[subject]
            const unitBooks = (catalog && catalog.books) || []
            const selectedBook = unitBooks[0] || null
            return h('div', { key: subject, className: 'unit-box' },
              (units.length > 0 || chosen.length > 0) ? h('div', { className: 'unit-box-head sr-unit-box-head' },
                h('span', { className: 'sr-unit-actions' },
                  units.length > 0 ? h('button', { type: 'button', className: 'kp-linkbtn', style: { fontSize: '12px' }, onClick: () => selectAllUnits(subject) }, '全选') : null,
                  chosen.length > 0 ? h('button', { type: 'button', className: 'kp-linkbtn', style: { fontSize: '12px' }, onClick: () => clearUnits(subject) }, '清空') : null),
                selectedBook && units.length > 0 ? h('span', { className: 'kp-sub sr-unit-source' }, srTextbookSourceNote(subject, selectedBook)) : null) : null,
              catalog && catalog.status === 'loading' && units.length === 0 ? h('span', { className: 'kp-sub' }, '正在加载课程目录…') : null,
              catalog && catalog.status === 'error' && units.length === 0
                ? h('div', { className: 'kp-sub' }, `${catalog.error || '课程目录加载失败'} `,
                  h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => { setCatalogs((prev) => { const next = Object.assign({}, prev); delete next[subject]; return next }); setCatalogRetry((v) => v + 1) } }, '重试'))
                : null,
              catalog && catalog.status === 'ready' && units.length === 0 ? h('span', { className: 'kp-sub' }, '未找到该学科 / 年级学期的教材目录。') : null,
              units.length > 0 ? h('div', { className: 'sr-unit-scroll' },
                h('div', { className: 'unit-check-grid' }, units.map((unit) => h('label', { key: unit.chapterId, className: 'unit-check' },
                  h('input', { type: 'checkbox', checked: chosen.indexOf(unit.chapterId) >= 0, onChange: () => toggleUnit(subject, unit.chapterId) }),
                  h('span', null, unit.title))))) : null)
          }))),
    h(RevUnreviewedConsent, { stats: unreviewedStats, checked: allowUnreviewed, onChange: setAllowUnreviewed, isParent }),
    error ? h('div', { className: 'kp-note kp-note-red', id: 'start-error', role: 'alert' }, h('div', { className: 'kp-note-left' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, error))) : null,
    h('div', { className: 'start-actions' }, actions),
    loading ? h('div', { className: 'skeleton-wrap', 'aria-hidden': 'true' },
      h('div', { className: 'skeleton-bar' }), h('div', { className: 'skeleton-bar' }), h('div', { className: 'skeleton-bar' })) : null,
  ]
  if (modal) {
    return h(RevModalFrame, { title: '创建复习计划', onClose, wide: true, headerExtra: headerNames },
      h('div', { className: 'kp-create-plan-body' }, body))
  }
  return h('section', { className: 'kp-card start-card', 'aria-labelledby': 'start-card-title' },
    h('h2', { id: 'start-card-title', className: 'kp-sr-only' }, title),
    body)
}

/** Modal that reuses the fresh-Today plan setup form from the 计划 page. */
function CreatePlanModal({ ctx, progresses, onClose, onRefresh }) {
  return h(StartReviewCard, {
    ctx, progresses,
    legacy: false,
    cycle: null,
    onRefresh,
    onCreated: onClose,
    modal: true,
    onClose,
  })
}

/* ------------------------- Cycle fields / drawer --------------------------- */

function makeCycleDraft(cycle, progresses, plans, prefs) {
  const active = (progresses || []).filter((p) => p && p.status === 'active')
  const subjects = active.map((p) => p.subject).filter((s, i, arr) => s && arr.indexOf(s) === i)
  const activePlans = (plans || []).filter((p) => p && (p.status === 'active' || p.status === 'generating'))
  const mainPlan = activePlans.find((p) => p.kind === 'midterm' || p.kind === 'final') || null
  const basePlan = mainPlan || activePlans[0] || null
  const primary = active[0] || null
  let kind = 'custom'
  if (cycle && (cycle.kind === 'midterm' || cycle.kind === 'final')) kind = cycle.kind
  else if (cycle && cycle.kind === 'custom') kind = primary && primary.dates && primary.dates.midterm ? 'midterm' : 'custom'
  else if (primary && primary.dates && primary.dates.midterm) kind = 'midterm'
  const allUnits = {}
  const selectedUnits = {}
  const textbooks = {}
  active.forEach((p) => {
    const units = Array.isArray(p.units) ? p.units.slice() : []
    allUnits[p.subject] = units
    const chosen = units.filter((u) => u && u.stage !== null).map((u) => u.chapterId)
    selectedUnits[p.subject] = chosen.length ? chosen : units.map((u) => u.chapterId)
    textbooks[p.subject] = p.textbook && p.textbook.textbookId ? p.textbook.textbookId : ''
  })
  return {
    subjects,
    kind,
    gradeTerm: (cycle && cycle.gradeTerm) || (primary && primary.gradeTerm) || '三年级上',
    startDate: (cycle && cycle.startDate) || (primary && primary.dates && primary.dates.start) || srTodayKey(),
    endDate: (cycle && cycle.endDate) || (primary && primary.dates && primary.dates.end) || srAddDays(srTodayKey(), 13),
    dailyTasks: Number((cycle && cycle.dailyTasks) || (basePlan && basePlan.dailyTasks) || (prefs && prefs.reviewPlanSize) || 3),
    dailyMinutes: Number((cycle && cycle.dailyMinutes) || (basePlan && basePlan.dailyMinutes) || (prefs && prefs.reviewPlanMinutes) || 10),
    skipWeekdays: Array.isArray(cycle && cycle.skipWeekdays) ? cycle.skipWeekdays.slice() : (basePlan && Array.isArray(basePlan.skipWeekdays) ? basePlan.skipWeekdays.slice() : [0]),
    syncDefault: false,
    allUnits,
    selectedUnits,
    textbooks,
    bookChoices: {},
  }
}

function revValidateCycleDraft(draft) {
  if (!draft.gradeTerm) return '请选择年级学期'
  if (!draft.startDate || !draft.endDate) return '请填写开始和结束日期'
  if (!(draft.startDate < draft.endDate)) return '结束日期要晚于开始日期'
  if (srDiffInclusive(draft.startDate, draft.endDate) > SR_MAX_PLAN_DAYS) return `计划最长支持 ${SR_MAX_PLAN_DAYS} 天，请把结束日期往前调`
  if (!Array.isArray(draft.skipWeekdays) || draft.skipWeekdays.length >= 7) return '一周至少留一天做复习'
  for (const subject of (draft.subjects || [])) {
    const all = (draft.allUnits && draft.allUnits[subject]) || []
    if (all.length === 0) continue
    const chosen = (draft.selectedUnits && draft.selectedUnits[subject]) || []
    if (chosen.length === 0) return `「${subject}」至少保留 1 个复习单元`
  }
  return ''
}

async function revSaveCycle(ctx, draft, cycle, progresses, plans, targetPlanId) {
  const active = (progresses || []).filter((p) => p && p.status === 'active')
  const subjects = draft.subjects && draft.subjects.length ? draft.subjects : active.map((p) => p.subject)
  const allPlans = plans || []
  for (const subject of subjects) {
    const progress = active.find((p) => p.subject === subject) || null
    const subjectPlans = allPlans.filter((p) => p && p.subject === subject && p.status === 'active')
    // Midterm/final are distinguished by selected units, never by a guessed exam date.
    const dates = { start: draft.startDate, midterm: null, end: draft.endDate }
    const allUnits = ((draft.allUnits && draft.allUnits[subject]) || (progress && progress.units) || [])
    const selectedIds = (draft.selectedUnits && draft.selectedUnits[subject]) || []
    const chosen = allUnits.filter((u) => selectedIds.indexOf(u.chapterId) >= 0)
    const units = chosen.map((unit, index) => ({
      chapterId: unit.chapterId,
      title: unit.title,
      order: index,
      ...(unit.pageCount !== undefined ? { pageCount: unit.pageCount } : {}),
      ...(unit.questionCount !== undefined ? { questionCount: unit.questionCount } : {}),
      stage: 1,
      topics: (unit.topics || []).map((topic) => ({
        id: topic.id,
        name: topic.name,
        ...(topic.questionCount !== undefined ? { questionCount: topic.questionCount } : {}),
        ...(topic.caveat ? { caveat: topic.caveat } : {}),
      })),
    }))
    const body = {
      ...(progress ? { id: progress.id } : {}),
      subject,
      gradeTerm: draft.gradeTerm,
      dates,
      units,
    }
    await api('POST', '/review/progress', body)
    for (const plan of subjectPlans) {
      const isMain = plan.kind === 'midterm' || plan.kind === 'final'
      const isTarget = targetPlanId && plan.id === targetPlanId
      // Cycle edits apply to every active plan; plan-detail edits touch only that plan.
      if (targetPlanId ? !isTarget : false) continue
      const patch = {
        startDate: draft.startDate,
        endDate: draft.endDate,
        dailyMinutes: Number(draft.dailyMinutes),
        dailyTasks: Number(draft.dailyTasks),
        skipWeekdays: draft.skipWeekdays.slice().sort((a, b) => a - b),
      }
      if (isMain) patch.title = `${srShortGrade(draft.gradeTerm)}${subject} · ${SR_KIND_LABEL[plan.kind]}`
      await api('PATCH', `/review/plans/${encodeURIComponent(plan.id)}`, patch)
    }
  }
  if (draft.syncDefault) {
    await api('PUT', '/preferences', { reviewPlanSize: Number(draft.dailyTasks), reviewPlanMinutes: Number(draft.dailyMinutes) })
  }
}

function CycleFields({ draft, setDraft, progresses, cycle, onGradeTermChange }) {
  const [catalogs, setCatalogs] = useState({})
  const [catalogRetry, setCatalogRetry] = useState(0)
  const subjectsKey = (draft.subjects || []).join('|')
  const currentGradeTerm = draft.gradeTerm

  useEffect(() => {
    let cancelled = false
    ;(draft.subjects || []).forEach((subject) => {
      const key = `${subject}|${currentGradeTerm}`
      const current = catalogs[subject]
      if (current && current.key === key && current.status !== 'error') return
      const q = srGradeQuery(currentGradeTerm)
      setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'loading' } }))
      api('GET', `/curriculum/study-outline?subject=${encodeURIComponent(subject)}&grade=${q.grade}&term=${q.term}`)
        .then((data) => {
          if (cancelled) return
          const rawBooks = srOutlineBooks(data)
          const books = rawBooks.map((book) => ({
            textbookId: String(book.textbook_id || ''),
            label: srTextbookLabel(book),
            raw: book,
          })).filter((b) => b.textbookId)
          setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'ready', books, error: '' } }))
          setDraft((prev) => {
            if (prev.gradeTerm !== currentGradeTerm) return prev
            const existingUnits = (prev.allUnits && prev.allUnits[subject]) || []
            const catalogUnits = books[0] ? srUnitsFromBook(books[0].raw) : []
            const nextUnits = catalogUnits.length > 0 ? catalogUnits : existingUnits
            const existingSelected = prev.selectedUnits && prev.selectedUnits[subject]
            const validSelected = Array.isArray(existingSelected)
              ? existingSelected.filter((id) => nextUnits.some((unit) => unit.chapterId === id))
              : []
            const nextSelected = Array.isArray(existingSelected) && existingSelected.length > 0
              ? validSelected
              : nextUnits.map((u) => u.chapterId)
            const hasTb = prev.textbooks && Object.prototype.hasOwnProperty.call(prev.textbooks, subject)
            const nextTb = hasTb ? prev.textbooks[subject] : (books[0] ? books[0].textbookId : '')
            const bookChoices = Object.assign({}, prev.bookChoices || {}, { [subject]: books.map((b) => srTextbookFromBook(b.raw)).filter(Boolean) })
            return Object.assign({}, prev, {
              allUnits: Object.assign({}, prev.allUnits || {}, { [subject]: nextUnits }),
              selectedUnits: Object.assign({}, prev.selectedUnits || {}, { [subject]: nextSelected }),
              textbooks: Object.assign({}, prev.textbooks || {}, { [subject]: nextTb }),
              bookChoices,
            })
          })
        })
        .catch((err) => {
          if (cancelled) return
          setCatalogs((prev) => Object.assign({}, prev, { [subject]: { key, status: 'error', error: humanError(err) } }))
        })
    })
    return () => { cancelled = true }
  }, [subjectsKey, currentGradeTerm, catalogRetry])

  const set = (patch) => setDraft((prev) => Object.assign({}, prev, patch))
  const toggleSkipDay = (day) => {
    const list = Array.isArray(draft.skipWeekdays) ? draft.skipWeekdays : []
    set({ skipWeekdays: list.indexOf(day) >= 0 ? list.filter((d) => d !== day) : list.concat([day]).sort((a, b) => a - b) })
  }
  const toggleUnit = (subject, chapterId) => {
    setDraft((prev) => {
      const list = (prev.selectedUnits && prev.selectedUnits[subject]) || []
      const next = list.indexOf(chapterId) >= 0 ? list.filter((id) => id !== chapterId) : list.concat([chapterId])
      return Object.assign({}, prev, { selectedUnits: Object.assign({}, prev.selectedUnits || {}, { [subject]: next }) })
    })
  }
  const selectAll = (subject) => {
    const units = (draft.allUnits && draft.allUnits[subject]) || []
    setDraft((prev) => Object.assign({}, prev, { selectedUnits: Object.assign({}, prev.selectedUnits || {}, { [subject]: units.map((u) => u.chapterId) }) }))
  }
  const days = srDiffInclusive(draft.startDate, draft.endDate)
  const invalidMsg = revValidateCycleDraft(draft)
  const activeProgresses = (progresses || []).filter((p) => p && p.status === 'active')

  return h('div', { className: 'kp-rev-cycle-form' },
    h('div', { className: 'd-section', style: { borderTop: 0, marginTop: 0, paddingTop: 0 } },
      h('h3', null, '年级与时间'),
      h('div', { className: 'd-form-stack' },
        h('div', null,
          h('label', { className: 'kp-label' }, '年级学期'),
          h(RevGradeSelect, { value: draft.gradeTerm, ariaLabel: '年级学期', onChange: (value) => { if (onGradeTermChange) onGradeTermChange(value); else set({ gradeTerm: value }) } })),
        h('div', { className: 'd-grid-2' },
          h('div', null,
            h('label', { className: 'kp-label' }, '开始日期'),
            h('input', { className: 'kp-input', type: 'date', value: draft.startDate, 'aria-label': '开始日期', onChange: (e) => set({ startDate: e.target.value }) })),
          h('div', null,
            h('label', { className: 'kp-label' }, '结束日期'),
            h('input', { className: 'kp-input', type: 'date', value: draft.endDate, min: draft.startDate, max: draft.startDate ? srAddDays(draft.startDate, SR_MAX_PLAN_DAYS - 1) : undefined, 'aria-label': '结束日期', onChange: (e) => set({ endDate: e.target.value }) }))),
        h('p', { className: 'd-days-note' }, days > 0 ? `共 ${days} 天（最长 ${SR_MAX_PLAN_DAYS} 天）` : '结束日期要晚于开始日期'),
        invalidMsg ? h('div', { className: 'kp-note kp-note-red', role: 'alert' }, h('div', { className: 'kp-note-left' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, invalidMsg))) : null)),
    h('section', { className: 'd-section' },
      h('h3', null, '每天多少', h(RevHelp, { label: '每天多少', tip: '题量指每天必做的题量，加餐不算在内；时长是预计用时。' })),
      h('div', { className: 'd-form-stack' },
        h('div', { className: 'stepper-row' },
          h('span', { className: 'stepper-label' }, '每天题量'),
          h(RevStepper, { value: draft.dailyTasks, min: 1, max: SR_MAX_DAILY_TASKS, step: 1, unit: '题', label: '每天题量', onChange: (value) => set({ dailyTasks: value }) })),
        h('div', { className: 'stepper-row' },
          h('span', { className: 'stepper-label' }, '每天时长'),
          h(RevStepper, { value: draft.dailyMinutes, min: 5, max: SR_MAX_DAILY_MINUTES, step: 5, unit: '分钟', label: '每天时长', onChange: (value) => set({ dailyMinutes: value }) })),
        h('div', null,
          h('span', { className: 'kp-label' }, '周几不做'),
          h(RevDayPills, { selected: draft.skipWeekdays, onToggle: toggleSkipDay, ariaLabel: '周几不做' })),
        h('label', { className: 'd-check-line' },
          h('input', { type: 'checkbox', checked: Boolean(draft.syncDefault), onChange: (e) => set({ syncDefault: e.target.checked }) }),
          '同时设为以后默认',
          h(RevHelp, { label: '同时设为以后默认', tip: '不勾选：只改当前计划。勾选后：同时更新「复习设置」里的新计划默认题量和时长。' })))),
    h('section', { className: 'd-section' },
      h('h3', null, '复习哪些'),
      h('div', { className: 'd-form-stack' },
        h('p', { className: 'd-days-note' }, '取消勾选的单元不会进入本次复习。'),
        (draft.subjects || []).map((subject) => {
          const all = (draft.allUnits && draft.allUnits[subject]) || []
          const chosen = (draft.selectedUnits && draft.selectedUnits[subject]) || []
          const catalog = catalogs[subject]
          return h('div', { key: subject, className: 'unit-box' },
            h('div', { className: 'unit-box-head' },
              h('span', null, `${subject}（${chosen.length}/${all.length}）`),
              all.length > 0 ? h('button', { type: 'button', className: 'kp-linkbtn', style: { fontSize: '12px' }, onClick: () => selectAll(subject) }, '全选') : null),
            catalog && catalog.status === 'loading' && all.length === 0 ? h('span', { className: 'kp-sub' }, '正在匹配教材目录…') : null,
            catalog && catalog.status === 'error' && all.length === 0
              ? h('div', { className: 'kp-sub' }, `${catalog.error || '课程目录加载失败'} `,
                h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => { setCatalogRetry((v) => v + 1); setCatalogs((prev) => { const next = Object.assign({}, prev); delete next[subject]; return next }) } }, '重试'))
              : null,
            catalog && catalog.status === 'ready' && all.length === 0 ? h('span', { className: 'kp-sub' }, '没有找到该学科 / 年级学期的教材目录单元。') : null,
            all.length > 0 ? h('div', { className: 'unit-check-grid' }, all.map((unit) => h('label', { key: unit.chapterId, className: 'unit-check' },
              h('input', { type: 'checkbox', checked: chosen.indexOf(unit.chapterId) >= 0, onChange: () => toggleUnit(subject, unit.chapterId) }),
              h('span', null, unit.title)))) : null)
        }))))
}

function RevDrawerFrame({ title, onClose, closeDisabled, open, children, footer, backButton, bodyKey, bodyClass }) {
  const active = open !== false
  const entered = useSlideTransition(active)
  const dialogRef = useRef(null)
  const restoreFocusRef = useRef(null)
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return undefined
    const previousOverflow = document.body.style.overflow
    restoreFocusRef.current = document.activeElement || null
    document.body.style.overflow = 'hidden'
    const el = dialogRef.current
    if (el && typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }) } catch (_) { /* ignore */ }
    }
    return () => {
      document.body.style.overflow = previousOverflow
      const restore = restoreFocusRef.current
      if (restore && typeof restore.focus === 'function') {
        try { restore.focus({ preventScroll: true }) } catch (_) { /* ignore */ }
      }
    }
  }, [])
  const requestClose = () => { if (!closeDisabled && onClose) onClose() }
  const onDialogKeyDown = (event) => {
    if (event.key === 'Escape') {
      if (event.preventDefault) event.preventDefault()
      if (event.stopPropagation) event.stopPropagation()
      requestClose()
      return
    }
    if (event.key !== 'Tab') return
    const drawer = dialogRef.current
    if (!drawer || typeof drawer.querySelectorAll !== 'function' || typeof document === 'undefined') return
    const focusables = Array.prototype.slice.call(drawer.querySelectorAll('button:not(:disabled), input:not(:disabled):not([type="file"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'))
    if (focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) { if (event.preventDefault) event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { if (event.preventDefault) event.preventDefault(); first.focus() }
  }
  return h(DrawerPortal, null,
    h('div', { className: 'kp-rev-overlay-root' },
      h('div', { className: cx('kp-rev-backdrop', 'is-drawer', entered && active ? 'is-open' : ''), role: 'presentation' },
        h('div', {
          ref: dialogRef, className: cx('kp-rev-drawer', entered && active ? 'is-open' : ''), role: 'dialog',
          'aria-modal': 'true', 'aria-label': title, tabIndex: -1,
          onKeyDown: onDialogKeyDown,
        },
        h('div', { className: 'd-head' },
          h('div', { className: 'd-head-left' }, backButton || null, h('h2', null, title)),
          h('button', { type: 'button', className: 'kp-icon-btn', disabled: Boolean(closeDisabled), 'aria-label': `关闭${title}`, onClick: requestClose }, h(Icon, { name: 'close', size: 18 }))),
        h('div', { className: 'd-body' },
          h('div', { key: bodyKey || 'body', className: bodyClass || '' }, children)),
        footer ? h('div', { className: 'd-foot' }, footer) : null))))
}

function CycleDrawer({ ctx, cycle, progresses, plans, title, targetPlan, onClose, onRefresh, onSaved }) {
  const initialDraft = makeCycleDraft(cycle, progresses, plans, ctx && ctx.prefs)
  const initialJsonRef = useRef(null)
  const [draft, setDraft] = useState(initialDraft)
  if (initialJsonRef.current === null) initialJsonRef.current = JSON.stringify(initialDraft)
  const [saving, setSaving] = useState(false)
  const [closing, setClosing] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [error, setError] = useState('')
  const [confirmDeleteCycle, setConfirmDeleteCycle] = useState(false)
  const closeTimerRef = useRef(null)
  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current) }, [])
  const invalidMsg = revValidateCycleDraft(draft)
  const dirty = JSON.stringify(draft) !== initialJsonRef.current
  const isPlanEdit = Boolean(targetPlan && targetPlan.id)
  const doClose = () => {
    if (closing) return
    setClosing(true)
    closeTimerRef.current = setTimeout(() => { closeTimerRef.current = null; if (onClose) onClose() }, 400)
  }
  const requestClose = () => {
    if (saving || closing) return
    if (dirty && !confirmDiscard) { setConfirmDiscard(true); return }
    doClose()
  }
  const save = async () => {
    if (saving || invalidMsg) return
    setSaving(true)
    setError('')
    try {
      await revSaveCycle(ctx, draft, cycle, progresses, plans, targetPlan && targetPlan.id)
      if (typeof onSaved === 'function') await onSaved()
      if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      if (typeof onRefresh === 'function') await onRefresh()
      ctx.showToast(isPlanEdit
        ? '已保存，这份计划从明天起生效，今天不变'
        : (draft.syncDefault ? '已保存周期与新计划默认节奏，明天起生效' : '已保存周期，明天起生效，今天不变'))
      doClose()
    } catch (err) {
      setError(humanError(err))
      if (typeof onRefresh === 'function') onRefresh()
    } finally {
      setSaving(false)
    }
  }
  const removeCycle = async () => {
    if (saving || closing) return
    setSaving(true)
    setError('')
    try {
      const removed = await revDeleteCycleData(progresses, plans)
      ctx.showToast(removed.plans > 0 ? `已删除当前周期和 ${removed.plans} 份计划` : '已删除当前周期，回到首次开始状态')
      if (typeof onSaved === 'function') await onSaved()
      if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      if (typeof onRefresh === 'function') await onRefresh()
      doClose()
    } catch (err) {
      setError(humanError(err))
      if (typeof onRefresh === 'function') onRefresh()
    } finally {
      setSaving(false)
    }
  }
  const footer = h(React.Fragment, null,
    h('span', { className: 'd-foot-note' }, h(Icon, { name: 'info', size: 14 }), h('span', null, isPlanEdit ? '保存后这份计划从明天起生效，今天不变' : '保存后周期与计划从明天起生效，今天不变')),
    h('div', { className: 'd-foot-btns' },
      h('button', { type: 'button', className: 'kp-btn', disabled: saving || closing, onClick: requestClose }, '取消'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: saving || closing || Boolean(invalidMsg), onClick: () => void save() }, saving ? h('span', { className: 'spinner', 'aria-hidden': 'true' }) : null, saving ? '保存中…' : '保存')))
  return h(RevDrawerFrame, {
    title: title || '修改周期',
    onClose: requestClose,
    closeDisabled: saving || closing,
    open: !closing,
    footer,
  },
  h(React.Fragment, null,
    confirmDiscard ? h('div', { className: 'discard-bar', role: 'alert' },
      h('span', null, '有未保存的修改，确定离开吗？'),
      h('div', { className: 'discard-bar-btns' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: saving, onClick: doClose }, '放弃修改'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setConfirmDiscard(false) }, '继续编辑'))) : null,
    error ? h('div', { className: 'kp-note kp-note-red', role: 'alert' }, h('div', { className: 'kp-note-left' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, error))) : null,
    confirmDeleteCycle ? h('div', { className: 'inline-confirm-bar is-warn', role: 'alert' },
      h('span', null, '删除当前周期会同时删除其下进行中的计划（已完成的答题记录保留），回到首次开始状态。'),
      h('div', { className: 'discard-bar-btns' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger-ghost', disabled: saving, onClick: () => void removeCycle() }, saving ? '删除中…' : '确认删除周期'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: saving, onClick: () => setConfirmDeleteCycle(false) }, '取消')))
      : h('div', null, h('button', { type: 'button', className: 'kp-linkbtn kp-linkbtn-danger', disabled: saving, onClick: () => setConfirmDeleteCycle(true) }, '删除当前周期')),
    h(CycleFields, {
      draft, setDraft, progresses, cycle,
      onGradeTermChange: (value) => setDraft((prev) => Object.assign({}, prev, { gradeTerm: value, allUnits: {}, selectedUnits: {}, textbooks: {}, bookChoices: {} })),
    })))
}

/* ------------------------- Module review settings -------------------------- */

function ReviewSettingsDrawer({ ctx, prefs, cycle, progresses, plans, initialPanel, onClose, onSaved, onRefresh }) {
  const isParent = ctx && ctx.role === 'parent'
  const base = {
    reviewPlanSize: Number((prefs && prefs.reviewPlanSize) || 3),
    reviewPlanMinutes: Number((prefs && prefs.reviewPlanMinutes) || 10),
    reviewAutonomy: (prefs && prefs.reviewAutonomy) || 'auto',
    reviewPausedSubjects: Array.isArray(prefs && prefs.reviewPausedSubjects) ? prefs.reviewPausedSubjects.slice() : [],
  }
  const [panel, setPanel] = useState(initialPanel === 'cycle' ? 'cycle' : 'root')
  const [rootDraft, setRootDraft] = useState(base)
  const [cycleDraft, setCycleDraft] = useState(() => makeCycleDraft(cycle, progresses, plans, prefs))
  const cycleInitialRef = useRef(JSON.stringify(makeCycleDraft(cycle, progresses, plans, prefs)))
  const [saving, setSaving] = useState(false)
  const [closing, setClosing] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [error, setError] = useState('')
  const closeTimerRef = useRef(null)
  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current) }, [])
  const rootDirty = Number(rootDraft.reviewPlanSize) !== base.reviewPlanSize
    || Number(rootDraft.reviewPlanMinutes) !== base.reviewPlanMinutes
    || (rootDraft.reviewAutonomy || 'auto') !== base.reviewAutonomy
    || JSON.stringify(rootDraft.reviewPausedSubjects || []) !== JSON.stringify(base.reviewPausedSubjects || [])
  const cycleInvalid = revValidateCycleDraft(cycleDraft)
  const dirty = panel === 'root' ? rootDirty : JSON.stringify(cycleDraft) !== cycleInitialRef.current
  const doClose = () => {
    if (closing) return
    setClosing(true)
    closeTimerRef.current = setTimeout(() => { closeTimerRef.current = null; if (onClose) onClose() }, 400)
  }
  const requestClose = () => {
    if (saving || closing) return
    if (dirty && !confirmDiscard) { setConfirmDiscard(true); return }
    doClose()
  }
  const saveRoot = async () => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const body = {
        reviewPlanSize: Number(rootDraft.reviewPlanSize),
        reviewPlanMinutes: Number(rootDraft.reviewPlanMinutes),
        reviewAutonomy: rootDraft.reviewAutonomy || 'auto',
        reviewPausedSubjects: (rootDraft.reviewPausedSubjects || []).slice(),
      }
      const saved = await api('PUT', '/preferences', body)
      if (typeof onSaved === 'function') await onSaved(saved || Object.assign({}, prefs || {}, body))
      if (ctx && typeof ctx.reloadPrefs === 'function') ctx.reloadPrefs()
      if (typeof onRefresh === 'function') await onRefresh()
      if (ctx && typeof ctx.showToast === 'function') ctx.showToast('复习设置已保存')
      doClose()
    } catch (err) { setError(humanError(err)) } finally { setSaving(false) }
  }
  const saveCyclePanel = async () => {
    if (saving || cycleInvalid) return
    setSaving(true)
    setError('')
    try {
      await revSaveCycle(ctx, cycleDraft, cycle, progresses, plans, null)
      if (cycleDraft.syncDefault) {
        setRootDraft((prev) => Object.assign({}, prev, { reviewPlanSize: Number(cycleDraft.dailyTasks), reviewPlanMinutes: Number(cycleDraft.dailyMinutes) }))
      }
      if (typeof onRefresh === 'function') await onRefresh()
      if (ctx && typeof ctx.showToast === 'function') ctx.showToast('周期已更新')
      setPanel('root')
    } catch (err) {
      setError(humanError(err))
      if (typeof onRefresh === 'function') onRefresh()
    } finally { setSaving(false) }
  }
  const togglePaused = (subject) => {
    setRootDraft((prev) => {
      const list = Array.isArray(prev.reviewPausedSubjects) ? prev.reviewPausedSubjects : []
      const next = list.indexOf(subject) >= 0 ? list.filter((s) => s !== subject) : list.concat([subject])
      return Object.assign({}, prev, { reviewPausedSubjects: next })
    })
  }
  const headerBack = panel === 'cycle'
    ? h('button', { type: 'button', className: 'd-back-btn', 'aria-label': '返回复习设置', onClick: () => { if (!saving) { setPanel('root'); setError('') } } }, h(Icon, { name: 'arrowLeft', size: 15 }), h('span', null, '返回复习设置'))
    : null
  let body = null
  if (panel === 'cycle') {
    body = h(React.Fragment, null,
      error ? h('div', { className: 'kp-note kp-note-red', role: 'alert' }, h('div', { className: 'kp-note-left' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, error))) : null,
      h(CycleFields, {
        draft: cycleDraft, setDraft: setCycleDraft, progresses, cycle,
        onGradeTermChange: (value) => setCycleDraft((prev) => Object.assign({}, prev, { gradeTerm: value, allUnits: {}, selectedUnits: {}, textbooks: {}, bookChoices: {} })),
      }))
  } else {
    const hasCycle = Boolean(cycle && cycle.subjects && cycle.subjects.length)
    body = h(React.Fragment, null,
      confirmDiscard ? h('div', { className: 'discard-bar', role: 'alert' },
        h('span', null, '有未保存的修改，确定离开吗？'),
        h('div', { className: 'discard-bar-btns' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: saving, onClick: doClose }, '放弃修改'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setConfirmDiscard(false) }, '继续编辑'))) : null,
      error ? h('div', { className: 'kp-note kp-note-red', role: 'alert' }, h('div', { className: 'kp-note-left' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, error))) : null,
      h('section', { className: 'd-section', style: { borderTop: 0, marginTop: 0, paddingTop: 0 } },
        h('h3', null, '当前复习周期'),
        hasCycle ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          h('p', { style: { margin: 0, fontSize: '13.5px', color: 'var(--kp-ink)', fontWeight: 600 } }, `${srFmtRange(cycle.startDate, cycle.endDate)} · ${cycle.title}`),
          h('p', { style: { margin: 0, fontSize: '13px', color: '#475569' } }, `每天 ${cycle.dailyTasks} 题 / ${cycle.dailyMinutes} 分钟 · ${srRestText(cycle.skipWeekdays)}`),
          h('p', { style: { margin: 0, fontSize: '12.5px', color: '#475569' } }, `复习范围：${cycle.subjects.join('、')}`),
          h('div', null, h('button', { type: 'button', className: 'kp-btn kp-btn-soft', disabled: saving, onClick: () => { const next = makeCycleDraft(cycle, progresses, plans, prefs); cycleInitialRef.current = JSON.stringify(next); setCycleDraft(next); setPanel('cycle'); setError(''); setConfirmDiscard(false) } }, h(Icon, { name: 'calendar', size: 15 }), '修改周期')))
          : h('p', { className: 'kp-sub', style: { margin: 0 } }, '还没有进行中的复习周期。')),
      h('section', { className: 'd-section' },
        h('h3', null, '以后新计划的默认节奏', h(RevHelp, { label: '新计划默认节奏', tip: '只影响以后新建的计划，不会改动当前正在进行的复习周期。' })),
        h('div', { className: 'd-form-stack' },
          h('div', { className: 'stepper-row' },
            h('span', { className: 'stepper-label' }, '每天默认题量'),
            h(RevStepper, { value: rootDraft.reviewPlanSize, min: 1, max: SR_MAX_DAILY_TASKS, step: 1, unit: '题', label: '每天默认题量', onChange: (value) => setRootDraft((prev) => Object.assign({}, prev, { reviewPlanSize: value })) })),
          h('div', { className: 'stepper-row' },
            h('span', { className: 'stepper-label' }, '每天默认时长'),
            h(RevStepper, { value: rootDraft.reviewPlanMinutes, min: 5, max: SR_MAX_DAILY_MINUTES, step: 5, unit: '分钟', label: '每天默认时长', onChange: (value) => setRootDraft((prev) => Object.assign({}, prev, { reviewPlanMinutes: value })) })))),
      h('section', { className: 'd-section' },
        h('h3', null, '参与方式'),
        h('div', { className: 'autonomy-grid', role: 'group', 'aria-label': '参与方式' },
          ['auto', 'together', 'solo'].map((value) => h('button', {
            key: value, type: 'button',
            className: cx('autonomy-btn', (rootDraft.reviewAutonomy || 'auto') === value ? 'is-active' : ''),
            'aria-pressed': (rootDraft.reviewAutonomy || 'auto') === value ? 'true' : 'false',
            onClick: () => setRootDraft((prev) => Object.assign({}, prev, { reviewAutonomy: value })),
          }, SR_AUTONOMY_LABEL[value]))),
        h('p', { className: 'd-days-note', style: { marginTop: '8px' } },
          rootDraft.reviewAutonomy === 'together' ? '先给复习建议，家长或孩子确认后再排进日历。'
            : rootDraft.reviewAutonomy === 'solo' ? '让孩子自己挑今天做什么，系统只给推荐。'
              : '系统直接排好每天的题，孩子打开就能做。')),
      h('section', { className: 'd-section' },
        h('h3', null, '暂停复习的学科', h(RevHelp, { label: '暂停复习的学科', tip: '暂停后不再自动排进新题，已有错题和记录保留。' })),
        h('div', { className: 'd-form-stack' },
          SR_SUBJECTS.map((subject) => {
            const paused = (rootDraft.reviewPausedSubjects || []).indexOf(subject) >= 0
            return h('div', { key: subject, className: 'stepper-row' },
              h('span', { className: 'stepper-label' }, subject, paused ? h('span', { className: 'kp-badge kp-badge-grey', style: { marginLeft: '6px' } }, '已暂停') : null),
              h('label', { className: 'kp-toggle' },
                h('input', { type: 'checkbox', checked: paused, 'aria-label': `暂停${subject}复习`, onChange: () => togglePaused(subject) }),
                h('span', { className: 'kp-toggle-track', 'aria-hidden': 'true' })))
          }))))
  }
  let footer = null
  if (panel === 'cycle') {
    footer = h(React.Fragment, null,
      h('span', { className: 'd-foot-note' }, h(Icon, { name: 'info', size: 14 }), h('span', null, '保存后新计划明天生效，今天不变')),
      h('div', { className: 'd-foot-btns' },
        h('button', { type: 'button', className: 'kp-btn', disabled: saving, onClick: () => { setPanel('root'); setError('') } }, '返回'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: saving || Boolean(cycleInvalid), onClick: () => void saveCyclePanel() }, saving ? h('span', { className: 'spinner', 'aria-hidden': 'true' }) : null, saving ? '保存中…' : '保存')))
  } else {
    footer = h(React.Fragment, null,
      h('span', { className: 'd-foot-note' }, rootDirty ? '有未保存的修改' : '默认节奏只影响以后新建的计划'),
      h('div', { className: 'd-foot-btns' },
        h('button', { type: 'button', className: 'kp-btn', disabled: saving, onClick: requestClose }, '取消'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: saving, onClick: () => void saveRoot() }, saving ? h('span', { className: 'spinner', 'aria-hidden': 'true' }) : null, saving ? '保存中…' : '保存复习设置')))
  }
  return h(RevDrawerFrame, {
    title: panel === 'cycle' ? '修改周期' : '复习设置',
    onClose: requestClose,
    closeDisabled: saving || closing,
    backButton: headerBack,
    bodyKey: panel,
    bodyClass: panel === 'cycle' ? 'panel-anim' : 'panel-anim-back',
    footer,
  }, body)
}

/* ------------------------------ Modals ------------------------------------ */

function RevModalFrame({ title, onClose, closeDisabled, children, footer, wide, headerExtra }) {
  const entered = useSlideTransition(true)
  const dialogRef = useRef(null)
  const restoreFocusRef = useRef(null)
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return undefined
    const previousOverflow = document.body.style.overflow
    restoreFocusRef.current = document.activeElement || null
    document.body.style.overflow = 'hidden'
    const el = dialogRef.current
    if (el && typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }) } catch (_) { /* ignore */ }
    }
    return () => {
      document.body.style.overflow = previousOverflow
      const restore = restoreFocusRef.current
      if (restore && typeof restore.focus === 'function') {
        try { restore.focus({ preventScroll: true }) } catch (_) { /* ignore */ }
      }
    }
  }, [])
  const onModalKeyDown = (event) => {
    if (event.key === 'Escape') {
      if (!closeDisabled && onClose) {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        onClose()
      }
      return
    }
    if (event.key !== 'Tab') return
    const modal = dialogRef.current
    if (!modal || typeof modal.querySelectorAll !== 'function' || typeof document === 'undefined') return
    const focusables = Array.prototype.slice.call(modal.querySelectorAll('button:not(:disabled), input:not(:disabled):not([type="file"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'))
    if (focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) { if (event.preventDefault) event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { if (event.preventDefault) event.preventDefault(); first.focus() }
  }
  return h(DrawerPortal, null,
    h('div', { className: 'kp-rev-overlay-root' },
      h('div', { className: cx('kp-rev-backdrop', 'is-modal', entered ? 'is-open' : ''), role: 'presentation' },
        h('div', {
          ref: dialogRef, className: cx('kp-rev-modal', wide ? 'kp-rev-modal-wide' : '', entered ? 'is-open' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabIndex: -1,
          onKeyDown: onModalKeyDown,
        },
        h('div', { className: 'd-head' },
          h('div', { className: cx('d-head-left', headerExtra ? 'has-extra' : '') }, h('h2', null, title), headerExtra || null),
          onClose ? h('button', { type: 'button', className: 'kp-icon-btn', disabled: Boolean(closeDisabled), 'aria-label': `关闭${title}`, onClick: () => { if (!closeDisabled) onClose() } }, h(Icon, { name: 'close', size: 18 })) : null),
        h('div', { className: 'd-body' }, children),
        footer ? h('div', { className: 'd-foot' }, footer) : null))))
}

/* ------------------------- Material modals --------------------------------- */

function MaterialUploadModal({ ctx, onClose, onSaved, initialSubject, initialGradeTerm }) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('supplement')
  const [subject, setSubject] = useState(() => (initialSubject && SR_SUBJECTS.indexOf(initialSubject) >= 0 ? initialSubject : '数学'))
  const [gradeTerm, setGradeTerm] = useState(() => initialGradeTerm || '三年级上')
  const [required, setRequired] = useState(false)
  const [note, setNote] = useState('')
  const [text, setText] = useState('')
  const [imageRefs, setImageRefs] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const uploadImage = async (fileList) => {
    const files = Array.prototype.slice.call(fileList || [])
    if (files.length === 0) return
    setError('')
    try {
      const next = imageRefs.slice()
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file)
        const uploaded = await api('POST', '/uploads', { dataUrl })
        if (uploaded && uploaded.ref) next.push(uploaded.ref)
      }
      setImageRefs(next)
    } catch (err) { setError(humanError(err)) }
  }
  const submit = async () => {
    setError('')
    if (!text.trim() && imageRefs.length === 0) { setError('请粘贴文本或上传图片。'); return }
    setBusy(true)
    try {
      const result = await api('POST', '/review/materials', {
        title: title.trim() || undefined, kind, subject, gradeTerm, required, note: note.trim() || null,
        text, imageRefs, parse: true,
      })
      if (result && result.aiStatus === 'running' && result.pendingAiRunId) void srTrackAgentRun(ctx, result.pendingAiRunId)
      ctx.showToast(result && result.aiStatus === 'running' ? '已上传，正在整理材料…' : '已上传教辅材料')
      if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      if (typeof onSaved === 'function') onSaved(result && result.material ? result.material : result)
      onClose()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  const footer = [
    h('button', { key: 'cancel', type: 'button', className: 'kp-btn kp-btn-ghost', disabled: busy, onClick: onClose }, '取消'),
    h('button', { key: 'ok', type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => void submit() }, h(Icon, { name: 'upload', size: 14 }), busy ? '上传中…' : ' 上传并解析'),
  ]
  return h(Modal, { title: '上传教辅材料', subtitle: '支持图片、PDF 识别或文本粘贴；上传前请裁剪姓名与学校信息。', onClose: busy ? null : onClose, footer, className: 'kp-sr-modal' },
    error ? h('div', { className: 'kp-sr-field-error', role: 'alert' }, h(Icon, { name: 'alert', size: 14 }), error) : null,
    h('div', { className: 'kp-sr-field-grid' },
      h('label', { className: 'kp-sr-field kp-sr-field-full' }, h('span', null, '材料名称'),
        h('input', { className: 'kp-input', value: title, maxLength: 120, onChange: (e) => setTitle(e.target.value), placeholder: '例如：分数专项练习（教辅）' })),
      h('label', { className: 'kp-sr-field' }, h('span', null, '材料类别'),
        h('select', { className: 'kp-input', value: kind, 'aria-label': '材料类别', onChange: (e) => setKind(e.target.value) },
          Object.keys(SR_MATERIAL_KIND_LABEL).map((key) => h('option', { key, value: key }, SR_MATERIAL_KIND_LABEL[key])))),
      h('label', { className: 'kp-sr-field' }, h('span', null, '备注（可选）'),
        h('input', { className: 'kp-input', value: note, maxLength: 200, onChange: (e) => setNote(e.target.value), placeholder: '如：周五前做完' })),
      h('label', { className: 'kp-sr-field' }, h('span', null, '学科'),
        h('select', { className: 'kp-input', value: subject, 'aria-label': '学科', onChange: (e) => setSubject(e.target.value) },
          SR_SUBJECTS.map((name) => h('option', { key: name, value: name }, name)))),
      h('label', { className: 'kp-sr-field' }, h('span', null, '年级学期'),
        h('input', { className: 'kp-input', value: gradeTerm, onChange: (e) => setGradeTerm(e.target.value), placeholder: '如 三年级上' }))),
    h('div', { className: 'kp-sr-formblock' },
      h('span', { className: 'kp-sr-label' }, '文件 / 文本'),
      h('div', { className: 'kp-sr-actions' },
        h('label', { className: 'kp-btn kp-btn-sm kp-sr-filebtn' }, h(Icon, { name: 'image', size: 14 }), ' 添加图片',
          h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, className: 'kp-hidden-file', onChange: (e) => { void uploadImage(e.target.files); e.target.value = '' } })),
        imageRefs.length > 0 ? h('span', { className: 'kp-sr-tiny' }, `已添加 ${imageRefs.length} 张图片，解析时会调用 OCR`) : h('span', { className: 'kp-sr-tiny' }, '还未添加图片')),
      h('textarea', { className: 'kp-input kp-sr-textarea', rows: 4, value: text, 'aria-label': '教辅材料文本', onChange: (e) => setText(e.target.value), placeholder: '或直接粘贴教辅材料文本…' })),
    h('label', { className: 'kp-sr-check-pill', style: { alignSelf: 'flex-start' } },
      h('input', { type: 'checkbox', checked: required, onChange: (e) => setRequired(e.target.checked) }),
      ' 标为必做（题目全部进入计划）'),
    h(SrNote, { tone: 'amber', icon: 'lock' }, '材料内容会发送到你配置的 OCR 端点与 AI 解析服务；原文件仅保存在本地，上传前请裁剪姓名与学校信息。'))
}

function MaterialEditModal({ ctx, material, onClose, onSaved }) {
  const parsed = (material && material.parsed) || {}
  const [text, setText] = useState(parsed.text || (material && material.text) || '')
  const [summary, setSummary] = useState(parsed.summary || '')
  const [questionsText, setQuestionsText] = useState(() => JSON.stringify(Array.isArray(parsed.questions) ? parsed.questions : [], null, 2))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (!material) return
    setBusy(true); setError('')
    try {
      const body = { text, summary: summary || null }
      if (String(questionsText || '').trim()) {
        let questions
        try { questions = JSON.parse(questionsText) } catch (_) { throw new Error('题目 JSON 格式不正确，请检查括号与引号。') }
        if (!Array.isArray(questions)) throw new Error('题目 JSON 必须是数组。')
        body.questions = questions
      }
      const res = await api('PATCH', `/review/materials/${encodeURIComponent(material.id)}?role=${ctx.role}`, body)
      ctx.showToast('已保存手动修正并生成新的解析版本')
      if (typeof onSaved === 'function') onSaved(res && res.material ? res.material : null)
      onClose()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  const footer = [
    h('button', { key: 'cancel', type: 'button', className: 'kp-btn kp-btn-ghost', disabled: busy, onClick: onClose }, '取消'),
    h('button', { key: 'ok', type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => void save() }, busy ? '保存中…' : '保存'),
  ]
  return h(Modal, { title: '手动修正材料', subtitle: '保存后会生成新的解析版本；已生成的计划快照不变，除非手动同步上下文。', wide: true, className: 'kp-sr-modal', onClose: busy ? null : onClose, footer },
    error ? h('div', { className: 'kp-sr-field-error', role: 'alert' }, h(Icon, { name: 'alert', size: 14 }), error) : null,
    h('div', { className: 'kp-sr-form' },
      h('label', { className: 'kp-sr-field' }, h('span', null, '材料文本'), h('textarea', { className: 'kp-input kp-sr-textarea', rows: 8, value: text, onChange: (e) => setText(e.target.value) })),
      h('label', { className: 'kp-sr-field' }, h('span', null, '摘要（可选）'), h('input', { className: 'kp-input', value: summary, maxLength: 500, onChange: (e) => setSummary(e.target.value) })),
      h('label', { className: 'kp-sr-field' }, h('span', null, '题目列表（JSON，可选）'), h('textarea', { className: 'kp-input kp-sr-textarea', rows: 6, value: questionsText, onChange: (e) => setQuestionsText(e.target.value), placeholder: '[{"stem":"…","answer":"…","knowledgePoints":[{"name":"…"}]}]' }))))
}

/* --------------------- Shared small presentational bits -------------------- */

function SrNote({ tone, icon, children }) {
  const cls = cx('kp-sr-note', tone ? `kp-sr-note-${tone}` : '')
  return h('div', { className: cls, role: tone === 'rose' ? 'alert' : undefined },
    icon ? h(Icon, { name: icon, size: 15 }) : null,
    h('span', null, children))
}

function SrTaskChips({ item }) {
  const tierTone = item.tier === 'focus' ? 'kp-sr-chip-amber' : (item.tier === 'bonus' ? 'kp-sr-chip-muted' : 'kp-sr-chip-blue')
  const kindTone = item.taskKind === 'diagnose' ? 'kp-sr-chip-teal' : item.taskKind === 'check' ? 'kp-sr-chip-green' : item.taskKind === 'mistake-fix' ? 'kp-sr-chip-amber' : 'kp-sr-chip-blue'
  const firstQuestion = item.questions && item.questions[0] ? item.questions[0] : null
  const sourceKind = firstQuestion ? firstQuestion.refKind : null
  return h('span', { className: 'kp-sr-chips' },
    h('span', { className: cx('kp-sr-chip kp-sr-chip-sm', tierTone) }, SR_TIER_LABEL[item.tier] || item.tier),
    h('span', { className: cx('kp-sr-chip kp-sr-chip-sm', kindTone) }, SR_TASK_LABEL[item.taskKind] || item.taskKind),
    sourceKind && sourceKind !== 'bank' ? h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, SR_REF_LABEL[sourceKind] || sourceKind) : null,
    item.mode === 'together' ? h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-amber' }, '亲子共做') : null)
}

function srQuestionKey(question) {
  if (!question) return ''
  if (question.refKind === 'material') return `material:${question.materialId || ''}:${question.materialQuestionId || ''}`
  if (question.refKind === 'mistake') return `mistake:${question.mistakeId || ''}`
  return `bank:${question.questionId || ''}`
}

/* ---------------------------- Review activity heatmap --------------------- */

const REVIEW_EXECUTION_KINDS = [
  { key: 'login', label: '登录', icon: 'user', className: 'is-login' },
  { key: 'task_start', label: '开始做题', icon: 'play', className: 'is-task-start' },
  { key: 'answer', label: '完成作答', icon: 'check', className: 'is-answer' },
  { key: 'print', label: '打印练习', icon: 'print', className: 'is-print' },
]
const REVIEW_WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六']

function reviewActivityDateLabel(iso) {
  const parts = String(iso || '').split('-').map(Number)
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return String(iso || '')
  const date = new Date(parts[0], parts[1] - 1, parts[2])
  return `${parts[1]}月${parts[2]}日 · 周${REVIEW_WEEKDAY_NAMES[date.getDay()]}`
}

function ReviewActivityCard({ activity }) {
  const [selectedDate, setSelectedDate] = useState('')
  if (!activity || !Array.isArray(activity.days) || activity.days.length === 0) {
    return h('section', { className: 'kp-card kp-activity-card', 'aria-label': '复习执行热力图' },
      h('div', { className: 'kp-sr-skel kp-sr-skel-row' }))
  }
  const data = activity
  const days = data.days
  const todayKey = data.today || srTodayKey()
  const weeks = Math.max(1, Math.ceil(days.length / 7))
  const monthLabels = []
  for (let week = 0; week < weeks; week += 1) {
    const weekDays = days.slice(week * 7, week * 7 + 7)
    const boundary = weekDays.find((day) => String(day.date || '').endsWith('-01'))
    if (boundary) monthLabels.push({ week, month: Number(boundary.date.slice(5, 7)), label: `${Number(boundary.date.slice(5, 7))}月` })
  }
  if (!monthLabels.some((entry) => entry.week <= 2)) {
    const firstMonth = Number(String(days[0].date || '').slice(5, 7))
    if (firstMonth) monthLabels.unshift({ week: 0, month: firstMonth, label: `${firstMonth}月` })
  }
  const selectedKey = selectedDate && days.some((day) => day.date === selectedDate) ? selectedDate : todayKey
  const activeDay = days.find((day) => day.date === selectedKey) || days.find((day) => day.date === todayKey) || days[days.length - 1]
  const dayKinds = (activeDay && activeDay.kinds) || {}
  const totalCount = Number(data.totalCount || 0)
  const activeDays = Number(data.activeDays || 0)
  const todayCount = Number(data.todayCount || 0)
  const currentStreak = Number(data.currentStreak || 0)
  const longestStreak = Number(data.longestStreak || 0)
  const rangeLabel = data.rangeLabel || (weeks >= 52 ? '近一年' : `近 ${weeks} 周`)
  const stats = [
    { key: 'streak', label: '连续执行', value: currentStreak, unit: '天', sub: todayCount > 0 ? `今天已执行 ${todayCount} 次` : '今天还没有执行记录' },
    { key: 'active', label: '活跃天数', value: activeDays, unit: '天', sub: '有执行的天数' },
    { key: 'total', label: '累计执行', value: totalCount, unit: '次', sub: rangeLabel },
    { key: 'longest', label: '最长连续', value: longestStreak, unit: '天', sub: '保持每天一点点' },
  ]
  const cellTitle = (day) => {
    const kinds = day.kinds || {}
    return `${day.date} · 共 ${day.count || 0} 次\n登录 ${kinds.login || 0} · 开始做题 ${kinds.task_start || 0} · 完成作答 ${kinds.answer || 0} · 打印 ${kinds.print || 0}`
  }
  return h('section', { className: 'kp-card kp-activity-card', 'aria-labelledby': 'review-activity-title' },
    h('div', { className: 'kp-card-head kp-activity-head' },
      h('div', null,
        h('div', { className: 'kp-activity-title-wrap' },
          h('h2', { className: 'kp-card-title', id: 'review-activity-title' }, '复习执行热力图'),
          h('span', { className: 'kp-help-wrap kp-title-help' },
            h('span', { className: 'kp-help-dot', tabIndex: 0, role: 'img', 'aria-label': '查看执行热力图的统计说明' }, '?'),
            h('span', { className: 'kp-help-tip', role: 'tooltip' },
              h('strong', null, '哪些动作算一次执行？'),
              h('span', null, '登录：每天首次打开 KidPilot 记 1 次。'),
              h('span', null, '开始做题：进入一组题开始做，同一组题当天只记 1 次。'),
              h('span', null, '完成作答：每判定一道题记 1 次（含历史答题记录）。'),
              h('span', null, '打印练习：每发起一次打印排版记 1 次。')))),
        h('p', { className: 'kp-activity-sub' }, `把复习里的每一次行动留在格子里 · ${rangeLabel}`)),
      h('span', { className: 'kp-activity-today-pill' }, todayCount > 0 ? `今天 ${todayCount} 次` : '今天还没开始')),
    h('div', { className: 'kp-activity-summary' }, stats.map((item) => h('div', { key: item.key, className: 'kp-activity-stat' },
      h('span', { className: 'kp-activity-stat-label' }, item.label),
      h('span', { className: 'kp-activity-stat-value' }, String(item.value), h('small', null, item.unit)),
      h('span', { className: 'kp-activity-stat-sub' }, item.sub)))),
    h('div', { className: 'kp-activity-chart', role: 'group', 'aria-label': `${rangeLabel}复习执行热力图` },
      h('div', { className: 'kp-activity-weekdays', 'aria-hidden': 'true' }, ['一', '', '三', '', '五', '', '日'].map((label, index) => h('span', { key: index }, label))),
      h('div', { className: 'kp-activity-main' },
        h('div', { className: 'kp-activity-months', 'aria-hidden': 'true', style: { gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` } },
          monthLabels.map((entry) => h('span', { key: `${entry.week}-${entry.label}`, className: 'kp-activity-month', style: { gridColumnStart: String(entry.week + 1) } }, entry.label))),
        h('div', { className: 'kp-activity-grid', style: { gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` } }, days.map((day) => {
          const future = day.date > todayKey
          const isSelected = activeDay && day.date === activeDay.date
          return h('button', {
            key: day.date,
            type: 'button',
            className: cx('kp-activity-cell', `is-level-${Number(day.level || 0)}`, day.date === todayKey ? 'is-today' : '', isSelected ? 'is-selected' : '', future ? 'is-future' : ''),
            disabled: future,
            'aria-label': `${reviewActivityDateLabel(day.date)}，执行 ${day.count || 0} 次`,
            'aria-pressed': isSelected ? 'true' : 'false',
            title: cellTitle(day),
            onClick: () => { if (!future) setSelectedDate(day.date) },
          })
        }))),
      h('div', { className: 'kp-activity-legend', 'aria-label': '热力图颜色图例' },
        h('span', null, '少'),
        [0, 1, 2, 3, 4].map((level) => h('i', { key: level, className: `kp-activity-swatch is-level-${level}` })),
        h('span', null, '多'))),
    h('div', { className: 'kp-activity-detail', role: 'status', 'aria-live': 'polite' },
      h('div', { className: 'kp-activity-detail-head' },
        h('strong', { className: 'kp-activity-detail-date' }, activeDay ? reviewActivityDateLabel(activeDay.date) : ''),
        activeDay && activeDay.date === todayKey ? h('span', { className: 'kp-badge kp-badge-primary' }, '今天') : null,
        h('span', { className: 'kp-activity-detail-total' }, activeDay ? `共执行 ${activeDay.count || 0} 次` : '')),
      activeDay && Number(activeDay.count || 0) === 0
        ? h('span', { className: 'kp-activity-empty' }, '这天没有执行记录。')
        : null,
      h('div', { className: 'kp-activity-breakdown' }, REVIEW_EXECUTION_KINDS.map((kind) => {
        const count = Number(dayKinds[kind.key] || 0)
        return h('span', { key: kind.key, className: cx('kp-activity-kind', kind.className, count > 0 ? 'is-on' : '') },
          h('i', { className: 'kp-activity-kind-dot', 'aria-hidden': 'true' }),
          h(Icon, { name: kind.icon, size: 13 }),
          h('span', null, kind.label),
          h('strong', null, String(count)))
      }))))
}

/* --------------------------------- ReviewView ------------------------------ */

function ReviewView({ ctx }) {
  const role = ctx.role === 'parent' ? 'parent' : 'student'
  const isParent = role === 'parent'
  const [tab, setTab] = useState('today')
  const [today, setToday] = useState(null)
  const [todayLoading, setTodayLoading] = useState(true)
  const [localError, setLocalError] = useState(null)
  const [plans, setPlans] = useState([])
  const [planDetail, setPlanDetail] = useState(null)
  const [planDetailId, setPlanDetailId] = useState(null)
  const [materials, setMaterials] = useState([])
  const [materialDetail, setMaterialDetail] = useState(null)
  const [materialDetailId, setMaterialDetailId] = useState(null)
  const [progresses, setProgresses] = useState([])
  const [progressesLoaded, setProgressesLoaded] = useState(false)
  const [plansLoaded, setPlansLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [session, setSession] = useState(null)
  const [materialFilter, setMaterialFilter] = useState('all')
  const [autoReplanDismissed, setAutoReplanDismissed] = useState(false)
  const [cycleDrawer, setCycleDrawer] = useState(null) // { title, targetPlan }
  const [settingsDrawer, setSettingsDrawer] = useState(null) // { initialPanel }
  const [uploadOpen, setUploadOpen] = useState(null)
  const [editMaterial, setEditMaterial] = useState(null)
  const [inlineConfirm, setInlineConfirm] = useState('')
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [selectedDay, setSelectedDay] = useState(() => srTodayKey())
  const [calYear, setCalYear] = useState(() => srParseDateKey(srTodayKey()).getFullYear())
  const [calMonth, setCalMonth] = useState(() => srParseDateKey(srTodayKey()).getMonth() + 1)
  const [highlightPlanId, setHighlightPlanId] = useState(null)
  const [replanNotice, setReplanNotice] = useState('')
  const signalRef = useRef(0)
  const [printSelectMode, setPrintSelectMode] = useState(false)
  const [printSelected, setPrintSelected] = useState([])
  const [printStarting, setPrintStarting] = useState(false)
  const [todayFilters, setTodayFiltersState] = useState({ subject: [], plan: [], taskKind: [], tier: [], state: [], source: [], topic: [] })
  const [sessionShowAnswer, setSessionShowAnswer] = useState(false)
  const [activity, setActivity] = useState(null)
  const [createPlanOpen, setCreatePlanOpen] = useState(false)
  // Appended after existing states: tests address ReviewView states by fixed index.
  const [todayFiltersOpen, setTodayFiltersOpen] = useState(false)

  const withRole = (path) => `${path}${path.includes('?') ? '&' : '?'}role=${role}`

  const loadToday = useCallback(async () => {
    try {
      const data = await api('GET', withRole('/review/today'))
      setToday(data)
      setLocalError(null)
    } catch (error) { setLocalError(error) } finally { setTodayLoading(false) }
  }, [role])

  const loadPlans = useCallback(async () => {
    try {
      const data = await api('GET', withRole('/review/plans'))
      setPlans(Array.isArray(data.items) ? data.items : [])
      setPlansLoaded(true)
      return data
    } catch (error) { setLocalError(error); setPlansLoaded(true); return null }
  }, [role])

  const loadMaterials = useCallback(async () => {
    try {
      const data = await api('GET', withRole('/review/materials'))
      setMaterials(Array.isArray(data.items) ? data.items : [])
      return data
    } catch (error) { setLocalError(error); return null }
  }, [role])

  const loadActivity = useCallback(async () => {
    try {
      const data = await api('GET', withRole('/review/activity?weeks=53'))
      setActivity(data)
      return data
    } catch (error) { setLocalError(error); return null }
  }, [role])

  const loadProgresses = useCallback(async () => {
    try {
      const data = await api('GET', '/review/progress')
      const items = Array.isArray(data.items) ? data.items : []
      setProgresses(items)
      setProgressesLoaded(true)
      return items
    } catch (error) { setLocalError(error); setProgressesLoaded(true); return [] }
  }, [])

  const openPlan = useCallback(async (planId) => {
    setPlanDetailId(planId)
    setPlanDetail(null)
    setSelectedDay(srTodayKey())
    setInlineConfirm('')
    setMoreMenuOpen(false)
    setReportOpen(false)
    setReplanNotice('')
    const todayDate = srParseDateKey(srTodayKey())
    setCalYear(todayDate.getFullYear())
    setCalMonth(todayDate.getMonth() + 1)
    try {
      const data = await api('GET', withRole(`/review/plans/${encodeURIComponent(planId)}`))
      setPlanDetail(data.plan || null)
    } catch (error) { setLocalError(error) }
  }, [role])

  const openMaterial = useCallback(async (materialId) => {
    setMaterialDetailId(materialId)
    setMaterialDetail(null)
    try {
      const data = await api('GET', withRole(`/review/materials/${encodeURIComponent(materialId)}`))
      setMaterialDetail(data.material || null)
    } catch (error) { setLocalError(error) }
  }, [role])

  const reloadAll = useCallback(async () => {
    await Promise.all([loadToday(), loadProgresses(), loadPlans(), loadMaterials(), loadActivity()])
  }, [loadToday, loadProgresses, loadPlans, loadMaterials, loadActivity])

  useEffect(() => {
    void loadToday()
    void loadProgresses()
    void loadPlans()
    void loadMaterials()
    void loadActivity()
  }, [loadToday, loadProgresses, loadPlans, loadMaterials, loadActivity, ctx.dataVersion])

  useEffect(() => {
    const sig = Number(ctx.reviewSettingsSignal || 0)
    if (sig && sig !== signalRef.current) {
      signalRef.current = sig
      if (isParent) setSettingsDrawer({ initialPanel: 'root' })
    }
  }, [ctx.reviewSettingsSignal, isParent])

  useEffect(() => {
    if (tab === 'plans') { void loadPlans(); void loadActivity() }
    if (tab === 'materials') void loadMaterials()
    if (planDetailId) void openPlan(planDetailId)
  }, [tab, planDetailId])

  const pendingTodayRun = today && Array.isArray(today.generatingPlans) ? today.generatingPlans.some((entry) => entry.pendingAiRunId) : false
  useEffect(() => {
    if (!pendingTodayRun) return undefined
    const timer = setInterval(() => { void loadToday(); void loadPlans() }, 1600)
    return () => clearInterval(timer)
  }, [pendingTodayRun, loadToday, loadPlans])

  const pendingPlanRun = planDetail && (planDetail.status === 'generating' || planDetail.replanRunId)
  useEffect(() => {
    if (!pendingPlanRun || !planDetailId) return undefined
    const timer = setInterval(() => {
      api('GET', withRole(`/review/plans/${encodeURIComponent(planDetailId)}`))
        .then((data) => { if (data && data.plan) setPlanDetail(data.plan) })
        .catch(() => {})
    }, 1600)
    return () => clearInterval(timer)
  }, [pendingPlanRun, planDetailId, role])

  const pendingMaterialRun = materialDetail && materialDetail.pendingAiRunId
  useEffect(() => {
    if (!pendingMaterialRun || !materialDetail || !materialDetail.id) return undefined
    const timer = setInterval(() => {
      api('GET', withRole(`/review/materials/${encodeURIComponent(materialDetail.id)}`))
        .then((data) => { if (data && data.material) setMaterialDetail(data.material) })
        .catch(() => {})
    }, 1600)
    return () => clearInterval(timer)
  }, [pendingMaterialRun, materialDetail && materialDetail.id, role])

  const refreshAfterAction = async () => {
    try {
      const t = await api('GET', withRole('/review/today'))
      setToday(t)
      if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview()
      return t
    } catch (_) { return null }
  }

  const goTab = (next) => {
    setLocalError(null)
    setTab(next)
    setPlanDetailId(null)
    setPlanDetail(null)
    setMaterialDetailId(null)
    setMaterialDetail(null)
    setInlineConfirm('')
    setMoreMenuOpen(false)
    setReportOpen(false)
    setCreatePlanOpen(false)
    if (next === 'today') void loadToday()
    if (next === 'plans') { void loadPlans(); void loadProgresses(); void loadActivity() }
    if (next === 'materials') void loadMaterials()
  }

  const startSession = (itemId) => {
    const items = today && Array.isArray(today.items) ? today.items : []
    const item = items.find((entry) => entry.id === itemId)
    if (!item) return
    if (item.state === 'pending') {
      api('POST', withRole('/review/activity'), { kind: 'task_start', planId: item.planId || '', planItemId: item.id }).catch(() => {})
    }
    const answered = Array.isArray(item.answeredQuestionKeys) ? item.answeredQuestionKeys : []
    const firstUnanswered = (item.questions || []).findIndex((question) => {
      const key = srQuestionKey(question)
      return !answered.some((entry) => String(entry).endsWith(`:${key}`) || entry === key)
    })
    setSession({ itemId, questionIndex: firstUnanswered >= 0 ? firstUnanswered : 0, answer: '', feedback: null, submitting: false, planItem: item })
    setSessionShowAnswer(false)
    setLocalError(null)
  }

  const closeSession = () => { setSession(null); setSessionShowAnswer(false) }

  const submitAnswer = async (verdict) => {
    if (!session || session.submitting) return
    const text = String(session.answer || '').trim()
    if (!verdict && !text) return
    setSession((prev) => prev ? Object.assign({}, prev, { submitting: true }) : prev)
    setLocalError(null)
    try {
      const body = { questionIndex: session.questionIndex, ...(verdict ? { verdict } : { answer: text }) }
      if (verdict && text) body.answer = text
      const res = await api('POST', withRole(`/review/items/${encodeURIComponent(session.itemId)}/answer`), body)
      setSession((prev) => prev ? Object.assign({}, prev, { submitting: false, feedback: res, planItem: res.planItem || prev.planItem, answer: '' }) : prev)
      const nextToday = await api('GET', withRole('/review/today'))
      setToday(nextToday)
      if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview()
    } catch (error) {
      setSession((prev) => prev ? Object.assign({}, prev, { submitting: false }) : prev)
      setLocalError(error)
    }
  }

  const nextQuestion = () => {
    setSession((prev) => prev ? Object.assign({}, prev, { questionIndex: prev.questionIndex + 1, feedback: null, answer: '' }) : prev)
  }

  const nextTask = async () => {
    const currentId = session && session.itemId
    let items = today && Array.isArray(today.items) ? today.items : []
    try {
      const nextToday = await api('GET', withRole('/review/today'))
      setToday(nextToday)
      items = Array.isArray(nextToday.items) ? nextToday.items : []
    } catch (_) { /* keep local view */ }
    const next = items.find((entry) => entry.id !== currentId && entry.state === 'pending' && (entry.tier === 'focus' || entry.tier === 'core'))
      || items.find((entry) => entry.id !== currentId && entry.state === 'pending' && entry.tier === 'bonus')
    if (next) startSession(next.id)
    else setSession(null)
  }

  const alternateActive = async () => {
    if (!session || session.submitting) return
    setBusy(true); setLocalError(null)
    try {
      const res = await api('POST', withRole(`/review/items/${encodeURIComponent(session.itemId)}/alternate`), {})
      if (!res || !res.swapped) {
        ctx.showToast('这个知识点没有备用题了')
        setSession((prev) => prev ? Object.assign({}, prev, { planItem: (res && res.item) || prev.planItem }) : prev)
      } else {
        ctx.showToast('已换一道同知识点的备用题')
        setSession((prev) => prev ? Object.assign({}, prev, { planItem: res.item || prev.planItem, questionIndex: 0, feedback: null, answer: '' }) : prev)
        await refreshAfterAction()
      }
    } catch (error) { setLocalError(error); ctx.showToast(humanError(error)) } finally { setBusy(false) }
  }

  const skipActive = async (itemId) => {
    const targetId = itemId || (session && session.itemId)
    if (!targetId) return
    if (session && session.submitting) return
    setBusy(true); setLocalError(null)
    try {
      const res = await api('POST', withRole(`/review/items/${encodeURIComponent(targetId)}/skip`), {})
      if (res && res.today) setToday(res.today)
      else await refreshAfterAction()
      if (session && session.itemId === targetId) setSession(null)
      ctx.showToast('已跳过这组题；它不会补到明天，也不写答题证据')
      if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview()
      void loadPlans()
    } catch (error) { setLocalError(error); ctx.showToast(humanError(error)) } finally { setBusy(false) }
  }

  const openTutorFor = (question, feedback) => {
    const mistakeId = (feedback && feedback.mistakeId) || (question && question.mistakeId)
    if (!mistakeId) { ctx.showToast('这道题还没有可用的错题记录'); return }
    if (typeof ctx.openTutor === 'function') void ctx.openTutor({ id: mistakeId, mistakeId })
  }

  const openVariantFor = (question) => {
    if (!question || !question.mistakeId || typeof ctx.openVariant !== 'function') return
    ctx.openVariant({ id: question.mistakeId, shortId: question.mistakeId, stem: question.stem || '', cachedVariant: null })
  }

  const cycle = srDeriveCycle(progresses, plans, ctx.prefs)
  const activeProgresses = progresses.filter((p) => p && p.status === 'active')
  const activePlanList = plans.filter((p) => p && (p.status === 'active' || p.status === 'generating'))
  const archivedPlanList = plans.filter((p) => p && (p.status === 'archived' || p.status === 'completed'))

  /* ------------------------------ Session UI ----------------------------- */

  const renderSessionView = () => {
    if (!session) return null
    const items = today && Array.isArray(today.items) ? today.items : []
    const freshItem = items.find((entry) => entry.id === session.itemId)
    const item = freshItem || session.planItem
    if (!item) return null
    const questions = Array.isArray(item.questions) ? item.questions : []
    const questionIndex = Math.min(session.questionIndex, Math.max(0, questions.length - 1))
    const question = questions[questionIndex]
    const feedback = session.feedback
    const totalQuestions = Math.max(1, questions.length)
    const wrong = feedback && feedback.result !== 'correct'
    const topicStateLabel = feedback && feedback.topicState ? SR_TOPIC_STATE_LABEL[feedback.topicState] || feedback.topicState : ''
    const isLastQuestion = questionIndex >= questions.length - 1
    const planTitle = item.planTitle || ''
    const sourceKind = question ? question.refKind : (item.questions && item.questions[0] ? item.questions[0].refKind : null)
    const kindTone = item.taskKind === 'diagnose' ? 'kp-sr-chip-teal' : item.taskKind === 'check' ? 'kp-sr-chip-green' : item.taskKind === 'mistake-fix' ? 'kp-sr-chip-amber' : 'kp-sr-chip-blue'
    const pendingRequired = items.filter((entry) => (entry.tier === 'focus' || entry.tier === 'core') && entry.state === 'pending')
    const alreadySettled = item.state === 'done' || item.state === 'skipped'
    const renderAnswerReveal = (target) => (isParent && sessionShowAnswer && target)
      ? h('div', { className: 'kp-sr-answerbox kp-sr-parent-answer' },
        target.answer ? h('div', null, h('strong', null, '参考答案：'), target.answer) : h('div', { className: 'kp-sr-muted' }, '这道题暂无参考答案'),
        target.solution ? h('div', null, h('strong', null, '解析：'), target.solution) : null)
      : null
    const revealToggle = isParent
      ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-sr-reveal-btn', onClick: () => setSessionShowAnswer((prev) => !prev) },
        h(Icon, { name: 'eye', size: 14 }), sessionShowAnswer ? '收起答案' : '查看答案')
      : null
    let body = null
    if (feedback) {
      const tone = feedback.result === 'correct' ? 'ok' : (feedback.result === 'partial' ? 'partial' : 'wrong')
      body = h('div', { className: cx('kp-sr-feedback', `kp-sr-feedback-${tone}`), role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'kp-sr-feedback-title' },
          h(Icon, { name: feedback.result === 'correct' ? 'check' : 'alert', size: 18 }),
          feedback.result === 'correct' ? '对啦！' : (feedback.result === 'partial' ? '差一点' : '再来一次')),
        feedback.reason ? h('div', { className: 'kp-sr-feedback-text' }, feedback.reason) : null,
        topicStateLabel ? h('div', { className: 'kp-sr-feedback-text' }, `这个知识点：${topicStateLabel}`) : null,
        feedback.wrongCollected ? h('div', { className: 'kp-sr-feedback-text' }, '答错的题已经自动收进错题集。') : null,
        wrong && (feedback.answer || feedback.solution) ? h('div', { className: 'kp-sr-answerbox' },
          feedback.answer ? h('div', null, h('strong', null, '参考答案：'), feedback.answer) : null,
          feedback.solution ? h('div', null, h('strong', null, '解析：'), feedback.solution) : null,
          isParent && feedback.answerSource ? h('p', { className: 'kp-sr-muted', style: { margin: 0 } }, `${feedback.answerSource}，请核对。`) : null) : renderAnswerReveal(question),
        h('div', { className: 'kp-sr-answer-actions', style: { marginTop: '4px' } },
          !isLastQuestion || (feedback.planItem && feedback.planItem.state !== 'done')
            ? h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: nextQuestion }, '下一题', h(Icon, { name: 'arrowRight', size: 14 }))
            : h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => void nextTask() }, pendingRequired.some((entry) => entry.id !== item.id) ? '下一组题' : '查看今日小结', h(Icon, { name: 'arrowRight', size: 14 })),
          wrong ? h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => openTutorFor(question, feedback) }, h(Icon, { name: 'bulb', size: 14 }), ' 让 AI 讲讲') : null,
          feedback.result === 'correct' && question && question.refKind === 'mistake'
            ? h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => openVariantFor(question) }, h(Icon, { name: 'sparkles', size: 14 }), ' 举一反三') : null,
          revealToggle))
    } else if (alreadySettled) {
      const resultLabel = item.state === 'skipped'
        ? '今天已跳过'
        : (item.result === 'correct' ? '做对了' : (item.result === 'partial' ? '差一点' : '再看一遍'))
      body = h('div', { className: 'kp-sr-session-card' },
        h('div', { className: 'kp-sr-session-head' },
          h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-blue' }, item.topicName || '知识点'),
          h('span', { className: cx('kp-sr-chip kp-sr-chip-sm', kindTone) }, SR_TASK_LABEL[item.taskKind] || item.taskKind),
          sourceKind && sourceKind !== 'bank' ? h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, SR_REF_LABEL[sourceKind] || sourceKind) : null,
          revealToggle ? h('span', { style: { marginLeft: 'auto' } }, revealToggle) : null),
        h('div', { className: 'kp-sr-row-between' },
          h('span', { className: 'kp-badge kp-badge-green' }, resultLabel),
          questions.length > 1 ? h('span', { className: 'kp-sr-tiny' }, `第 ${questionIndex + 1} / ${totalQuestions} 题`) : null),
        h('h2', { className: 'kp-sr-stem' }, h(RichText, { text: question ? (question.stem || '') : '' })),
        question && Array.isArray(question.choices) && question.choices.length > 0
          ? h('div', { className: 'kp-sr-choices', role: 'group', 'aria-label': '题目选项' }, question.choices.map((choice) => h('span', {
            key: choice.key,
            className: cx('kp-sr-choice', sessionShowAnswer && String(question.answer || '').toUpperCase() === String(choice.key || '').toUpperCase() ? 'kp-sr-choice-on' : ''),
          }, `${choice.key}. ${choice.text}`)))
          : null,
        renderAnswerReveal(question))
    } else if (question) {
      const isChoice = Array.isArray(question.choices) && question.choices.length > 0
      const together = item.mode === 'together'
      body = h(React.Fragment, null,
        h('div', { className: 'kp-sr-session-card' },
          h('div', { className: 'kp-sr-session-head' },
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-blue' }, item.topicName || '知识点'),
            h('span', { className: cx('kp-sr-chip kp-sr-chip-sm', kindTone) }, SR_TASK_LABEL[item.taskKind] || item.taskKind),
            sourceKind && sourceKind !== 'bank' ? h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, SR_REF_LABEL[sourceKind] || sourceKind) : null,
            together ? h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-amber' }, '亲子共做') : null,
            revealToggle ? h('span', { style: { marginLeft: 'auto' } }, revealToggle) : null),
          h('h2', { className: 'kp-sr-stem' }, h(RichText, { text: question.stem || '' })),
          renderAnswerReveal(question),
          questions.length > 1 ? h('div', { className: 'kp-sr-row-between' },
            h('span', { className: 'kp-sr-tiny' }, `第 ${questionIndex + 1} / ${totalQuestions} 题`),
            h('span', { className: 'kp-sr-tiny' }, SR_TASK_LABEL[item.taskKind] || '')) : null,
          question.wrongAnswer ? h('div', { className: 'kp-sr-session-wrong' }, h(Icon, { name: 'book', size: 13 }), h('span', null, `上次的错误作答：${question.wrongAnswer}（仅供你知道卡在哪里，不要照抄）`)) : null,
          together ? h('div', { className: 'kp-sr-codo-card' },
            h('div', { className: 'kp-sr-row-between' },
              h('strong', { style: { fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' } }, h(Icon, { name: 'users', size: 15 }), '亲子共做脚本'),
              h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-amber' }, '家长陪着做')),
            h('div', { className: 'kp-sr-codo-step' }, h('span', { className: 'kp-sr-codo-n' }, '1'), h('span', null, '先请孩子读题，说出已知和问题。')),
            h('div', { className: 'kp-sr-codo-step' }, h('span', { className: 'kp-sr-codo-n' }, '2'), h('span', null, '卡住时给一点提示，再让孩子自己写。')),
            h('span', { className: 'kp-sr-tiny', style: { color: '#92400E' } }, '孩子可以口述思路或把答案写下来，家长听完后判定。')) : null,
          together
            ? h(React.Fragment, null,
              h('div', { className: 'kp-sr-session-head' }, h('span', { className: 'kp-sr-answer-label', style: { marginBottom: 0 } }, '请家长来判定')),
              h('div', { className: 'kp-sr-answer-actions' },
                h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: session.submitting, onClick: () => void submitAnswer('correct') }, h(Icon, { name: 'check', size: 15 }), ' 对'),
                h('button', { type: 'button', className: 'kp-btn', disabled: session.submitting, onClick: () => void submitAnswer('partial') }, '差一点'),
                h('button', { type: 'button', className: 'kp-btn kp-btn-danger', disabled: session.submitting, onClick: () => void submitAnswer('wrong') }, '再来一次')))
            : h(React.Fragment, null,
              isChoice
                ? h('div', { className: 'kp-sr-choices', role: 'group', 'aria-label': '选择答案' }, question.choices.map((choice) => h('button', {
                  key: choice.key, type: 'button', 'aria-pressed': session.answer === choice.key,
                  className: cx('kp-sr-choice', session.answer === choice.key ? 'kp-sr-choice-on' : ''),
                  onClick: () => setSession((prev) => prev ? Object.assign({}, prev, { answer: choice.key }) : prev),
                }, `${choice.key}. ${choice.text}`)))
                : h('div', null,
                  h('label', { className: 'kp-sr-answer-label', htmlFor: 'kp-sr-session-answer' }, '写下你的答案'),
                  h('textarea', {
                    id: 'kp-sr-session-answer', className: 'kp-sr-answer-box', rows: 4,
                    value: session.answer || '', disabled: session.submitting,
                    placeholder: '在这里写下你的答案或思路…', autoComplete: 'off', spellCheck: false,
                    onChange: (e) => setSession((prev) => prev ? Object.assign({}, prev, { answer: e.target.value }) : prev),
                  })),
              h('div', { className: 'kp-sr-answer-actions' },
                h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-lg', disabled: session.submitting || !String(session.answer || '').trim(), onClick: () => void submitAnswer(null) }, h(Icon, { name: 'check', size: 16 }), session.submitting ? ' 正在判定…' : ' 提交答案'),
                h('button', { type: 'button', className: 'kp-btn kp-btn-ghost', disabled: busy || session.submitting, onClick: () => void alternateActive() }, h(Icon, { name: 'swap', size: 14 }), ' 换一道'),
                item.state === 'pending' ? h('button', { type: 'button', className: 'kp-btn kp-btn-ghost', disabled: busy || session.submitting, onClick: () => void skipActive() }, '今天先跳过') : null,
                isParent || together ? h('span', { className: 'kp-sr-parent-judge' },
                  h('span', { className: 'kp-sr-tiny', title: '家长直接判对错，不需要孩子提交作答内容' }, '家长直接判对错：'),
                  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: session.submitting, onClick: () => void submitAnswer('correct') }, '对'),
                  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: session.submitting, onClick: () => void submitAnswer('partial') }, '差一点'),
                  h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: session.submitting, onClick: () => void submitAnswer('wrong') }, '错')) : null))))
    }
    const progressDots = questions.map((_, index) => h('span', { key: index, className: cx('kp-sr-dot', index < questionIndex ? 'kp-sr-dot-done' : (index === questionIndex ? 'kp-sr-dot-now' : '')) }))
    return h('div', { className: 'kp-rev kp-sr-page' },
      h('h1', { className: 'kp-sr-only' }, '复习'),
      localError ? h(SrNote, { tone: 'rose', icon: 'alert' }, humanError(localError)) : null,
      h('div', { className: 'kp-sr-session', 'aria-label': '做题' },
        h('div', { className: 'kp-sr-session-top' },
          h('button', { type: 'button', className: 'kp-sr-back', onClick: closeSession }, h(Icon, { name: 'arrowLeft', size: 14 }), ' 返回'),
          h('div', { className: 'kp-sr-session-progress' },
            h('span', null, planTitle || '复习计划'),
            questions.length > 1 ? h('span', null, `第 ${questionIndex + 1} / ${totalQuestions} 题`) : null,
            h('span', { className: 'kp-sr-dots', 'aria-hidden': 'true' }, progressDots))),
        body || null,
        h('div', { className: 'kp-sr-row-between' },
          h('span', { className: 'kp-sr-tiny' }, item.reason || ''),
          h('span', { className: 'kp-sr-tiny', style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } }, h(Icon, { name: 'lock', size: 12 }),
            isParent ? (sessionShowAnswer ? '已展开答案与解析（仅家长可见）' : '家长模式可查看答案与解析') : '提交前不会显示答案与解析'))))
  }

  /* ------------------------------- Today UI ------------------------------ */

  const renderStart = (legacyVariant) => {
    if (legacyVariant && !progressesLoaded) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        h('div', { className: 'kp-sr-loading-card' },
          h('div', { className: 'kp-sr-skel kp-sr-skel-hero' }),
          h('div', { className: 'kp-sr-skel kp-sr-skel-row' })))
    }
    return h('div', { className: 'kp-rev' },
      h(StartReviewCard, {
        key: `${legacyVariant ? 'legacy' : 'fresh'}|${revCycleKey(cycle)}`,
        ctx, progresses,
        legacy: legacyVariant,
        cycle,
        onRefresh: reloadAll,
        onWarmup: () => {
          ctx.showToast('先去错题集做 3 道错题热身；家长也可以先开始正式复习。')
          if (typeof ctx.navigate === 'function') ctx.navigate('notebook')
        },
      }))
  }

  const renderTaskCard = (item, seq = 1) => {
    const tierClass = item.tier === 'focus' ? 'is-focus' : (item.tier === 'bonus' ? 'is-bonus' : '')
    const isSettled = item.state === 'done' || item.state === 'skipped'
    const questionCount = Array.isArray(item.questions) ? item.questions.length : 0
    const estMinutes = Math.max(0, Number(item.estMinutes) || 0)
    const subject = item.subject || ''
    const taskType = SR_TASK_LABEL[item.taskKind] || item.taskKind || ''
    const typeText = `${subject}${subject && taskType ? ' · ' : ''}${taskType}${item.mode === 'together' ? ' · 亲子共做' : ''}`
    const togglePrintItem = () => setPrintSelected((prev) => prev.indexOf(item.id) >= 0 ? prev.filter((entry) => entry !== item.id) : prev.concat([item.id]))
    const cardButton = (text) => h('button', {
      type: 'button',
      className: 'kp-btn kp-btn-sm',
      disabled: printSelectMode ? false : busy,
      onClick: (event) => {
        if (event && event.stopPropagation) event.stopPropagation()
        if (printSelectMode) togglePrintItem()
        else startSession(item.id)
      },
    }, text)
    const printCheckbox = printSelectMode
      ? h('input', {
        type: 'checkbox',
        className: 'task-print-check',
        checked: printSelected.indexOf(item.id) >= 0,
        'aria-label': `选择练习：${item.topicName || '练习'}`,
        onClick: (event) => { if (event && event.stopPropagation) event.stopPropagation() },
        onChange: () => togglePrintItem(),
      })
      : null

    if (isSettled) {
      const resultText = item.state === 'skipped' ? '已跳过' : (item.result === 'correct' ? '做对了' : (item.result === 'partial' ? '差一点' : '再看一遍'))
      return h('article', {
        key: item.id,
        className: cx('task-card', 'task-card-compact', 'is-clickable'),
        onClick: () => { if (printSelectMode) togglePrintItem(); else startSession(item.id) },
      },
        printCheckbox,
        h('span', { className: cx('task-settle-icon', item.state === 'skipped' && 'is-skipped'), 'aria-hidden': 'true' },
          h(Icon, { name: item.state === 'skipped' ? 'review' : 'check', size: 14 })),
        h('div', { className: 'task-body' },
          h('p', { className: 'task-done-title' }, item.topicName || '知识点'),
          h('span', { className: cx('kp-badge', item.state === 'skipped' ? 'kp-badge-grey' : (item.result === 'correct' ? 'kp-badge-green' : 'kp-badge-amber')) }, resultText)),
        h('div', { className: 'task-side' }, cardButton('查看详情')))
    }

    const badge = item.tier === 'focus'
      ? h('span', { className: 'kp-badge kp-badge-amber' }, '今日主攻')
      : (item.tier === 'bonus' ? h('span', { className: 'kp-badge kp-badge-grey' }, '加餐') : h('span', { className: 'kp-badge kp-badge-primary' }, '必做'))
    return h('article', {
      key: item.id,
      className: cx('task-card', tierClass, 'is-clickable'),
      onClick: () => { if (printSelectMode) togglePrintItem(); else startSession(item.id) },
    },
      printCheckbox,
      h('span', { className: 'task-num', 'aria-hidden': 'true' }, String(seq)),
      h('div', { className: 'task-body' },
        h('div', { className: 'task-meta' },
          badge,
          typeText ? h('span', { className: 'task-type-text' }, typeText) : null,
          item.planTitle && (activePlanList.length > 1 || !/^\d{8}复习计划/.test(item.planTitle)) ? h('span', { className: 'task-plan-text', title: item.planTitle }, item.planTitle) : null),
        h('p', { className: 'task-title' }, item.topicName || '知识点'),
        isParent && item.reason ? h('p', { className: 'task-reason' }, item.reason) : null),
      h('div', { className: 'task-side' },
        h('span', { className: 'task-time' }, `${questionCount} 题${estMinutes > 0 ? ` · 约 ${estMinutes} 分钟` : ''}`),
        h('div', { className: 'task-actions-inline' }, cardButton('去做'))))
  }

  const renderTodayContent = () => {
    if (todayLoading && !today) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        h('div', { className: 'kp-sr-loading-card' },
          h('div', { className: 'kp-sr-skel kp-sr-skel-hero' }),
          h('div', { className: 'kp-sr-skel kp-sr-skel-row' }),
          h('div', { className: 'kp-sr-skel kp-sr-skel-row' })))
    }
    if (!today) {
      return h('div', { className: 'kp-rev' },
        localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) || '请稍后重试' }) : null,
        h('div', { className: 'kp-sr-actions' }, h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => void loadToday() }, '重试')))
    }
    const items = Array.isArray(today.items) ? today.items : []
    const generating = Array.isArray(today.generatingPlans) ? today.generatingPlans : []
    const selectedSubjects = filterValues(todayFilters.subject)
    const selectedPlans = filterValues(todayFilters.plan)
    const selectedTaskKinds = filterValues(todayFilters.taskKind)
    const selectedTiers = filterValues(todayFilters.tier)
    const selectedStates = filterValues(todayFilters.state)
    const selectedSources = filterValues(todayFilters.source)
    const selectedTopics = filterValues(todayFilters.topic)
    const hasActiveTodayFilters = Boolean(selectedSubjects.length || selectedPlans.length || selectedTaskKinds.length || selectedTiers.length || selectedStates.length || selectedSources.length || selectedTopics.length)
    const matchesTodayFilters = (item) => {
      if (selectedSubjects.length && !selectedSubjects.includes(String(item.subject || '').trim())) return false
      if (selectedPlans.length && !selectedPlans.includes(item.planTitle || '')) return false
      if (selectedTaskKinds.length && !selectedTaskKinds.includes(item.taskKind)) return false
      if (selectedTiers.length && !selectedTiers.includes(item.tier)) return false
      if (selectedStates.length && !selectedStates.includes(item.state)) return false
      if (selectedSources.length && !(item.questions || []).some((question) => selectedSources.includes(question.refKind))) return false
      if (selectedTopics.length && !selectedTopics.includes(item.topicName || '')) return false
      return true
    }
    const visibleItems = items.filter(matchesTodayFilters)
    const todaySubjects = Array.from(new Set(items.map((item) => String(item.subject || '').trim()).filter(Boolean)))
      .sort((a, b) => {
        const ai = SR_SUBJECTS.indexOf(a)
        const bi = SR_SUBJECTS.indexOf(b)
        return (ai < 0 ? SR_SUBJECTS.length : ai) - (bi < 0 ? SR_SUBJECTS.length : bi) || a.localeCompare(b)
      })
    const todayPlans = Array.from(new Set(items.map((item) => item.planTitle || '').filter(Boolean)))
    const todayTaskKinds = Object.keys(SR_TASK_LABEL).filter((kind) => items.some((item) => item.taskKind === kind))
    items.forEach((item) => { if (item.taskKind && !todayTaskKinds.includes(item.taskKind)) todayTaskKinds.push(item.taskKind) })
    const todayTiers = Object.keys(SR_TIER_LABEL).filter((tier) => items.some((item) => item.tier === tier))
    items.forEach((item) => { if (item.tier && !todayTiers.includes(item.tier)) todayTiers.push(item.tier) })
    const todayStates = ['pending', 'done', 'skipped'].filter((state) => items.some((item) => item.state === state))
    const todayStateLabel = { pending: '待完成', done: '已完成', skipped: '已跳过' }
    const todaySources = ['material', 'bank', 'mistake'].filter((kind) => items.some((item) => (item.questions || []).some((question) => question.refKind === kind)))
    const todaySourceLabel = { material: '教辅材料', bank: '课标题库', mistake: '错题本' }
    const todayTopics = Array.from(new Set(items.map((item) => item.topicName || '').filter(Boolean))).sort()
    const setTodayFilters = (key, value) => setTodayFiltersState((prev) => Object.assign({}, prev, { [key]: value }))
    const clearTodayFilters = () => setTodayFiltersState({ subject: [], plan: [], taskKind: [], tier: [], state: [], source: [], topic: [] })
    const todayMultiFilter = (label, key, selected, options) => h('div', { className: 'kp-filter-field' },
      h('span', { className: 'kp-filter-label' }, label),
      h(MultiSelect, {
        className: 'kp-dd-flat',
        value: selected,
        ariaLabel: label,
        onChange: (value) => setTodayFilters(key, value),
        options: optionsWithSelections(options.map((option) => option.value), selected).map((value) => {
          const found = options.find((option) => option.value === value)
          return { value, label: found ? found.label : value }
        }),
      }))
    const renderTodayFilters = () => {
      const bodyOpen = todayFiltersOpen || hasActiveTodayFilters
      return h('section', { className: 'kp-toolbar kp-card today-filter-toolbar', 'aria-label': '筛选今日题目' },
        h('div', { className: 'today-filter-bar' },
          h('div', { className: 'today-filter-summary' },
            h('span', { className: 'kp-toolbar-count' }, hasActiveTodayFilters ? `筛选出 ${visibleItems.length} / ${items.length} 项` : `今日共 ${items.length} 项`),
            hasActiveTodayFilters ? h('button', { type: 'button', className: 'kp-linkbtn kp-filter-clear', onClick: clearTodayFilters }, '清空筛选') : null),
          h('div', { className: 'today-filter-actions' },
            renderPrintActions(),
            h('button', {
              type: 'button',
              className: cx('kp-btn', 'kp-btn-sm', 'today-filter-toggle', hasActiveTodayFilters ? 'kp-btn-soft' : ''),
              'aria-expanded': bodyOpen ? 'true' : 'false',
              'aria-controls': 'today-filter-fields',
              onClick: () => setTodayFiltersOpen((prev) => !prev),
            }, h(Icon, { name: 'filter', size: 14 }), hasActiveTodayFilters ? '筛选中' : '筛选', h('span', { className: 'today-filter-chev', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronDown', size: 14 }))))),
        h('div', { className: cx('kp-toolbar-filters', bodyOpen ? 'is-open' : 'is-collapsed'), id: 'today-filter-fields' },
          todayMultiFilter('学科', 'subject', selectedSubjects, todaySubjects.map((value) => ({ value, label: value }))),
          todayMultiFilter('复习计划', 'plan', selectedPlans, todayPlans.map((value) => ({ value, label: value }))),
          todayMultiFilter('复习类型', 'taskKind', selectedTaskKinds, todayTaskKinds.map((value) => ({ value, label: SR_TASK_LABEL[value] || value }))),
          todayMultiFilter('分层', 'tier', selectedTiers, todayTiers.map((value) => ({ value, label: SR_TIER_LABEL[value] || value }))),
          todayMultiFilter('状态', 'state', selectedStates, todayStates.map((value) => ({ value, label: todayStateLabel[value] || value }))),
          todayMultiFilter('题目来源', 'source', selectedSources, todaySources.map((value) => ({ value, label: todaySourceLabel[value] || value }))),
          todayMultiFilter('知识点', 'topic', selectedTopics, todayTopics.map((value) => ({ value, label: value })))))
    }

    const allPrintItemIds = visibleItems.filter((item) => Array.isArray(item.questions) && item.questions.length > 0).map((item) => item.id)
    const selectedPrintItems = visibleItems.filter((item) => printSelected.indexOf(item.id) >= 0)
    const selectedQuestionCount = selectedPrintItems.reduce((sum, item) => sum + (Array.isArray(item.questions) ? item.questions.length : 0), 0)
    const startPrintSelection = () => {
      if (allPrintItemIds.length === 0) { ctx.showToast('今天没有可打印的题目。'); return }
      setPrintSelected(allPrintItemIds)
      setPrintSelectMode(true)
    }
    const submitPrint = async () => {
      if (printStarting) return
      const chosen = selectedPrintItems.flatMap((item) => (Array.isArray(item.questions) ? item.questions : []).map((question, questionIndex) => ({ item, question, questionIndex })))
      if (chosen.length === 0) { ctx.showToast('请先勾选要打印的题目。'); return }
      setPrintStarting(true)
      setLocalError(null)
      try {
        const data = await api('POST', `/ai/exam-typeset/runs?role=${role}`, {
          title: `今日练习 · ${today.date || srTodayKey()}`,
          questions: chosen.map((entry) => ({
            id: `${entry.item.id}::${entry.questionIndex}`,
            stem: entry.question.stem || '',
            choices: Array.isArray(entry.question.choices) ? entry.question.choices : [],
            answer: entry.question.answer || null,
            solution: entry.question.solution || null,
            subject: entry.item.subject || '',
            gradeTerm: entry.item.gradeTerm || '',
            topicName: entry.item.topicName || '',
          })),
        })
        if (ctx.ai && typeof ctx.ai.openRun === 'function') ctx.ai.openRun(data.run)
        if (typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
        setPrintSelectMode(false)
        setPrintSelected([])
        ctx.showToast('已开始排版练习卷，完成后可在运行面板下载打印。')
        if (typeof ctx.refreshAll === 'function') ctx.refreshAll()
      } catch (error) {
        setLocalError(error)
        ctx.showToast(humanError(error))
      } finally { setPrintStarting(false) }
    }
    const renderPrintActions = () => h('div', { className: 'today-actions' },
      h('div', { className: 'today-actions-btns' },
        printSelectMode
          ? h(React.Fragment, null,
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setPrintSelected(allPrintItemIds) }, '全选'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setPrintSelected(allPrintItemIds.filter((id) => printSelected.indexOf(id) < 0)) }, '反选'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { setPrintSelectMode(false); setPrintSelected([]) } }, '取消'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: printStarting || selectedQuestionCount === 0, onClick: () => void submitPrint() },
              printStarting ? h('span', { className: 'spinner', 'aria-hidden': 'true' }) : h(Icon, { name: 'print', size: 15 }),
              printStarting ? '正在开始排版…' : `打印（${selectedQuestionCount} 道）`))
          : h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: startPrintSelection }, h(Icon, { name: 'print', size: 15 }), '打印练习')))
    const activePlanCount = Number(today.activePlanCount || (today.plans || []).length || 0)
    const progressCount = Number(today.progressCount || 0)
    if (items.length === 0 && generating.length > 0) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
        h('section', { className: 'kp-card kp-sr-generating' },
          h('div', { className: 'kp-sr-generate-box kp-sr-generating-center', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'kp-sr-agent-loader', 'aria-hidden': 'true' },
              h('span', { className: 'kp-agent-top-iconbox' },
                h(Icon, { name: 'agent', size: 24 }),
                h(AgentLoaderBlocks))),
            h('p', { className: 'kp-sr-generating-text' }, '正在排今天的复习，完成后会自动出现。'),
            h('p', { className: 'kp-sr-generating-hint' }, '点右上角 ', h('strong', null, 'Agent'), ' 查看生成过程'))))
    }
    if (items.length === 0 && activePlanCount === 0 && progressCount === 0) return renderStart(false)
    if (items.length === 0 && activePlanCount === 0 && progressCount > 0) return renderStart(true)
    if (items.length === 0 && activePlanCount > 0) {
      const paused = Boolean(today.plans && today.plans.some((entry) => entry.paused))
      const restToday = Boolean(cycle && Array.isArray(cycle.skipWeekdays) && cycle.skipWeekdays.indexOf(srWeekdayNum(srTodayKey())) >= 0)
      const nextSprint = today && today.nextSprint ? today.nextSprint : null
      const nextItems = nextSprint && Array.isArray(nextSprint.items) ? nextSprint.items : []
      const actionButtons = (linkLabel) => [
        h('button', { key: 'plan', type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => goTab('plans') }, '看整份计划'),
        h('button', { key: 'material', type: 'button', className: 'kp-btn', onClick: () => goTab('materials') }, '上传教辅材料'),
        h('button', { key: 'notebook', type: 'button', className: 'kp-linkbtn kp-linkbtn-dark', onClick: () => ctx.navigate('notebook') }, linkLabel || '去错题集看看'),
      ]
      const renderNoticeCard = (iconName, title, text, restTone) => h('section', { className: 'kp-card sr-notice-card', 'aria-label': title },
        h('div', { className: 'result-hero' },
          h('span', { className: cx('result-icon', restTone && 'is-rest'), 'aria-hidden': 'true' }, h(Icon, { name: iconName, size: 21 })),
          h('div', null, h('h2', null, title), h('p', null, text))),
        h('div', { className: 'result-actions sr-notice-actions' }, actionButtons('去错题集')))

      if (paused) {
        return h('div', { className: 'kp-rev' },
          localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
          renderNoticeCard('pause', '计划已暂停', '可以在家长视角的计划详情里恢复计划；今天可以先休息，或者去材料库看看。', true))
      }
      if (!nextSprint && generating.length === 0) {
        return h('div', { className: 'kp-rev' },
          localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
          restToday
            ? renderNoticeCard('calendar', '今天休息', '今天不用做题，好好放松，明天再继续。', true)
            : renderNoticeCard('calendar', '计划已生成，暂时没有可用题目', '可以上传教辅材料或补充错题，然后在计划里重排剩余安排。', false))
      }
      if (!nextSprint) {
        return h('div', { className: 'kp-rev' },
          renderNoticeCard('calendar', '正在排后面的复习', '计划正在生成或调整，完成后会自动更新。', true))
      }

      const daysUntil = Number(nextSprint.daysUntil) || 0
      const nextQuestions = Math.max(0, Number(nextSprint.questionCount ?? nextSprint.itemCount) || 0)
      const shownQuestions = nextItems.reduce((sum, entry) => sum + Math.max(1, Number(entry.questionCount) || 1), 0)
      const dayTitle = restToday
        ? '今天休息'
        : (daysUntil <= 1 ? '今天没有安排，明天开始' : `今天没有安排，${daysUntil} 天后继续`)
      const daySub = restToday
        ? `下一次安排在 ${srDateLabel(nextSprint.date)}（${daysUntil <= 1 ? '明天' : `${daysUntil} 天后`}）：${nextQuestions} 道题 · 约 ${nextSprint.totalMinutes} 分钟`
        : (daysUntil <= 1
          ? `计划已经排好，明天开始第一次练习：${nextQuestions} 道题 · 约 ${nextSprint.totalMinutes} 分钟`
          : `下一次安排在 ${srDateLabel(nextSprint.date)}：${nextQuestions} 道题 · 约 ${nextSprint.totalMinutes} 分钟`)
      return h('div', { className: 'kp-rev' },
        localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
        h('section', { className: 'kp-card upcoming-card', 'aria-label': restToday ? '今天休息' : '下一次复习安排' },
          h('div', { className: cx('upcoming-grid', nextItems.length === 0 && 'is-single') },
            h('div', { className: 'upcoming-summary' },
              h('div', { className: 'result-hero' },
                h('span', { className: 'result-icon is-rest', 'aria-hidden': 'true' }, h(Icon, { name: 'calendar', size: 21 })),
                h('div', null, h('h2', null, dayTitle), h('p', null, daySub))),
              h('div', { className: 'result-actions upcoming-actions' }, actionButtons('去错题集看看'))),
            nextItems.length > 0 ? h('div', { className: 'upcoming-preview' },
              h('h3', { className: 'upcoming-preview-title' }, '下一次做什么'),
              h('div', { className: 'kp-next-sprint-preview' },
                nextItems.map((entry) => h('div', { key: entry.id, className: 'kp-next-sprint-row' },
                  h('div', { className: 'kp-next-sprint-top' },
                    h('span', { className: 'kp-next-sprint-plan' }, `${entry.subject || '复习'} · ${SR_TASK_LABEL[entry.taskKind] || '练习'}`),
                    h('span', { className: 'kp-next-sprint-meta' }, `约 ${entry.estMinutes} 分钟`)),
                  h('strong', { className: 'kp-next-sprint-title' }, entry.topicName || '复习'))),
                nextQuestions > shownQuestions
                  ? h('div', { className: 'kp-next-sprint-more' }, `还有 ${nextQuestions - shownQuestions} 道题，打开计划可查看全部`)
                  : null)) : null)))
    }

    const required = items.filter((item) => item.tier === 'focus' || item.tier === 'core')
    const pendingRequired = required.filter((item) => item.state === 'pending')
    const doneOrSkippedRequired = required.filter((item) => item.state !== 'pending')
    const allSettled = required.length > 0 && pendingRequired.length === 0
    const pendingBonus = items.filter((item) => item.tier === 'bonus' && item.state === 'pending')
    const doneItems = items.filter((item) => item.state === 'done')
    const skippedItems = items.filter((item) => item.state === 'skipped')
    const fallbackPlan = activePlanList.find((plan) => plan.source === 'rule' && plan.aiStatus === 'failed') || null
    const questionCountOf = (list) => list.reduce((sum, entry) => sum + Math.max(1, Array.isArray(entry.questions) ? entry.questions.length : 1), 0)

    if (allSettled) {
      const correct = doneItems.filter((item) => item.result === 'correct')
      const requiredQuestions = questionCountOf(required)
      const correctQuestions = questionCountOf(correct)
      const doneQuestions = questionCountOf(doneItems)
      const skippedQuestions = questionCountOf(skippedItems)
      const plan = today.plans && today.plans[0] ? today.plans[0] : null
      const tomorrowKey = srAddDays(srTodayKey(), 1)
      const tomorrowRest = cycle && Array.isArray(cycle.skipWeekdays) && cycle.skipWeekdays.indexOf(srWeekdayNum(tomorrowKey)) >= 0
      const tomorrowText = tomorrowRest ? `明天${srWeekday(tomorrowKey)}休息，不用做题` : `明天预计 ${(cycle && cycle.dailyTasks) || 3} 道题 · 约 ${(cycle && cycle.dailyMinutes) || 10} 分钟`
      return h('div', { className: 'kp-rev' },
        localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
        renderTodayFilters(),
        printSelectMode ? h('div', { className: 'task-list' }, visibleItems.map(renderTaskCard)) : null,
        h('section', { className: 'kp-card result-card result-card-done', 'aria-label': '今日完成小结' },
          h('div', { className: 'result-hero' },
            h('span', { className: 'result-icon', 'aria-hidden': 'true' }, h(Icon, { name: 'check', size: 22 })),
            h('div', null, h('h2', null, '今天收工！'), h('p', null, `今天 ${requiredQuestions} 道题都完成了，明天见。`))),
          h('dl', { className: 'result-stats' },
            h('div', null, h('dt', null, '完成题目'), h('dd', null, `${doneQuestions} 道`)),
            h('div', null, h('dt', null, '做题情况'), h('dd', null, `做对 ${correctQuestions} 题${requiredQuestions - correctQuestions - skippedQuestions > 0 ? ` · ${requiredQuestions - correctQuestions - skippedQuestions} 题已订正` : ''}`)),
            h('div', null, h('dt', null, '下次复测'), h('dd', null, skippedQuestions ? `今天跳过 ${skippedQuestions} 道` : '5 天后'))),
          doneItems.length > 0 ? h(React.Fragment, null,
            h('div', { className: 'kp-label', style: { color: 'var(--kp-ink)' } }, '今天练到的知识点'),
            h('ul', { className: 'progress-plain-list' }, doneItems.map((item) => h('li', { key: item.id }, `${item.topicName || '知识点'} · ${item.result === 'correct' ? '已经能做对' : (item.result === 'partial' ? '差一点，明天再巩固' : '再看一遍，明天再练')}`)))) : null,
          h('div', { className: 'tomorrow-box' },
            h('div', { className: 'tomorrow-box-title' }, '明天预告'),
            h('div', { className: 'tomorrow-box-body' }, tomorrowText)),
          h('div', { className: 'result-actions' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-soft', onClick: () => goTab('plans') }, '看整份计划'),
            pendingBonus.length > 0 ? h('button', { type: 'button', className: 'kp-btn', onClick: () => startSession(pendingBonus[0].id) }, `做一组加餐（${pendingBonus.length}）`) : null,
            h('button', { type: 'button', className: 'kp-linkbtn kp-linkbtn-dark', onClick: () => ctx.navigate('notebook') }, '去错题集看看')),
          plan ? h('p', { className: 'kp-sub', style: { margin: '12px 0 0' } }, `当前计划：${plan.title}${Number.isFinite(Number(plan.daysLeft)) ? ` · 还剩 ${plan.daysLeft} 天` : ''}`) : null))
    }

    const doneCount = doneOrSkippedRequired.filter((item) => item.state === 'done').length
    const requiredQuestions = questionCountOf(required)
    const pendingQuestions = questionCountOf(pendingRequired)
    const settledQuestions = questionCountOf(doneOrSkippedRequired)
    const nextRequired = pendingRequired[0] || null
    const nextSession = nextRequired || pendingBonus[0] || null
    let startBtnText = ''
    if (pendingRequired.length > 0) {
      if (doneCount > 0) {
        startBtnText = `继续第 ${settledQuestions + 1} 题`
      } else startBtnText = '开始今天的复习'
    } else if (pendingBonus.length > 0) startBtnText = `做加餐（${questionCountOf(pendingBonus)} 道）`
    const requiredMinutes = required.reduce((sum, item) => sum + (Number(item.estMinutes) || 0), 0) || Math.max(0, Number(today.totalMinutes) || 0)
    const pendingMinutes = pendingRequired.reduce((sum, item) => sum + (Number(item.estMinutes) || 0), 0)
    const donePct = requiredQuestions > 0 ? Math.round((settledQuestions / requiredQuestions) * 100) : 0
    const overviewTitle = doneCount > 0
      ? `已完成 ${settledQuestions} 题，还剩 ${pendingQuestions} 道必做`
      : `今天 ${requiredQuestions} 道题${requiredMinutes > 0 ? ` · 约 ${requiredMinutes} 分钟` : ''}`
    const sortedPending = pendingRequired.concat(pendingBonus).filter(matchesTodayFilters)
    const settled = items.filter((item) => item.state !== 'pending').sort((a, b) => (a.state === 'done' ? 0 : 1) - (b.state === 'done' ? 0 : 1))
    const visibleSkipped = settled.filter((item) => item.state === 'skipped' && matchesTodayFilters(item))
    const visibleDone = settled.filter((item) => item.state === 'done' && matchesTodayFilters(item))
    const noVisibleItems = hasActiveTodayFilters && sortedPending.length === 0 && visibleSkipped.length === 0 && visibleDone.length === 0

    return h('div', { className: 'kp-rev' },
      localError ? h(RevNote, { tone: 'red', icon: 'alert', children: `${humanError(localError)} 可以先继续做已经排好的题。` }) : null,
      today.autoReplanNotice && !autoReplanDismissed ? h(RevNote, {
        tone: 'amber', icon: 'info', role: 'status',
        children: '这两天没来得及做，剩下的已经帮你排好了。今天的题不变，明天继续。',
        actions: h('button', { type: 'button', className: 'kp-btn kp-btn-ghost kp-btn-sm', onClick: () => setAutoReplanDismissed(true) }, '知道了'),
      }) : null,
      fallbackPlan ? h(RevNote, {
        tone: 'amber', icon: 'info', role: 'status',
        children: 'AI 暂时没连上，先按基础规则排好了今天的题，可以直接开始。',
        actions: isParent ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { goTab('plans'); void openPlan(fallbackPlan.id) } }, '查看计划') : null,
      }) : null,
      Number(today.truncatedCount) > 0 ? h(RevNote, { tone: 'amber', icon: 'info', children: `今天题目较多，有 ${today.truncatedCount} 道题被截到后面的日子；家长可以在计划里调整预算或暂停计划。` }) : null,
      h('section', { className: 'kp-card today-hero', 'aria-label': '今日复习概览' },
        h('div', { className: 'today-hero-main' },
          h('div', { className: 'today-hero-date' }, srDateLabel(today.date || srTodayKey())),
          h('h2', { className: 'today-hero-title' }, overviewTitle),
          required.length > 0 ? h('div', { className: 'today-hero-progress' },
            h('div', { className: 'progress-bar', role: 'progressbar', 'aria-valuenow': donePct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': '今日必做完成进度' },
              h('div', { className: 'progress-bar-fill', style: { width: `${donePct}%` } })),
            h('span', { className: 'today-hero-progress-text' }, doneCount > 0 ? `还剩约 ${pendingMinutes} 分钟` : `已完成 ${settledQuestions}/${requiredQuestions}`)) : null),
        startBtnText && nextSession ? h('button', {
          type: 'button', className: 'kp-btn kp-btn-primary kp-btn-lg today-hero-cta',
          onClick: () => startSession(nextSession.id),
        }, startBtnText) : null),
      renderTodayFilters(),
      h('div', { className: 'task-list' },
        noVisibleItems ? h('div', { className: 'kp-card today-filter-empty' },
          h('span', { className: 'kp-sub' }, '没有符合筛选条件的题目'),
          h('button', { type: 'button', className: 'kp-linkbtn', onClick: clearTodayFilters }, '清空筛选')) : null,
        sortedPending.map((item, index) => renderTaskCard(item, index + 1)),
        visibleSkipped.map((item) => renderTaskCard(item)),
        visibleDone.map((item) => renderTaskCard(item))),
      isParent ? h('details', { className: 'kp-details-plain' },
        h('summary', null, h('span', null, '为什么这样排'), h('span', { className: 'chev', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronRight', size: 16 }))),
        h('div', { className: 'details-body' },
          h('ul', null, required.filter(matchesTodayFilters).map((item) => {
            const refs = (item.questions || []).map((question) => SR_REF_LABEL[question.refKind] || '').filter(Boolean)
            const codes = (item.reasonCodes || []).map((code) => SR_CODE_LABEL[code] || code)
            return h('li', { key: item.id },
              `${item.topicName || '知识点'} · ${SR_TASK_LABEL[item.taskKind] || item.taskKind} · ${item.reason || '按计划练这个知识点'}${refs.length ? ` · 来源：${Array.from(new Set(refs)).join(' / ')}` : ''}${codes.length ? ` · ${codes.join('、')}` : ''}`)
          })))) : null,
      startBtnText ? h('div', { className: 'today-bottom-bar' },
        h('span', { className: 'today-bottom-note' }, h(Icon, { name: 'target', size: 15 }), doneCount > 0 ? '做完剩下的必做就收工，加餐随你' : `做完这 ${requiredQuestions} 道题就收工`),
        nextSession ? h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-lg', onClick: () => startSession(nextSession.id) }, startBtnText) : null) : null)
  }

  /* ------------------------------- Plans UI ------------------------------ */

  const renderPlanCard = (plan) => {
    const coverage = Array.isArray(plan.coverage) ? plan.coverage : ((plan.context && Array.isArray(plan.context.topics)) ? plan.context.topics.map((t) => ({ topicId: t.id, topicName: t.name, state: 'not_started', covered: false, plannedCount: 0, doneCount: 0 })) : [])
    const sprints = Array.isArray(plan.sprints) ? plan.sprints : []
    const allItems = sprints.flatMap((sprint) => Array.isArray(sprint.items) ? sprint.items : [])
    const allRequired = allItems.filter((item) => item.tier !== 'bonus')
    const doneItems = allRequired.filter((item) => item.state === 'done' || item.state === 'skipped')
    const pct = allRequired.length > 0 ? Math.round((doneItems.length / allRequired.length) * 100) : 0
    const todaySummary = ((today && today.plans) || []).find((entry) => entry.planId === plan.id)
    const todayQuestions = Number(todaySummary ? (todaySummary.questionCount ?? todaySummary.itemCount ?? 0) : 0)
    const pendingTodayQuestions = Number(todaySummary ? (todaySummary.pendingRequiredQuestionCount ?? todaySummary.pendingRequiredCount ?? 0) : 0)
    const todayParts = todaySummary && todayQuestions > 0
      ? `今天 ${Math.max(0, todayQuestions - pendingTodayQuestions)}/${todayQuestions} 题`
      : '今天无题'
    const statusBadge = plan.status === 'generating'
      ? h('span', { className: 'kp-badge kp-badge-amber' }, '生成中')
      : (plan.paused ? h('span', { className: 'kp-badge kp-badge-amber' }, '已暂停') : h('span', { className: 'kp-badge kp-badge-primary' }, '进行中'))
    const topicNames = coverage.slice(0, 3).map((row) => row.topicName).filter(Boolean)
    const pointText = topicNames.length ? `${topicNames.join('、')}${coverage.length > topicNames.length ? ' 等' : ''} ${coverage.length} 个` : '暂无知识点'
    const progressText = isParent && Array.isArray(plan.coverage)
      ? `已完成 ${doneItems.length} / ${allRequired.length} 项 · ${pct}% · 已掌握 ${coverage.filter((row) => row.state === 'mastered').length}/${coverage.length} 个知识点`
      : `已完成 ${doneItems.length} 项 · 会复习 ${coverage.length} 个知识点`
    return h('article', { key: plan.id, className: cx('kp-card plan-card', highlightPlanId === plan.id ? 'is-highlight' : '') },
      h('div', { className: 'plan-card-top' },
        h('div', { className: 'plan-card-title-wrap' },
          h('h3', { className: 'plan-card-title' }, plan.title),
          statusBadge),
        h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { setHighlightPlanId(plan.id); void openPlan(plan.id) } }, '查看详情', h(Icon, { name: 'arrowRight', size: 14 }))),
      h('div', { className: 'plan-card-meta' },
        h('span', { className: 'num' }, srFmtRange(plan.startDate, plan.endDate)),
        h('span', { className: 'kp-sep', 'aria-hidden': 'true' }, '·'),
        h('span', null, `每天 ${plan.dailyTasks} 题 / ${plan.dailyMinutes} 分钟`),
        h('span', { className: 'kp-sep', 'aria-hidden': 'true' }, '·'),
        h('span', null, todayParts)),
      h('div', { className: 'progress-row' },
        h('div', { className: 'progress-bar', 'aria-hidden': 'true' }, h('div', { className: 'progress-bar-fill', style: { width: `${pct}%` } })),
        h('span', { className: 'progress-text' }, progressText)),
      h('dl', { className: 'plan-dl' },
        h('div', null, h('dt', null, '每天做什么'), h('dd', null, `每天 ${plan.dailyTasks} 题 · ${plan.dailyMinutes} 分钟 · ${srRestText(plan.skipWeekdays)}`)),
        h('div', null, h('dt', null, '会复习哪些知识点'), h('dd', null, pointText))))
  }

  const renderPlansHome = () => {
    if (!plansLoaded) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        h('div', { className: 'kp-sr-skel kp-sr-skel-hero' }),
        h('div', { className: 'kp-sr-skel kp-sr-skel-row' }))
    }
    const activeList = plans.filter((plan) => plan && plan.status !== 'archived' && plan.status !== 'completed')
    return h('div', { className: 'kp-rev' },
      localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
      h('div', { className: 'plans-top-actions' },
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => setCreatePlanOpen(true) }, h(Icon, { name: 'plus', size: 15 }), '创建复习计划')),
      h(ReviewActivityCard, { activity }),
      h('div', { className: 'section-title-row' },
        h('h2', null, '当前计划'),
        h('span', { className: 'kp-sub' }, `共 ${activeList.length} 份进行中的计划`)),
      activeList.length > 0
        ? h('div', { className: 'plan-list' }, activeList.map(renderPlanCard))
        : h('div', { className: 'kp-card', style: { textAlign: 'center', color: '#475569' } }, '还没有进行中的计划，点击上方「创建复习计划」开始。'))
  }

  const renderPlanDetail = () => {
    if (!planDetail) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        h('div', { className: 'kp-sr-skel kp-sr-skel-hero' }))
    }
    const plan = planDetail
    const sprints = Array.isArray(plan.sprints) ? plan.sprints : []
    const coverage = Array.isArray(plan.coverage) ? plan.coverage : ((plan.context && Array.isArray(plan.context.topics)) ? plan.context.topics.map((t) => ({ topicId: t.id, topicName: t.name, state: 'not_started', covered: false, plannedCount: 0, doneCount: 0, hasQuestions: false })) : [])
    const materialsInContext = plan.context && Array.isArray(plan.context.materials) ? plan.context.materials : []
    const generating = plan.status === 'generating'
    const todayKey = srTodayKey()
    const todaySprint = sprints.find((sprint) => sprint.date === todayKey) || null
    const todayItems = todaySprint && Array.isArray(todaySprint.items) ? todaySprint.items : []
    const todayReq = todayItems.filter((item) => item.tier !== 'bonus')
    const todayDone = todayReq.filter((item) => item.state === 'done' || item.state === 'skipped').length
    const daysLeft = srDiffDays(todayKey, plan.endDate)
    const fallbackNote = plan.source === 'rule' && (plan.aiStatus === 'failed' || plan.aiStatus === 'none') ? 'AI 暂时没连上，先按基础规则排好了这份计划。' : (plan.source === 'ai' ? 'AI 已结合材料与学情排好这份计划。' : '')
    const selected = selectedDay || todayKey
    const selectedSprint = sprints.find((sprint) => sprint.date === selected) || null
    const selectedItems = selectedSprint && Array.isArray(selectedSprint.items) ? selectedSprint.items : []
    const statusBadge = plan.status === 'generating'
      ? h('span', { className: 'kp-badge kp-badge-amber' }, '生成中')
      : (plan.paused ? h('span', { className: 'kp-badge kp-badge-amber' }, '已暂停')
        : (plan.status === 'archived' ? h('span', { className: 'kp-badge kp-badge-grey' }, '已归档')
          : (plan.status === 'completed' ? h('span', { className: 'kp-badge kp-badge-green' }, '已完成') : h('span', { className: 'kp-badge kp-badge-primary' }, '进行中'))))

    const onReplan = async () => {
      setBusy(true); setLocalError(null)
      try {
        const res = await api('POST', `/review/plans/${encodeURIComponent(plan.id)}/replan`, {})
        setPlanDetail(res.plan || plan)
        setInlineConfirm('')
        if (res && res.aiStatus === 'running' && (res.pendingAiRunId || res.runId)) void srTrackAgentRun(ctx, res.pendingAiRunId || res.runId)
        const msg = res.aiStatus === 'running' ? '正在重排剩余计划…' : (res.aiStatus === 'failed' ? 'AI 没连上，已按基础规则重排剩余' : '已重排明天起的剩余题目')
        setReplanNotice(res.aiStatus === 'running' ? '' : msg)
        ctx.showToast(msg)
        void refreshAfterAction(); void loadPlans()
      } catch (error) {
        setLocalError(error); setInlineConfirm(''); ctx.showToast(humanError(error))
        setReplanNotice(humanError(error))
      } finally { setBusy(false) }
    }
    const onPlanAction = async (action, body) => {
      setBusy(true); setLocalError(null)
      try {
        const res = await api('POST', `/review/plans/${encodeURIComponent(plan.id)}/${action}`, body || {})
        if (res && res.plan) setPlanDetail(res.plan)
        if (action === 'sync-context') ctx.showToast('已把材料库最新版本同步到计划上下文')
        else if (action === 'pause') ctx.showToast('已暂停这份计划；今天不再显示它的题目')
        else if (action === 'resume') ctx.showToast('已恢复这份计划')
        else if (action === 'archive') { ctx.showToast('已归档这份计划'); setInlineConfirm(''); void loadPlans(); goTab('plans') }
        void refreshAfterAction(); void loadPlans()
      } catch (error) { setLocalError(error); setInlineConfirm(''); ctx.showToast(humanError(error)) } finally { setBusy(false) }
    }
    const removePlan = async () => {
      setBusy(true); setLocalError(null)
      try {
        await api('DELETE', `/review/plans/${encodeURIComponent(plan.id)}`)
        setInlineConfirm('')
        ctx.showToast('已删除这份计划，材料和答题证据仍保留')
        void loadPlans(); void loadToday(); goTab('plans')
      } catch (error) { setLocalError(error); setInlineConfirm(''); ctx.showToast(humanError(error)) } finally { setBusy(false) }
    }

    const calendarDays = []
    const firstOfMonth = new Date(calYear, calMonth - 1, 1)
    const startOffset = (firstOfMonth.getDay() + 6) % 7
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(calYear, calMonth - 1, 1 - startOffset + i)
      calendarDays.push({ iso: srKeyOfDate(d), day: d.getDate(), otherMonth: d.getMonth() !== calMonth - 1, weekday: d.getDay() })
    }
    const calCells = calendarDays.map((cell) => {
      const iso = cell.iso
      const sprint = sprints.find((entry) => entry.date === iso)
      const dayItems = sprint && Array.isArray(sprint.items) ? sprint.items : []
      const inRange = iso >= plan.startDate && iso <= plan.endDate
      const isRest = inRange && Array.isArray(plan.skipWeekdays) && plan.skipWeekdays.indexOf(cell.weekday) >= 0
      const allDone = dayItems.length > 0 && dayItems.every((item) => item.state === 'done' || item.state === 'skipped')
      const allExpired = dayItems.length > 0 && dayItems.every((item) => item.state === 'expired')
      let sub = null
      if (iso === todayKey) sub = h('span', { className: 'cal-day-sub' }, '今天')
      else if (isRest) sub = h('span', { className: 'cal-day-sub' }, '休')
      else if (inRange && allDone) sub = h('span', { className: 'cal-day-dot', 'aria-label': '已完成' })
      else if (inRange && allExpired) sub = h('span', { className: 'cal-day-sub' }, '过期')
      else if (inRange && dayItems.length > 0) sub = h('span', { className: 'cal-day-sub' }, `${dayItems.length}题`)
      else sub = h('span', { style: { height: '5px' } })
      return h('button', {
        key: iso, type: 'button',
        className: cx('cal-day', cell.otherMonth ? 'is-other' : '', iso === todayKey ? 'is-today' : '', iso === selected ? 'is-selected' : ''),
        'aria-label': `${cell.otherMonth ? '下个月' : ''}${calMonth}月${cell.day}日${iso === todayKey ? '（今天）' : ''}`,
        'aria-pressed': iso === selected ? 'true' : 'false',
        onClick: () => { setSelectedDay(iso); if (cell.otherMonth) { const dt = srParseDateKey(iso); setCalYear(dt.getFullYear()); setCalMonth(dt.getMonth() + 1) } },
      }, h('span', null, String(cell.day)), sub)
    })
    const weekHeads = ['一', '二', '三', '四', '五', '六', '日']
    const prevMonth = () => { if (calMonth <= 1) { setCalYear((y) => y - 1); setCalMonth(12) } else setCalMonth((m) => m - 1) }
    const nextMonth = () => { if (calMonth >= 12) { setCalYear((y) => y + 1); setCalMonth(1) } else setCalMonth((m) => m + 1) }

    const canAct = isParent && plan.status !== 'archived'
    const actionsRow = canAct ? h('div', { className: 'detail-actions' },
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy, onClick: () => setCycleDrawer({ title: '修改计划', targetPlan: plan, fromLegacy: false }) }, '修改计划'),
      h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('button', { type: 'button', className: 'kp-btn', disabled: busy || !plan.canReplan, onClick: () => { setInlineConfirm('replan'); setMoreMenuOpen(false) } }, '从明天起重排'),
        h('span', { className: 'replan-left-text' }, plan.canReplan ? `还可重排 ${plan.replanRemaining} 次` : '今天已用完或不可重排')),
      h('div', { className: 'kp-dropdown' },
        h('button', {
          type: 'button', className: 'kp-btn', 'aria-haspopup': 'menu', 'aria-expanded': moreMenuOpen ? 'true' : 'false',
          onClick: () => setMoreMenuOpen((v) => !v),
        }, '更多', h(Icon, { name: 'chevronDown', size: 14 })),
        moreMenuOpen ? h('div', { className: 'kp-menu', role: 'menu', 'aria-label': '更多计划操作' },
          h('button', { type: 'button', role: 'menuitem', disabled: busy, onClick: () => { setMoreMenuOpen(false); void onPlanAction(plan.paused ? 'resume' : 'pause') } }, h(Icon, { name: 'pause', size: 14 }), plan.paused ? '恢复计划' : '暂停计划'),
          h('button', { type: 'button', role: 'menuitem', onClick: () => { setMoreMenuOpen(false); setReportOpen((v) => !v) } }, '计划报告'),
          plan.status === 'active' ? h('button', { type: 'button', role: 'menuitem', onClick: () => { setMoreMenuOpen(false); setInlineConfirm('archive') } }, '归档') : null,
          h('button', { type: 'button', role: 'menuitem', className: 'is-danger', onClick: () => { setMoreMenuOpen(false); setInlineConfirm('delete') } }, h(Icon, { name: 'trash', size: 14 }), '删除')) : null)) : null

    const inlineBar = inlineConfirm === 'replan'
      ? h('div', { className: 'inline-confirm-bar' },
        h('span', null, '只重排明天起的题，今天不变。确认重排？'),
        h('div', { className: 'discard-bar-btns' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary', disabled: busy, onClick: () => void onReplan() }, '确认重排'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setInlineConfirm('') }, '取消')))
      : inlineConfirm === 'archive'
        ? h('div', { className: 'inline-confirm-bar is-warn' },
          h('span', null, '归档后不再自动排新题，历史记录保留。确认归档？'),
          h('div', { className: 'discard-bar-btns' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary', disabled: busy, onClick: () => void onPlanAction('archive') }, '确认归档'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setInlineConfirm('') }, '取消')))
        : inlineConfirm === 'delete'
          ? h('div', { className: 'inline-confirm-bar is-warn' },
            h('span', null, '删除后这份计划不再显示，已完成记录保留。确认删除？'),
            h('div', { className: 'discard-bar-btns' },
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, style: { color: 'var(--kp-red-ink)', borderColor: '#FDA4AF' }, onClick: () => void removePlan() }, '确认删除'),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setInlineConfirm('') }, '取消')))
          : null

    const reportCard = isParent && reportOpen ? (() => {
      const allItems = sprints.flatMap((sprint) => (sprint.items || []))
      const done = allItems.filter((item) => item.state === 'done').length
      const skipped = allItems.filter((item) => item.state === 'skipped').length
      const expired = allItems.filter((item) => item.state === 'expired').length
      const coveredCount = coverage.filter((row) => row.covered).length
      const uncovered = coverage.filter((row) => !row.covered)
      return h('section', { className: 'kp-card', 'aria-label': '计划报告' },
        h('div', { className: 'kp-card-head' },
          h('h2', { className: 'kp-card-title' }, '计划报告'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setReportOpen(false) }, '收起报告')),
        h('dl', { className: 'result-stats', style: { marginTop: 0 } },
          h('div', null, h('dt', null, '已完成'), h('dd', null, String(done))),
          h('div', null, h('dt', null, '跳过 / 过期'), h('dd', null, `${skipped} / ${expired}`)),
          h('div', null, h('dt', null, '覆盖知识点'), h('dd', null, `${coveredCount} / ${coverage.length}`))),
        h('p', { className: 'kp-sub', style: { margin: 0 } }, uncovered.length > 0
          ? `尚未覆盖：${uncovered.map((row) => row.topicName).join('、')}。可以上传对应材料或去错题集补充。`
          : '覆盖完成，可以按节奏准备下一阶段或再来一份专项训练。'))
    })() : null

    const coverageRows = coverage.length === 0
      ? h('span', { className: 'kp-sub' }, '这份计划还没有知识点覆盖记录。')
      : h('div', { className: 'kp-list-rows' }, coverage.map((row) => h('div', { key: row.topicId, className: 'kp-list-row' },
        h('div', null,
          h('div', { className: 'kp-list-row-title' }, row.topicName),
          isParent ? h('div', { className: 'kp-list-row-sub' }, `计划内出现 ${row.plannedCount || 0} 次 · 完成 ${row.doneCount || 0} 次${row.hasQuestions === false ? ' · 暂无可用题目' : ''}`) : null),
        isParent ? h('span', { className: cx('kp-badge', row.state === 'mastered' ? 'kp-badge-green' : (row.state === 'learning' ? 'kp-badge-amber' : (row.state === 'consolidating' ? 'kp-badge-blue' : 'kp-badge-grey'))) }, SR_TOPIC_STATE_LABEL[row.state] || row.state) : null)))

    const materialsCard = h('div', { className: 'right-section' },
      h('h3', null, '用了哪些材料'),
      materialsInContext.length === 0
        ? h('p', { className: 'kp-sub', style: { margin: 0 } }, '没有使用材料，题目来自错题和课本练习。')
        : h('div', { className: 'kp-list-rows' }, materialsInContext.map((material) => h('div', { key: material.materialId, className: 'kp-list-row' },
          h('div', null,
            h('div', { className: 'kp-list-row-title' }, material.title, ' ',
              material.required ? h('span', { className: 'kp-badge kp-badge-blue', style: { marginLeft: '4px' } }, '必做') : null),
            h('div', { className: 'kp-list-row-sub' }, `${SR_MATERIAL_KIND_LABEL[material.kind] || material.kind} · 使用版本 v${material.version}${material.kind === 'supplement' ? ' · 教辅材料优先' : ''} · ${(material.questions || []).length} 道题`)),
          h('span', { className: 'kp-sub' }, (material.questions || []).length ? `${material.questions.length} 题` : '仅主题')))),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' } },
        isParent ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void onPlanAction('sync-context') }, h(Icon, { name: 'refresh', size: 13 }), '同步材料') : null,
        isParent ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setUploadOpen({}) }, h(Icon, { name: 'upload', size: 13 }), '上传教辅材料') : null),
      h('span', { className: 'kp-sub', style: { display: 'block', marginTop: '8px' } }, '之后修改材料库不会自动改变这份计划，需要点「同步材料」更新。'))

    const basisCard = isParent ? h('div', { className: 'right-section' },
      h('details', { className: 'kp-details-plain', style: { border: 0, padding: 0, background: 'transparent' } },
        h('summary', null, h('span', null, '为什么这样排'), h('span', { className: 'chev', 'aria-hidden': 'true' }, h(Icon, { name: 'chevronRight', size: 15 }))),
        h('div', { className: 'details-body' },
          h('div', { className: 'kp-sr-chips', style: { marginBottom: '8px' } },
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, `${plan.range && Array.isArray(plan.range.unitIds) ? plan.range.unitIds.length : 0} 个单元`),
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, `${coverage.length} 个知识点`),
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-muted' }, `${materialsInContext.length} 份材料`),
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-blue' }, plan.source === 'ai' ? 'AI 排期' : '基础规则排程'),
            h('span', { className: 'kp-sr-chip kp-sr-chip-sm kp-sr-chip-amber' }, `今日重排 ${plan.replanCount || 0} / 3`)),
          h('p', { className: 'kp-sub', style: { margin: 0 } }, plan.basis
            ? `候选：用了 ${plan.basis.materialsCount ?? materialsInContext.length} 份材料（其中 ${plan.basis.requiredQuestions ?? 0} 道必做题）、${plan.basis.mistakesCount ?? 0} 道错题、${plan.basis.bankQuestionsCount ?? 0} 道课标题库题；按范围顺序、知识点状态与每日预算均匀铺开。`
            : '候选：教辅材料题优先 → 其他材料题 → 错题回炉 → 课标题库题；AI 不能生成新题或修改答案。')))) : null

    let selectedDayData = null
    if (selectedItems.length === 0) {
      const isRestDay = selected >= plan.startDate && selected <= plan.endDate && plan.skipWeekdays && plan.skipWeekdays.indexOf(srWeekdayNum(selected)) >= 0
      selectedDayData = h('p', { className: 'kp-sub', style: { margin: 0 } }, isRestDay ? '这天是休息日，不排题。' : '这一天没有安排。')
    } else {
      selectedDayData = h('div', { className: 'day-task-list' }, selectedItems.map((item) => {
        const dayState = item.state === 'done' ? '已完成' : (item.state === 'skipped' ? '已跳过' : (item.state === 'expired' ? '已过期' : '待做'))
        const dayTone = item.state === 'done' ? 'kp-badge-green' : (item.state === 'expired' ? 'kp-badge-red' : 'kp-badge-grey')
        return h('div', { key: item.id, className: 'day-task-row' },
          h('div', null,
            h('div', { className: 'day-task-name' }, item.topicName || '知识点'),
            h('div', { className: 'day-task-sub' }, `${SR_TASK_LABEL[item.taskKind] || item.taskKind} · ${SR_TIER_LABEL[item.tier] || item.tier}${Array.isArray(item.questions) && item.questions.length > 0 ? ` · ${item.questions.length} 题` : ''}${item.reason && isParent ? ` · ${item.reason}` : ''}`)),
          h('span', { className: cx('kp-badge', dayTone) }, dayState))
      }))
    }

    return h('div', { className: 'kp-rev' },
      localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
      h('button', { type: 'button', className: 'kp-linkbtn kp-linkbtn-dark', onClick: () => { setPlanDetailId(null); setPlanDetail(null); setInlineConfirm(''); setMoreMenuOpen(false) } }, h(Icon, { name: 'arrowLeft', size: 15 }), '返回计划'),
      h('div', { className: 'detail-head' },
        h('div', { className: 'detail-title-row' },
          h('h2', null, plan.title),
          statusBadge),
        h('p', { className: 'detail-sub' }, `${plan.subject} · ${plan.gradeTerm || ''} · ${srFmtRange(plan.startDate, plan.endDate)} · 每天 ${plan.dailyTasks} 题 / ${plan.dailyMinutes} 分钟`)),
      cycle ? h('section', { className: 'kp-cycle-bar', 'aria-label': '当前复习周期' },
        h('span', { className: 'cb-icon', 'aria-hidden': 'true' }, h(Icon, { name: 'calendar', size: 15 })),
        h('p', { className: 'cb-text' },
          h('span', { className: 'cb-part1' },
            h('strong', null, srFmtRange(cycle.startDate, cycle.endDate)),
            h('span', { className: 'kp-sep', 'aria-hidden': 'true' }, '·'),
            h('span', { className: 'cb-strong' }, cycle.title)),
          h('span', { className: 'kp-sep cb-sep2', 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'cb-part2' }, `每天 ${cycle.dailyTasks} 题 / ${cycle.dailyMinutes} 分钟 · ${srRestText(cycle.skipWeekdays)}`))) : null,
      plan.paused ? h(RevNote, {
        tone: 'amber', icon: 'pause',
        children: '已暂停 · 暂停期间不会自动排进新题，已有记录保留。',
        actions: canAct ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => void onPlanAction('resume') }, '恢复计划') : null,
      }) : null,
      generating ? h(RevNote, {
        tone: 'blue', icon: 'clock',
        children: '正在排这份复习计划…可以先去别处，完成后会出现在计划里。',
      }) : null,
      fallbackNote ? h(RevNote, { tone: plan.source === 'rule' ? 'amber' : 'green', icon: plan.source === 'rule' ? 'info' : 'check', children: fallbackNote }) : null,
      plan.autoReplanNoticeToday ? h(RevNote, { tone: 'amber', icon: 'info', children: `检测到落后，已自动重排明天起的剩余计划（${plan.autoReplanDate || ''}，每天最多 1 次，保留已完成项）。` }) : null,
      actionsRow,
      inlineBar,
      replanNotice ? h(RevNote, { tone: 'blue', icon: 'info', children: replanNotice }) : null,
      plan.status !== 'archived' && plan.canReplan === false && plan.replanRemaining === 0 ? h(RevNote, { tone: 'amber', icon: 'info', children: '今天已经重排 3 次了，明天会自动按新节奏来。' }) : null,
      reportCard,
      h('div', { className: 'detail-grid' },
        h('section', { className: 'kp-card' },
          h('div', { className: 'cal-head' },
            h('h2', { className: 'kp-card-title' }, '每天做什么'),
            h('div', { className: 'cal-month' },
              h('button', { type: 'button', className: 'kp-icon-btn', style: { width: '30px', height: '30px' }, 'aria-label': '上个月', onClick: prevMonth }, h(Icon, { name: 'arrowLeft', size: 14 })),
              h('span', null, `${calYear}年${calMonth}月`),
              h('button', { type: 'button', className: 'kp-icon-btn', style: { width: '30px', height: '30px' }, 'aria-label': '下个月', onClick: nextMonth }, h(Icon, { name: 'arrowRight', size: 14 })))),
          h('div', { className: 'cal-grid', role: 'group', 'aria-label': '计划日历' },
            weekHeads.map((head) => h('span', { key: head, className: 'cal-week' }, head)),
            calCells),
          h('div', { className: 'cal-legend' },
            h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--kp-green)' } }), '已完成'),
            h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--kp-primary)' } }), '今天'),
            h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--kp-border-strong)' } }), '休息日')),
          h('div', { className: 'day-task-block' },
            h('h3', null, `${srDateLabel(selected)} 的练习`),
            selectedDayData),
          selected !== todayKey && selected >= todayKey ? h('button', { type: 'button', className: 'kp-linkbtn', style: { marginTop: '8px' }, onClick: () => { setSelectedDay(todayKey); goTab('today') } }, '回到今天的题 ', h(Icon, { name: 'arrowRight', size: 13 })) : null),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
          h('section', { className: 'kp-card' },
            h('div', { className: 'right-section', style: { marginTop: 0, paddingTop: 0 } },
              h('h3', null, '会复习哪些知识点'),
              coverageRows),
            materialsCard,
            basisCard))))
  }

  /* ------------------------------ Materials UI ---------------------------- */

  const renderMaterials = () => {
    const list = Array.isArray(materials) ? materials : []
    const filters = [['all', '全部'], ['supplement', '教辅材料'], ['handout', '讲义试卷'], ['notes', '笔记']]
    const filtered = list.filter((material) => {
      if (materialFilter === 'all') return true
      if (materialFilter === 'handout') return material.kind === 'handout' || material.kind === 'exam' || material.kind === 'worksheet'
      if (materialFilter === 'notes') return material.kind === 'notes' || material.kind === 'other'
      return material.kind === materialFilter
    })
    return h('div', { className: 'kp-rev' },
      localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
      h('div', { className: 'materials-toolbar' },
        h('div', { className: 'filter-pills', role: 'group', 'aria-label': '材料类别筛选' },
          filters.map(([key, label]) => h('button', {
            key, type: 'button', className: 'filter-pill', 'aria-pressed': materialFilter === key ? 'true' : 'false',
            onClick: () => setMaterialFilter(key),
          }, label))),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => setUploadOpen({}) }, h(Icon, { name: 'upload', size: 15 }), '上传教辅材料')),
      filtered.length === 0
        ? h('div', { className: 'kp-card', style: { textAlign: 'center', color: '#475569' } },
          list.length === 0 ? '还没有材料，上传教辅材料或讲义，排计划时会优先用它们。' : '这一类还没有材料，点右上角「上传教辅材料」试试。')
        : h('div', { className: 'materials-grid' }, filtered.map((material) => {
          const parsed = material.parsed || {}
          const ready = srMaterialReady(material)
          const status = parsed.status === 'parsing' ? '解析中' : (ready ? `已解析 v${parsed.version || 1}` : (parsed.status === 'failed' ? '解析失败' : '待解析'))
          const statusTone = ready ? 'kp-badge-green' : (parsed.status === 'failed' ? 'kp-badge-red' : 'kp-badge-amber')
          return h('article', { key: material.id, className: 'material-card' },
            h('div', { className: 'material-card-top' },
              h('h3', null, material.title),
              h('span', { className: `kp-badge ${statusTone}` }, status)),
            h('div', { className: 'task-type-text' }, `${SR_MATERIAL_KIND_LABEL[material.kind] || material.kind} · ${material.subject || '未指定学科'} ${material.gradeTerm || ''}`),
            h('p', { className: 'material-points' }, `知识点：${(parsed.knowledgePoints || []).map((p) => p.name || p).slice(0, 3).join('、') || '未提取知识点'}${material.note ? ` · ${material.note}` : ''}${material.required ? ' · 必做' : ''}`),
            h('div', { className: 'material-foot' },
              h('span', null, ready ? `${(parsed.questions || []).length} 道题` : (parsed.status === 'parsing' ? '正在解析题目…' : '暂未解析')),
              h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => void openMaterial(material.id) }, '查看识别内容')))
        })))
  }

  const renderMaterialDetail = () => {
    const material = materialDetail
    if (!material) {
      return h('div', { className: 'kp-rev', 'aria-busy': 'true' },
        h('div', { className: 'kp-sr-skel kp-sr-skel-hero' }))
    }
    const parsed = material.parsed || {}
    const questions = Array.isArray(parsed.questions) ? parsed.questions : []
    const points = Array.isArray(parsed.knowledgePoints) ? parsed.knowledgePoints : []
    const parsing = parsed.status === 'parsing'
    const ready = srMaterialReady(material)
    const statusText = parsing ? '解析中' : (ready ? `已解析 v${parsed.version || 1}` : (parsed.status === 'failed' ? '解析失败' : '待解析'))
    const statusTone = ready ? 'kp-badge-green' : (parsed.status === 'failed' ? 'kp-badge-red' : 'kp-badge-amber')
    const runParse = async () => {
      setBusy(true); setLocalError(null)
      try {
        const res = await api('POST', `/review/materials/${encodeURIComponent(material.id)}/parse`, {})
        if (res && res.material) setMaterialDetail(res.material)
        if (res && res.aiStatus === 'running' && res.pendingAiRunId) void srTrackAgentRun(ctx, res.pendingAiRunId)
        ctx.showToast(res && res.aiStatus === 'running' ? '正在重新解析材料…' : (res && res.aiStatus === 'failed' ? '解析没有成功，可以手动编辑' : '已重新解析'))
        void loadMaterials()
      } catch (error) { setLocalError(error); ctx.showToast(humanError(error)) } finally { setBusy(false) }
    }
    const deleteMaterial = async () => {
      setBusy(true); setLocalError(null)
      try {
        await api('DELETE', `/review/materials/${encodeURIComponent(material.id)}?role=${ctx.role}`)
        ctx.showToast('已删除材料；已生成的计划快照仍保留')
        setMaterialDetail(null); setMaterialDetailId(null); void loadMaterials(); goTab('materials')
      } catch (error) { setLocalError(error); ctx.showToast(humanError(error)) } finally { setBusy(false) }
    }
    const actions = isParent ? h('div', { className: 'detail-actions' },
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy || parsing, onClick: () => void runParse() }, h(Icon, { name: 'refresh', size: 14 }), parsing ? ' 解析中…' : ' 重新解析'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm', disabled: busy, onClick: () => setEditMaterial(material) }, h(Icon, { name: 'edit', size: 14 }), ' 编辑文本/题目'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-danger kp-btn-sm', disabled: busy, onClick: () => void deleteMaterial() }, h(Icon, { name: 'trash', size: 14 }), ' 删除')) : null
    const usageRows = isParent && Array.isArray(material.usedByPlans) && material.usedByPlans.length > 0
      ? material.usedByPlans.map((entry) => h('div', { key: entry.planId, className: 'kp-list-row' },
        h('span', { className: 'kp-list-row-title' }, entry.title),
        h('span', { className: 'kp-badge kp-badge-green' }, SR_PLAN_STATUS_LABEL[entry.status] || entry.status)))
      : h('span', { className: 'kp-sub' }, '还没有被任何计划引用。')
    const questionCards = questions.map((question, index) => {
      const choices = Array.isArray(question.choices) && question.choices.length > 0
        ? h('div', { className: 'kp-sub' }, question.choices.map((choice) => `${choice.key}. ${choice.text}`).join('　'))
        : null
      let answerBlock = null
      if (isParent && (question.answer || question.solution)) {
        answerBlock = h('div', { className: 'answer-block', style: { marginTop: '6px' } },
          question.answer ? h(React.Fragment, null, h('strong', null, '答案：'), question.answer) : null,
          h('span', { className: 'kp-badge kp-badge-amber', style: { marginLeft: question.answer ? '6px' : 0 } }, '答案来自上传材料，请核对'),
          question.solution ? h('div', null, h('strong', null, '解析：'), question.solution) : null)
      } else if (!isParent) {
        answerBlock = h('div', { className: 'kp-sub' }, '答案与解析在判定后可见')
      }
      return h('div', { key: question.id || index, className: 'month-task', style: { padding: '10px 0', borderBottom: '1px dashed var(--kp-border)' } },
        h('div', { style: { fontSize: '13.5px', color: 'var(--kp-ink)', lineHeight: 1.7 } }, `${index + 1}. `, h(RichText, { text: question.stem || '' })),
        choices,
        answerBlock,
        h('div', { className: 'chip-wrap', style: { marginTop: '4px' } },
          (question.knowledgePoints || []).map((point) => h('span', { key: point.canonicalId || point.name, className: 'chip-static' }, point.name || point)),
          question.required ? h('span', { className: 'kp-badge kp-badge-blue' }, '必做') : null))
    })
    return h('div', { className: 'kp-rev' },
      localError ? h(RevNote, { tone: 'red', icon: 'alert', children: humanError(localError) }) : null,
      h('button', { type: 'button', className: 'kp-linkbtn kp-linkbtn-dark', onClick: () => { setMaterialDetailId(null); setMaterialDetail(null); goTab('materials') } }, h(Icon, { name: 'arrowLeft', size: 15 }), '返回材料库'),
      h('section', { className: 'kp-card' },
        h('div', { className: 'detail-head', style: { marginBottom: '16px' } },
          h('div', { className: 'detail-title-row' },
            h('h2', null, material.title),
            h('span', { className: `kp-badge ${statusTone}` }, statusText),
            material.required ? h('span', { className: 'kp-badge kp-badge-blue' }, '必做') : null),
          h('p', { className: 'detail-sub' }, `${SR_MATERIAL_KIND_LABEL[material.kind] || material.kind} · ${material.subject || '未指定学科'} ${material.gradeTerm || ''}${material.note ? ` · ${material.note}` : ''}`),
          actions),
        parsed.status === 'failed' ? h(RevNote, { tone: 'red', icon: 'alert', children: `${parsed.error || '解析失败'}；可以重试解析，或手动粘贴文本。` }) : null,
        h('div', { className: 'right-section', style: { marginTop: 0, paddingTop: '14px' } },
          h('h3', null, '识别文本摘要'),
          ready || (parsed.text || material.text)
            ? h('p', { style: { margin: 0, fontSize: '13.5px', color: 'var(--kp-ink)', lineHeight: 1.75, whiteSpace: 'pre-wrap' } }, parsed.text || material.text || parsed.summary || '（还没有识别文本）')
            : h('p', { className: 'kp-sub', style: { margin: 0 } }, '正在提取题目文字与知识点…')),
        parsed.summary ? h('div', { className: 'right-section' }, h('h3', null, '摘要'), h('p', { style: { margin: 0, fontSize: '13.5px', color: 'var(--kp-ink)', lineHeight: 1.75 } }, parsed.summary)) : null,
        h('div', { className: 'right-section' },
          h('h3', null, '提取题目'),
          questions.length === 0 ? h('p', { className: 'kp-sub', style: { margin: 0 } }, '这份材料没有提取到题目，仍可作为知识点和主题上下文。') : questionCards),
        h('div', { className: 'right-section' },
          h('h3', null, '知识点'),
          h('div', { className: 'chip-wrap' }, points.length > 0
            ? points.map((point) => h('span', { key: point.canonicalId || point.name, className: 'chip-static' }, point.name || point))
            : h('span', { className: 'kp-sub' }, '暂未匹配知识点'))),
        h('div', { className: 'right-section' },
          h('h3', null, '使用情况'),
          usageRows,
          h('span', { className: 'kp-sub', style: { display: 'block', marginTop: '8px' } }, '修改材料库不会影响已生成计划的上下文快照；需要在计划详情里点「同步材料」。'))))
  }

  /* --------------------------------- Return ------------------------------- */

  if (session) return renderSessionView()

  let content = null
  if (tab === 'plans') content = planDetailId ? renderPlanDetail() : renderPlansHome()
  else if (tab === 'materials') content = materialDetailId ? renderMaterialDetail() : renderMaterials()
  else content = renderTodayContent()

  const tabs = [
    { key: 'today', label: '今天' },
    { key: 'plans', label: '计划' },
    { key: 'materials', label: '材料库' },
  ]
  const tabId = tab === 'today' ? 'today' : (tab === 'plans' ? 'plans' : 'materials')

  return h('div', { className: 'kp-rev-page' },
    h('div', { className: 'kp-rev' },
      h('div', { className: 'kp-page-head' },
        h('div', { className: 'kp-head-title' },
          h('div', { className: 'kp-eyebrow' }, h(Icon, { name: 'review', size: 15 }), '复习'),
          h('h1', { className: 'kp-page-title' }, '跟着每天的计划，把学过的再过一遍')),
        isParent ? h('div', { className: 'kp-head-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-ghost head-settings-btn', 'aria-label': '复习设置', onClick: () => setSettingsDrawer({ initialPanel: 'root' }) }, h(Icon, { name: 'sliders', size: 15 }), h('span', null, '复习设置'))) : null),
      h('div', { className: 'kp-tabs-row' },
        h('div', { className: 'kp-segmented', role: 'tablist', 'aria-label': '复习模块导航' },
          tabs.map((item) => {
            const selected = tabId === item.key
            return h('button', {
              key: item.key, type: 'button', role: 'tab', id: `tab-${item.key}`,
              className: cx('kp-segmented-btn', selected ? 'kp-segmented-active' : ''),
              'aria-selected': selected ? 'true' : 'false', 'aria-controls': `panel-${item.key}`,
              tabIndex: selected ? 0 : -1,
              onClick: () => goTab(item.key),
              onKeyDown: (event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
                if (event.preventDefault) event.preventDefault()
                const index = tabs.findIndex((t) => t.key === item.key)
                let next = index
                if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
                else if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
                else if (event.key === 'Home') next = 0
                else if (event.key === 'End') next = tabs.length - 1
                const target = tabs[next]
                goTab(target.key)
                if (typeof document !== 'undefined') {
                  const btn = document.getElementById(`tab-${target.key}`)
                  if (btn && typeof btn.focus === 'function') btn.focus()
                }
              },
            }, item.label)
          }))),
      h('div', { role: 'tabpanel', id: `panel-${tabId}`, 'aria-labelledby': `tab-${tabId}`, style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, content)),
    cycleDrawer ? h(CycleDrawer, {
      ctx, cycle, progresses, plans,
      title: cycleDrawer.title,
      targetPlan: cycleDrawer.targetPlan,
      onClose: () => setCycleDrawer(null),
      onRefresh: async () => { await reloadAll(); if (typeof ctx.reloadPrefs === 'function') ctx.reloadPrefs(); if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview() },
      onSaved: async () => { await reloadAll() },
    }) : null,
    settingsDrawer && isParent ? h(ReviewSettingsDrawer, {
      ctx, prefs: ctx.prefs || {}, cycle, progresses, plans,
      initialPanel: settingsDrawer.initialPanel || 'root',
      onClose: () => setSettingsDrawer(null),
      onSaved: async () => { if (typeof ctx.reloadPrefs === 'function') ctx.reloadPrefs(); if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview() },
      onRefresh: async () => { await reloadAll(); if (typeof ctx.reloadPrefs === 'function') ctx.reloadPrefs(); if (typeof ctx.refreshOverview === 'function') ctx.refreshOverview() },
    }) : null,
    createPlanOpen ? h(CreatePlanModal, {
      ctx, progresses,
      onClose: () => setCreatePlanOpen(false),
      onRefresh: reloadAll,
    }) : null,
    uploadOpen ? h(MaterialUploadModal, {
      ctx,
      initialSubject: uploadOpen.subject,
      initialGradeTerm: uploadOpen.gradeTerm,
      onClose: () => setUploadOpen(null),
      onSaved: async (material) => {
        await loadMaterials()
        if (uploadOpen.keepOnToday) return
        if (material && material.id) { setTab('materials'); await openMaterial(material.id) }
      },
    }) : null,
    editMaterial ? h(MaterialEditModal, {
      ctx,
      material: editMaterial,
      onClose: () => setEditMaterial(null),
      onSaved: async (updated) => {
        if (updated) setMaterialDetail(updated)
        await loadMaterials()
      },
    }) : null)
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
    const first = info && info.items && info.items.length > 0 ? info.items[0] : null
    const body = {
      topic: tag,
      canonicalTopicIds: info ? Array.from(info.canonicalIds) : [],
      prerequisiteIds: info ? Array.from(info.prerequisites) : [],
      ...(first && first.subject ? { subject: first.subject } : {}),
      ...(first && first.gradeTerm ? { gradeTerm: first.gradeTerm } : {}),
    }
    startFeatureRun(ctx, 'topic-explain', body).catch((error) => {
      if (ctx && typeof ctx.showToast === 'function') ctx.showToast(humanError(error))
    })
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
        h('div', { className: 'kp-tree-note' }, h(Icon, { name: 'sparkles', size: 15 }), '知识树由已入库错题的课标关联与标签自动汇总；可在错题详情用 AI 判断知识点，或让 AI 讲解先修知识点。'),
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
          selected.prerequisites.size > 0 ? h('div', { className: 'kp-prereq-chain' }, Array.from(selected.prerequisites).map((id, index) => h('div', { key: id, className: 'kp-prereq-node' }, h('span', { className: 'kp-prereq-index' }, String(index + 1)), h('span', { className: 'kp-prereq-label' }, `先修知识点 ${index + 1}`)))) : h('p', { className: 'kp-hint' }, '暂未关联先修知识点，可以点下方让 AI 讲解先修补全。'),
          h('div', { className: 'kp-row kp-row-wrap kp-mt' },
            h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.goNotebookWith({ tag: selectedTag }) }, '查看相关错题 →'),
            h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-soft', onClick: () => openTagConversation(selectedTag) }, 'AI 讲解先修知识点'))) : h('div', { className: 'kp-soft-empty' }, h(Icon, { name: 'layers', size: 28 }), h('p', null, '点击左侧任意知识点胶囊，这里会展示先修知识点和关联错题。')))) : tab === 'custom' ? h('div', { className: 'kp-card' },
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
            h('div', { className: 'kp-bar-head' }, h('span', null, row.type === 'unknown' ? '暂未归因' : mistakeTypeLabel(row.type)), h('strong', null, String(row.count))),
            h('div', { className: 'kp-progress kp-progress-sm' }, h('div', { className: 'kp-progress-fill kp-progress-blue', style: { width: `${errorStats.totalMistakes > 0 ? (row.count / errorStats.totalMistakes) * 100 : 0}%` } })))))),
        h('div', { className: 'kp-card' },
          h('h2', { className: 'kp-card-title' }, '难度分布'),
          h('div', { className: 'kp-difficulty-bars' }, errorStats.difficultyDistribution.map((row) => h('div', { key: row.difficulty, className: 'kp-difficulty-col' },
            h('div', { className: 'kp-difficulty-track' }, h('div', { className: 'kp-difficulty-fill', style: { height: `${Math.max(4, errorStats.totalMistakes > 0 ? (row.count / errorStats.totalMistakes) * 100 : 4)}%` } })),
            h('span', { className: 'kp-difficulty-label' }, `${row.difficulty} 星`),
            h('strong', null, String(row.count))))))),
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' }, h('h2', { className: 'kp-card-title' }, '薄弱知识点 Top 10'), h('span', { className: 'kp-hint' }, '点击可跳到错题集继续练')),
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

function ExamsView({ ctx, examId, setExamId }) {
  const [list, setList] = useState([])
  const [loadingList, setLoadingList] = useState(true)
  const [exam, setExam] = useState(null)
  const [loadingExam, setLoadingExam] = useState(false)
  const [localError, setLocalError] = useState(null)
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

  const submitResults = async () => {
    if (!exam) return
    const missing = exam.items.filter((item, index) => !results[String(index)])
    if (missing.length > 0) { ctx.showToast(`还有 ${missing.length} 道题没有录入结果。`); return }
    setBusy(true)
    try {
      await api('POST', `/exams/${encodeURIComponent(exam.id)}/results`, {
        results: exam.items.map((item, index) => ({ mistakeId: item.mistakeId, order: index, result: results[String(index)] })),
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
          h('h1', { className: 'kp-page-title' }, '在 KidPilot 里排版试卷，打印出来做完再回填'),
          h('p', { className: 'kp-page-sub' }, 'AI 排版全程留在 KidPilot：关键节点实时可见，Word 试卷与核对说明都在这里下载；按来源短 ID 回填结果，自动更新掌握度和复习计划。'))),
      h(AiTypesetPanel, { ctx }),
      h('div', { className: 'kp-ai-subhead' },
        h('h2', { className: 'kp-card-title' }, '纸质试卷回填'),
        h('span', { className: 'kp-hint' }, '按来源短 ID 回填纸笔练习结果，更新错题掌握度和复习计划')),
      localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
      loadingList ? h('div', { className: 'kp-loading' }, '正在整理试卷列表…') : list.length === 0 ? h(EmptyState, {
        title: '还没有待回填的试卷记录',
        text: '把 AI 排版好的 Word 试卷打印出来做完，再按来源短 ID 在这里回填结果；每次回填都会更新掌握度和复习计划。',
        actionLabel: '去错题集',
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
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => setExamId(entry.id) }, entry.status === 'completed' ? '查看回填' : '继续回填'))))))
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
        h('p', { className: 'kp-page-sub' }, `${exam.items.length} 道题 · 生成于 ${formatDate(exam.createdAt, true)}${exam.completedAt ? ` · 完成于 ${formatDate(exam.completedAt, true)}` : ''}`))),
    localError ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 16 }), humanError(localError)) : null,
    h('div', { className: 'kp-exam-result-col' },
      h('div', { className: 'kp-card' },
        h('div', { className: 'kp-card-head' },
          h('h2', { className: 'kp-card-title' }, '纸笔结果回填'),
          h('span', { className: `kp-badge ${status === 'completed' ? 'kp-badge-green' : 'kp-badge-amber'}` }, status === 'completed' ? '已回填' : '等待回填')),
        h('p', { className: 'kp-hint' }, '按来源短 ID 核对题目，做完后录入结果，会自动回写到来源错题的时间线、掌握度和复习周期。'),
        h('div', { className: 'kp-result-list' }, exam.items.map((item, index) => {
          const key = String(index)
          const isVariant = item.kind === 'variant'
          return h('div', { key: `${item.mistakeId}:${index}`, className: 'kp-result-item' },
            h('div', { className: 'kp-result-item-head' },
              h('span', { className: 'kp-result-num' }, `${index + 1}.`),
              h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => ctx.openDetail(item.mistakeId, 'exams') }, isVariant ? `变式来源 ${item.shortId}` : `来源 ${item.shortId}`),
              isVariant ? h('span', { className: 'kp-badge kp-badge-blue' }, '变式题') : null,
              h('span', { className: 'kp-badge kp-badge-gray' }, QUESTION_TYPE_LABELS[item.questionType] || '题目'),
              item.attempts.map((attempt, i) => h('span', { key: i, className: `kp-badge ${attempt.result === 'correct' ? 'kp-badge-green' : 'kp-badge-red'}` }, `第 ${i + 1} 次 ${formatShortDate(attempt.ts)} ${RESULT_LABELS[attempt.result]}`))),
            h('div', { className: 'kp-result-stem' }, h(RichText, { text: item.stem })),
            h('div', { className: 'kp-result-buttons' },
              h('button', { type: 'button', className: cx('kp-result-btn', results[key] === 'correct' ? 'kp-result-btn-correct' : ''), onClick: () => setResults(Object.assign({}, results, { [key]: 'correct' })) }, '做对'),
              h('button', { type: 'button', className: cx('kp-result-btn', results[key] === 'wrong' ? 'kp-result-btn-wrong' : ''), onClick: () => setResults(Object.assign({}, results, { [key]: 'wrong' })) }, '做错'),
              h('button', { type: 'button', className: cx('kp-result-btn', results[key] === 'wrong' ? 'kp-result-btn-wrong' : ''), onClick: () => setResults(Object.assign({}, results, { [key]: 'wrong' })) }, '不会做')))
        })),
        h('div', { className: 'kp-result-footer' },
          h('span', { className: 'kp-hint' }, `已选择 ${Object.keys(results).length} / ${exam.items.length} 题`),
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary', disabled: busy || Object.keys(results).length !== exam.items.length, onClick: () => void submitResults() }, busy ? '正在回填…' : '保存回填结果')))))
}

/* ----------------------------- AI workspace UI ---------------------------- */

const AI_RUN_STATUS_META = {
  queued: { label: '排队中', tone: 'amber' },
  running: { label: '正在进行', tone: 'blue' },
  waiting_user: { label: '等你回复', tone: 'amber' },
  succeeded: { label: '已完成', tone: 'green' },
  failed: { label: '未完成', tone: 'red' },
  cancelled: { label: '已取消', tone: 'gray' },
}
const AI_MODEL_SOURCE_LABELS = { preference: 'KidPilot 设置', agentDefault: 'DSH 默认', fallback: '自动选择' }
const AI_ARTIFACT_KIND_LABELS = { docx: 'Word 文档', png: '预览图片', markdown: '说明文档', html: '网页', pdf: 'PDF', json: 'JSON' }

// Per-feature copy and result mode for the shared Agent drawer, completion
// notice and Hub. Any unregistered feature falls back to generic wording so
// exam-specific copy can never leak into another feature.
const AI_FEATURE_UI = {
  'exam-typeset': {
    displayName: 'AI 试卷排版',
    icon: 'exam',
    runningVerb: '正在排版',
    doneTitle: '试卷已排版完成',
    doneFallback: '交付文件已生成并通过校验，可直接下载打印。',
    doneSub: '任务已完成 · 可直接下载交付文件，也可展开查看运行过程',
    pendingNote: '学生卷、含答案卷与核对说明生成后会出现在这里；可随时收起，任务在后台继续。',
    failedHint: '已经写入工作区的文件会保留；你可以重新发起一次排版。',
    cancelledHint: '已经写入工作区的文件会保留；你可以重新发起一次排版。',
    footerDone: (docs) => `${docs.length} 份交付文件已保存在工作区，可随时下载`,
    noticeTitle: (count) => `排版完成，${count} 份文件可下载`,
    noticeDetail: 'Word 试卷与核对说明已保存到工作区（不含验收预览图），点击即可下载',
    resultMode: 'artifacts',
    resultTitle: '交付产物',
    resultEmpty: '这次运行没有生成可下载的交付文件。',
  },
  variant: {
    displayName: '举一反三',
    icon: 'agent',
    runningVerb: '正在出题',
    doneTitle: '变式题已生成',
    doneFallback: '变式题已生成并通过校验，可以开始练习了。',
    doneSub: '任务已完成 · 可开始做这道题，也可展开查看运行过程',
    pendingNote: '变式题生成后会出现在这里；可随时收起，任务在后台继续。',
    failedHint: '变式题没有保存成功；你可以重新发起一次出题。',
    cancelledHint: '已取消本次出题，可以重新发起。',
    footerDone: () => '变式题已保存在这道错题上，可随时开始练习',
    noticeTitle: () => '变式题已生成',
    noticeDetail: '点击开始练习；变式题已保存在这道错题上',
    resultMode: 'structured',
    resultTitle: '生成的变式题',
    resultEmpty: '这次运行没有返回变式题。',
  },
  tutor: {
    displayName: '启发辅导',
    icon: 'bulb',
    runningVerb: '正在想怎么引导你',
    doneTitle: '本次辅导已结束',
    doneFallback: '本次辅导对话与练习记录已保存，可随时在 Agent 记录里回看。',
    doneSub: '辅导已结束 · 对话记录已保留，也可以重新发起一段辅导',
    pendingNote: '老师每轮回复后会在这里更新对话；可随时收起，辅导记录不会丢。',
    failedHint: '这次辅导运行未完成，已生成的对话记录已保留；你可以重新发起辅导。',
    cancelledHint: '已结束本次辅导，之前的对话和练习记录仍然保留。',
    footerDone: () => '对话与练习记录已保存在错题中',
    noticeTitle: () => 'AI 老师回复了',
    noticeDetail: (run) => (run && run.result && run.result.reply ? String(run.result.reply).slice(0, 80) : '点击回到 Agent 窗口继续和 AI 老师探讨'),
    resultMode: 'conversation',
    resultTitle: '辅导对话',
    resultEmpty: '',
  },
  topics: {
    displayName: '知识点判断',
    icon: 'layers',
    runningVerb: '正在判断知识点',
    doneTitle: '知识点已写回',
    doneFallback: '已为这道题更新知识点与先修知识点。',
    doneSub: '任务已完成 · 可查看判断结果，也可展开查看运行过程',
    pendingNote: '判断结果出来后会自动写回这道错题；可随时收起，任务在后台继续。',
    failedHint: '知识点没有更新；你可以重新发起一次判断。',
    cancelledHint: '已取消本次知识点判断。',
    footerDone: '知识点已写回这道错题',
    noticeTitle: '知识点判断完成',
    noticeDetail: '已写回直接关联知识点、先修知识点与自定义知识点，点击查看',
    resultMode: 'structured',
    resultTitle: '知识点判断结果',
    resultEmpty: '这次运行没有返回知识点判断。',
  },
  'topic-explain': {
    displayName: '先修讲解',
    icon: 'bulb',
    runningVerb: '正在整理先修讲解',
    doneTitle: '先修讲解已生成',
    doneFallback: '已生成适合孩子阅读的先修知识点讲解。',
    doneSub: '任务已完成 · 可查看先修讲解，也可展开查看运行过程',
    pendingNote: '先修讲解生成后会出现在这里；可随时收起，任务在后台继续。',
    failedHint: '先修讲解没有生成成功；你可以重新发起一次。',
    cancelledHint: '已取消本次先修讲解。',
    footerDone: '先修讲解已生成，可随时查看',
    noticeTitle: '先修讲解已生成',
    noticeDetail: '点击查看适合孩子阅读的先修知识点讲解',
    resultMode: 'structured',
    resultTitle: '先修讲解',
    resultEmpty: '这次运行没有返回先修讲解。',
  },
  mastery: {
    displayName: '掌握度评估',
    icon: 'chart',
    runningVerb: '正在评估掌握度',
    doneTitle: '掌握度已更新',
    doneFallback: '已根据练习记录更新这道错题的掌握度。',
    doneSub: '任务已完成 · 可查看评估结果，也可展开查看运行过程',
    pendingNote: '评估结果出来后会自动写回错题掌握度；可随时收起，任务在后台继续。',
    failedHint: '掌握度没有更新；你可以重新发起一次评估。',
    cancelledHint: '已取消本次掌握度评估。',
    footerDone: '掌握度评估已写回这道错题',
    noticeTitle: '掌握度评估完成',
    noticeDetail: '已写回 AI 掌握度评估（复习排期保持不变），点击查看',
    resultMode: 'structured',
    resultTitle: '掌握度评估结果',
    resultEmpty: '这次运行没有返回掌握度评估。',
  },
  solution: {
    displayName: '重新生成解答',
    icon: 'edit',
    runningVerb: '正在重新解答',
    doneTitle: '参考答案已更新',
    doneFallback: '已重新生成参考答案与分步解析。',
    doneSub: '任务已完成 · 可查看新答案与解析，也可展开查看运行过程',
    pendingNote: '新的参考答案与解析写入后会显示在这里；可随时收起，任务在后台继续。',
    failedHint: '参考答案没有更新；你可以重新发起一次。',
    cancelledHint: '已取消本次重新解答。',
    footerDone: '参考答案与解析已写回这道错题',
    noticeTitle: '参考答案已更新',
    noticeDetail: '已覆盖写入这道错题的参考答案与解析，点击查看',
    resultMode: 'structured',
    resultTitle: '重新生成的解答',
    resultEmpty: '这次运行没有返回参考答案。',
  },
  'review-plan': {
    displayName: '复习计划',
    icon: 'review',
    runningVerb: '正在排这份复习计划',
    doneTitle: '复习计划已就绪',
    doneFallback: 'AI 已排好逐日计划，回到「复习」就能开始。',
    doneSub: '任务已完成 · 计划已写入，也可展开查看运行过程',
    pendingNote: '计划正在编排；可随时收起，任务在后台继续。',
    failedHint: 'AI 编排没有成功，已按基础规则排好这份计划；仍可正常复习。',
    cancelledHint: '已取消本次编排，计划仍按基础规则可用。',
    footerDone: () => '复习计划已写入',
    noticeTitle: () => '复习计划已就绪',
    noticeDetail: 'AI 已排好逐日计划，回到「复习」就能开始',
    resultMode: 'structured',
    resultTitle: '排期结果',
    resultEmpty: '这次运行没有返回复习计划。',
  },
  'material-parse': {
    displayName: '整理教辅材料',
    icon: 'book',
    runningVerb: '正在整理教辅材料',
    doneTitle: '教辅材料已整理',
    doneFallback: '已提取题目、知识点与摘要，可以在材料详情里查看。',
    doneSub: '任务已完成 · 解析结果已保存为新材料版本，也可展开查看运行过程',
    pendingNote: '材料正在整理；可随时收起，任务在后台继续。',
    failedHint: '材料没有解析成功；可以重新解析或手动编辑文本与题目。',
    cancelledHint: '已取消本次解析，可以重新解析。',
    footerDone: () => '解析结果已写入材料库',
    noticeTitle: () => '教辅材料已整理',
    noticeDetail: '已提取题目、知识点与摘要，点击查看材料详情',
    resultMode: 'structured',
    resultTitle: '解析结果',
    resultEmpty: '这次运行没有返回材料解析结果。',
  },
}
const DEFAULT_AI_FEATURE_UI = {
  displayName: 'AI 任务',
  icon: 'agent',
  runningVerb: '正在处理',
  doneTitle: '任务已完成',
  doneFallback: '结果已保存在工作区，点击查看详情。',
  doneSub: '任务已完成 · 可查看结果，也可展开查看运行过程',
  pendingNote: '结果生成后会出现在这里；可随时收起，任务在后台继续。',
  failedHint: '任务没有完成；你可以重新发起一次。',
  cancelledHint: '已取消本次任务，可以重新发起。',
  footerDone: () => '结果已保存在工作区，点击查看详情',
  noticeTitle: () => '任务已完成',
  noticeDetail: '点击查看本次运行的结果与记录',
  resultMode: 'artifacts',
  resultTitle: '交付产物',
  resultEmpty: '这次运行没有生成可下载的交付文件。',
}
function aiFeatureUi(run) {
  const id = run && run.feature
  return (id && AI_FEATURE_UI[id]) || DEFAULT_AI_FEATURE_UI
}
// The drawer header and Hub rows already show the feature label, so strip a
// duplicated server-generated prefix (e.g. "知识点判断 · 题目…") for display.
function aiRunDisplayTitle(run) {
  if (!run) return 'AI 运行'
  const title = String(run.title || '').trim()
  if (!title) return 'AI 运行'
  const ui = aiFeatureUi(run)
  const prefixes = []
  if (run.featureTitle) prefixes.push(String(run.featureTitle).trim())
  if (ui.displayName) prefixes.push(String(ui.displayName).trim())
  if (run.feature === 'exam-typeset') prefixes.push('错题排版', '练习排版')
  for (const prefix of prefixes) {
    if (!prefix) continue
    for (const separator of [' · ', '·']) {
      const lead = `${prefix}${separator}`
      if (title.startsWith(lead)) {
        const rest = title.slice(lead.length).trim()
        if (rest) return rest
      }
    }
  }
  return title
}
function aiFeatureUiText(value, ...args) {
  return typeof value === 'function' ? value(...args) : value
}

function aiRunStatusMeta(status) {
  return AI_RUN_STATUS_META[status] || AI_RUN_STATUS_META.queued
}

function aiRunIsConversation(run) {
  return Boolean(run && (run.mode === 'conversation' || run.feature === 'tutor'))
}

function aiRunStatusMetaFor(run) {
  if (aiRunIsConversation(run)) {
    if (run.status === 'queued' || run.status === 'running') return { label: '老师正在回复', tone: 'blue' }
    if (run.status === 'waiting_user') return { label: '等你回复', tone: 'amber' }
    if (run.status === 'succeeded') return { label: '已结束', tone: 'green' }
    if (run.status === 'cancelled') return { label: '已结束', tone: 'gray' }
  }
  return aiRunStatusMeta(run && run.status)
}

function aiModelLabel(run) {
  if (!run || !run.model) return ''
  return `${run.model.provider} / ${run.model.model}`
}

function formatClock(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toTimeString().slice(0, 8)
}

function latestAiYield(run) {
  const list = (run && run.yields) || []
  return list.length > 0 ? list[list.length - 1] : null
}

function AiStatusGlyph({ status, size = 13 }) {
  if (status === 'done') return h('span', { className: 'kp-ai-node-icon kp-ai-node-done' }, h(Icon, { name: 'check', size }))
  if (status === 'running') return h('span', { className: 'kp-ai-node-icon kp-ai-node-running' }, h('span', { className: 'kp-ai-spinner', 'aria-hidden': 'true' }))
  if (status === 'warning') return h('span', { className: 'kp-ai-node-icon kp-ai-node-warning' }, h(Icon, { name: 'alert', size }))
  if (status === 'error') return h('span', { className: 'kp-ai-node-icon kp-ai-node-error' }, h(Icon, { name: 'close', size }))
  return h('span', { className: 'kp-ai-node-icon kp-ai-node-pending' }, h('span', { className: 'kp-ai-dot', 'aria-hidden': 'true' }))
}

function aiStageProgress(run) {
  const stages = (run && run.stages) || []
  const yields = (run && run.yields) || []
  const items = stages.map((stage, index) => {
    const related = yields.filter((entry) => entry.stage === stage.key)
    const latest = related.length > 0 ? related[related.length - 1] : null
    const status = latest ? latest.status : 'pending'
    return { stage, index, latest, status }
  })
  return { items, doneCount: items.filter((item) => item.status === 'done').length, total: stages.length }
}

function AiStageChecklist({ run }) {
  const progress = aiStageProgress(run)
  if (progress.items.length === 0) return null
  const terminal = ['succeeded', 'failed', 'cancelled'].includes(run.status)
  return h('div', { className: 'kp-ai-stages', role: 'list', 'aria-label': '关键节点清单' }, progress.items.map(({ stage, index, latest, status }) =>
    h('div', {
      key: stage.key, role: 'listitem',
      className: cx('kp-ai-stage', `kp-ai-stage-${status}`, terminal && !latest ? 'kp-ai-stage-skipped' : ''),
      title: latest ? `${latest.title}${latest.detail ? `：${latest.detail}` : ''}` : (terminal ? '本次运行没有上报这个节点' : '等待开始'),
    },
      h('span', { className: 'kp-ai-stage-num' }, status === 'done'
        ? h(Icon, { name: 'check', size: 11 })
        : status === 'running' ? h('span', { className: 'kp-ai-spinner', 'aria-hidden': 'true' }) : String(index + 1)),
      h('span', { className: 'kp-ai-stage-label' }, stage.label))))
}

function AiYieldTimeline({ run }) {
  const yields = (run && run.yields) || []
  if (yields.length === 0) return h('div', { className: 'kp-ai-timeline-empty' }, 'AI 老师正在准备，马上会列出关键节点…')
  return h('div', { className: 'kp-ai-timeline', role: 'log', 'aria-label': '关键节点记录' }, yields.map((entry, index) => h('div', {
    key: entry.seq, className: cx('kp-ai-timeline-row', `kp-ai-timeline-${entry.status}`, index === yields.length - 1 ? 'kp-ai-timeline-latest' : ''),
  },
    h('div', { className: 'kp-ai-timeline-rail' }, h(AiStatusGlyph, { status: entry.status })),
    h('div', { className: 'kp-ai-timeline-body' },
      h('div', { className: 'kp-ai-timeline-head' },
        h('strong', null, entry.title),
        h('span', { className: 'kp-ai-timeline-time' }, formatClock(entry.ts))),
      entry.detail ? h('div', { className: 'kp-ai-timeline-detail' }, entry.detail) : null))))
}

function deliverableArtifacts(artifacts) {
  return (artifacts || []).filter((artifact) => artifact && artifact.kind !== 'png')
}

// Only real deliverables (Word / notes / PDF) are listed. Page preview PNGs are
// internal QA artifacts and intentionally not rendered as a gallery here.
function ArtifactGallery({ artifacts }) {
  const [md, setMd] = useState(null)
  const docs = deliverableArtifacts(artifacts)
  if (docs.length === 0) return null
  const openMarkdown = async (artifact) => {
    if (md && md.id === artifact.id && !md.loading && !md.error) { setMd(null); return }
    setMd({ id: artifact.id, title: artifact.title, text: '', loading: true, error: null })
    try {
      const response = await fetch(artifact.url, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new Error('read failed')
      const text = await response.text()
      setMd({ id: artifact.id, title: artifact.title, text, loading: false, error: null })
    } catch (_) {
      setMd({ id: artifact.id, title: artifact.title, text: '', loading: false, error: '没能读取这份说明，请下载后查看。' })
    }
  }
  return h('div', { className: 'kp-ai-artifacts' }, docs.map((artifact) => {
    const fileName = artifact.path.split('/').pop() || 'artifact'
    const isMd = artifact.kind === 'markdown'
    const expanded = Boolean(md && md.id === artifact.id)
    return h('div', { key: artifact.id, className: 'kp-ai-artifact-item' },
      h('div', { className: cx('kp-ai-artifact-card', expanded ? 'kp-ai-artifact-card-open' : '') },
        h('div', { className: cx('kp-ai-artifact-icon', isMd ? 'kp-ai-artifact-icon-note' : 'kp-ai-artifact-icon-doc') },
          h(Icon, { name: isMd ? 'clipboard' : 'file', size: 18 })),
        h('div', { className: 'kp-ai-artifact-copy' },
          h('div', { className: 'kp-ai-artifact-title-row' },
            h('strong', { title: artifact.title }, artifact.title),
            h('span', { className: 'kp-ai-artifact-kind' }, AI_ARTIFACT_KIND_LABELS[artifact.kind] || artifact.kind),
            h('span', { className: 'kp-ai-artifact-size' }, humanSize(artifact.size))),
          artifact.description ? h('div', { className: 'kp-ai-artifact-desc' }, artifact.description) : null),
        h('div', { className: 'kp-ai-artifact-actions' },
          isMd ? h('button', {
            type: 'button', className: cx('kp-btn', 'kp-btn-sm', expanded && !md.loading && !md.error ? 'kp-btn-soft' : ''),
            onClick: () => void openMarkdown(artifact),
          }, h(Icon, { name: 'eye', size: 14 }), expanded && !md.loading && !md.error ? '收起' : '查看') : null,
          h('a', {
            className: cx('kp-btn', 'kp-btn-sm', artifact.kind === 'docx' ? 'kp-btn-primary' : ''),
            href: artifact.downloadUrl, download: fileName,
          }, h(Icon, { name: 'download', size: 14 }), artifact.kind === 'docx' ? '下载 Word' : '下载'))),
      expanded ? h('div', { className: 'kp-ai-md-panel' },
        md.loading ? h('div', { className: 'kp-hint' }, '正在读取说明…')
          : md.error ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 14 }), h('span', null, md.error))
            : h(RichText, { text: String(md.text || '').slice(0, 20000) })) : null)
  }))
}

const AI_RUN_TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled']

function aiRunIsActive(status) {
  return status === 'queued' || status === 'running'
}

async function startVariantRun(ctx, mistakeId, difficulty) {
  const body = { mistakeId, difficulty }
  const data = await api('POST', '/ai/variant/runs', body)
  if (ctx && ctx.ai && typeof ctx.ai.openRun === 'function') ctx.ai.openRun(data.run)
  if (ctx && typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
  return data.run
}

async function startOrResumeTutor(ctx, item, options = {}) {
  const mistakeId = String((item && (item.mistakeId || item.id)) || '')
  const data = await api('POST', '/ai/tutor/runs', { mistakeId, ...(options.restart ? { restart: true } : {}) })
  if (ctx && ctx.ai && typeof ctx.ai.openRun === 'function') ctx.ai.openRun(data.run)
  else if (ctx && typeof ctx.openAiTask === 'function') ctx.openAiTask(data.run)
  if (ctx && typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
  return data.run
}

async function startFeatureRun(ctx, feature, body) {
  const data = await api('POST', `/ai/${encodeURIComponent(feature)}/runs`, body)
  if (ctx && ctx.ai && typeof ctx.ai.openRun === 'function') ctx.ai.openRun(data.run)
  else if (ctx && typeof ctx.openAiTask === 'function') ctx.openAiTask(data.run)
  if (ctx && typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
  return data.run
}

function variantStarsText(value) {
  const count = Math.max(1, Math.min(5, Math.round(Number(value) || 3)))
  return '★'.repeat(count) + '☆'.repeat(5 - count)
}

// Structured result card for the variant feature: stem, meta, answer folded by
// default (so students try first), rationale, and the two follow-up actions.
function VariantResultCard({ ctx, run, onStartPractice }) {
  const [showAnswer, setShowAnswer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)
  const variant = (run && run.result && run.result.variant) || null
  if (!variant) {
    return h('div', { className: 'kp-ai-variant-empty' },
      h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : '这次运行没有返回变式题。'),
      h('details', { className: 'kp-ai-variant-raw' },
        h('summary', null, '查看结果详情'),
        h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify((run && run.result) || {}, null, 2).slice(0, 4000))))
  }
  const difficulty = Number(variant.difficulty) || 3
  const points = variantPointsOf(variant)
  const regenerate = async () => {
    if (busy) return
    const mistakeId = run && run.input ? run.input.mistakeId : null
    if (!mistakeId) return
    setBusy(true)
    setLocalError(null)
    try { await startVariantRun(ctx, mistakeId, difficulty) } catch (error) { setLocalError(error) } finally { setBusy(false) }
  }
  return h('div', { className: 'kp-ai-variant-card', 'data-variant-run': run.id },
    h('div', { className: 'kp-ai-variant-meta' },
      h('span', { className: 'kp-ai-variant-stars', 'aria-label': `${difficulty} 星难度` }, variantStarsText(difficulty)),
      points.map((point, pointIndex) => variantPointChip(point, `${point.canonicalId || 'custom'}-${point.name}-${pointIndex}`)),
      h('span', { className: 'kp-badge kp-badge-blue' }, 'AI 生成')),
    h('div', { className: 'kp-ai-variant-stem' }, h(RichText, { text: variant.stem })),
    h('button', {
      type: 'button', className: 'kp-ai-variant-reveal', 'aria-expanded': showAnswer ? 'true' : 'false',
      onClick: () => setShowAnswer((value) => !value),
    }, h(Icon, { name: showAnswer ? 'eye' : 'lock', size: 14 }), showAnswer ? '收起答案与解析' : '查看答案与解析'),
    showAnswer ? h('div', { className: 'kp-ai-variant-answer' },
      h('div', null, h('strong', null, '参考答案'), h(RichText, { text: variant.answer })),
      h('div', null, h('strong', null, '分步解析'), h(RichText, { text: variant.solution }))) : null,
    variant.rationale ? h('div', { className: 'kp-ai-variant-rationale' }, `出题思路：${variant.rationale}`) : null,
    localError ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 14 }), h('span', null, humanError(localError))) : null,
    h('div', { className: 'kp-ai-variant-actions' },
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary', onClick: () => onStartPractice(variant) }, '开始做这道题'),
      h('button', { type: 'button', className: 'kp-btn', disabled: busy, onClick: () => void regenerate() }, busy ? '正在重新出题…' : '重新生成')))
}

function resolveTopicNamesForRun(ids) {
  const [names, setNames] = useState({})
  const key = (ids || []).filter(Boolean).sort().join(',')
  useEffect(() => {
    if (!key) return undefined
    let alive = true
    api('GET', `/curriculum/resolve?ids=${encodeURIComponent(key)}`)
      .then((data) => {
        if (!alive) return
        const found = {}
        ;((data && data.items) || []).forEach((entry) => { if (entry && entry.id && entry.name) found[entry.id] = entry.name })
        if (Object.keys(found).length > 0) setNames((prev) => Object.assign({}, prev, found))
      })
      .catch(() => { /* topic name resolution is best-effort */ })
    return () => { alive = false }
  }, [key])
  return names
}

function StructuredTopicChip({ id, names, tagClass }) {
  const label = (names && names[id]) || topicShortId(id)
  return h('span', { key: id, className: `kp-tag kp-tag-lg ${tagClass}`, title: id }, h(Icon, { name: 'layers', size: 13 }), label)
}

function TopicsResultCard({ run }) {
  const judgement = (run && run.result && run.result.topicJudgement) || null
  const canonicalIds = (judgement && Array.isArray(judgement.canonicalTopicIds)) ? judgement.canonicalTopicIds : []
  const prerequisiteIds = (judgement && Array.isArray(judgement.prerequisiteIds)) ? judgement.prerequisiteIds : []
  const customPoints = (judgement && Array.isArray(judgement.customKnowledgePoints)) ? judgement.customKnowledgePoints : []
  const names = resolveTopicNamesForRun(canonicalIds.concat(prerequisiteIds))
  if (!judgement) {
    return h('div', { className: 'kp-ai-structured-fallback' },
      h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : '这次运行没有返回知识点判断。'),
      run && run.result ? h('details', { className: 'kp-ai-variant-raw' },
        h('summary', null, '查看结果详情'),
        h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify(run.result, null, 2).slice(0, 4000))) : null)
  }
  return h('div', { className: 'kp-ai-structured-card', 'data-topics-run': run.id },
    h('div', { className: 'kp-ai-structured-section' },
      h('div', { className: 'kp-mini-label' }, `直接关联知识点（${canonicalIds.length}）`),
      canonicalIds.length > 0
        ? h('div', { className: 'kp-tag-row kp-tag-row-lg' }, canonicalIds.map((id) => h(StructuredTopicChip, { key: id, id, names, tagClass: 'kp-tag-topic' })))
        : h('p', { className: 'kp-hint' }, '没有匹配到课标知识点。')),
    h('div', { className: 'kp-ai-structured-section' },
      h('div', { className: 'kp-mini-label' }, `先修知识点（${prerequisiteIds.length}）`),
      prerequisiteIds.length > 0
        ? h('div', { className: 'kp-tag-row kp-tag-row-lg' }, prerequisiteIds.map((id) => h(StructuredTopicChip, { key: id, id, names, tagClass: 'kp-tag-prereq' })))
        : h('p', { className: 'kp-hint' }, '课标数据里没有给出直接先修知识点。')),
    customPoints.length > 0 ? h('div', { className: 'kp-ai-structured-section' },
      h('div', { className: 'kp-mini-label' }, `自定义知识点（${customPoints.length}）`),
      h('div', { className: 'kp-tag-row kp-tag-row-lg' }, customPoints.map((point) => h('span', { key: point, className: 'kp-tag kp-tag-lg kp-tag-custom' }, point)))) : null,
    judgement.rationale ? h('div', { className: 'kp-ai-variant-rationale' }, `判断理由：${judgement.rationale}`) : null,
    h('div', { className: 'kp-ai-variant-rationale' }, '已写回这道错题的知识点分类。'))
}

function TopicExplainResultCard({ run }) {
  const explanation = (run && run.result && run.result.explanation) || null
  const cited = (explanation && Array.isArray(explanation.citedTopicIds)) ? explanation.citedTopicIds : []
  const followUps = (explanation && Array.isArray(explanation.followUps)) ? explanation.followUps : []
  const names = resolveTopicNamesForRun(cited)
  if (!explanation) {
    return h('div', { className: 'kp-ai-structured-fallback' },
      h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : '这次运行没有返回先修讲解。'),
      run && run.result ? h('details', { className: 'kp-ai-variant-raw' },
        h('summary', null, '查看结果详情'),
        h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify(run.result, null, 2).slice(0, 4000))) : null)
  }
  return h('div', { className: 'kp-ai-structured-card', 'data-topic-explain-run': run.id },
    h('div', { className: 'kp-ai-structured-markdown' }, h(RichText, { text: explanation.markdown || '' })),
    cited.length > 0 ? h('div', { className: 'kp-ai-structured-section' },
      h('div', { className: 'kp-mini-label' }, '参考课标知识点'),
      h('div', { className: 'kp-tag-row kp-tag-row-lg' }, cited.map((id) => h(StructuredTopicChip, { key: id, id, names, tagClass: 'kp-tag-topic' })))) : null,
    followUps.length > 0 ? h('div', { className: 'kp-ai-structured-section' },
      h('div', { className: 'kp-mini-label' }, '下一步可以这样练'),
      h('ul', { className: 'kp-ai-structured-list' }, followUps.map((item, index) => h('li', { key: index }, item)))) : null)
}

function MasteryResultCard({ run }) {
  const mastery = (run && run.result && run.result.mastery) || null
  if (!mastery) {
    return h('div', { className: 'kp-ai-structured-fallback' },
      h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : '这次运行没有返回掌握度评估。'),
      run && run.result ? h('details', { className: 'kp-ai-variant-raw' },
        h('summary', null, '查看结果详情'),
        h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify(run.result, null, 2).slice(0, 4000))) : null)
  }
  const prob = Math.max(0, Math.min(100, Number(mastery.masteryProb) || 0))
  const confidence = Math.max(0, Math.min(1, Number(mastery.confidence) || 0))
  return h('div', { className: 'kp-ai-structured-card', 'data-mastery-run': run.id },
    h('div', { className: 'kp-ai-mastery-result-head' },
      h('div', { className: 'kp-ai-mastery-result-number' }, String(Math.round(prob)), h('span', null, '%')),
      h('div', { className: 'kp-ai-mastery-result-meta' },
        h('span', { className: 'kp-badge kp-badge-blue' }, 'AI 评估'),
        h('span', { className: 'kp-hint' }, `置信度 ${Math.round(confidence * 100)}%`))),
    h('div', { className: 'kp-progress' }, h('div', { className: 'kp-progress-fill', style: { width: `${Math.max(0, Math.min(100, prob))}%` } })),
    mastery.reason ? h('div', { className: 'kp-ai-structured-reason' }, mastery.reason) : null,
    h('div', { className: 'kp-ai-variant-rationale' }, '已写回这道错题的掌握度；间隔复习排期保持不变。'))
}

function SolutionResultCard({ run }) {
  const generated = (run && run.result && run.result.regeneratedSolution) || null
  if (!generated) {
    return h('div', { className: 'kp-ai-structured-fallback' },
      h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : '这次运行没有返回参考答案。'),
      run && run.result ? h('details', { className: 'kp-ai-variant-raw' },
        h('summary', null, '查看结果详情'),
        h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify(run.result, null, 2).slice(0, 4000))) : null)
  }
  return h('div', { className: 'kp-ai-structured-card', 'data-solution-run': run.id },
    h('div', { className: 'kp-ai-variant-answer' },
      h('div', null, h('strong', null, '参考答案'), h(RichText, { text: generated.answer || '' })),
      h('div', null, h('strong', null, '分步解析'), h(RichText, { text: generated.solution || '' }))),
    h('div', { className: 'kp-ai-variant-rationale' }, '已覆盖写入这道错题的参考答案与解析。'))
}

function ReviewPlanResultCard({ run }) {
  const sprints = run && run.result && Array.isArray(run.result.planSprints) ? run.result.planSprints : []
  const questionCount = sprints.reduce((sum, sprint) => sum + (Array.isArray(sprint.items) ? sprint.items.reduce((count, item) => count + Math.max(1, Array.isArray(item.questions) ? item.questions.length : 1), 0) : 0), 0)
  return h('div', { className: 'kp-ai-review-plan-card' },
    h('p', { className: 'kp-hint' }, sprints.length > 0 ? `已写入复习计划：${sprints.length} 天 · ${questionCount} 道题。` : '已写入复习计划。'),
    sprints.length > 0 ? h('div', { className: 'kp-ai-review-plan-list' }, sprints.slice(0, 8).map((sprint, index) => h('div', { key: `${sprint.date}-${index}`, className: 'kp-ai-review-plan-row' },
      h('span', { className: 'kp-badge kp-badge-gray' }, sprint.date),
      h('span', null, (sprint.items || []).slice(0, 3).map((item) => item.topicName || item.topicId).join('、'))))) : null)
}

function MaterialParseResultCard({ run }) {
  const parsed = run && run.result && run.result.materialParse ? run.result.materialParse : null
  if (!parsed) return h('div', { className: 'kp-ai-structured-fallback' }, h('p', { className: 'kp-hint' }, '这次运行没有返回材料解析结果。'))
  const questions = Array.isArray(parsed.questions) ? parsed.questions : []
  const points = Array.isArray(parsed.knowledgePoints) ? parsed.knowledgePoints : []
  return h('div', { className: 'kp-ai-structured-card' },
    h('p', { className: 'kp-hint' }, `「${parsed.title || '材料'}」：${questions.length} 道题 · ${points.length} 个知识点`),
    parsed.summary ? h('p', { className: 'kp-muted' }, parsed.summary) : null,
    h('p', { className: 'kp-hint' }, '答案与解析只作为材料内容保存，家长视角可核对来源。'))
}

function AiFeatureResult({ ctx, run, ui, onStartPractice }) {
  if (run && run.feature === 'variant') {
    return h(VariantResultCard, { ctx, run, onStartPractice })
  }
  if (run && run.feature === 'topics') return h(TopicsResultCard, { run })
  if (run && run.feature === 'topic-explain') return h(TopicExplainResultCard, { run })
  if (run && run.feature === 'mastery') return h(MasteryResultCard, { run })
  if (run && run.feature === 'solution') return h(SolutionResultCard, { run })
  if (run && run.feature === 'review-plan') return h(ReviewPlanResultCard, { run })
  if (run && run.feature === 'material-parse') return h(MaterialParseResultCard, { run })
  // Unregistered structured features: show the summary and a truncated raw result.
  return h('div', { className: 'kp-ai-structured-fallback' },
    h('p', { className: 'kp-hint' }, (run && run.result && run.result.summary) ? String(run.result.summary) : (ui.resultEmpty || '这次运行没有返回结果。')),
    run && run.result ? h('details', { className: 'kp-ai-variant-raw' },
      h('summary', null, '查看结果详情'),
      h('pre', { className: 'kp-ai-variant-json' }, JSON.stringify(run.result, null, 2).slice(0, 4000))) : null)
}

function tutorPhaseOrder(phase) {
  if (phase === 'hint_2') return 1
  if (phase === 'hint_3') return 2
  if (phase === 'reveal') return 3
  if (phase === 'done') return 4
  return 0
}

function tutorStudentLabel(action, summary, fallbackText) {
  if (action === 'hint') return '再给点提示'
  if (action === 'reveal') return (summary && summary !== 'reveal') ? String(summary) : '我想直接看解析'
  return String(summary || fallbackText || '').trim()
}

function AiTutorConversation({
  run, conversation, prereqOpen, topicNames, tutorOptimistic, tutorError, actionBusy, sending,
  onInterrupt, onRetryTurn, onClosePrereq, onSendPrereq, onComplete,
}) {
  const [showProcess, setShowProcess] = useState(false)
  const data = conversation || {}
  const rawPhase = data.phase || 'pending'
  const stepOrder = tutorPhaseOrder(rawPhase)
  const shortId = data.shortId || (run && run.input && run.input.shortId) || ''
  const stem = data.stem || (run && run.input && run.input.stem) || ''
  const wrongAnswer = data.wrongAnswer || ''
  const attemptCount = Number(data.attemptCount) || 0
  const maxAttempts = Number(data.maxAttempts) || 3
  const unlocked = data.unlockedSolution === true
  const terminal = AI_RUN_TERMINAL_STATUSES.includes(run.status)
  const active = aiRunIsActive(run.status)
  const activeTurn = data.activeTurn || (aiRunIsConversation(run) ? run.activeTurn : null) || null
  const lastTurnError = data.lastTurnError || null
  const turns = Array.isArray(data.turns) ? data.turns : []
  // A reply already committed into turns must never keep the "thinking" row up,
  // even if a stale run.activeTurn arrives from an intermediate long-poll snapshot.
  const activeTurnToken = activeTurn && activeTurn.turnToken ? String(activeTurn.turnToken) : ''
  const activeTurnCommitted = Boolean(activeTurnToken && turns.some((turn) => turn && String(turn.turnToken || '') === activeTurnToken))
  const visibleActiveTurn = activeTurn && !activeTurnCommitted ? activeTurn : null
  const showThinking = !activeTurnCommitted && Boolean(activeTurn || active)
  const promptHints = Array.isArray(data.promptHints) ? data.promptHints : []
  const progress = aiStageProgress(run)
  const yields = run.yields || []
  const latestRunningYield = [...yields].reverse().find((entry) => entry && entry.status === 'running') || latestAiYield(run)
  const modelText = run.model ? `${aiModelLabel(run)}${AI_MODEL_SOURCE_LABELS[run.modelSource] ? ` · ${AI_MODEL_SOURCE_LABELS[run.modelSource]}` : ''}` : null

  const stepDefs = [
    { key: 'hint_1', label: '第 1 步思路' },
    { key: 'hint_2', label: '第 2 步线索' },
    { key: 'hint_3', label: '第 3 步关键一步' },
    { key: 'reveal', label: rawPhase === 'done' ? '已答对' : '查看解析' },
  ]

  const prereqIds = Array.from(new Set([...(data.prerequisiteIds || []), ...(data.canonicalTopicIds || [])].filter(Boolean)))
  const prereqShortId = (id) => {
    const text = String(id)
    const parts = text.split(/[:/]/)
    return parts[parts.length - 1] || text
  }

  const renderStudentBubble = (key, text, extraClass) => h('div', {
    key, className: cx('kp-ai-tutor-msg-user', extraClass || ''),
  }, text)

  const renderAiBubble = (key, text, metaNodes) => h('div', { key, className: 'kp-ai-tutor-msg-ai' },
    h('span', { className: 'kp-ai-tutor-avatar', 'aria-hidden': 'true' }, 'KP'),
    h('div', { className: 'kp-ai-tutor-msg-body' },
      h(RichText, { text }),
      metaNodes && metaNodes.length > 0 ? h('div', { className: 'kp-ai-tutor-msg-meta' }, metaNodes) : null))

  return h(React.Fragment, null,
    h('section', { className: 'kp-ai-tutor-context', 'aria-label': '本题与启发阶段' },
      h('div', { className: 'kp-ai-tutor-context-head' },
        h('span', { className: 'kp-ai-tutor-context-label' }, `这道题 · ${shortId || '未命名'}`),
        !terminal ? h('button', {
          type: 'button', className: 'kp-btn-ghost kp-btn-sm', disabled: Boolean(actionBusy),
          onClick: onComplete,
        }, actionBusy === 'complete' ? '正在结束…' : '结束辅导') : null),
      stem ? h('div', { className: 'kp-ai-tutor-stem' }, h(RichText, { text: stem })) : null,
      h('div', { className: 'kp-ai-tutor-wrong' }, `当时的作答：${wrongAnswer || '（未作答）'}`),
      h('div', { className: 'kp-ai-tutor-steps' },
        stepDefs.map((step, index) => {
          const doneStep = rawPhase === 'done' || index < stepOrder
          const currentStep = rawPhase !== 'done' && index === stepOrder
          return h('span', {
            key: step.key,
            className: cx('kp-ai-tutor-step', doneStep ? 'kp-ai-tutor-step-done' : '', currentStep ? 'kp-ai-tutor-step-current' : ''),
          }, doneStep ? h(Icon, { name: 'check', size: 11 }) : null, step.label)
        }),
        h('span', { className: 'kp-ai-tutor-attempts' }, `已尝试 ${attemptCount} / ${maxAttempts} 次`))),

    unlocked ? h('section', { className: 'kp-ai-tutor-unlocked', 'aria-label': '答案与完整解析' },
      h('div', { className: 'kp-ai-tutor-unlocked-title' },
        h(Icon, { name: 'check', size: 15 }),
        rawPhase === 'done' ? '你独立答对了，解析已展开' : '解析已展开'),
      h('div', { className: 'kp-ai-tutor-answer-row' },
        h('strong', null, '参考答案'),
        h(RichText, { text: data.standardAnswer !== undefined && data.standardAnswer !== null ? String(data.standardAnswer) : '（暂无参考答案）' })),
      data.fullSolution ? h('div', { className: 'kp-ai-tutor-answer-row' },
        h('strong', null, '完整解析'),
        h(RichText, { text: String(data.fullSolution) })) : null,
      rawPhase === 'done' ? h('p', { className: 'kp-ai-tutor-done-tip' }, '现在可以继续问老师没看懂的地方，或者去练一道举一反三。') : null)
      : h('div', { className: 'kp-ai-tutor-lock' },
        h(Icon, { name: 'lock', size: 15 }),
        h('span', null, '答案与完整解析暂时收起，跟着提示再想一想。')),

    prereqOpen ? h('section', { className: 'kp-ai-tutor-prereq', 'aria-label': '前置知识点' },
      h('div', { className: 'kp-ai-tutor-prereq-head' },
        h('strong', null, '前置知识点'),
        h('button', { type: 'button', className: 'kp-icon-btn', 'aria-label': '收起前置知识点', onClick: onClosePrereq }, h(Icon, { name: 'close', size: 13 }))),
      prereqIds.length > 0
        ? h('div', { className: 'kp-ai-tutor-prereq-list' }, prereqIds.map((id) => {
          const name = topicNames && topicNames[id]
          return h('span', { key: id, className: 'kp-ai-tutor-prereq-item', title: id }, name ? `${name} · ${prereqShortId(id)}` : prereqShortId(id))
        }))
        : h('p', { className: 'kp-ai-tutor-prereq-empty' }, '这道题暂未标注先修知识点，可以直接问老师哪一步需要补基础。'),
      h('div', { className: 'kp-ai-tutor-prereq-actions' },
        h('button', {
          type: 'button', className: 'kp-btn kp-btn-sm', disabled: run.status !== 'waiting_user' || sending || Boolean(actionBusy),
          onClick: onSendPrereq,
        }, '问老师：帮我讲讲先修概念'))) : null,

    h('section', { className: 'kp-ai-tutor-thread', 'aria-label': '辅导对话记录' },
      turns.map((turn, index) => {
        const key = turn.turnToken || `turn-${index}`
        const items = []
        if (turn.action !== 'start' && (turn.studentReplySummary || turn.action === 'hint' || turn.action === 'reveal')) {
          items.push(renderStudentBubble(`${key}-user`, tutorStudentLabel(turn.action, turn.studentReplySummary, '')))
        }
        const replyText = turn.tutorReply ? String(turn.tutorReply) : (promptHints.length > 0 ? promptHints.join(' ') : '')
        if (replyText) {
          const metas = []
          const unlockedNow = turn.phaseAfter === 'reveal' || turn.phaseAfter === 'done'
          const unlockedBefore = turn.phaseBefore === 'reveal' || turn.phaseBefore === 'done'
          if (!unlockedBefore && unlockedNow) metas.push(h('span', { key: 'unlock', className: 'kp-ai-tutor-meta-tag kp-ai-tutor-meta-unlock' }, '已解锁解析'))
          if (turn.source === 'fallback') metas.push(h('span', { key: 'fallback', className: 'kp-ai-tutor-meta-tag' }, '安全提示兜底'))
          items.push(renderAiBubble(`${key}-ai`, replyText, metas))
        }
        return h(React.Fragment, { key }, items)
      }),
      tutorOptimistic && !visibleActiveTurn && !activeTurnCommitted ? renderStudentBubble('tutor-optimistic', tutorOptimistic.label, 'kp-ai-tutor-msg-optimistic') : null,
      visibleActiveTurn && visibleActiveTurn.action && visibleActiveTurn.action !== 'start'
        ? renderStudentBubble('tutor-active-turn-user', tutorStudentLabel(visibleActiveTurn.action, '', visibleActiveTurn.text))
        : null,
      showThinking ? h('div', { className: 'kp-ai-tutor-thinking', role: 'status' },
        h('span', { className: 'kp-ai-spinner', 'aria-hidden': 'true' }),
        h('span', { className: 'kp-ai-tutor-thinking-label' }, 'AI 老师正在思考…'),
        latestRunningYield ? h('span', { className: 'kp-ai-tutor-thinking-detail' }, latestRunningYield.title) : null,
        h('button', { type: 'button', className: 'kp-btn-ghost kp-btn-sm', disabled: actionBusy === 'interrupt', onClick: onInterrupt }, '停止思考')) : null,
      lastTurnError && !activeTurn && !active ? h('div', { className: 'kp-ai-tutor-turn-error', role: 'alert' },
        h('span', null, `这句回复没生成成功：${lastTurnError.message || '请稍后重试'}`),
        h('button', {
          type: 'button', className: 'kp-btn kp-btn-sm', disabled: sending || Boolean(actionBusy),
          onClick: () => onRetryTurn(lastTurnError),
        }, '重试这一句')) : null,
      tutorError ? h('div', { className: 'kp-inline-error kp-ai-tutor-error', role: 'alert' },
        h(Icon, { name: 'alert', size: 14 }), h('span', null, humanError(tutorError))) : null),

    h('section', { className: 'kp-ai-section kp-ai-process-fold' },
      h('button', {
        type: 'button', className: 'kp-ai-fold-trigger', 'aria-expanded': showProcess ? 'true' : 'false',
        onClick: () => setShowProcess((value) => !value),
      },
      h(Icon, { name: 'clock', size: 15 }),
      h('strong', null, '查看运行过程'),
      h('span', { className: 'kp-ai-fold-meta' }, `${progress.doneCount}/${progress.total} 节点 · ${yields.length} 条记录`),
      h('span', { className: cx('kp-ai-fold-chevron', showProcess ? 'kp-ai-fold-chevron-open' : '') }, h(Icon, { name: 'chevronRight', size: 15 }))),
      showProcess ? h('div', { className: 'kp-ai-fold-body' },
        run.sessionId ? h('div', { className: 'kp-ai-audit-hint', title: `审计会话：${run.sessionId}` }, h(Icon, { name: 'shield', size: 12 }), h('span', null, `审计会话：${run.sessionId}`)) : null,
        (run.previousSessionIds || []).map((sid) => h('div', { key: sid, className: 'kp-ai-audit-hint', title: `历史审计会话：${sid}` }, h(Icon, { name: 'shield', size: 12 }), h('span', null, `历史审计会话：${sid}`))),
        modelText ? h('div', { className: 'kp-ai-finished-meta' }, h('span', { className: 'kp-ai-model-chip', title: '模型来源' }, modelText)) : null,
        h('div', { className: 'kp-ai-section', role: 'region', 'aria-label': '关键节点' }, h(AiStageChecklist, { run })),
        h('div', { className: 'kp-ai-section', role: 'region', 'aria-label': '进展记录' }, h(AiYieldTimeline, { run }))) : null))
}

function AiTutorFooter({
  run, conversation, prereqOpen, inputValue, sending, actionBusy, inputRef, ui,
  onInputChange, onSend, onTogglePrereq, onOpenVariant, onInterrupt, onCollapse, onDismiss, onRestart,
}) {
  const data = conversation || {}
  const phase = data.phase || 'pending'
  const isDone = phase === 'done'
  const unlocked = data.unlockedSolution === true
  const canInteract = run.status === 'waiting_user' && !sending && !actionBusy
  const trimmed = inputValue.trim()
  const submit = () => { if (canInteract && trimmed) onSend('message', trimmed) }

  if (aiRunIsActive(run.status)) {
    return h('div', { className: 'kp-ai-drawer-footer kp-ai-drawer-footer-tutor' },
      h('div', { className: 'kp-ai-tutor-footer-row' },
        h('span', { className: 'kp-ai-footer-hint' }, '收起后后台继续思考，回复好了会提醒你'),
        h('div', { className: 'kp-ai-footer-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger-ghost kp-ai-stop-btn', disabled: Boolean(actionBusy), onClick: onInterrupt }, actionBusy === 'interrupt' ? '正在停止…' : '停止本轮思考'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary', onClick: onCollapse }, h(Icon, { name: 'chevronsRight', size: 14 }), '收起后台继续'))))
  }

  if (!aiRunIsActive(run.status) && run.status !== 'waiting_user') {
    return h('div', { className: 'kp-ai-drawer-footer kp-ai-drawer-footer-tutor' },
      h('div', { className: 'kp-ai-tutor-footer-row' },
        h('span', { className: 'kp-ai-footer-hint' }, aiFeatureUiText(ui.footerDone, [])),
        h('div', { className: 'kp-ai-footer-actions' },
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: onCollapse }, '收起'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => { if (typeof onDismiss === 'function') onDismiss(run) } }, '完成'),
          h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', disabled: Boolean(actionBusy), onClick: onRestart }, actionBusy === 'restart' ? '正在发起…' : '重新发起辅导'))))
  }

  return h('div', { className: 'kp-ai-drawer-footer kp-ai-drawer-footer-tutor' },
    h('div', { className: 'kp-ai-tutor-chips', role: 'group', 'aria-label': '快捷回复' },
      h('button', { type: 'button', className: 'kp-ai-tutor-chip', disabled: !canInteract, onClick: () => onSend('hint', '') }, '再给点提示'),
      h('button', { type: 'button', className: cx('kp-ai-tutor-chip', prereqOpen ? 'kp-ai-tutor-chip-active' : ''), 'aria-expanded': prereqOpen ? 'true' : 'false', onClick: onTogglePrereq }, '看看前置知识点'),
      !unlocked ? h('button', { type: 'button', className: 'kp-ai-tutor-chip kp-ai-tutor-chip-warn', disabled: !canInteract, onClick: () => onSend('reveal', '') }, '我想直接看解析') : null,
      isDone || unlocked ? h('button', { type: 'button', className: 'kp-ai-tutor-chip kp-ai-tutor-chip-primary', onClick: onOpenVariant }, '去练举一反三') : null),
    h('div', { className: 'kp-ai-tutor-input-row' },
      h('input', {
        ref: inputRef, type: 'text', className: 'kp-ai-tutor-input', value: inputValue,
        placeholder: isDone ? '继续追问解析里的问题…' : '写下你的想法或这一步的结果…',
        disabled: sending || Boolean(actionBusy),
        'aria-label': '给 AI 老师的回复',
        onChange: (event) => onInputChange(event && event.target ? event.target.value : ''),
        onKeyDown: (event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            submit()
          }
        },
      }),
      h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-ai-tutor-send', disabled: !canInteract || !trimmed, onClick: submit }, sending ? '发送中…' : (isDone ? '继续提问' : '发送'))))
}

function AiRunDrawer({ ctx, runId, initialRun, initialConversation, collapsed, onCollapse, onDismiss, onRunChange, onOpenHub }) {
  const [run, setRun] = useState(initialRun && initialRun.id === runId ? initialRun : null)
  const [loading, setLoading] = useState(!(initialRun && initialRun.id === runId))
  const [error, setError] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const refreshTimersRef = useRef([])
  const refreshKeyRef = useRef('')
  const entered = useSlideTransition(!collapsed)

  // DSH's sidebar session list only reloads on reconnect or an explicit refresh, so
  // ask it to re-read after our audit session appears/renames and when the run ends.
  const scheduleSessionRefresh = (key) => {
    if (!ctx || typeof ctx.refreshDshSessions !== 'function') return
    if (refreshKeyRef.current === key) return
    refreshKeyRef.current = key
    refreshTimersRef.current.forEach((timer) => clearTimeout(timer))
    const fire = () => { try { ctx.refreshDshSessions() } catch (_) { /* best-effort sidebar refresh */ } }
    fire()
    refreshTimersRef.current = [setTimeout(fire, 1200), setTimeout(fire, 3200)]
  }

  useEffect(() => () => {
    refreshTimersRef.current.forEach((timer) => clearTimeout(timer))
    refreshTimersRef.current = []
  }, [])

  // Keep this component mounted (returning null when collapsed) so long-polling for
  // new yields continues while the header AI icon shows live progress.
  useEffect(() => {
    if (collapsed || typeof document === 'undefined') return undefined
    const previousOverflow = document.body ? document.body.style.overflow : ''
    if (document.body) document.body.style.overflow = 'hidden'
    const onKeyDown = (event) => { if (event.key === 'Escape') onCollapse() }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (document.body) document.body.style.overflow = previousOverflow
    }
  }, [collapsed, onCollapse])

  useEffect(() => {
    let alive = true
    const controller = new AbortController()
    const applyRun = (next, nextConversation) => {
      if (!alive || !next) return
      setRun(next)
      if (nextConversation !== undefined) setConversation(nextConversation)
      if (typeof onRunChange === 'function') onRunChange(next, nextConversation)
      if (next.sessionId) {
        const terminal = AI_RUN_TERMINAL_STATUSES.includes(next.status)
        scheduleSessionRefresh(`${next.sessionId}:${terminal ? 'terminal' : 'active'}`)
      }
    }
    const pullConversationOnce = async (afterSeq, signal) => {
      const data = await api('GET', `/ai/runs/${encodeURIComponent(runId)}/events?after=${afterSeq}&waitMs=0`, undefined, { signal })
      if (!alive) return { nextAfter: afterSeq, run: null }
      const nextAfter = typeof data.nextAfter === 'number' ? data.nextAfter : afterSeq
      applyRun(data.run, data.conversation)
      setError(null)
      if (data.conversation) {
        const convo = data.conversation
        setTutorOptimistic((prev) => {
          if (!prev) return prev
          const hasActive = Boolean(convo.activeTurn)
          const grew = (convo.turns || []).length > prev.turnCount
          const failed = Boolean(convo.lastTurnError)
          return (hasActive || grew || failed) ? null : prev
        })
      }
      return { nextAfter, run: data.run }
    }
    const follow = async () => {
      let current = run && run.id === runId ? run : (initialRun && initialRun.id === runId ? initialRun : null)
      try {
        if (!current) {
          const data = await api('GET', `/ai/runs/${encodeURIComponent(runId)}`, undefined, { signal: controller.signal })
          if (!alive) return
          current = data.run
          applyRun(current)
        } else {
          applyRun(current)
        }
        setLoading(false)
        let after = ((current && current.yields) || []).reduce((max, entry) => Math.max(max, Number(entry.seq) || 0), 0)
        if (aiRunIsConversation(current) && !initialConversation && alive) {
          const snap = await pullConversationOnce(after, controller.signal)
          after = snap.nextAfter
          if (snap.run) current = snap.run
        }
        while (alive) {
          if (current && AI_RUN_TERMINAL_STATUSES.includes(current.status)) break
          if (collapsed && current && current.status === 'waiting_user') break
          const data = await api('GET', `/ai/runs/${encodeURIComponent(runId)}/events?after=${after}&waitMs=15000`, undefined, { signal: controller.signal })
          if (!alive) return
          current = data.run
          after = typeof data.nextAfter === 'number' ? data.nextAfter : after
          applyRun(current, data.conversation)
          setError(null)
          if (data.conversation) {
            const convo = data.conversation
            setTutorOptimistic((prev) => {
              if (!prev) return prev
              const hasActive = Boolean(convo.activeTurn)
              const grew = (convo.turns || []).length > prev.turnCount
              const failed = Boolean(convo.lastTurnError)
              return (hasActive || grew || failed) ? null : prev
            })
          }
          if (data.terminal) break
        }
      } catch (err) {
        if (!alive || (err && err.name === 'AbortError')) return
        setError(err)
        setLoading(false)
      }
    }
    void follow()
    return () => { alive = false; controller.abort() }
  }, [runId, collapsed])

  const cancel = async () => {
    if (cancelling) return
    setCancelling(true)
    setError(null)
    try {
      const data = await api('POST', `/ai/runs/${encodeURIComponent(runId)}/cancel`, {})
      setRun(data.run)
      if (typeof onRunChange === 'function') onRunChange(data.run)
    } catch (err) { setError(err) } finally { setCancelling(false) }
  }

  const [showProcess, setShowProcess] = useState(false)
  const [conversation, setConversation] = useState(initialConversation || null)
  const [tutorInput, setTutorInput] = useState('')
  const [tutorOptimistic, setTutorOptimistic] = useState(null)
  const [tutorSending, setTutorSending] = useState(false)
  const [tutorError, setTutorError] = useState(null)
  const [prereqOpen, setPrereqOpen] = useState(false)
  const [topicNames, setTopicNames] = useState({})
  const [tutorActionBusy, setTutorActionBusy] = useState('')
  const tutorInputRef = useRef(null)

  const statusMeta = aiRunIsConversation(run) ? aiRunStatusMetaFor(run) : aiRunStatusMeta(run && run.status)
  const active = Boolean(run && aiRunIsActive(run.status))
  const terminal = Boolean(run && AI_RUN_TERMINAL_STATUSES.includes(run.status))
  const succeeded = Boolean(run && run.status === 'succeeded')
  const isConversation = aiRunIsConversation(run)
  const progress = aiStageProgress(run)
  const pct = progress.total > 0 ? Math.round((progress.doneCount / progress.total) * 100) : 0
  const latest = latestAiYield(run)
  const docs = deliverableArtifacts(run && run.artifacts)
  const ui = aiFeatureUi(run)
  const displayTitle = aiRunDisplayTitle(run)
  const prereqKey = conversation
    ? Array.from(new Set([...(conversation.prerequisiteIds || []), ...(conversation.canonicalTopicIds || [])].filter(Boolean))).sort().join(',')
    : ''

  useEffect(() => {
    if (!prereqOpen || !prereqKey) return undefined
    const ids = prereqKey.split(',').filter((id) => id && !topicNames[id])
    if (ids.length === 0) return undefined
    let alive = true
    api('GET', `/curriculum/resolve?ids=${encodeURIComponent(ids.join(','))}`)
      .then((data) => {
        if (!alive) return
        const found = {}
        ;(data.items || []).forEach((entry) => { if (entry && entry.id && entry.name) found[entry.id] = entry.name })
        if (Object.keys(found).length > 0) setTopicNames((prev) => ({ ...prev, ...found }))
      })
      .catch(() => { /* topic name resolution is best-effort */ })
    return () => { alive = false }
  }, [prereqOpen, prereqKey])

  useEffect(() => {
    if (collapsed || !run || run.status !== 'waiting_user') return undefined
    const timer = setTimeout(() => {
      const el = tutorInputRef.current
      if (el && typeof el.focus === 'function') el.focus({ preventScroll: true })
    }, 80)
    return () => clearTimeout(timer)
  }, [collapsed, run && run.status])

  const applyServerRun = (nextRun, nextConvo) => {
    if (nextRun) setRun(nextRun)
    if (nextConvo !== undefined) setConversation(nextConvo)
    if (typeof onRunChange === 'function' && nextRun) onRunChange(nextRun, nextConvo)
  }

  const pullTutorSnapshot = async () => {
    try {
      const data = await api('GET', `/ai/runs/${encodeURIComponent(runId)}/events?after=0&waitMs=0`)
      if (data && data.run) applyServerRun(data.run, data.conversation)
    } catch (_) { /* long-poll loop will retry */ }
  }

  const sendTutorTurn = async (action, rawText, force) => {
    if (tutorSending || !run) return
    if (!force && run.status !== 'waiting_user') return
    const text = typeof rawText === 'string' ? rawText.trim() : ''
    if (action === 'message' && !text) return
    const label = action === 'hint' ? '再给点提示' : action === 'reveal' ? '我想直接看解析' : text
    const turnCount = ((conversation && conversation.turns) || []).length
    setTutorError(null)
    setTutorOptimistic({ label, text, action, turnCount })
    setTutorSending(true)
    if (action === 'message') setTutorInput('')
    try {
      const data = await api('POST', `/ai/tutor/runs/${encodeURIComponent(runId)}/turns`, {
        action, ...(text ? { text } : {}),
      })
      applyServerRun(data.run)
      if (data.skipped) setTutorOptimistic(null)
      void pullTutorSnapshot()
    } catch (err) {
      setTutorOptimistic(null)
      if (action === 'message') setTutorInput(text)
      setTutorError(err)
      if (ctx && typeof ctx.showToast === 'function') ctx.showToast(`发送失败：${humanError(err)}`)
    } finally {
      setTutorSending(false)
    }
  }

  const interruptTutorTurn = async () => {
    if (tutorActionBusy) return
    setTutorActionBusy('interrupt')
    setTutorError(null)
    try {
      const data = await api('POST', `/ai/runs/${encodeURIComponent(runId)}/interrupt`, {})
      applyServerRun(data.run)
      setTutorOptimistic(null)
      void pullTutorSnapshot()
    } catch (err) { setTutorError(err) } finally { setTutorActionBusy('') }
  }

  const completeTutorRun = async () => {
    if (tutorActionBusy) return
    setTutorActionBusy('complete')
    setTutorError(null)
    try {
      const data = await api('POST', `/ai/tutor/runs/${encodeURIComponent(runId)}/complete`, {})
      applyServerRun(data.run)
      if (ctx && typeof ctx.refreshAll === 'function') ctx.refreshAll()
    } catch (err) { setTutorError(err) } finally { setTutorActionBusy('') }
  }

  const restartTutor = async () => {
    if (tutorActionBusy || !run) return
    const turns = (conversation && conversation.turns) || []
    if (turns.length > 0 && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm('会保留这次对话记录，并新开一段从头辅导的对话，继续吗？')) return
    }
    const mistakeId = String((run.input && run.input.mistakeId) || '')
    if (!mistakeId) return
    setTutorActionBusy('restart')
    setTutorError(null)
    try {
      await startOrResumeTutor(ctx, { mistakeId }, { restart: true })
      if (ctx && typeof ctx.refreshAll === 'function') ctx.refreshAll()
    } catch (err) { setTutorError(err) } finally { setTutorActionBusy('') }
  }

  const openVariantFromTutor = () => {
    if (!ctx || typeof ctx.openVariant !== 'function' || !run || !run.input) return
    ctx.openVariant({
      id: String(run.input.mistakeId || ''),
      shortId: String((conversation && conversation.shortId) || run.input.shortId || ''),
      stem: String((conversation && conversation.stem) || ''),
    })
    if (typeof onCollapse === 'function') onCollapse()
  }

  const startVariantPractice = (variant) => {
    if (!run || !run.input) return
    if (typeof ctx.openVariant === 'function') {
      ctx.openVariant({ id: String(run.input.mistakeId || ''), shortId: String(run.input.shortId || ''), stem: '', cachedVariant: variant })
    }
    if (ctx.ai && typeof ctx.ai.dismiss === 'function') ctx.ai.dismiss(run)
  }
  const showProcessBody = !succeeded || showProcess
  const modelText = run && run.model ? `${aiModelLabel(run)} · ${AI_MODEL_SOURCE_LABELS[run.modelSource] || '默认'}` : null
  const stageSection = progress.total > 0 ? h('section', { className: 'kp-ai-section' },
    h('div', { className: 'kp-ai-section-head' },
      h('h3', { className: 'kp-ai-section-title' }, '关键节点'),
      h('span', { className: 'kp-ai-section-meta' }, `${progress.doneCount}/${progress.total} 已完成`)),
    h(AiStageChecklist, { run })) : null
  const timelineSection = h('section', { className: 'kp-ai-section' },
    h('div', { className: 'kp-ai-section-head' },
      h('h3', { className: 'kp-ai-section-title' }, '进展记录'),
      h('span', { className: 'kp-ai-section-meta' }, `${(run && run.yields ? run.yields : []).length} 条`)),
    h(AiYieldTimeline, { run }))

  const bodyContent = isConversation
    ? (run ? h(AiTutorConversation, {
      run, conversation, prereqOpen, topicNames, tutorOptimistic, tutorError, actionBusy: tutorActionBusy, sending: tutorSending,
      onInterrupt: () => void interruptTutorTurn(),
      onRetryTurn: (lastErr) => void sendTutorTurn(lastErr.action || 'message', lastErr.text || '', true),
      onClosePrereq: () => setPrereqOpen(false),
      onSendPrereq: () => {
        setPrereqOpen(false)
        void sendTutorTurn('message', '我对这道题用到的前置概念还不太熟，能帮我讲讲最关键的那一个吗？')
      },
      onComplete: () => void completeTutorRun(),
    }) : null)
    : active ? h(React.Fragment, null,
        h('div', { className: 'kp-ai-live-hero' },
          h('div', { className: 'kp-ai-live-top' },
            h('span', { className: 'kp-ai-live-badge' }, h('span', { className: 'kp-ai-spinner', 'aria-hidden': 'true' }), ui.runningVerb),
            modelText ? h('span', { className: 'kp-ai-model-chip', title: `模型来源：${AI_MODEL_SOURCE_LABELS[run.modelSource] || run.modelSource || '默认'}` }, modelText) : null,
            progress.total > 0 ? h('span', { className: 'kp-ai-live-pct' }, `${pct}%`) : null),
          h('div', { className: 'kp-ai-live-current', 'aria-live': 'polite' },
            h('span', { className: 'kp-ai-now-label' }, '当前正在执行'),
            h('strong', null, latest ? latest.title : '正在准备任务…'),
            latest && latest.detail ? h('p', null, latest.detail) : null),
          progress.total > 0 ? h('div', { className: 'kp-ai-progress-block' },
            h('div', { className: 'kp-ai-progress-track' }, h('span', { style: { width: `${Math.max(4, pct)}%` } })),
            h('div', { className: 'kp-ai-progress-foot' },
              h('span', null, `已完成 ${progress.doneCount} / ${progress.total} 个节点`),
              h('span', { className: 'kp-ai-overview-time' }, `开始于 ${formatDate(run.createdAt, true)}`))) : null),
        stageSection,
        timelineSection,
        h('div', { className: 'kp-ai-pending-note' },
          h(Icon, { name: ui.icon === 'exam' ? 'file' : 'sparkles', size: 15 }),
          h('span', null, ui.pendingNote)))
      : h(React.Fragment, null,
        succeeded ? h('div', { className: 'kp-ai-done-hero' },
          h('span', { className: 'kp-ai-done-icon', 'aria-hidden': 'true' }, h(Icon, { name: 'check', size: 22 })),
          h('div', { className: 'kp-ai-done-copy' },
            h('strong', null, ui.doneTitle),
            h('p', null, run.result && run.result.summary ? String(run.result.summary) : ui.doneFallback)),
          h('span', { className: 'kp-ai-done-time' }, formatDate(run.completedAt || run.updatedAt || run.createdAt, true))) : null,
        run.error ? h('div', { className: 'kp-ai-run-error', role: 'alert' },
          h(Icon, { name: run.status === 'cancelled' ? 'clock' : 'alert', size: 17 }),
          h('div', null,
            h('strong', null, run.status === 'cancelled' ? '本次运行已取消' : '本次运行未完成'),
            h('div', null, run.status === 'cancelled' ? ui.cancelledHint : humanError(run.error)),
            run.status === 'failed' && ui.failedHint && String(humanError(run.error)) !== ui.failedHint
              ? h('div', { className: 'kp-hint' }, ui.failedHint) : null)) : null,
        ui.resultMode === 'structured'
          ? (succeeded ? h('section', { className: 'kp-ai-section kp-ai-result kp-ai-result-structured' },
            h('div', { className: 'kp-ai-section-head kp-ai-result-head' },
              h('h3', { className: 'kp-ai-section-title' }, ui.resultTitle)),
            h(AiFeatureResult, { ctx, run, ui, onStartPractice: startVariantPractice })) : null)
          : h('section', { className: 'kp-ai-section kp-ai-result' },
            h('div', { className: 'kp-ai-section-head kp-ai-result-head' },
              h('h3', { className: 'kp-ai-section-title' }, ui.resultTitle),
              docs.length > 0 ? h('span', { className: 'kp-badge kp-badge-green' }, `${docs.length} 个文件已校验`) : null),
            docs.length > 0 ? h(ArtifactGallery, { artifacts: run.artifacts }) : h('p', { className: 'kp-hint' }, ui.resultEmpty)),
        succeeded ? h('section', { className: 'kp-ai-section kp-ai-process-fold' },
          h('button', {
            type: 'button', className: 'kp-ai-fold-trigger', 'aria-expanded': showProcess ? 'true' : 'false',
            onClick: () => setShowProcess((value) => !value),
          },
          h(Icon, { name: 'clock', size: 15 }),
          h('strong', null, '查看运行过程'),
          h('span', { className: 'kp-ai-fold-meta' }, `${progress.doneCount}/${progress.total} 节点 · ${(run.yields || []).length} 条记录`),
          h('span', { className: cx('kp-ai-fold-chevron', showProcess ? 'kp-ai-fold-chevron-open' : '') }, h(Icon, { name: 'chevronRight', size: 15 }))),
          showProcessBody ? h('div', { className: 'kp-ai-fold-body' },
            run.sessionId ? h('div', { className: 'kp-ai-audit-hint', title: `审计会话：${run.sessionId}` }, h(Icon, { name: 'shield', size: 12 }), h('span', null, `审计会话：${run.sessionId}`)) : null,
            stageSection,
            timelineSection) : null)
          : h(React.Fragment, null,
            h('div', { className: 'kp-ai-finished-meta' },
              h('span', { className: 'kp-ai-overview-time' }, h(Icon, { name: 'clock', size: 13 }), `开始于 ${formatDate(run.createdAt, true)}`),
              modelText ? h('span', { className: 'kp-ai-model-chip' }, modelText) : null),
            stageSection,
            timelineSection))

  const footerContent = isConversation
    ? h(AiTutorFooter, {
      run, conversation, prereqOpen, inputValue: tutorInput, sending: tutorSending, actionBusy: tutorActionBusy, inputRef: tutorInputRef, ui,
      onInputChange: (value) => setTutorInput(value),
      onSend: (action, text) => void sendTutorTurn(action, text),
      onTogglePrereq: () => setPrereqOpen((value) => !value),
      onOpenVariant: openVariantFromTutor,
      onInterrupt: () => void interruptTutorTurn(),
      onCollapse, onDismiss, onRestart: () => void restartTutor(),
    })
    : h('div', { className: 'kp-ai-drawer-footer' },
      h('span', { className: 'kp-ai-footer-hint' }, active
        ? '收起后后台继续，完成时自动弹出提醒'
        : succeeded ? aiFeatureUiText(ui.footerDone, docs) : '交互记录可随时点击右上角 Agent 图标查看'),
      h('div', { className: 'kp-ai-footer-actions' },
        active ? h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger-ghost kp-ai-stop-btn', disabled: cancelling, onClick: () => void cancel() }, cancelling ? '正在停止…' : '停止本次运行') : null,
        h('button', { type: 'button', className: cx('kp-btn', 'kp-btn-sm', active ? 'kp-btn-primary' : ''), onClick: onCollapse }, h(Icon, { name: 'chevronsRight', size: 14 }), active ? '收起后台继续' : '收起'),
        terminal ? h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => { if (typeof onDismiss === 'function') onDismiss(run) } }, '完成') : null))

  const subText = isConversation
    ? (active ? '老师正在回复这一轮 · 收起后后台继续思考，回复好了会提醒你'
      : run && run.status === 'waiting_user' ? '轮到你回复了 · 写下你的想法，或点下方快捷操作继续启发'
        : ui.doneSub)
    : (active ? 'AI 正在处理中 · 关键节点实时更新，收起后后台继续运行'
      : succeeded ? ui.doneSub : '本次任务已结束 · 查看原因后可重新发起')

  return h(DrawerPortal, null,
    h('div', {
      className: cx('kp-ai-drawer-backdrop', !collapsed && entered ? 'kp-ai-drawer-backdrop-open' : ''), role: 'presentation',
      onMouseDown: (event) => { if (!collapsed && event && event.target === event.currentTarget) onCollapse() },
    },
    h('div', {
      id: 'kp-ai-run-drawer', className: cx('kp-ai-drawer', `kp-ai-drawer-${(run && run.status) || 'loading'}`, !collapsed && entered ? 'kp-ai-drawer-open' : ''),
      role: 'dialog', 'aria-modal': collapsed ? undefined : 'true', 'aria-hidden': collapsed ? 'true' : undefined,
      'aria-label': displayTitle,
    },
    h('div', { className: 'kp-ai-drawer-head' },
      h('div', { className: 'kp-ai-drawer-head-top' },
        h('div', { className: 'kp-ai-drawer-head-left' },
          h('button', { type: 'button', className: 'kp-ai-back-list', onClick: onOpenHub, title: '返回 Agent 交互记录' }, h(Icon, { name: 'arrowLeft', size: 12 }), 'Agent'),
          h('span', { className: 'kp-ai-drawer-eyebrow' }, h(Icon, { name: ui.icon, size: 13 }), (run && run.featureTitle) || ui.displayName)),
        h('button', {
          type: 'button', className: 'kp-icon-btn kp-ai-collapse-btn', onClick: onCollapse,
          title: '收起到右上角（后台继续运行）', 'aria-label': '收起到右上角',
        }, h(Icon, { name: 'chevronsRight', size: 20 }))),
      h('div', { className: 'kp-ai-drawer-title-row' },
        h('h2', { className: 'kp-ai-drawer-title', title: displayTitle }, displayTitle),
        h('span', {
          className: cx('kp-badge', `kp-badge-${statusMeta.tone}`, isConversation ? 'kp-ai-status-badge' : '', isConversation && run.status === 'waiting_user' ? 'kp-ai-badge-waiting' : ''),
        }, isConversation && active ? h('span', { className: 'kp-ai-spinner', 'aria-hidden': 'true' }) : null, statusMeta.label)),
      h('p', { className: 'kp-ai-drawer-sub' }, subText)),
    h('div', { className: 'kp-ai-drawer-body' },
      error ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, humanError(error))) : null,
      loading && !run ? h('div', { className: 'kp-loading' }, '正在读取这次 AI 运行…') : !run ? h('div', { className: 'kp-hint' }, '没有找到这次运行记录。') : bodyContent),
    footerContent)))
}

// Permanent, fixed-shape Agent icon button right after the 家长/学生视角 switch.
// The icon glyph, button size and icon colors never change with task status; a
// running task only adds a block-matrix loader (perimeter pixel blocks lighting
// up clockwise around the fixed icon) and updates the tooltip. Clicking it always
// opens the cross-feature Agent interaction hub. A non-blocking notice pops only
// when a background task reaches a terminal state (8s auto-dismiss).
// Perimeter cell indices of a 5x5 block grid, clockwise from the top-left corner.
const AGENT_LOADER_BLOCKS = [0, 1, 2, 3, 4, 9, 14, 19, 24, 23, 22, 21, 20, 15, 10, 5]
/** Shared 5×5 perimeter block loader used by the top-right Agent icon and review generating card. */
function AgentLoaderBlocks() {
  return h('span', { className: 'kp-agent-blocks' },
    AGENT_LOADER_BLOCKS.map((cell, order) => h('span', {
      key: cell, className: 'kp-agent-block',
      style: { gridArea: `${Math.floor(cell / 5) + 1} / ${(cell % 5) + 1}`, animationDelay: `${(order * 0.075).toFixed(3)}s` },
    })))
}
function AgentTopbarEntry({ task, drawerOpen, onOpenHub, onOpenCurrent }) {
  const run = task ? task.initialRun : null
  const status = run ? run.status : 'idle'
  const active = Boolean(run && aiRunIsActive(status))
  const terminal = Boolean(run && AI_RUN_TERMINAL_STATUSES.includes(status))
  const waitingReply = Boolean(run && aiRunIsConversation(run) && status === 'waiting_user')
  const latest = latestAiYield(run)
  const progress = aiStageProgress(run)
  const fileCount = deliverableArtifacts(run && run.artifacts).length
  const ui = aiFeatureUi(run)
  const noticeKey = run ? (waitingReply ? `${run.id}:${status}:${run.turnCount || 0}` : `${run.id}:${status}`) : ''
  const [hiddenNoticeKey, setHiddenNoticeKey] = useState(noticeKey)
  const noticeVisible = Boolean((terminal || waitingReply) && !drawerOpen && hiddenNoticeKey !== noticeKey)
  useEffect(() => {
    if (drawerOpen) {
      setHiddenNoticeKey((prev) => (prev === noticeKey ? prev : noticeKey))
      return undefined
    }
    if (!noticeVisible) return undefined
    const timer = setTimeout(() => setHiddenNoticeKey(noticeKey), 8000)
    return () => clearTimeout(timer)
  }, [noticeKey, noticeVisible, drawerOpen])
  const latestText = latest ? latest.title : '正在准备任务…'
  const tooltip = active
    ? `Agent 正在处理：${latestText}`
    : waitingReply ? 'Agent（AI 老师回复了，点击查看）'
      : status === 'succeeded' ? 'Agent（上次任务已完成，点击查看交互记录）'
        : status === 'failed' ? 'Agent（有任务未完成，点击查看原因）' : 'Agent（查看交互记录）'
  return h('div', { className: 'kp-agent-top-entry' },
    h('span', { className: 'kp-sr-only', 'aria-live': 'polite' }, active && latest ? `Agent 最新进展：${latest.title}` : ''),
    h('button', {
      type: 'button', className: cx('kp-icon-btn', 'kp-agent-top-btn', drawerOpen ? 'kp-agent-top-btn-open' : ''),
      onClick: onOpenHub,
      title: tooltip,
      'aria-label': 'Agent',
      'aria-expanded': drawerOpen ? 'true' : 'false',
      'aria-controls': 'kp-agent-hub-drawer',
    },
    h('span', { className: 'kp-agent-top-iconbox', 'aria-hidden': 'true' },
      h(Icon, { name: 'agent', size: 19 }),
      active ? h(AgentLoaderBlocks) : null)),
    noticeVisible ? h('div', { className: cx('kp-ai-notice', `kp-ai-notice-${status}`, waitingReply ? 'kp-ai-notice-waiting' : ''), role: 'status', 'aria-live': 'polite' },
      h('div', { className: 'kp-ai-notice-head' },
        h('span', { className: 'kp-ai-notice-label' },
          h(Icon, { name: waitingReply ? 'bulb' : (status === 'succeeded' ? 'check' : 'alert'), size: 12 }),
          waitingReply ? '启发辅导 · 等你回复' : (status === 'succeeded' ? 'Agent 任务已完成' : (status === 'cancelled' ? '任务已取消' : 'Agent 任务未完成'))),
        !waitingReply && progress.total > 0 ? h('span', { className: 'kp-ai-notice-count' }, `${progress.doneCount}/${progress.total} 节点`) : null,
        h('button', {
          type: 'button', className: 'kp-ai-notice-close', title: '关闭提醒（8 秒后也会自动消失）', 'aria-label': '关闭完成提醒',
          onClick: () => setHiddenNoticeKey(noticeKey),
        }, h(Icon, { name: 'close', size: 13 }))),
      h('div', { className: 'kp-ai-notice-title' }, waitingReply ? aiFeatureUiText(ui.noticeTitle, run) : (status === 'succeeded' ? aiFeatureUiText(ui.noticeTitle, fileCount) : latestText)),
      h('div', { className: 'kp-ai-notice-detail' }, waitingReply ? aiFeatureUiText(ui.noticeDetail, run) : (status === 'succeeded'
        ? aiFeatureUiText(ui.noticeDetail, fileCount)
        : (run && run.error ? humanError(run.error) : '点击查看本次运行的详细记录'))),
      progress.total > 0 && !waitingReply ? h('div', { className: 'kp-ai-notice-track' }, h('span', { style: { width: '100%' } })) : null,
      h('button', { type: 'button', className: 'kp-ai-notice-open', onClick: onOpenCurrent }, waitingReply ? '查看并继续回复' : '查看详情与操作', h(Icon, { name: 'chevronRight', size: 13 }))) : null)
}

function agentRunUserRequest(run) {
  if (!run) return ''
  const input = run.input || {}
  if (typeof input.prompt === 'string' && input.prompt.trim()) return input.prompt.trim()
  if (run.feature === 'exam-typeset') {
    const mistakes = Array.isArray(input.mistakeIds) ? input.mistakeIds.length : 0
    const variants = Array.isArray(input.variantMistakeIds) ? input.variantMistakeIds.length : 0
    const questions = Array.isArray(input.questions) ? input.questions.length : 0
    const count = mistakes + variants + questions > 0 ? mistakes + variants + questions : null
    const custom = typeof input.title === 'string' && input.title.trim() ? `「${input.title.trim()}」` : ''
    const noun = mistakes + variants > 0 ? '错题' : '复习题'
    return count ? `把 ${count} 道${noun}排成 A4 试卷${custom}` : (aiRunDisplayTitle(run) || '错题试卷排版')
  }
  return aiRunDisplayTitle(run)
}

function agentRunAgentReply(run) {
  if (!run) return ''
  if (run.status === 'failed' && run.error) return humanError(run.error)
  if (run.status === 'cancelled') return '本次任务已取消'
  if (aiRunIsConversation(run) && run.status === 'waiting_user' && run.result && run.result.reply) return String(run.result.reply)
  if (run.status === 'succeeded' && run.result && run.result.summary) return String(run.result.summary)
  const latest = latestAiYield(run)
  return latest ? latest.title : 'Agent 正在准备处理…'
}

// Cross-feature Agent interaction hub: lists every user↔Agent run (not just exam
// typesetting) fetched from /ai/runs without a feature filter. Clicking a record
// opens its detail drawer; the detail drawer's "Agent" back button returns here.
function AgentHubDrawer({ onClose, onOpenRun, currentRun }) {
  const [runs, setRuns] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('all')
  const [closing, setClosing] = useState(false)
  const closeTimerRef = useRef(null)
  const entered = useSlideTransition(!closing)

  const requestClose = useCallback(() => {
    if (closing) return
    if (typeof window === 'undefined') { onClose(); return }
    setClosing(true)
    // Match the .4s drawer slide-out duration so unmount never clips the exit motion.
    closeTimerRef.current = setTimeout(() => { closeTimerRef.current = null; onClose() }, 420)
  }, [closing, onClose])

  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current) }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const previousOverflow = document.body ? document.body.style.overflow : ''
    if (document.body) document.body.style.overflow = 'hidden'
    const onKeyDown = (event) => { if (event.key === 'Escape') requestClose() }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (document.body) document.body.style.overflow = previousOverflow
    }
  }, [requestClose])

  const load = useCallback(async () => {
    try {
      const data = await api('GET', '/ai/runs?limit=50')
      setRuns(data.items || [])
      setError(null)
    } catch (err) { setError(err) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  // Merge the currently tracked run so its latest long-polled progress shows up
  // in the interaction list immediately, and sort all features newest first.
  const merged = new Map()
  runs.forEach((run) => { if (run && run.id) merged.set(run.id, run) })
  if (currentRun && currentRun.id) merged.set(currentRun.id, currentRun)
  const allRuns = Array.from(merged.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
  const activeCount = allRuns.filter((run) => aiRunIsActive(run.status)).length
  const visibleRuns = tab === 'active' ? allRuns.filter((run) => aiRunIsActive(run.status)) : allRuns

  useEffect(() => {
    if (activeCount === 0) return undefined
    const timer = setInterval(() => { void load() }, 4000)
    return () => clearInterval(timer)
  }, [activeCount, load])

  return h(DrawerPortal, null,
    h('div', {
      className: cx('kp-ai-drawer-backdrop', !closing && entered ? 'kp-ai-drawer-backdrop-open' : ''), role: 'presentation',
      onMouseDown: (event) => { if (event && event.target === event.currentTarget) requestClose() },
    },
    h('div', {
      id: 'kp-agent-hub-drawer', className: cx('kp-ai-drawer', 'kp-ai-hub-drawer', 'kp-agent-hub-drawer', !closing && entered ? 'kp-ai-drawer-open' : ''),
      role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Agent 交互记录',
    },
    h('div', { className: 'kp-ai-drawer-head' },
      h('div', { className: 'kp-ai-drawer-head-top kp-agent-hub-head-top' },
        h('span', { className: 'kp-agent-hub-heading' }, h(Icon, { name: 'agent', size: 21 }), 'Agent'),
        h('button', {
          type: 'button', className: 'kp-icon-btn kp-ai-collapse-btn', onClick: requestClose,
          title: '收起 Agent 面板', 'aria-label': '收起 Agent 面板',
        }, h(Icon, { name: 'chevronsRight', size: 20 }))),
      h('div', { className: 'kp-agent-tabs', role: 'tablist', 'aria-label': '交互记录筛选' },
        h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'all' ? 'true' : 'false', className: cx('kp-agent-tab', tab === 'all' ? 'kp-agent-tab-active' : ''), onClick: () => setTab('all') }, `全部记录${allRuns.length > 0 ? ` ${allRuns.length}` : ''}`),
        h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'active' ? 'true' : 'false', className: cx('kp-agent-tab', tab === 'active' ? 'kp-agent-tab-active' : ''), onClick: () => setTab('active') }, `进行中${activeCount > 0 ? ` ${activeCount}` : ''}`))),
    h('div', { className: 'kp-ai-drawer-body' },
      error ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(error))) : null,
      h('section', { className: 'kp-ai-section kp-ai-hub-history' },
        h('div', { className: 'kp-ai-section-head' },
          h('h3', { className: 'kp-ai-section-title' }, '交互记录'),
          h('button', { type: 'button', className: 'kp-ai-hub-refresh', onClick: () => void load(), title: '刷新交互记录' }, h(Icon, { name: 'refresh', size: 13 }), '刷新')),
        loading && allRuns.length === 0 ? h('div', { className: 'kp-hint' }, '正在读取交互记录…')
          : visibleRuns.length === 0 ? h('div', { className: 'kp-ai-hub-empty' }, tab === 'active' ? '当前没有正在进行的 Agent 任务。' : '还没有 Agent 交互记录。')
            : h('div', { className: 'kp-ai-hub-list' }, visibleRuns.map((run) => {
              const statusMeta = aiRunStatusMetaFor(run)
              const count = deliverableArtifacts(run.artifacts).length
              const isConvo = aiRunIsConversation(run)
              const waitingUser = isConvo && run.status === 'waiting_user'
              const featureUi = aiFeatureUi(run)
              const featureTitle = run.featureTitle || featureUi.displayName
              return h('button', { key: run.id, type: 'button', className: 'kp-agent-record', onClick: () => onOpenRun(run) },
                h('span', { className: 'kp-agent-record-top' },
                  h('span', { className: 'kp-agent-record-feature' }, h(Icon, { name: featureUi.icon, size: 12 }), featureTitle),
                  h('span', { className: 'kp-agent-record-meta' },
                    h('span', { className: cx('kp-badge', `kp-badge-${statusMeta.tone}`, waitingUser ? 'kp-ai-badge-waiting' : '') }, statusMeta.label),
                    h('span', { className: 'kp-ai-hub-run-time' }, formatDate(run.createdAt, true)))),
                h('span', { className: 'kp-agent-msg' },
                  h('span', { className: 'kp-agent-msg-who kp-agent-msg-user' }, '你'),
                  h('span', { className: 'kp-agent-msg-text' }, agentRunUserRequest(run))),
                h('span', { className: 'kp-agent-msg' },
                  h('span', { className: 'kp-agent-msg-who kp-agent-msg-bot' }, 'Agent'),
                  h('span', { className: cx('kp-agent-msg-text', aiRunIsActive(run.status) ? 'kp-agent-msg-live' : '') }, agentRunAgentReply(run))),
                h('span', { className: 'kp-ai-hub-run-foot' },
                  h('span', null, isConvo ? `${Number(run.turnCount) || 0} 轮对话` : (count > 0 ? `${count} 份交付文件` : '')),
                  h('span', { className: 'kp-ai-hub-run-open' }, aiRunIsActive(run.status) ? '查看实时进度' : (waitingUser ? '继续对话' : '查看交互详情'), h(Icon, { name: 'chevronRight', size: 12 }))))
            })))),
    h('div', { className: 'kp-ai-drawer-footer' },
      h('span', { className: 'kp-ai-footer-hint' }, '所有 AI 功能共用此 Agent 记录入口'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-primary', onClick: requestClose }, '收起')))));
}

function AiTypesetPanel({ ctx }) {
  const [runs, setRuns] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const data = await api('GET', '/ai/runs?feature=exam-typeset&limit=20')
      setRuns(data.items || [])
      setError(null)
    } catch (err) { setError(err) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load, ctx.dataVersion])

  const activeCount = runs.filter((run) => run.status === 'queued' || run.status === 'running').length
  useEffect(() => {
    if (activeCount === 0) return undefined
    const timer = setInterval(() => { void load() }, 5000)
    return () => clearInterval(timer)
  }, [activeCount, load])

  return h('div', { className: 'kp-ai-workspace' },
    h('div', { className: 'kp-card-head' },
      h('div', null,
        h('h2', { className: 'kp-card-title' }, 'AI 排版工作区'),
        h('p', { className: 'kp-hint' }, '在这里把错题排成可打印的 A4 Word 试卷：全程不离开 KidPilot，关键节点实时可见，完成后直接下载产物。')),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => void load() }, h(Icon, { name: 'refresh', size: 14 }), '刷新')),
    error ? h('div', { className: 'kp-inline-error' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(error))) : null,
    loading && runs.length === 0 ? h('div', { className: 'kp-hint kp-ai-workspace-loading' }, '正在整理排版记录…')
      : runs.length === 0 ? h('div', { className: 'kp-ai-workspace-empty' },
        h('span', null, '还没有 AI 排版记录。到错题集里选中错题，点「AI 排版试卷」就能在这里看到进度和产物。'),
        h('button', { type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm', onClick: () => ctx.navigate('notebook') }, h(Icon, { name: 'book', size: 14 }), '去错题集选错题'))
        : h('div', { className: 'kp-ai-run-list' }, runs.map((run) => {
          const statusMeta = aiRunStatusMeta(run.status)
          const latest = latestAiYield(run)
          const progressLine = run.status === 'succeeded' && run.result && run.result.summary
            ? String(run.result.summary)
            : latest ? latest.title : '等待开始'
          return h('article', { key: run.id, className: 'kp-ai-run-card' },
        h('div', { className: 'kp-ai-run-card-main' },
          h('div', { className: 'kp-row kp-row-wrap' },
            h('span', { className: `kp-badge kp-badge-${statusMeta.tone}` }, statusMeta.label),
            h('span', { className: 'kp-hint' }, formatDate(run.createdAt, true)),
            run.model ? h('span', { className: 'kp-hint' }, aiModelLabel(run)) : null),
          h('h3', { className: 'kp-ai-run-card-title' }, run.title),
          h('div', { className: 'kp-ai-run-card-progress' }, progressLine),
          deliverableArtifacts(run.artifacts).length > 0 ? h('div', { className: 'kp-row kp-row-wrap kp-ai-artifact-chips' },
            deliverableArtifacts(run.artifacts).slice(0, 5).map((artifact) => h('span', { key: artifact.id, className: 'kp-ai-artifact-chip' },
              h(Icon, { name: artifact.kind === 'docx' ? 'file' : 'clipboard', size: 12 }), artifact.title)),
            deliverableArtifacts(run.artifacts).length > 5 ? h('span', { className: 'kp-ai-artifact-chip' }, `+${deliverableArtifacts(run.artifacts).length - 5}`) : null) : null),
            h('div', { className: 'kp-ai-run-card-actions' },
              h('button', {
                type: 'button', className: 'kp-btn kp-btn-primary kp-btn-sm',
                onClick: () => {
                  ctx.ai.openRun(run)
                  if (ctx.ai && typeof ctx.refreshDshSessions === 'function') ctx.refreshDshSessions()
                },
              }, run.status === 'succeeded' ? '查看产物' : run.status === 'failed' || run.status === 'cancelled' ? '查看记录' : '查看进度')))
        })))
}

/* -------------------------------- Settings -------------------------------- */

const SETTINGS_SECTIONS = [
  { id: 'learning', label: '学习偏好', title: '学习与视角', sub: '录入确认方式与可视化讲解能力', icon: 'sparkles', tone: 'indigo' },
  { id: 'ai', label: 'AI 运行', title: 'AI 模型与运行', sub: 'KidPilot 专用模型与单次任务超时上限', icon: 'clock', tone: 'blue' },
  { id: 'notebooks', label: '错题集', title: '错题集管理', sub: '按学科整理孩子的错题空间', icon: 'notebook', tone: 'violet' },
  { id: 'rules', label: '判重规则', title: '判重与掌握', sub: '微调相似题合并与掌握判定的手感', icon: 'sliders', tone: 'amber' },
  { id: 'data', label: '数据备份', title: '数据与隐私', sub: '本地记录、外部服务边界与完整备份', icon: 'shield', tone: 'green' },
]

function SettingsSectionCard({ id, meta, badge, delay, onRef, children }) {
  return h('section', {
    ref: onRef, 'data-section': id, 'aria-label': meta.title,
    className: cx('kp-settings-card', `kp-settings-card-${meta.tone}`),
    style: { animationDelay: `${delay || 0}ms` },
  },
  h('div', { className: 'kp-settings-card-head' },
    h('div', { className: 'kp-settings-card-icon' }, h(Icon, { name: meta.icon, size: 18 })),
    h('div', { className: 'kp-settings-card-heading' },
      h('h3', { className: 'kp-settings-title' }, meta.title),
      h('p', { className: 'kp-settings-card-sub' }, meta.sub)),
    badge !== undefined && badge !== null ? h('span', { className: 'kp-settings-card-badge' }, badge) : null),
  h('div', { className: 'kp-settings-card-body' }, children))
}

function Toggle({ checked, onChange, label, desc, icon, tag }) {
  const flip = (event) => {
    if (event) event.stopPropagation()
    onChange(!checked)
  }
  return h('div', {
    className: cx('kp-setting-row', checked ? 'kp-setting-row-on' : ''),
    onClick: (event) => { if (event) event.stopPropagation(); onChange(!checked) },
  },
  icon ? h('div', { className: 'kp-setting-row-icon' }, h(Icon, { name: icon, size: 17 })) : null,
  h('div', { className: 'kp-setting-copy' },
    h('div', { className: 'kp-setting-label-line' }, h('strong', null, label), tag ? h('span', { className: 'kp-setting-tag' }, tag) : null),
    desc ? h('span', null, desc) : null),
  h('button', {
    type: 'button', role: 'switch', 'aria-checked': Boolean(checked), 'aria-label': label,
    className: cx('kp-switch', checked ? 'kp-switch-on' : ''), onClick: flip,
  }, h('span', { className: 'kp-switch-knob' }, checked ? h(Icon, { name: 'check', size: 11 }) : null)))
}

function ThresholdControl({ label, value, min, max, presets, lowLabel, highLabel, hint, ariaLabel, onChange }) {
  const pct = Math.max(0, Math.min(100, ((Number(value) - min) / (max - min)) * 100))
  return h('div', { className: 'kp-threshold' },
    h('div', { className: 'kp-threshold-head' },
      h('span', { className: 'kp-label' }, label),
      h('span', { className: 'kp-threshold-value' }, `${Math.round(value)}%`)),
    h('input', {
      type: 'range', min: String(min), max: String(max), step: '1', value: String(Math.round(value)),
      'aria-label': ariaLabel || label, className: 'kp-range',
      style: { '--kp-range-pct': `${pct.toFixed(2)}%` },
      onChange: (e) => onChange(Number(e.target.value)),
    }),
    h('div', { className: 'kp-threshold-scale' }, h('span', null, lowLabel), h('span', null, highLabel)),
    h('div', { className: 'kp-preset-row', role: 'group', 'aria-label': `${label}快捷预设` },
      presets.map((preset) => h('button', {
        key: preset.value, type: 'button',
        className: cx('kp-preset-chip', Math.round(value) === preset.value ? 'kp-preset-chip-active' : ''),
        'aria-pressed': Math.round(value) === preset.value ? 'true' : 'false',
        onClick: (event) => { if (event) event.stopPropagation(); onChange(preset.value) },
      }, preset.label))),
    h('p', { className: 'kp-threshold-hint' }, h(Icon, { name: 'sparkles', size: 13 }), h('span', null, hint)))
}

// Two-phase CSS transition (off-screen transform -> resting transform) instead of a
// mount keyframe so right drawers reliably slide in/out without jumping on first paint.
function useSlideTransition(active) {
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    if (!active) { setEntered(false); return undefined }
    const handles = { raf1: 0, raf2: 0, timer: null }
    if (typeof requestAnimationFrame === 'function') {
      handles.raf1 = requestAnimationFrame(() => {
        handles.raf2 = requestAnimationFrame(() => setEntered(true))
      })
    } else {
      handles.timer = setTimeout(() => setEntered(true), 20)
    }
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        if (handles.raf1) cancelAnimationFrame(handles.raf1)
        if (handles.raf2) cancelAnimationFrame(handles.raf2)
      }
      if (handles.timer) clearTimeout(handles.timer)
    }
  }, [active])
  return active && entered
}

// Mount into document.body so host panel padding, transforms, and overflow clipping cannot inset the fixed drawer.
function DrawerPortal({ children }) {
  const target = typeof document !== 'undefined' && document.body ? document.body : null
  if (reactDomCreatePortal && target) return reactDomCreatePortal(children, target)
  return children
}

function SettingsDrawer({ ctx, prefs, onClose, onSaved, onOpenReviewSettings }) {
  const [draft, setDraft] = useState(Object.assign({}, DEFAULT_PREFS, prefs || {}, { paperTierLabels: ((prefs && prefs.paperTierLabels) || DEFAULT_PREFS.paperTierLabels).slice() }))
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [newNotebookName, setNewNotebookName] = useState('')
  const [newNotebookSubject, setNewNotebookSubject] = useState('math')
  const [notebookBusy, setNotebookBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  const entered = useSlideTransition(!closing)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [activeSection, setActiveSection] = useState(SETTINGS_SECTIONS[0].id)
  const [tierInput, setTierInput] = useState('')
  const [aiModelState, setAiModelState] = useState(null)
  const [aiModelBusy, setAiModelBusy] = useState(false)
  const [aiModelError, setAiModelError] = useState(null)
  const closeTimerRef = useRef(null)
  const drawerRef = useRef(null)
  const bodyRef = useRef(null)
  const sectionRefs = useRef({})
  const scrollLockRef = useRef(0)

  const set = (patch) => setDraft((prev) => Object.assign({}, prev, patch))
  useEffect(() => {
    let alive = true
    api('GET', '/ai/model').then((state) => { if (alive) { setAiModelState(state); setAiModelError(null) } }).catch((error) => { if (alive) setAiModelError(error) })
    return () => { alive = false }
  }, [])
  const notebooks = (ctx.overview && ctx.overview.notebooks) || []
  const basePrefs = Object.assign({}, DEFAULT_PREFS, prefs || {})
  const dirtyFlags = [
    Boolean(draft.confirmBeforeImport) !== Boolean(basePrefs.confirmBeforeImport),
    Math.round(Number(draft.dedupThreshold) * 100) !== Math.round(Number(basePrefs.dedupThreshold) * 100),
    Number(draft.masteryThreshold) !== Number(basePrefs.masteryThreshold),
    Boolean(draft.enableSvgAnimation) !== Boolean(basePrefs.enableSvgAnimation),
    Boolean(draft.enableGeoGebra) !== Boolean(basePrefs.enableGeoGebra),
    JSON.stringify(draft.paperTierLabels || []) !== JSON.stringify(basePrefs.paperTierLabels || []),
    Number(draft.aiRunTimeoutMs) !== Number(basePrefs.aiRunTimeoutMs),
    String(draft.decisionModelName || '') !== String(basePrefs.decisionModelName || ''),
    Math.round(Number(draft.decisionTopicMinConfidence) * 100) !== Math.round(Number(basePrefs.decisionTopicMinConfidence) * 100),
  ]
  const dirtyCount = dirtyFlags.filter(Boolean).length
  const hasUnsaved = dirtyCount > 0 || Boolean(tierInput.trim()) || Boolean(newNotebookName.trim())

  const beginClose = () => {
    setConfirmDiscard(false)
    if (typeof window === 'undefined') { onClose(); return }
    setClosing(true)
    closeTimerRef.current = setTimeout(() => { closeTimerRef.current = null; onClose() }, 440)
  }

  const requestClose = (force) => {
    if (importing || closing) return
    if (!force && (busy || hasUnsaved)) {
      if (!busy && hasUnsaved) setConfirmDiscard(true)
      return
    }
    beginClose()
  }

  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return undefined
    const previousActive = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const drawerEl = drawerRef.current
    if (drawerEl && typeof drawerEl.querySelector === 'function') {
      const focusTarget = drawerEl.querySelector('.kp-settings-close') || drawerEl
      // preventScroll is critical: without it the browser scrolls the off-screen
      // drawer into view via backdrop.scrollLeft, cancelling out the slide-in.
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true })
    }
    return () => {
      document.body.style.overflow = previousOverflow
      if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
      if (previousActive && typeof previousActive.focus === 'function') {
        try { previousActive.focus({ preventScroll: true }) } catch (_) { /* element may have unmounted */ }
      }
    }
  }, [])

  const handleDrawerKeyDown = (event) => {
    if (event.key === 'Escape') {
      if (event.preventDefault) event.preventDefault()
      if (event.stopPropagation) event.stopPropagation()
      if (busy || importing || closing) return
      if (confirmDiscard) { setConfirmDiscard(false); return }
      requestClose(false)
      return
    }
    if (event.key !== 'Tab') return
    const drawerEl = drawerRef.current
    if (!drawerEl || typeof drawerEl.querySelectorAll !== 'function' || typeof document === 'undefined') return
    const focusables = Array.prototype.slice.call(drawerEl.querySelectorAll('button:not(:disabled), input:not(:disabled):not([type="file"]), [tabindex]:not([tabindex="-1"])'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  const scrollToSection = (id) => {
    setActiveSection(id)
    scrollLockRef.current = Date.now() + 800
    const node = sectionRefs.current[id]
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleBodyScroll = () => {
    if (Date.now() < scrollLockRef.current) return
    const bodyEl = bodyRef.current
    if (!bodyEl || typeof bodyEl.getBoundingClientRect !== 'function') return
    const top = bodyEl.getBoundingClientRect().top
    let current = SETTINGS_SECTIONS[0].id
    if (bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 40) current = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id
    else SETTINGS_SECTIONS.forEach((section) => {
      const node = sectionRefs.current[section.id]
      if (node && typeof node.getBoundingClientRect === 'function' && node.getBoundingClientRect().top - top <= 160) current = section.id
    })
    if (current !== activeSection) setActiveSection(current)
  }

  const createNotebook = async () => {
    const name = newNotebookName.trim()
    if (!name) { setLocalError(new Error('请填写错题集名称，例如“英语”。')); return }
    setNotebookBusy(true)
    setLocalError(null)
    try {
      await api('POST', '/notebooks', { name, subject: newNotebookSubject, stage: '上海五四制' })
      setNewNotebookName('')
      ctx.showToast(`已新建错题集：${name}`)
      ctx.refreshAll()
    } catch (error) { setLocalError(error) } finally { setNotebookBusy(false) }
  }

  const save = async () => {
    if (!Array.isArray(draft.paperTierLabels) || draft.paperTierLabels.length === 0) {
      setLocalError(new Error('请至少保留一个难度分组标签。'))
      return
    }
    setBusy(true)
    setLocalError(null)
    try {
      const globalDraft = Object.assign({}, draft)
      delete globalDraft.reviewPlanSize
      delete globalDraft.reviewPlanMinutes
      delete globalDraft.reviewAutonomy
      delete globalDraft.reviewPausedSubjects
      delete globalDraft.reviewGradeTerm
      const saved = await api('PUT', '/preferences', globalDraft)
      onSaved(saved)
      ctx.showToast('设置已保存。')
      setBusy(false)
      beginClose()
    } catch (error) { setBusy(false); setLocalError(error) }
  }

  const resetDefaults = () => {
    set({ confirmBeforeImport: DEFAULT_PREFS.confirmBeforeImport, dedupThreshold: DEFAULT_PREFS.dedupThreshold, masteryThreshold: DEFAULT_PREFS.masteryThreshold, enableSvgAnimation: DEFAULT_PREFS.enableSvgAnimation, enableGeoGebra: DEFAULT_PREFS.enableGeoGebra, paperTierLabels: DEFAULT_PREFS.paperTierLabels.slice(), aiRunTimeoutMs: DEFAULT_PREFS.aiRunTimeoutMs, decisionModelName: DEFAULT_PREFS.decisionModelName, decisionTopicMinConfidence: DEFAULT_PREFS.decisionTopicMinConfidence })
    setTierInput('')
    setLocalError(null)
    ctx.showToast('已恢复默认偏好，点击「保存设置」后生效。')
  }

  const addTierLabels = (raw) => {
    const incoming = splitComma(raw).map((label) => label.slice(0, 30)).filter(Boolean)
    if (!incoming.length) return false
    setDraft((prev) => {
      const next = (Array.isArray(prev.paperTierLabels) ? prev.paperTierLabels : []).slice()
      incoming.forEach((label) => {
        if (next.indexOf(label) < 0 && next.length < 10) next.push(label)
      })
      return Object.assign({}, prev, { paperTierLabels: next })
    })
    const freshCount = incoming.filter((label) => tierLabels.indexOf(label) < 0).length
    if (tierLabels.length + freshCount > 10) {
      setLocalError(new Error('难度分组标签最多 10 个，超出部分已忽略。'))
    } else if (localError) setLocalError(null)
    return true
  }

  const removeTierLabel = (index) => {
    const labels = draft.paperTierLabels || []
    if (labels.length <= 1) return
    set({ paperTierLabels: labels.filter((_, i) => i !== index) })
  }

  const handleTierInputChange = (value) => {
    if (/[,，、]/.test(value)) {
      const parts = value.split(/[,，、]+/)
      const rest = parts.pop() || ''
      if (parts.some((part) => part.trim())) addTierLabels(parts.join('，'))
      setTierInput(rest)
    } else setTierInput(value)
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

  const aiModels = (aiModelState && aiModelState.models) || []
  const aiPref = aiModelState && aiModelState.preference
  const aiSelectedValue = aiPref ? `${aiPref.provider}::${aiPref.model}` : ''
  const aiDefaultSelection = aiModelState && aiModelState.defaultSelection
  const aiDefaultLabel = aiDefaultSelection
    ? `跟随 DSH 默认模型（${aiDefaultSelection.provider} / ${aiDefaultSelection.model}）`
    : '跟随 DSH 默认模型'
  const aiOptions = [{ value: '', label: aiDefaultLabel }].concat(aiModels.map((entry) => ({
    value: `${entry.provider}::${entry.model}`,
    label: `${entry.providerName || entry.provider} / ${entry.model}`,
  })))
  if (aiPref && !aiOptions.some((option) => option.value === aiSelectedValue)) {
    aiOptions.push({ value: aiSelectedValue, label: `${aiPref.provider} / ${aiPref.model}（已保存）` })
  }
  const aiEffective = aiModelState && aiModelState.effective
  const decisionModelValue = String(draft.decisionModelName || 'gemini-decision-2')
  const decisionConfidencePct = Math.round(Number(draft.decisionTopicMinConfidence != null ? draft.decisionTopicMinConfidence : 0.5) * 100)
  const saveAiModel = async (value) => {
    if (aiModelBusy) return
    setAiModelBusy(true)
    setAiModelError(null)
    try {
      let model = null
      if (value) {
        const index = value.indexOf('::')
        model = { provider: value.slice(0, index), model: value.slice(index + 2) }
      }
      const next = await api('PUT', '/ai/model', { model })
      setAiModelState(next)
      ctx.showToast(model ? '已为 KidPilot 保存专用 AI 模型。' : 'KidPilot 已改为跟随 DSH 默认模型。')
    } catch (error) {
      setAiModelError(error)
    } finally {
      setAiModelBusy(false)
    }
  }

  const dedupPct = Math.round(draft.dedupThreshold * 100)
  const masteryPct = Number(draft.masteryThreshold)
  const rawAiRunTimeoutMs = Number(draft.aiRunTimeoutMs != null ? draft.aiRunTimeoutMs : DEFAULT_PREFS.aiRunTimeoutMs)
  const aiRunTimeoutMinutes = Math.max(0, Math.round((Number.isFinite(rawAiRunTimeoutMs) ? rawAiRunTimeoutMs : DEFAULT_PREFS.aiRunTimeoutMs) / 60_000))
  const aiRunTimeoutLabel = aiRunTimeoutMinutes <= 0
    ? '当前不自动停止'
    : aiRunTimeoutMinutes % 60 === 0
      ? `当前上限 ${aiRunTimeoutMinutes / 60} 小时`
      : `当前上限 ${aiRunTimeoutMinutes} 分钟`
  const dedupHint = dedupPct >= 94
    ? '极严手感：只有高度雷同的题目才会合并，适合错题来源很多的家庭。'
    : dedupPct >= 86
      ? '均衡手感：能准确抓住重复错题，又不容易误合并相似题型。'
      : '宽松手感：题型相近就可能合并，题库更精简但请留意判重卡。'
  const masteryHint = masteryPct >= 80
    ? '高标准：需要多轮稳定做对才判定掌握，复习节奏更扎实。'
    : masteryPct >= 60
      ? '稳健标准：兼顾巩固与进度，适合日常同步练习。'
      : '轻快标准：更快跨过掌握线，适合先建立信心、后续滚动复习。'
  const subjectOptions = Object.keys(SUBJECT_LABELS).filter((key) => key !== 'mathematics').map((key) => ({ value: key, label: SUBJECT_LABELS[key] }))
  const tierLabels = draft.paperTierLabels || []

  return h('div', {
    className: cx('kp-settings-backdrop', entered ? 'kp-settings-backdrop-open' : ''),
    role: 'presentation',
    // Like other dialogs here, backdrop clicks never discard unsaved edits.
  },
  h('div', {
    id: 'kp-settings-drawer', ref: drawerRef, tabIndex: -1,
    className: cx('kp-settings-drawer', entered ? 'kp-settings-drawer-open' : ''),
    role: 'dialog', 'aria-modal': 'true', 'aria-label': '设置',
    onKeyDown: handleDrawerKeyDown,
  },
  h('div', { className: 'kp-settings-orb', 'aria-hidden': 'true' }),
  h('div', { className: 'kp-settings-head' },
    h('div', { className: 'kp-settings-head-top' },
      h('span', { className: 'kp-settings-eyebrow' }, h(Icon, { name: 'sparkles', size: 13 }), '偏好中心'),
      h('button', { type: 'button', className: 'kp-icon-btn kp-settings-close', onClick: () => requestClose(false), disabled: busy || importing || closing, 'aria-label': '关闭设置', title: '关闭 (Esc)' }, h(Icon, { name: 'close', size: 18 }))),
    h('div', { className: 'kp-settings-title-row' },
      h('div', null,
        h('h2', { className: 'kp-settings-hero-title' }, '设置'),
        h('p', { className: 'kp-settings-hero-sub' }, '把学习节奏调成适合自己家的样子。')),
      h('button', { type: 'button', className: 'kp-settings-reset', onClick: resetDefaults, 'aria-label': '恢复默认偏好', title: '恢复默认偏好（保存后生效）' }, h(Icon, { name: 'refresh', size: 13 }), '恢复默认'))),
  h('div', { className: 'kp-settings-nav-wrap' },
    h('nav', { className: 'kp-settings-nav', 'aria-label': '设置分组导航' },
      SETTINGS_SECTIONS.map((section) => h('button', {
        key: section.id, type: 'button',
        className: cx('kp-settings-nav-btn', activeSection === section.id ? 'kp-settings-nav-btn-active' : ''),
        'aria-current': activeSection === section.id ? 'true' : undefined,
        onClick: () => scrollToSection(section.id),
      }, section.label)))),
  h('div', { ref: bodyRef, className: 'kp-settings-body', onScroll: handleBodyScroll },
    localError ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, humanError(localError))) : null,
    h(SettingsSectionCard, { id: 'learning', meta: SETTINGS_SECTIONS[0], delay: 0, badge: '3 项开关', onRef: (node) => { sectionRefs.current.learning = node } },
      h('div', { className: 'kp-settings-locale-strip' },
        h('span', { className: 'kp-settings-locale-left' }, h(Icon, { name: 'clock', size: 14 }), '语言 / 时区'),
        h('span', { className: 'kp-settings-locale-value' }, '简体中文 · 跟随本机时区')),
      h('div', { className: 'kp-toggle-stack' },
        h(Toggle, { icon: 'check', tag: '录入流程', checked: draft.confirmBeforeImport, onChange: (value) => set({ confirmBeforeImport: value }), label: '导入前人工确认', desc: '关闭后「手动输入」可直接保存；「直接录入」始终直接保存；AI 识别的图片结果始终需要确认。' }),
        h(Toggle, { icon: 'sparkles', tag: 'AI 增强', checked: draft.enableSvgAnimation, onChange: (value) => set({ enableSvgAnimation: value }), label: 'SVG 分步动画讲解（可选增强）', desc: '默认关闭，避免 AI 演示误导；开启后也请结合原题核对。' }),
        h(Toggle, { icon: 'layers', tag: '实验室', checked: draft.enableGeoGebra, onChange: (value) => set({ enableGeoGebra: value }), label: 'GeoGebra 动态几何（预留）', desc: '当前版本仅保存偏好，后续演进接入。' })),
      ctx.role === 'parent' ? h('div', { className: 'kp-settings-review-link' },
        h('button', { type: 'button', className: 'kp-linkbtn', onClick: () => { if (typeof onOpenReviewSettings === 'function') onOpenReviewSettings() } }, '复习模块的每日题量与自主模式 → 去复习设置')) : null),
    h(SettingsSectionCard, { id: 'ai', meta: SETTINGS_SECTIONS[1], delay: 60, badge: 'KidPilot 专用', onRef: (node) => { sectionRefs.current.ai = node } },
      h('div', { className: 'kp-model-setting' },
        h('div', { className: 'kp-setting-row kp-model-row' },
          h('div', { className: 'kp-setting-row-icon' }, h(Icon, { name: 'sparkles', size: 17 })),
          h('div', { className: 'kp-setting-copy', title: '默认跟随 DSH 默认模型（agentDefaultModel）；在这里修改只作用于 KidPilot 自己发起的 AI 任务，不会改动 DSH 或其他插件' },
            h('div', { className: 'kp-setting-label-line' },
              h('strong', null, 'AI 模型'),
              h('span', { className: 'kp-setting-tag' }, 'KidPilot 专用'),
              aiModelBusy ? h('span', { className: 'kp-model-saving' }, '正在保存…') : null),
            h('span', null, aiModelState
              ? (aiEffective
                ? `生效：${aiEffective.selection.model} · ${AI_MODEL_SOURCE_LABELS[aiEffective.source] || aiEffective.source}`
                : '当前无可用模型，请先在 DSH 配置')
              : '默认跟随 DSH 默认模型，选择后立即生效')),
          h('div', { className: 'kp-model-row-control' },
            h(Select, {
              className: 'kp-model-select', ariaLabel: 'KidPilot AI 模型', disabled: aiModelBusy || !aiModelState,
              value: aiSelectedValue, options: aiOptions,
              onChange: (value) => { if (value !== aiSelectedValue) void saveAiModel(value) },
            }))),
        aiModelError ? h('div', { className: 'kp-inline-error', role: 'alert' }, h(Icon, { name: 'alert', size: 15 }), h('span', null, humanError(aiModelError))) : null,
        h('p', { className: 'kp-model-tip', title: '修改不会写入 cordis.patch.yml，也不会影响其他插件。纯文字模型可生成 Word，但会跳过看图验收并在核对说明中提醒家长人工复核。' }, '仅作用于 KidPilot 的 AI 任务；试卷看图验收建议选择支持图像输入的模型。')),
      h('div', { className: 'kp-model-setting' },
        h('div', { className: 'kp-setting-row kp-model-row' },
          h('div', { className: 'kp-setting-row-icon' }, h(Icon, { name: 'layers', size: 17 })),
          h('div', { className: 'kp-setting-copy', title: '录入错题后自动关联教材知识点所用的决策模型 ID；只按输入 token 计费，不生成文本。' },
            h('div', { className: 'kp-setting-label-line' },
              h('strong', null, '决策模型'),
              h('span', { className: 'kp-setting-tag' }, '错题知识点自动关联')),
            h('span', null, `现用：${decisionModelValue}`)),
          h('div', { className: 'kp-model-row-control' },
            h('input', {
              type: 'text', className: 'kp-input', 'aria-label': '错题知识点关联决策模型',
              value: draft.decisionModelName || '', maxLength: 120,
              placeholder: 'gemini-decision-2',
              onChange: (event) => set({ decisionModelName: String(event && event.target ? event.target.value : '') }),
            }))),
        h('p', { className: 'kp-model-tip' }, '填写所接 System One 服务支持的模型 ID，例如 gemini-decision-2 或 gemini-decision-1。')),
      h('div', { className: 'kp-model-setting' },
        h(ThresholdControl, {
          label: '知识点关联置信度',
          ariaLabel: '知识点自动关联置信度',
          value: decisionConfidencePct,
          min: 0,
          max: 100,
          lowLabel: '0% · 更容易自动关联',
          highLabel: '100% · 更保守',
          hint: '低于该置信度时不自动写入知识点；默认 50%。',
          presets: [{ label: '宽松 50%', value: 50 }, { label: '标准 60%', value: 60 }, { label: '严格 70%', value: 70 }],
          onChange: (value) => set({ decisionTopicMinConfidence: Math.max(0, Math.min(1, value / 100)) }),
        })),
      h('div', { className: 'kp-model-setting' },
        h('div', { className: 'kp-setting-row kp-model-row' },
          h('div', { className: 'kp-setting-row-icon' }, h(Icon, { name: 'clock', size: 17 })),
          h('div', { className: 'kp-setting-copy', title: '单次 AI 排版、举一反三、知识点判断等任务的最长运行时间；到点自动停止并保留工作区已生成文件' },
            h('div', { className: 'kp-setting-label-line' },
              h('strong', null, 'AI 单次运行上限'),
              h('span', { className: 'kp-setting-tag' }, '默认 60 分钟')),
            h('span', null, `${aiRunTimeoutLabel} · 超时自动停止，已生成文件保留`)),
          h('div', { className: 'kp-model-row-control kp-timeout-control' },
            h('input', {
              type: 'number', className: 'kp-input kp-timeout-input', min: 0, max: 1440, step: 5,
              value: String(aiRunTimeoutMinutes), 'aria-label': 'AI 单次运行上限（分钟）',
              onChange: (e) => {
                const minutes = Number(e.target.value)
                if (!Number.isFinite(minutes)) return
                set({ aiRunTimeoutMs: Math.max(0, Math.min(1440, Math.round(minutes))) * 60_000 })
              },
            }),
            h('span', { className: 'kp-timeout-unit' }, '分钟'))),
        h('p', { className: 'kp-model-tip' }, '填 0 表示不自动停止；修改后对之后开始的 AI 任务生效。'))),
    h(SettingsSectionCard, { id: 'notebooks', meta: SETTINGS_SECTIONS[2], delay: 120, badge: `${notebooks.length} 个`, onRef: (node) => { sectionRefs.current.notebooks = node } },
      notebooks.length
        ? h('div', { className: 'kp-notebook-grid' }, notebooks.map((notebook, index) => h('div', { key: notebook.id, className: cx('kp-notebook-tile', `kp-notebook-tile-${index % 4}`) },
          h('span', { className: 'kp-notebook-tile-icon' }, h(Icon, { name: 'book', size: 15 })),
          h('span', { className: 'kp-notebook-tile-copy' }, h('strong', null, notebook.name), h('small', null, notebook.stage)))))
        : h('p', { className: 'kp-settings-soft-note' }, '还没有错题集，先创建一个吧。'),
      h('div', { className: 'kp-notebook-create' },
        h('div', { className: 'kp-notebook-create-head' },
          h('span', { className: 'kp-label' }, '新建错题集'),
          newNotebookName.trim() ? h('span', { className: 'kp-notebook-preview-pill' }, `预览：${newNotebookName.trim()}`) : null),
        h('div', { className: 'kp-notebook-create-fields' },
          h('input', { className: 'kp-input kp-notebook-name-input', value: newNotebookName, 'aria-label': '新错题集名称', onChange: (e) => setNewNotebookName(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!notebookBusy) void createNotebook() } }, placeholder: '名称，如英语（回车快速创建）' }),
          h(Select, { className: 'kp-notebook-subject-select', value: newNotebookSubject, ariaLabel: '错题集学科', onChange: setNewNotebookSubject, options: subjectOptions })),
        h('button', { type: 'button', className: cx('kp-btn', 'kp-notebook-create-btn', newNotebookName.trim() ? 'kp-notebook-create-btn-ready' : ''), disabled: notebookBusy, onClick: () => void createNotebook() }, h(Icon, { name: 'plus', size: 14 }), notebookBusy ? '创建中…' : '新建错题集'))),
    h(SettingsSectionCard, { id: 'rules', meta: SETTINGS_SECTIONS[3], delay: 180, onRef: (node) => { sectionRefs.current.rules = node } },
      h('div', { className: 'kp-threshold-stack' },
        h(ThresholdControl, { label: '题目判重相似度阈值', ariaLabel: '题目判重相似度阈值', value: dedupPct, min: 50, max: 100, lowLabel: '50% · 宽松合并', highLabel: '100% · 严格判重', hint: dedupHint, presets: [{ label: '宽松 80%', value: 80 }, { label: '标准 90%', value: 90 }, { label: '严格 96%', value: 96 }], onChange: (value) => set({ dedupThreshold: value / 100 }) }),
        h(ThresholdControl, { label: '掌握判定阈值', ariaLabel: '掌握判定阈值', value: masteryPct, min: 30, max: 95, lowLabel: '30% · 轻快推进', highLabel: '95% · 熟练巩固', hint: masteryHint, presets: [{ label: '基础 50%', value: 50 }, { label: '稳健 70%', value: 70 }, { label: '熟练 85%', value: 85 }], onChange: (value) => set({ masteryThreshold: value }) })),
      h('div', { className: 'kp-tier-editor' },
        h('div', { className: 'kp-tier-editor-head' },
          h('span', { className: 'kp-label' }, '难度分组标签'),
          h('span', { className: 'kp-tier-count' }, `${tierLabels.length}/10`)),
        h('div', { className: 'kp-tier-tags' },
          tierLabels.map((label, index) => h('span', { key: `${label}-${index}`, className: cx('kp-tier-chip', `kp-tier-chip-${index % 3}`) },
            h('span', null, label),
            h('button', { type: 'button', 'aria-label': `移除难度标签 ${label}`, title: tierLabels.length <= 1 ? '至少保留一个标签' : `移除 ${label}`, disabled: tierLabels.length <= 1, onClick: () => removeTierLabel(index) }, h(Icon, { name: 'close', size: 11 })))),
          h('input', {
            className: 'kp-tier-input', value: tierInput, maxLength: 30, 'aria-label': '难度分组标签',
            placeholder: tierLabels.length >= 10 ? '已达 10 个上限' : '添加标签，回车确认…',
            disabled: tierLabels.length >= 10,
            onChange: (e) => handleTierInputChange(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter') { e.preventDefault(); if (addTierLabels(tierInput)) setTierInput('') }
              else if (e.key === 'Backspace' && tierInput === '' && tierLabels.length > 1) removeTierLabel(tierLabels.length - 1)
            },
          })),
        h('p', { className: 'kp-tier-tip' }, '输入逗号可连续添加 · 支持 1–10 个标签，每个不超过 30 字'))),
    h(SettingsSectionCard, { id: 'data', meta: SETTINGS_SECTIONS[4], delay: 240, badge: '本地优先', onRef: (node) => { sectionRefs.current.data = node } },
      h('div', { className: 'kp-privacy-panel' },
        h('span', { className: 'kp-privacy-panel-icon' }, h(Icon, { name: 'shield', size: 17 })),
        h('p', { className: 'kp-privacy-text' }, '本地保存题目与学习记录；调用外部 OCR / 大模型时，对应题目图片或文字会发送至已配置的服务端点。上传前请裁剪姓名与学校信息。密钥只通过凭据存储提供，不会出现在本页面或备份里。')),
      h('div', { className: 'kp-backup-grid' },
        h('button', { type: 'button', className: 'kp-backup-card', disabled: backupBusy || importing, onClick: () => void exportBackup() },
          h('span', { className: 'kp-backup-card-icon' }, h(Icon, { name: 'download', size: 17 })),
          h('span', { className: 'kp-backup-card-copy' },
            h('strong', null, backupBusy ? '正在导出…' : '导出完整 JSON 备份'),
            h('small', null, '留存当前题库与学习记录')),
          h('span', { className: 'kp-backup-card-arrow' }, h(Icon, { name: 'arrowRight', size: 15 }))),
        h('label', { className: cx('kp-backup-card', 'kp-backup-card-label', importing || backupBusy ? 'kp-btn-disabled' : ''), tabIndex: importing || backupBusy ? -1 : 0, onKeyDown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.currentTarget && e.currentTarget.querySelector) { e.preventDefault(); const input = e.currentTarget.querySelector('input'); if (input) input.click() } } },
          h('span', { className: 'kp-backup-card-icon' }, h(Icon, { name: 'upload', size: 17 })),
          h('span', { className: 'kp-backup-card-copy' },
            h('strong', null, importing ? '正在导入…' : '导入 JSON 备份'),
            h('small', null, '校验版本后恢复完整数据')),
          h('span', { className: 'kp-backup-card-arrow' }, h(Icon, { name: 'arrowRight', size: 15 })),
          h('input', { type: 'file', accept: 'application/json,.json', className: 'kp-hidden-file', disabled: importing, onChange: (e) => { void importBackup(e.target.files); e.target.value = '' } }))),
      h('div', { className: 'kp-settings-warning' }, h(Icon, { name: 'lock', size: 14 }), h('span', null, '导入备份会先校验格式版本与字段，再整体替换本地数据；建议先导出一份当前备份。')))),
  confirmDiscard ? h('div', { className: 'kp-discard-bar', role: 'alert' },
    h('span', { className: 'kp-discard-icon' }, h(Icon, { name: 'alert', size: 16 })),
    h('div', { className: 'kp-discard-copy' }, h('strong', null, '还有未保存的更改'), h('span', null, '现在离开将放弃本次调整。')),
    h('div', { className: 'kp-discard-actions' },
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm', onClick: () => setConfirmDiscard(false) }, '继续编辑'),
      h('button', { type: 'button', className: 'kp-btn kp-btn-sm kp-btn-danger', onClick: () => requestClose(true) }, '放弃修改'))) : null,
  h('div', { className: 'kp-settings-footer' },
    h('div', { className: cx('kp-settings-save-status', dirtyCount > 0 ? 'kp-settings-save-status-dirty' : '') },
      h('span', { className: 'kp-settings-status-dot' }),
      h('span', null, busy ? '正在保存更改…' : dirtyCount > 0 ? `${dirtyCount} 项偏好待保存` : '所有偏好已同步')),
    h('div', { className: 'kp-settings-footer-actions' },
      h('button', { type: 'button', className: 'kp-btn kp-settings-cancel-btn', disabled: busy || importing || closing, onClick: () => requestClose(false) }, '取消'),
      h('button', { type: 'button', className: cx('kp-btn', 'kp-btn-primary', 'kp-settings-save-btn', dirtyCount > 0 ? 'kp-settings-save-btn-dirty' : ''), disabled: busy || importing || closing, onClick: () => void save() },
        busy ? h('span', { className: 'kp-settings-spinner', 'aria-hidden': 'true' }) : h(Icon, { name: 'check', size: 15 }),
        busy ? '保存中…' : '保存设置')))))
}

/* --------------------------------- App shell ------------------------------- */

let fallbackWorkbenchStore = null
function getWorkbenchStore(store) {
  if (store) return store
  if (!fallbackWorkbenchStore) fallbackWorkbenchStore = createWorkbenchStore()
  return fallbackWorkbenchStore
}

function KidPilotApp(props) {
  const workbenchStore = getWorkbenchStore(props.workbenchStore)
  const { view, examId, detailId, detailBack, notebookJump, aiTask, aiHubOpen } = useStoreState(workbenchStore)
  const [role, setRole] = useState(readStoredRole)
  const [prefs, setPrefs] = useState(DEFAULT_PREFS)
  const [overview, setOverview] = useState(null)
  const [toast, setToast] = useState(null)
  const [error, setError] = useState(null)
  const [dataVersion, setDataVersion] = useState(0)
  const [modal, setModal] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reviewSettingsSignal, setReviewSettingsSignal] = useState(0)
  const tutorStartingRef = useRef(false)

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

  // Count one login per local day for the review execution heatmap.
  useEffect(() => {
    api('POST', `/review/activity?role=${role}`, { kind: 'login' })
      .then((result) => { if (result && result.recorded) setDataVersion((value) => value + 1) })
      .catch(() => { /* heatmap tracking is best-effort */ })
  }, [])

  // Returning to KidPilot after a full page reload: bring an in-flight AI run back
  // as the collapsed top-right progress indicator instead of silently losing sight of it.
  useEffect(() => {
    if (workbenchStore.getState().aiTask) return undefined
    let alive = true
    api('GET', '/ai/runs?limit=10')
      .then((data) => {
        if (!alive || workbenchStore.getState().aiTask) return
        const active = (data.items || []).find((run) => run && (run.status === 'queued' || run.status === 'running'))
        if (!active) return
        workbenchStore.openAiTask(active)
        workbenchStore.collapseAiTask()
      })
      .catch(() => { /* restoring the dock is best-effort */ })
    return () => { alive = false }
  }, [workbenchStore])

  const scrollTop = () => {
    if (typeof document !== 'undefined') {
      const shell = document.querySelector('.kp-shell')
      if (shell && typeof shell.scrollTo === 'function') shell.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  const navigate = useCallback((next) => {
    setError(null)
    workbenchStore.navigate(next)
    scrollTop()
  }, [workbenchStore])

  const openDetail = useCallback((id, from) => {
    setError(null)
    workbenchStore.openDetail(id, from)
    scrollTop()
  }, [workbenchStore])

  const openExam = useCallback((id) => {
    setError(null)
    workbenchStore.openExam(id)
    scrollTop()
  }, [workbenchStore])

  const goNotebookWith = useCallback((filter) => {
    setError(null)
    workbenchStore.goNotebookWith(filter)
    scrollTop()
  }, [workbenchStore])

  const openTutor = useCallback(async (item) => {
    if (tutorStartingRef.current || !item) return
    const mistakeId = String(item.mistakeId || item.id || '')
    if (!mistakeId) return
    tutorStartingRef.current = true
    try {
      await startOrResumeTutor({ ai: { openRun: workbenchStore.openAiTask }, refreshDshSessions: props.refreshDshSessions || null }, { id: mistakeId })
      refreshOverview()
    } catch (err) {
      reportError(err)
    } finally {
      tutorStartingRef.current = false
    }
  }, [workbenchStore, props.refreshDshSessions, reportError, refreshOverview])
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

  const openReviewSettingsFromGlobal = useCallback(() => {
    setSettingsOpen(false)
    if (workbenchStore.getState().view !== 'review') navigate('review')
    setTimeout(() => setReviewSettingsSignal((value) => value + 1), 440)
  }, [navigate, workbenchStore])

  const ai = {
    openRun: workbenchStore.openAiTask,
    collapse: workbenchStore.collapseAiTask,
    expand: workbenchStore.expandAiTask,
    updateRun: workbenchStore.updateAiTaskRun,
    dismiss: workbenchStore.dismissAiTask,
  }
  const finishAiTask = useCallback((run) => {
    workbenchStore.dismissAiTask(run)
    refreshAll()
  }, [workbenchStore, refreshAll])
  const aiDrawerOpen = Boolean(aiHubOpen || (aiTask && !aiTask.collapsed))

  const ctx = {
    role, prefs, overview, dataVersion, reviewSettingsSignal,
    showToast, reportError, refreshAll, refreshOverview, reloadPrefs,
    navigate, openDetail, openExam, goNotebookWith, openTutor, openVariant,
    ai, openAiTask: workbenchStore.openAiTask, refreshDshSessions: props.refreshDshSessions || null,
  }

  let body
  if (view === 'notebook') body = h(NotebookView, { ctx, jumpFilter: notebookJump })
  else if (view === 'detail') body = h(DetailView, { ctx, mistakeId: detailId, backTarget: detailBack })
  else if (view === 'review') body = h(ReviewView, { ctx })
  else if (view === 'tags') body = h(TagsView, { ctx })
  else if (view === 'stats') body = h(StatsView, { ctx })
  else if (view === 'exams') body = h(ExamsView, { ctx, examId, setExamId: workbenchStore.setExamId })
  else body = null

  return h('div', { className: 'kp-root' },
    h(Topbar, { view, overview, role, onNavigate: navigate, onToggleRole: toggleRole, onOpenSettings: () => setSettingsOpen(true), settingsOpen, aiTask, aiDrawerOpen, onOpenAiHub: workbenchStore.openAiHub, onExpandAiTask: workbenchStore.expandAiTask }),
    h('main', { className: 'kp-shell' },
      h('div', { className: cx('kp-shell-inner', view === 'review' ? 'kp-shell-review' : '') },
        h(Banner, { error, notice: null, onDismiss: () => setError(null) }),
        // Keep the intake workbench mounted while navigating inside KidPilot; the
        // workbenchStore also keeps its state alive when DSH unmounts the whole panel.
        h('div', { className: 'kp-intake-host', hidden: view !== 'intake' }, h(IntakeView, { ctx, active: view === 'intake', store: workbenchStore })),
        body)),
    toast ? h('div', { className: 'kp-toast', role: 'status' }, h(Icon, { name: 'check', size: 16 }), h('span', null, toast)) : null,
    settingsOpen ? h(DrawerPortal, null, h(SettingsDrawer, { ctx, prefs, onClose: () => setSettingsOpen(false), onOpenReviewSettings: openReviewSettingsFromGlobal, onSaved: (saved) => { setPrefs(saved); refreshAll() } })) : null,
    modal && modal.type === 'variant' ? h(VariantDrawer, { ctx, item: modal.item, onClose: closeActionModal }) : null,
    aiHubOpen ? h(AgentHubDrawer, {
      onClose: workbenchStore.closeAiHub, onOpenRun: workbenchStore.openAiTask,
      currentRun: aiTask ? aiTask.initialRun : null,
    }) : null,
    aiTask ? h(AiRunDrawer, {
      key: aiTask.runId, ctx, runId: aiTask.runId, initialRun: aiTask.initialRun, initialConversation: aiTask.conversation, collapsed: aiTask.collapsed,
      onCollapse: workbenchStore.collapseAiTask,
      onDismiss: finishAiTask,
      onRunChange: workbenchStore.updateAiTaskRun,
      onOpenHub: workbenchStore.openAiHub,
    }) : null)
}

const STYLES = `
.kp-root {
  --kp-bg: #F4F6FA; --kp-card: #FFFFFF; --kp-ink: #1F2937; --kp-muted: #64748B; --kp-faint: #94A3B8;
  --kp-border: #E5E9F0; --kp-primary: #3B5BDB; --kp-primary-hover: #2F4BC0; --kp-primary-soft: #EEF2FF;
  --kp-green: #16A34A; --kp-green-soft: #F0FDF4; --kp-amber: #D97706; --kp-amber-soft: #FFFBEB;
  --kp-indigo: #4F46E5; --kp-indigo-soft: #EEF2FF; --kp-red: #E11D48; --kp-red-soft: #FEF2F2;
  --kp-shadow: 0 1px 2px rgba(15, 23, 42, .04), 0 8px 24px rgba(15, 23, 42, .04);
  position: relative; height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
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
.kp-label-hint { margin-left: 6px; font-size: 11px; font-weight: 500; color: var(--kp-muted); }
.kp-label-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.kp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid #D7DEE9; background: #fff; color: #334155; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; line-height: 1.3; cursor: pointer; transition: background .15s, border-color .15s, box-shadow .15s, transform .1s; white-space: nowrap; text-decoration: none; }
.kp-root a.kp-btn, .kp-settings-drawer a.kp-btn, .kp-ai-drawer a.kp-btn, .kp-root a.kp-btn:visited, .kp-ai-drawer a.kp-btn:visited { color: #334155 !important; text-decoration: none !important; }
.kp-root a.kp-btn:hover, .kp-ai-drawer a.kp-btn:hover { color: #1F2937 !important; text-decoration: none !important; }
.kp-btn:hover:not(:disabled) { background: #F8FAFC; border-color: #C7D2E3; }
.kp-btn:active:not(:disabled) { transform: translateY(1px); }
.kp-btn:disabled, .kp-btn-disabled { opacity: .55; cursor: not-allowed; pointer-events: none; }
.kp-btn-primary { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; box-shadow: 0 5px 14px rgba(59, 91, 219, .2); }
.kp-root a.kp-btn-primary, .kp-root a.kp-btn-primary:visited, .kp-ai-drawer a.kp-btn-primary, .kp-ai-drawer a.kp-btn-primary:visited, .kp-btn-primary, .kp-btn-primary:hover:not(:disabled), .kp-root a.kp-btn-primary:hover, .kp-ai-drawer a.kp-btn-primary:hover { color: #fff !important; text-decoration: none; }
.kp-btn-primary:hover:not(:disabled) { background: var(--kp-primary-hover); border-color: var(--kp-primary-hover); }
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
.kp-segmented-btn { border: 0; background: transparent; padding: 7px 14px; border-radius: 8px; color: #475569; cursor: pointer; font-size: 13px; font-weight: 600; white-space: nowrap; }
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
.kp-chip-custom-add { border-style: dashed; color: #64748B; }
.kp-chip-custom { border-style: dashed; }
.kp-type-tags .kp-type-custom-input { width: 132px; max-width: 100%; border-radius: 999px; padding: 4px 11px; font-size: 12px; line-height: 1.5; border: 1px solid #BFCBFF; background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; outline: none; box-shadow: 0 0 0 3px rgba(59, 91, 219, .1); }
.kp-type-tags .kp-type-custom-input::placeholder { color: #7C8AA5; font-weight: 500; }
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
.kp-rich-md { white-space: normal; display: inline; }
.kp-rich-md > :first-child { margin-top: 0; }
.kp-rich-md > :last-child { margin-bottom: 0; }
.kp-rich-md p { margin: 0 0 8px; }
.kp-rich-md h1, .kp-rich-md h2, .kp-rich-md h3, .kp-rich-md h4, .kp-rich-md h5, .kp-rich-md h6 { margin: 10px 0 6px; line-height: 1.35; font-weight: 700; color: #1E293B; }
.kp-rich-md h1 { font-size: 1.3em; }
.kp-rich-md h2 { font-size: 1.18em; }
.kp-rich-md h3 { font-size: 1.08em; }
.kp-rich-md ul, .kp-rich-md ol { margin: 4px 0 8px; padding-left: 1.5em; }
.kp-rich-md li { margin: 2px 0; }
.kp-rich-md li > p { margin: 0; }
.kp-rich-md blockquote { margin: 6px 0; padding: 4px 10px; border-left: 3px solid #CBD5E1; color: #475569; background: #F8FAFC; border-radius: 0 8px 8px 0; }
.kp-rich-md blockquote > :first-child { margin-top: 0; }
.kp-rich-md blockquote > :last-child { margin-bottom: 0; }
.kp-rich-md pre { margin: 6px 0; padding: 10px 12px; background: #0F172A; color: #E2E8F0; border-radius: 10px; overflow-x: auto; font-size: 12.5px; line-height: 1.6; }
.kp-rich-md pre code { background: transparent; padding: 0; color: inherit; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: inherit; }
.kp-rich-md :not(pre) > code { background: #F1F5F9; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.kp-rich-md table { border-collapse: collapse; margin: 6px 0; font-size: 12.5px; max-width: 100%; }
.kp-rich-md th, .kp-rich-md td { border: 1px solid #E2E8F0; padding: 4px 8px; text-align: left; }
.kp-rich-md th { background: #F8FAFC; font-weight: 700; }
.kp-rich-md hr { border: 0; border-top: 1px solid #E2E8F0; margin: 8px 0; }
.kp-rich-md a.kp-rich-link { color: var(--kp-primary); text-decoration: underline; text-underline-offset: 2px; }
.kp-rich-md .kp-figure-chip { vertical-align: baseline; }
.kp-math { display: inline-block; max-width: 100%; vertical-align: middle; }
.kp-math .katex { font-size: 1.08em; }
.kp-math-display { display: block; margin: 8px 0; text-align: center; overflow-x: auto; overflow-y: hidden; }
.kp-math-display .katex-display { margin: 0; }
.kp-math-plain { display: inline; font-family: "Cambria Math", "STIX Two Math", Georgia, serif; color: #263B8F; background: #F4F6FF; border-radius: 4px; padding: 0 3px; }
.kp-math-error { color: #B91C1C; background: #FEF2F2; border-radius: 4px; padding: 0 4px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.kp-inline-code { background: #F1F5F9; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.kp-figure-chip { display: inline-flex; align-items: center; padding: 1px 8px; margin: 0 2px; border-radius: 999px; background: #EEF2FF; color: #3B5BDB; border: 1px solid #D7E0FF; font-size: 11px; font-weight: 700; line-height: 1.6; vertical-align: 1px; }
.kp-rich-img { display: inline-block; max-width: 100%; max-height: 200px; margin: 3px 4px; vertical-align: middle; border-radius: 6px; border: 1px solid var(--kp-border); background: #fff; object-fit: contain; }
.kp-rich-img[title] { cursor: zoom-in; }
.kp-rich-img[role="button"] { cursor: zoom-in; }
.kp-rich-img[role="button"]:focus-visible { outline: 2px solid var(--kp-primary); outline-offset: 2px; }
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
.kp-modal-head { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 20px 12px; border-bottom: 1px solid #EEF1F6; }
.kp-modal-title { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -.01em; }
.kp-modal-sub { margin: 4px 0 0; font-size: 12px; color: var(--kp-muted); }
.kp-modal-body { padding: 16px 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
.kp-modal-footer { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px 16px; border-top: 1px solid #EEF1F6; background: #FBFCFE; }
.kp-modal-actions-right { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding-top: 2px; }
.kp-import-modal { width: min(1280px, 100%); height: min(90vh, 880px); max-height: 92vh; }
.kp-import-modal .kp-modal-body { flex: 1; min-height: 0; padding: 0; overflow: hidden; gap: 0; }
.kp-import-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); flex: 1; height: 100%; min-height: 0; }
.kp-import-viewer { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #1E293B; border-right: 1px solid #E2E8F0; }
.kp-import-viewer-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 9px 14px; background: #FBFCFE; border-bottom: 1px solid #EEF1F6; }
.kp-import-viewer-title { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
.kp-import-viewer-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; background: var(--kp-primary-soft); color: #2F4BC0; font-size: 11px; font-weight: 600; line-height: 1.6; }
.kp-import-viewer-tools { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.kp-import-viewer-tools .kp-btn.kp-btn-sm { padding: 4px 9px; font-size: 12px; }
.kp-import-zoom-label { min-width: 46px; text-align: center; font: 600 12.5px/1 system-ui, -apple-system, sans-serif; color: #1F2937; font-variant-numeric: tabular-nums; }
.kp-import-viewer-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; padding: 14px; background: #1E293B; touch-action: none; user-select: none; container-type: size; }
.kp-import-viewer-stage.is-panning { cursor: grabbing; }
.kp-import-viewer-img { display: block; max-width: 100%; max-height: 100%; width: auto; height: auto; min-width: 0; min-height: 0; flex: 0 0 auto; object-fit: contain; border-radius: 4px; background: #fff; box-shadow: 0 6px 26px rgba(0, 0, 0, .35); will-change: transform; user-select: none; -webkit-user-drag: none; }
.kp-import-loupe { position: absolute; z-index: 3; border-radius: 12px; border: 2px solid #fff; box-shadow: 0 10px 30px rgba(0, 0, 0, .45), 0 0 0 1px rgba(15, 23, 42, .25); background-color: #fff; background-repeat: no-repeat; pointer-events: none; overflow: hidden; }
.kp-import-viewer-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 20px; color: #94A3B8; font-size: 12.5px; line-height: 1.6; text-align: center; }
.kp-import-viewer-foot { flex: none; display: flex; flex-direction: column; gap: 6px; padding: 8px 14px 10px; background: #FBFCFE; border-top: 1px solid #EEF1F6; }
.kp-import-viewer-hint { font-size: 11.5px; line-height: 1.5; color: #64748B; }
.kp-import-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #fff; }
.kp-import-pane-head { flex: none; display: flex; flex-direction: column; gap: 8px; padding: 11px 16px 10px; border-bottom: 1px solid #EEF1F6; background: #fff; }
.kp-import-pane-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 16px 16px; display: flex; flex-direction: column; gap: 12px; }
.kp-import-tabs-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.kp-import-tabs { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; overflow-x: auto; padding: 2px 2px 3px; scrollbar-width: thin; }
.kp-import-tab { flex: none; display: inline-flex; align-items: center; gap: 3px; padding: 3px 5px 3px 8px; border-radius: 10px; border: 1px solid var(--kp-border); background: #fff; }
.kp-import-tab-active { background: var(--kp-primary-soft); border-color: #B9C6FF; box-shadow: 0 0 0 2px rgba(59, 91, 219, .08); }
.kp-import-tab-pending { background: #FFF7F8; border-color: #FECDD3; }
.kp-import-tab-selected { background: #FFF1F2; border-color: #FDA4AF; box-shadow: 0 0 0 2px rgba(225, 29, 72, .08); }
.kp-import-tab-label { padding: 2px 3px; font-size: 12.5px; font-weight: 600; color: #475569; white-space: nowrap; }
.kp-import-tab-label-active { color: #2F4BC0; font-weight: 800; }
.kp-import-add { flex: none; white-space: nowrap; }
.kp-import-batch-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 6px 8px; border: 1px solid var(--kp-border); border-radius: 9px; background: #FBFCFE; }
.kp-import-batch-count { font-size: 12px; font-weight: 600; color: #475569; font-variant-numeric: tabular-nums; }
.kp-import-batch-actions { margin-left: auto; }
@media (max-width: 900px) {
  .kp-import-modal { width: min(720px, 100%); height: min(92vh, 900px); }
  .kp-import-layout { grid-template-columns: 1fr; grid-template-rows: minmax(210px, 38vh) minmax(0, 1fr); }
  .kp-import-viewer { border-right: 0; border-bottom: 1px solid #E2E8F0; }
  .kp-import-viewer-stage { padding: 10px; }
}
.kp-stem-preview-body { font-size: 14px; line-height: 1.75; color: #1F2937; min-height: 22px; }
.kp-stem-preview-box { border: 1px solid var(--kp-border); border-radius: 10px; background: #FBFCFE; padding: 10px 12px; min-height: 104px; overflow-wrap: anywhere; }
.kp-lightbox-backdrop { position: fixed; inset: 0; z-index: 300; background: rgba(15, 23, 42, .86); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 24px; }
.kp-lightbox { position: relative; width: min(92vw, 1400px); height: 90vh; border-radius: 16px; overflow: hidden; background: #1E293B; box-shadow: 0 24px 64px rgba(15, 23, 42, .45); outline: none; }
.kp-lightbox-stage { position: absolute; inset: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; touch-action: none; user-select: none; container-type: size; }
.kp-lightbox-img { display: block; max-width: 100%; max-height: 100%; width: auto; height: auto; min-width: 0; min-height: 0; flex: 0 0 auto; object-fit: contain; will-change: transform; user-select: none; box-shadow: 0 4px 24px rgba(0, 0, 0, .35); background: #fff; }
.kp-lightbox-toolbar { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 2; display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 12px; background: rgba(255, 255, 255, .96); color: #1F2937; box-shadow: 0 8px 24px rgba(15, 23, 42, .28); border: 1px solid #E5E9F0; white-space: nowrap; max-width: calc(100% - 32px); }
.kp-lightbox-toolbar .kp-btn.kp-btn-sm { background: #fff; color: #1F2937; border: 1px solid #E5E9F0; box-shadow: none; }
.kp-lightbox-toolbar .kp-btn.kp-btn-sm:hover:not(:disabled) { background: #EEF2FF; color: #2F4BC0; border-color: #C7D2FE; }
.kp-lightbox-zoom-label { min-width: 52px; text-align: center; font: 600 13px/1 system-ui, -apple-system, sans-serif; color: #1F2937; font-variant-numeric: tabular-nums; }
.kp-lightbox-close { position: absolute; top: 16px; right: 16px; z-index: 2; height: 34px; padding: 0 14px; border-radius: 999px; border: 1px solid #E5E9F0; background: rgba(255, 255, 255, .96); color: #1F2937; font-size: 13px; font-weight: 600; cursor: pointer; box-shadow: 0 8px 24px rgba(15, 23, 42, .28); }
.kp-lightbox-close:hover { color: #2F4BC0; background: #fff; }
.kp-lightbox button:focus-visible { outline: 2px solid #3B5BDB; outline-offset: 2px; }
.kp-lightbox-hint { position: absolute; top: 16px; left: 16px; z-index: 2; padding: 6px 12px; border-radius: 999px; background: rgba(255, 255, 255, .92); color: #475569; font-size: 12px; line-height: 1.5; pointer-events: none; white-space: nowrap; border: 1px solid rgba(15, 23, 42, .1); }
@media (max-width: 640px) {
  .kp-lightbox-backdrop { padding: 0; }
  .kp-lightbox { width: 100vw; height: 100dvh; border-radius: 0; }
  .kp-lightbox-toolbar { bottom: 14px; max-width: calc(100vw - 24px); gap: 4px; overflow-x: auto; }
  .kp-lightbox-toolbar .kp-btn.kp-btn-sm { padding: 7px 10px; font-size: 12px; }
  .kp-lightbox-hint { display: none; }
  .kp-lightbox-close { top: 12px; right: 12px; height: 38px; }
}
.kp-preview-note { display: flex; align-items: flex-start; gap: 5px; font-size: 11px; color: var(--kp-muted); line-height: 1.5; }
.kp-preview-note svg { flex: none; margin-top: 2px; }
.kp-icon-btn-danger { color: var(--kp-red); background: var(--kp-red-soft); }
.kp-delete-confirm { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid #FECDD3; border-radius: 9px; background: #FFF7F8; }
.kp-delete-confirm-text { font-size: 11.5px; line-height: 1.5; color: #9F1239; }
.kp-import-image-strip { display: flex; gap: 5px; overflow-x: auto; padding-bottom: 2px; }
.kp-import-image-thumb { flex: none; width: 52px; border: 1px solid var(--kp-border); border-radius: 8px; background: #fff; padding: 3px; display: flex; flex-direction: column; align-items: center; gap: 2px; cursor: pointer; }
.kp-import-image-thumb img { width: 100%; height: 38px; object-fit: cover; border-radius: 5px; display: block; }
.kp-import-image-thumb span { font-size: 9.5px; color: var(--kp-muted); }
.kp-import-image-thumb-active { border-color: #93A7F5; box-shadow: 0 0 0 2px rgba(59, 91, 219, .1); }
.kp-input-sm { padding: 5px 7px; font-size: 11.5px; }
.kp-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #475569; cursor: pointer; }
.kp-check input { accent-color: var(--kp-primary); }
.kp-check-lg { font-size: 13px; font-weight: 600; }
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
.kp-sort-toggle { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; height: 34px; padding: 0 11px; border: 1px solid #DCE3EC; border-radius: 9px; background: #fff; color: #334155; font-size: 12.5px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.kp-sort-toggle:hover { border-color: #93A7F5; color: var(--kp-primary); background: #F8FAFF; }
.kp-tier-row { flex: 1 0 100%; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-left: 0; padding-top: 2px; }
.kp-tier-row .kp-mini-label { margin: 0; }
.kp-filter-clear { margin-left: auto; }
.kp-mistake-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
.kp-mistake-card { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 8px; min-height: 176px; padding: 13px 15px 11px 18px; background: var(--kp-card); border: 1px solid var(--kp-border); border-radius: 14px; box-shadow: 0 2px 8px rgba(15, 23, 42, .035); cursor: pointer; transition: transform .15s, box-shadow .15s, border-color .15s; }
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
.kp-mistake-stem { flex: none; font-size: 13.5px; font-weight: 500; line-height: 1.6; color: #263247; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.kp-mistake-stem.kp-mistake-stem-compact { -webkit-line-clamp: 2; }
.kp-mistake-stem .kp-rich-md p { margin: 0; }
.kp-mistake-stem .katex-display { display: inline-block; margin: 0; vertical-align: middle; }
.kp-mistake-thumbs { display: flex; flex: none; gap: 8px; height: 54px; }
.kp-mistake-thumb { position: relative; flex: 1 1 0; min-width: 0; height: 54px; display: flex; align-items: center; justify-content: center; border: 1px solid #EDF2F7; border-radius: 8px; background: #F8FAFC; overflow: hidden; }
.kp-mistake-thumb img { display: block; width: 100%; height: 100%; object-fit: contain; }
.kp-mistake-thumb-more { position: absolute; right: 6px; bottom: 6px; padding: 1px 7px; border-radius: 999px; background: rgba(15, 23, 42, .68); color: #fff; font-size: 11px; font-weight: 600; line-height: 1.5; }
.kp-mistake-badges { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: auto; padding-top: 2px; }
.kp-mistake-bottom { display: flex; flex-direction: column; flex: none; gap: 6px; }
.kp-mistake-tags { flex-wrap: wrap; }
.kp-mistake-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 7px; border-top: 1px solid #F1F5F9; }
.kp-mistake-foot-right { display: inline-flex; align-items: center; gap: 8px; }
.kp-variant-count { color: var(--kp-primary); font-weight: 600; }
.kp-checkbox { width: 15px; height: 15px; accent-color: var(--kp-primary); cursor: pointer; }
.kp-status-dot { width: 7px; height: 7px; border-radius: 50%; background: #D97706; }
.kp-status-mastered .kp-status-dot { background: #16A34A; }
.kp-status-reviewing .kp-status-dot { background: #4F46E5; }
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
.kp-detail-viewer { margin: 12px 0; }
.kp-detail-viewer .kp-import-viewer { height: min(560px, 68vh); min-height: 360px; border: 1px solid var(--kp-border); border-radius: 11px; overflow: hidden; border-right: 1px solid var(--kp-border); }
.kp-detail-edit-image { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.kp-detail-edit-thumb { display: block; max-width: 160px; max-height: 110px; border: 1px solid var(--kp-border); border-radius: 8px; object-fit: contain; background: #fff; }
.kp-info-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.kp-info-value { margin-top: 2px; font-size: 13px; font-weight: 600; color: #334155; }
.kp-info-tags { margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--kp-border); display: flex; flex-direction: column; gap: 8px; }
.kp-tags-label { display: inline-flex; align-items: center; gap: 5px; }
.kp-tag-add-row-tight { margin-bottom: 0; }
.kp-tag-hash { background: #EFF6FF; color: #1D4ED8; }
.kp-tag-topic { gap: 5px; }
.kp-tag-custom { background: #F5F3FF; color: #5B21B6; }
.kp-tag-canonical { background: var(--kp-primary-soft); color: #3346B5; }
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
.kp-kp-filter-row { display: flex; gap: 8px; flex-wrap: nowrap; align-items: center; }
.kp-kp-filter-row .kp-input:first-child { flex: 1 1 auto; min-width: 0; }
.kp-kp-filter-row .kp-select { flex: none; min-width: 100px; }
.kp-kp-filter-row .kp-dd { flex: 0 0 auto; width: 112px; }
.kp-kp-filter-row .kp-dd-trigger { padding: 7px 8px 7px 10px; font-size: 12.5px; }
.kp-kp-filter-row .kp-btn { flex: none; white-space: nowrap; }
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
.kp-dd-menu-up { top: auto; bottom: calc(100% + 6px); max-height: min(280px, 46vh); animation: kp-dd-in-up .12s ease-out; }
@keyframes kp-dd-in-up { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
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
.kp-variant-body { gap: 13px; }
.kp-variant-origin { background: #FAFBFD; border: 1px solid #E8EDF4; border-radius: 11px; padding: 11px 13px; }
.kp-variant-origin-stem { font-size: 13.5px; line-height: 1.65; margin: 4px 0 7px; }
.kp-variant-setup { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 14px; background: #fff; border: 1px solid #E6ECF5; box-shadow: 0 2px 8px rgba(15, 23, 42, .025); }
.kp-variant-setup .kp-hint { margin: 0; }
.kp-variant-stars-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-variant-star-btn { border: 1px solid #E2E8F0; background: #F8FAFC; color: #B6C0CF; border-radius: 9px; padding: 6px 10px; font-size: 13px; letter-spacing: 1px; line-height: 1; cursor: pointer; font-family: inherit; transition: background .15s, border-color .15s, color .15s; }
.kp-variant-star-btn:hover { border-color: #C7D4FF; color: #E0A100; }
.kp-variant-star-btn-active, .kp-variant-star-btn-active:hover { background: #FFF7E0; border-color: #F5C542; color: #D98E00; font-weight: 700; }
.kp-variant-setup-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.kp-variant-practice-head { display: flex; align-items: center; justify-content: flex-end; }
.kp-variant-stem-box { background: #fff; border: 1px solid #E8EDF4; border-radius: 11px; padding: 12px 13px; font-size: 14px; line-height: 1.75; display: flex; flex-direction: column; gap: 8px; }
.kp-variant-meta-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-variant-judge-row { display: flex; align-items: center; gap: 8px; }
.kp-variant-parent-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-variant-parent-row .kp-hint { margin: 0; }
.kp-variant-result-bar { display: flex; flex-direction: column; gap: 6px; padding: 11px 13px; border-radius: 11px; border: 1px solid #E8EDF4; background: #FAFBFD; }
.kp-variant-result-correct { background: #F0FDF4; border-color: #BBF7D0; }
.kp-variant-result-partial { background: #FFFBEB; border-color: #FDE68A; }
.kp-variant-result-wrong { background: #FEF2F2; border-color: #FECACA; }
.kp-variant-result-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.kp-variant-result-head strong { font-size: 13px; color: #1E293B; }
.kp-variant-result-reason { font-size: 12px; color: #475569; line-height: 1.55; word-break: break-word; }
.kp-variant-add-btn { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border-radius: 8px; border: 1px solid #D6DFFF; background: #F7F9FF; color: var(--kp-primary); font-size: 11.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
.kp-variant-add-btn:hover { background: #EEF2FF; border-color: #BFCBFF; }
.kp-variant-add-btn-active, .kp-variant-add-btn-active:hover { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; }
.kp-variant-list { display: flex; flex-direction: column; gap: 8px; }
.kp-variant-list-item { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid #E8EDF4; border-radius: 11px; background: #FAFBFD; }
.kp-variant-list-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-variant-list-points { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.kp-variant-list-points .kp-mini-label { margin: 0; }
.kp-variant-list-stem { font-size: 13.5px; line-height: 1.7; color: #263247; }
.kp-variant-list-actions { display: flex; justify-content: flex-end; }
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
.kp-exam-result-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; max-width: 820px; }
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
/* settings drawer */
.kp-settings-btn { position: relative; transition: background .2s, color .2s, transform .2s; }
.kp-settings-btn svg { transition: transform .38s cubic-bezier(.22, 1, .36, 1); }
.kp-settings-btn:hover { color: var(--kp-primary); background: var(--kp-primary-soft); }
.kp-settings-btn:hover svg { transform: rotate(38deg); }
.kp-settings-btn-open { background: var(--kp-primary-soft); color: var(--kp-primary); }
.kp-settings-btn-open svg { transform: rotate(90deg); }
.kp-settings-backdrop {
  position: fixed; inset: 0 !important; width: 100% !important; max-width: 100vw !important; height: 100% !important; max-height: none !important;
  z-index: 1200; overflow: hidden; display: flex; align-items: stretch; justify-content: flex-end; padding: 0 !important; margin: 0 !important;
  background: rgba(15, 23, 42, .28); backdrop-filter: blur(6px) saturate(115%); -webkit-backdrop-filter: blur(6px) saturate(115%);
  opacity: 0; transition: opacity .32s ease;
}
.kp-settings-backdrop-open { opacity: 1; }
.kp-settings-drawer {
  --kp-bg: #F4F6FA; --kp-card: #FFFFFF; --kp-ink: #1F2937; --kp-muted: #64748B; --kp-faint: #94A3B8;
  --kp-border: #E5E9F0; --kp-primary: #3B5BDB; --kp-primary-hover: #2F4BC0; --kp-primary-soft: #EEF2FF;
  --kp-green: #16A34A; --kp-green-soft: #F0FDF4; --kp-amber: #D97706; --kp-amber-soft: #FFFBEB;
  --kp-indigo: #4F46E5; --kp-indigo-soft: #EEF2FF; --kp-red: #E11D48; --kp-red-soft: #FEF2F2;
  position: relative; width: min(484px, 100vw); flex: 0 0 min(484px, 100vw); min-width: 0; max-width: 100vw !important; height: 100% !important; max-height: none !important; margin: 0 !important; align-self: stretch; overflow: hidden;
  display: flex; flex-direction: column; background: linear-gradient(180deg, #F5F7FD 0%, #F4F6FA 100%);
  border-left: 1px solid rgba(255, 255, 255, .85); border-radius: 26px 0 0 26px;
  box-shadow: -28px 0 80px rgba(15, 23, 42, .22), -4px 0 18px rgba(15, 23, 42, .06);
  outline: none; transform: translate3d(104%, 0, 0) !important; transition: transform .42s cubic-bezier(.22, 1, .36, 1); will-change: transform;
  color: var(--kp-ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px; line-height: 1.55; text-align: left; color-scheme: light;
}
.kp-settings-drawer-open { transform: translate3d(0, 0, 0) !important; }
.kp-settings-drawer *, .kp-settings-drawer *::before, .kp-settings-drawer *::after { box-sizing: border-box; }
.kp-settings-drawer button, .kp-settings-drawer input { font-family: inherit; }
:where(.kp-settings-drawer button) { color: inherit; }
.kp-settings-drawer button:focus-visible, .kp-settings-drawer input:focus-visible { outline: 2px solid #93A7F5; outline-offset: 2px; }
.kp-settings-orb {
  position: absolute; top: -90px; right: -56px; width: 260px; height: 260px; border-radius: 50%; pointer-events: none; z-index: 0;
  background: radial-gradient(circle, rgba(99, 102, 241, .16) 0%, rgba(168, 85, 247, .08) 38%, rgba(255, 255, 255, 0) 70%);
}
.kp-settings-head { position: relative; z-index: 2; flex: none; padding: 20px 24px 10px; }
.kp-settings-head-top { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.kp-settings-eyebrow { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: rgba(238, 242, 255, .92); border: 1px solid #DCE4FF; color: #4338CA; font-size: 11px; font-weight: 700; letter-spacing: .04em; }
.kp-settings-close { background: rgba(255, 255, 255, .78); border-color: rgba(220, 227, 242, .9); box-shadow: 0 2px 8px rgba(15, 23, 42, .04); transition: transform .22s, background .2s, color .2s; }
.kp-settings-close:hover:not(:disabled) { background: #fff; color: #0F172A; transform: rotate(90deg); }
.kp-settings-title-row { position: relative; z-index: 1; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.kp-settings-hero-title { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 850; letter-spacing: -.03em; color: #162040; }
.kp-settings-hero-sub { margin: 6px 0 0; font-size: 12.5px; color: var(--kp-muted); }
.kp-settings-reset { flex: none; display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 999px; border: 1px solid #DFE6F3; background: rgba(255, 255, 255, .75); color: #52607A; font-size: 11.5px; font-weight: 600; cursor: pointer; transition: all .2s; }
.kp-settings-reset:hover { background: #fff; color: var(--kp-primary); border-color: #C7D4FF; box-shadow: 0 4px 12px rgba(59, 91, 219, .1); }
.kp-settings-reset:hover svg { transform: rotate(-35deg); }
.kp-settings-reset svg { transition: transform .25s ease; }
.kp-settings-nav-wrap { position: relative; z-index: 3; flex: none; padding: 4px 24px 12px; }
.kp-settings-nav { display: flex; align-items: center; gap: 3px; padding: 4px; border-radius: 13px; background: rgba(228, 233, 245, .68); border: 1px solid rgba(219, 226, 240, .7); }
.kp-settings-nav-btn { flex: 1; border: 0; background: transparent; border-radius: 9px; padding: 7px 4px; color: #64748B; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: background .22s, color .22s, box-shadow .22s, transform .15s; }
.kp-settings-nav-btn:hover { color: #1E2A56; }
.kp-settings-nav-btn:active { transform: scale(.97); }
.kp-settings-nav-btn-active, .kp-settings-nav-btn-active:hover { background: #fff; color: var(--kp-primary); box-shadow: 0 2px 8px rgba(15, 23, 42, .08); font-weight: 700; }
.kp-settings-body { position: relative; z-index: 1; flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 4px 22px 24px; display: flex; flex-direction: column; gap: 14px; scroll-padding-top: 10px; scrollbar-width: thin; scrollbar-color: #CBD5E1 transparent; }
.kp-settings-card {
  flex: none; scroll-margin-top: 10px; position: relative; border-radius: 20px; padding: 17px 18px 18px;
  background: rgba(255, 255, 255, .94); border: 1px solid rgba(226, 232, 244, .95);
  box-shadow: 0 1px 2px rgba(15, 23, 42, .03), 0 10px 26px rgba(30, 42, 86, .045);
  transition: border-color .25s, box-shadow .25s, transform .25s;
  opacity: 1;
}
.kp-settings-card:hover { border-color: #D4DDF2; box-shadow: 0 4px 12px rgba(15, 23, 42, .04), 0 16px 34px rgba(30, 42, 86, .065); }
.kp-settings-card-head { display: flex; align-items: center; gap: 11px; margin-bottom: 13px; }
.kp-settings-card-icon { width: 36px; height: 36px; flex: none; border-radius: 12px; display: grid; place-items: center; transition: transform .28s cubic-bezier(.34, 1.56, .64, 1); }
.kp-settings-card:hover .kp-settings-card-icon { transform: scale(1.06) rotate(-4deg); }
.kp-settings-card-indigo .kp-settings-card-icon { background: linear-gradient(135deg, #EEF2FF, #E0E7FF); color: #4338CA; }
.kp-settings-card-blue .kp-settings-card-icon { background: linear-gradient(135deg, #EFF6FF, #DBEAFE); color: #1D4ED8; }
.kp-settings-card-violet .kp-settings-card-icon { background: linear-gradient(135deg, #F5F3FF, #EDE9FE); color: #6D28D9; }
.kp-settings-card-amber .kp-settings-card-icon { background: linear-gradient(135deg, #FFFBEB, #FEF3C7); color: #B45309; }
.kp-settings-card-green .kp-settings-card-icon { background: linear-gradient(135deg, #ECFDF5, #D1FAE5); color: #047857; }
.kp-settings-card-heading { flex: 1; min-width: 0; }
.kp-settings-title { margin: 0; font-size: 14px; font-weight: 800; color: #1E293B; letter-spacing: -.01em; }
.kp-settings-card-sub { margin: 2px 0 0; font-size: 11.5px; color: var(--kp-muted); }
.kp-settings-card-badge { flex: none; padding: 3px 9px; border-radius: 999px; background: #F5F7FB; border: 1px solid #EAEFF7; color: #64748B; font-size: 10.5px; font-weight: 700; font-variant-numeric: tabular-nums; }
.kp-settings-card-body { display: flex; flex-direction: column; gap: 11px; }
.kp-settings-locale-strip { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 11px; border-radius: 11px; background: #F8FAFD; border: 1px dashed #DFE6F2; font-size: 11.5px; color: #64748B; }
.kp-settings-locale-left { display: inline-flex; align-items: center; gap: 6px; color: #475569; font-weight: 600; }
.kp-settings-locale-left svg { color: #6366F1; }
.kp-settings-locale-value { color: #334155; font-weight: 600; text-align: right; }
.kp-toggle-stack { display: flex; flex-direction: column; gap: 8px; }
.kp-setting-row {
  display: flex; align-items: center; gap: 11px; padding: 11px 12px; border-radius: 14px; cursor: pointer; user-select: none;
  background: #FAFBFE; border: 1px solid #EDF1F7; transition: background .2s, border-color .2s, box-shadow .2s, transform .15s;
}
.kp-setting-row:hover { background: #F5F7FF; border-color: #DCE4FA; transform: translateY(-1px); }
.kp-setting-row:active { transform: scale(.995); }
.kp-setting-row-on { background: linear-gradient(100deg, rgba(238, 242, 255, .78), rgba(250, 251, 255, .95)); border-color: #DCE4FF; }
.kp-setting-row-icon { width: 32px; height: 32px; flex: none; display: grid; place-items: center; border-radius: 10px; background: #fff; border: 1px solid #E6EBF5; color: #64748B; transition: color .2s, border-color .2s, transform .25s; }
.kp-setting-row-on .kp-setting-row-icon { color: var(--kp-primary); border-color: #D6DFFF; box-shadow: 0 3px 8px rgba(59, 91, 219, .09); }
.kp-setting-row:hover .kp-setting-row-icon { transform: scale(1.05); }
.kp-setting-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.kp-setting-label-line { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.kp-setting-copy strong { font-size: 12.5px; font-weight: 700; color: #273449; line-height: 1.4; }
.kp-setting-copy > span { font-size: 11.5px; color: var(--kp-muted); line-height: 1.5; }
.kp-setting-tag { padding: 1px 6px; border-radius: 5px; background: rgba(255, 255, 255, .85); border: 1px solid #E4E9F4; color: #64748B; font-size: 10px; font-weight: 700; line-height: 1.45; }
.kp-setting-row-on .kp-setting-tag { color: #4338CA; border-color: #DCE4FF; background: rgba(238, 242, 255, .8); }
.kp-switch {
  position: relative; width: 46px; height: 26px; flex: none; border: 0; border-radius: 999px; padding: 3px; cursor: pointer;
  background: #CBD5E1; box-shadow: inset 0 1px 3px rgba(15, 23, 42, .12);
  transition: background .24s, box-shadow .24s;
}
.kp-switch:hover { box-shadow: inset 0 1px 3px rgba(15, 23, 42, .14), 0 0 0 4px rgba(59, 91, 219, .07); }
.kp-switch-knob { width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 2px 5px rgba(15, 23, 42, .2); display: grid; place-items: center; color: #64748B; transition: transform .3s cubic-bezier(.34, 1.56, .64, 1), width .2s; }
.kp-switch:active .kp-switch-knob { width: 23px; }
.kp-switch-on { background: linear-gradient(135deg, #6366F1, #3B5BDB); box-shadow: inset 0 1px 2px rgba(30, 27, 75, .18), 0 4px 12px rgba(59, 91, 219, .25); }
.kp-switch-on .kp-switch-knob { transform: translateX(20px); color: var(--kp-primary); }
.kp-switch-on:active .kp-switch-knob { transform: translateX(17px); }
.kp-notebook-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.kp-notebook-tile { display: flex; align-items: center; gap: 9px; min-width: 0; padding: 9px 10px; border-radius: 13px; border: 1px solid #EAEFF7; background: #FCFDFF; transition: transform .2s, box-shadow .2s, border-color .2s; }
.kp-notebook-tile:hover { transform: translateY(-2px); border-color: #D6DFFF; box-shadow: 0 8px 18px rgba(30, 42, 86, .07); }
.kp-notebook-tile-icon { width: 29px; height: 29px; flex: none; display: grid; place-items: center; border-radius: 9px; background: #EEF2FF; color: #4F46E5; }
.kp-notebook-tile-1 .kp-notebook-tile-icon { background: #F3E8FF; color: #7C3AED; }
.kp-notebook-tile-2 .kp-notebook-tile-icon { background: #ECFDF5; color: #059669; }
.kp-notebook-tile-3 .kp-notebook-tile-icon { background: #FFF7ED; color: #EA580C; }
.kp-notebook-tile-copy { display: flex; flex-direction: column; min-width: 0; }
.kp-notebook-tile-copy strong { font-size: 12.5px; font-weight: 700; color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-notebook-tile-copy small { font-size: 10.5px; color: var(--kp-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-settings-soft-note { margin: 0; padding: 12px; border-radius: 11px; border: 1px dashed #DCE3EF; background: #FAFBFD; font-size: 12px; color: var(--kp-muted); text-align: center; }
.kp-model-setting { display: flex; flex-direction: column; gap: 7px; }
.kp-model-row { cursor: default; }
.kp-model-row:hover { transform: none; }
.kp-model-row-control { flex: none; width: min(218px, 46%); min-width: 156px; }
.kp-model-select { display: flex; width: 100%; }
.kp-model-select .kp-dd-trigger { font-size: 12px; padding: 6px 7px 6px 10px; font-weight: 600; }
.kp-model-select .kp-dd-menu { left: auto; right: 0; max-width: min(320px, 84vw); z-index: 20; }
.kp-model-saving { font-size: 11px; color: var(--kp-primary); font-weight: 600; }
.kp-model-tip { margin: 0; padding: 0 2px; font-size: 11px; line-height: 1.6; color: #64748B; }
.kp-timeout-control { display: flex; align-items: center; gap: 6px; }
.kp-timeout-input { width: 100%; min-width: 0; text-align: right; padding: 6px 8px; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.kp-timeout-unit { flex: none; font-size: 11.5px; color: #64748B; }
.kp-notebook-create { padding: 12px; border-radius: 14px; background: linear-gradient(135deg, #F8FAFF, #FBF9FF); border: 1px solid #E6EAF7; display: flex; flex-direction: column; gap: 9px; }
.kp-notebook-create-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-notebook-preview-pill { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 8px; border-radius: 999px; background: #EEF2FF; color: var(--kp-primary); font-size: 11px; font-weight: 600; animation: kp-settings-pop .22s ease-out; }
.kp-notebook-create-fields { display: flex; align-items: center; gap: 8px; }
.kp-notebook-name-input { flex: 1; min-width: 0; }
.kp-notebook-subject-select { flex: none; width: 112px; }
.kp-notebook-subject-select .kp-dd-trigger { width: 100%; }
.kp-notebook-create-btn { align-self: flex-start; background: #F1F5F9; border-color: #E2E8F0; color: #475569; box-shadow: none; transition: all .22s; }
.kp-notebook-create-btn-ready { background: linear-gradient(135deg, #4F46E5, #3B5BDB); border-color: transparent; color: #fff; box-shadow: 0 6px 16px rgba(59, 91, 219, .22); }
.kp-notebook-create-btn-ready:hover:not(:disabled) { background: linear-gradient(135deg, #4338CA, #2F4BC0); border-color: transparent; color: #fff; transform: translateY(-1px); }
.kp-threshold-stack { display: flex; flex-direction: column; gap: 14px; }
.kp-threshold { padding: 12px 13px; border-radius: 15px; background: #FBFCFF; border: 1px solid #EBEFF7; display: flex; flex-direction: column; gap: 8px; }
.kp-threshold-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.kp-threshold-value { min-width: 52px; text-align: center; padding: 3px 9px; border-radius: 9px; background: linear-gradient(135deg, #EEF2FF, #F5F3FF); border: 1px solid #DEE5FF; color: #4338CA; font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; box-shadow: 0 2px 6px rgba(99, 102, 241, .08); }
.kp-range { -webkit-appearance: none; appearance: none; width: 100%; height: 6px; margin: 5px 0 2px; border-radius: 999px; outline: none; cursor: pointer; background: linear-gradient(90deg, #8B5CF6 0%, #3B5BDB var(--kp-range-pct, 50%), #E5EAF3 var(--kp-range-pct, 50%), #E5EAF3 100%); }
.kp-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; border: 3px solid #4F46E5; box-shadow: 0 2px 8px rgba(59, 91, 219, .28); cursor: grab; transition: transform .2s cubic-bezier(.34, 1.56, .64, 1), box-shadow .2s; }
.kp-range::-webkit-slider-thumb:hover { transform: scale(1.16); box-shadow: 0 3px 12px rgba(59, 91, 219, .36); }
.kp-range:active::-webkit-slider-thumb { cursor: grabbing; transform: scale(1.22); }
.kp-range::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%; background: #fff; border: 3px solid #4F46E5; box-shadow: 0 2px 8px rgba(59, 91, 219, .28); cursor: grab; transition: transform .2s; }
.kp-range:focus-visible { box-shadow: 0 0 0 4px rgba(59, 91, 219, .13); }
.kp-threshold-scale { display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-preset-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-preset-chip { padding: 4px 10px; border-radius: 999px; border: 1px solid #E4E9F3; background: #fff; color: #64748B; font-size: 11px; font-weight: 600; cursor: pointer; transition: all .2s; }
.kp-preset-chip:hover { border-color: #BFCBFF; color: var(--kp-primary); transform: translateY(-1px); }
.kp-preset-chip-active, .kp-preset-chip-active:hover { background: #EEF2FF; border-color: #C7D2FE; color: #4338CA; box-shadow: 0 3px 8px rgba(99, 102, 241, .12); font-weight: 700; }
.kp-threshold-hint { margin: 0; display: flex; align-items: flex-start; gap: 5px; font-size: 11px; line-height: 1.5; color: #64748B; }
.kp-threshold-hint svg { flex: none; margin-top: 2px; color: #8B5CF6; }
.kp-tier-editor { padding: 12px 13px; border-radius: 15px; background: #FBFCFF; border: 1px solid #EBEFF7; display: flex; flex-direction: column; gap: 8px; }
.kp-tier-editor-head { display: flex; align-items: center; justify-content: space-between; }
.kp-tier-count { font-size: 11px; font-weight: 700; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-tier-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px; min-height: 44px; border-radius: 11px; background: #fff; border: 1px solid #D7DEE9; transition: border-color .2s, box-shadow .2s; }
.kp-tier-tags:focus-within { border-color: #93A7F5; box-shadow: 0 0 0 3px rgba(59, 91, 219, .1); }
.kp-tier-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 5px 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; animation: kp-settings-pop .2s ease-out; }
.kp-tier-chip-0 { background: #EEF2FF; color: #4338CA; }
.kp-tier-chip-1 { background: #F3E8FF; color: #7C3AED; }
.kp-tier-chip-2 { background: #ECFDF5; color: #047857; }
.kp-tier-chip button { width: 17px; height: 17px; padding: 0; border: 0; border-radius: 50%; display: grid; place-items: center; background: rgba(255, 255, 255, .65); color: inherit; cursor: pointer; transition: background .15s, transform .15s; }
.kp-tier-chip button:hover:not(:disabled) { background: #fff; transform: scale(1.12); }
.kp-tier-chip button:disabled { opacity: .4; cursor: not-allowed; }
.kp-tier-input { flex: 1; min-width: 110px; border: 0; outline: none; background: transparent; padding: 4px 3px; font-size: 12px; color: #334155; }
.kp-tier-input::placeholder { color: #A3AFBF; }
.kp-tier-tip { margin: 0; font-size: 11px; color: #94A3B8; }
.kp-privacy-panel { display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px; border-radius: 13px; background: linear-gradient(135deg, #F0FDF4, #F8FAFC); border: 1px solid #D8F3E3; }
.kp-privacy-panel-icon { width: 30px; height: 30px; flex: none; display: grid; place-items: center; border-radius: 9px; background: #fff; color: #059669; box-shadow: 0 2px 6px rgba(5, 150, 105, .1); }
.kp-privacy-panel .kp-privacy-text { margin: 0; font-size: 11.5px; line-height: 1.65; color: #475569; }
.kp-backup-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
.kp-backup-card { position: relative; width: 100%; display: flex; align-items: center; gap: 11px; padding: 11px 12px; border-radius: 14px; border: 1px solid #E7ECF5; background: #fff; text-align: left; cursor: pointer; transition: transform .2s, border-color .2s, box-shadow .2s, background .2s; }
.kp-backup-card:hover:not(:disabled) { transform: translateY(-1px); border-color: #C7D2FE; background: linear-gradient(95deg, #fff, #FAFBFF); box-shadow: 0 10px 24px rgba(59, 91, 219, .08); }
.kp-backup-card-label:focus-visible { outline: 2px solid #93A7F5; outline-offset: 2px; }
.kp-backup-card-icon { width: 34px; height: 34px; flex: none; display: grid; place-items: center; border-radius: 10px; background: #F1F5FF; color: var(--kp-primary); transition: transform .25s cubic-bezier(.34, 1.56, .64, 1); }
.kp-backup-card:hover .kp-backup-card-icon { transform: scale(1.08); }
.kp-backup-card-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.kp-backup-card-copy strong { font-size: 12.5px; font-weight: 700; color: #273449; }
.kp-backup-card-copy small { font-size: 11px; color: var(--kp-muted); }
.kp-backup-card-arrow { color: #94A3B8; display: inline-flex; transition: transform .22s, color .22s; }
.kp-backup-card:hover .kp-backup-card-arrow { transform: translateX(3px); color: var(--kp-primary); }
.kp-settings-warning { display: flex; align-items: flex-start; gap: 7px; padding: 9px 11px; border-radius: 11px; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; font-size: 11.5px; line-height: 1.55; }
.kp-settings-warning svg { flex: none; margin-top: 2px; color: #D97706; }
.kp-discard-bar {
  position: absolute; z-index: 8; left: 20px; right: 20px; bottom: 80px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 12px 14px; border-radius: 16px; background: rgba(255, 255, 255, .96); backdrop-filter: blur(14px);
  border: 1px solid #FCD34D; box-shadow: 0 18px 44px rgba(15, 23, 42, .2); animation: kp-discard-in .24s cubic-bezier(.22, 1, .36, 1) both;
}
.kp-discard-icon { width: 30px; height: 30px; flex: none; display: grid; place-items: center; border-radius: 10px; background: #FFFBEB; color: #D97706; }
.kp-discard-copy { flex: 1; min-width: 150px; display: flex; flex-direction: column; }
.kp-discard-copy strong { font-size: 12.5px; font-weight: 800; color: #1E293B; }
.kp-discard-copy span { font-size: 11px; color: #64748B; }
.kp-discard-actions { display: flex; align-items: center; gap: 6px; margin-left: auto; }
.kp-settings-footer { position: relative; z-index: 4; flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 24px calc(15px + env(safe-area-inset-bottom)); border-top: 1px solid rgba(222, 229, 242, .9); background: rgba(255, 255, 255, .86); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 -10px 26px rgba(15, 23, 42, .045); }
.kp-settings-save-status { display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: #64748B; min-width: 0; }
.kp-settings-status-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: #22C55E; box-shadow: 0 0 0 3px rgba(34, 197, 94, .12); }
.kp-settings-save-status-dirty { color: #B45309; font-weight: 600; }
.kp-settings-save-status-dirty .kp-settings-status-dot { background: #F59E0B; box-shadow: 0 0 0 3px rgba(245, 158, 11, .18); animation: kp-status-pulse 1.6s ease-in-out infinite; }
.kp-settings-footer-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.kp-settings-cancel-btn { border-color: transparent; background: transparent; }
.kp-settings-cancel-btn:hover:not(:disabled) { background: #F1F5F9; border-color: transparent; }
.kp-settings-save-btn { position: relative; overflow: hidden; min-width: 112px; padding: 9px 18px; border-radius: 12px; border: 0; background: linear-gradient(135deg, #4F46E5 0%, #3B5BDB 100%); box-shadow: 0 8px 20px rgba(59, 91, 219, .24); transition: transform .2s, box-shadow .25s, filter .2s; }
.kp-settings-save-btn::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 42%; background: linear-gradient(100deg, rgba(255, 255, 255, 0), rgba(255, 255, 255, .28), rgba(255, 255, 255, 0)); transform: translateX(-160%) skewX(-20deg); transition: transform .6s ease; pointer-events: none; }
.kp-settings-save-btn:hover:not(:disabled) { background: linear-gradient(135deg, #4338CA 0%, #2F4BC0 100%); border-color: transparent; transform: translateY(-1px); box-shadow: 0 12px 26px rgba(59, 91, 219, .32); }
.kp-settings-save-btn:hover:not(:disabled)::after { transform: translateX(300%) skewX(-20deg); }
.kp-settings-save-btn:active:not(:disabled) { transform: translateY(0) scale(.98); }
.kp-settings-save-btn-dirty { box-shadow: 0 8px 24px rgba(79, 70, 229, .34), 0 0 0 4px rgba(99, 102, 241, .08); }
.kp-settings-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, .4); border-top-color: #fff; animation: kp-spin .7s linear infinite; }
@keyframes kp-drawer-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes kp-drawer-fade-out { from { opacity: 1; } to { opacity: 0; } }
@keyframes kp-drawer-slide-in { from { transform: translate3d(104%, 0, 0); } to { transform: translate3d(0, 0, 0); } }
@keyframes kp-drawer-slide-out { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(104%, 0, 0); } }
@keyframes kp-settings-card-rise { from { opacity: 0; transform: translateY(14px) scale(.99); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes kp-settings-pop { from { opacity: 0; transform: scale(.9); } to { opacity: 1; transform: scale(1); } }
@keyframes kp-discard-in { from { opacity: 0; transform: translateY(14px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes kp-status-pulse { 0%, 100% { box-shadow: 0 0 0 3px rgba(245, 158, 11, .16); } 50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, .06); } }
@keyframes kp-spin { to { transform: rotate(360deg); } }
/* responsive */
@media (max-width: 1080px) {
  .kp-mistake-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kp-detail-layout { grid-template-columns: minmax(0, 1fr) minmax(260px, .72fr); }
  .kp-tags-layout { grid-template-columns: minmax(0, 1.1fr) minmax(260px, .9fr); }
}
@media (max-width: 900px) {
  .kp-topbar { gap: 12px; padding: 0 16px; }
  .kp-navbtn { padding: 8px 9px; font-size: 12.5px; }
  .kp-shell-inner { padding: 18px 18px 44px; }
  .kp-hero { flex-direction: column; align-items: flex-start; }
  .kp-hero-stats { width: 100%; }
  .kp-hero-stat { flex: 1; }
  .kp-detail-layout, .kp-tags-layout { grid-template-columns: 1fr; }
  .kp-tag-detail { position: static; }
  .kp-stats-grid { grid-template-columns: 1fr; }
}
@media (max-width: 820px) {
  /* 顶部导航（与原型一致）：≤820px 顶栏两行，导航标签横向滚动；不再使用底部导航 */
  .kp-topbar { flex-wrap: wrap; gap: 0; padding: 8px 14px 0; min-height: 0; }
  .kp-brand { order: 1; }
  .kp-logo { width: 30px; height: 30px; }
  .kp-brand-title { font-size: 15px; }
  .kp-brand-sub { display: none; }
  .kp-top-actions { order: 2; margin-left: auto; gap: 4px; }
  .kp-topnav { order: 3; flex: 0 0 100%; width: 100%; margin: 4px -8px 0; padding: 0 8px 6px; overflow-x: auto; gap: 2px; flex-wrap: nowrap; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
  .kp-topnav::-webkit-scrollbar { display: none; }
  .kp-navbtn { flex: none; padding: 7px 10px; font-size: 12.5px; min-height: 36px; }
  .kp-nav-badge { height: 16px; min-width: 16px; font-size: 10px; }
  .kp-segmented-btn { min-height: 38px; }
  .kp-shell-inner { padding: 16px 14px 72px; }
  .kp-toast { bottom: 18px; }
  .kp-modal-backdrop { padding: 10px; }
  .kp-modal { max-height: 92vh; border-radius: 16px; }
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
  .kp-form-grid, .kp-info-grid { grid-template-columns: 1fr; }
  .kp-settings-head { padding: 16px 16px 8px; }
  .kp-settings-nav-wrap { padding: 4px 16px 10px; }
  .kp-settings-nav-btn { font-size: 11px; padding: 7px 2px; }
  .kp-settings-body { padding: 4px 14px 20px; }
  .kp-settings-card { padding: 15px 14px 15px; border-radius: 18px; }
  .kp-settings-card-sub { font-size: 11px; }
  .kp-settings-hero-title { font-size: 23px; }
  .kp-settings-drawer { border-radius: 22px 0 0 22px; }
  .kp-settings-footer { padding-left: 16px; padding-right: 16px; }
  .kp-settings-save-status { font-size: 11px; }
  .kp-notebook-create-fields { flex-wrap: wrap; }
  .kp-notebook-subject-select { flex: 1; width: auto; min-width: 112px; }
  .kp-import-layout { grid-template-columns: 1fr; grid-template-rows: minmax(170px, 32vh) minmax(0, 1fr); }
  .kp-dup-grid { grid-template-columns: 1fr; }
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
  .kp-result-list { max-height: none; }
  .kp-modal-head, .kp-modal-body, .kp-modal-footer { padding-left: 15px; padding-right: 15px; }
}
@media (max-width: 560px) {
  .kp-settings-drawer { width: 100vw; flex-basis: 100vw; border-radius: 0; border-left: 0; }
  .kp-model-row { flex-wrap: wrap; }
  .kp-model-row-control { flex: 1 0 calc(100% - 43px); width: calc(100% - 43px); max-width: calc(100% - 43px); margin-left: 43px; }
  .kp-settings-card-badge { display: none; }
  .kp-notebook-grid { grid-template-columns: 1fr; }
  .kp-discard-bar { left: 12px; right: 12px; bottom: 74px; }
}
/* ---- AI workspace: runs, key-node timeline, artifacts, model setting ---- */
.kp-ai-workspace { background: var(--kp-card); border: 1px solid var(--kp-border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--kp-shadow); display: flex; flex-direction: column; gap: 12px; }
.kp-ai-workspace-empty { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 14px 16px; border: 1px dashed #CBD5E1; border-radius: 12px; background: #F8FAFC; color: #475569; font-size: 13px; }
.kp-ai-run-list { display: flex; flex-direction: column; gap: 10px; }
.kp-ai-run-card { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border: 1px solid var(--kp-border); border-radius: 12px; background: #FCFDFF; }
.kp-ai-run-card-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.kp-ai-run-card-title { margin: 0; font-size: 14px; font-weight: 700; color: var(--kp-ink); }
.kp-ai-run-card-progress { font-size: 12.5px; color: #475569; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.kp-ai-run-card-actions { flex: none; display: flex; gap: 8px; }
.kp-ai-artifact-chips { gap: 6px; }
.kp-ai-artifact-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: #F1F5F9; border: 1px solid #E2E8F0; font-size: 11px; color: #475569; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-ai-subhead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 6px; }
.kp-sr-only { position: absolute !important; width: 1px !important; height: 1px !important; padding: 0 !important; margin: -1px !important; overflow: hidden !important; clip: rect(0, 0, 0, 0) !important; white-space: nowrap !important; border: 0 !important; }
.kp-ai-drawer-backdrop {
  position: fixed; inset: 0 !important; top: 0 !important; right: 0 !important; bottom: 0 !important; left: 0 !important;
  width: auto !important; max-width: 100vw !important; height: 100% !important; max-height: none !important;
  margin: 0 !important; padding: 0 !important; border-radius: 0 !important; transform: none !important;
  z-index: 1180; overflow: hidden !important; display: flex; justify-content: flex-end; align-items: stretch;
  background: rgba(15, 23, 42, .28); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
  opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity .28s ease, visibility 0s linear .4s;
}
.kp-ai-drawer-backdrop-open { opacity: 1; visibility: visible; pointer-events: auto; transition: opacity .3s ease, visibility 0s; }
.kp-ai-drawer {
  --kp-bg: #F4F6FA; --kp-card: #FFFFFF; --kp-ink: #1F2937; --kp-muted: #64748B; --kp-faint: #94A3B8;
  --kp-border: #E5E9F0; --kp-primary: #3B5BDB; --kp-primary-hover: #2F4BC0; --kp-primary-soft: #EEF2FF;
  --kp-green: #16A34A; --kp-green-soft: #F0FDF4; --kp-amber: #D97706; --kp-amber-soft: #FFFBEB;
  --kp-indigo: #4F46E5; --kp-indigo-soft: #EEF2FF; --kp-red: #E11D48; --kp-red-soft: #FEF2F2;
  position: relative; flex: 0 0 min(540px, 100vw) !important; width: min(540px, 100vw) !important; min-width: 0 !important; max-width: 100vw !important;
  height: 100% !important; max-height: none !important; margin: 0 !important; margin-top: 0 !important; margin-bottom: 0 !important; padding: 0 !important;
  align-self: stretch !important; justify-content: flex-start !important; display: flex; flex-direction: column; overflow: hidden !important;
  background: #F6F8FC; border-left: 1px solid #E5EAF4; border-radius: 20px 0 0 20px !important;
  box-shadow: -24px 0 64px rgba(15, 23, 42, .18), -4px 0 16px rgba(15, 23, 42, .05);
  transform: translate3d(104%, 0, 0) !important; transition: transform .4s cubic-bezier(.22, 1, .36, 1); will-change: transform;
  color: var(--kp-ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px; line-height: 1.55; text-align: left; color-scheme: light; outline: none;
}
.kp-ai-drawer-open { transform: translate3d(0, 0, 0) !important; }
.kp-ai-drawer *, .kp-ai-drawer *::before, .kp-ai-drawer *::after { box-sizing: border-box; }
.kp-ai-drawer button, .kp-ai-drawer input, .kp-ai-drawer select { font-family: inherit; }
:where(.kp-ai-drawer button) { color: inherit; }
.kp-ai-drawer button:focus-visible, .kp-ai-drawer a:focus-visible { outline: 2px solid #93A7F5; outline-offset: 2px; }
.kp-ai-drawer-head { flex: none; padding: 18px 22px 14px; background: #fff; border-bottom: 1px solid #E9EEF6; }
.kp-ai-drawer-head-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.kp-ai-drawer-eyebrow { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 700; color: var(--kp-primary); letter-spacing: .02em; }
.kp-ai-drawer-head-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.kp-ai-back-list { display: inline-flex; align-items: center; gap: 3px; height: 26px; padding: 0 8px; border-radius: 8px; border: 1px solid #E2E8F0; background: #F8FAFC; color: #475569; font-size: 11.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
.kp-ai-back-list:hover { background: #EEF2FF; border-color: #C7D4FF; color: var(--kp-primary); }
.kp-ai-collapse-btn { width: 34px; height: 34px; border-radius: 10px; border-color: #E6EBF4; background: #F8FAFD; color: #475569; transition: background .16s, color .16s, border-color .16s; }
.kp-ai-collapse-btn:hover { background: var(--kp-primary-soft); border-color: #D6DFFF; color: var(--kp-primary); }
.kp-ai-drawer-title-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.kp-ai-drawer-title-row > .kp-badge { flex: none; }
.kp-ai-drawer-title { flex: 1 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 19px !important; font-family: inherit !important; font-weight: 800; letter-spacing: -.015em; color: #162033; line-height: 1.3; }
.kp-ai-drawer-sub { margin: 6px 0 0; font-size: 12px; color: var(--kp-muted); }
.kp-ai-drawer-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px 20px 20px; display: flex; flex-direction: column; gap: 14px; scrollbar-width: thin; scrollbar-color: #CBD5E1 transparent; }
.kp-ai-drawer-body > * { flex: none; }
.kp-ai-overview { display: flex; flex-direction: column; gap: 11px; padding: 13px 14px; border-radius: 14px; background: #fff; border: 1px solid #E6ECF5; box-shadow: 0 2px 8px rgba(15, 23, 42, .025); }
.kp-ai-overview-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-ai-overview-time { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: #64748B; }
.kp-ai-model-chip { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 8px; border-radius: 999px; background: #F4F6FA; border: 1px solid #E8EDF5; font-size: 11px; color: #475569; }
.kp-ai-progress-block { display: flex; flex-direction: column; gap: 6px; }
.kp-ai-progress-label { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; color: #475569; font-weight: 600; }
.kp-ai-progress-num { color: var(--kp-primary); font-variant-numeric: tabular-nums; }
.kp-ai-progress-track { height: 5px; border-radius: 999px; background: #EDF1F8; overflow: hidden; }
.kp-ai-progress-track > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #6366F1, #3B5BDB); transition: width .4s ease; }
.kp-ai-now { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 11px; background: linear-gradient(135deg, #F5F7FF, #F8FAFF); border: 1px solid #DFE7FF; }
.kp-ai-now-icon { flex: none; width: 24px; height: 24px; border-radius: 8px; background: #fff; border: 1px solid #E1E8FF; display: grid; place-items: center; margin-top: 1px; }
.kp-ai-now-copy { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.kp-ai-now-label { font-size: 10.5px; font-weight: 700; color: var(--kp-primary); }
.kp-ai-now-copy strong { font-size: 13px; font-weight: 700; color: #1E293B; line-height: 1.45; }
.kp-ai-now-copy p { margin: 1px 0 0; font-size: 11.5px; color: #64748B; line-height: 1.5; }
.kp-ai-audit-hint { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 11px; color: #94A3B8; }
.kp-ai-audit-hint svg { flex: none; }
.kp-ai-audit-hint span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-ai-live-hero { display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 16px; background: linear-gradient(145deg, #EEF2FF 0%, #F8FAFF 62%, #fff 100%); border: 1px solid #D6DFFF; box-shadow: 0 4px 16px rgba(59, 91, 219, .06); }
.kp-ai-live-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.kp-ai-live-badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: #fff; border: 1px solid #CFD9FC; color: #2F4BC0; font-size: 11.5px; font-weight: 700; flex: none; }
.kp-ai-live-top .kp-ai-model-chip { background: rgba(255, 255, 255, .85); }
.kp-ai-live-pct { margin-left: auto; font-size: 18px; font-weight: 800; color: #2F4BC0; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
.kp-ai-live-current { display: flex; flex-direction: column; gap: 3px; }
.kp-ai-live-current strong { font-size: 16px; font-weight: 800; color: #172554; line-height: 1.4; letter-spacing: -.01em; }
.kp-ai-live-current p { margin: 2px 0 0; font-size: 12.5px; color: #475569; line-height: 1.6; }
.kp-ai-progress-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: #64748B; }
.kp-ai-pending-note { display: flex; align-items: flex-start; gap: 8px; padding: 12px 14px; border-radius: 12px; border: 1px dashed #D5DDEB; background: rgba(255, 255, 255, .7); color: #64748B; font-size: 12px; line-height: 1.55; }
.kp-ai-pending-note svg { flex: none; margin-top: 1px; color: #94A3B8; }
.kp-ai-done-hero { display: flex; align-items: flex-start; gap: 12px; padding: 16px; border-radius: 16px; background: linear-gradient(135deg, #F0FDF4 0%, #FFFFFF 100%); border: 1px solid #BBF7D0; box-shadow: 0 4px 16px rgba(22, 163, 74, .05); }
.kp-ai-done-icon { flex: none; width: 40px; height: 40px; border-radius: 12px; background: #16A34A; color: #fff; display: grid; place-items: center; box-shadow: 0 6px 14px rgba(22, 163, 74, .22); }
.kp-ai-done-copy { flex: 1; min-width: 0; }
.kp-ai-done-copy strong { display: block; font-size: 16px; font-weight: 800; color: #14532D; letter-spacing: -.01em; }
.kp-ai-done-copy p { margin: 4px 0 0; font-size: 12.5px; color: #3F5D4D; line-height: 1.6; word-break: break-word; }
.kp-ai-done-time { flex: none; font-size: 11px; color: #5B7C6B; margin-top: 3px; font-variant-numeric: tabular-nums; }
.kp-ai-process-fold { padding: 0; overflow: hidden; }
.kp-ai-fold-trigger { width: 100%; display: flex; align-items: center; gap: 8px; padding: 13px 14px; border: 0; background: transparent; color: #334155; cursor: pointer; text-align: left; font-family: inherit; font-size: 13px; transition: background .15s; }
.kp-ai-fold-trigger:hover { background: #F8FAFC; }
.kp-ai-fold-trigger strong { font-weight: 700; color: #1F2937; }
.kp-ai-fold-trigger > svg { color: #64748B; flex: none; }
.kp-ai-fold-meta { font-size: 11.5px; color: #94A3B8; margin-left: auto; font-variant-numeric: tabular-nums; }
.kp-ai-fold-chevron { display: inline-flex; color: #94A3B8; transition: transform .2s ease; }
.kp-ai-fold-chevron-open { transform: rotate(90deg); }
.kp-ai-fold-body { display: flex; flex-direction: column; gap: 12px; padding: 0 14px 14px; border-top: 1px solid #F1F5F9; }
.kp-ai-fold-body .kp-ai-section { border: 0; padding: 10px 0 0; box-shadow: none; background: transparent; }
.kp-ai-fold-body .kp-ai-audit-hint { margin-top: 10px; }
.kp-ai-finished-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 0 2px; }
.kp-ai-hub-launch { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; border-radius: 16px; background: linear-gradient(140deg, #EEF2FF 0%, #FFFFFF 90%); border: 1px solid #D6DFFF; }
.kp-ai-hub-launch-copy strong { font-size: 15px; font-weight: 800; color: #1E293B; }
.kp-ai-hub-launch-copy p { margin: 5px 0 0; font-size: 12.5px; color: #64748B; line-height: 1.6; }
.kp-ai-hub-history { gap: 12px; }
.kp-ai-hub-refresh { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 8px; border: 1px solid #E2E8F0; background: #F8FAFC; color: #64748B; font-size: 11.5px; font-weight: 600; cursor: pointer; }
.kp-ai-hub-refresh:hover { color: var(--kp-primary); border-color: #C7D4FF; background: #EEF2FF; }
.kp-ai-hub-empty { padding: 14px 4px; font-size: 12.5px; color: #64748B; text-align: center; }
.kp-ai-hub-list { display: flex; flex-direction: column; gap: 8px; }
.kp-ai-hub-run { display: flex; flex-direction: column; gap: 6px; width: 100%; padding: 12px 13px; border-radius: 12px; border: 1px solid #E6ECF5; background: #FAFBFD; text-align: left; cursor: pointer; font-family: inherit; transition: background .15s, border-color .15s, box-shadow .15s; }
.kp-ai-hub-run:hover { background: #fff; border-color: #C7D4FF; box-shadow: 0 4px 12px rgba(59, 91, 219, .07); }
.kp-ai-hub-run-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-ai-hub-run-time { font-size: 11px; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-ai-hub-run-title { font-size: 13.5px; font-weight: 700; color: #1F2937; }
.kp-ai-hub-run-sub { font-size: 12px; color: #64748B; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kp-ai-hub-run-foot { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #94A3B8; padding-top: 2px; }
.kp-ai-hub-run-open { display: inline-flex; align-items: center; gap: 2px; color: var(--kp-primary); font-weight: 700; }

/* Cross-feature Agent interaction records */
.kp-agent-hub-head-top { margin-bottom: 10px; }
.kp-agent-hub-heading { display: inline-flex; align-items: center; gap: 8px; font-size: 20px !important; font-weight: 800; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif !important; color: #162033; letter-spacing: -.01em; line-height: 1.25; }
.kp-agent-hub-heading svg { color: var(--kp-primary); }
.kp-agent-tabs { display: flex; align-items: center; gap: 4px; margin-top: 10px; padding: 3px; border-radius: 10px; background: #F1F5F9; width: fit-content; }
.kp-agent-tab { border: 0; background: transparent; padding: 5px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; color: #64748B; cursor: pointer; font-family: inherit; }
.kp-agent-tab:hover { color: #1F2937; }
.kp-agent-tab-active, .kp-agent-tab-active:hover { background: #fff; color: var(--kp-primary); box-shadow: 0 1px 3px rgba(15, 23, 42, .08); }
.kp-agent-record { display: flex; flex-direction: column; gap: 8px; width: 100%; padding: 12px 13px; border-radius: 13px; border: 1px solid #E6ECF5; background: #FAFBFD; text-align: left; cursor: pointer; font-family: inherit; transition: background .15s, border-color .15s, box-shadow .15s; }
.kp-agent-record:hover { background: #fff; border-color: #C7D4FF; box-shadow: 0 4px 12px rgba(59, 91, 219, .07); }
.kp-agent-record-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-agent-record-feature { display: inline-flex; align-items: center; gap: 5px; min-width: 0; padding: 2px 8px; border-radius: 999px; background: #EEF2FF; color: #3730A3; font-size: 11px; font-weight: 700; }
.kp-agent-record-meta { display: inline-flex; align-items: center; gap: 7px; flex: none; }
.kp-agent-msg { display: flex; align-items: flex-start; gap: 8px; width: 100%; }
.kp-agent-msg-who { width: 40px; flex: none; margin-top: 1px; padding: 1px 0; border-radius: 6px; text-align: center; font-size: 10.5px; font-weight: 700; line-height: 1.5; }
.kp-agent-msg-user { background: #F1F5F9; color: #475569; }
.kp-agent-msg-bot { background: #EEF2FF; color: var(--kp-primary); }
.kp-agent-msg-text { flex: 1; min-width: 0; font-size: 12.5px; color: #334155; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
.kp-agent-msg-live { color: #1D4ED8; }
.kp-ai-run-error { display: flex; align-items: flex-start; gap: 8px; padding: 11px 12px; border-radius: 11px; background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; font-size: 12.5px; }
.kp-ai-run-error svg { flex: none; margin-top: 2px; }
.kp-ai-run-error strong { display: block; margin-bottom: 2px; }
.kp-ai-section { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 14px; background: #fff; border: 1px solid #E6ECF5; box-shadow: 0 2px 8px rgba(15, 23, 42, .02); }
.kp-ai-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-ai-section-title { margin: 0; font-size: 14px; font-weight: 700; color: #1E293B; }
.kp-ai-section-meta { font-size: 11px; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-ai-stages { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.kp-ai-stage { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 7px 8px; border-radius: 10px; border: 1px solid #E8EDF5; background: #FAFBFD; font-size: 11.5px; font-weight: 600; color: #64748B; line-height: 1.3; }
.kp-ai-stage-num { width: 19px; height: 19px; border-radius: 50%; display: inline-grid; place-items: center; background: #EDF1F7; color: #64748B; font-size: 10.5px; font-weight: 700; flex: none; }
.kp-ai-stage-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-ai-stage-done { border-color: #D7F2E1; background: #F5FCF8; color: #15803D; }
.kp-ai-stage-done .kp-ai-stage-num { background: #DCFCE7; color: #15803D; }
.kp-ai-stage-running { border-color: #C7D6FE; background: #F1F5FF; color: #1D4ED8; box-shadow: 0 0 0 3px rgba(59, 91, 219, .05); }
.kp-ai-stage-running .kp-ai-stage-num { background: #fff; border: 1px solid #DBEAFE; }
.kp-ai-stage-running .kp-ai-spinner { width: 10px; height: 10px; border-width: 1.8px; }
.kp-ai-stage-warning { border-color: #FDE68A; background: #FFFBEB; color: #92400E; }
.kp-ai-stage-warning .kp-ai-stage-num { background: #FEF3C7; color: #92400E; }
.kp-ai-stage-error { border-color: #FECACA; background: #FEF2F2; color: #991B1B; }
.kp-ai-stage-error .kp-ai-stage-num { background: #FEE2E2; color: #DC2626; }
.kp-ai-stage-skipped { opacity: .55; }
.kp-ai-timeline { display: flex; flex-direction: column; }
.kp-ai-timeline-empty { font-size: 12px; color: #64748B; padding: 10px 12px; border-radius: 10px; background: #FAFBFD; border: 1px dashed #E2E8F0; }
.kp-ai-timeline-row { position: relative; display: flex; gap: 10px; padding: 5px 0 9px; }
.kp-ai-timeline-row:last-child { padding-bottom: 2px; }
.kp-ai-timeline-row:not(:last-child)::before { content: ""; position: absolute; left: 9.5px; top: 27px; bottom: 0; width: 1px; background: #E5EAF3; }
.kp-ai-timeline-rail { position: relative; z-index: 1; flex: none; width: 20px; display: flex; justify-content: center; padding-top: 2px; }
.kp-ai-timeline-body { min-width: 0; flex: 1; }
.kp-ai-timeline-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.kp-ai-timeline-head strong { font-size: 12.5px; font-weight: 600; color: #334155; line-height: 1.45; }
.kp-ai-timeline-latest .kp-ai-timeline-head strong { color: #1E293B; font-weight: 700; }
.kp-ai-timeline-time { flex: none; font-size: 10.5px; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-ai-timeline-detail { font-size: 11.5px; color: #64748B; margin-top: 2px; line-height: 1.55; word-break: break-word; }
.kp-ai-timeline-warning .kp-ai-timeline-head strong { color: #92400E; }
.kp-ai-timeline-error .kp-ai-timeline-head strong { color: #991B1B; }
.kp-ai-node-icon { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; flex: none; }
.kp-ai-node-done { background: #DCFCE7; color: #15803D; }
.kp-ai-node-running { background: #DBEAFE; color: #1D4ED8; }
.kp-ai-node-warning { background: #FEF3C7; color: #B45309; }
.kp-ai-node-error { background: #FEE2E2; color: #DC2626; }
.kp-ai-node-pending { background: #F1F5F9; }
.kp-ai-dot { width: 6px; height: 6px; border-radius: 50%; background: #94A3B8; }
.kp-ai-spinner { width: 12px; height: 12px; border-radius: 50%; border: 2px solid #BFDBFE; border-top-color: #2563EB; animation: kp-ai-spin .8s linear infinite; display: inline-block; }
@keyframes kp-ai-spin { to { transform: rotate(360deg); } }
.kp-ai-result-summary { margin: 0; font-size: 12px; color: #475569; line-height: 1.6; }
.kp-ai-result-structured { gap: 12px; }
.kp-ai-structured-fallback, .kp-ai-variant-empty { display: flex; flex-direction: column; gap: 8px; }
.kp-ai-variant-card, .kp-ai-structured-card { display: flex; flex-direction: column; gap: 11px; padding: 13px 14px; border-radius: 13px; background: #FBFCFE; border: 1px solid #E6ECF5; }
.kp-ai-structured-section { display: flex; flex-direction: column; gap: 6px; }
.kp-ai-structured-markdown { font-size: 13.5px; line-height: 1.75; color: #1E293B; word-break: break-word; }
.kp-ai-structured-list { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.7; color: #475569; }
.kp-ai-structured-reason { font-size: 13px; line-height: 1.7; color: #334155; }
.kp-ai-mastery-result-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-ai-mastery-result-number { display: flex; align-items: baseline; gap: 2px; font-size: 32px; font-weight: 850; color: #1E2A56; line-height: 1.1; }
.kp-ai-mastery-result-number span { font-size: 15px; color: #64748B; font-weight: 600; }
.kp-ai-mastery-result-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-ai-variant-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-ai-variant-stars { font-size: 13px; letter-spacing: 1px; color: #E0A100; line-height: 1; }
.kp-ai-variant-stem { font-size: 14px; line-height: 1.75; color: #1E293B; }
.kp-ai-variant-reveal { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; padding: 2px 0; font-size: 12px; font-weight: 700; color: var(--kp-primary); cursor: pointer; font-family: inherit; }
.kp-ai-variant-reveal:hover { color: var(--kp-primary-hover); }
.kp-ai-variant-answer { display: flex; flex-direction: column; gap: 9px; padding: 11px 12px; border-radius: 11px; background: #F7F9FF; border: 1px solid #E0E7FF; font-size: 13px; line-height: 1.7; color: #334155; }
.kp-ai-variant-answer strong { display: block; margin-bottom: 2px; font-size: 11.5px; color: #475569; letter-spacing: .02em; }
.kp-ai-variant-rationale { font-size: 12px; color: #64748B; line-height: 1.6; background: #F8FAFC; border: 1px dashed #E2E8F0; border-radius: 9px; padding: 8px 10px; }
.kp-ai-variant-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-ai-variant-raw { font-size: 12px; color: #64748B; }
.kp-ai-variant-raw summary { cursor: pointer; font-weight: 600; }
.kp-ai-variant-json { margin: 8px 0 0; padding: 10px; border-radius: 9px; background: #0F172A; color: #E2E8F0; font-size: 11px; line-height: 1.55; overflow: auto; max-height: 260px; white-space: pre-wrap; word-break: break-word; }
.kp-ai-artifacts { display: flex; flex-direction: column; gap: 8px; }
.kp-ai-artifact-item { display: flex; flex-direction: column; gap: 6px; }
.kp-ai-artifact-card { display: flex; align-items: center; gap: 11px; padding: 11px 12px; border: 1px solid #E6ECF5; border-radius: 12px; background: #FBFCFE; transition: border-color .16s, background .16s, box-shadow .16s; }
.kp-ai-artifact-card:hover { border-color: #D4DEF3; background: #fff; }
.kp-ai-artifact-card-open { border-color: #C7D4FF; background: #fff; border-bottom-left-radius: 0; border-bottom-right-radius: 0; margin-bottom: -6px; }
.kp-ai-artifact-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex: none; }
.kp-ai-artifact-icon-doc { background: #EEF2FF; color: var(--kp-primary); border: 1px solid #E0E7FF; }
.kp-ai-artifact-icon-note { background: #F5F3FF; color: #6D28D9; border: 1px solid #EDE9FE; }
.kp-ai-artifact-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.kp-ai-artifact-title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-ai-artifact-title-row strong { font-size: 12.5px; font-weight: 700; color: #1F2937; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-ai-artifact-kind { font-size: 10px; padding: 1px 6px; border-radius: 5px; background: #F1F5F9; color: #64748B; line-height: 1.4; }
.kp-ai-artifact-size { font-size: 10.5px; color: #94A3B8; font-variant-numeric: tabular-nums; }
.kp-ai-artifact-desc { font-size: 11.5px; color: #64748B; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kp-ai-artifact-actions { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-left: auto; }
.kp-ai-artifact-actions .kp-btn { height: 32px; min-height: 32px; padding: 0 11px; font-size: 12px; line-height: 1; border-radius: 8px; box-shadow: none; }
.kp-ai-artifact-actions .kp-btn-primary { box-shadow: 0 3px 10px rgba(59, 91, 219, .18); }
.kp-ai-artifact-actions a.kp-btn, .kp-ai-artifact-actions a.kp-btn:hover { text-decoration: none; }
.kp-ai-md-panel { margin-top: 0; padding: 12px 14px; border: 1px solid #C7D4FF; border-top: 0; border-radius: 0 0 12px 12px; background: #fff; max-height: 320px; overflow-y: auto; font-size: 12px; color: #334155; line-height: 1.65; }
.kp-ai-drawer-footer { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; border-top: 1px solid #E7ECF4; background: rgba(255, 255, 255, .95); backdrop-filter: blur(10px); }
.kp-ai-footer-hint { font-size: 11px; color: #64748B; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-ai-footer-actions { flex: none; display: flex; align-items: center; gap: 8px; }
.kp-ai-footer-actions .kp-btn { min-height: 34px; padding: 6px 12px; }
.kp-ai-stop-btn { border-color: transparent; }

/* Permanent topbar Agent icon button: fixed 36x36 footprint, glyph and icon colors never change by status */
.kp-agent-top-entry { position: relative; display: inline-flex; align-items: center; flex: none; width: 36px; height: 36px; }
.kp-agent-top-btn { width: 36px !important; height: 36px; min-width: 36px; flex: none; padding: 0 !important; border-radius: 10px !important; border-color: transparent !important; background: transparent !important; color: #475569 !important; box-shadow: none !important; }
.kp-agent-top-btn:hover { background: #F1F5F9 !important; color: #1F2937 !important; }
.kp-agent-top-btn-open, .kp-agent-top-btn-open:hover { background: var(--kp-primary-soft) !important; color: var(--kp-primary) !important; }
.kp-agent-top-btn svg { width: 19px !important; height: 19px !important; transform: none !important; transition: none !important; }
.kp-agent-top-iconbox { position: relative; width: 20px; height: 20px; display: grid; place-items: center; flex: none; }
.kp-agent-blocks { position: absolute; inset: -8px; display: grid; grid-template-columns: repeat(5, 1fr); grid-template-rows: repeat(5, 1fr); gap: 2px; pointer-events: none; }
.kp-agent-block { display: block; border-radius: 1.5px; background: #BCC9FF; opacity: .22; transform: scale(.5); animation: kp-agent-block 1.45s linear infinite; will-change: transform, opacity; }
@keyframes kp-agent-block {
  0% { opacity: .22; transform: scale(.5); background: #BCC9FF; }
  9% { opacity: 1; transform: scale(1); background: #3B5BDB; }
  22% { opacity: .5; transform: scale(.78); background: #6D83F2; }
  40%, 100% { opacity: .22; transform: scale(.5); background: #BCC9FF; }
}
.kp-ai-notice { position: absolute; top: calc(100% + 10px); right: 0; width: 304px; max-width: calc(100vw - 24px); padding: 12px 13px 10px; border-radius: 14px; background: rgba(255, 255, 255, .98); backdrop-filter: blur(14px); border: 1px solid #DCE4FF; box-shadow: 0 16px 40px rgba(15, 23, 42, .16), 0 3px 10px rgba(15, 23, 42, .06); z-index: 80; animation: kp-ai-notice-in .22s cubic-bezier(.22, 1, .36, 1) both; color: #1F2937; font-size: 12px; line-height: 1.5; }
@keyframes kp-ai-notice-in { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
.kp-ai-notice-succeeded { border-color: #BBF7D0; }
.kp-ai-notice-succeeded .kp-ai-notice-track > span { background: linear-gradient(90deg, #4ADE80, #16A34A); }
.kp-ai-notice-failed { border-color: #FECACA; }
.kp-ai-notice-failed .kp-ai-notice-track > span { background: #EF4444; }
.kp-ai-notice-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; }
.kp-ai-notice-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 700; color: var(--kp-primary); }
.kp-ai-notice-succeeded .kp-ai-notice-label { color: #15803D; }
.kp-ai-notice-failed .kp-ai-notice-label { color: #DC2626; }
.kp-ai-live-dot { width: 6px; height: 6px; border-radius: 50%; background: #3B5BDB; box-shadow: 0 0 0 3px rgba(59, 91, 219, .14); }
.kp-ai-notice-count { font-size: 10.5px; color: #64748B; font-variant-numeric: tabular-nums; }
.kp-ai-notice-close { margin-left: auto; width: 22px; height: 22px; border: 0; border-radius: 7px; background: transparent; color: #94A3B8; display: grid; place-items: center; cursor: pointer; }
.kp-ai-notice-close:hover { background: #F1F5F9; color: #475569; }
.kp-ai-notice-title { font-size: 12.5px; font-weight: 700; color: #1E293B; line-height: 1.45; word-break: break-word; }
.kp-ai-notice-detail { margin-top: 3px; font-size: 11.5px; color: #64748B; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kp-ai-notice-track { margin-top: 9px; height: 4px; border-radius: 999px; background: #EEF2F8; overflow: hidden; }
.kp-ai-notice-track > span { display: block; height: 100%; background: linear-gradient(90deg, #6366F1, #3B5BDB); border-radius: inherit; transition: width .4s ease; }
.kp-ai-notice-open { margin-top: 8px; padding: 0; border: 0; background: transparent; display: inline-flex; align-items: center; gap: 2px; font-size: 11.5px; font-weight: 700; color: var(--kp-primary); cursor: pointer; }
.kp-ai-notice-open:hover { color: var(--kp-primary-hover); }

@media (max-width: 760px) {
  .kp-ai-run-card { flex-direction: column; align-items: stretch; }
  .kp-ai-run-card-actions { justify-content: flex-end; }
}
.kp-ai-tutor-context { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border-radius: 12px; background: #FFFFFF !important; border: 1px solid var(--kp-border) !important; color: var(--kp-ink) !important; }
.kp-ai-tutor-context-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kp-ai-tutor-context-label { font-size: 12px; font-weight: 600; color: var(--kp-muted) !important; }
.kp-ai-tutor-stem { font-size: 14.5px; line-height: 1.8; color: var(--kp-ink) !important; }
.kp-ai-tutor-wrong { padding: 6px 10px; border-radius: 8px; background: #FFF7F7 !important; color: #9F1239 !important; font-size: 12.5px; }
.kp-ai-tutor-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.kp-ai-tutor-step { display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px; border-radius: 999px; font-size: 12px; background: #F1F5F9 !important; color: #64748B !important; border: 1px solid transparent !important; }
.kp-ai-tutor-step-done { background: #F0FDF4 !important; color: #15803D !important; }
.kp-ai-tutor-step-current { background: var(--kp-primary-soft) !important; color: var(--kp-primary) !important; border-color: #C7D2FE !important; font-weight: 600; }
.kp-ai-tutor-attempts { margin-left: auto; font-size: 12px; color: var(--kp-muted) !important; }
.kp-ai-tutor-lock { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 10px; background: #F8FAFC !important; border: 1px dashed #CBD5E1 !important; color: var(--kp-muted) !important; font-size: 12.5px; }
.kp-ai-tutor-unlocked { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 12px; background: #F0FDF4 !important; border: 1px solid #BBF7D0 !important; color: var(--kp-ink) !important; }
.kp-ai-tutor-unlocked-title { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13.5px; color: #15803D !important; }
.kp-ai-tutor-answer-row { background: #FFFFFF !important; color: var(--kp-ink) !important; border: 1px solid #DCFCE7 !important; border-radius: 8px; padding: 8px 10px; }
.kp-ai-tutor-answer-row strong { display: block; font-size: 12px; color: var(--kp-muted) !important; margin-bottom: 4px; }
.kp-ai-tutor-done-tip { margin: 0; font-size: 12.5px; color: #15803D !important; }
.kp-ai-tutor-prereq { display: flex; flex-direction: column; gap: 8px; padding: 11px 13px; border-radius: 12px; background: #FFFFFF !important; border: 1px solid var(--kp-border) !important; color: var(--kp-ink) !important; }
.kp-ai-tutor-prereq-head { display: flex; align-items: center; justify-content: space-between; color: var(--kp-ink) !important; font-size: 13px; }
.kp-ai-tutor-prereq-list { display: flex; flex-wrap: wrap; gap: 6px; }
.kp-ai-tutor-prereq-item { display: inline-flex; align-items: center; padding: 4px 9px; border-radius: 999px; font-size: 12px; background: var(--kp-primary-soft) !important; color: var(--kp-ink) !important; border: 1px solid #E0E7FF !important; }
.kp-ai-tutor-prereq-empty { margin: 0; font-size: 12.5px; color: var(--kp-muted) !important; }
.kp-ai-tutor-prereq-actions { display: flex; justify-content: flex-end; }
.kp-ai-tutor-thread { display: flex; flex-direction: column; gap: 12px; }
.kp-ai-tutor-msg-user { align-self: flex-end; max-width: 86%; padding: 9px 12px; border-radius: 12px 12px 4px 12px; background: var(--kp-primary-soft) !important; color: var(--kp-ink) !important; border: 1px solid #E0E7FF !important; line-height: 1.65; white-space: pre-wrap; word-break: break-word; }
.kp-ai-tutor-msg-optimistic { opacity: .7; }
.kp-ai-tutor-msg-ai { align-self: flex-start; display: flex; align-items: flex-start; gap: 8px; max-width: 94%; }
.kp-ai-tutor-avatar { flex: none; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--kp-primary) !important; color: #FFFFFF !important; font-size: 11px; font-weight: 700; }
.kp-ai-tutor-msg-body { background: #FFFFFF !important; color: var(--kp-ink) !important; border: 1px solid var(--kp-border) !important; border-radius: 4px 12px 12px 12px; padding: 9px 12px; line-height: 1.7; word-break: break-word; }
.kp-ai-tutor-msg-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 10.5px; color: var(--kp-muted) !important; }
.kp-ai-tutor-meta-tag { padding: 1px 6px; border-radius: 4px; background: #F1F5F9 !important; color: #64748B !important; }
.kp-ai-tutor-meta-unlock { background: #F0FDF4 !important; color: #15803D !important; }
.kp-ai-tutor-thinking { align-self: flex-start; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border-radius: 12px; background: #FFFFFF !important; color: var(--kp-muted) !important; border: 1px solid var(--kp-border) !important; font-size: 12.5px; }
.kp-ai-tutor-thinking-label { font-weight: 600; color: var(--kp-ink) !important; }
.kp-ai-tutor-thinking-detail { color: var(--kp-muted) !important; }
.kp-ai-tutor-turn-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 10px; background: var(--kp-red-soft) !important; color: #B91C1C !important; border: 1px solid #FECACA !important; font-size: 12.5px; }
.kp-ai-badge-waiting { background: #FFFBEB !important; color: #B45309 !important; border-color: #FDE68A !important; }
.kp-ai-notice-waiting { border-color: #FDE68A !important; }
.kp-ai-drawer-footer-tutor { flex-direction: column !important; align-items: stretch !important; gap: 10px; }
.kp-ai-tutor-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.kp-ai-tutor-chip { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 999px; font-size: 12px; cursor: pointer; background: #F8FAFC !important; color: var(--kp-ink) !important; border: 1px solid #E2E8F0 !important; }
.kp-ai-tutor-chip:hover:not(:disabled) { background: #F1F5F9 !important; }
.kp-ai-tutor-chip:disabled { opacity: .55; cursor: not-allowed; }
.kp-ai-tutor-chip-active { background: var(--kp-primary-soft) !important; color: var(--kp-primary) !important; border-color: #C7D2FE !important; }
.kp-ai-tutor-chip-warn { background: #FFFBEB !important; color: #B45309 !important; border-color: #FDE68A !important; }
.kp-ai-tutor-chip-primary { background: var(--kp-primary-soft) !important; color: var(--kp-primary) !important; border-color: #C7D2FE !important; font-weight: 600; }
.kp-ai-tutor-input-row { display: flex; align-items: center; gap: 8px; }
.kp-ai-tutor-input { flex: 1; min-width: 0; height: 36px; padding: 0 11px; border-radius: 8px; font-size: 13px; background: #FFFFFF !important; color: var(--kp-ink) !important; border: 1px solid #CBD5E1 !important; }
.kp-ai-tutor-input:focus { outline: 2px solid #C7D2FE; border-color: var(--kp-primary) !important; }
.kp-ai-tutor-send { flex: none; }
.kp-ai-tutor-footer-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; width: 100%; }
@media (max-width: 560px) {
  .kp-ai-drawer { border-radius: 0 !important; border-left: 0 !important; }
  .kp-ai-drawer-head { padding: 14px 16px 12px; }
  .kp-ai-drawer-body { padding: 12px 14px 16px; }
  .kp-ai-stages { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kp-ai-artifact-card { flex-wrap: wrap; }
  .kp-ai-artifact-actions { width: calc(100% - 47px); margin-left: 47px; justify-content: flex-end; }
  .kp-ai-drawer-footer { padding: 11px 14px; }
  .kp-ai-footer-hint { display: none; }
  .kp-ai-footer-actions { width: 100%; justify-content: flex-end; flex-wrap: wrap; }
  .kp-ai-tutor-context { padding: 10px 11px; }
  .kp-ai-tutor-attempts { margin-left: 0; width: 100%; }
  .kp-ai-tutor-msg-user, .kp-ai-tutor-msg-ai { max-width: 100%; }
  .kp-ai-tutor-chip { font-size: 11.5px; padding: 4px 8px; }
  .kp-ai-tutor-footer-row .kp-ai-footer-hint { display: none; }
  .kp-ai-tutor-footer-row .kp-ai-footer-actions { width: 100%; justify-content: flex-end; }
}
/* ---------------------------- Review plan (今日复习计划) ---------------------------- */
.kp-rp { gap: 14px; }
.kp-rp-page { display: flex; flex-direction: column; gap: 14px; }
.kp-rp-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.kp-rp-tiny { font-size: 12px; color: var(--kp-muted); }
.kp-rp-center { text-align: center; margin: 2px 0 0; }
.kp-rp-spacer { flex: 1; }
.kp-rp-note { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 10px; font-size: 12.5px; line-height: 1.55; border: 1px solid var(--kp-border); background: #F8FAFC; color: #475569; }
.kp-rp-note-amber { background: var(--kp-amber-soft); border-color: #FDE68A; color: #92400E; }
.kp-rp-note-blue { background: var(--kp-primary-soft); border-color: #C7D2FE; color: #1E3A8A; }
.kp-rp-errorbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 9px 12px; border-radius: 10px; background: var(--kp-red-soft); border: 1px solid #FECDD3; color: #9F1239; font-size: 12.5px; font-weight: 600; }
.kp-rp-chip { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--kp-border); background: #F1F5F9; color: #475569; font-weight: 600; white-space: nowrap; }
.kp-rp-chip-amber { background: var(--kp-amber-soft); color: #B45309; border-color: #FDE68A; }
.kp-rp-chip-blue { background: var(--kp-primary-soft); color: var(--kp-primary); border-color: #BAC8FF; }
.kp-rp-chip-green { background: var(--kp-green-soft); color: #15803D; border-color: #BBF7D0; }
.kp-rp-chip-gray { background: #F1F5F9; color: #475569; border-color: var(--kp-border); }
.kp-rp-act { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 7px; background: #F1F5F9; color: #475569; border: 1px solid var(--kp-border); white-space: nowrap; }
.kp-rp-act-tutor { background: var(--kp-indigo-soft); color: var(--kp-indigo); border-color: #C7D2FE; }
.kp-rp-act-recall { background: var(--kp-primary-soft); color: var(--kp-primary); border-color: #BAC8FF; }
.kp-rp-act-variant { background: #ECFEFF; color: #0E7490; border-color: #A5F3FC; }
.kp-rp-act-codo { background: var(--kp-green-soft); color: #15803D; border-color: #BBF7D0; }

.kp-rp-hero { position: relative; overflow: hidden; background: linear-gradient(135deg, #EEF2FF 0%, #FFFFFF 58%); border: 1px solid #DBE3FF; border-radius: 18px; padding: 20px 22px 18px; box-shadow: var(--kp-shadow); }
.kp-rp-hero-kicker { display: flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 700; color: #4C5FBF; }
.kp-rp-hero-title { margin: 8px 0 0; font-size: 29px; font-weight: 850; letter-spacing: -.02em; line-height: 1.2; text-wrap: balance; }
.kp-rp-hero-num { color: var(--kp-primary); font-variant-numeric: tabular-nums; }
.kp-rp-hero-sub { margin: 6px 0 0; font-size: 13.5px; color: #475569; }
.kp-rp-hero-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 16px; }
.kp-rp-hero-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12.5px; color: #475569; }
.kp-rp-hero-meta span { display: inline-flex; align-items: center; gap: 4px; }
.kp-rp-pips { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.kp-rp-pip { width: 26px; height: 26px; border-radius: 9px; display: grid; place-items: center; font-size: 12px; font-weight: 800; border: 1px solid var(--kp-border); background: #fff; color: var(--kp-muted); }
.kp-rp-pip-now { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; box-shadow: 0 0 0 4px rgba(59, 91, 219, .12); }
.kp-rp-pip-done { background: var(--kp-green-soft); border-color: #BBF7D0; color: #15803D; }
.kp-rp-pip-skip { background: #F1F5F9; color: var(--kp-muted); text-decoration: line-through; }
.kp-rp-pip-focus { border-color: #FDE68A; }

.kp-rp-list { display: flex; flex-direction: column; gap: 10px; }
.kp-rp-item { display: flex; gap: 12px; align-items: flex-start; background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; padding: 14px 16px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); text-align: left; }
button.kp-rp-item-btn { width: 100%; font: inherit; color: inherit; cursor: pointer; appearance: none; -webkit-appearance: none; transition: border-color .15s, box-shadow .15s; }
button.kp-rp-item-btn:hover { border-color: #BAC8FF; box-shadow: var(--kp-shadow); }
.kp-rp-item-focus { border-color: #F6DFA8; background: linear-gradient(180deg, #FFFDF6 0%, #FFFFFF 62%); position: relative; overflow: hidden; }
.kp-rp-item-focus::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: linear-gradient(180deg, #F59E0B, #FBBF24); }
.kp-rp-item-done { background: #F8FAFC; }
.kp-rp-item-done .kp-rp-stem, .kp-rp-item-skipped .kp-rp-stem { color: #475569; }
.kp-rp-item-skipped { opacity: .82; }
.kp-rp-lvl { flex: none; width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; font-weight: 850; font-size: 15px; background: var(--kp-primary-soft); color: var(--kp-primary); border: 1px solid #BAC8FF; }
.kp-rp-item-focus .kp-rp-lvl { background: var(--kp-amber-soft); color: #B45309; border-color: #FDE68A; }
.kp-rp-lvl-done { background: var(--kp-green-soft); color: #15803D; border-color: #BBF7D0; }
.kp-rp-lvl-skipped { background: #F1F5F9; color: var(--kp-muted); border-color: var(--kp-border); }
.kp-rp-main { min-width: 0; flex: 1; display: block; }
.kp-rp-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 5px; }
.kp-rp-tag { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--kp-border); background: #F1F5F9; color: #475569; }
.kp-rp-stem { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 14.5px; font-weight: 600; line-height: 1.6; color: #1E293B; }
.kp-rp-why { display: flex; align-items: flex-start; gap: 5px; margin-top: 6px; font-size: 12.5px; color: #475569; line-height: 1.5; }
.kp-rp-why svg { flex: none; margin-top: 2.5px; color: var(--kp-primary); }
.kp-rp-item-focus .kp-rp-why svg { color: var(--kp-amber); }
.kp-rp-side { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; padding-top: 2px; }
.kp-rp-time { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; color: var(--kp-muted); white-space: nowrap; }
.kp-rp-time-inline { display: none; }
.kp-rp-go { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: #F1F5F9; color: #475569; border: 1px solid var(--kp-border); }
button.kp-rp-item-btn:hover .kp-rp-go { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; }
.kp-rp-done-tag { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 700; color: #15803D; }
.kp-rp-done-warn { color: #B45309; }
.kp-rp-done-muted { color: var(--kp-muted); font-weight: 600; }
.kp-rp-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 2px 4px 0; }
.kp-rp-link { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 600; color: var(--kp-primary); background: transparent; border: 0; padding: 0; cursor: pointer; }
.kp-rp-link:hover { text-decoration: underline; }

.kp-rp-basis { display: flex; flex-direction: column; gap: 8px; }
.kp-rp-basis-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-rp-basis-title { margin: 0; font-size: 14.5px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px; }
.kp-rp-basis-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.kp-rp-basis-item { border-top: 1px dashed var(--kp-border); padding-top: 9px; display: flex; flex-direction: column; gap: 5px; }
.kp-rp-basis-item:first-of-type { border-top: 0; padding-top: 0; }
.kp-rp-basis-stem { font-size: 12.5px; color: #475569; display: flex; gap: 6px; align-items: baseline; }
.kp-rp-sid { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--kp-muted); flex: none; }
.kp-rp-basis-chips { display: flex; flex-wrap: wrap; gap: 5px; }

.kp-rp-skel { background: linear-gradient(90deg, #EEF1F6 25%, #F7F9FC 37%, #EEF1F6 63%); background-size: 400% 100%; animation: kp-rp-shimmer 1.35s ease infinite; border-radius: 10px; }
@keyframes kp-rp-shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
.kp-rp-skel-line { height: 14px; }
.kp-rp-skel-title { height: 30px; width: 54%; margin-top: 12px; }
.kp-rp-skel-hero { padding: 22px; border-radius: 18px; border: 1px solid var(--kp-border); background: #fff; }
.kp-rp-skel-item { display: flex; gap: 12px; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--kp-border); background: #fff; }
.kp-rp-skel-num { width: 34px; height: 34px; border-radius: 11px; flex: none; }
.kp-rp-skel-main { flex: 1; display: flex; flex-direction: column; gap: 8px; }
.kp-rp-loading { display: flex; align-items: center; gap: 8px; justify-content: center; color: #475569; font-size: 13px; font-weight: 600; padding: 4px 0 2px; margin-top: 14px; }
.kp-rp-spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #BAC8FF; border-top-color: var(--kp-primary); animation: kp-rp-spin .8s linear infinite; display: inline-block; flex: none; }
@keyframes kp-rp-spin { to { transform: rotate(360deg); } }

.kp-rp-empty { text-align: center; padding: 34px 20px 30px; }
.kp-rp-empty-ico { width: 60px; height: 60px; margin: 0 auto 12px; border-radius: 20px; display: grid; place-items: center; background: #F1F5F9; color: #475569; border: 1px solid var(--kp-border); }
.kp-rp-error-card { border-color: #FECDD3; background: linear-gradient(180deg, #FFF8F9, #FFF); }
.kp-rp-error-card .kp-rp-empty-ico { background: var(--kp-red-soft); color: #BE123C; border-color: #FECDD3; }
.kp-rp-empty-title { margin: 0; font-size: 19px; letter-spacing: -.01em; text-wrap: balance; }
.kp-rp-empty-text { margin: 6px 0 16px; color: #475569; font-size: 13.5px; }
.kp-rp-empty-actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }

.kp-rp-session-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-rp-back { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: #475569; font-weight: 600; font-size: 13px; padding: 0; cursor: pointer; }
.kp-rp-back:hover { color: var(--kp-primary); }
.kp-rp-progress { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--kp-muted); font-weight: 600; }
.kp-rp-dots { display: inline-flex; gap: 4px; }
.kp-rp-dot { width: 18px; height: 5px; border-radius: 999px; background: var(--kp-border); }
.kp-rp-dot-done { background: var(--kp-green); }
.kp-rp-dot-now { background: var(--kp-primary); }
.kp-rp-dot-skip { background: #CBD5E1; }
.kp-rp-session-card { background: #fff; border: 1px solid var(--kp-border); border-radius: 18px; box-shadow: var(--kp-shadow); padding: 20px 22px; display: flex; flex-direction: column; gap: 12px; }
.kp-rp-session-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.kp-rp-session-stem { margin: 0; font-size: 19px; line-height: 1.85; color: #0F172A; font-weight: 650; }
.kp-rp-recall-hint { display: flex; align-items: flex-start; gap: 6px; font-size: 12.5px; color: #475569; background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 10px; padding: 8px 10px; }
.kp-rp-label { font-size: 12px; font-weight: 700; color: #475569; }
.kp-rp-textarea { width: 100%; min-height: 84px; resize: vertical; border: 1px solid #CBD5E1; border-radius: 12px; padding: 10px 12px; font-size: 15px; line-height: 1.6; background: #fff; color: #1F2937; font-family: inherit; }
.kp-rp-textarea:focus-visible { outline: 2px solid #93A7F5; outline-offset: 2px; }
.kp-rp-textarea:disabled { background: #F8FAFC; color: #475569; }
.kp-rp-hintbox { display: flex; align-items: flex-start; gap: 6px; font-size: 12.5px; color: #B45309; background: var(--kp-amber-soft); border: 1px solid #FDE68A; border-radius: 10px; padding: 8px 10px; }
.kp-rp-parent-judge { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 10px; border: 1px dashed #BAC8FF; border-radius: 10px; background: var(--kp-primary-soft); }
.kp-rp-pj-label { font-size: 12px; font-weight: 700; color: #1E3A8A; margin-right: 2px; }
.kp-rp-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-rp-primary-lg { padding: 11px 20px; font-size: 14.5px; border-radius: 11px; display: inline-flex; align-items: center; gap: 4px; }
.kp-rp-skip { border: 0; background: transparent; color: var(--kp-muted); font-size: 12.5px; padding: 4px 2px; cursor: pointer; }
.kp-rp-skip:hover { color: #BE123C; }
.kp-rp-modecard { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; }
.kp-rp-modeico { flex: none; width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; background: var(--kp-indigo-soft); color: var(--kp-indigo); border: 1px solid #C7D2FE; }
.kp-rp-modeico-codo { background: var(--kp-green-soft); color: #15803D; border-color: #BBF7D0; }
.kp-rp-modeico-variant { background: #ECFEFF; color: #0E7490; border-color: #A5F3FC; }
.kp-rp-modetitle { font-weight: 700; font-size: 14px; }
.kp-rp-modetext { font-size: 12.5px; color: #475569; margin-top: 2px; line-height: 1.55; }

.kp-rp-fb { border-radius: 16px; padding: 16px 18px; border: 1px solid var(--kp-border); display: flex; flex-direction: column; gap: 8px; }
.kp-rp-fb-correct { background: var(--kp-green-soft); border-color: #BBF7D0; }
.kp-rp-fb-wrong { background: var(--kp-red-soft); border-color: #FECDD3; }
.kp-rp-fb-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-rp-fb-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 800; padding: 3px 10px; border-radius: 999px; background: #fff; border: 1px solid currentColor; }
.kp-rp-fb-correct .kp-rp-fb-badge, .kp-rp-fb-correct .kp-rp-fb-title { color: #15803D; }
.kp-rp-fb-wrong .kp-rp-fb-badge, .kp-rp-fb-wrong .kp-rp-fb-title { color: #BE123C; }
.kp-rp-fb-title { font-weight: 800; font-size: 16px; }
.kp-rp-fb-detail { font-size: 13.5px; color: #475569; line-height: 1.65; }
.kp-rp-fb-next { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 700; color: #475569; background: rgba(255, 255, 255, .7); border-radius: 999px; padding: 3px 10px; align-self: flex-start; border: 1px solid rgba(15, 23, 42, .06); }

.kp-rp-summary-hero { text-align: center; padding: 26px 20px 22px; background: linear-gradient(160deg, #EEF2FF 0%, #FFFFFF 70%); border: 1px solid #DBE3FF; border-radius: 18px; box-shadow: var(--kp-shadow); }
.kp-rp-medal { width: 64px; height: 64px; margin: 0 auto 10px; border-radius: 50%; display: grid; place-items: center; background: var(--kp-green-soft); color: var(--kp-green); border: 2px solid #BBF7D0; box-shadow: 0 0 0 6px rgba(22, 163, 74, .07); }
.kp-rp-summary-title { margin: 0; font-size: 26px; letter-spacing: -.015em; text-wrap: balance; }
.kp-rp-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.kp-rp-stat { background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; padding: 12px 14px; text-align: center; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); }
.kp-rp-stat-num { font-size: 24px; font-weight: 850; line-height: 1.15; color: #1E2A56; font-variant-numeric: tabular-nums; }
.kp-rp-stat-num small { font-size: 12px; font-weight: 600; color: var(--kp-muted); margin-left: 2px; }
.kp-rp-stat-label { font-size: 12px; color: var(--kp-muted); margin-top: 2px; }
.kp-rp-sum-list { display: flex; flex-direction: column; }
.kp-rp-sum-row { display: flex; align-items: center; gap: 10px; padding: 10px 2px; border-top: 1px dashed var(--kp-border); }
.kp-rp-sum-row:first-child { border-top: 0; }
.kp-rp-sum-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; background: #CBD5E1; }
.kp-rp-sum-correct { background: var(--kp-green); }
.kp-rp-sum-wrong { background: var(--kp-amber); }
.kp-rp-sum-skipped { background: #CBD5E1; }
.kp-rp-sum-main { min-width: 0; flex: 1; }
.kp-rp-sum-stem { font-size: 13px; font-weight: 600; color: #1E293B; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kp-rp-sum-next { font-size: 12px; color: var(--kp-muted); margin-top: 1px; }
.kp-rp-bonus { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; background: #fff; border: 1px dashed #BAC8FF; border-radius: 14px; padding: 12px 14px; }
.kp-rp-bonus-title { font-weight: 700; font-size: 13.5px; display: inline-flex; align-items: center; gap: 6px; color: var(--kp-primary); }
.kp-rp-codo { display: flex; flex-direction: column; gap: 12px; }
.kp-rp-codo-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 13.5px; line-height: 1.65; color: #1E293B; }
.kp-rp-judge-row { display: flex; gap: 8px; flex-wrap: wrap; }
.kp-rp-judge-row .kp-btn { flex: 1; min-width: 90px; }

.kp-rp-setrow { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px dashed var(--kp-border); }
.kp-rp-set-hint { display: block; font-size: 12px; color: var(--kp-muted); margin-top: 2px; line-height: 1.5; }
.kp-rp-stepper { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; padding: 2px; }
.kp-rp-stepbtn { width: 32px; height: 32px; border: 0; background: transparent; border-radius: 8px; font-size: 17px; font-weight: 700; color: #475569; display: grid; place-items: center; cursor: pointer; }
.kp-rp-stepbtn:hover { background: #F1F5F9; color: #1F2937; }
.kp-rp-stepval { min-width: 62px; text-align: center; font-size: 13.5px; font-weight: 800; font-variant-numeric: tabular-nums; }
.kp-rp-setgroup { display: flex; flex-direction: column; gap: 6px; padding: 4px 0; }
.kp-rp-seg { display: flex; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; padding: 3px; gap: 3px; flex-wrap: wrap; }
.kp-rp-segbtn { border: 0; background: transparent; border-radius: 8px; padding: 6px 11px; font-size: 12.5px; font-weight: 600; color: #475569; cursor: pointer; white-space: nowrap; }
.kp-rp-segbtn-active { background: var(--kp-primary); color: #fff; }
.kp-rp-segbtn:hover:not(.kp-rp-segbtn-active) { background: #F1F5F9; color: #1F2937; }
.kp-ai-review-plan-list { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.kp-ai-review-plan-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; color: #1E293B; }

@media (max-width: 700px) {
  .kp-rp-hero { padding: 16px 16px 14px; }
  .kp-rp-hero-title { font-size: 24px; }
  .kp-rp-session-card { padding: 16px 15px; }
  .kp-rp-session-stem { font-size: 17px; line-height: 1.8; }
  .kp-rp-actions .kp-spacer, .kp-rp-spacer { display: none; }
  .kp-rp-stats { gap: 6px; }
  .kp-rp-stat { padding: 10px 8px; }
  .kp-rp-stat-num { font-size: 21px; }
}
@media (max-width: 560px) {
  .kp-rp-item { padding: 12px 12px; }
  .kp-rp-side { display: none; }
  .kp-rp-time-inline { display: inline-flex; margin-left: auto; }
  .kp-rp-hero-row .kp-rp-pips { margin-left: 0; }
  .kp-rp-back, .kp-rp-link, .kp-rp-skip { min-height: 36px; padding: 6px 4px; }
  .kp-rp-stepbtn { width: 36px; height: 36px; }
  .kp-rp-segbtn { min-height: 36px; }
  .kp-rp-fb-actions .kp-btn, .kp-rp-actions .kp-btn { flex: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .kp-settings-backdrop, .kp-settings-drawer, .kp-ai-drawer-backdrop, .kp-ai-drawer { transition-duration: .01ms !important; }
  .kp-settings-card, .kp-discard-bar, .kp-settings-spinner, .kp-settings-save-status-dirty .kp-settings-status-dot { animation: none !important; opacity: 1 !important; }
  .kp-settings-drawer *, .kp-settings-reset { transition-duration: 0s !important; }
  .kp-ai-drawer * { transition-duration: 0s !important; }
  .kp-ai-notice { animation: none !important; }
  .kp-agent-block { animation: none !important; opacity: .55 !important; transform: none !important; }
}
@media print {
  .kp-topbar, .kp-bottomnav, .kp-toast, .kp-modal-backdrop, .kp-settings-backdrop, .kp-ai-drawer-backdrop, .kp-lightbox-backdrop { display: none !important; }
  .kp-root, .kp-shell { overflow: visible !important; height: auto !important; background: #fff !important; }
  .kp-shell-inner { max-width: none; padding: 0 !important; }
}
/* Stage review */
.kp-sr-page { display: flex; flex-direction: column; gap: 14px; max-width: 900px; width: 100%; margin: 0 auto; padding: 0 0 24px; }
.kp-sr-wide { max-width: 1080px; }
.kp-sr-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.kp-sr-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.kp-sr-head-main { min-width: 0; }
.kp-sr-head .kp-sr-actions { margin-top: 2px; }
.kp-sr-head-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-sr-back { align-self: flex-start; border: 0; background: transparent; color: #475569; font-weight: 600; font-size: 13px; padding: 2px 0; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.kp-sr-back:hover { color: var(--kp-primary); }
.kp-sr-sub { margin: 6px 0 0; color: #475569; font-size: 13.5px; line-height: 1.6; }
.kp-sr-muted { color: #64748B; font-size: 12.5px; line-height: 1.55; }
.kp-sr-tiny { font-size: 12px; color: #64748B; line-height: 1.5; }
.kp-sr-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.kp-sr-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.kp-sr-row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-sr-stack { display: flex; flex-direction: column; gap: 12px; }
.kp-sr-card { background: var(--kp-card); border: 1px solid var(--kp-border); border-radius: 14px; padding: 18px 20px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.kp-sr-card-tight { padding: 12px 14px; }
.kp-sr-card-title { margin: 0; font-size: 14.5px; font-weight: 700; color: #1F2937; display: inline-flex; align-items: center; gap: 6px; }
.kp-sr-card-title-lg { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -.01em; color: #111827; }
.kp-sr-card-sub { margin: 4px 0 0; font-size: 12.5px; color: #64748B; line-height: 1.55; }
.kp-sr-divider { height: 1px; border: 0; background: var(--kp-border); margin: 4px 0; }
.kp-sr-section { display: flex; flex-direction: column; gap: 9px; }
.kp-sr-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-sr-section-title { margin: 0; font-size: 14.5px; font-weight: 700; color: #1F2937; display: inline-flex; align-items: center; gap: 6px; }
.kp-sr-form { display: flex; flex-direction: column; gap: 14px; }
.kp-sr-formblock { display: flex; flex-direction: column; gap: 6px; }
.kp-sr-label { display: block; font-size: 12px; font-weight: 700; color: #475569; }
.kp-sr-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 13px; color: #1F2937; }
.kp-sr-field > span:first-child { display: block; font-size: 12px; font-weight: 700; color: #475569; }
.kp-sr-row > .kp-sr-field { flex: 1 1 160px; }
.kp-sr-field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
.kp-sr-field-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.kp-sr-field-full { grid-column: 1 / -1; }
.kp-sr-field-hint { font-size: 11.5px; color: #64748B; line-height: 1.5; }
.kp-sr-field-error { font-size: 12px; color: #9F1239; display: flex; align-items: center; gap: 4px; }
.kp-sr-readonly { display: inline-flex; align-items: center; min-height: 38px; padding: 0 11px; border-radius: 10px; background: #F8FAFC; border: 1px solid var(--kp-border); color: #334155; font-size: 13.5px; }
.kp-sr-textarea { width: 100%; min-height: 96px; resize: vertical; font-family: inherit; line-height: 1.6; }
.kp-sr-check { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: #334155; line-height: 1.45; cursor: pointer; }
.kp-sr-check input { margin-top: 3px; accent-color: var(--kp-primary); }
.kp-sr-check-disabled { opacity: .55; cursor: not-allowed; }
.kp-sr-checklist { display: flex; flex-direction: column; gap: 8px; max-height: 230px; overflow: auto; padding: 10px; border: 1px solid var(--kp-border); border-radius: 12px; background: #F8FAFC; }
.kp-sr-privacy { margin: 0; padding: 10px 12px; border-radius: 12px; background: #F1F5F9; color: #475569; font-size: 12.5px; line-height: 1.55; }
.kp-sr-note { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 12px; font-size: 12.5px; line-height: 1.55; border: 1px solid var(--kp-border); background: #F8FAFC; color: #475569; }
.kp-sr-note > svg { flex: none; margin-top: 2px; }
.kp-sr-note > span { flex: 1; min-width: 0; }
.kp-sr-note-amber { background: #FFFBEB; border-color: #FDE68A; color: #92400E; }
.kp-sr-note-blue { background: #EEF2FF; border-color: #C7D2FE; color: #1E3A8A; }
.kp-sr-note-green { background: #F0FDF4; border-color: #BBF7D0; color: #166534; }
.kp-sr-note-rose { background: #FFF1F2; border-color: #FECDD3; color: #9F1239; }
.kp-sr-error { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 12px; background: #FFF1F2; border: 1px solid #FECDD3; color: #9F1239; font-size: 12.5px; line-height: 1.55; }
.kp-sr-source { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 9px 11px; border-radius: 11px; background: #F8FAFC; border: 1px solid var(--kp-border); color: #475569; font-size: 12px; line-height: 1.55; }
.kp-sr-source a { color: var(--kp-primary); text-decoration: underline; }
.kp-sr-source code { font-size: 11.5px; color: #334155; word-break: break-all; }
/* onboarding */
.kp-sr-onboard-card { padding: 22px; gap: 14px; }
.kp-sr-onboard-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.kp-sr-onboard-step { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border: 1px solid var(--kp-border); border-radius: 12px; background: #F8FAFC; }
.kp-sr-onboard-num { flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--kp-primary); color: #fff; display: grid; place-items: center; font-size: 13px; font-weight: 800; }
.kp-sr-onboard-step > div strong { display: block; font-size: 14px; color: #111827; }
.kp-sr-onboard-step > div span { display: block; margin-top: 2px; font-size: 12.5px; color: #475569; line-height: 1.55; }
/* wizard */
.kp-sr-wizard-steps { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-sr-wizard-step { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #64748B; padding: 5px 9px; border-radius: 999px; background: #fff; border: 1px solid var(--kp-border); }
.kp-sr-wizard-step-active { color: var(--kp-primary); border-color: #C7D2FE; background: #EEF2FF; }
.kp-sr-wizard-step-done { color: #15803D; border-color: #BBF7D0; background: #F0FDF4; }
.kp-sr-wizard-card { background: #fff; border: 1px solid var(--kp-border); border-radius: 18px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); padding: 22px; display: flex; flex-direction: column; gap: 16px; }
.kp-sr-wizard-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-sr-timeline-card { background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.kp-sr-timeline-track { position: relative; height: 8px; border-radius: 999px; background: var(--kp-border); }
.kp-sr-timeline-fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 999px; background: linear-gradient(90deg, var(--kp-primary), var(--kp-indigo)); }
.kp-sr-timeline-mark { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; background: #fff; border: 2px solid var(--kp-primary); transform: translate(-50%, -50%); }
.kp-sr-timeline-mark-today { width: 16px; height: 16px; background: var(--kp-amber); border-color: #fff; box-shadow: 0 0 0 2px var(--kp-amber); }
.kp-sr-timeline-labels { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11.5px; color: #64748B; }
.kp-sr-unit-list { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-unit-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 11px 13px; border: 1px solid var(--kp-border); border-radius: 12px; background: #fff; }
.kp-sr-unit-main { min-width: 0; flex: 1 1 180px; }
.kp-sr-unit-row .kp-input { flex: 1 1 180px; }
.kp-sr-unit-title { font-size: 13.5px; font-weight: 650; }
.kp-sr-unit-meta { font-size: 11.5px; color: #64748B; margin-top: 3px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-sr-select-sm { flex: none; width: 130px; }
.kp-sr-unit-row .kp-dd { width: 120px; flex: none; }
.kp-sr-unit-row .kp-dd-trigger { min-height: 38px; padding: 7px 9px 7px 11px; border-color: #D7DEE9; box-shadow: none; }
.kp-sr-unit-row .kp-dd-caret { width: 18px; height: 18px; background: transparent; }
/* chips */
.kp-sr-chips { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.kp-sr-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; line-height: 1.5; white-space: nowrap; background: #F1F5F9; color: #475569; border: 1px solid transparent; }
.kp-sr-chip-sm { font-size: 11px; padding: 1px 7px; }
.kp-sr-chip-focus { background: #FFFBEB; color: #92400E; border-color: #FDE68A; }
.kp-sr-chip-core, .kp-sr-chip-blue { background: #EEF2FF; color: var(--kp-primary); border-color: #C7D2FE; }
.kp-sr-chip-kind { background: #EEF2FF; color: #3730A3; border-color: #C7D2FE; }
.kp-sr-chip-green { background: #F0FDF4; color: #15803D; border-color: #BBF7D0; }
.kp-sr-chip-rose { background: #FFF1F2; color: #9F1239; border-color: #FECDD3; }
.kp-sr-chip-teal { background: #ECFEFF; color: #0E7490; border-color: #A5F3FC; }
.kp-sr-chip-amber { background: #FFFBEB; color: #92400E; border-color: #FDE68A; }
.kp-sr-chip-muted { background: #F1F5F9; color: #475569; border-color: var(--kp-border); }
.kp-sr-chip-button { cursor: pointer; font: inherit; font-size: 12px; padding: 5px 10px; border-color: var(--kp-border); background: #fff; }
.kp-sr-chip-button:hover { border-color: #C7D2FE; }
.kp-sr-chip-button-active { background: #EEF2FF; color: var(--kp-primary); border-color: #C7D2FE; }
/* today */
.kp-sr-plan-bars { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-plan-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 12px; background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 12px; }
.kp-sr-plan-bar-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.kp-sr-plan-bar-title { font-size: 13px; font-weight: 700; color: #1F2937; }
.kp-sr-plan-bar-meta { font-size: 12px; color: #64748B; }
.kp-sr-plan-bar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-sr-plan-list { display: flex; flex-direction: column; gap: 10px; }
.kp-sr-task-list { display: flex; flex-direction: column; gap: 10px; }
.kp-sr-task { display: flex; gap: 12px; align-items: flex-start; width: 100%; background: #fff; border: 1px solid var(--kp-border); border-radius: 14px; padding: 14px 16px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); text-align: left; font: inherit; color: inherit; }
.kp-sr-task-btn { cursor: pointer; appearance: none; transition: border-color .15s, box-shadow .15s; }
.kp-sr-task-btn:hover { border-color: #C7D2FE; box-shadow: 0 2px 8px rgba(15, 23, 42, .06), 0 1px 2px rgba(15, 23, 42, .03); }
.kp-sr-task-focus { border-color: #F6DFA8; background: linear-gradient(180deg, #FFFDF6 0%, #FFFFFF 62%); position: relative; overflow: hidden; }
.kp-sr-task-focus::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: linear-gradient(180deg, #F59E0B, #FBBF24); }
.kp-sr-task-done, .kp-sr-task-skipped { background: #F8FAFC; box-shadow: none; }
.kp-sr-task-done .kp-sr-task-topic, .kp-sr-task-skipped .kp-sr-task-topic { color: #475569; }
.kp-sr-task-skipped { opacity: .82; }
.kp-sr-task-mark { flex: none; width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; font-weight: 800; font-size: 14px; background: #EEF2FF; color: var(--kp-primary); border: 1px solid #C7D2FE; }
.kp-sr-task-focus .kp-sr-task-mark { background: #FFFBEB; color: #92400E; border-color: #FDE68A; }
.kp-sr-task-mark-done { background: #F0FDF4; color: #15803D; border-color: #BBF7D0; }
.kp-sr-task-mark-skip { background: #F1F5F9; color: #64748B; border-color: var(--kp-border); }
.kp-sr-task-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.kp-sr-task-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.kp-sr-task-topic { font-size: 14.5px; font-weight: 650; line-height: 1.5; color: #111827; }
.kp-sr-task-why { display: flex; align-items: flex-start; gap: 5px; font-size: 12.5px; color: #475569; line-height: 1.5; }
.kp-sr-task-why svg { flex: none; margin-top: 2.5px; color: var(--kp-primary); }
.kp-sr-task-focus .kp-sr-task-why svg { color: var(--kp-amber); }
.kp-sr-task-meta { font-size: 12px; color: #64748B; }
.kp-sr-task-side { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 5px; color: #64748B; }

.kp-sr-task-go { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: #F1F5F9; color: #475569; border: 1px solid var(--kp-border); }
.kp-sr-task-btn:hover .kp-sr-task-go { background: var(--kp-primary); border-color: var(--kp-primary); color: #fff; }
.kp-sr-task-done-tag { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 700; color: #15803D; }
.kp-sr-task-done-tag-muted { color: #64748B; font-weight: 600; }
.kp-sr-plan-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 2px 2px 0; }
.kp-sr-basis { background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 14px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.kp-sr-basis-item { border-top: 1px dashed var(--kp-border); padding-top: 9px; display: flex; flex-direction: column; gap: 5px; }
.kp-sr-basis-item:first-of-type { border-top: 0; padding-top: 0; }
.kp-sr-basis-row { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; color: #475569; }
.kp-sr-basis-row code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: #64748B; }
/* hero/summary */
.kp-sr-hero { padding: 20px 22px 18px; border-radius: 18px; background: linear-gradient(135deg, #EEF2FF 0%, #FFFFFF 60%); border: 1px solid #DBE3FF; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); }
.kp-sr-hero-done { background: linear-gradient(135deg, #F0FDF4 0%, #FFFFFF 64%); border-color: #BBF7D0; }
.kp-sr-hero-icon { width: 44px; height: 44px; border-radius: 14px; background: var(--kp-green); color: #fff; display: grid; place-items: center; margin-bottom: 4px; }
.kp-sr-hero-done .kp-sr-hero-icon { border-radius: 14px; background: var(--kp-primary); }
.kp-sr-summary-hero { background: linear-gradient(135deg, #F0FDF4 0%, #FFFFFF 64%); border: 1px solid #BBF7D0; border-radius: 18px; padding: 22px; text-align: left; display: flex; flex-direction: column; gap: 4px; }
.kp-sr-summary-icon { width: 44px; height: 44px; border-radius: 14px; background: var(--kp-green); color: #fff; display: grid; place-items: center; margin-bottom: 6px; }
.kp-sr-summary-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.kp-sr-summary-stat { background: #fff; border: 1px solid var(--kp-border); border-radius: 12px; padding: 11px 12px; }
.kp-sr-summary-stat strong { display: block; font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; color: #111827; }
.kp-sr-summary-stat span { font-size: 11.5px; color: #64748B; }
/* empty/loading */
.kp-sr-loading-card { display: flex; flex-direction: column; gap: 12px; }
.kp-sr-skel { height: 96px; border-radius: 14px; background: linear-gradient(90deg, #EEF2F7 0%, #F8FAFC 50%, #EEF2F7 100%); background-size: 200% 100%; animation: kp-sr-shimmer 1.4s ease-in-out infinite; }
.kp-sr-skel-sm { height: 48px; }
.kp-sr-skel-hero { height: 150px; border-radius: 18px; }
.kp-sr-skel-row { height: 74px; border-radius: 14px; }
@keyframes kp-sr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .kp-sr-skel { animation: none; } }
.kp-sr-generating { position: relative; display: flex; align-items: center; justify-content: center; min-height: clamp(240px, calc(100vh - 340px), 620px); }
.kp-sr-generating-center { justify-content: center; gap: 16px; padding: 28px 20px; }
.kp-sr-generating-text { margin: 0; font-size: 14px; color: #475569; line-height: 1.6; }
/* plan create */
.kp-sr-template-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.kp-sr-template-card { border: 1px solid var(--kp-border); border-radius: 14px; background: #fff; padding: 16px; text-align: left; font: inherit; color: inherit; cursor: pointer; display: flex; flex-direction: column; gap: 8px; min-height: 152px; transition: border-color .15s, box-shadow .15s; }
.kp-sr-template-card:hover:not(:disabled) { border-color: #C7D2FE; box-shadow: 0 2px 8px rgba(15, 23, 42, .06), 0 1px 2px rgba(15, 23, 42, .03); }
.kp-sr-template-card:disabled { opacity: .55; cursor: not-allowed; }
.kp-sr-template-icon { width: 34px; height: 34px; border-radius: 10px; background: #EEF2FF; color: var(--kp-primary); display: grid; place-items: center; }
.kp-sr-template-card strong { font-size: 15px; color: #111827; }
.kp-sr-template-card p { margin: 0; font-size: 12.5px; color: #475569; line-height: 1.5; }
.kp-sr-template-card .kp-sr-tiny { margin-top: auto; }
.kp-sr-step-control { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-sr-step-btn { width: 32px; height: 32px; border-radius: 9px; border: 1px solid var(--kp-border); background: #fff; font-weight: 700; color: #475569; cursor: pointer; }
.kp-sr-step-btn:hover:not(:disabled) { border-color: #C7D2FE; color: var(--kp-primary); }
.kp-sr-step-val { min-width: 58px; text-align: center; font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums; color: #1F2937; }
.kp-sr-check-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.kp-sr-check-pill { display: inline-flex; align-items: center; gap: 6px; padding: 7px 10px; border: 1px solid var(--kp-border); border-radius: 10px; background: #fff; font-size: 12.5px; cursor: pointer; color: #334155; font-family: inherit; }
.kp-sr-check-pill-on { background: #EEF2FF; border-color: #C7D2FE; color: var(--kp-primary); }
.kp-sr-material-pick-list { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-material-pick { display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px; border: 1px solid var(--kp-border); border-radius: 12px; background: #fff; cursor: pointer; }
.kp-sr-material-pick-on { border-color: #C7D2FE; background: #EEF2FF; }
.kp-sr-material-pick-disabled { opacity: .6; cursor: not-allowed; }
.kp-sr-material-pick input { margin-top: 3px; accent-color: var(--kp-primary); }
.kp-sr-material-pick-main { flex: 1; min-width: 0; }
.kp-sr-material-pick-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13.5px; font-weight: 650; color: #111827; }
.kp-sr-material-pick-meta { display: block; margin-top: 3px; font-size: 12px; color: #64748B; }
.kp-sr-parse-list { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-parse-card { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border: 1px solid var(--kp-border); border-radius: 12px; background: #fff; }
.kp-sr-parse-icon { width: 34px; height: 34px; border-radius: 10px; background: #F1F5F9; color: #475569; display: grid; place-items: center; flex: none; }
.kp-sr-parse-main { flex: 1; min-width: 0; }
.kp-sr-parse-title { font-weight: 650; font-size: 13.5px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.kp-sr-parse-meta { font-size: 12px; color: #64748B; margin-top: 3px; line-height: 1.5; }
.kp-sr-generate-box { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding: 26px 18px; }
.kp-sr-agent-loader { position: relative; width: 56px; height: 56px; display: grid; place-items: center; flex: none; margin-bottom: 4px; }
.kp-sr-agent-loader .kp-agent-top-iconbox { width: 28px; height: 28px; }
.kp-sr-agent-loader .kp-agent-top-iconbox svg { width: 24px !important; height: 24px !important; color: #475569; }
.kp-sr-agent-loader .kp-agent-blocks { inset: -12px; gap: 3px; }
.kp-sr-agent-loader .kp-agent-block { border-radius: 2px; }
.kp-sr-generating-hint { margin: -4px 0 0; font-size: 12.5px; color: #64748B; line-height: 1.6; }
.kp-sr-generating-hint strong { color: #475569; font-weight: 700; }
.kp-sr-skeleton-card { display: flex; flex-direction: column; gap: 10px; padding: 16px; border: 1px solid var(--kp-border); border-radius: 14px; background: #fff; width: 100%; max-width: 520px; }
.kp-sr-skeleton-line { height: 12px; border-radius: 999px; background: linear-gradient(90deg, #EEF2F7 0%, #F8FAFC 50%, #EEF2F7 100%); background-size: 200% 100%; animation: kp-sr-shimmer 1.4s infinite linear; }
/* plan overview */
.kp-sr-plan-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.kp-sr-plan-card { border: 1px solid var(--kp-border); border-radius: 14px; background: #fff; padding: 16px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); text-align: left; font: inherit; color: inherit; cursor: pointer; display: flex; flex-direction: column; gap: 9px; }
.kp-sr-plan-card:hover { border-color: #C7D2FE; box-shadow: 0 2px 8px rgba(15, 23, 42, .06), 0 1px 2px rgba(15, 23, 42, .03); }
.kp-sr-plan-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.kp-sr-plan-card-title { margin: 0; font-size: 16px; font-weight: 750; color: #111827; }
.kp-sr-plan-card-meta { margin-top: 3px; font-size: 12px; color: #64748B; }
.kp-sr-plan-progress { height: 6px; border-radius: 999px; background: #F1F5F9; overflow: hidden; }
.kp-sr-plan-progress > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #6366F1, var(--kp-primary)); }
.kp-sr-plan-card-stats { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: #475569; }
.kp-sr-mini-strip { display: flex; gap: 4px; }
.kp-sr-mini-day { flex: 1; min-width: 14px; height: 8px; border-radius: 999px; background: #F1F5F9; }
.kp-sr-mini-day-done { background: var(--kp-green); }
.kp-sr-mini-day-today { background: var(--kp-primary); }
.kp-sr-mini-day-expired { background: var(--kp-amber); }
.kp-sr-mini-day-future { background: #DBE3F0; }
/* plan detail */
.kp-sr-plan-meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.kp-sr-stat-box { background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 12px; padding: 10px 12px; }
.kp-sr-stat-box-label { font-size: 11.5px; color: #64748B; }
.kp-sr-stat-box-value { font-size: 18px; font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; color: #111827; }
.kp-sr-detail-grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(280px, 1fr); gap: 14px; align-items: start; }
.kp-sr-calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; }
.kp-sr-cal-head { font-size: 11px; color: #64748B; text-align: center; padding: 2px 0; }
.kp-sr-cal-day { border: 1px solid var(--kp-border); border-radius: 9px; background: #fff; padding: 6px 4px; min-height: 54px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; font: inherit; color: inherit; cursor: pointer; font-size: 12px; }
.kp-sr-cal-day:hover { border-color: #C7D2FE; }
.kp-sr-cal-day-empty { border-color: transparent; background: transparent; cursor: default; }
.kp-sr-cal-day .kp-sr-cal-d { font-weight: 700; font-variant-numeric: tabular-nums; }
.kp-sr-cal-day .kp-sr-cal-s { font-size: 10px; color: #64748B; }
.kp-sr-cal-day-today { border-color: var(--kp-primary); background: #EEF2FF; color: var(--kp-primary); }
.kp-sr-cal-day-done { background: #F0FDF4; border-color: #BBF7D0; color: #166534; }
.kp-sr-cal-day-partial { background: #FFFBEB; border-color: #FDE68A; color: #92400E; }
.kp-sr-cal-day-expired { background: #F8FAFC; border-color: var(--kp-border); color: #64748B; }
.kp-sr-cal-day-selected { box-shadow: 0 0 0 2px var(--kp-primary); }
.kp-sr-cal-day-future { color: #475569; }
.kp-sr-day-detail { margin-top: 12px; border-top: 1px dashed var(--kp-border); padding-top: 11px; }
.kp-sr-day-task { display: flex; align-items: flex-start; gap: 8px; padding: 7px 0; border-bottom: 1px dashed var(--kp-border); font-size: 12.5px; }
.kp-sr-day-task:last-child { border-bottom: 0; }
.kp-sr-day-task svg { flex: none; margin-top: 2px; }
.kp-sr-coverage-list, .kp-sr-context-list { display: flex; flex-direction: column; gap: 7px; }
.kp-sr-coverage-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 0; border-bottom: 1px dashed var(--kp-border); font-size: 12.5px; }
.kp-sr-coverage-row:last-child { border-bottom: 0; }
.kp-sr-coverage-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kp-sr-coverage-name { font-weight: 650; color: #1F2937; }
.kp-sr-coverage-meta { font-size: 11.5px; color: #64748B; }
.kp-sr-context-row { display: flex; align-items: flex-start; gap: 8px; font-size: 12.5px; padding: 7px 0; border-bottom: 1px dashed var(--kp-border); }
.kp-sr-context-row:last-child { border-bottom: 0; }
.kp-sr-context-row > svg { flex: none; margin-top: 2px; color: #64748B; }
.kp-sr-legacy-day { padding: 12px; border-radius: 14px; border: 1px solid var(--kp-border); background: #fff; display: flex; flex-direction: column; gap: 8px; }
.kp-sr-legacy-day-today { border-color: #93C5FD; background: #F8FAFF; }
.kp-sr-legacy-day-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
/* session */
.kp-sr-session { display: flex; flex-direction: column; gap: 12px; }
.kp-sr-session-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.kp-sr-session-progress { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: #64748B; font-weight: 600; }
.kp-sr-dots { display: inline-flex; gap: 4px; }
.kp-sr-dot { width: 18px; height: 5px; border-radius: 999px; background: var(--kp-border); }
.kp-sr-dot-done { background: var(--kp-green); }
.kp-sr-dot-now { background: var(--kp-primary); }
.kp-sr-session-card { background: #fff; border: 1px solid var(--kp-border); border-radius: 18px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); padding: 20px 22px; display: flex; flex-direction: column; gap: 12px; }
.kp-sr-session-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.kp-sr-stem { margin: 0; font-size: 19px; line-height: 1.75; color: #0F172A; font-weight: 650; }
.kp-sr-session-wrong { background: #FFF1F2; border: 1px solid #FECDD3; color: #9F1239; border-radius: 10px; padding: 8px 10px; font-size: 12.5px; display: flex; align-items: flex-start; gap: 6px; }
.kp-sr-answer-label { font-size: 12px; font-weight: 700; color: #475569; display: block; margin-bottom: 5px; }
.kp-sr-answer-box { width: 100%; border: 1px solid var(--kp-border); border-radius: 12px; padding: 11px 12px; min-height: 90px; font-size: 15px; line-height: 1.6; resize: vertical; color: #111827; font-family: inherit; }
.kp-sr-answer-box:focus { outline: 2px solid rgba(59, 91, 219, .18); border-color: #C7D2FE; }
.kp-sr-answer-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.kp-sr-choices { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-choice { text-align: left; padding: 11px 13px; border-radius: 12px; border: 1px solid #CBD5E1; background: #fff; font-size: 14px; cursor: pointer; color: #1F2937; font-family: inherit; }
.kp-sr-choice:hover { border-color: #93C5FD; }
.kp-sr-choice-on { border-color: var(--kp-primary); background: #EEF2FF; color: #1E3A8A; }
.kp-sr-parent-judge { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.kp-sr-feedback { border-radius: 14px; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
.kp-sr-feedback-ok { background: #F0FDF4; border: 1px solid #BBF7D0; }
.kp-sr-feedback-wrong { background: #FFF1F2; border: 1px solid #FECDD3; }
.kp-sr-feedback-partial { background: #FFFBEB; border: 1px solid #FDE68A; }
.kp-sr-feedback-title { display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 750; }
.kp-sr-feedback-ok .kp-sr-feedback-title { color: #166534; }
.kp-sr-feedback-wrong .kp-sr-feedback-title { color: #9F1239; }
.kp-sr-feedback-partial .kp-sr-feedback-title { color: #92400E; }
.kp-sr-feedback-text { font-size: 13px; color: #475569; line-height: 1.6; }
.kp-sr-answerbox { padding: 10px 12px; border-radius: 12px; background: #F8FAFC; border: 1px solid var(--kp-border); font-size: 13px; line-height: 1.6; color: #334155; display: flex; flex-direction: column; gap: 6px; }
.kp-sr-codo-card { border: 1px solid #FDE68A; background: #FFFBEB; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.kp-sr-codo-step { display: flex; gap: 8px; font-size: 12.5px; color: #78350F; line-height: 1.55; }
.kp-sr-codo-step .kp-sr-codo-n { flex: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; border: 1px solid #FDE68A; display: grid; place-items: center; font-size: 11px; font-weight: 700; }
/* materials */
.kp-sr-material-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.kp-sr-material-card { border: 1px solid var(--kp-border); border-radius: 14px; background: #fff; padding: 15px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); text-align: left; font: inherit; color: inherit; cursor: pointer; display: flex; flex-direction: column; gap: 8px; }
.kp-sr-material-card:hover { border-color: #C7D2FE; box-shadow: 0 2px 8px rgba(15, 23, 42, .06), 0 1px 2px rgba(15, 23, 42, .03); }
.kp-sr-material-card-title { margin: 0; font-size: 14.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: #111827; }
.kp-sr-material-card-meta { font-size: 12px; color: #64748B; line-height: 1.5; }
.kp-sr-material-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.kp-sr-material-preview { border: 1px solid var(--kp-border); border-radius: 12px; background: #F8FAFC; padding: 14px; display: flex; align-items: center; gap: 10px; color: #475569; font-size: 12.5px; line-height: 1.55; }
.kp-sr-material-preview-icon { width: 44px; height: 44px; border-radius: 12px; background: #fff; border: 1px solid var(--kp-border); display: grid; place-items: center; flex: none; }
.kp-sr-material-text { white-space: pre-wrap; line-height: 1.75; font-size: 13.5px; color: #1F2937; background: #F8FAFC; border: 1px solid var(--kp-border); border-radius: 12px; padding: 13px 14px; max-height: 340px; overflow: auto; }
.kp-sr-mlist { display: flex; flex-direction: column; gap: 8px; }
.kp-sr-mquestion { border: 1px solid var(--kp-border); border-radius: 12px; padding: 12px 14px; background: #fff; display: flex; flex-direction: column; gap: 6px; }
.kp-sr-mquestion-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12.5px; }
.kp-sr-mquestion-stem { font-size: 13.5px; font-weight: 600; line-height: 1.65; color: #111827; }
.kp-sr-mquestion-answer { font-size: 12.5px; color: #475569; line-height: 1.6; }
.kp-sr-mquestion-tags { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px; }
.kp-sr-simple-list { display: flex; flex-direction: column; gap: 0; }
.kp-sr-simple-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 2px; border-bottom: 1px dashed var(--kp-border); font-size: 12.5px; }
.kp-sr-simple-row:last-child { border-bottom: 0; }
.kp-sr-empty { padding: 16px; border-radius: 12px; background: #F8FAFC; color: #64748B; font-size: 12.5px; }
/* modal overrides */
.kp-modal.kp-sr-modal { width: min(560px, 100%); max-height: min(86vh, 800px); }
.kp-modal.kp-sr-modal.kp-modal-wide { width: min(660px, 100%); }
.kp-sr-modal .kp-modal-head { padding: 20px 22px 0; border-bottom: 0; align-items: flex-start; }
.kp-sr-modal .kp-modal-title { font-size: 18px; font-weight: 800; letter-spacing: -.01em; }
.kp-sr-modal .kp-modal-sub { margin-top: 4px; font-size: 12.5px; color: #64748B; line-height: 1.5; }
.kp-sr-modal .kp-modal-body { padding: 14px 22px 0; gap: 14px; }
.kp-sr-modal .kp-modal-footer { padding: 14px 22px 20px; border-top: 0; background: transparent; }
.kp-sr-modal .kp-modal-footer .kp-btn { min-width: 0; }
.kp-sr-modal .kp-sr-foot-spacer { flex: 1; }
.kp-sr-report-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
/* responsive */
@media (max-width: 860px) {
  .kp-sr-page { gap: 12px; }
  .kp-sr-hero { padding: 16px; }
  .kp-sr-detail-grid { grid-template-columns: 1fr; }
  .kp-sr-plan-grid, .kp-sr-material-grid { grid-template-columns: 1fr; }
  .kp-sr-template-grid { grid-template-columns: 1fr; }
  .kp-sr-field-grid, .kp-sr-field-grid-3 { grid-template-columns: 1fr; }
  .kp-sr-plan-meta-grid, .kp-sr-summary-stats, .kp-sr-report-grid { grid-template-columns: 1fr; }
  .kp-sr-task { padding: 12px 13px; }
  .kp-sr-session-card { padding: 16px; }
  .kp-sr-wizard-card { padding: 16px; }
  .kp-sr-actions .kp-btn, .kp-sr-wizard-foot .kp-btn { min-height: 40px; }
  .kp-sr-btn-lg { padding: 10px 16px; font-size: 14px; }
  .kp-sr-step-btn { width: 40px; height: 40px; }
  .kp-sr-check-pill { min-height: 38px; }
  .kp-sr-chip-button { min-height: 36px; padding: 6px 12px; }
  .kp-sr-modal .kp-modal-body { padding-left: 16px; padding-right: 16px; }
  .kp-sr-modal .kp-modal-head { padding-left: 16px; padding-right: 16px; }
  .kp-sr-modal .kp-modal-footer { padding-left: 16px; padding-right: 16px; }
}
@media (max-width: 560px) {
  .kp-sr-page .kp-page-title { font-size: 22px; }
  .kp-sr-stem { font-size: 17px; line-height: 1.7; }
  .kp-sr-plan-bar { align-items: flex-start; }
  .kp-sr-task-mark { width: 30px; height: 30px; border-radius: 10px; font-size: 13px; }
}
.kp-sr-page .kp-btn-lg { padding: 11px 20px; font-size: 14.5px; border-radius: 11px; }
.kp-sr-page .kp-btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 8px; }
/* ---- Flat review module (scoped to .kp-rev / overlay root) ---- */
:is(.kp-rev, .kp-rev-overlay-root) {
  --kp-bg: #F4F6FA; --kp-card: #FFFFFF; --kp-ink: #1F2937; --kp-muted: #64748B; --kp-faint: #94A3B8;
  --kp-border: #E5E9F0; --kp-primary: #3B5BDB; --kp-primary-hover: #2F4BC0; --kp-primary-soft: #EEF2FF;
  --kp-green: #16A34A; --kp-green-soft: #F0FDF4; --kp-amber: #D97706; --kp-amber-soft: #FFFBEB;
  --kp-indigo: #4F46E5; --kp-indigo-soft: #EEF2FF; --kp-red: #E11D48; --kp-red-soft: #FEF2F2;
  --kp-shadow: 0 1px 2px rgba(15, 23, 42, .04), 0 8px 24px rgba(15, 23, 42, .04);
  --kp-surface-subtle: #F8FAFC; --kp-surface-muted: #F1F5F9; --kp-segment-bg: #EEF2F7;
  --kp-border-strong: #CBD5E1; --kp-input-border: #D7DEE9; --kp-input-focus: #BFCBFF;
  --kp-overlay-bg: rgba(15, 23, 42, .32); --kp-overlay-shadow: -16px 0 48px rgba(15, 23, 42, .16);
  --kp-modal-shadow: 0 24px 70px rgba(15, 23, 42, .24);
  --kp-blue-ink: #3B5BDB; --kp-blue-deep: #2F4BC0; --kp-amber-ink: #B45309; --kp-amber-deep: #92400E;
  --kp-green-ink: #15803D; --kp-green-deep: #166534; --kp-indigo-ink: #4338CA; --kp-red-ink: #BE123C;
  --kp-red-deep: #9F1239; --kp-secondary-ink: #475569;
  --kp-radius-card: 14px; --kp-radius-bar: 12px; --kp-radius-btn: 10px; --kp-radius-input: 9px; --kp-radius-sm: 8px;
  --kp-ease-drawer: cubic-bezier(.22, .61, .36, 1); --kp-dur-drawer: .36s; --kp-dur-fast: .15s;
  --kp-font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}
.kp-rev { display: flex; flex-direction: column; gap: 14px; }
.kp-rev-overlay-root { position: relative; }
.kp-settings-review-link { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--kp-border); }
.kp-rev .kp-rev-cycle-form .d-section:first-child { border-top: 0; margin-top: 0; padding-top: 0; }
.kp-rev .kp-rev-cycle-form .unit-box .kp-label { margin-top: 8px; }
.kp-rev .kp-rev-cycle-form .unit-check-grid { margin-top: 8px; }
.kp-rev .kp-sr-page { padding: 0; }
.kp-rev .kp-sr-session { width: 100%; }
.kp-rev .kp-sr-session-card .kp-sr-stem { font-size: 18px; }
.kp-rev .kp-rev-empty { text-align: center; color: #475569; }
.kp-shell-inner.kp-shell-review .kp-sr-page { max-width: 900px; margin: 0 auto; }

:is(.kp-rev, .kp-rev-overlay-root) .head-settings-btn { color: #334155; height: 36px; min-height: 36px; }



:is(.kp-rev, .kp-rev-overlay-root) .kp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 38px;
  padding: 8px 16px;
  border-radius: var(--kp-radius-btn);
  border: 1px solid var(--kp-input-border);
  background: #FFFFFF;
  color: var(--kp-ink);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  transition: background-color .15s ease, border-color .15s ease, color .15s ease, transform .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn:hover:not(:disabled) { background: #F8FAFC; border-color: var(--kp-border-strong); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn:active:not(:disabled) { transform: translateY(1px); }

:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-primary { background: var(--kp-primary); border-color: var(--kp-primary); color: #FFFFFF; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-primary:hover:not(:disabled) { background: var(--kp-primary-hover); border-color: var(--kp-primary-hover); }

:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-soft { background: var(--kp-primary-soft); border-color: #D8E0FF; color: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-soft:hover:not(:disabled) { background: #E4EAFF; border-color: #BFCBFF; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-ghost { background: transparent; border-color: transparent; color: #334155; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-ghost:hover:not(:disabled) { background: #F1F5F9; border-color: transparent; color: var(--kp-ink); }

:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-sm { min-height: 32px; padding: 5px 12px; border-radius: 8px; font-size: 12.5px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-btn-lg { min-height: 40px; padding: 0 20px; font-size: 14px; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-linkbtn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  padding: 4px 2px;
  color: var(--kp-primary);
  font-size: 13px;
  font-weight: 600;
  text-align: left;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-linkbtn:hover { color: var(--kp-primary-hover); text-decoration: underline; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-linkbtn-dark { color: #334155; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-linkbtn-danger { color: var(--kp-red-ink); }

:is(.kp-rev, .kp-rev-overlay-root) .kp-label {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
  color: #475569;
  margin: 0 0 6px;
}

:is(.kp-rev, .kp-rev-overlay-root) .kp-input, :is(.kp-rev, .kp-rev-overlay-root) .kp-select, :is(.kp-rev, .kp-rev-overlay-root) textarea.kp-input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #D7DEE9;
  border-radius: 9px;
  background: #FFFFFF;
  color: var(--kp-ink);
  font-size: 13px;
  outline: none;
  transition: border-color .15s, box-shadow .15s;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-input:focus, :is(.kp-rev, .kp-rev-overlay-root) .kp-select:focus, :is(.kp-rev, .kp-rev-overlay-root) textarea.kp-input:focus {
  border-color: #93A7F5;
  box-shadow: 0 0 0 3px rgba(59, 91, 219, .11);
  outline: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-input::placeholder { color: #A3AFBF; }
:is(.kp-rev, .kp-rev-overlay-root) textarea.kp-input { resize: vertical; line-height: 1.6; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-blue { background: #EFF6FF; color: #1D4ED8; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-primary { background: var(--kp-primary-soft); color: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-amber { background: var(--kp-amber-soft); color: var(--kp-amber-ink); border: 1px solid #FDE68A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-green { background: var(--kp-green-soft); color: var(--kp-green-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-red { background: var(--kp-red-soft); color: var(--kp-red-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-badge-grey { background: var(--kp-surface-muted); color: #475569; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-card {
  background: var(--kp-card);
  border: 1px solid var(--kp-border);
  border-radius: var(--kp-radius-card);
  padding: 20px;
  box-shadow: var(--kp-shadow);
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-card-title { margin: 0; font-size: 15px; line-height: 1.45; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-card-head-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-sub { color: #475569; font-size: 12.5px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-sep { color: var(--kp-faint); padding: 0 4px; user-select: none; }


:is(.kp-rev, .kp-rev-overlay-root) .kp-help-wrap { position: relative; display: inline-flex; vertical-align: middle; margin-left: 4px; }


:is(.kp-rev, .kp-rev-overlay-root) .kp-cycle-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-height: 48px;
  padding: 10px 14px;
  background: #FFFFFF;
  border: 1px solid var(--kp-border);
  border-radius: 12px;
  box-shadow: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .cb-icon {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: var(--kp-primary-soft);
  color: var(--kp-primary);
  display: inline-grid;
  place-items: center;
  flex: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .cb-text {
  margin: 0;
  flex: 1 1 auto;
  font-size: 13px;
  line-height: 1.5;
  color: #475569;
  min-width: 0;
}
:is(.kp-rev, .kp-rev-overlay-root) .cb-text strong { color: var(--kp-ink); font-weight: 700; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .cb-strong { color: var(--kp-ink); font-weight: 600; }
:is(.kp-rev, .kp-rev-overlay-root) .cb-actions { display: inline-flex; align-items: center; gap: 8px; flex: none; }


:is(.kp-rev, .kp-rev-overlay-root) .kp-note {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 14px;
  border-radius: 12px;
  border: 1px solid;
  font-size: 13px;
  line-height: 1.5;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-left { display: flex; align-items: flex-start; gap: 8px; flex: 1 1 240px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-left .kp-icon { margin-top: 2px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-consent { align-items: flex-start; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-consent-check { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 650; color: var(--kp-amber-deep); cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-consent-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--kp-amber); flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-amber { background: var(--kp-amber-soft); border-color: #FDE68A; color: var(--kp-amber-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-blue { background: var(--kp-primary-soft); border-color: #D8E0FF; color: var(--kp-blue-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-green { background: var(--kp-green-soft); border-color: #BBF7D0; color: var(--kp-green-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note-red { background: var(--kp-red-soft); border-color: #FECDD3; color: var(--kp-red-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-note .kp-btn { background: #FFFFFF; }


:is(.kp-rev, .kp-rev-overlay-root) .stepper {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--kp-input-border);
  border-radius: 9px;
  background: #FFFFFF;
  height: 34px;
}
:is(.kp-rev, .kp-rev-overlay-root) .stepper button {
  width: 34px;
  height: 100%;
  border: 0;
  background: transparent;
  font-size: 16px;
  color: #334155;
  display: inline-grid;
  place-items: center;
  border-radius: 8px;
  transition: background-color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .stepper button:hover:not(:disabled) { background: #F1F5F9; }
:is(.kp-rev, .kp-rev-overlay-root) .stepper button:disabled { opacity: .45; }
:is(.kp-rev, .kp-rev-overlay-root) .stepper-val {
  min-width: 52px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-size: 13px;
  font-weight: 700;
  color: var(--kp-ink);
  font-variant-numeric: tabular-nums;
}
:is(.kp-rev, .kp-rev-overlay-root) .stepper-num {
  width: 3.4ch;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: right;
  font-variant-numeric: tabular-nums;
  appearance: textfield;
  -moz-appearance: textfield;
}
:is(.kp-rev, .kp-rev-overlay-root) .stepper-num::-webkit-outer-spin-button,
:is(.kp-rev, .kp-rev-overlay-root) .stepper-num::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .stepper-num:focus-visible { outline: 2px solid var(--kp-primary); outline-offset: 2px; border-radius: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .stepper-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .stepper-label { font-size: 13.5px; font-weight: 600; color: var(--kp-ink); display: flex; align-items: center; }


:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle { display: inline-flex; align-items: center; gap: 10px; cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle input { position: absolute; opacity: 0; width: 1px; height: 1px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle-track {
  width: 38px; height: 22px;
  border-radius: 999px;
  background: #CBD5E1;
  position: relative;
  transition: background-color .15s ease;
  flex: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle-track::after {
  content: "";
  position: absolute;
  left: 3px; top: 3px;
  width: 16px; height: 16px;
  border-radius: 50%;
  background: #FFFFFF;
  transition: transform .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle input:checked + .kp-toggle-track { background: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle input:checked + .kp-toggle-track::after { transform: translateX(16px); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-toggle input:focus-visible + .kp-toggle-track { outline: 2px solid var(--kp-primary); outline-offset: 2px; }


:is(.kp-rev, .kp-rev-overlay-root) .start-card { width: 100%; max-width: none; }
:is(.kp-rev, .kp-rev-overlay-root) .start-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 18px; }
:is(.kp-rev, .kp-rev-overlay-root) .start-icon {
  width: 38px; height: 38px; border-radius: 10px;
  background: var(--kp-primary-soft); color: var(--kp-primary);
  display: inline-grid; place-items: center; flex: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .start-head h2 { margin: 0; font-size: 19px; line-height: 1.35; font-weight: 750; color: var(--kp-ink); letter-spacing: -.01em; }
:is(.kp-rev, .kp-rev-overlay-root) .start-head p { margin: 4px 0 0; font-size: 13px; color: #475569; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-fieldset { border: 0; padding: 0; margin: 0 0 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-fieldset legend, :is(.kp-rev, .kp-rev-overlay-root) .kp-legend { font-size: 12.5px; font-weight: 600; color: #475569; line-height: 16px; height: 16px; margin: 0 0 7px; padding: 0; display: flex; align-items: center; gap: 4px; }

:is(.kp-rev, .kp-rev-overlay-root) .kind-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .kind-label {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--kp-input-border);
  background: #FFFFFF;
  border-radius: 10px;
  padding: 10px 12px;
  min-height: 44px;
  cursor: pointer;
  transition: border-color .15s ease, background-color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .kind-label:hover { border-color: var(--kp-border-strong); }
:is(.kp-rev, .kp-rev-overlay-root) .kind-label input { margin: 3px 0 0; accent-color: var(--kp-primary); flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kind-label.is-selected, :is(.kp-rev, .kp-rev-overlay-root) .kind-label:has(input:checked) {
  border-color: var(--kp-primary);
  background: var(--kp-primary-soft);
  color: var(--kp-primary);
}
:is(.kp-rev, .kp-rev-overlay-root) .kind-label:has(input:focus-visible) { outline: 2px solid var(--kp-primary); outline-offset: 2px; }
:is(.kp-rev, .kp-rev-overlay-root) .kind-title { font-size: 13.5px; font-weight: 700; display: block; line-height: 1.35; }
:is(.kp-rev, .kp-rev-overlay-root) .kind-label.is-selected .kind-title, :is(.kp-rev, .kp-rev-overlay-root) .kind-label:has(input:checked) .kind-title { color: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kind-sub { font-size: 12px; font-weight: 400; color: #475569; display: block; margin-top: 3px; line-height: 1.35; }

:is(.kp-rev, .kp-rev-overlay-root) .subject-pills { display: flex; align-items: stretch; flex-wrap: wrap; gap: 8px; width: 100%; }
:is(.kp-rev, .kp-rev-overlay-root) .subject-pill { position: relative; display: inline-flex; align-items: center; cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .subject-pill input {
  appearance: none;
  -webkit-appearance: none;
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
:is(.kp-rev, .kp-rev-overlay-root) .subject-pill span {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  height: 38px; min-height: 38px; padding: 0 12px;
  border: 1px solid var(--kp-input-border); border-radius: 10px;
  font-size: 13px; font-weight: 600; color: #334155; background: #FFFFFF;
  transition: border-color .15s ease, background-color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .subject-pill input:checked + span {
  border-color: var(--kp-primary); background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700;
}
:is(.kp-rev, .kp-rev-overlay-root) .subject-pill input:focus-visible + span { outline: 2px solid var(--kp-primary); outline-offset: 2px; }

:is(.kp-rev, .kp-rev-overlay-root) .sr-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 8px; align-items: start; margin-bottom: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row > .sr-field, :is(.kp-rev, .kp-rev-overlay-root) .sr-row > .kp-fieldset { min-width: 0; margin-bottom: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-field-label { font-size: 12.5px; font-weight: 600; color: #475569; line-height: 16px; height: 16px; display: flex; align-items: center; gap: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-range { grid-column: 1; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-rhythm { grid-column: 2; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-rest { grid-column: 3; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-range-controls { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-date-input { flex: 1 1 0; width: auto; min-width: 0; height: 36px; min-height: 36px; padding: 0 6px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-range-sep { font-size: 12px; color: var(--kp-faint); flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-range-head { gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-range-days { font-size: 12px; font-weight: 500; color: #64748B; white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-exam-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-mini-label { font-size: 12px; font-weight: 600; color: #475569; display: inline-flex; align-items: center; gap: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-exam-input { width: 140px; height: 34px; min-height: 34px; padding: 0 8px; font-size: 12.5px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-rhythm-controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; width: 100%; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .stepper { height: 36px; flex: 1 1 116px; min-width: 112px; justify-content: space-between; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .stepper button { width: 30px; flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .stepper-val { min-width: 52px; flex: 1; font-size: 12.5px; }

:is(.kp-rev, .kp-rev-overlay-root) .sr-weekday-dd { display: flex; width: 100%; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-3 .sr-scope-subjects { grid-column: 1; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-row-3 .sr-grade { grid-column: 2; width: 100%; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-grade-dd { display: flex; width: 100%; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects { display: flex; flex: 1 1 80px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-weekday-dd .kp-dd-trigger,
:is(.kp-rev, .kp-rev-overlay-root) .sr-grade-dd .kp-dd-trigger {
  height: 38px; min-height: 38px; padding: 0 7px 0 11px;
  border-color: var(--kp-input-border); border-radius: var(--kp-radius-input);
  box-shadow: none; font-size: 12.5px; font-weight: 600; color: var(--kp-ink); background: #FFFFFF;
}
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects .kp-dd-trigger {
  width: 100%; height: 38px; min-height: 38px; padding: 0 7px 0 12px;
  border-color: var(--kp-input-border); border-radius: 10px;
  box-shadow: none; font-size: 13px; font-weight: 600; color: #334155; background: #FFFFFF;
}
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects.is-selected .kp-dd-trigger { border-color: var(--kp-primary); background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-weekday-dd.kp-dd-open .kp-dd-trigger,
:is(.kp-rev, .kp-rev-overlay-root) .sr-grade-dd.kp-dd-open .kp-dd-trigger,
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects.kp-dd-open .kp-dd-trigger { border-color: var(--kp-primary); box-shadow: 0 0 0 3px rgba(59, 91, 219, .1); }
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects-menu { min-width: 160px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-weekday-dd .kp-dd-menu,
:is(.kp-rev, .kp-rev-overlay-root) .sr-grade-dd .kp-dd-menu,
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects .kp-dd-menu {
  z-index: 60; padding: 6px; border-radius: 10px; border-color: var(--kp-border-strong);
  box-shadow: 0 12px 30px rgba(15, 23, 42, .14);
}
:is(.kp-rev, .kp-rev-overlay-root) .sr-weekday-dd .kp-dd-option,
:is(.kp-rev, .kp-rev-overlay-root) .sr-grade-dd .kp-dd-option,
:is(.kp-rev, .kp-rev-overlay-root) .sr-more-subjects .kp-dd-option { padding: 7px 8px; border-radius: 7px; font-size: 12.5px; }

:is(.kp-rev, .kp-rev-overlay-root) .sr-section { margin-bottom: 14px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-section-head { display: flex; align-items: center; gap: 6px; margin-bottom: 7px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-unit-actions { display: inline-flex; align-items: center; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-name-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-name-field { display: flex; align-items: center; gap: 8px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-name-subject { flex: none; min-width: 40px; font-size: 12.5px; font-weight: 600; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-name-field .kp-input { flex: 1 1 auto; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-book-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-book-label { flex: none; width: 34px; font-size: 12px; font-weight: 600; color: #64748B; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-book-row .kp-input { flex: 1 1 auto; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-teach-row { display: flex; align-items: flex-start; gap: 10px; margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .sr-teach-materials { flex: 1 1 auto; min-width: 0; }

:is(.kp-rev, .kp-rev-overlay-root) .pill-group { display: flex; flex-wrap: wrap; gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .day-pill {
  border: 1px solid var(--kp-input-border);
  background: #FFFFFF;
  color: #334155;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12.5px;
  font-weight: 500;
  min-height: 32px;
  transition: background-color .15s ease, border-color .15s ease, color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .day-pill[aria-pressed="true"] {
  background: var(--kp-primary-soft);
  border-color: var(--kp-primary);
  color: var(--kp-primary);
  font-weight: 700;
}

:is(.kp-rev, .kp-rev-overlay-root) .unit-box { border: 1px dashed var(--kp-border); border-radius: 10px; padding: 10px 12px; background: #FFFFFF; }
:is(.kp-rev, .kp-rev-overlay-root) .unit-box-head { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; font-weight: 600; color: var(--kp-ink); margin-bottom: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-unit-box-head { justify-content: space-between; gap: 10px; margin-bottom: 4px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-unit-source { margin-left: auto; text-align: right; font-size: 12px; line-height: 1.4; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-unit-scroll {
  max-height: 240px;
  overflow: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding-right: 4px;
}
:is(.kp-rev, .kp-rev-overlay-root) .sr-unit-scroll .unit-check-grid {
  grid-template-columns: repeat(2, minmax(180px, max-content));
  width: max-content;
  min-width: 100%;
}
:is(.kp-rev, .kp-rev-overlay-root) .unit-check-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .unit-check {
  display: flex; align-items: center; gap: 7px;
  font-size: 12.5px; color: var(--kp-ink); line-height: 1.45;
  padding: 3px 0; cursor: pointer;
}
:is(.kp-rev, .kp-rev-overlay-root) .unit-check input { accent-color: var(--kp-primary); margin: 0; flex: none; }

:is(.kp-rev, .kp-rev-overlay-root) .mat-check-row { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center; }

:is(.kp-rev, .kp-rev-overlay-root) .start-actions {
  position: sticky;
  bottom: 0;
  z-index: 20;
  border-top: 1px solid var(--kp-border);
  background: var(--kp-card);
  margin: 12px -20px -20px;
  padding: 12px 20px calc(12px + env(safe-area-inset-bottom));
  border-radius: 0 0 var(--kp-radius-card) var(--kp-radius-card);
  box-shadow: none;
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap;
}
:is(.kp-rev, .kp-rev-overlay-root) .start-actions-btns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }

:is(.kp-rev, .kp-rev-overlay-root) .skeleton-wrap { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .skeleton-bar {
  height: 12px; border-radius: 6px;
  background: #EEF2F7;
  animation: pulseBg 1.1s ease-in-out infinite;
}
:is(.kp-rev, .kp-rev-overlay-root) .skeleton-bar:nth-child(2) { width: 82%; }
:is(.kp-rev, .kp-rev-overlay-root) .skeleton-bar:nth-child(3) { width: 64%; }
@keyframes pulseBg{ 0%, 100% { opacity: .55; } 50% { opacity: 1; } }

:is(.kp-rev, .kp-rev-overlay-root) .spinner {
  width: 14px; height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  display: inline-block;
  animation: spin .75s linear infinite;
  flex: none;
}
@keyframes spin{ to { transform: rotate(360deg); } }


:is(.kp-rev, .kp-rev-overlay-root) .today-hero {
  display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap;
  padding: 20px 24px; border-radius: 14px;
}
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-main { flex: 1 1 360px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-date { font-size: 12.5px; font-weight: 600; color: #64748B; margin-bottom: 4px; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-title { margin: 0; font-size: 22px; line-height: 1.35; font-weight: 800; color: var(--kp-ink); letter-spacing: -.015em; }
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-progress { display: flex; align-items: center; gap: 12px; margin-top: 12px; max-width: 420px; }
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-progress-text { font-size: 12px; color: #475569; white-space: nowrap; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .today-hero-cta { flex: none; min-height: 42px; padding: 0 22px; }

:is(.kp-rev, .kp-rev-overlay-root) .today-actions { display: flex; align-items: center; }
:is(.kp-rev, .kp-rev-overlay-root) .today-actions-btns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-toolbar { padding: 10px 14px; display: flex; flex-direction: column; gap: 10px; border-radius: 12px; box-shadow: none; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-summary { display: flex; align-items: center; gap: 10px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-toggle { display: inline-flex; align-items: center; gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-chev { display: inline-flex; transition: transform .18s ease; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-toggle[aria-expanded="true"] .today-filter-chev { transform: rotate(180deg); }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-toolbar .kp-toolbar-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px dashed var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-toolbar .kp-toolbar-filters.is-collapsed { display: none; }
:is(.kp-rev, .kp-rev-overlay-root) .today-filter-empty { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px; }
:is(.kp-rev, .kp-rev-overlay-root) .task-print-check { width: 16px; height: 16px; margin: 9px 0 0; flex: none; accent-color: var(--kp-primary); cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .task-card.is-clickable { cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-sr-parent-answer { margin: 8px 0 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-sr-reveal-btn { flex: none; }

:is(.kp-rev, .kp-rev-overlay-root) .task-list { display: flex; flex-direction: column; gap: 10px; }
:is(.kp-rev, .kp-rev-overlay-root) .task-card {
  position: relative;
  display: flex;
  gap: 12px;
  align-items: flex-start;
  background: #FFFFFF;
  border: 1px solid var(--kp-border);
  border-radius: 14px;
  padding: 12px 16px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
  transition: border-color .15s ease, box-shadow .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .task-card:hover { border-color: #BFCBFF; box-shadow: 0 2px 10px rgba(15, 23, 42, .06); }
:is(.kp-rev, .kp-rev-overlay-root) .task-card.is-focus {
  border-left: 4px solid var(--kp-amber);
  padding-left: 13px;
}
:is(.kp-rev, .kp-rev-overlay-root) .task-num {
  width: 34px; height: 34px;
  border-radius: 10px;
  background: var(--kp-primary-soft);
  color: var(--kp-primary);
  font-size: 14px;
  font-weight: 800;
  display: inline-grid;
  place-items: center;
  flex: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .task-card.is-focus .task-num { background: var(--kp-amber-soft); color: var(--kp-amber-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .task-card.is-bonus .task-num { background: var(--kp-surface-muted); color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .task-body { flex: 1; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .task-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 5px; }
:is(.kp-rev, .kp-rev-overlay-root) .task-type-text { font-size: 12.5px; color: #475569; font-weight: 500; }
:is(.kp-rev, .kp-rev-overlay-root) .task-plan-text { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #64748B; }
:is(.kp-rev, .kp-rev-overlay-root) .task-title {
  margin: 0;
  font-size: 15px;
  line-height: 1.55;
  font-weight: 600;
  color: var(--kp-ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
:is(.kp-rev, .kp-rev-overlay-root) .task-reason { margin: 5px 0 0; font-size: 12px; line-height: 1.55; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .task-side { display: flex; flex-direction: column; align-items: flex-end; justify-content: space-between; align-self: stretch; gap: 8px; flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .task-time { font-size: 12px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .task-actions-inline { display: flex; align-items: center; gap: 8px; }

:is(.kp-rev, .kp-rev-overlay-root) .task-card-compact {
  align-items: center; gap: 10px; padding: 10px 14px;
  background: var(--kp-surface-subtle); border-radius: 10px; box-shadow: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .task-card-compact:hover { box-shadow: none; background: #F1F5F9; }
:is(.kp-rev, .kp-rev-overlay-root) .task-settle-icon { width: 24px; height: 24px; border-radius: 50%; background: var(--kp-green-soft); color: var(--kp-green-ink); display: inline-grid; place-items: center; flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .task-settle-icon.is-skipped { background: var(--kp-surface-muted); color: #64748B; }
:is(.kp-rev, .kp-rev-overlay-root) .task-card-compact .task-body { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .task-done-title { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 500; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .task-card-compact .task-side { flex-direction: row; align-items: center; align-self: center; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .task-card-compact .task-print-check { margin-top: 0; }

:is(.kp-rev, .kp-rev-overlay-root) .today-bottom-bar {
  position: sticky;
  bottom: 12px;
  z-index: 10;
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap;
  padding: 10px 16px;
  background: #FFFFFF;
  border: 1px solid var(--kp-border);
  border-radius: 14px;
  box-shadow: var(--kp-shadow);
}
:is(.kp-rev, .kp-rev-overlay-root) .today-bottom-note { font-size: 13px; color: #475569; display: flex; align-items: center; gap: 8px; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-details-plain { background: #FFFFFF; border: 1px solid var(--kp-border); border-radius: 12px; padding: 12px 16px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-details-plain summary {
  cursor: pointer; font-size: 13px; font-weight: 600; color: #334155; list-style: none;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-details-plain summary::-webkit-details-marker { display: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-details-plain summary .chev { transition: transform .2s ease; display: inline-flex; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-details-plain[open] summary .chev { transform: rotate(90deg); }
:is(.kp-rev, .kp-rev-overlay-root) .details-body { padding-top: 10px; margin-top: 10px; border-top: 1px solid var(--kp-border); font-size: 12.5px; color: #475569; line-height: 1.7; }
:is(.kp-rev, .kp-rev-overlay-root) .details-body ul { margin: 0; padding-left: 18px; }


:is(.kp-rev, .kp-rev-overlay-root) .result-card-done { max-width: 960px; width: 100%; padding: 26px; }
:is(.kp-rev, .kp-rev-overlay-root) .result-hero { display: flex; align-items: flex-start; gap: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .result-icon {
  width: 42px; height: 42px; border-radius: 50%;
  background: var(--kp-green-soft); color: var(--kp-green);
  display: inline-grid; place-items: center; flex: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .result-icon.is-rest { background: var(--kp-primary-soft); color: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .result-hero h2 { margin: 2px 0 4px; font-size: 20px; line-height: 1.3; font-weight: 800; color: var(--kp-ink); letter-spacing: -.01em; }
:is(.kp-rev, .kp-rev-overlay-root) .result-hero p { margin: 0; font-size: 13.5px; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-card { width: 100%; max-width: none; padding: 26px 28px; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-grid { display: flex; flex-direction: column; gap: 20px; align-items: stretch; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-summary { min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-summary .result-hero p { line-height: 1.65; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-actions { margin-top: 20px; }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-preview { min-width: 0; padding-top: 18px; border-top: 1px solid var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .upcoming-preview-title { margin: 0 0 12px; font-size: 13.5px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .sr-notice-card { display: flex; align-items: center; justify-content: space-between; gap: 18px 28px; flex-wrap: wrap; padding: 24px 26px; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-notice-card .result-hero { flex: 1 1 420px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-notice-card .result-hero p { line-height: 1.65; }
:is(.kp-rev, .kp-rev-overlay-root) .sr-notice-actions { flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-preview { display: flex; flex-direction: column; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-row { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 10px 14px; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; color: #334155; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-plan { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; color: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 700; line-height: 1.45; color: #1E293B; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-meta { flex: none; color: #64748B; font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-next-sprint-more { padding: 2px 2px 0; font-size: 12px; color: #64748B; }

@media (max-width: 640px) {
  :is(.kp-rev, .kp-rev-overlay-root) .today-hero { align-items: stretch; padding: 18px 16px; }
  :is(.kp-rev, .kp-rev-overlay-root) .today-hero-cta { width: 100%; }
  :is(.kp-rev, .kp-rev-overlay-root) .today-filter-actions { width: 100%; margin-left: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .upcoming-card, :is(.kp-rev, .kp-rev-overlay-root) .sr-notice-card { padding: 20px 16px; }
}
:is(.kp-rev, .kp-rev-overlay-root) .result-stats {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px; margin: 20px 0; padding: 14px 0;
  border-top: 1px solid var(--kp-border); border-bottom: 1px solid var(--kp-border);
}
:is(.kp-rev, .kp-rev-overlay-root) .result-stats dt { font-size: 12px; color: #475569; margin-bottom: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .result-stats dd { margin: 0; font-size: 15px; font-weight: 700; color: var(--kp-ink); font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .progress-plain-list { margin: 0 0 16px; padding-left: 18px; font-size: 13px; color: var(--kp-ink); line-height: 1.8; }
:is(.kp-rev, .kp-rev-overlay-root) .tomorrow-box { background: #F8FAFC; border-radius: 10px; padding: 12px 14px; margin-bottom: 18px; }
:is(.kp-rev, .kp-rev-overlay-root) .tomorrow-box-title { font-size: 12px; font-weight: 600; color: #475569; margin-bottom: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .tomorrow-box-body { font-size: 13.5px; font-weight: 600; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .result-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }


:is(.kp-rev, .kp-rev-overlay-root) .section-title-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 2px; }
:is(.kp-rev, .kp-rev-overlay-root) .section-title-row h2 { margin: 0; font-size: 16px; font-weight: 750; color: var(--kp-ink); }

:is(.kp-rev, .kp-rev-overlay-root) .plan-list { display: flex; flex-direction: column; gap: 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card { transition: border-color .15s ease, box-shadow .15s ease; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card:hover { border-color: #BFCBFF; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card.is-highlight { border-color: var(--kp-primary); box-shadow: 0 0 0 3px var(--kp-primary-soft); }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .plan-card-meta { font-size: 12.5px; color: #475569; margin-bottom: 12px; display: flex; align-items: center; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .progress-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .progress-bar { flex: 1 1 160px; height: 6px; background: var(--kp-segment-bg); border-radius: 999px; overflow: hidden; }
:is(.kp-rev, .kp-rev-overlay-root) .progress-bar-fill { height: 100%; background: var(--kp-primary); border-radius: 999px; }
:is(.kp-rev, .kp-rev-overlay-root) .progress-text { font-size: 12.5px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 20px; margin: 0; padding-top: 12px; border-top: 1px solid var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .plan-dl dt { font-size: 12px; color: #475569; margin-bottom: 3px; }
:is(.kp-rev, .kp-rev-overlay-root) .plan-dl dd { margin: 0; font-size: 13.5px; color: var(--kp-ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

:is(.kp-rev, .kp-rev-overlay-root) .plans-top-actions { display: flex; justify-content: flex-start; }


:is(.kp-rev, .kp-rev-overlay-root) .detail-head { display: flex; flex-direction: column; gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .detail-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .detail-title-row h2 { margin: 0; font-size: 20px; line-height: 1.35; font-weight: 800; color: var(--kp-ink); letter-spacing: -.01em; }
:is(.kp-rev, .kp-rev-overlay-root) .detail-sub { margin: 0; font-size: 13.5px; color: #475569; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .detail-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; position: relative; }
:is(.kp-rev, .kp-rev-overlay-root) .replan-left-text { font-size: 12.5px; color: #475569; font-variant-numeric: tabular-nums; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-dropdown { position: relative; display: inline-block; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-menu {
  position: absolute;
  right: 0; top: calc(100% + 6px);
  min-width: 168px;
  background: #FFFFFF;
  border: 1px solid var(--kp-border);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, .14);
  padding: 5px;
  z-index: 50;
  display: flex; flex-direction: column; gap: 2px;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-menu button {
  display: flex; align-items: center; gap: 8px;
  width: 100%; text-align: left;
  border: 0; background: transparent;
  padding: 8px 10px; border-radius: 7px;
  font-size: 13px; font-weight: 500; color: var(--kp-ink);
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-menu button:hover { background: var(--kp-surface-subtle); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-menu button.is-danger { color: var(--kp-red-ink); }

:is(.kp-rev, .kp-rev-overlay-root) .inline-confirm-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 11px 14px;
  background: var(--kp-primary-soft);
  border: 1px solid #D8E0FF;
  color: var(--kp-blue-deep);
  border-radius: 12px;
  font-size: 13px;
  font-weight: 500;
}
:is(.kp-rev, .kp-rev-overlay-root) .inline-confirm-bar.is-warn { background: var(--kp-amber-soft); border-color: #FDE68A; color: var(--kp-amber-deep); }

:is(.kp-rev, .kp-rev-overlay-root) .detail-grid { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); gap: 16px; align-items: start; }

:is(.kp-rev, .kp-rev-overlay-root) .cal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-month { font-size: 13.5px; font-weight: 700; color: var(--kp-ink); font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-week { text-align: center; font-size: 11.5px; font-weight: 600; color: #475569; padding: 4px 0; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day {
  min-height: 50px;
  border: 1px solid transparent;
  background: #FFFFFF;
  border-radius: 8px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  padding: 4px 2px;
  font-size: 12.5px; font-weight: 600; color: var(--kp-ink);
  font-variant-numeric: tabular-nums;
  transition: background-color .15s ease, border-color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .cal-day:hover { background: #F8FAFC; border-color: var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-other { color: #475569; font-weight: 500; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-today { background: var(--kp-primary); color: #FFFFFF; border-color: var(--kp-primary); font-weight: 800; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-selected { outline: 2px solid var(--kp-primary); outline-offset: 1px; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-selected:not(.is-today) { background: var(--kp-primary-soft); color: var(--kp-primary); border-color: #BFCBFF; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day-sub { font-size: 10.5px; font-weight: 500; color: #475569; line-height: 1.1; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-today .cal-day-sub { color: #EEF2FF; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--kp-green); }
:is(.kp-rev, .kp-rev-overlay-root) .cal-day.is-today .cal-day-dot { background: #FFFFFF; }
:is(.kp-rev, .kp-rev-overlay-root) .cal-legend { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 10px; font-size: 12px; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .legend-item { display: inline-flex; align-items: center; gap: 5px; }
:is(.kp-rev, .kp-rev-overlay-root) .legend-dot { width: 7px; height: 7px; border-radius: 50%; }

:is(.kp-rev, .kp-rev-overlay-root) .day-task-block { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .day-task-block h3 { margin: 0 0 10px; font-size: 14px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .day-task-list { display: flex; flex-direction: column; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .day-task-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 9px 11px; background: var(--kp-surface-subtle); border-radius: 8px;
  font-size: 12.5px;
}
:is(.kp-rev, .kp-rev-overlay-root) .day-task-name { color: var(--kp-ink); font-weight: 500; }
:is(.kp-rev, .kp-rev-overlay-root) .day-task-sub { font-size: 11.5px; color: #475569; margin-top: 2px; }

:is(.kp-rev, .kp-rev-overlay-root) .right-section + .right-section { border-top: 1px solid var(--kp-border); margin-top: 16px; padding-top: 16px; }
:is(.kp-rev, .kp-rev-overlay-root) .right-section h3 { margin: 0 0 10px; font-size: 14.5px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-list-rows { display: flex; flex-direction: column; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-list-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 9px 0; border-bottom: 1px dashed var(--kp-border);
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-list-row:last-child { border-bottom: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-list-row-title { font-size: 13.5px; font-weight: 600; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-list-row-sub { font-size: 12px; color: #475569; margin-top: 2px; }


:is(.kp-rev, .kp-rev-overlay-root) .materials-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .filter-pills { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .filter-pill {
  border: 1px solid transparent; background: transparent; color: #475569;
  padding: 6px 13px; border-radius: 999px; font-size: 13px; font-weight: 600; min-height: 34px;
  transition: background-color .15s ease, color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .filter-pill:hover { background: #E9EEF6; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .filter-pill[aria-pressed="true"] { background: var(--kp-primary-soft); color: var(--kp-primary); border-color: #D8E0FF; font-weight: 700; }

:is(.kp-rev, .kp-rev-overlay-root) .materials-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .material-card {
  background: #FFFFFF; border: 1px solid var(--kp-border); border-radius: 14px;
  padding: 18px; box-shadow: var(--kp-shadow);
  display: flex; flex-direction: column; gap: 10px; text-align: left;
  transition: border-color .15s ease, box-shadow .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .material-card:hover { border-color: #BFCBFF; }
:is(.kp-rev, .kp-rev-overlay-root) .material-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .material-card-top .kp-badge { flex-shrink: 0; white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .material-card h3 { margin: 0; font-size: 15px; font-weight: 700; color: var(--kp-ink); line-height: 1.4; }
:is(.kp-rev, .kp-rev-overlay-root) .material-points { margin: 0; font-size: 12.5px; color: #475569; line-height: 1.55; }
:is(.kp-rev, .kp-rev-overlay-root) .material-foot { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--kp-border); display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #475569; }

:is(.kp-rev, .kp-rev-overlay-root) .chip-wrap { display: flex; flex-wrap: wrap; gap: 7px; }
:is(.kp-rev, .kp-rev-overlay-root) .chip-static { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; background: var(--kp-primary-soft); color: var(--kp-primary); font-size: 12px; font-weight: 600; }
:is(.kp-rev, .kp-rev-overlay-root) .answer-block { background: var(--kp-surface-subtle); border-radius: 10px; padding: 12px 14px; font-size: 13px; color: var(--kp-ink); line-height: 1.7; }


:is(.kp-rev, .kp-rev-overlay-root) .session-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .session-progress-wrap { display: flex; align-items: center; gap: 12px; flex: 1; max-width: 440px; min-width: 180px; }
:is(.kp-rev, .kp-rev-overlay-root) .session-segments { display: flex; gap: 6px; flex: 1; }
:is(.kp-rev, .kp-rev-overlay-root) .session-seg { flex: 1; height: 6px; border-radius: 99px; background: var(--kp-border); }
:is(.kp-rev, .kp-rev-overlay-root) .session-seg.is-done { background: var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .session-seg.is-current { background: var(--kp-primary); opacity: .55; }
:is(.kp-rev, .kp-rev-overlay-root) .session-count { font-size: 13px; font-weight: 600; color: var(--kp-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .session-card { padding: 22px 24px; }
:is(.kp-rev, .kp-rev-overlay-root) .session-eyebrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; font-size: 12.5px; color: #475569; font-weight: 600; }
:is(.kp-rev, .kp-rev-overlay-root) .session-q-title { margin: 0 0 14px; font-size: 18px; line-height: 1.65; font-weight: 600; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .session-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .session-quick { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--kp-border); font-size: 12px; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .quick-btn {
  border: 1px solid var(--kp-border); background: #FFFFFF; color: #475569;
  border-radius: 7px; padding: 3px 9px; font-size: 12px; font-weight: 600;
}
:is(.kp-rev, .kp-rev-overlay-root) .quick-btn:hover { border-color: var(--kp-primary); color: var(--kp-primary); }

:is(.kp-rev, .kp-rev-overlay-root) .feedback-box { margin-top: 16px; border-radius: 12px; padding: 14px 16px; border: 1px solid; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-correct { background: var(--kp-green-soft); border-color: #BBF7D0; color: var(--kp-green-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-partial { background: var(--kp-amber-soft); border-color: #FDE68A; color: var(--kp-amber-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-wrong { background: var(--kp-red-soft); border-color: #FECDD3; color: var(--kp-red-deep); }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-title { font-size: 15px; font-weight: 800; margin: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-text { font-size: 13px; margin: 4px 0 0; line-height: 1.6; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-box details { margin-top: 10px; font-size: 13px; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-box details summary { cursor: pointer; font-weight: 600; color: inherit; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .feedback-ai-btn { border-color: #C7D2FE; color: var(--kp-indigo-ink); background: #FFFFFF; }


:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: var(--kp-overlay-bg);
  opacity: 0;
  transition: opacity .28s ease;
  display: flex;
  overflow: hidden;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-backdrop.is-drawer { justify-content: flex-end; align-items: stretch; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-backdrop.is-modal { justify-content: center; align-items: center; padding: 20px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-backdrop.is-open { opacity: 1; }

:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-drawer {
  width: min(560px, 100vw);
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: #FFFFFF;
  border-radius: 16px 0 0 16px;
  box-shadow: var(--kp-overlay-shadow);
  transform: translate3d(104%, 0, 0);
  transition: transform var(--kp-dur-drawer) var(--kp-ease-drawer);
  outline: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-drawer.is-open { transform: translate3d(0, 0, 0); }

:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal {
  width: min(560px, 100%);
  max-height: min(88dvh, 860px);
  display: flex;
  flex-direction: column;
  background: #FFFFFF;
  border-radius: 16px;
  box-shadow: var(--kp-modal-shadow);
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(.985);
  transition: opacity .2s var(--kp-ease-drawer), transform .2s var(--kp-ease-drawer);
  outline: none;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal.is-open { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal.kp-rev-modal-wide { width: min(920px, 100%); }
:is(.kp-rev, .kp-rev-overlay-root) .d-head-left.has-extra { flex: 1; flex-wrap: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-create-plan-names { flex: 1 1 220px; display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 420px; margin-left: 10px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-create-plan-names .sr-name-field { flex: 1 1 0; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-create-plan-names .kp-input { width: 100%; flex: 1 1 auto; min-width: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-create-plan-body .start-actions { margin: 12px -20px -16px; border-radius: 0; }

:is(.kp-rev, .kp-rev-overlay-root) .d-head {
  flex: none;
  padding: 16px 24px 14px;
  border-bottom: 1px solid var(--kp-border);
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  min-height: 64px;
}
:is(.kp-rev, .kp-rev-overlay-root) .d-head-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .d-head h2 { margin: 0; font-size: 18px; line-height: 1.3; font-weight: 750; color: var(--kp-ink); letter-spacing: -.01em; }
:is(.kp-rev, .kp-rev-overlay-root) .d-back-btn {
  display: inline-flex; align-items: center; gap: 8px;
  border: 0; background: transparent; color: var(--kp-primary);
  font-size: 13px; font-weight: 600; padding: 5px 8px 5px 0; border-radius: 6px;
  white-space: nowrap; vertical-align: middle;
}
:is(.kp-rev, .kp-rev-overlay-root) .d-back-btn svg { flex: none; display: block; }
:is(.kp-rev, .kp-rev-overlay-root) .d-back-btn:hover { color: var(--kp-primary-hover); }

:is(.kp-rev, .kp-rev-overlay-root) .d-body {
  flex: 1; min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 24px 24px;
  scroll-padding-top: 16px;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .d-body { padding: 16px 20px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .d-head { padding: 18px 20px 14px; }

:is(.kp-rev, .kp-rev-overlay-root) .d-foot {
  flex: none;
  padding: 12px 24px calc(16px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--kp-border);
  background: #FFFFFF;
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .d-foot { padding: 12px 20px calc(14px + env(safe-area-inset-bottom)); justify-content: flex-end; }
:is(.kp-rev, .kp-rev-overlay-root) .d-foot-note { font-size: 12px; color: #475569; display: flex; align-items: center; gap: 6px; line-height: 1.45; flex: 1 1 200px; }
:is(.kp-rev, .kp-rev-overlay-root) .d-foot-btns { display: flex; align-items: center; gap: 8px; flex: none; }

:is(.kp-rev, .kp-rev-overlay-root) .d-section + .d-section { border-top: 1px solid var(--kp-border); margin-top: 20px; padding-top: 20px; }
:is(.kp-rev, .kp-rev-overlay-root) .d-section h3 { margin: 0 0 12px; font-size: 14px; font-weight: 700; color: var(--kp-ink); display: flex; align-items: center; gap: 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .d-form-stack { display: flex; flex-direction: column; gap: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .d-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
:is(.kp-rev, .kp-rev-overlay-root) .d-days-note { font-size: 12.5px; color: #475569; margin: 0; font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .d-check-line { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; color: var(--kp-ink); cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .d-check-line input { accent-color: var(--kp-primary); margin: 0; }

:is(.kp-rev, .kp-rev-overlay-root) .discard-bar {
  margin-bottom: 14px;
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--kp-amber-soft);
  border: 1px solid #FDE68A;
  color: var(--kp-amber-deep);
  font-size: 12.5px; font-weight: 600;
}
:is(.kp-rev, .kp-rev-overlay-root) .discard-bar-btns { display: flex; align-items: center; gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .discard-bar .kp-btn { background: #FFFFFF; }

:is(.kp-rev, .kp-rev-overlay-root) .panel-anim { animation: panelIn .18s ease both; }
:is(.kp-rev, .kp-rev-overlay-root) .panel-anim-back { animation: panelBack .18s ease both; }
@keyframes panelIn{ from { opacity: 0; transform: translate3d(12px, 0, 0); } to { opacity: 1; transform: none; } }
@keyframes panelBack{ from { opacity: 0; transform: translate3d(-12px, 0, 0); } to { opacity: 1; transform: none; } }

:is(.kp-rev, .kp-rev-overlay-root) .settings-nav {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px;
  background: var(--kp-segment-bg); border-radius: 10px; padding: 4px;
  margin-bottom: 20px;
}
:is(.kp-rev, .kp-rev-overlay-root) .settings-nav button {
  border: 0; background: transparent; border-radius: 8px;
  padding: 7px 4px; font-size: 12.5px; font-weight: 600; color: #475569;
  white-space: nowrap; transition: background-color .15s ease, color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .settings-nav button[aria-current="true"] { background: #FFFFFF; color: var(--kp-primary); font-weight: 700; box-shadow: 0 1px 3px rgba(15,23,42,.08); }

:is(.kp-rev, .kp-rev-overlay-root) .gs-link-row { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--kp-border); }

:is(.kp-rev, .kp-rev-overlay-root) .d-body > .d-section:first-child { border-top: 0; margin-top: 0; padding-top: 0; }

:is(.kp-rev, .kp-rev-overlay-root) .autonomy-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
:is(.kp-rev, .kp-rev-overlay-root) .autonomy-btn {
  min-height: 40px; padding: 8px 8px;
  border: 1px solid var(--kp-input-border); border-radius: 9px;
  background: #FFFFFF; color: #334155; font-size: 12.5px; font-weight: 600;
  transition: background-color .15s ease, border-color .15s ease, color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .autonomy-btn:hover { border-color: var(--kp-border-strong); }
:is(.kp-rev, .kp-rev-overlay-root) .autonomy-btn.is-active { background: var(--kp-primary-soft); border-color: var(--kp-primary); color: var(--kp-primary); font-weight: 700; }


:is(.kp-rev, .kp-rev-overlay-root) .agent-list { display: flex; flex-direction: column; gap: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .agent-item { border: 1px solid var(--kp-border); border-radius: 12px; padding: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .agent-item-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; font-size: 13px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .agent-msg { font-size: 13px; color: #475569; line-height: 1.6; margin-top: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .agent-msg strong { color: var(--kp-ink); font-weight: 600; }


:is(.kp-rev, .kp-rev-overlay-root) .file-drop {
  width: 100%;
  border: 1.5px dashed var(--kp-border-strong);
  background: #F8FAFC;
  border-radius: 10px;
  padding: 18px 14px;
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  color: #334155; font-size: 13px; font-weight: 600;
  text-align: center;
}
:is(.kp-rev, .kp-rev-overlay-root) .file-drop:hover { border-color: var(--kp-primary); background: var(--kp-primary-soft); color: var(--kp-primary); }


:is(.kp-rev, .kp-rev-overlay-root) .kp-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  transform: translateX(-50%) translateY(4px);
  z-index: 1300;
  padding: 10px 18px;
  border-radius: 999px;
  background: #1F2937;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 12px 32px rgba(15, 23, 42, .22);
  max-width: calc(100vw - 32px);
  width: max-content;
  text-align: center;
  opacity: 0;
  pointer-events: none;
  transition: opacity .18s ease, transform .18s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .kp-toast.is-visible { opacity: 1; transform: translateX(-50%) translateY(0); }


:is(.kp-rev, .kp-rev-overlay-root) .demo-panel {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 900;
  max-width: calc(100vw - 32px);
}
:is(.kp-rev, .kp-rev-overlay-root) .demo-fab {
  display: inline-flex; align-items: center; gap: 8px;
  border: 1px solid var(--kp-border-strong);
  background: #1F2937;
  color: #FFFFFF;
  border-radius: 999px;
  padding: 9px 15px;
  font-size: 12.5px; font-weight: 600;
  box-shadow: 0 8px 24px rgba(15, 23, 42, .2);
}
:is(.kp-rev, .kp-rev-overlay-root) .demo-fab:hover { background: #111827; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-fab-dot { width: 7px; height: 7px; border-radius: 50%; background: #86EFAC; }

:is(.kp-rev, .kp-rev-overlay-root) .demo-box {
  width: min(380px, calc(100vw - 32px));
  max-height: 70vh;
  overflow-y: auto;
  background: #FFFFFF;
  border: 1px solid var(--kp-border-strong);
  border-radius: 14px;
  box-shadow: 0 16px 44px rgba(15, 23, 42, .2);
  padding: 14px;
}
:is(.kp-rev, .kp-rev-overlay-root) .demo-box-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-box-head strong { font-size: 13.5px; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .demo-group-label { font-size: 11.5px; font-weight: 700; color: #475569; margin: 10px 0 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-btn {
  border: 1px solid var(--kp-border);
  background: #FFFFFF;
  color: var(--kp-ink);
  border-radius: 8px;
  padding: 7px 9px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  line-height: 1.35;
  transition: background-color .15s ease, border-color .15s ease;
}
:is(.kp-rev, .kp-rev-overlay-root) .demo-btn:hover { border-color: #BFCBFF; background: #F8FAFF; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-btn.is-active { border-color: var(--kp-primary); background: var(--kp-primary-soft); color: var(--kp-primary); font-weight: 700; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-btn small { display: block; font-size: 10.5px; font-weight: 400; color: #475569; margin-top: 1px; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-view-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--kp-border); font-size: 12px; font-weight: 600; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-compare { margin-top: 10px; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-compare summary { font-size: 12px; font-weight: 600; color: #334155; cursor: pointer; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11.5px; line-height: 1.5; }
:is(.kp-rev, .kp-rev-overlay-root) .demo-table th, :is(.kp-rev, .kp-rev-overlay-root) .demo-table td { border: 1px solid var(--kp-border); padding: 6px; text-align: left; vertical-align: top; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .demo-table th { background: #F8FAFC; color: #475569; font-weight: 700; }


@media (max-width: 960px){
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-row { grid-template-columns: 1fr; gap: 12px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-row > .sr-field,
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-row .sr-scope-subjects,
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-row .sr-grade { width: 100%; max-width: none; grid-column: 1; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-range-controls { width: 100%; flex-wrap: wrap; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal .sr-date-input { flex: 1 1 130px; width: auto; }
}

@media (max-width: 1080px){
  :is(.kp-rev, .kp-rev-overlay-root) .kp-topbar { gap: 12px; padding: 0 16px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-navbtn { padding: 8px 10px; font-size: 12.5px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-brand-sub { display: none; }
}

@media (max-width: 820px){
  :is(.kp-rev, .kp-rev-overlay-root) .kp-topbar { flex-wrap: wrap; gap: 0; padding: 8px 14px 0; min-height: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-brand { order: 1; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-logo { width: 32px; height: 32px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-brand-title { font-size: 15.5px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-brand-sub { display: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-top-actions { order: 2; margin-left: auto; gap: 4px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-topnav {
    order: 3; flex: 0 0 100%; width: 100%;
    margin: 6px -14px 0; padding: 0 14px 8px;
    overflow-x: auto; gap: 3px; flex-wrap: nowrap;
    scrollbar-width: none; -webkit-overflow-scrolling: touch;
  }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-topnav::-webkit-scrollbar { display: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-navbtn { flex: none; padding: 7px 11px; font-size: 12.5px; min-height: 38px; }

  :is(.kp-rev, .kp-rev-overlay-root) .kp-page-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "eyebrow actions" "title title"; align-items: center; gap: 8px 12px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-head-title { display: contents; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-eyebrow { grid-area: eyebrow; margin-bottom: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-page-title { grid-area: title; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-head-actions { grid-area: actions; justify-self: end; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row { grid-template-columns: 1fr; gap: 12px; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row > .sr-field, :is(.kp-rev, .kp-rev-overlay-root) .sr-row .sr-scope-subjects, :is(.kp-rev, .kp-rev-overlay-root) .sr-row .sr-grade { width: 100%; max-width: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-range, :is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-rhythm, :is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .sr-rest,
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row-3 .sr-scope-subjects, :is(.kp-rev, .kp-rev-overlay-root) .sr-row-3 .sr-grade { grid-column: 1; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-range-controls { width: 100%; flex-wrap: wrap; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-date-input { flex: 1 1 130px; width: auto; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .stepper button { width: 40px; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-row-2 .stepper-val { min-width: 46px; }
  :is(.kp-rev, .kp-rev-overlay-root) .sr-name-grid { grid-template-columns: 1fr; }

  
  :is(.kp-rev, .kp-rev-overlay-root) .kp-cycle-bar {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 10px;
    row-gap: 2px;
    padding: 10px 12px;
  }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-icon { grid-column: 1; grid-row: 1 / 3; align-self: center; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-text { display: contents; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-part1 { grid-column: 2; grid-row: 1; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-sep2 { display: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-part2 { grid-column: 2; grid-row: 2; font-size: 12.5px; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-actions { grid-column: 3; grid-row: 1 / 3; }
  :is(.kp-rev, .kp-rev-overlay-root) .cb-actions .kp-btn { min-height: 36px; }

  :is(.kp-rev, .kp-rev-overlay-root) .detail-grid, :is(.kp-rev, .kp-rev-overlay-root) .plan-dl, :is(.kp-rev, .kp-rev-overlay-root) .d-grid-2 { grid-template-columns: 1fr; }
  :is(.kp-rev, .kp-rev-overlay-root) .unit-check-grid { grid-template-columns: 1fr; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-card { padding: 16px 14px; }
  :is(.kp-rev, .kp-rev-overlay-root) .start-actions { margin: 12px -14px -16px; padding: 12px 14px calc(12px + env(safe-area-inset-bottom)); }
  :is(.kp-rev, .kp-rev-overlay-root) .session-card { padding: 16px; }
  :is(.kp-rev, .kp-rev-overlay-root) .task-card { flex-wrap: wrap; }
  :is(.kp-rev, .kp-rev-overlay-root) .task-body { flex: 1 1 calc(100% - 50px); }
  :is(.kp-rev, .kp-rev-overlay-root) .task-side { flex-direction: row; align-items: center; gap: 10px; margin-left: 46px; flex-wrap: wrap; align-self: center; }
  :is(.kp-rev, .kp-rev-overlay-root) .task-card-compact .task-body { flex: 1 1 auto; }
  :is(.kp-rev, .kp-rev-overlay-root) .task-card-compact .task-side { margin-left: 0; }

  
  :is(.kp-rev, .kp-rev-overlay-root) .kp-btn-sm { min-height: 38px; }
  :is(.kp-rev, .kp-rev-overlay-root) .stepper { height: 40px; }
  :is(.kp-rev, .kp-rev-overlay-root) .stepper button { width: 40px; min-width: 40px; height: 40px; min-height: 40px; }
  :is(.kp-rev, .kp-rev-overlay-root) .day-pill { min-height: 38px; padding: 7px 10px; }
  :is(.kp-rev, .kp-rev-overlay-root) .filter-pill { min-height: 38px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-toggle { min-height: 36px; }

  :is(.kp-rev, .kp-rev-overlay-root) .today-bottom-bar { position: static; }

  :is(.kp-rev, .kp-rev-overlay-root) .d-body { padding: 14px 16px 20px; }
  :is(.kp-rev, .kp-rev-overlay-root) .d-head { padding: 14px 16px 12px; }
  :is(.kp-rev, .kp-rev-overlay-root) .d-foot { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); }
  :is(.kp-rev, .kp-rev-overlay-root) .d-foot-btns { width: 100%; justify-content: flex-end; }

  :is(.kp-rev, .kp-rev-overlay-root) .kp-btn-primary, :is(.kp-rev, .kp-rev-overlay-root) .kp-btn-lg, :is(.kp-rev, .kp-rev-overlay-root) .materials-toolbar .kp-btn { min-height: 40px; }
  :is(.kp-rev, .kp-rev-overlay-root) .settings-nav button { font-size: 11.5px; padding: 7px 2px; }

  :is(.kp-rev, .kp-rev-overlay-root) .demo-panel { left: 10px; bottom: 10px; }
  :is(.kp-rev, .kp-rev-overlay-root) .demo-fab { padding: 8px 12px; font-size: 12px; }
}

@media (max-width: 560px){
  
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-drawer { width: 100vw; border-radius: 0; border-left: 0; }

  
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-backdrop.is-modal { align-items: flex-end; padding: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal {
    width: 100%; max-width: 100%; max-height: 92dvh;
    border-radius: 16px 16px 0 0;
    opacity: 1;
    transform: translate3d(0, 100%, 0);
    transition: transform .32s var(--kp-ease-drawer);
  }
  :is(.kp-rev, .kp-rev-overlay-root) .kp-rev-modal.is-open { transform: translate3d(0, 0, 0); }

  :is(.kp-rev, .kp-rev-overlay-root) .kp-role-opt { padding: 4px 9px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-grid { gap: 6px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-label { padding: 9px 8px; flex-direction: column; gap: 4px; align-items: flex-start; }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-label input { position: absolute; opacity: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-label::before {
    content: ""; width: 14px; height: 14px; border-radius: 50%;
    border: 1.5px solid var(--kp-border-strong); background: #FFFFFF; flex: none;
  }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-label:has(input:checked)::before { border: 4px solid var(--kp-primary); }
  :is(.kp-rev, .kp-rev-overlay-root) .result-stats { grid-template-columns: 1fr; gap: 10px; }

  
  :is(.kp-rev, .kp-rev-overlay-root) .pill-group {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
    width: 100%;
  }
  :is(.kp-rev, .kp-rev-overlay-root) .day-pill { width: 100%; padding: 5px 2px; font-size: 12px; }

  
  :is(.kp-rev, .kp-rev-overlay-root) .session-top { flex-wrap: nowrap; gap: 10px; }
  :is(.kp-rev, .kp-rev-overlay-root) .session-top .session-kind-badge { display: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .session-progress-wrap { min-width: 0; }
  :is(.kp-rev, .kp-rev-overlay-root) .today-bottom-note { display: none; }
  :is(.kp-rev, .kp-rev-overlay-root) .today-bottom-bar { justify-content: stretch; }
  :is(.kp-rev, .kp-rev-overlay-root) .today-bottom-bar .kp-btn { width: 100%; }
}

@media (max-width: 380px){
  :is(.kp-rev, .kp-rev-overlay-root) .kind-sub { font-size: 11px; }
  :is(.kp-rev, .kp-rev-overlay-root) .kind-title { font-size: 12.5px; }
}

@media (prefers-reduced-motion: reduce){
  :is(.kp-rev, .kp-rev-overlay-root) *, :is(.kp-rev, .kp-rev-overlay-root) *::before, :is(.kp-rev, .kp-rev-overlay-root) *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
    scroll-behavior: auto !important;
  }
}

/* ------------------------ Review execution heatmap ---------------------- */
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-card { display: flex; flex-direction: column; gap: 14px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-head { align-items: flex-start; margin-bottom: 0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-title-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-sub { margin: 3px 0 0; font-size: 12px; color: var(--kp-muted); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-today-pill { flex: none; display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; background: var(--kp-primary-soft); color: var(--kp-primary); font-size: 12px; font-weight: 700; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 10px 12px; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-stat-label { font-size: 11.5px; font-weight: 600; color: var(--kp-muted); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-stat-value { font-size: 20px; font-weight: 800; line-height: 1.2; letter-spacing: -.02em; color: var(--kp-ink); font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-stat-value small { margin-left: 3px; font-size: 12px; font-weight: 600; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-stat-sub { overflow: hidden; font-size: 11px; color: var(--kp-muted); white-space: nowrap; text-overflow: ellipsis; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-chart { display: flex; align-items: stretch; gap: 7px; overflow-x: auto; padding: 2px 2px 4px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-weekdays { flex: none; display: grid; grid-template-rows: repeat(7, 1fr); align-items: center; gap: 2px; width: 16px; margin-top: 19px; font-size: 10px; line-height: 1; color: var(--kp-muted); text-align: right; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-main { flex: 1 1 0; min-width: 640px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-months { display: grid; column-gap: 2px; height: 16px; margin-bottom: 3px; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-month { grid-row: 1; font-size: 11px; line-height: 16px; color: var(--kp-muted); white-space: nowrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-grid { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, auto); column-gap: 2px; row-gap: 2px; width: 100%; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell { width: 100%; min-width: 0; height: auto; aspect-ratio: 1 / 1; padding: 0; border: 0; border-radius: 3px; background: #EDF1F6; cursor: pointer; transition: transform .1s ease, box-shadow .1s ease; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell:hover:not(:disabled) { transform: scale(1.12); box-shadow: 0 0 0 1px rgba(15, 23, 42, .28); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-level-1 { background: #C6E8D0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-level-2 { background: #86D39A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-level-3 { background: #43B465; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-level-4 { background: #1E8E4A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-future { background: #F3F5F9; opacity: .7; cursor: default; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-today { box-shadow: 0 0 0 1.5px #fff, 0 0 0 3px var(--kp-primary); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-selected:not(.is-today) { box-shadow: 0 0 0 2px #334155; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-today:hover:not(:disabled),
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-cell.is-selected:hover:not(:disabled) { transform: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-detail { display: flex; flex-direction: column; gap: 9px; padding: 12px 14px; border: 1px solid var(--kp-border); border-radius: 10px; background: #F8FAFC; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-detail-date { font-size: 13.5px; font-weight: 700; color: var(--kp-ink); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-detail-total { margin-left: auto; font-size: 12.5px; font-weight: 600; color: #475569; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-breakdown { display: flex; gap: 8px; flex-wrap: wrap; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; border: 1px solid transparent; border-radius: 8px; background: #fff; font-size: 12px; font-weight: 500; color: var(--kp-muted); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind strong { font-variant-numeric: tabular-nums; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on { border-color: var(--kp-border); color: var(--kp-ink); font-weight: 600; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind-dot { width: 8px; height: 8px; border-radius: 50%; background: #CBD5E1; flex: none; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-login .kp-activity-kind-dot { background: #3B5BDB; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-task-start .kp-activity-kind-dot { background: #16A34A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-answer .kp-activity-kind-dot { background: #7C3AED; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-print .kp-activity-kind-dot { background: #D97706; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-login svg { color: #3B5BDB; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-task-start svg { color: #16A34A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-answer svg { color: #7C3AED; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-kind.is-on.is-print svg { color: #D97706; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-empty { font-size: 12px; color: var(--kp-muted); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-legend { flex: none; display: flex; flex-direction: column; align-items: center; gap: 5px; margin-top: 19px; padding: 3px 0 0 3px; font-size: 11px; line-height: 1; color: var(--kp-muted); }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-swatch { display: inline-block; width: 13px; height: 13px; border-radius: 3px; background: #EDF1F6; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-swatch.is-level-1 { background: #C6E8D0; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-swatch.is-level-2 { background: #86D39A; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-swatch.is-level-3 { background: #43B465; }
:is(.kp-rev, .kp-rev-overlay-root) .kp-activity-swatch.is-level-4 { background: #1E8E4A; }
@media (max-width: 720px) {
  :is(.kp-rev, .kp-rev-overlay-root) .kp-activity-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

`

function installStyles() {
  const doc = globalThis.document
  if (!doc || typeof doc.createElement !== 'function') return undefined
  const head = doc.head || doc.body
  if (!head || typeof head.appendChild !== 'function') return undefined
  const created = []
  const existingStyle = doc.querySelector(`style[${STYLE_ATTR}]`)
  if (existingStyle) {
    if (existingStyle.textContent !== STYLES) existingStyle.textContent = STYLES
  } else {
    const style = doc.createElement('style')
    style.setAttribute(STYLE_ATTR, '')
    style.textContent = STYLES
    head.appendChild(style)
    created.push(style)
  }
  if (katexCssText && !doc.querySelector(`style[${KATEX_STYLE_ATTR}]`)) {
    const katexStyle = doc.createElement('style')
    katexStyle.setAttribute(KATEX_STYLE_ATTR, '')
    katexStyle.textContent = katexCssText
    head.appendChild(katexStyle)
    created.push(katexStyle)
  }
  return created.length > 0 ? () => { created.forEach((node) => node.remove()) } : undefined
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
  const workbenchStore = createWorkbenchStore()
  // Only disposed when the plugin fiber unloads, never on main-panel switches.
  ctx.effect(() => () => workbenchStore.dispose(), `${ENTRY_NAME}: workbench store`)
  // DSH's sidebar only re-reads its Session list on reconnect; ask it to refresh so
  // KidPilot audit sessions (kp-airun_…) appear under the feature workspace promptly.
  const refreshDshSessions = () => {
    try {
      const sessions = ctx.get('sessions')
      if (sessions && typeof sessions.refresh === 'function') {
        const pending = sessions.refresh()
        if (pending && typeof pending.catch === 'function') pending.catch(() => { /* best-effort sidebar refresh */ })
      }
    } catch (_) { /* sidebar refresh is best-effort */ }
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: () => ({ workbenchStore, refreshDshSessions }),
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
