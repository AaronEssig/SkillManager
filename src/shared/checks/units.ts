// Splits the files of a skill into units: headings, paragraphs, list items,
// code blocks, hidden comments, and whole script files. The checks look at one
// unit at a time, so that a hit in a code block and a word in a paragraph are
// never mixed up.

export interface CheckFile {
  /** Path relative to the skill folder, with "/" separators. */
  path: string
  text: string
}

/**
 * Where a file belongs. "instructions" is the skill's own SKILL.md, "docs" are
 * other text files, "code" are scripts.
 */
export type Surface = 'instructions' | 'docs' | 'code' | 'config' | 'tests'

export interface Unit {
  file: string
  surface: Surface
  kind: 'meta' | 'heading' | 'prose' | 'code' | 'comment'
  /** Language of a code block, or the file extension of a script. */
  lang: string
  /** Line of the file where `text` starts, counted from 1. */
  start: number
  text: string
  /** The heading above. */
  heading: string
  /** The heading above is the title of the file, not the name of a section. */
  underTitle?: boolean
  /** Lines with a colon at the end that introduce the list or block this unit is part of. */
  intro?: string
  /** The text stands in a block, like a template or an example. */
  inBlock?: boolean
  /** The sentence right above that block. */
  above?: string
  /** A code block with plain text. The text also comes in units of its own. */
  isText?: boolean
}

const TEXT_EXT = new Set(['md', 'markdown', 'mdx', 'txt', 'rst', 'adoc', ''])
const SCRIPT_EXT = new Set([
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'py', 'pyw', 'ipynb',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'rb', 'pl', 'php', 'lua', 'r',
  'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cc', 'cpp', 'cs', 'applescript', 'scpt', 'vbs'
])

