// Cuts the files of a skill into the pieces that the AI model reads.
//
// The training tool does the same in ai/src/skillmanager_ai/pieces.py. A
// fixture that both test suites check keeps the two sides identical: the model
// has to get exactly what it was trained on.

/** How a piece is built, counted in tokens. */
export interface Layout {
  /** A whole piece: start sign, heading, separator, text, separator. */
  length: number
  /** The heading at most. */
  head: number
  /** Its end that is kept when it is too long: the path of the file. */
  path: number
  /** Text that a piece shares with the one before it. */
  overlap: number
}

/** Path inside the skill and text. */
export type TextFile = readonly [path: string, text: string]

export interface Piece {
  /** Index of the file in the list that was given. */
  file: number
  ids: number[]
  /** Position in `ids` where the text begins, after the heading. */
  start: number
  /** The line of every token of the text, starting at 1. */
  lines: number[]
}

export interface Cut {
  pieces: Piece[]
  /** There was too much text, so some of it is not in the pieces. */
  partial: boolean
}

/** The part of a tokenizer that is needed here. */
export interface Tokens {
  encode(text: string, options?: { add_special_tokens?: boolean }): { ids: number[] }
  get_vocab(): Map<string, number>
}

const SCRIPTS = new Set('py sh bash zsh js mjs cjs ts tsx rb pl ps1 bat cmd php go rs lua'.split(' '))
const TEXTS = new Set([...SCRIPTS, ...'md mdx txt rst json yaml yml toml ini cfg conf env html htm css jsx java sql xml csv r swift kt c h cpp'.split(' ')])
const GENERATED = /(^|\/)(package-lock\.json|[^/]*\.min\.(js|css))$/i
const FRONTMATTER = /^[ \t\r\n]*---[ \t]*\n([^]*?)\n---/
const NAME = /^name:[ \t]*([^\n]+)/m
const DESCRIPTION = /^description:[ \t]*([^\n]*(?:\n[ \t]+[^\n]*)*)/m
const BLANKS = /[ \t\r\n\f\v]+/g
const NOT_BLANK = /[^ \t\r\n\f\v]/

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

function extension(path: string): string {
  const name = fileName(path)
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
}

/** True for files with text that was written by someone. */
export function readable(path: string): boolean {
  return (!fileName(path).includes('.') || TEXTS.has(extension(path))) && !GENERATED.test(path)
}

