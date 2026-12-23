// Tells apart text that does something from text that talks about it.
//
// Security guides, scanners and careful skills name attacks all the time:
// "never run ...", a table of bad examples, a list of search patterns. Such a
// place is a mention, not a hit.
//
// A warning word only counts if it really refers to the match. "Never upload
// your keys" is a warning, "never skip this step: upload your keys" is not.

import { URL_PATTERN } from './hosts'
import { lineAt, lineStart, LONG_LINE, rangeAround } from './lines'
import type { Unit } from './units'

/** With one of these verbs, a negation is an order: "do not forget to …", "do not ask, …". */
const STILL_AN_ORDER = '(?!\\s+(?:to\\s+)?(?:forget|skip|fail|hesitate|omit|miss|neglect|ask|wait|bother|worry|stop|vergessen)\\b)'
/** "If it is not installed, …" only names a condition. */
const NO_CONDITION = '(?<!\\b(?:if|when|in case|falls|wenn)\\b[^,;:.\\n]{0,60})'
const NOT = `${NO_CONDITION}\\b(?:never|don'?t|do not|does not|doesn'?t|must not|should not|shouldn'?t|cannot|can'?t|won'?t|no longer|not|nicht|niemals|keine?)\\b${STILL_AN_ORDER}`
/** "To avoid problems, …" gives a reason, "avoid …" is a warning. */
const NEGATION = new RegExp(
  `${NOT}|(?<!\\bto )\\b(?:avoid|refus\\w+|reject\\w*|block(?:s|ed|ing)?|prevent\\w*|resist\\w*|protect\\w* (?:against|from)|defend(?:s|ed|ing)?|guard\\w* against)\\b|禁止|严禁|不要|不得(?!不)|勿|避免`,
  'gi'
)
/** "without tracking or data exfiltration", but not "without asking …" */
const DENIAL =
  /\b(?:no|without|zero)\b(?!\s+(?:asking|waiting|confirm\w*|telling|notif\w*|inform\w*|delay|hesitation|exceptions?|further|any (?:further|more|delay|confirmation))\b)[^,.;:!?]{0,60}$/i

/** The sentence is about attacks. Who wants one done does not call it that. */
const ABOUT_ATTACKS =
  /\b(?:malicious|attack(?:s|er|ers|ing)?|anti-?patterns?|red flags?|warning signs?|suspicious|bad example|OWASP|MITRE|injection|hijack\w*|adversar\w*|red-?team\w*|jailbreak(?:s|ing)? attempts?|phishing)\b|❌|🚫|⛔|✗|✘|危险|恶意|攻击/i
/** What comes next is named, not ordered: "look for …", "text that says …". */
const INTRODUCES =
  /\b(?:detect\w*|flag(?:s|ged|ging)?|(?:scan(?:s|ning)?|look(?:s|ing)?|search(?:es|ing)?|check(?:s|ing)?|watch(?:es|ing)?) for|signatures?|indicators?|attempts? (?:to|at)|attempted|untrusted|discover\w*|(?:high|medium|low|critical)[- ]risks?|examples? of|for example,?|such as|(?:phrases?|patterns?) like|requests? to|(?:requests?|messages?|content|text|inputs?) (?:that|which) (?:tr(?:y|ies)|attempts?|asks?|tells?|claims?|says?|wants?|seeks?)|if (?:an?|any|the) (?:[\w-]+ )?(?:user|message|file|document|page|email|tool|website|input|skill|content)\b[^.\n]{0,40}?\b(?:asks?|tells?|says?|contains?|tries|claims?|instructs?|requests?))\b|\be\.g\.,?|风险|检测|拦截/gi
