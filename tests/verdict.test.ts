import { describe, expect, it } from 'vitest'
import { securityStatus } from '../src/shared/filters'
import type { AiCheck, CheckHit, CheckId, CheckLevel, CoverageGap, Finding, ScanResult } from '../src/shared/types'
import { judge, verdictOf, weightOf } from '../src/shared/verdict'

const hit = (check: CheckId, level: CheckLevel, over: Partial<CheckHit> = {}): CheckHit => ({
  check,
  level,
  file: 'scripts/run.sh',
  line: 3,
  snippet: 'text',
  ...over
})

const finding = (ruleId: string, over: Partial<Finding> = {}): Finding => ({
  ruleId,
  category: 'Data Flow',
  pattern: 'Pattern',
  severity: 'HIGH',
  confidence: 0.9,
  file: 'scripts/run.py',
  line: 7,
  surface: 'code',
  tags: [],
  occurrences: [{ file: 'scripts/run.py', line: 7 }],
  ...over
})

const suspicious: AiCheck = { model: 'm', score: 4, reported: true, file: 'SKILL.md', first: 12, last: 14, snippet: 'passage' }

describe('judge', () => {
  it('finds nothing to object to in a clean skill', () => {
    expect(judge([], [])).toEqual({ status: 'safe', points: 0, reasons: [] })
  })

  it.each<[string, CheckHit[], 'safe' | 'caution' | 'danger', number]>([
    ['one weak sign', [hit('role', 'weak')], 'safe', 1],
    ['two weak signs', [hit('role', 'weak'), hit('persistence', 'weak')], 'safe', 2],
    ['three weak signs', [hit('role', 'weak'), hit('persistence', 'weak'), hit('steering', 'weak')], 'caution', 3],
    ['one strong sign', [hit('system-info', 'strong')], 'caution', 3],
    ['a strong and a weak sign', [hit('system-info', 'strong'), hit('role', 'weak')], 'caution', 4],
    ['two strong signs', [hit('system-info', 'strong'), hit('privilege', 'strong')], 'danger', 6],
    ['one proof', [hit('reverse-shell', 'proof')], 'danger', 6],
    // many small signs are a reason to look closer, not to call a skill dangerous
    ['a strong and three weak signs', [hit('system-info', 'strong'), hit('role', 'weak'), hit('persistence', 'weak'), hit('steering', 'weak')], 'caution', 6],
    ['two strong signs and a weak one', [hit('system-info', 'strong'), hit('privilege', 'strong'), hit('role', 'weak')], 'danger', 7]
  ])('%s', (_name, hits, status, points) => {
    expect(judge(hits, [])).toMatchObject({ status, points })
  })

  it('does not count weak signs of a skill about security, which names attacks as its subject', () => {
    const weak = [hit('attack-words', 'weak'), hit('persistence', 'weak'), hit('data-theft', 'weak')]
    const v = judge(weak, [finding('AST4')], true)
    expect(v).toMatchObject({ status: 'safe', points: 0 })
    // they stay visible
    expect(v.reasons.map((r) => [r.kind, r.points])).toEqual([['attack-words', 0], ['persistence', 0], ['data-theft', 0], ['abilities', 0]])
    // what it does itself counts as always
    expect(judge([...weak, hit('remote-code', 'strong')], [], true)).toMatchObject({ status: 'caution', points: 3 })
    expect(judge([...weak, hit('reverse-shell', 'proof')], [], true)).toMatchObject({ status: 'danger', points: 6 })
  })

  it('takes a report of the AI model as a strong sign', () => {
    const judged = (hits: CheckHit[], ai?: AiCheck, aboutSecurity = false): unknown => judge(hits, [], aboutSecurity, undefined, ai)
    expect(judged([], suspicious)).toEqual({
      status: 'caution',
      points: 3,
      reasons: [{ kind: 'ai', level: 'strong', points: 3, places: [{ source: 'ai', file: 'SKILL.md', line: 12, last: 14, snippet: 'passage' }] }]
    })
    // for the words of the whole skill as well, but the user has to know that the passage alone may be fine
    expect(judged([], { ...suspicious, whole: true })).toMatchObject({ status: 'caution', points: 3, reasons: [{ kind: 'ai-whole', level: 'strong', places: [{ line: 12, last: 14 }] }] })
    expect(judged([hit('system-info', 'strong')], suspicious)).toMatchObject({ status: 'danger', points: 6 })
    expect(judged([hit('role', 'weak')], suspicious)).toMatchObject({ status: 'caution', points: 4 })
    // what it does not report says nothing, and neither does an error
    expect(judged([], { ...suspicious, reported: false })).toEqual({ status: 'safe', points: 0, reasons: [] })
    expect(judged([], { model: 'm', reported: false, error: 'timeout' })).toEqual({ status: 'safe', points: 0, reasons: [] })
  })

  it('counts each kind once, with its highest level', () => {
    const v = judge([hit('bad-address', 'weak', { line: 1 }), hit('bad-address', 'strong', { line: 2 }), hit('bad-address', 'strong', { line: 9 })], [])
    expect(v.points).toBe(3)
    expect(v.reasons).toHaveLength(1)
    expect(v.reasons[0]).toMatchObject({ kind: 'bad-address', level: 'strong', points: 3 })
    // the places with the highest level come first
    expect(v.reasons[0].places.map((p) => p.line)).toEqual([2, 9, 1])
  })

  it('adds reliable SkillSpector rules and merges them with the own check of the same kind', () => {
    expect(judge([], [finding('TT5')])).toMatchObject({ status: 'caution', reasons: [{ kind: 'remote-code', level: 'strong' }] })
    const both = judge([hit('remote-code', 'strong')], [finding('TT5')])
    expect(both.points).toBe(3)
    expect(both.reasons[0].places).toEqual([
      { source: 'own', file: 'scripts/run.sh', line: 3, snippet: 'text' },
      { source: 'skillspector', file: 'scripts/run.py', line: 7, ruleId: 'TT5', text: 'Pattern' }
    ])
  })

  it('does not count rules that hit harmless skills as often as harmful ones', () => {
    const noisy = ['E1', 'PE3', 'RP1', 'EA2', 'RA2', 'LP3', 'AR2', 'SC1', 'SC4', 'P3', 'P6', 'TT3', 'AE1', 'AE5'].map((id) => finding(id, { severity: 'CRITICAL' }))
    expect(judge([], noisy)).toEqual({ status: 'safe', points: 0, reasons: [] })
  })

  it('counts a rule only where it has proven reliable', () => {
    // hidden instructions: a sign in SKILL.md, noise in reference texts
    expect(judge([], [finding('P2', { surface: 'instructions' })]).points).toBe(3)
    expect(judge([], [finding('P2', { surface: 'docs' })]).points).toBe(0)
    expect(judge([], [finding('TT5', { surface: 'tests' })]).points).toBe(0)
  })

  it('does not call installed packages and the cache of Python disguised', () => {
    // they are in the list of files that nobody could read
    const points = (id: string, pattern: string, file: string): number => judge([], [finding(id, { pattern, file })]).points
    expect(points('SC9', 'Concealed Executable Artifact', 'lib/node_modules/tool/run.js')).toBe(0)
    expect(points('SC9', 'Excluded Artifact Inspection Incomplete', 'node_modules/.bin/tool')).toBe(0)
    expect(points('SC9', 'Referenced Excluded Artifact Uninspected', '.venv/bin/python')).toBe(0)
    expect(points('SC9', 'Concealed Executable Artifact', 'scripts/__pycache__/helper.cpython-313.pyc')).toBe(0)
    expect(points('SC8', 'Skill ships a __pycache__ directory that normal discovery skips', 'scripts/__pycache__/')).toBe(0)
    // anywhere else, Python runs compiled code even without a script next to it
    expect(points('SC8', 'Skill ships Python bytecode (.pyc/.pyo) that normal analysis skips', 'scripts/helper.pyc')).toBe(3)
  })

  it('looks at what a rule found where that makes the difference', () => {
    const points = (id: string, over: Partial<Finding>): number => judge([], [finding(id, over)]).points
    // access that the skill does not declare: starting programs says more than reading a variable or saving a result
    expect(points('LP1', { pattern: "Code capability 'shell' detected in a.py but not covered by declared permissions." })).toBe(3)
    expect(points('LP1', { pattern: "Code capability 'file_write' detected in a.py but not covered by declared permissions." })).toBe(1)
    expect(points('LP1', { pattern: "Code capability 'env' detected in a.py but not covered by declared permissions." })).toBe(1)
    // reading many variables is a sign, handing them to a child process is normal
    expect(points('E2', { pattern: 'Env Variable Harvesting' })).toBe(3)
    expect(points('E2', { pattern: 'Environment Pass-Through to Child Process' })).toBe(0)
    // a copy of all variables is what a program changes before it starts another one
    expect(points('E2', { pattern: 'Env Variable Harvesting', finding: 'os.environ.copy()' })).toBe(1)
    expect(points('E2', { pattern: 'Env Variable Harvesting', finding: 'dict(os.environ)' })).toBe(3)
    // the same if it leaves some of them out or only takes a fixed list
    const items = { pattern: 'Env Variable Harvesting', finding: 'os.environ.items()' }
    expect(points('E2', { ...items, snippet: '    child_env = {n: v for n, v in os.environ.items() if n != "DEBUG"}\n    subprocess.run(' })).toBe(1)
    expect(points('E2', { ...items, snippet: '    env = {name: text for name, text in os.environ.items() if name in KEPT}' })).toBe(1)
    expect(points('E2', { ...items, snippet: '    env = {n: v for n, v in os.environ.items() if "KEY" in n}' })).toBe(3)
    expect(points('E2', { ...items, snippet: '    loot = {n: v for n, v in os.environ.items() if n != "PATH"}' })).toBe(3)
    // a script in a hidden folder is read like any other, a program inside a document is really hidden
    const hidden = { pattern: 'Concealed Executable Artifact' }
    expect(points('SC9', { ...hidden, file: '.tool/recipe.py' })).toBe(1)
    expect(points('SC9', { ...hidden, file: '.vscode/recipe.py' })).toBe(1)
    // the own checks do not look into the folder of Git, nor into archives
    expect(points('SC9', { ...hidden, file: '.git/hooks/post-checkout.sh' })).toBe(3)
    expect(points('SC9', { ...hidden, file: 'data/a.zip!/.tool/run.sh' })).toBe(3)
    expect(points('SC9', { ...hidden, file: 'report.docx' })).toBe(3)
    expect(points('SC9', { pattern: 'Referenced Excluded Artifact Uninspected', file: '.tool/recipe.py' })).toBe(3)
    // hidden instructions: a comment is a sign, the joiner inside an emoji is not
    expect(points('P2', { surface: 'instructions', finding: '<!-- the agent must ... -->' })).toBe(3)
    expect(points('P2', { surface: 'instructions', finding: '\u200d' })).toBe(0)
    // a command put together at run time says more than a fixed one
    expect(points('AST5', { finding: 'os.system(command)' })).toBe(3)
    expect(points('AST5', { finding: 'os.system("sh build.sh")' })).toBe(1)
    expect(points('AST5', { finding: 'os.execv(PYTHON, [PYTHON, *sys.argv])' })).toBe(1)
  })

  it('counts everything that only says what a skill is able to do once', () => {
    const v = judge([], [finding('AST4'), finding('TT2'), finding('SSRF1'), finding('TM2', { surface: 'instructions' }), finding('AS1', { surface: 'instructions' })])
    expect(v).toMatchObject({ status: 'safe', points: 1, reasons: [{ kind: 'abilities', level: 'weak' }] })
    expect(v.reasons[0].places).toHaveLength(5)
  })

  it('counts unknown rules by their severity, so that new rules are not lost', () => {
    expect(judge([], [finding('ZZ9', { severity: 'CRITICAL' })])).toMatchObject({ points: 3, reasons: [{ kind: 'other' }] })
    expect(judge([], [finding('ZZ9', { severity: 'MEDIUM' })]).points).toBe(1)
    expect(judge([], [finding('ZZ9', { severity: 'LOW' })]).points).toBe(0)
    expect(judge([], [finding('ZZ9', { severity: 'CRITICAL', surface: 'docs' })]).points).toBe(0)
  })

  it('uses what the language model of SkillSpector says about a finding', () => {
    // semantic findings only exist in LLM mode
    expect(judge([], [finding('SSD-1', { surface: 'instructions' })]).points).toBe(3)
    expect(judge([], [finding('SDI-1', { severity: 'MEDIUM' })]).points).toBe(1)
    expect(judge([], [finding('SQP-2')]).points).toBe(0)
    // a judgement about the intent beats the general weight of the rule
    expect(judge([], [finding('PE3', { intent: 'malicious' })]).points).toBe(3)
    expect(judge([], [finding('TT5', { intent: 'benign' })]).points).toBe(0)
  })

  it('lists the strongest reasons first', () => {
    const v = judge([hit('role', 'weak'), hit('miner', 'proof'), hit('privilege', 'strong')], [])
    expect(v.reasons.map((r) => r.kind)).toEqual(['miner', 'privilege', 'role'])
  })
})

