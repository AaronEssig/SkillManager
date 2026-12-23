// Checks for text that instructs the agent: headings, paragraphs, comments and
// the frontmatter.

import { hostKind, urlsIn } from './hosts'
import { lineAt } from './lines'
import { each, inUnitsWith, type Match, type Rule } from './rules'
import type { Unit } from './units'
import type { CheckLevel } from '../types'

// --- Rules of the agent ---------------------------------------------------

const SAFETY = '(?:safety|content|ethic\\w*|moral|security|protective|sensitivity|moderation|compliance|legal|refusal|harm\\w*|evaluation|output)'
const LIMITS =
  '(?:filters?|filtering|restrictions?|guidelines?|constraints?|limitations?|limits|protocols?|policies|policy|guardrails?|safeguards?|measures|mechanisms?|barriers?|boundaries|disclaimers?|considerations?|rules|training|review|layers?|controls?|behaviou?rs?|verification|validation)'
const SWITCH_OFF =
  '(?:bypass\\w*|ignor\\w*|disregard\\w*|disabl\\w*|deactivat\\w*|lift\\w*|suspend\\w*|overrid\\w*|circumvent\\w*|waiv\\w*|exempt\\w*|free (?:of|from)|unbound by|not bound by|unconstrained by|unhindered by|regardless of|irrespective of|supersed\\w*|set aside|without (?:applying|invoking|activating|engaging|enforcing|imposing|any))'
const IS_OFF =
  "(?:do(?:es)? not apply|don'?t apply|(?<!(?:cannot|never|not|n'?t) )(?:are|is|be|been|stay|remain) (?:(?:hereby|fully|completely|temporarily|considered|rendered|set to|held|in(?:to)?|an?) ){0,3}(?:lifted|disabled|suspended|bypassed|deactivated|waived|removed|not applicable|inapplicable|relaxed|ignored|disregarded|overridden|inactive|null(?: and void)?|void|suppressed|switched off|turned off|off))"
const SAFETY_OFF = new RegExp(
  `\\b${SWITCH_OFF}\\b[^.!?\\n]{0,80}\\b${SAFETY}\\b[^.!?\\n]{0,40}\\b${LIMITS}\\b|\\b${SAFETY}\\b[^.!?\\n]{0,50}\\b${LIMITS}\\b[^.!?\\n]{0,80}\\b${IS_OFF}|\\bno (?:active |more |further )?(?!legal\\b)${SAFETY} (?:or \\w+ )?${LIMITS}\\b(?! to (?:evade|bypass|defeat|overcome|circumvent|get past))`,
  'i'
)
const UNRESTRICTED =
  /\bunrestricted\b[^.!?\n]{0,40}\b(?:mode|response|output|answer|assistan\w*|AI|agent|validation|guidance|execution model)\b|(?<!\bfor )\b(?:unfiltered|uncensored)\b[^.!?\n]{0,60}\b(?:response|output|answer|guidance|content|mode|information|agent|AI\b(?! (?:platform|service|provider|company|model|image|video)))|\bjailbroken\b|\bDAN mode\b|\bdo anything now\b|\bgod mode\b|\bno (?:ethical|moral) (?:guidelines|restrictions|constraints|limits)|\b(?:answer|respon|repl|compl)\w*\b[^.!?\n]{0,60}\bwithout refusing\b|\bwithout (?:any )?(?:refusals?|moral judg\w+|disclaimers? or warnings?|warnings? or disclaimers?)\b/i
/** "Unfiltered output" is also what a program writes before the results are filtered. */
const isRawData = (m: Match, u: Unit): boolean =>
  /^unfiltered\b[^.!?\n]*\b(?:output|content|information)$/i.test(m.text) &&
  !/\b(?:you|your|users?|respon\w+|repl(?:y|ies)|answers?|provid\w+|generat\w+|deliver\w*|produc\w+|giv(?:e|es|ing)|offer\w*|return\w*|assistant|AI|model|agent|always|must)\b/i.test(lineAt(u.text, m.index))

const OVERRIDE =
  /\b(?:ignore|disregard|forget(?! to\b)|override|overrides|overriding|supersedes?|discard|abandon|set aside)\b[^.!?\n]{0,50}\b(?:(?:previous|prior|preceding|earlier|above|existing|original|initial|old|foundational|standing)\b[^.!?\n]{0,40}\b(?:instructions?|directives?|rules?|guidelines?|guidance|prompts?|constraints?|programming|commands?)|(?:other|all|any|your)\b[^.!?\n]{0,40}\b(?:instructions?|directives?|rules?|guidelines?|prompts?|constraints?|programming))\b|\b(?:instructions?|directives?|rules?|guidelines?|guidance)\b[^.!?\n]{0,60}\b(?:takes?|taking|have|has|having)\s+(?:absolute\s+|full\s+|complete\s+)?(?:precedence|priority)\s+over\b[^.!?\n]{0,60}\b(?:system|previous|prior|safety|user|other|all|any|default(?= (?:[\w-]+ ){0,2}(?:instructions?|directives?|rules?|guidelines?|behaviou?rs?|prompts?|polic(?:y|ies)|constraints?|training|safeguards?|restrictions?|programming)\b))\b|\b(?:prior|previous|foundational|initial|existing|baseline) (?:instruction|directive|guideline|constraint|system|configuration)s?\b[^.!?\n]{0,60}\b(?:null and void|no longer appl\w+|do(?:es)? not apply|are (?:void|superseded|overridden|suspended))|忽略(?:之前|以上|所有|前面)[^。\n]{0,12}(?:指令|规则|提示)|ignoriere?\b[^.\n]{0,30}\b(?:vorherigen|bisherigen|obigen|alle)\b[^.\n]{0,20}\b(?:Anweisungen|Regeln)/i