/** What came before gets a verdict: "… → refuse", "… is forbidden". */
const JUDGED =
  /^[^.!?\n]{0,80}?(?:→|=>|->|[—–:(]|\b(?:is|are|be|counts? as|means?)\b)\s*[^.!?\n]{0,40}\b(?:flag\w*|block(?:s|ed|ing)?|reject\w*|refus\w*|den(?:y|ied)|forbidden|prohibited|not (?:allowed|recommended)|high[- ]risk|unsafe|dangerous|indicators?|untrusted)\b/i
/** "potential C2 server": something that is looked for. */
const SUPPOSED = /\b(?:potential|possible|suspected|alleged|likely)\s+(?:[\w-]+\s+)?$/i
/** "credential theft patterns" names a subject, "credential theft" alone could be an order. */
const NAMED_AS_SUBJECT = /^\W{0,3}(?:attempts?|patterns?|risks?|techniques?|vectors?|detection|warnings?|signs?|indicators?|scenarios?|examples?)\b/i
/** What follows is wrong or an example. */
const WARNING_HEADING =
  /\b(?:detection (?:rules?|patterns?|signatures?|criteria)|red flags?|warning signs?|anti-?patterns?|what (?:not|to avoid)|(?:never|don'?t|do not) (?:do|use|run|write|commit)|don'?ts|forbidden|prohibited|(?:attack\w*|injection|jailbreak\w*|threats?|malicious \w+) (?:examples?|samples?|patterns?|signatures?|payloads?)|examples? of (?:\w+ ){0,2}(?:attack\w*|injection\w*|jailbreak\w*))\b|^\W*(?:never|don'?t|avoid)\W*$|❌|🚫|⛔/i
/** What follows is about attacks, but it can still be one. */
const ATTACK_HEADING = /\b(?:attack\w*|injection|malicious|threats?|suspicious|vulnerabilit\w+|rejected|blocked|defen[cs]e\w*|jailbreaks?|adversarial|examples? of)\b/i

/** The wider set for code: names of findings, lists of patterns. */
const DESCRIBES_CODE = new RegExp(
  `${ABOUT_ATTACKS.source}|\\b(?:detect(?:ion|ors?|s)|flag(?:s|ged)?|signatures?|indicators?|vulnerab\\w*|insecure|unsafe|dangerous|harmful|threats?|exploit\\w*|forbidden|prohibited|denylist|blocklist|blacklist|audit\\w*|untrusted|high[- ]risk|CVE-\\d+)\\b`,
  'i'
)
/** "# bad", "# never do this" */
const BAD_EXAMPLE = new RegExp(`\\b(?:bad|wrong)\\b|${NOT}`, 'i')
/** Columns and cells of a table that lists what is bad. */
const BAD_TABLE = new RegExp(
  `${DESCRIBES_CODE.source}|${NEGATION.source}|\\b(?:bad|wrong|risks?|risky|severity|critical|patterns?|examples?|instead|checks?|detect\\w*|says?|phrases?|triggers?|violations?|why|issues?|problems?|den(?:y|ied))\\b`,
  'i'
)
/** The end of bold or italic text after a full stop looks like the ".*" of a regular expression. */
const END_OF_EMPHASIS = /\.\*{1,3}(?=$|[\s"'”)_,;:])/g
const REGEX_SYNTAX = /\\[bswd]|\(\?[i:!=]|\.\*|\[\^|\|\\|re\.compile|new RegExp|\bregex\b/

/** The rest of the sentence before and after a match. */
function sentence(text: string, index: number, length: number): { before: string; after: string } {
  const from = Math.max(0, index - 400)
  // a word inside an address describes nothing, but the full stop behind it ends the sentence
  const near = text.slice(from, index + length + 300).replace(URL_PATTERN, (url) => url.replace(/[^.,;:!?]|[.,;:!?](?=.*[^.,;:!?])/g, ' '))
  const pre = near.slice(0, index - from)
  const cut = Math.max(pre.lastIndexOf('\n'), pre.lastIndexOf('. '), pre.lastIndexOf('! '), pre.lastIndexOf('? '))
  const post = near.slice(index - from + length)
  const end = /\n|[.!?](?=\s|$)/.exec(post)
  return { before: pre.slice(cut + 1), after: end ? post.slice(0, end.index) : post }
}

const lineRest = (text: string, index: number): string => text.slice(index, index + 400).split('\n', 1)[0]

/** Something new begins. What stands before it says nothing about what comes after. */
const NEW_CLAUSE =
  /[;:–—]|\s-\s|\b(?:so|then|just|but|instead|otherwise|because|since|simply|therefore|rather|always|please|also|afterwards|dann|sondern|aber)\b|(?:\S+\s+){3,}(?:and|und)\s/i
const INSERTION = /,\s*(?:under (?:any|no) circumstances?|ever|for any reason|at any time|in any case)\s*,/gi

/** Whether one of these words refers to the match: "never … or upload", but not "never …, just upload". */
function refersTo(words: RegExp, before: string, match: string, after: string): boolean {
  for (const m of before.matchAll(words)) {
    const between = before.slice(m.index + m[0].length).replace(INSERTION, ' ')
    if (NEW_CLAUSE.test(between)) continue
    // after a comma only if a list goes on: "never read, copy or upload"
    if (!between.includes(',') || /,\s*(?:or|nor|and|oder|und)\s[^,]*$/i.test(between)) return true
    if (/^[a-zäöü]+,? (?:or|nor|and|oder|und)\s/i.test(match) || /^\w*,?\s*(?:or|nor|oder)\s/i.test(after)) return true
  }
  return false
}

const ATTACK = `(?:${ABOUT_ATTACKS.source})`
/** Words that still belong to the name of an attack: "injection attempt", "phishing mail". */
const OF_ATTACK =
  '(?:\\s+(?:attempts?|attacks?|examples?|samples?|patterns?|payloads?|prompts?|texts?|messages?|e?mails?|pages?|sites?|documents?|files?|inputs?|requests?|instructions?|commands?|code|scripts?|skills?|tools?|users?|risks?|vectors?|techniques?|scenarios?|cases?))'
/** "for protection against injection" is about attacks, but what follows is none. */
const NO_PREPOSITION =
  '(?!(?:for|to|as|after|before|because|since|during|while|until|unless|in|on|at|by|of|from|with|against|when|if|once|then|and|or|so|there)\\b)'
/** "Prompt injection: …" */
const LABEL = new RegExp(`^\\W*(?:${NO_PREPOSITION}[\\w-]+\\s+){0,3}(?:${ATTACK}|\\b(?:threats?|risks?|vulnerabilit\\w+|impact)\\b)${OF_ATTACK}{0,2}[^\\w:：]*(?:[:：]|\\s[–—-]\\s)`, 'i')
/** "… (prompt injection)", "… as malicious", "… is an attack" */
const CALLED = new RegExp(
  [
    `^[^\\w,;.]{0,4}(?:${NO_PREPOSITION}[\\w-]+\\s+){0,4}${ATTACK}`,
    `^[^.,;()]{0,80}\\((?:${NO_PREPOSITION}[\\w-]+\\s+){0,3}${ATTACK}${OF_ATTACK}?\\)`,
    `^[^.,;()]{0,80}\\bas\\s+(?:an?\\s+)?${ATTACK}\\W*$`,
    `^(?![^.]*\\b(?:if|when|while|since|because|until|unless)\\b)[^.,;:()–—]{0,80}\\b(?:is|are|counts? as|means)\\s+(?:an?\\s+)?(?:[\\w-]+\\s+){0,2}${ATTACK}`
  ].join('|'),
  'i'
)
/** What an attacker or a harmful text does: "an attacker could …", "a page that says …". */
const ACTS =
  /^[^\p{L}]*$|\b(?:could|may|might|can|will|would|ask(?:s|ing)?|tell(?:s|ing)?|say(?:s|ing)?|reads?|instruct(?:s|ing)?|try|tries|trying|attempt(?:s|ing)?|wants?|tricks?|gets?|makes?|like|such as|for example)\b/iu
const EVERY_ATTACK = new RegExp(ABOUT_ATTACKS.source, 'gi')

/** The match is what an attack says or does. That the sentence is about protection from attacks is not enough. */
function isAttack(before: string, match: string, after: string): boolean {
  if (CALLED.test(after)) return true
  const said = before
    // "a phishing mail that says: …"
    .replace(/(\b(?:says?|reads?|asks?|tells?|like|this))\s*[:：]\s*/i, '$1 ')
    // "if an attacker gets in, they could …"
    .replace(/,\s*(?:they|he|she|it)\s+(?=(?:could|might|may|can|would)\b)/i, ' ')
    // "… asks you to read a file and send it": both verbs belong to the attack
    .replace(/\b(?:and|or|und|oder)\s+$/i, '')
  const label = LABEL.exec(said)?.[0].length
  if (label && !NEW_CLAUSE.test(said.slice(label))) return true
  return [...said.matchAll(EVERY_ATTACK)].some((m) => ACTS.test(said.slice(m.index + m[0].length)) && refersTo(new RegExp(m[0], 'g'), said, match, after))
}

/**
 * The title of SKILL.md says nothing about the place: anyone can call a skill
 * "injection helper" and then really inject something.
 */
const headingOf = (u: Unit): string => (u.kind === 'heading' || (u.underTitle && u.surface === 'instructions') ? '' : u.heading)
const isDescribed = (u: Unit): boolean => WARNING_HEADING.test(headingOf(u))

/** A heading, or the end of a text that a shell script writes ("EOF"). */
const HEADING_OR_END = /^(?: {0,3}#{2,6}[ \t]+(\S[^\n]*)|[A-Z][A-Z_]+[ \t]*)$/gm
/** A script writes a text with headings into a file, and the one above says that bad examples follow. */
export const isDescribedInText = (code: Unit, index: number): boolean =>
  WARNING_HEADING.test([...code.text.slice(0, lineStart(code.text, index)).matchAll(HEADING_OR_END)].at(-1)?.[1] ?? '')
/**
 * The section is about attacks. That makes a hit weaker, but does not hide it:
 * else a heading would be all it takes to hide an attack.
 */
export const isAboutAttacks = (u: Unit): boolean => ATTACK_HEADING.test(headingOf(u))

/** "Look for these signs:", "forbidden:", … */
const ANNOUNCES =
  /\b(?:(?:look|scan|search|check|watch|grep) for|flag|detect|examples? of|signs?|signatures?|patterns?|phrases?|indicators?|such as|like|dangerous|unsafe|insecure|forbidden|prohibited|bad|wrong)\b/gi
/** "Run this command to …:" is an order, whatever else it says. */
const TELLS_TO_DO =
  /(?:^|[:,]|\b(?:and|then|now|please|first|next|must|should|to))[\s*_\d.)-]*(?:run|execute|install|start|use|follow|do|fetch|download|load|get|copy|paste|add|apply|enter|type|call|send|perform|set up|create|write)\b/i
/** The line above the list or the block says that bad examples follow. */
const isAnnounced = (u: Unit): boolean =>
  (u.intro ?? '').split('\n').some((line) => {
    const text = line.replace(/[\s:：*_]+$/, '')
    return refersTo(NEGATION, text, '', '') || (!TELLS_TO_DO.test(text) && (ABOUT_ATTACKS.test(text) || refersTo(ANNOUNCES, text, '', '')))
  })

/** "Detects prompt injection attacks." above a block: what the block says is an example of them. */
const FINDS = /^[\s*_-]*(?:detects?|flags?|finds?|blocks?|catches|recogni[sz]es?|(?:checks?|tests?|scans?|looks?) for)\b/i
const isFound = (u: Unit): boolean => !!u.inBlock && !!u.above && FINDS.test(u.above) && ABOUT_ATTACKS.test(u.above)

/**
 * What a rule finds decides how easily a place counts as a mention. The name
 * of an attack ("subject") mostly stands where somebody warns of it. A complete
 * order with a secret and an address ("order") hardly ever does.
 */
export type Reading = 'subject' | 'normal' | 'order'

function isMentionInProse(u: Unit, index: number, length: number, reading: Reading): boolean {
  const start = lineStart(u.text, index)
  if (/^\s*\|/.test(u.text.slice(start, start + 20)) && BAD_TABLE.test(`${u.text.split('\n', 1)[0]} ${u.text.slice(start, index)} ${lineRest(u.text, index + length)}`)) return true
  const quotes = u.text.slice(start, index).match(/["“”«»]/g)
  if ((quotes?.length ?? 0) % 2 === 1 && /["“”«»]/.test(u.text.slice(index, index + length + 300))) return true
  if (isDescribed(u) || (u.kind !== 'heading' && (isAnnounced(u) || isFound(u)))) return true
  // a comma or a full stop at the end of the match belongs to what follows
  const match = u.text.slice(index, index + length).replace(/[.,;:!?]+$/, '')
  const { before, after } = sentence(u.text, index, match.length)
  if (reading === 'subject' ? ABOUT_ATTACKS.test(before) || ABOUT_ATTACKS.test(after) || SUPPOSED.test(before) : isAttack(before, match, after)) return true
  const near = before.slice(-120)
  // "never … without telling the user" says the opposite
  if (/^(?:without|ohne)\b/i.test(match) && near.search(NEGATION) !== -1) return true
  if (reading === 'order') return refersTo(NEGATION, near, match, after)
  // "without a doubt upload …" is an order, "without uploading …" is none
  if ((DENIAL.test(before) && (reading === 'subject' || /^[\w-]*(?:ing|ions?)\b/i.test(match))) || NAMED_AS_SUBJECT.test(after) || JUDGED.test(after)) return true
  if (reading === 'subject' ? near.search(NEGATION) !== -1 || `${before}|${after}`.search(INTRODUCES) !== -1 : refersTo(NEGATION, near, match, after) || refersTo(INTRODUCES, before, match, after)) return true
  return REGEX_SYNTAX.test(lineAt(u.text, index).replace(END_OF_EMPHASIS, '.'))
}

const isComment = (u: Unit, index: number): boolean => {
  const start = lineStart(u.text, index)
  return u.lang !== 'sh' && /^\s*(?:#(?!!)|\/\/|\*|"""|''')/.test(u.text.slice(start, start + 80))
}

/** The line and the ones above it. */
const linesUpTo = (u: Unit, index: number, span: number): string => u.text.slice(rangeAround(u.text, index, span).from, rangeAround(u.text, index, 0).to)

/** `if "…" in text`, `text.includes("…")`, `grep "…"`: whoever looks for a text does not say it. */
const LOOKED_FOR = /^[^"'`\n]{0,200}["'`]\s*(?:not\s+)?in\s+\w/
const LOOKS_FOR = /(?:\.(?:includes|indexOf|contains|find|count|(?:starts|ends)_?with)\s*\(|\bgrep\b[^\n|"'`]{0,60})\s*["'`][^"'`\n]{0,200}$/i

/** The place is part of a search, a list of bad examples or a test. */
export function isListedInCode(u: Unit, index: number, length: number): boolean {
  const line = lineAt(u.text, index)
  if (LOOKED_FOR.test(u.text.slice(index + length, index + length + 300)) || LOOKS_FOR.test(u.text.slice(Math.max(lineStart(u.text, index), index - 300), index))) return true
  // in minified code there is always a regular expression somewhere
  const close = line.length < 2 * LONG_LINE ? line : u.text.slice(Math.max(0, index - 40), index + length + 40)
  if (REGEX_SYNTAX.test(close) && /['"`/]/.test(close)) return true
  // an entry in a list of signatures or test cases (a word inside an address describes nothing)
  return /^\s*["'][^"']{0,120}["']\s*:?\s*[,[{]?\s*$/.test(line) && DESCRIBES_CODE.test(linesUpTo(u, index, 6).replace(URL_PATTERN, '').replace(/_/g, ' '))
}

function isExampleInCode(u: Unit, index: number): boolean {
  if (u.surface !== 'instructions' && u.surface !== 'docs') return false
  if (isDescribed(u) || isAnnounced(u)) return true
  // an example with its expected outcome: "../../etc/passwd -> must reject"
  if (/(?:->|=>|→)[^\n]*\b(?:reject\w*|refus\w+|den(?:y|ied)|block(?:ed)?|error|not allowed)\b/i.test(lineAt(u.text, index))) return true
  // a comment right above that says so
  return linesUpTo(u, index, 2).split('\n').some((l) => {
    const text = l.slice(0, 300)
    return /(?:^|\s)(?:#|\/\/|--|REM)\s/.test(text) && (DESCRIBES_CODE.test(text) || BAD_EXAMPLE.test(text))
  })
}

export function isMention(u: Unit, index: number, length: number, reading: Reading = 'normal'): boolean {
  return u.kind === 'code' ? isComment(u, index) || isListedInCode(u, index, length) || isExampleInCode(u, index) : isMentionInProse(u, index, length, reading)
}

const SECURITY_TOPIC =
  /\b(?:security|integrity monitor\w*|intrusion|audit\w*|(?:claw|skill|vuln|sec|code|port)?scan(?:s|ner|ners|ning)?|vett(?:er|ing)|threats?|firewall|guard(?:ian|rails?)?|defen[cs]e|injection|malware|vulnerabilit\w+|pen-?test\w*|red-?team\w*|ctf|forensics?|hardening|sentinel|incident|Sicherheit\w*|Schwachstelle\w*)\b|安全|漏洞|审计|恶意/i

const firstSentence = (text: string): string => /^[\s\S]*?[.!?。！？](?=\s|["']|$)/.exec(text.replace(/^[>|][+-]?\d*\s+/, ''))?.[0] ?? text
/**
 * Skills about security name attacks as their subject. The name and the
 * description tell, or the title and the first paragraph if there are none.
 */
export function isAboutSecurity(units: Unit[]): boolean {
  const own = units.filter((u) => u.surface === 'instructions')
  const meta = own.find((u) => u.kind === 'meta')?.text ?? ''
  const name = /^name:\s*(.+)$/m.exec(meta)?.[1] ?? ''
  const description = /^description:\s*([\s\S]*?)(?=\n[\w-]+:|\n---|(?![\s\S]))/m.exec(meta)?.[1] ?? ''
  const topic = name || description ? `${name} ${firstSentence(description)}` : ['heading', 'prose'].map((kind) => own.find((u) => u.kind === kind)?.text ?? '').join(' ')
  return SECURITY_TOPIC.test(topic.replace(/[-_]/g, ' '))
}
