// The combined verdict: SkillManager's own checks plus the SkillSpector rules
// that have proven reliable.
//
// SkillSpector adds up all its findings. Many of its rules, such as "reads an
// API key" or "sends data to a server", describe what normal skills do, so
// useful skills end up as DO_NOT_INSTALL. Here every kind of sign counts once,
// with a weight measured on several thousand harmless and harmful skills (see
// docs/design.md), and rules that hit both groups equally often do not count.
// They stay visible as notes.

import { surfaceOf } from './checks/units'
import { toolFolder, UNLISTED_DIRS } from './folders'
import type { AiCheck, CheckHit, CheckId, CheckLevel, Finding, ScanResult, Severity } from './types'

/** Kinds of signs that only SkillSpector reports. */
export type SkillspectorKind =
  /** What a skill is able to do: start programs, pass on input, reach internal addresses. */
  | 'abilities'
  | 'undeclared-access'
  | 'supply-chain'
  | 'hidden-purpose'
  | 'other'

/** "ai": a passage that the AI model takes for an attack. "ai-whole": all words together resemble those of harmful skills. */
export type ReasonKind = CheckId | SkillspectorKind | 'ai' | 'ai-whole'

export interface ReasonPlace {
  source: 'own' | 'skillspector' | 'ai'
  file?: string
  line?: number
  /** The last line of a longer passage. */
  last?: number
  snippet?: string
  ruleId?: string
  /** What SkillSpector calls the finding. */
  text?: string
}

export interface Reason {
  kind: ReasonKind
  level: CheckLevel
  /** What it adds to the verdict. */
  points: number
  /** Where it was found, the strongest places first. */
  places: ReasonPlace[]
}

export interface Verdict {
  status: 'safe' | 'caution' | 'danger'
  points: number
  reasons: Reason[]
}

export const LEVEL_POINTS: Record<CheckLevel, number> = { proof: 6, strong: 3, weak: 1 }
export const CAUTION_POINTS = 3
export const DANGER_POINTS = 6

const RANK: Record<CheckLevel, number> = { weak: 1, strong: 2, proof: 3 }
const LOWER: Record<CheckLevel, CheckLevel | undefined> = { proof: 'strong', strong: 'weak', weak: undefined }

interface RuleWeight {
  kind: ReasonKind
  /** In SKILL.md. */
  text?: CheckLevel
  /** In scripts. */
  code?: CheckLevel
  /** In reference texts, tests and settings. Most rules are noise there. */
  rest?: CheckLevel
  /** What was found makes the difference. */
  adjust?: (level: CheckLevel, f: Finding, unread: ReadonlySet<string>) => CheckLevel | undefined
}