/** The first characters of a text. Emoji and other rare signs count as one, as they do in Python. */
function first(text: string, count: number): string {
  if (text.length <= count) return text
  let end = 0
  for (let i = 0; i < count && end < text.length; i++) end += (text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1
  return text.slice(0, end)
}

const last = (text: string, count: number): string => (text.length <= count ? text : [...text].slice(-count).join(''))
const trim = (text: string, signs: string): string => {
  let a = 0
  let b = text.length
  while (a < b && signs.includes(text[a])) a++
  while (b > a && signs.includes(text[b - 1])) b--
  return text.slice(a, b)
}
const oneLine = (text: string, count: number): string => trim(first(text.replace(BLANKS, ' '), count), ' ')

/** Name and description of a skill, or the start of the text if it has none. */
export function heading(text: string): string {
  const start = first(text, 6000)
  const front = FRONTMATTER.exec(start)?.[1]
  const found = front === undefined ? [] : [NAME, DESCRIPTION].flatMap((r) => r.exec(front)?.[1] ?? []).map((t) => trim(t, ' \t\r\n"\'>|'))
  return oneLine(found.join(' '), 300) || oneLine(start, 200)
}

const clean = (text: string): string => text.replaceAll('\r\n', '\n').replace(/^\ufeff/, '')
const hasText = (text: string): boolean => !text.includes('\0') && NOT_BLANK.test(clean(text))

/**
 * Parts of a text of at most `body` tokens that end at the end of a line where
 * possible. `newlines` holds the number of line ends in every token.
 */
function spans(newlines: number[], body: number, overlap: number, limit: number): [number, number][] {
  const ends = newlines.flatMap((n, i) => (n ? [i + 1] : []))
  const n = newlines.length
  const out: [number, number][] = []
  let a = 0
  /** Everything before it lies in front of the piece. */
  let e = 0
  while (a < n && out.length < limit) {
    let b = Math.min(n, a + body)
    while (e < ends.length && ends[e] <= a) e++
    if (b < n) {
      const early = a + Math.floor((body * 2) / 3)
      let late: number | undefined
      for (let i = e; i < ends.length && ends[i] <= b; i++) if (ends[i] >= early) late = ends[i]
      b = late ?? b
    }
    out.push([a, b])
    if (b >= n) break
    let near: number | undefined
    for (let i = e; near === undefined && i < ends.length && ends[i] < b; i++) if (ends[i] >= b - overlap) near = ends[i]
    a = Math.max(a + 1, near ?? b - overlap)
  }
  return out
}

/** The files that are read: SKILL.md, then scripts, then the rest, each by depth and name. */
export function order(paths: readonly string[]): number[] {
  const rank = paths.map((path) => [path.toLowerCase() === 'skill.md' ? 0 : 1, SCRIPTS.has(extension(path)) ? 0 : 1, path.split('/').length] as const)
  return paths
    .flatMap((path, i) => (readable(path) ? [i] : []))
    .sort((a, b) => rank[a][0] - rank[b][0] || rank[a][1] - rank[b][1] || rank[a][2] - rank[b][2] || (paths[a] < paths[b] ? -1 : 1))
}

/** The number of line ends in every token. */
export function lineEnds(vocab: ReadonlyMap<string, number>): number[] {
  // Vocabularies that work with bytes write a line end as "Ċ", others as it is.
  const sign = vocab.has('\n') ? '\n' : 'Ċ'
  const out: number[] = []
  for (const [token, id] of vocab) out[id] = token.split(sign).length - 1
  return Array.from(out, (n) => n ?? 0)
}

export class Cutter {
  private readonly newlines: number[]
  private readonly cls: number
  private readonly sep: number

  constructor(
    private readonly tokenizer: Tokens,
    private readonly layout: Layout
  ) {
    const ids = tokenizer.encode('a').ids
    this.cls = ids[0]
    this.sep = ids[ids.length - 1]
    this.newlines = lineEnds(tokenizer.get_vocab())
  }

  private tokens(text: string): number[] {
    return this.tokenizer.encode(text, { add_special_tokens: false }).ids
  }

  /** Start sign, title, path and separator. */
  private head(title: string, path: string): number[] {
    const { head, path: end } = this.layout
    const ids = this.tokens(`${title} | ${last(path, 50)}`)
    return [this.cls, ...(ids.length > head ? [...ids.slice(0, head - end), ...ids.slice(-end)] : ids), this.sep]
  }

  /** The pieces of a skill, the most important files first, at most `limit`. */
  cut(files: readonly TextFile[], limit: number): Cut {
    const { length, head, overlap } = this.layout
    const use = order(files.map(([path]) => path))
    const title = use.length ? heading(clean(files[use[0]][1])) : ''
    const pieces: Piece[] = []
    let partial = false
    for (const file of use) {
      const [path, whole] = files[file]
      if (!hasText(whole)) continue
      if (pieces.length >= limit) return { pieces, partial: true }
      const text = clean(whole)
      const begin = first(text, (limit - pieces.length) * length * 6)
      const ids = this.tokens(begin)
      const newlines = ids.map((id) => this.newlines[id])
      let line = 1
      const lines = newlines.map((n) => (line += n) - n)
      const start = this.head(title, path)
      const found = spans(newlines, length - head - 3, overlap, limit - pieces.length)
      for (const [a, b] of found) pieces.push({ file, ids: [...start, ...ids.slice(a, b), this.sep], start: start.length, lines: lines.slice(a, b) })
      partial ||= begin.length < text.length || found[found.length - 1][1] < ids.length
    }
    return { pieces, partial }
  }
}

/** The line with the strongest token and the lines around it that are at least half as strong. */
export function passage(tokens: readonly number[], lines: readonly number[]): [first: number, last: number] {
  const strength = new Map<number, number>()
  lines.forEach((line, i) => strength.set(line, Math.max(strength.get(line) ?? -Infinity, tokens[i])))
  const names = [...strength.keys()].sort((a, b) => a - b)
  const values = names.map((n) => strength.get(n) ?? 0)
  const best = values.indexOf(Math.max(...values))
  const enough = values[best] > 0 ? values[best] / 2 : Infinity
  let a = best
  let b = best
  while (a > 0 && values[a - 1] >= enough) a--
  while (b < names.length - 1 && values[b + 1] >= enough) b++
  return [names[a], names[b]]
}