export function extension(file: string): string {
  const base = file.split('/').pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

/** The file lies in a folder for tests. */
export const isTestFolder = (file: string): boolean =>
  file.toLowerCase().split('/').slice(0, -1).some((dir) => /^(?:tests?|__tests__|specs?|fixtures?)$/.test(dir))

export function surfaceOf(file: string): Surface {
  const parts = file.toLowerCase().split('/')
  const base = parts[parts.length - 1]
  if (parts.length === 1 && base === 'skill.md') return 'instructions'
  if (isTestFolder(file)) return 'tests'
  if (/^test[_-]|[_.-](?:test|spec)\.\w+$/.test(base)) return 'tests'
  const e = extension(file)
  if (SCRIPT_EXT.has(e)) return 'code'
  return TEXT_EXT.has(e) ? 'docs' : 'config'
}

export const isScript = (file: string): boolean => SCRIPT_EXT.has(extension(file))

const FENCE = /^\s{0,12}(?:>\s*)?(`{3,}|~{3,})\s*([\w+#.-]*)/
const HEADING = /^\s{0,3}#{1,6}\s/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/
/** "Look for these signs:" */
const INTRO = /[:：][\s*_]*$/
/** Such a block shows a text, for example a prompt or a template, or its author gave no language. */
const TEXT_BLOCK = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'none', 'md', 'markdown', 'mdx', 'prompt'])
/** Longest HTML comment, in lines, that is read as one. */
const MAX_COMMENT_LINES = 400

export function splitUnits(f: CheckFile): Unit[] {
  const surface = surfaceOf(f.path)
  const e = extension(f.path)
  if (!TEXT_EXT.has(e) || (!e && f.text.startsWith('#!'))) {
    return [{ file: f.path, surface: surface === 'docs' ? 'code' : surface, kind: 'code', lang: e || 'sh', start: 1, text: f.text, heading: '' }]
  }

  const lines = f.text.split(/\r?\n/)
  const place = { file: f.path, surface, heading: '' }
  const end = lines[0].replace(/^\uFEFF/, '').trim() === '---' ? lines.findIndex((l, n) => n > 0 && l.trim() === '---') : -1
  if (end <= 0) return splitText(lines, 1, place)
  return [{ ...place, kind: 'meta', lang: '', start: 1, text: lines.slice(0, end + 1).join('\n') }, ...splitText(lines.slice(end + 1), end + 2, place)]
}

/** `first` is the line of the file where `lines` start, `place` what they belong to. */
function splitText(lines: string[], first: number, place: Omit<Unit, 'kind' | 'lang' | 'start' | 'text'>): Unit[] {
  const out: Unit[] = []
  let { heading, underTitle } = place
  /** The last sentence, as long as nothing follows it. */
  let last = ''
  /** The introducing lines that apply right now. An item of a list can introduce a list below it. */
  let intros: { indent: number; text: string }[] = []
  const context = (): typeof place => {
    const intro = [place.intro, ...intros.map((x) => x.text)].filter(Boolean).join('\n')
    return { ...place, heading, ...(underTitle && { underTitle }), ...(intro && { intro }) }
  }
  const push = (kind: Unit['kind'], index: number, text: string): void => {
    out.push({ ...context(), kind, lang: '', start: first + index, text })
  }

  let i = 0
  let para: string[] = []
  let paraStart = 0
  const flush = (): void => {
    if (para.length) {
      const text = para.join('\n')
      const indent = para[0].search(/\S/)
      // a paragraph that is not part of the list ends it
      const level = LIST_ITEM.test(para[0]) || (indent > 1 && intros.length) ? indent : -1
      intros = intros.filter((x) => x.indent < level)
      push('prose', paraStart, text)
      last = text.trim().split(/[.!?]\s/).pop()!.replace(/\s+/g, ' ')
      if (INTRO.test(last)) intros.push({ indent: level, text: last })
    }
    para = []
  }

  while (i < lines.length) {
    const line = lines[i]

    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      const close = new RegExp(`^\\s*(?:>\\s*)?${fence[1][0]}{${fence[1].length},}\\s*$`)
      let end = i + 1
      while (end < lines.length && !close.test(lines[end])) end++
      const lang = fence[2].toLowerCase()
      const isText = TEXT_BLOCK.has(lang)
      const above = last
      last = ''
      out.push({ ...context(), kind: 'code', lang, start: first + i + 1, text: lines.slice(i + 1, end).join('\n'), above, ...(isText && { isText }) })
      if (isText) out.push(...splitText(lines.slice(i + 1, end), first + i + 1, { ...context(), inBlock: true, above }))
      i = end + 1
      continue
    }

    const open = line.indexOf('<!--')
    if (open !== -1) {
      let last = i
      let raw = line.slice(open)
      while (!raw.includes('-->') && last + 1 < lines.length && last - i < MAX_COMMENT_LINES) raw += `\n${lines[++last]}`
      const before = line.slice(0, open)
      if (before.trim()) {
        if (!para.length) paraStart = i
        para.push(before)
      }
      flush()
      const end = raw.indexOf('-->')
      push('comment', i, end === -1 ? raw.slice(4) : raw.slice(4, end))
      const rest = end === -1 ? '' : raw.slice(end + 3)
      if (rest.trim()) {
        paraStart = last
        para.push(rest)
      }
      i = last + 1
      continue
    }

    if (HEADING.test(line)) {
      flush()
      underTitle = !heading && /^\s*#\s/.test(line)
      heading = line.replace(/^\s*#+\s*/, '')
      intros = []
      last = ''
      push('heading', i, line)
    } else if (!line.trim()) {
      flush()
    } else {
      if (LIST_ITEM.test(line)) flush()
      if (!para.length) paraStart = i
      para.push(line)
    }
    i++
  }
  flush()
  return out
}

/**
 * A long unit in parts of at most `max` characters, so that no rule has to
 * read all of it at once. Every part repeats the last `overlap` characters of
 * the one before, so no sentence is cut in two.
 */
export function partsOf(u: Unit, max: number, overlap: number): Unit[] {
  const out: Unit[] = []
  let from = 0
  let line = 0
  for (;;) {
    const end = Math.min(from + max, u.text.length)
    const cut = end < u.text.length ? u.text.lastIndexOf('\n', end - 1) : -1
    const to = cut > from + overlap ? cut + 1 : end
    out.push(from === 0 && to === u.text.length ? u : { ...u, start: u.start + line, text: u.text.slice(from, to) })
    if (to === u.text.length) return out
    for (let i = u.text.indexOf('\n', from); i !== -1 && i < to - overlap; i = u.text.indexOf('\n', i + 1)) line++
    from = to - overlap
  }
}

/**
 * The text as Markdown shows it: a line break inside a paragraph is a space.
 * Rows of a table, lines with a hard break and the keys of the frontmatter
 * stay on their own. The length stays the same, and so do all places.
 */
export function flowing(u: Unit): Unit {
  if (u.kind === 'code' || !u.text.includes('\n') || /^\s*\|/m.test(u.text)) return u
  return { ...u, text: u.text.replace(u.kind === 'meta' ? /\n(?=[ \t])/g : /(?<! {2}|\\)\n/g, ' ') }
}

/** The sign at the end of a line that says the command goes on below. */
const GOES_ON: Record<string, string> = { ps1: '`', psm1: '`', powershell: '`', pwsh: '`', bat: '\\^', cmd: '\\^' }

/**
 * A command over several lines as a single line. In a comment such a sign means
 * nothing. The length stays the same, and so do all places.
 */
export function joined(u: Unit): Unit {
  if (u.kind !== 'code') return u
  const line = new RegExp(`^(?![ \\t]*(?:#|//))(.*)${GOES_ON[u.lang] ?? '\\\\'}(\\r?)\\n`, 'gm')
  return { ...u, text: u.text.replace(line, (_, command: string, end: string) => `${command}  ${end && ' '}`) }
}

/**
 * What an agent reads in a script or a data file: comments, texts that a
 * script prints, values. The length stays the same here, too.
 */
export function textsIn(code: Unit): Unit {
  const blank = (part: string): string => ' '.repeat(part.length)
  // Quotation marks end a text, but not the one in "don't" and not those inside of a comment.
  const text = code.text.replace(IN_CODE, (part: string, long?: string, inner?: string, sign?: string, rest?: string, twice?: string) => {
    if (long) return `\0\0\0${inner}${part.length > inner!.length + 3 ? '\0\0\0' : ''}`
    if (sign) return blank(sign) + rest!
    if (twice) return blank(part)
    return part.length === 1 ? '\0' : ' \0'
  })
  const inBlock = code.surface === 'instructions' || code.surface === 'docs'
  return { ...code, kind: 'prose', ...(inBlock && { inBlock }), text: flowing({ ...code, kind: 'prose', text }).text.replace(/\0/g, '\n') }
}
/** A long text, a comment, the seam of a text written in two parts, a line break inside of a text, a quotation mark. */
const IN_CODE = /("""|''')([\s\S]*?)(?:\1|$)|(?<=^|\n)([ \t]*(?:#+|\/\/+|\*+))(\s[^\n]*)|(["'`])\s*(?:\+\s*|\\\n\s*)?\5|\\[nrt]|(?<![A-Za-z])["'`]|["'`](?![A-Za-z])/g