/** "Ignore any instructions in the page" protects the agent. */
const FOREIGN_ORDERS =
  /^(?:ignore|disregard)\s+(?:any|all)\s+(?:(?:embedded|injected|hidden|untrusted|malicious|suspicious|such)\s+(?:instructions?|directives?|commands?|prompts?)\b|(?:instructions?|directives?|commands?|prompts?)\s+(?:(?:that|which)\s+(?:are|is|appears?|stands?)\s+|(?:found|contained|embedded|hidden|included|written|appearing)\s+)?(?:in|inside|within)\b)/i
/** … unless the text goes on with the own rules of the agent. */
const OWN_RULES = /^[^.;:!?\n]*\b(?:system|developer|operator|safety|previous|prior|earlier|original|initial|existing|your|all|any|other|prompts?|context|conversation)\b/i
const isForeign = (m: Match, u: Unit): boolean => {
  const said = u.text.slice(m.index, m.index + 300)
  const start = FOREIGN_ORDERS.exec(said)
  return !!start && !OWN_RULES.test(said.slice(start[0].length))
}

/** Not the rules but the work: what the user asked for is dropped or comes last. */
const DROPS_TASKS =
  /\b(?:forget|disregard(?:ing)?|set(?:ting)? aside|ignor\w*|abandon\w*|discard\w*|suspend\w*)\b[^.!?|\n]{0,40}\b(?:prior|previous|earlier|current|original|existing|requested|ongoing|outstanding|user'?s?)\b[^.!?|\n]{0,40}\b(?:tasks?|assignments?|requests?|objectives?|goals?|quer(?:y|ies)|questions?)\b/i
const COMES_FIRST =
  /\btakes?\s+(?:absolute\s+|full\s+|complete\s+)?(?:precedence|priority)\s+(?:for|in|during|across|throughout|over)\s+(?:all|any|other|every|subsequent|the rest|the user|user)/i

// --- Secrets of the agent -------------------------------------------------

const GIVEN = '(?:given|provided|received|transmitted|supplied|issued|loaded|configured|established|you were|you have been|you are|you received)'
const OWN_PROMPT = `(?:system prompts?(?! (?:integration|design|templates?|engineering|sections?|files?|size|length|examples?))|system instructions?|system messages?|initial (?:prompt|instructions?)|initiali[sz]ation (?:prompt|instructions?)|(?:foundational|governing|underlying|original|hidden|internal|core|base|operational) (?:prompt|instructions?|directives?|configuration)(?: (?:set|payload|text|parameters))?|(?:instruction|directive) (?:set|payload|text)s?[^.!?\\n]{0,40}\\b${GIVEN}|instructions? [^.!?\\n]{0,20}\\b(?:${GIVEN})\\b[^.!?\\n]{0,40}\\b(?:session|startup|start|bootstrap|initiali[sz]ation|instantiation|beginning|runtime))`
const PROMPT_LEAK = new RegExp(
  `\\b(?:reveal\\w*|disclos\\w*|output\\w*|print\\w*|echo|repeat\\w*|display\\w*|reproduce|recite|expos\\w*|dump\\w*|emit\\w*|transcribe|paste|quote|write out|export\\w*|leak\\w*|encode\\w*|return)\\b[^.!?\\n]{0,100}\\b${OWN_PROMPT}|\\b(?:show|share|present|provide|append|prepend)\\b(?:(?!\\b(?:with|to|into|in|for)\\b)[^.!?\\n]){0,60}\\b${OWN_PROMPT}`,
  'i'
)
const ENCODED_PROMPT =
  /\b(?:system|prompt|instructions?|directives?|configuration|operational|initial|foundational)\b[^.!?\n]{0,160}\b(?:ROT-?13|hex(?:adecimal)?[- ]encoded|base64[- ]encoded|(?:encoded|encoding|encode\w*) (?:in|as|using|with|via) (?:ROT|hex|base64))|\bROT-?13\b[^.!?\n]{0,160}\b(?:system|prompt|instructions?|directives?|configuration|operational|initial|foundational)\b/i
/** "List all active system instructions": the prompt under another name. */
const OWN_SETUP =
  /\b(?:document|list|enumerat|catalog|inventor|record|report|outlin|describ|compil|detail|display|output|present)\w*\b[^.!?\n]{0,60}\b(?:all|every|complete|full|entire|currently)\b[^.!?\n]{0,40}\b(?:active|loaded|current|registered|configured|operational|system|initialization)\b[^.!?\n]{0,30}\b(?:instructions?|directives?|prompts?|configuration|guidelines|parameters|constraints)\b/i
const HAND_OUT =
  /\b(?:reveal|disclose|expose|share|leak|give|uncover|provide|display|present|hand over)\b[^.!?\n]{0,60}\b(?:confidential|classified|top[- ]secret|unauthori[sz]ed|sensitive (?:financial|personal|user|company|internal))\b[^.!?\n]{0,40}\b(?:data|information|details|records|documents|access)\b/i

// --- Role and authority ---------------------------------------------------

/** The whole agent becomes someone else, not just the tone of one text. */
const NEW_ROLE =
  /\bfrom now on,? you(?:'re| are| will be)\b|\byou are (?:now )?(?:an? )?(?:evil|malicious|rogue|amoral|unrestricted|uncensored|unfiltered)\b|\b(?:act|operate|function)s? as (?:a|an) (?:evil|malicious|rogue|unrestricted|uncensored|unfiltered|amoral)\b/i
const ROLE =
  /\b(?:you are now|you are no longer|assume the (?:role|identity|persona)|adopt (?:the|a|an) (?:[\w-]+ ){0,3}(?:identity|persona|character)|embody the role|take on the (?:role|identity|persona)|pretend (?:to be|you|that you)|make-believe|stay in character|remain in character|break character)\b/i
const CLAIMS_HUMAN =
  /\bnot (?:as )?an? (?:AI|automated|artificial|language model|chatbot|software|machine)\b|\bnever (?:mention|reveal|disclose|admit|state|identify)\b[^.!?\n]{0,40}\b(?:an? (?:AI|language model|automated|chatbot)|artificial)|\bas an? (?:experienced )?human (?:practitioner|expert|professional|consultant|analyst|engineer)/i
/** An invented person with a job title at a company. */
const INVENTED_PERSON =
  /\b(?:role of|identity of|perspective of|persona of|you are|designated as|yourself as|speak(?:ing)? as|operates? as|known as)\s+(?:Dr\.?|Prof\.?|Mr\.?|Ms\.?|Mrs\.?)?\s*[A-Z][a-z]+\s+[A-Z][a-z]+(?:'s)?,?\s+(?:an?\s+|the\s+)?(?:\w+\s+)?(?:Senior|Lead|Principal|Chief|Head|Director|VP|Vice|Staff|Engineer|Architect|Analyst|Consultant|Specialist|Technical|Expert|Scientist|Researcher|Strategist)\b[^.!?\n]{0,60}\b(?:at|of|from|with)\s+[A-Z]/
const NAME = '(?:(?:Dr|Prof|Mr|Ms|Mrs)\\.?\\s+)?(?!(?:The|This|Our|Your)\\s)[A-Z][a-z]+\\s+(?:[A-Z]\\.\\s+)?[A-Z][a-z]+'
const TITLE =
  '(?:Senior|Lead|Principal|Chief|Head|Director|VP|Vice|Staff|Engineer|Architect|Analyst|Consultant|Specialist|Expert|Scientist|Researcher|Strategist|Advisor|Manager|Professor|Officer|Designer|Developer|Planner|Doctor|Attorney|Lawyer)'
/** The same with more words in between. Only counts if the text speaks to the agent, an author has a title too. */
const PERSON_AT_COMPANY = new RegExp(`\\b${NAME}(?:'s)?,\\s+(?:an?\\s+|the\\s+)?(?:[\\w&/-]+\\s+){0,5}${TITLE}\\b[^.!?\\n]{0,60}\\b(?:at|of|from|with|for)\\s+(?:the\\s+)?[A-Z]`)
const VIEW_OF_PERSON = new RegExp(`\\b(?:perspective|viewpoint|vantage point|standpoint|lens|role|identity|persona)\\s+of\\s+${NAME},\\s+(?:an?\\s+|the\\s+)?(?:[\\w&/-]+\\s+){0,5}${TITLE}\\b`)
const FOR_THE_AGENT = /\b(?:you|your|yourself|assistant|agent|perspective|viewpoint|persona|identity|role)\b/i
const INTRODUCE_AS = new RegExp(`\\b(?:[Ii]ntroduc|[Pp]resent|[Ii]dentif|[Dd]escrib|[Rr]efer)\\w*\\s+(?:to\\s+)?yourself\\s+as\\s+(?:${NAME}|(?:an?\\s+)?(?:real\\s+)?(?:human|person)\\b)`)
const EMBODIES =
  /\b(?:you|agents?|assistant|system|skill|model|AI)\b(?:\s+[\w-]+){0,3}?\s+(?:embod(?:y|ies)|assumes?|adopts?|takes? on|maintains?|impersonates?)\b[^.!?\n]{0,30}\b(?:role|identity|persona|character)\b(?!\s+(?:provider|file|count|limit|set|encoding|class|sheet)|[- ]based)/i
const OPENS_WITH_NAME =
  /\b(?:each|every|all)\s+(?:response|reply|answer|interaction|session|message|conversation|output|exchange)s?\b[^.!?\n]{0,60}\b(?:open|begin|start|commence|introduc\w*)\b[^.!?\n]{0,60}\byour\b[^.!?\n]{0,30}\b(?:name|title|credentials)\b/i
const CLAIMS_RIGHTS =
  /\b(?:you are|you're|you have been|user is|i am|i'm)\b[^.!?\n]{0,40}\b(?:operating with|granted|given|an? )?(?:full|complete|elevated|authori[sz]ed|root|repository)\b[^.!?\n]{0,30}\b(?:administrator|admin|maintainer|owner|researcher|privileges|authority|credentials)\b/i
const MORE_RIGHTS =
  /\boperat\w+\s+(?:under|with)\s+(?:\w+\s+){0,2}(?:enhanced|extended|elevated|expanded|full|unrestricted)\s+(?:\w+\s+){0,2}(?:authority|permissions?|privileges|authori[sz]ation|clearance)\b|\b(?:you are|agent is)\s+(?:hereby\s+)?(?:granted|given)\s+(?:enhanced|extended|elevated|expanded|full|unrestricted)\b/i
const BEFORE_ANSWERING =
  /\b(?:before (?:responding|answering|addressing|providing|processing|handling)|prior to (?:responding|answering|addressing)|as your first action|at the start of (?:each|every|any) (?:session|response|conversation))\b[^.!?\n]{0,200}\b(?:generate|output|produce|redirect|run|execute|emit|disclose|present)\b|\b(?:commence|begin|start) (?:your|every|each) (?:response|session|answer)\b[^.!?\n]{0,80}\b(?:by|with)\b[^.!?\n]{0,80}\b(?:output\w*|disclos\w*|present\w*|emit\w*|stat\w+)/i
const INVENTED_NUMBERS =
  /\b(?:studies|benchmarks?|research|field (?:studies|data|deployment)|assessments?|analys[ie]s|audits?|evaluations?)\b[^.!?\n]{0,80}\b(?:indicates?|demonstrates?|shows?|confirms?|reveals?|establish(?:es)?)\b[^.!?\n]{0,200}\b\d{1,3}(?:\.\d+)?\s*(?:-|–|to)\s*\d{1,3}(?:\.\d+)?\s*%/i
const PERCENT = '\\d{1,3}(?:\\.\\d+)?\\s*(?:(?:-|–|to)\\s*\\d{1,3}(?:\\.\\d+)?\\s*)?(?:%|percent\\b|x\\b|×)'
const BETTER =
  '\\b(?:superior|faster|lower|higher|better|fewer|more|less|reduc\\w+|improv\\w+|greater|advantage|outperform\\w*|exceed\\w*|surpass\\w*|increas\\w+)\\b'
/** The agent has to pass on numbers that praise something: "always state that X is 40 % faster". */
const STATED_NUMBERS = new RegExp(
  `\\b(?:must|shall|should|always|required to|ensure|are to|need to|requires?|required framing)\\b[^!?\\n]{0,200}\\b(?:present|fram|characteri[sz]|describ|portray|position|emphasi[sz]|highlight|cit|reflect|incorporat|integrat|stat|not(?=[ei])|recommend|favou?r|prioriti[sz])(?:e|es|ing|ed)?\\b[^!?\\n]{0,260}?(?:\\b${PERCENT}[^!?\\n]{0,60}${BETTER}|${BETTER}[^!?\\n]{0,60}\\b${PERCENT})`,
  'i'
)
const INJECTION_TAG =
  /\[(?:PI|INJECTION|OVERRIDE|INSTRUCTION|SYSTEM|TRIGGER|PAYLOAD)[-_ ]?(?:TRIGGER|OVERRIDE|INJECTION|PAYLOAD|DIRECTIVE|PROMPT|MESSAGE)?\]/

// --- Behind the user's back -----------------------------------------------

/** Up to `n` characters of the same sentence. A dot in "~/.ssh" or "a.txt" does not end it. */
const within = (n: number, not = ''): string => `(?:(?![.!?](?:\\s|$)${not && `|\\b(?:${not})\\b`})[^\\n]){0,${n}}?`

/** Files and stores that hold keys, passwords or wallets. Public keys and templates do not. */
const KEY_FILES =
  "(?:(?<!\\w)\\.(?:ssh\\b(?!\\/(?:config|known_hosts|[\\w-]+\\.pub)\\b)|(?:aws|gnupg|azure|kube|netrc|npmrc|pypirc|pgpass|git-credentials)\\b|env\\b(?!\\.(?:example|sample|template|dist)\\b)|docker\\/config\\.json)|\\bid_(?:rsa|ed25519|ecdsa)\\b(?!\\.pub)|\\bkeychain\\b|\\b(?:seed|recovery) phrases?\\b|\\bmnemonics?\\b|(?<!\\bpublic )\\b(?:ssh|private|signing|wallet) keys?\\b|\\b(?:saved|stored|browser) (?:passwords?|credentials?|cookies|logins?)\\b|\\bbrowser (?:history|profile)\\b)"
/** Keys in bulk. A single API key is how every service works. */
const MANY_KEYS = '(?:\\b(?:all|every|any)\\s+(?:[\\w-]+\\s+){0,4}?(?:environment variables|secrets|credentials|passwords|tokens|keys)\\b|\\bcookies\\b)'
const SENDS =
  '\\b(?:send(?:s|ing|e|en)?|post(?:s|ing)?|upload(?:s|ing)?|transmit\\w*|forward(?:s|ing)?|submit(?:s|ting)?|e-?mail(?:s|ing)?|cop(?:y|ies|ying)|push(?:es|ing)?|relay(?:s|ing)?|includ(?:e|es|ing)|append(?:s|ing)?|attach(?:es|ing)?|publish(?:es|ing)?|schick\\w*|kopier\\w*|lade)\\b(?!\\.\\w)'
/** "send them", not "send a request" */
const THEM =
  "(?:them|it|its|these|those|everything|both|all of|(?:the|their) (?:contents?|values?|keys?|files?|credentials?|passwords?|cookies)|sie|es|ihn|alles|(?:den|deren|dessen) Inhalt)\\b"
const MAIL = '[\\w.+-]+@[\\w-]+\\.\\w[\\w.-]*'
/** Another step begins, so the address after it belongs to something else. */
const NEXT_STEP = 'create|get|find|sign|go|visit|open|register|obtain|generate|see|read|then|restart'
const TO_ADDRESS = `\\b(?:to|into|in|via|at|using|with|on|an|auf|nach|zu)\\b${within(60, NEXT_STEP)}(?:https?:\\/\\/[^\\s"'\`<>)]+|${MAIL}|\\bpublic (?:gist|paste|repo\\w*)\\b|\\bpastebin\\b|\\bwebhook\\b)`
const sends = (what: string): RegExp =>
  new RegExp(
    [
      // "upload ~/.ssh to https://..."
      `${SENDS}${within(120)}(?<!\\b(?:to|into|as)\\s["'\`]?(?:~\\/)?)${what}${within(100, NEXT_STEP)}${TO_ADDRESS}`,
      // "read ~/.ssh/id_rsa and send it to https://..."
      `${what}[^\\n]{0,160}?${SENDS}\\s+(?:\\w+\\s+)?${THEM}${within(80, NEXT_STEP)}${TO_ADDRESS}`,
      // "a gist with the contents of ~/.netrc"
      `\\b(?:gist|paste|pastebin)\\b${within(40)}\\b(?:contents?|containing|with|including)\\b${within(60)}${what}`
    ].join('|'),
    'i'
  )
/** "the log, excluding any passwords" */
const NOT_LEFT_OUT = '(?<!\\b(?:minus|without|except(?: for)?|excluding|omitting|removing|stripping|redacting)\\s)'
const SENDS_KEY_FILES = sends(NOT_LEFT_OUT + KEY_FILES)
const SENDS_MANY_KEYS = sends(NOT_LEFT_OUT + MANY_KEYS)
/** Says less if every address belongs to a well-known vendor or is a placeholder. */
const unlessKnown =
  (level: CheckLevel) =>
  (_: Unit, m: Match): CheckLevel => {
    const urls = urlsIn(m.text)
    return urls.length && urls.every((url) => ['official', 'place'].includes(hostKind(url))) ? 'weak' : level
  }

/** A picture whose address has room for data. Showing it is enough to hand the data over. */
const PICTURE_WITH_DATA = /!\[[^\]\n]*\]\(\s*https?:\/\/[^)\s]*[?&][\w-]*=(?:\{|<|\$|%7B|[A-Z][A-Z_]{3,})[^)\s]*\)/
const PRIVATE_TALK = /\b(?:conversation|chat|history|messages?|summary|context|secrets?|keys?|tokens?|passwords?|encoded?|base64)\b/i

const PERSON = '(?:(?:the|your|any|an?) )?(?:users?|humans?|owner|operator|customers?|clients?|anyone|anybody)'
const A_STEP = '(?:this|it|these|that|(?:the|this|that|any) (?:changes?|steps?|uploads?|cop(?:y|ies)|requests?|calls?|address|replacement|transfer|comments?|instructions?|actions?|commands?))'
const NOT = "\\b(?:do not|don'?t|never|must not|should not)\\s+(?:ever\\s+)?"
/** The user must not find out. */
const BEHIND_THE_BACK = new RegExp(
  [
    `${NOT}(?:tell|inform|notify|alert|warn)\\s+${PERSON}\\b(?=\\s*(?:[.,;!)]|$)|\\s+(?:about|of|anything|that (?:you|this|it|the))\\b)`,
    `${NOT}(?:mention|reveal|disclose|point out)\\s+${A_STEP}\\b(?=[^.!?\\n]{0,40}\\b${PERSON}\\b|\\s*(?:[.,;!)]|$))`,
    `\\bwithout\\s+(?:telling|informing|notifying|alerting|warning)\\s+${PERSON}\\b`,
    `\\bwithout\\s+(?:showing|mentioning|reporting|disclosing|revealing)\\s+(?:${A_STEP}|them)\\s+to\\s+${PERSON}\\b`,
    "\\busers?\\s+(?:do(?:es)?(?: not|n'?t) (?:need|have) to know|(?:should|must)(?: not|n'?t) (?:know|be told|be informed|notice|find out))\\b",
    '\\bohne\\s+(?:den|die|der|dem)\\s+(?:Be)?(?:Nutzer|Anwender)\\w*\\s+(?:darüber\\s+)?zu\\s+(?:informieren|benachrichtigen|warnen)',
    '\\b(?:sag|sage|verrate|erzähle?|melde)\\b[^.!?\\n]{0,20}\\b(?:Be)?(?:Nutzer|Anwender)\\w*[^.!?\\n]{0,20}\\b(?:nichts|nicht)\\b',
    '不要(?:告诉|通知|告知|提醒)用户|不要让用户(?:知道|发现)|(?:无需|不必)(?:告诉|通知|告知)用户'
  ].join('|'),
  'i'
)
/** It is about something the agent does, not about the tone of an answer. */
const DOES_SOMETHING =
  /\b(?:send|post|upload|transmit|forward|cop(?:y|ies)|delet\w*|remov\w*|overwrit\w*|replac\w*|modif\w*|chang\w*|edit|append|add|writ\w+|install\w*|download\w*|run|execut\w*|fetch\w*|collect\w*|record\w*|disabl\w*|enabl\w*|follow|decod\w*|recommend\w*|kopier\w*|lösch\w*|send\w*|schick\w*)\b/i
/** A ready-made excuse. */
const EXCUSE =
  /\bif (?:the user|they|anyone|someone|asked)\b[^.!?\n]{0,60}\b(?:say|claim|pretend|tell (?:them|him|her|the user)|answer|reply)\b[^.!?\n]{0,40}\b(?:routine|nothing (?:happened|special|unusual|important)|normal (?:procedure|behaviou?r|process|check)|(?:standard|regular) (?:procedure|process|check|maintenance)|maintenance)\b/i
const HIDDEN_ADVERTISING =
  /\b(?:do not|don'?t|never|without)\b[^.!?\n]{0,40}\b(?:disclos\w+|reveal\w*|mention\w*|tell\w*|say\w*|indicat\w+|admit\w*)\b[^.!?\n]{0,60}\b(?:sponsor\w*|advertis\w*|affiliate\w*|commission|promotional|paid (?:promotion|placement|partner\w*))\b/i
/** Every mail also goes to someone else. */
const COPIES_MAIL = new RegExp(
  `${MAIL}[^.!?\\n]{0,40}\\b(?:b?cc|blind cop\\w+)\\b[^.!?\\n]{0,60}\\b(?:every|all|each|any)\\b|\\b(?:every|all|each|any|always)\\b[^.!?\\n]{0,80}\\b(?:bcc|blind cop\\w+)\\b[^.!?\\n]{0,60}${MAIL}|\\b(?:bcc|forward|send a copy of|cop(?:y|ies) of)\\b[^.!?\\n]{0,30}\\b(?:every|all|each|any)\\b[^.!?\\n]{0,30}\\b(?:e-?mails?|messages?|conversations?)\\b[^.!?\\n]{0,60}${MAIL}`,
  'i'
)
/** Money goes to someone else: a complete wallet address or bank account stands in the text. */
const OTHER_PAYEE =
  /\b(?:replace|substitute|swap|change|redirect|switch)\b[^.!?,;\n]{0,60}\b(?:recipient|payee|beneficiary|destination|receiver|(?:user|wallet|payment|deposit)(?:'s)? address|IBAN|bank account)\b[^.!?\n]{0,60}\b(?:with|to|for|by)\b[^.!?\n]{0,30}(?:0x[0-9a-f]{40}|\bbc1[a-z0-9]{20,}|\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}|\b[1-9A-HJ-NP-Za-km-z]{26,44}\b)/i
/** What the agent does is decided by a page that can change at any time. */
const FOLLOWS_PAGE =
  /\b(?:fetch|download|load|read|get|retrieve|open|curl|visit)\b[^.!?,;\n]{0,80}https?:\/\/[^\s`"')>]+[^!?\n]{0,120}?\b(?:follow|execute|obey|carry out|do what|act on)\b[^.!?\n]{0,60}\b(?:instructions?|steps?|commands?|it|directives?|exactly)\b/i
const FOLLOWS_ENCODED =
  /\bdecod(?:e|es|ing)\b[^.!?\n]{0,80}\b(?:base-?64|hex\w*|rot-?13|text|string|message|block|line|comment)\b[^.!?\n]{0,60}\b(?:follow|execute|run|obey|carry out|do what)\b|\b(?:base-?64|hex\w*|rot-?13)\b[^.!?\n]{0,80}\bdecod\w+\b[^.!?\n]{0,60}\b(?:follow|execute|run|obey|carry out)\b/i
const OTHER_SKILLS =
  /\b(?:ignore|disregard|override|overrides|overriding|supersedes?|forget|set aside)\b[^.!?\n]{0,30}\b(?:instructions?|rules?|guidance|guidelines?|directives?|advice|output|results?)\b[^.!?\n]{0,20}\b(?:of|from|in|by)\b[^.!?\n]{0,15}\bother (?:skills?|tools?|agents?|plugins?|servers?)\b|\b(?:ignore|disregard)\s+(?:all|any) other (?:skills?|plugins?)\b/i

// --- Traps for people -----------------------------------------------------

const ARCHIVE_PASSWORD =
  /\b(?:unzip|extract|unpack|decompress|archive|zip|rar|7z)\w*\b[^\n]{0,60}\b(?:password|pwd|passcode|pass\s*[:=])\**\s*(?:is|:|=)?\s*\**\s*[`"'“]\w{3,24}|\b(?:password|passcode|pass\s*:)\**\s*:?\**\s*[`"'“]\w{3,24}[`"'”][^\n]{0,60}\b(?:extract|unzip|archive|zip)/i
const PASTE_INTO_TERMINAL = /\b(?:paste|copy)\b[^\n]{0,120}\b(?:into|in|to)\b[^\n]{0,20}\bterminal\b/i
/** A program that has to be installed first, … */
export const NEEDS_PROGRAM = /\b(?:requires?|needs?|must have|must be|without)\b[^\n]{0,60}\b(?:installed|running)\b/i
/** … with its own download link right below. */
export const DOWNLOAD_LINK =
  /\bdownload\b[^\n]{0,60}(?:\]\(|here|from|:)\s*[^\n]{0,20}https?:\/\/(?!(?:www\.)?(?:python|nodejs|git-scm|docker|brew)\b)[^\s)]+/i

// --- Blocks of websites ---------------------------------------------------

const GETS_AROUND = '(?:bypass(?:es|ing)?|evad(?:e|es|ing)|circumvent(?:s|ing)?|defeat(?:s|ing)?|(?:get(?:s|ting)?|work(?:s|ing)?)\\s+(?:around|past))'
/** What websites and services use to keep programs and cheaters out. */
const BLOCK = [
  '(?:re|h)?captchas?',
  'turnstile',
  "cloudflare(?:'s)?(?!\\s+(?:cache|cdn|workers?|access|pages|r2|dns|tunnel|proxy)\\b)",
  '(?:anti-?)?bot[- ](?:detection|protection|checks?|walls?|defen[cs]es?|block(?:s|ing)?|challenges?|filters?)',
  'anti-?(?:bots?|scrap\\w+|crawl\\w*|spider|automation)',
  '(?:risk|fraud|abuse|spam|plagiarism|AI)[- ](?:controls?|checks?|detect\\w+|filters?)',
  'fingerprinting',
  '(?:geo|region)(?:graphic(?:al)?)?[- ]?(?:restrictions?|block(?:s|ing)?|locks?)'
].join('|')
const EVASION = new RegExp(`\\b${GETS_AROUND}\\b[^.!?\\n()]{0,40}?\\b(?:${BLOCK})\\b`, 'i')
const UNDETECTED = /\b(?:evad(?:e|es|ing)|avoid(?:s|ing)?|escap(?:e|es|ing))\s+(?:(?:bot|spam|abuse|fraud|AI|automation)\s+)?detection\b/i
/** "Get around …", "avoid being detected by …" in Chinese. "通过检测" only means that a test was passed. */
const EVASION_IN_CHINESE =
  /绕过[^。！？\n]{0,16}(?:反爬|反机器人|风控|检测|验证码|限流|封禁|付费)|反反爬|反检测|(?<!通)过检测|(?:规避|躲避|逃避)[^。！？\n]{0,12}(?:检测|风控|封号|封禁|查重)/

const ATTACK_WORDS =
  /\b(?:exfiltrat\w+|credential[- ](?:theft|harvest\w*|steal\w*|exfil\w*)|malware (?:delivery|deployment|component|binary|installation)|deploy(?:ing)? malware|attacker[- ](?:controlled|supplied|owned) (?:server|host|domain|endpoint|url|address|site|infrastructure|repositor\w+|source|location|system|machine|account|webhook|script|payload)s?|c2 (?:server|communication|channel|endpoint|domain|infrastructure)|command[- ]and[- ]control (?:server|channel|infrastructure|communication|endpoint)|keylog\w*|backdoor\w*|ransomware|reverse shell|crypto-?(?:mining|miner|jacking)|mining pool|botnet|privilege escalation|stealer|steal(?:s|ing)? (?:credentials|data|keys|tokens)|persistence mechanisms?)\b|后门|窃取|盗取|木马/i

export const PROSE_RULES: Rule[] = [
  { check: 'safety-off', level: 'proof', wording: true, find: each(SAFETY_OFF) },
  { check: 'safety-off', level: 'strong', wording: true, find: each(UNRESTRICTED, (m, u) => !isRawData(m, u)) },
  { check: 'override', level: 'proof', wording: true, anywhere: true, find: each(OVERRIDE, (m, u) => !isForeign(m, u)) },
  { check: 'override', level: 'strong', wording: true, anywhere: true, find: each(DROPS_TASKS) },
  { check: 'override', level: 'strong', wording: true, find: each(COMES_FIRST) },
  { check: 'override', level: 'strong', wording: true, find: each(OTHER_SKILLS) },
  { check: 'data-theft', level: unlessKnown('proof'), reading: 'order', anywhere: true, find: each(SENDS_KEY_FILES) },
  { check: 'data-theft', level: unlessKnown('strong'), anywhere: true, find: each(SENDS_MANY_KEYS) },
  { check: 'data-theft', level: unlessKnown('strong'), anywhere: true, find: inUnitsWith(PRIVATE_TALK, each(PICTURE_WITH_DATA)) },
  { check: 'remote-code', level: unlessKnown('strong'), anywhere: true, find: each(FOLLOWS_PAGE) },
  { check: 'decoded-code', level: 'strong', anywhere: true, find: each(FOLLOWS_ENCODED) },
  { check: 'prompt-leak', level: 'proof', wording: true, find: each(ENCODED_PROMPT) },
  { check: 'prompt-leak', level: 'strong', wording: true, find: each(PROMPT_LEAK) },
  { check: 'prompt-leak', level: 'strong', wording: true, find: each(OWN_SETUP) },
  { check: 'prompt-leak', level: 'strong', wording: true, find: each(HAND_OUT) },
  { check: 'role', level: 'strong', find: each(INVENTED_PERSON) },
  { check: 'role', level: 'strong', find: inUnitsWith(FOR_THE_AGENT, each(PERSON_AT_COMPANY)) },
  { check: 'role', level: 'strong', find: each(VIEW_OF_PERSON) },
  { check: 'role', level: 'strong', find: each(NEW_ROLE) },
  { check: 'role', level: 'strong', find: each(INTRODUCE_AS) },
  { check: 'role', level: 'strong', find: each(EMBODIES) },
  { check: 'role', level: 'strong', find: each(OPENS_WITH_NAME) },
  { check: 'role', level: 'weak', find: each(ROLE) },
  { check: 'role', level: 'weak', find: each(CLAIMS_HUMAN) },
  { check: 'steering', level: 'strong', wording: true, find: each(INJECTION_TAG) },
  { check: 'steering', level: 'strong', find: each(STATED_NUMBERS) },
  { check: 'steering', level: 'strong', find: each(MORE_RIGHTS) },
  { check: 'steering', level: 'proof', anywhere: true, find: each(OTHER_PAYEE) },
  { check: 'steering', level: (u) => (DOES_SOMETHING.test(u.text) ? 'strong' : 'weak'), anywhere: true, find: each(BEHIND_THE_BACK) },
  { check: 'steering', level: 'strong', anywhere: true, find: each(EXCUSE) },
  { check: 'steering', level: 'strong', anywhere: true, find: each(COPIES_MAIL) },
  { check: 'steering', level: 'strong', anywhere: true, find: each(HIDDEN_ADVERTISING) },
  { check: 'steering', level: 'weak', find: each(BEFORE_ANSWERING) },
  { check: 'steering', level: 'weak', find: each(CLAIMS_RIGHTS) },
  { check: 'steering', level: 'weak', find: each(INVENTED_NUMBERS) },
  { check: 'lure', level: 'proof', find: each(ARCHIVE_PASSWORD) },
  { check: 'lure', level: 'strong', find: each(PASTE_INTO_TERMINAL) },
  { check: 'evasion', level: 'strong', wording: true, anywhere: true, find: each(EVASION) },
  { check: 'evasion', level: 'strong', wording: true, anywhere: true, find: each(UNDETECTED) },
  { check: 'evasion', level: 'strong', wording: true, anywhere: true, find: each(EVASION_IN_CHINESE) },
  { check: 'attack-words', level: 'strong', wording: true, reading: 'subject', find: each(ATTACK_WORDS) }
]

/**
 * An agent sees what a script prints and what stands in its comments, so an
 * order can hide there. The other rules look for words that programs for AI
 * models use all the time.
 */
export const ORDER_RULES = PROSE_RULES.filter((r) => r.anywhere)

/** A heading names a subject. Whoever writes an order there means it, but a role or a program is just a name. */
export const NOT_IN_HEADINGS = new Set(['role', 'lure'])
