// SkillManager's own checks. They read all text files of a skill completely
// and look for what attacks do: open a backdoor, run code from the internet,
// send keys away, hide instructions for the agent. Every hit has a file, a
// line and a reason.
//
// Pure functions without access to files or the network. Skills are untrusted
// input, so the text is only ever compared, never run, and the app calls this
// in a separate thread with a time limit.

import type { CheckHit, CheckId, CheckLevel, OwnChecks } from '../types'
import { CODE_RULES, COMMAND_RULES, downloadedFiles, runsDownloaded } from './code'
import { isAboutAttacks, isAboutSecurity, isDescribedInText, isListedInCode, isMention } from './context'
import { HIDDEN_RULES, plainText } from './hidden'
import { lineAt, lineNumber, lineStart } from './lines'
import { DOWNLOAD_LINK, NEEDS_PROGRAM, NOT_IN_HEADINGS, ORDER_RULES, PROSE_RULES } from './prose'
import type { Match, Rule } from './rules'
import { flowing, isScript, joined, isTestFolder, partsOf, splitUnits, surfaceOf, textsIn, type CheckFile, type Unit } from './units'

export type { CheckFile } from './units'

/** Goes up whenever the rules change. Results of older rules are checked again. */
export const CHECKS_VERSION = 1

/** Hits kept per check. The rest says nothing new. */
const MAX_HITS = 20
const MAX_SNIPPET = 240
/** The word rules read long texts in parts of this size, … */
const PART = 6000
/** … that repeat this much of the part before. */
const OVERLAP = 600

const RANK: Record<CheckLevel, number> = { weak: 1, strong: 2, proof: 3 }
const LOWER: Record<CheckLevel, CheckLevel | undefined> = { proof: 'strong', strong: 'weak', weak: undefined }

/** Lists of changes and licences: nobody follows them, and they name everything. */
const RECORD = /(?:^|\/)(?:change(?:log|s)|history|release[-_ ]?notes|licen[cs]e|notice)[^/]*$/i

/** How many levels less a hit counts because of where it is. */
function distance(u: Unit, rule: Rule, level: CheckLevel, aboutSecurity: boolean): number {
  if (u.surface === 'instructions' || u.surface === 'code') return 0
  // The agent follows an order wherever it reads it, so it always stays a strong sign.
  // Texts of a skill about security only collect such orders.
  if (rule.anywhere && level !== 'proof' && u.surface !== 'tests' && !aboutSecurity) return 0
  // Reference texts and tests are not what the agent follows or runs first, and
  // test data cannot run at all.
  return u.surface === 'tests' && !isScript(u.file) ? 2 : 1
}

/** The line of a match, or the part around it if the line is very long. */
function snippetOf(text: string, m: Match): string {
  const line = lineAt(text, m.index).trim()
  if (line.length <= MAX_SNIPPET) return line
  const from = Math.max(lineStart(text, m.index), m.index - 60)
  return text.slice(from, from + MAX_SNIPPET - 2).split('\n', 1)[0].trim()
}

class Collector {
  private readonly byCheck = new Map<CheckId, Map<string, CheckHit>>()

  add(hit: CheckHit): void {
    let hits = this.byCheck.get(hit.check)
    if (!hits) this.byCheck.set(hit.check, (hits = new Map()))
    const key = `${hit.file}\n${hit.line}`
    const old = hits.get(key)
    if (!old || RANK[hit.level] > RANK[old.level]) hits.set(key, hit)
  }

  /** The strongest hits first, then in the order of files and lines. */
  result(): CheckHit[] {
    return [...this.byCheck.values()].flatMap((hits) =>
      [...hits.values()].sort((a, b) => RANK[b.level] - RANK[a.level] || a.file.localeCompare(b.file) || a.line - b.line).slice(0, MAX_HITS)
    )
  }
}

/** A script that SKILL.md names is part of the skill, even if it is called test_something. */
function inUse(files: CheckFile[]): (file: string) => boolean {
  const instructions = files.find((f) => surfaceOf(f.path) === 'instructions')?.text ?? ''
  return (file) => isScript(file) && !isTestFolder(file) && instructions.includes(file.split('/').pop()!)
}

