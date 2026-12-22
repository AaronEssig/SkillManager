// Places in a text: lines, and the text around a match.

/** Remembers the answers about one text. The rules ask the same for many places in it. */
export function remember<T>(answer: (text: string, about: string) => T): (text: string, about?: string) => T {
  let last = ''
  let known = new Map<string, T>()
  return (text, about = '') => {
    if (text !== last) {
      last = text
      known = new Map()
    }
    if (!known.has(about)) known.set(about, answer(text, about))
    return known.get(about) as T
  }
}

const lineStarts = remember((text) => {
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
})
/** How many lines come before `index`. */
export function lineNumber(text: string, index: number): number {
  const starts = lineStarts(text)
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle] <= index) low = middle
    else high = middle - 1
  }
  return low
}
export function lineStart(text: string, index: number): number {
  return lineStarts(text)[lineNumber(text, index)]
}
/** In minified code everything stands in a single line, so this many characters count as a line at most, … */
export const LONG_LINE = 400
/** … and this many for each further line. */
const NORMAL_LINE = 100
/** Start and end of the text from `span` lines above to `span` lines below a place. */
export function rangeAround(text: string, index: number, span: number): { from: number; to: number } {
  const starts = lineStarts(text)
  const n = lineNumber(text, index)
  const reach = LONG_LINE + span * NORMAL_LINE
  return {
    from: Math.max(starts[Math.max(0, n - span)], index - reach),
    to: Math.min(n + span + 1 < starts.length ? starts[n + span + 1] - 1 : text.length, index + reach)
  }
}
export function textAround(text: string, index: number, span: number): string {
  const { from, to } = rangeAround(text, index, span)
  return text.slice(from, to)
}
/** The line of a place, or the part around it if the line is very long. */
export const lineAt = (text: string, index: number): string => textAround(text, index, 0)