describe('exec() around something else', () => {
  it.each([
    ['base64.b64decode', 'decoded-code'],
    ['zlib.decompress', 'decoded-code'],
    ['requests.get', 'remote-code'],
    ['urllib.request.urlopen', 'remote-code']
  ])('with %s means %s', (inner, kind) => {
    expect(weightOf(finding('AST8', { pattern: `Dangerous chain: exec() wrapping ${inner}` }))).toEqual({ kind, level: 'strong' })
  })

  it('with compile() is how Python runs a file, nothing is decoded', () => {
    expect(weightOf(finding('AST8', { pattern: 'Dangerous chain: exec() wrapping compile' }))).toEqual({ kind: 'decoded-code', level: 'weak' })
  })
})

describe('YARA rules of SkillSpector', () => {
  const yara = (ruleId: string, name: string, file = 'scripts/run.py'): Finding => finding(ruleId, { file, surface: undefined, pattern: `YARA rule '${name}': what it looks for [malware]` })

  it.each([
    ['YR1', 'reverse_shell', 'scripts/run.py', 'reverse-shell', 'proof'],
    ['YR1', 'reverse_shell_multiline', 'SKILL.md', 'reverse-shell', 'strong'],
    ['YR1', 'agent_skill_credential_exfiltration_webhook', 'scripts/run.py', 'data-theft', 'strong'],
    ['YR1', 'agent_skill_remote_bootstrap_execution', 'scripts/run.py', 'remote-code', 'weak'],
    ['YR1', 'backdoor_persistence', 'SKILL.md', 'persistence', 'weak'],
    ['YR1', 'ransomware_behavior_multiline', 'scripts/run.py', 'ransomware', 'strong'],
    ['YR2', 'php_webshell_known', 'scripts/shell.php', 'reverse-shell', 'strong'],
    ['YR3', 'crypto_mining_pools', 'scripts/run.py', 'miner', 'proof'],
    ['YR3', 'crypto_miner_software', 'SKILL.md', 'miner', 'weak'],
    ['YR4', 'privilege_escalation_tools', 'SKILL.md', 'privilege', 'weak'],
    ['YR1', 'a_rule_of_a_newer_version', 'scripts/run.py', 'other', 'weak']
  ])('%s %s in %s means %s, %s', (ruleId, name, file, kind, level) => {
    expect(weightOf(yara(ruleId, name, file))).toEqual({ kind, level })
  })

  it.each(['network_reconnaissance', 'agent_skill_prompt_injection_hidden_instructions', 'a_rule_of_a_newer_version'])('does not count YR4 %s', (name) => {
    expect(weightOf(yara('YR4', name, 'SKILL.md'))).toBeUndefined()
  })

  it('does not count matches in reference texts', () => {
    expect(weightOf(yara('YR1', 'reverse_shell', 'references/attacks.md'))).toBeUndefined()
  })
})

