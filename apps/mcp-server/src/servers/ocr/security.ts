import { isAbsolute, relative } from 'node:path'
import { readFile, realpath, stat } from 'node:fs/promises'
import { CodedError } from '../../shared/errors.js'

/** Validated local file passed to an OCR adapter without persisting or caching. */
export interface ValidatedFile {
  base64: string
  fileType: 0 | 1
  byteLength: number
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function detectFileType(buffer: Buffer): 0 | 1 | null {
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 0
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 1
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 1
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 1
  }
  return null
}

/**
 * Resolve a local path inside the allowed directories and validate its bytes.
 * Supports PDF, PNG, JPEG, and WebP; returns Base64 without caching or writing.
 */
export async function loadValidatedFile(
  filePath: string,
  allowedDirs: string[],
  maxBytes: number,
): Promise<ValidatedFile> {
  if (allowedDirs.length === 0) {
    throw new CodedError('OCR_CONFIG_INVALID', 'No allowed directories are configured.')
  }

  const resolvedAllowed: string[] = []
  for (const dir of allowedDirs) {
    try {
      resolvedAllowed.push(await realpath(dir))
    } catch {
      // A configured directory that does not exist cannot authorize any file.
    }
  }
  if (resolvedAllowed.length === 0) {
    throw new CodedError(
      'OCR_CONFIG_INVALID',
      'None of the configured upload directories exist. Create one or set KIDPILOT_OCR_ALLOWED_DIRS to an existing directory.',
    )
  }

  let sourcePath: string
  try {
    sourcePath = await realpath(filePath)
  } catch {
    throw new CodedError('OCR_PATH_DENIED', 'File path does not resolve to an existing file.')
  }

  if (!resolvedAllowed.some((dir) => isInside(dir, sourcePath))) {
    throw new CodedError('OCR_PATH_DENIED', 'File path is outside KIDPILOT_OCR_ALLOWED_DIRS.')
  }

  let info
  try {
    info = await stat(sourcePath)
  } catch {
    throw new CodedError('OCR_PATH_DENIED', 'File path cannot be read.')
  }
  if (!info.isFile()) {
    throw new CodedError('OCR_PATH_DENIED', 'File path must point to a regular file.')
  }
  if (info.size > maxBytes) {
    throw new CodedError(
      'OCR_IMAGE_TOO_LARGE',
      `File is ${info.size} bytes; the limit is ${maxBytes} bytes.`,
    )
  }

  let buffer: Buffer
  try {
    buffer = await readFile(sourcePath)
  } catch {
    throw new CodedError('OCR_PATH_DENIED', 'File path cannot be read.')
  }
  if (buffer.byteLength > maxBytes) {
    throw new CodedError(
      'OCR_IMAGE_TOO_LARGE',
      `File is ${buffer.byteLength} bytes; the limit is ${maxBytes} bytes.`,
    )
  }

  const fileType = detectFileType(buffer)
  if (fileType === null) {
    throw new CodedError(
      'OCR_UNSUPPORTED_FORMAT',
      'Only PNG, JPEG, WebP, and PDF files are supported.',
    )
  }

  return {
    base64: buffer.toString('base64'),
    fileType,
    byteLength: buffer.byteLength,
  }
}
