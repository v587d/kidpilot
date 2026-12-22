import { describe, expect, it } from 'vitest'
import { buildIntakeDrafts, normalizeOcrMarkdown, splitOcrQuestions } from '../apps/dsh-plugin/src/intake.js'

describe('intake OCR splitting', () => {
  it('splits numbered questions and removes the worksheet heading', () => {
    const chunks = splitOcrQuestions('# Practice worksheet\n\n1. Compute: 3 + 5 = 8\n2. Solve for x: 2x + 3 = 11')
    expect(chunks).toEqual(['Compute: 3 + 5 = 8', 'Solve for x: 2x + 3 = 11'])
  })

  it('keeps multi-line question content and skips section headings', () => {
    const chunks = splitOcrQuestions([
      '一、选择题',
      '1. 下列各数中，最小的是（ ）',
      'A. -2   B. 0   C. 1',
      '2. 计算：$3+5$',
      '二、填空题',
      '3. 若 $x+2=5$，则 $x=$____。',
    ].join('\n'))
    expect(chunks).toHaveLength(3)
    expect(chunks[0]).toContain('A. -2')
    expect(chunks[2]).toContain('x=')
  })

  it('uses parenthesized numbering only when no top-level numbering exists', () => {
    expect(splitOcrQuestions('（1）计算 $1+1$\n（2）计算 $2+2$')).toEqual(['计算 $1+1$', '计算 $2+2$'])
    const nested = splitOcrQuestions('1. 阅读材料：\n（1）第一问\n（2）第二问\n2. 下一题')
    expect(nested).toHaveLength(2)
    expect(nested[0]).toContain('（1）第一问')
  })

  it('falls back to blank-line paragraphs when no numbering exists', () => {
    expect(splitOcrQuestions('第一题文字\n\n第二题文字')).toEqual(['第一题文字', '第二题文字'])
  })
})

describe('OCR markdown normalization', () => {
  it('turns PaddleOCR HTML figure wrappers into a markdown placeholder', () => {
    const raw = [
      'a.',
      '<div style="text-align: center;"><img src="imgs/img_in_image_box_796_910_1165_1355.jpg" alt="Image" width="12%" /></div>',
      '(v)',
    ].join('\n')
    const normalized = normalizeOcrMarkdown(raw)
    expect(normalized).toBe('a.\n[图]\n(v)')
    expect(normalized).not.toContain('<div')
    expect(normalized).not.toContain('<img')
    expect(normalized).not.toContain('imgs/')
  })

  it('converts markdown crop links, LaTeX delimiters, entities and inline HTML', () => {
    const raw = '<p>计算 \\(x^2 &amp; y\\)</p><p><strong>提示</strong><br/>![](imgs/img_in_image_box_1_2_3_4.jpg)</p>'
    const normalized = normalizeOcrMarkdown(raw)
    expect(normalized).toBe('计算 $x^2 & y$\n**提示**\n[图]')
  })

  it('keeps math comparison operators intact', () => {
    expect(normalizeOcrMarkdown('若 $a<b$，且 $c>d$，则成立')).toBe('若 $a<b$，且 $c>d$，则成立')
  })

  it('reports a warning and keeps [图] when an OCR page contains figures', () => {
    const result = buildIntakeDrafts({
      imageRef: 'img_abc.png',
      fileName: '看图题.png',
      ocr: {
        pages: [{
          markdown: '1. 看图回答\n<div style="text-align: center;"><img src="imgs/img_in_image_box_1_2_3_4.jpg" alt="Image" width="12%" /></div>\n2. 计算 $3+5$',
        }],
      },
    })
    expect(result.drafts).toHaveLength(2)
    expect(result.drafts[0]!.stem).toBe('看图回答\n[图]')
    expect(result.drafts[0]!.stem).not.toContain('<')
    expect(result.drafts[0]!.figures).toEqual([])
    expect(result.drafts[1]!.stem).toBe('计算 $3+5$')
    expect(result.warnings.some((warning) => warning.includes('插图'))).toBe(true)
  })

  it('resolves OCR figure crops into kp-figure tokens and attaches the crops to drafts', () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD'
    const raw = [
      '1. 看图回答',
      '<div style="text-align: center;"><img src="imgs/img_in_image_box_1_2_3_4.jpg" alt="Image" width="12%" /></div>',
      '2. 计算 $3+5$',
      '3. 再画一次',
      '![](./imgs/img_in_image_box_1_2_3_4.jpg)',
    ].join('\n')
    const figures: Array<{ key: string; dataUrl: string; source: string }> = []
    const normalized = normalizeOcrMarkdown(raw, {
      images: { 'imgs/img_in_image_box_1_2_3_4.jpg': dataUrl },
      figures,
    })
    expect(normalized).toContain('![图](kp-figure:fig-1)')
    expect(normalized).not.toContain('imgs/')
    expect(normalized.match(/kp-figure:fig-1/g)).toHaveLength(2)
    expect(figures).toEqual([{ key: 'fig-1', dataUrl, source: 'imgs/img_in_image_box_1_2_3_4.jpg' }])
    // Re-normalizing an already resolved stem keeps the token untouched.
    expect(normalizeOcrMarkdown('看图\n![图](kp-figure:fig-1)')).toBe('看图\n![图](kp-figure:fig-1)')
    // Uploaded markdown images are preserved as well.
    expect(normalizeOcrMarkdown('看图\n![图](/kidpilot/api/uploads/img_fig-abc.jpg)')).toBe('看图\n![图](/kidpilot/api/uploads/img_fig-abc.jpg)')

    const result = buildIntakeDrafts({
      imageRef: 'img_abc.png',
      fileName: '看图题.png',
      ocr: {
        pages: [{
          markdown: raw,
          images: { 'imgs/img_in_image_box_1_2_3_4.jpg': dataUrl },
        }],
      },
    })
    expect(result.drafts).toHaveLength(3)
    expect(result.drafts[0]!.stem).toBe('看图回答\n![图](kp-figure:fig-1)')
    expect(result.drafts[0]!.figures).toEqual([{ key: 'fig-1', dataUrl, source: 'imgs/img_in_image_box_1_2_3_4.jpg' }])
    expect(result.drafts[1]!.stem).toBe('计算 $3+5$')
    expect(result.drafts[1]!.figures).toEqual([])
    expect(result.drafts[2]!.stem).toBe('再画一次\n![图](kp-figure:fig-1)')
    expect(result.drafts[2]!.figures).toHaveLength(1)
    expect(result.warnings.some((warning) => warning.includes('插图'))).toBe(false)
  })
})

