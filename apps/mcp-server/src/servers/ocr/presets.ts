/** Normalized OCR engine and region modes. */

export type OcrEngine = 'vl' | 'structure' | 'ppocr'
export type OcrRegionMode = 'ocr' | 'formula' | 'table'

/** Optional full-page OCR features mapped to PaddleOCR API flags. */
export interface PagePresetOptions {
  enableChart?: boolean
  useDocUnwarping?: boolean
  lowContrastHandwriting?: boolean
}

/**
 * Build API optional payload for full-page homework/exam parsing.
 * Caller attaches `file` (Base64 or URL) and `fileType` (0=PDF, 1=image).
 * `visualize` is always forced off so the API never returns visualization images.
 * `returnMarkdownImages` keeps the figure crops referenced by the Markdown
 * (returned separately as `markdown.images`, never embedded in the text).
 */
export function buildPagePayload(
  engine: OcrEngine,
  options: PagePresetOptions = {},
): Record<string, unknown> {
  if (engine === 'vl') {
    return {
      useDocOrientationClassify: true,
      useDocUnwarping: options.useDocUnwarping ?? true,
      useLayoutDetection: true,
      layoutShapeMode: 'poly',
      layoutNms: true,
      layoutMergeBboxesMode: 'large',
      layoutThreshold: options.lowContrastHandwriting ? 0.4 : 0.45,
      useChartRecognition: options.enableChart ?? false,
      temperature: 0.0,
      topP: 0.8,
      repetitionPenalty: 1.08,
      prettifyMarkdown: true,
      showFormulaNumber: false,
      returnMarkdownImages: true,
      visualize: false,
    }
  }

  if (engine === 'structure') {
    return {
      useDocOrientationClassify: true,
      useDocUnwarping: options.useDocUnwarping ?? true,
      useTextlineOrientation: true,
      useRegionDetection: true,
      useFormulaRecognition: true,
      useTableRecognition: true,
      useChartRecognition: options.enableChart ?? false,
      useSealRecognition: false,
      layoutThreshold: options.lowContrastHandwriting ? 0.4 : 0.45,
      layoutNms: true,
      layoutMergeBboxesMode: 'large',
      textDetLimitType: 'max',
      textDetLimitSideLen: 1600,
      textRecScoreThresh: 0.25,
      returnMarkdownImages: true,
      visualize: false,
    }
  }

  // ppocr (PP-OCRv5 / PP-OCRv6)
  return {
    useDocOrientationClassify: true,
    useDocUnwarping: options.useDocUnwarping ?? false,
    useTextlineOrientation: true,
    textDetLimitType: 'max',
    textDetLimitSideLen: 1600,
    textRecScoreThresh: 0.25,
    visualize: false,
  }
}

/**
 * Build API optional payload for single-question / cropped-region re-recognition.
 * PaddleOCR-VL requires `useLayoutDetection: false` for `promptLabel` to take effect.
 */
export function buildRegionPayload(
  engine: OcrEngine,
  mode: OcrRegionMode,
): Record<string, unknown> {
  if (engine === 'vl') {
    const payload: Record<string, unknown> = {
      useDocOrientationClassify: false,
      useDocUnwarping: false,
      useLayoutDetection: false,
      promptLabel: mode,
      temperature: 0.0,
      topP: 0.8,
      repetitionPenalty: 1.05,
      prettifyMarkdown: true,
      visualize: false,
    }
    if (mode === 'formula') payload.minPixels = 512 * 512
    return payload
  }

  if (engine === 'structure') {
    return {
      useDocOrientationClassify: false,
      useDocUnwarping: false,
      useRegionDetection: false,
      useFormulaRecognition: mode === 'formula',
      useTableRecognition: mode === 'table',
      useSealRecognition: false,
      useChartRecognition: false,
      textRecScoreThresh: 0.2,
      visualize: false,
    }
  }

  return {
    useDocOrientationClassify: false,
    useDocUnwarping: false,
    useTextlineOrientation: true,
    textRecScoreThresh: 0.2,
    visualize: false,
  }
}
