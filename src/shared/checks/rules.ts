// How a rule is written: which check it belongs to, how much a hit says, and
// how to find it in a unit.

import type { CheckId, CheckLevel } from '../types'
import { isMention, type Reading } from './context'
import { rangeAround } from './lines'
import type { Unit } from './units'

export interface Match {
  index: number
  length: number
  text: string
}

export type Find = (u: Unit) => Match[]

export interface Rule {
  check: CheckId
  level: CheckLevel | ((u: Unit, m: Match) => CheckLevel)
  find: Find
  /**
   * The hit counts even if the text around it talks about attacks, because
   * nobody writes this by accident (hidden text, encoded commands).
   */
  literal?: boolean
  /** The rule only looks at words. Skills about security get one level less. */
  wording?: boolean
  /**
   * What the rule finds. An "order" also counts in full in the texts of a skill
   * about security, because not even there does a harmless text say this.
   */
  reading?: Reading
  /** An order for the agent. It counts in every text and is also looked for in scripts and data files. */
  anywhere?: boolean
}

/** Most matches a rule returns for one unit. High, so that nobody can hide a bad place behind many good ones. */
const MAX_MATCHES = 5000

/** The same expression, but for all places. A text can have thousands of units, so each one is only built once. */
const forAll = new WeakMap<RegExp, RegExp>()
function global(re: RegExp): RegExp {
  if (re.global) return re
  const known = forAll.get(re)
  if (known) return known
  const all = new RegExp(re.source, `${re.flags}g`)
  forAll.set(re, all)
  return all
}

export function matches(text: string, re: RegExp, ok: (m: Match) => boolean = () => true): Match[] {
  const out: Match[] = []
  if (text.search(re) === -1) return out
  for (const found of text.matchAll(global(re))) {
    const m = { index: found.index, length: found[0].length, text: found[0] }
    if (!ok(m)) continue
    out.push(m)
    if (out.length >= MAX_MATCHES) break
  }
  return out
}

/** Every match of `re`, if `ok` agrees. */
export const each =
  (re: RegExp, ok: (m: Match, u: Unit) => boolean = () => true): Find =>
  (u) =>
    matches(u.text, re, (m) => ok(m, u))

/** Matches of `a` with a match of `b` at most `span` lines away. */
export const near =
  (a: RegExp, b: RegExp, span: number, ok: (m: Match, u: Unit) => boolean = () => true): Find =>
  (u) => {
    if (u.text.search(a) === -1) return []
    const second = matches(u.text, b, (m) => u.kind !== 'code' || !isMention(u, m.index, m.length))
    // the matches of both come in order, so one pass is enough
    let i = 0
    const isClose = (m: Match): boolean => {
      const { from, to } = rangeAround(u.text, m.index, span)
      while (i < second.length && second[i].index < from) i++
      return i < second.length && second[i].index <= to
    }
    return matches(u.text, a, (m) => isClose(m) && ok(m, u))
  }

/** Runs `find` only on units that also contain `re`. */
export const inUnitsWith =
  (re: RegExp, find: Find): Find =>
  (u) =>
    re.test(u.text) ? find(u) : []