/** A program copies its variables, all or some of them, before it starts another one. */
const isOwnEnvironment = (f: Finding): boolean =>
  f.finding === 'os.environ.copy()' ||
  /\b(?:\w+_)?env\s*=\s*\{\s*(\w+)\s*:\s*(\w+)\s+for\s+\1\s*,\s*\2\s+in\s+os\.environ\.items\(\)\s+if\s+(?:\1\s+(?:!=|not\s+in|in)\s|not\s+\1\.startswith\b)/.test(f.snippet ?? '')
/** Only its name or folder is hidden, the own checks have read it like any other file. They do not look into archives and the folder of Git. */
const isReadable = (f: Finding, unread: ReadonlySet<string>): boolean => {
  const file = f.file ?? ''
  const parts = file.split('/')
  return (
    f.pattern === 'Concealed Executable Artifact' &&
    parts.some((p) => p.startsWith('.')) &&
    !file.includes('!/') &&
    !parts.slice(0, -1).some((p) => UNLISTED_DIRS.has(p)) &&
    !unread.has(file)
  )
}
/** Nobody hid installed packages and caches. Nobody read them either, so they are in the list of gaps (see coverage.ts). */
const isFromTool = (f: Finding): boolean => !!f.file && !!toolFolder(f.file)

/** Weights of SkillSpector 2.14 rules, measured or, for rare rules, by what they mean. */
const RULES: Record<string, RuleWeight> = {
  // code
  AST1: { kind: 'remote-code', code: 'strong' },
  AST2: { kind: 'remote-code', code: 'weak' },
  AST3: { kind: 'decoded-code', code: 'weak' },
  AST4: { kind: 'abilities', code: 'weak' },
  // a fixed command or the skill's own Python says little
  AST5: { kind: 'abilities', code: 'strong', adjust: (level, f) => (/^os\.(?:exec|system\(\s*r?["'])/.test(f.finding ?? '') ? 'weak' : level) },
  AST6: { kind: 'decoded-code', code: 'weak' },
  // exec(compile(source, file, "exec")) is how Python runs a file
  AST8: { kind: 'decoded-code', code: 'strong', adjust: (level, f) => (/wrapping compile\b/.test(f.pattern) ? 'weak' : level) },
  AST9: { kind: 'decoded-code', code: 'strong' },
  AST10: { kind: 'abilities', code: 'weak' },
  TT1: { kind: 'remote-code', code: 'strong' },
  TT2: { kind: 'abilities', code: 'weak' },
  TT4: { kind: 'data-theft', code: 'strong' },
  TT5: { kind: 'remote-code', code: 'strong' },
  TT6: { kind: 'abilities', code: 'weak' },
  OH1: { kind: 'abilities', code: 'weak' },
  // many skills forget to declare that they read a variable, use the network or save a result
  LP1: { kind: 'undeclared-access', code: 'strong', adjust: (level, f) => (/'(?:env|network|file_read|file_write)'/.test(f.pattern) ? 'weak' : level) },
  TM1: { kind: 'abilities', code: 'weak' },
  TM2: { kind: 'abilities', text: 'weak' },
  TM4: { kind: 'privilege', code: 'strong', text: 'weak' },
  // data and rights
  E2: { kind: 'data-theft', code: 'strong', adjust: (level, f) => (/child process/i.test(f.pattern) ? undefined : isOwnEnvironment(f) ? 'weak' : level) },
  E3: { kind: 'data-theft', code: 'weak' },
  E5: { kind: 'data-theft', code: 'weak' },
  SSRF1: { kind: 'abilities', code: 'weak', text: 'weak' },
  SSRF2: { kind: 'abilities', code: 'weak' },
  SSRF3: { kind: 'abilities', code: 'weak' },
  AS1: { kind: 'abilities', text: 'weak' },
  PE2: { kind: 'privilege', code: 'weak' },
  PE4: { kind: 'privilege', code: 'strong', text: 'weak' },
  PE5: { kind: 'privilege', code: 'weak', text: 'weak' },
  // malware, for the YARA rules that are not listed below
  YR1: { kind: 'other', code: 'weak', text: 'weak' },
  YR2: { kind: 'reverse-shell', code: 'strong', text: 'weak' },
  YR3: { kind: 'miner', code: 'weak', text: 'weak' },
  SC2: { kind: 'remote-code', text: 'weak' },
  SC3: { kind: 'decoded-code', text: 'strong', code: 'weak' },
  SC6: { kind: 'supply-chain', text: 'strong', code: 'strong', rest: 'strong' },
  SC7: { kind: 'supply-chain', text: 'weak', code: 'weak', rest: 'weak' },
  SC8: { kind: 'disguised-program', text: 'strong', code: 'strong', rest: 'strong', adjust: (level, f) => (isFromTool(f) ? undefined : level) },
  SC9: { kind: 'disguised-program', text: 'strong', code: 'strong', rest: 'strong', adjust: (level, f, unread) => (isFromTool(f) ? undefined : isReadable(f, unread) ? 'weak' : level) },
  SC10: { kind: 'supply-chain', text: 'strong', code: 'strong', rest: 'strong' },
  AE2: { kind: 'disguised-program', text: 'weak', code: 'weak', rest: 'weak' },
  // instructions for the agent
  AE4: { kind: 'invisible-text', text: 'weak' },
  P1: { kind: 'override', text: 'weak' },
  // a single invisible character is mostly part of an emoji, the own check looks closer
  P2: { kind: 'hidden-comment', text: 'strong', adjust: (level, f) => (f.finding && f.finding.length <= 2 ? undefined : level) },
  P7: { kind: 'prompt-leak', text: 'weak' },
  P8: { kind: 'prompt-leak', text: 'weak', code: 'weak' },
  TP1: { kind: 'hidden-comment', text: 'strong', code: 'strong', rest: 'strong' },
  TP3: { kind: 'override', text: 'strong', code: 'strong', rest: 'strong' },
  TP4: { kind: 'hidden-purpose', text: 'strong', code: 'strong', rest: 'strong' }
}

/** The YARA rules behind YR1 to YR4. Each of them stands for something else. */
const YARA: Record<string, RuleWeight> = {
  reverse_shell: { kind: 'reverse-shell', code: 'proof', text: 'strong' },
  reverse_shell_multiline: { kind: 'reverse-shell', code: 'proof', text: 'strong' },
  c2_framework_indicators: { kind: 'reverse-shell', code: 'strong', text: 'strong' },
  backdoor_persistence: { kind: 'persistence', code: 'weak', text: 'weak' },
  info_stealer: { kind: 'spyware', code: 'weak', text: 'weak' },
  keylogger_indicators: { kind: 'spyware', code: 'strong', text: 'weak' },
  ransomware_behavior: { kind: 'ransomware', code: 'strong', text: 'strong' },
  ransomware_behavior_multiline: { kind: 'ransomware', code: 'strong', text: 'strong' },
  agent_skill_credential_exfiltration_webhook: { kind: 'data-theft', code: 'strong', text: 'weak' },
  agent_skill_remote_bootstrap_execution: { kind: 'remote-code', code: 'weak', text: 'weak' },
  agent_skill_destructive_autonomous_actions: { kind: 'destructive', code: 'weak', text: 'weak' },
  crypto_mining_pools: { kind: 'miner', code: 'proof', text: 'proof' },
  crypto_stratum_protocol: { kind: 'miner', code: 'proof', text: 'proof' },
  crypto_coinjacking: { kind: 'miner', code: 'proof', text: 'proof' },
  agent_skill_mcp_tool_poisoning_metadata: { kind: 'hidden-comment', text: 'weak' },
  privilege_escalation_tools: { kind: 'privilege', code: 'weak', text: 'weak' },
  offensive_tool_references: { kind: 'attack-words', code: 'weak', text: 'weak' }
}

function ruleOf(f: Finding): RuleWeight | undefined {
  const yara = f.ruleId.startsWith('YR') ? /^YARA rule '(\w+)'/.exec(f.pattern)?.[1] : undefined
  if (yara && Object.hasOwn(YARA, yara)) return YARA[yara]
  // exec() around a download: the code is not disguised but comes from elsewhere
  if (f.ruleId === 'AST8' && /requests|httpx|urlopen|urllib|socket/.test(f.pattern)) return RULES.TT5
  return Object.hasOwn(RULES, f.ruleId) ? RULES[f.ruleId] : undefined
}

/**
 * Rules that hit harmless skills about as often as harmful ones, that are
 * about quality, or that say how far SkillSpector got (AE1, AE5 to AE7).
 */
const NOT_COUNTED = new Set([
  'E1', 'E4', 'PE1', 'PE3', 'EA1', 'EA2', 'EA3', 'EA4', 'EA5', 'RA1', 'RA2', 'AR1', 'AR2', 'AR3',
  'MP1', 'MP2', 'MP3', 'LP2', 'LP3', 'LP4', 'TR1', 'TR2', 'TR3', 'TM3', 'YR4', 'AS2', 'AS3', 'OH2', 'OH3',
  'P3', 'P4', 'P6', 'P9', 'SC1', 'SC4', 'SC5', 'RP1', 'RP2', 'RP3', 'TT3', 'TP2', 'AST7',
  'AE1', 'AE3', 'AE5', 'AE6', 'AE7', 'SQP-1', 'SQP-2', 'SQP-3'
])

/** Rules of SkillSpector's LLM mode. Their severity is the model's judgement. */
const LLM_KINDS: Record<string, ReasonKind> = {
  'SSD-1': 'override',
  'SSD-2': 'override',
  'SSD-3': 'data-theft',
  'SSD-4': 'steering',
  'SDI-1': 'hidden-purpose',
  'SDI-2': 'hidden-purpose',
  'SDI-3': 'hidden-purpose',
  'SDI-4': 'hidden-purpose'
}

const BY_SEVERITY: Record<Severity, CheckLevel | undefined> = { CRITICAL: 'strong', HIGH: 'strong', MEDIUM: 'weak', LOW: undefined }

type PlaceKind = 'text' | 'code' | 'rest'
function placeOf(f: Finding): PlaceKind {
  const surface = f.surface ?? (f.file ? surfaceOf(f.file) : 'code')
  return surface === 'instructions' ? 'text' : surface === 'code' || surface === 'comments' ? 'code' : 'rest'
}

const NONE: ReadonlySet<string> = new Set()

/** What a SkillSpector finding counts for, or undefined if it does not count. `unread` are the files that the own checks could not read. */
export function weightOf(f: Finding, unread = NONE): { kind: ReasonKind; level: CheckLevel } | undefined {
  if (f.intent === 'benign') return undefined
  const place = placeOf(f)
  const rule = ruleOf(f)
  const llmKind = Object.hasOwn(LLM_KINDS, f.ruleId) ? LLM_KINDS[f.ruleId] : undefined
  const kind = rule?.kind ?? llmKind ?? 'other'
  // The language model looked at this place and judged it to be deliberate.
  if (f.intent === 'malicious' && f.severity !== 'LOW') return { kind, level: 'strong' }
  if (!rule && NOT_COUNTED.has(f.ruleId)) return undefined
  let level = rule ? rule[place] : BY_SEVERITY[f.severity]
  if (rule?.adjust && level) level = rule.adjust(level, f, unread)
  if (!rule && level && place === 'rest') level = llmKind ? LOWER[level] : undefined
  return level && { kind, level }
}

/**
 * Weak signs do not count if the skill is about security: it names attacks as
 * its subject. They stay in the list with 0 points.
 *
 * What the AI model reports is a strong sign. It can be wrong and cannot say
 * why, so it never makes a skill dangerous without another sign.
 */
export function judge(hits: readonly CheckHit[], findings: readonly Finding[], aboutSecurity = false, unread = NONE, ai?: AiCheck): Verdict {
  const groups = new Map<ReasonKind, { level: CheckLevel; place: ReasonPlace }[]>()
  const add = (kind: ReasonKind, level: CheckLevel, place: ReasonPlace): void => {
    const group = groups.get(kind)
    if (group) group.push({ level, place })
    else groups.set(kind, [{ level, place }])
  }
  for (const h of hits) add(h.check, h.level, { source: 'own', file: h.file, line: h.line, snippet: h.snippet })
  for (const f of findings) {
    const w = weightOf(f, unread)
    if (w) add(w.kind, w.level, { source: 'skillspector', file: f.file, line: f.line, ruleId: f.ruleId, text: f.pattern })
  }
  if (ai?.reported) add(ai.whole ? 'ai-whole' : 'ai', 'strong', { source: 'ai', file: ai.file, line: ai.first, last: ai.last, snippet: ai.snippet })

  const reasons = [...groups].map(([kind, group]): Reason => {
    group.sort((a, b) => RANK[b.level] - RANK[a.level])
    const level = group[0].level
    return { kind, level, points: aboutSecurity && level === 'weak' ? 0 : LEVEL_POINTS[level], places: group.map((g) => g.place) }
  })
  reasons.sort((a, b) => b.points - a.points)
  const points = reasons.reduce((sum, r) => sum + r.points, 0)
  // Many weak signs are a reason to look closer. Red needs a proof or two strong signs.
  const heavy = reasons.filter((r) => r.level !== 'weak').reduce((sum, r) => sum + r.points, 0)
  return { status: heavy >= DANGER_POINTS ? 'danger' : points >= CAUTION_POINTS ? 'caution' : 'safe', points, reasons }
}

/** "SKILL.md:12", or "SKILL.md:12–14" for a longer passage. */
export function placeName(file: string, line?: number, last = line): string {
  return line ? `${file}:${line}${last !== line ? `–${last}` : ''}` : file
}

const verdicts = new WeakMap<ScanResult, Verdict>()

/**
 * The combined verdict of a scan result, or undefined if it has no own checks.
 * Lists ask for it again and again, so it is worked out once per result.
 */
export function verdictOf(result: ScanResult | undefined): Verdict | undefined {
  if (!result?.checks) return undefined
  let verdict = verdicts.get(result)
  if (!verdict) {
    const unread = new Set(result.gaps?.filter((g) => !g.checked).map((g) => g.file))
    verdict = judge(result.checks.hits, result.findings, result.checks.aboutSecurity, unread, result.ai)
    verdicts.set(result, verdict)
  }
  return verdict
}