describe('intake draft construction', () => {
  it('builds editable drafts, extracts student answers, and derives OCR confidence', () => {
    const result = buildIntakeDrafts({
      imageRef: 'img_abc.png',
      fileName: '数学作业.png',
      ocr: {
        engine: 'vl',
        backend: 'mock',
        warnings: ['some blur'],
        pages: [{
          markdown: '1. 解方程 $2x=6$\n我的答案：x=4\n2. 计算 $3+5$',
          blocks: [
            { text: '解方程 $2x=6$', confidence: 0.7 },
            { text: '计算 $3+5$', confidence: 0.98 },
          ],
        }],
      },
    })
    expect(result.pageCount).toBe(1)
    expect(result.engine).toBe('vl')
    expect(result.warnings).toEqual(['some blur'])
    expect(result.drafts).toHaveLength(2)
    expect(result.drafts[0]).toMatchObject({
      originalImageRef: 'img_abc.png',
      sourceName: '数学作业.png',
      stem: '解方程 $2x=6$',
      wrongAnswer: 'x=4',
      answer: '',
      ocrConfidence: 0.7,
      include: true,
    })
    expect(result.drafts[1].ocrConfidence).toBe(0.98)
  })

  it('extracts student answers written after 答/答案 labels but keeps reference-answer labels in the stem', () => {
    const result = buildIntakeDrafts({
      imageRef: 'img_abc.png',
      fileName: '应用题.png',
      ocr: {
        pages: [{
          markdown: '1. 小明有 3 个苹果，又买了 2 个，一共几个？\n答：5 个\n2. 计算 $4+6$\n参考答案：10',
        }],
      },
    })
    expect(result.drafts).toHaveLength(2)
    expect(result.drafts[0]!.stem).toBe('小明有 3 个苹果，又买了 2 个，一共几个？')
    expect(result.drafts[0]!.wrongAnswer).toBe('5 个')
    expect(result.drafts[1]!.stem).toContain('参考答案：10')
    expect(result.drafts[1]!.wrongAnswer).toBe('')
  })

  it('reports an empty page instead of inventing a draft', () => {
    const result = buildIntakeDrafts({
      imageRef: 'img_empty.png',
      fileName: '空白.png',
      ocr: { pages: [{ markdown: '' }] },
    })
    expect(result.drafts).toEqual([])
    expect(result.warnings[0]).toContain('第 1 页')
  })
})
