import type { Question } from './types.js'

export type Verdict = 'correct' | 'incorrect' | 'needs_self_check'

export interface GradeResult {
  verdict: Verdict
  submitted: string
  question_type: string
  correct_answer: string
  accepted_answers?: string[]
  explanation?: string
  note?: string
}

/** Normalize Unicode width, whitespace, and case for answer comparison. */
export function normalizeAnswer(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function compactAnswer(value: string): string {
  return normalizeAnswer(value).replace(/\s+/g, '')
}

function sameText(candidate: string, submittedNormalized: string, submittedCompact: string): boolean {
  return normalizeAnswer(candidate) === submittedNormalized || compactAnswer(candidate) === submittedCompact
}

function parseNumberToken(token: string): number | undefined {
  const trimmed = token.trim()
  if (trimmed.length === 0) return undefined
  const fraction = /^([+-]?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(trimmed)
  if (fraction) {
    const numerator = Number(fraction[1])
    const denominator = Number(fraction[2])
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return undefined
    return numerator / denominator
  }
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    const value = Number(trimmed)
    return Number.isFinite(value) ? value : undefined
  }
  return undefined
}

function splitNumericTokens(value: string): string[] {
  return value
    .normalize('NFKC')
    .trim()
    .split(/[,;，；]+|\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
}

function numbersEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
}

type NumericComparison = 'match' | 'mismatch' | 'unparsed'

function compareNumeric(expected: string, submitted: string, unordered: boolean): NumericComparison {
  const expectedTokens = splitNumericTokens(expected)
  const submittedTokens = splitNumericTokens(submitted)
  if (expectedTokens.length === 0 || expectedTokens.length !== submittedTokens.length) return 'mismatch'
  const expectedNumbers: number[] = []
  for (const token of expectedTokens) {
    const parsed = parseNumberToken(token)
    if (parsed === undefined) return 'unparsed'
    expectedNumbers.push(parsed)
  }
  const submittedNumbers: number[] = []
  for (const token of submittedTokens) {
    const parsed = parseNumberToken(token)
    if (parsed === undefined) return 'unparsed'
    submittedNumbers.push(parsed)
  }
  const left = unordered ? [...expectedNumbers].sort((a, b) => a - b) : expectedNumbers
  const right = unordered ? [...submittedNumbers].sort((a, b) => a - b) : submittedNumbers
  return left.every((value, index) => numbersEqual(value, right[index]!)) ? 'match' : 'mismatch'
}

/** Deterministically grade a submitted answer against a stored question. */
export function gradeAnswer(question: Question, submittedRaw: string | number): GradeResult {
  const raw = question.raw
  const questionType = (raw.type ?? 'unknown').toLowerCase()
  const submitted = String(submittedRaw)
  const submittedNormalized = normalizeAnswer(submitted)
  const submittedCompact = compactAnswer(submitted)
  const answer = raw.answer ?? ''
  const accepted = Array.isArray(raw.accept) ? raw.accept : []
  const base = {
    submitted,
    question_type: questionType,
    correct_answer: answer,
    ...(accepted.length > 0 ? { accepted_answers: accepted } : {}),
    ...(typeof raw.explanation === 'string' ? { explanation: raw.explanation } : {}),
  }

  const matchesAnswerOrAccept =
    (answer.length > 0 && sameText(answer, submittedNormalized, submittedCompact)) ||
    accepted.some((candidate) => sameText(candidate, submittedNormalized, submittedCompact))
  if (matchesAnswerOrAccept) {
    return { ...base, verdict: 'correct' }
  }

  if (questionType === 'choice') {
    const correctKey = answer.trim().toUpperCase()
    const submittedUpper = submitted.normalize('NFKC').trim().toUpperCase()
    if (submittedUpper === correctKey) return { ...base, verdict: 'correct' }
    const correctChoice = raw.choices?.find((choice) => choice.key.trim().toUpperCase() === correctKey)
    if (correctChoice?.text && sameText(correctChoice.text, submittedNormalized, submittedCompact)) {
      return { ...base, verdict: 'correct' }
    }
    return {
      ...base,
      verdict: 'incorrect',
      note: `Compare choice key or text with ${correctKey}.`,
    }
  }

  if (questionType === 'numeric') {
    const expectedTokens = splitNumericTokens(answer)
    if (expectedTokens.length === 0 || expectedTokens.some((token) => parseNumberToken(token) === undefined)) {
      return {
        ...base,
        verdict: 'needs_self_check',
        note: 'The reference answer could not be parsed as numbers; compare the submitted answer manually.',
      }
    }
    const comparison = compareNumeric(answer, submitted, raw.unordered === true)
    if (comparison === 'match') return { ...base, verdict: 'correct' }
    if (comparison === 'mismatch') return { ...base, verdict: 'incorrect' }
    return {
      ...base,
      verdict: 'needs_self_check',
      note: 'The submitted answer could not be parsed as numbers; compare it with the correct answer.',
    }
  }

  if (questionType === 'short') {
    if (accepted.length > 0) {
      return {
        ...base,
        verdict: 'incorrect',
        note: 'The answer did not match any accepted answer.',
      }
    }
    return {
      ...base,
      verdict: 'needs_self_check',
      note: 'This short-answer question has no accepted-answer list; compare the submitted answer manually.',
    }
  }

  return {
    ...base,
    verdict: 'needs_self_check',
    note: 'This question type cannot be graded deterministically; compare the submitted answer manually.',
  }
}