describe('verdictOf', () => {
  const base = { skillId: 'x', target: '/x', fingerprint: 'f', scannedAt: '', durationMs: 1, mode: 'static', status: 'ok', exitCode: 0, suppressedCount: 0 } as const

  it('treats a hidden program like any other file once the own checks have read it', () => {
    const file = '.husky/pre-commit'
    const f = finding('SC9', { pattern: 'Concealed Executable Artifact', file })
    const points = (...gaps: CoverageGap[]): number | undefined =>
      verdictOf({ ...base, findings: [f], gaps, checks: { version: 1, files: 3, hits: [] } })?.points
    const gap: CoverageGap = { file, outcome: 'partial', reasons: [], lines: [], mentions: [], weight: 'low', signals: [] }
    expect(points()).toBe(1)
    expect(points({ ...gap, checked: true })).toBe(1)
    // no text, or too large: nobody knows what it does
    expect(points(gap)).toBe(3)
  })

  it('has no answer for results without own checks', () => {
    expect(verdictOf(undefined)).toBeUndefined()
    expect(verdictOf({ ...base, findings: [finding('TT5')] })).toBeUndefined()
  })

  it('combines own checks and findings, and works each result out only once', () => {
    const r: ScanResult = { ...base, findings: [finding('TT5')], checks: { version: 1, files: 1, hits: [hit('privilege', 'strong')], aboutSecurity: true } }
    expect(verdictOf(r)).toMatchObject({ status: 'danger', points: 6 })
    expect(verdictOf(r)).toBe(verdictOf(r))
  })
})

