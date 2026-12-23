// Tells text from other data, in the same way for the own checks and the preview.

import fs from 'node:fs/promises'
import { extension, isScript } from '@shared/checks/units'

/** Characters that do not belong in a text. Tabs, line breaks and the colours of a terminal do. */
const ODD = /[\0-\x08\x0e-\x1a\x1c-\x1f\x7f\ufffd]/g
/** Texts in old character sets have some of them, programs and compressed data far more. */
const MAX_ODD = 0.3
/** Checked in parts, because a script can carry other data at its end. */
const PART = 1000

function isText(text: string): boolean {
  for (let i = 0; i < text.length; i += PART) {
    const part = text.slice(Math.min(i, Math.max(0, text.length - PART)), i + PART)
    if ((part.match(ODD)?.length ?? 0) > part.length * MAX_ODD) return false
  }
  return true
}

/**
 * The text of a file in every way that a program could read it, or nothing if
 * it is not text.
 *
 * Shells skip zero bytes, so a script counts as text no matter how many it
 * has. A file that says it is UTF-16 has one in every other place. It is read
 * both as UTF-16 and as a shell would read it, because the mark can be a lie.
 */
export function textsOf(data: Buffer, file: string): string[] {
  const utf16 = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : undefined
  const text = (utf16 ? data.subarray(2) : data).toString('utf8')
  const withoutZeros = text.replaceAll('\0', '')
  const script = isScript(file) || withoutZeros.startsWith('#!')
  // The text of a PDF is mostly compressed, even where the file around it is not.
  if (extension(file) === 'pdf' || !isText(utf16 || script ? withoutZeros : text)) return []
  return utf16 ? [new TextDecoder(utf16).decode(data), withoutZeros] : [text]
}

/** The first bytes of a file. */
export async function startOf(file: string, bytes: number): Promise<Buffer> {
  const fh = await fs.open(file, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    return buf.subarray(0, (await fh.read(buf, 0, bytes, 0)).bytesRead)
  } finally {
    await fh.close()
  }
}