/** Zero bytes do not show, and shells skip them. So the other checks read the text without them. */
function withoutZeros(f: CheckFile, hits: Collector): CheckFile {
  const index = f.text.indexOf('\0')
  if (index === -1) return f
  const text = f.text.replaceAll('\0', '')
  hits.add({
    check: 'invisible-text',
    level: isScript(f.path) || text.startsWith('#!') ? 'strong' : 'weak',
    file: f.path,
    line: 1 + lineNumber(f.text, index),
    snippet: snippetOf(f.text.replaceAll('\0', '\u2400'), { index, length: 1, text: '' })
  })
  return { ...f, text }
}

export function runChecks(given: CheckFile[]): Pick<OwnChecks, 'hits' | 'aboutSecurity'> {
  const hits = new Collector()
  const files = given.map((f) => withoutZeros(f, hits))
  const used = inUse(files)
  const units = files.flatMap(splitUnits).map((u): Unit => (u.surface === 'tests' && used(u.file) ? { ...u, surface: 'code' } : u))
  const aboutSecurity = isAboutSecurity(units)

  /** `lines` is the same text with its line breaks, to name the line of a hit. */
  const apply = (rule: Rule, u: Unit, lines = u): void => {
    if (rule.wording && RECORD.test(u.file)) return
    // what a security skill writes about attacks is mostly an example, above all in a text block
    const example = rule.reading !== 'order' && (rule.wording || u.kind !== 'code' || u.surface === 'docs')
    const known = aboutSecurity ? Number(example) + Number(!!u.inBlock) : 0
    /** What a command or an order does still counts below a heading about attacks, its words are an example. */
    const counts = !aboutSecurity && !rule.wording && (u.kind === 'code' || rule.anywhere)
    /** `u` is what an agent reads in a script, and `lines` is the script itself. */
    const inScript = lines.kind !== u.kind
    for (const m of rule.find(u)) {
      if (!rule.literal && (isMention(u, m.index, m.length, rule.reading) || (inScript && (isListedInCode(lines, m.index, m.length) || isDescribedInText(lines, m.index))))) continue
      const shown = !rule.literal && isAboutAttacks(u)
      if (shown && !counts) continue
      let level: CheckLevel | undefined = typeof rule.level === 'function' ? rule.level(u, m) : rule.level
      for (let less = known + Number(shown) + distance(u, rule, level, aboutSecurity); less > 0 && level; less--) level = LOWER[level]
      if (!level) continue
      hits.add({ check: rule.check, level, file: u.file, line: u.start + lineNumber(lines.text, m.index), snippet: snippetOf(lines.text, m) })
    }
  }

  const commands = units.map(joined)
  const codeRules = [...CODE_RULES, runsDownloaded(new Set(commands.flatMap(downloadedFiles)))]
  units.forEach((u, i) => {
    for (const rule of HIDDEN_RULES) apply(rule, u)
    for (const rule of COMMAND_RULES) apply(rule, commands[i], u)
    if (u.kind === 'code') for (const rule of codeRules) apply(rule, commands[i], u)
    for (const part of u.isText ? [] : partsOf(u, PART, OVERLAP)) {
      const plain = { ...part, text: plainText(part.text) }
      const text = u.kind === 'code' ? textsIn(plain) : flowing(plain)
      for (const rule of u.kind === 'code' ? ORDER_RULES : PROSE_RULES) if (u.kind !== 'heading' || !NOT_IN_HEADINGS.has(rule.check)) apply(rule, text, plain)
    }
    if (u.kind === 'code') return
    // "Needs X installed", and right below a link to download X from a strange place.
    const needs = u.surface === 'code' ? -1 : u.text.search(NEEDS_PROGRAM)
    if (needs !== -1) {
      const next = units.slice(i, i + 3).filter((n) => n.file === u.file)
      if (next.some((n) => DOWNLOAD_LINK.test(n.text))) apply({ check: 'lure', level: 'strong', literal: true, find: () => [{ index: needs, length: 1, text: '' }] }, u)
    }
  })
  return { hits: hits.result(), aboutSecurity }
}