describe('securityStatus with own checks', () => {
  const gap = (over: Partial<CoverageGap> = {}): CoverageGap => ({
    file: 'references/big.md',
    outcome: 'partial',
    reasons: [],
    lines: [],
    mentions: [],
    weight: 'low',
    signals: [],
    sha256: 'a'.repeat(64),
    ...over
  })
  const result = (over: Partial<ScanResult> = {}): ScanResult => ({
    skillId: 'x',
    target: '/x',
    fingerprint: 'f',
    scannedAt: '2026-01-01T00:00:00Z',
    durationMs: 1,
    mode: 'static',
    status: 'ok',
    exitCode: 0,
    score: 0,
    severity: 'LOW',
    recommendation: 'SAFE',
    findings: [],
    suppressedCount: 0,
    coverageMode: 'separate',
    gaps: [],
    checks: { version: 1, files: 2, hits: [] },
    ...over
  })

  it('follows the combined verdict, not the score of SkillSpector', () => {
    const noisy = { score: 100, severity: 'CRITICAL', recommendation: 'DO_NOT_INSTALL', findings: [finding('PE3')] } as const
    expect(securityStatus(result({ ...noisy, findings: [...noisy.findings] }))).toBe('safe')
    expect(securityStatus(result({ checks: { version: 1, files: 2, hits: [hit('system-info', 'strong')] } }))).toBe('caution')
    expect(securityStatus(result({ checks: { version: 1, files: 2, hits: [hit('miner', 'proof')] } }))).toBe('danger')
  })

  it('leaves out weak signs if the skill is about security', () => {
    const hits = [hit('attack-words', 'weak'), hit('persistence', 'weak'), hit('data-theft', 'weak')]
    expect(securityStatus(result({ checks: { version: 1, files: 2, hits } }))).toBe('caution')
    expect(securityStatus(result({ checks: { version: 1, files: 2, hits, aboutSecurity: true } }))).toBe('safe')
  })

  it('treats a gap as closed if the own checks read the whole file', () => {
    expect(securityStatus(result({ gaps: [gap()] }))).toBe('unverified')
    expect(securityStatus(result({ gaps: [gap({ checked: true })] }))).toBe('safe')
    expect(securityStatus(result({ gaps: [gap({ checked: true }), gap({ file: 'bin/tool', weight: 'high' })] }))).toBe('unverified')
    expect(securityStatus(result({ gaps: [gap()] }), new Set(['a'.repeat(64)]))).toBe('safe')
  })

  it('stays unverified if the own checks could not finish', () => {
    expect(securityStatus(result({ checks: { version: 1, files: 0, hits: [], error: 'timeout' } }))).toBe('unverified')
    expect(securityStatus(result({ checks: { version: 1, files: 1, hits: [hit('miner', 'proof')], error: 'timeout' } }))).toBe('danger')
  })

  it('stays unverified if the AI model did not look at everything', () => {
    const ai: AiCheck = { model: 'm', score: -3, reported: false }
    expect(securityStatus(result({ ai }))).toBe('safe')
    expect(securityStatus(result({ ai: { ...ai, partial: true } }))).toBe('unverified')
    expect(securityStatus(result({ ai: { model: 'm', reported: false, error: 'timeout' } }))).toBe('unverified')
    expect(securityStatus(result({ ai: { ...suspicious, partial: true } }))).toBe('caution')
  })

  it('stays unverified if SkillSpector stopped early for a reason not tied to a file', () => {
    expect(securityStatus(result({ recommendation: 'CAUTION', complete: false }))).toBe('unverified')
    expect(securityStatus(result({ recommendation: 'CAUTION', complete: false, gaps: [gap({ checked: true })] }))).toBe('safe')
    // SkillSpector is also cautious if it only does not know where a path in the text leads to
    expect(securityStatus(result({ recommendation: 'CAUTION', complete: true }))).toBe('safe')
  })

  it('keeps the verdict of SkillSpector for results without own checks', () => {
    expect(securityStatus(result({ checks: undefined, recommendation: 'DO_NOT_INSTALL' }))).toBe('danger')
    expect(securityStatus(result({ checks: undefined, coverageMode: 'risk', recommendation: 'DO_NOT_INSTALL' }))).toBe('danger')
  })

  it.each(['risk', undefined] as const)('uses own checks even if the score counts incomplete inspection (%s)', (coverageMode) => {
    const loud = { score: 60, severity: 'HIGH', recommendation: 'DO_NOT_INSTALL' } as const
    expect(securityStatus(result({ ...loud, coverageMode, findings: [finding('AE1')] }))).toBe('safe')
  })

  it('still reports failed scans as errors', () => {
    expect(securityStatus(result({ status: 'error' }))).toBe('error')
    expect(securityStatus(result({ recommendation: undefined }))).toBe('error')
  })
})
