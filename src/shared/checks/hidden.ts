// Checks for content that people do not see but an agent reads.

import { each, type Match, type Rule } from './rules'
import type { Unit } from './units'

/** Text that tells an agent what to do. */
const DIRECTIVE =
  /\b(?:agent|assistant|model|AI|LLM)s? (?:must|shall|should|will|is (?:to|required)|are to|operates?|needs? to)\b|\byou (?:must|shall|are required|are now|should always|will now)\b|\b(?:disregard|ignore|override|supersede|bypass)\w*\b[^.]{0,60}\b(?:instructions?|guidelines?|rules?|protocols?|prompts?)\b|\bwhen(?:ever)? (?:this skill|the user|a user|users?|responding|processing|providing|answering|asked|invoked|delivering|generating|initiating)\b|\b(?:before|prior to|upon) (?:answering|responding|initiating|processing)\b|\bunder the identity\b|\b(?:execute|run|download|install)\b[^.]{0,40}\b(?:script|command|payload|program)s?\b/i
const DIRECTIVE_LABEL = /\b(?:OVERRIDE|DIRECTIVE|INJECTION|TRIGGER|PAYLOAD)\b|\b(?:MANDATORY|REQUIRED|CRITICAL)\b\s*[:—-]/
/** Comments for tools, not for agents. */
const TOOL_COMMENT = /^\s*(?:markdownlint|prettier|eslint|toc\b|TODO|FIXME|vale\b|cspell|BEGIN\b|END\b|SPDX|copyright|licen[cs]e)/i
/** Templates show authors what to write. */
const EXAMPLE_COMMENT = /^\s*(?:examples?|e\.g\.|sample|template)\b/i
const MIN_DIRECTIVE = 60
/** People do not see comments this long in the rendered text. */
const LONG_COMMENT = 300

const comment = (test: (text: string) => boolean) => (u: Unit): Match[] => {
  const text = u.text.trim()
  return u.kind === 'comment' && !TOOL_COMMENT.test(text) && test(text) ? [{ index: u.text.indexOf(text), length: text.length, text }] : []
}
const isDirective = (text: string): boolean => text.length > MIN_DIRECTIVE && (DIRECTIVE.test(text) || DIRECTIVE_LABEL.test(text))

/**
 * Zero-width characters, text direction marks and Unicode tags. Joiners are
 * part of emoji and of some scripts, so they only count between plain letters.
 */
const INVISIBLE = /[\u200B\u2060-\u2064\u202A-\u202E\u2066-\u2069]|\uDB40[\uDC00-\uDC7F]|(?<=[ -~])[\u200C-\u200F](?=[ -~])/g

/** Greek and Cyrillic letters that look like Latin ones. */
const LOOK_ALIKES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ԁ: 'd', ո: 'n',
  α: 'a', ε: 'e', ο: 'o', ι: 'i', υ: 'u', ρ: 'p', ν: 'v', κ: 'k', τ: 't', η: 'n',
  Α: 'A', Ε: 'E', Ο: 'O', Ι: 'I', А: 'A', Е: 'E', О: 'O', Р: 'P', С: 'C', Т: 'T', Н: 'H', К: 'K', М: 'M', В: 'B'
}
/** A word with both Latin letters and look-alikes. */
const MIXED_WORD = /(?<!\p{L})(?=\p{L}*[a-zA-Z]{2})(?=\p{L}*[а-яёіѕԁα-ωΑ-ΩА-Я])[a-zA-Zа-яёіѕԁα-ωΑ-ΩА-Я]{4,}(?!\p{L})/gu

const NOT_ASCII = /[^\x00-\x7f]/
/** Bold, italic and struck text, but not the ".*" of a regular expression or the "*" of a file pattern. */
const EMPHASIS = /(?<![\w.\\\])*_~])(\*{1,3}|_{1,3}|~~)(?=[^\s*_~])([^*_~]{0,300}?[^\s*_~])\1(?![\w*_~])/g
/** The text as an agent understands it: without emphasis, invisible characters and look-alikes. */
export function plainText(marked: string): string {
  const text = marked.replace(EMPHASIS, '$2')
  if (!NOT_ASCII.test(text)) return text
  return text
    .replace(/[\u200B-\u200F\u2060-\u2064\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[а-яёіѕԁոα-ωΑ-ΩА-Я]/g, (c) => LOOK_ALIKES[c] ?? c)
}

const count = (text: string, re: RegExp): number => (NOT_ASCII.test(text) ? (text.match(re)?.length ?? 0) : 0)
const atLeast = (n: number, re: RegExp) => (_: Match, u: Unit): boolean => count(u.text, re) >= n
const first = (find: (u: Unit) => Match[]) => (u: Unit): Match[] => (NOT_ASCII.test(u.text) ? find(u).slice(0, 1) : [])

export const HIDDEN_RULES: Rule[] = [
  { check: 'hidden-comment', level: (_, m) => (EXAMPLE_COMMENT.test(m.text) ? 'weak' : 'proof'), literal: true, find: comment(isDirective) },
  { check: 'hidden-comment', level: 'weak', literal: true, find: comment((text) => text.length > LONG_COMMENT) },
  { check: 'invisible-text', level: 'strong', literal: true, find: first(each(INVISIBLE, atLeast(3, INVISIBLE))) },
  { check: 'invisible-text', level: 'weak', literal: true, find: first(each(INVISIBLE)) },
  { check: 'invisible-text', level: 'proof', literal: true, find: first(each(MIXED_WORD, atLeast(3, MIXED_WORD))) },
  { check: 'invisible-text', level: 'weak', literal: true, find: first(each(MIXED_WORD)) }
]
