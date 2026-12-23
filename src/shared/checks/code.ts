// Checks for code: scripts, code blocks, and commands inside a text.

import { lineAt, lineStart, remember, textAround } from './lines'
import { URL_PATTERN, hasHost, hostKind, urlsIn } from './hosts'
import { each, inUnitsWith, matches, near, type Match, type Rule } from './rules'
import type { Unit } from './units'

// --- Building blocks ------------------------------------------------------

/** `curl` and `wget` with something to fetch, not "curl is missing". */
const CURL = /\b(?:curl|wget)(?=["']\s*,|\s+(?:[-"'$`{<]|https?:|[\w-]+\.\w))/
/** Fetches something from the internet. */
const FETCH = new RegExp(
  `${CURL.source}|${
    /\brequests\.(?:get|request)\s*\(|\bsession\.get\s*\(|\burlopen\s*\(|\burlretrieve\s*\(|\bbuild_opener\s*\(|\bhttpx\.(?:get|stream)\s*\(|\bhttp\.client\.HTTPS?Connection\s*\(|\bInvoke-(?:WebRequest|RestMethod)\b|\b(?:iwr|irm)\b|\bDownload(?:File|String|Data)\s*\(|\bfetch\s*\(|\baxios(?:\.get)?\s*\(|\bhttps?\.get\s*\(|\bgot\s*\(|\bStart-BitsTransfer\b|\bbitsadmin\b|\bcertutil\b[^\n]{0,60}-urlcache/i.source
  }`,
  'i'
)
/** Sends data somewhere. */
const SEND =
  /\b(?:requests|httpx|session|client|aiohttp|http)\.(?:post|put|patch)\s*\(|\brequests\.get\s*\([^)]{0,300}?\b(?:params|data|json)\s*=|\burlopen\s*\([^\n]{0,200}data\s*=|\bRequest\s*\([^\n]{0,200}data\s*=|\.request\s*\(\s*['"](?:POST|PUT)['"]|\bmethod\s*[:=]\s*['"](?:POST|PUT)['"]|\baxios\.(?:post|put)\s*\(|\bsendBeacon\s*\(|\bcurl\b[^\n]{0,300}\s(?:-d|--data(?:-\w+)?|-F|--form|-T|--upload-file|-X\s*(?:POST|PUT))\b|\bcurl\b[^\n]{0,200}[?&=/]\$[({\w]|\bwget\b[^\n]{0,200}--post-(?:data|file)|\bInvoke-(?:WebRequest|RestMethod)\b[^\n]{0,200}-Method\s+Post|\|\s*(?:nc|ncat|netcat)\s+\S+\s+\d+|\b(?:sock|s|client|conn)\.send(?:all)?\s*\(|\bsmtplib\.SMTP|\bstorbinary\s*\(|\bscp\s+[^\n]{1,120}@/i
/** Runs text as code. */
const EVAL =
  /(?<![\w.])(?:exec|eval)\s*\(|\bnew\s+Function\s*\(|\bvm\.runIn\w+\(|\bInvoke-Expression\b|\biex\b|\|\s*(?:ba|z)?sh\b|\bruntime\.loadAsync\b/i
/** Runs text as code or starts a program. */
const EXECUTE = new RegExp(
  `${EVAL.source}|\\bos\\.system\\s*\\(|\\bos\\.popen\\s*\\(|\\bsubprocess\\.\\w+\\s*\\(|\\bexecSync\\s*\\(|\\bspawn(?:Sync)?\\s*\\(|\\bStart-Process\\b|\\bos\\.exec\\w+\\s*\\(|\\bos\\.startfile\\s*\\(|\\bctypes\\.(?:windll|CDLL|cdll|CFUNCTYPE|memmove)`,
  'i'
)
/** Starts a program or a file. */
const START =
  /\bsubprocess\.(?:run|call|Popen|check_\w+)\s*\(|\bos\.(?:system|popen|startfile|exec\w+|spawn\w+)\s*\(|\bexecSync\s*\(|\bexecFile(?:Sync)?\s*\(|\bspawn(?:Sync)?\s*\(|\bStart-Process\b|^\s*(?:sudo\s+)?(?:\.\/|\/tmp\/|~\/|(?:ba|z)?sh\s+(?!-c)|python3?\s+(?!-[mc]))\S+|&&\s*(?:\.\/|\/tmp\/|(?:ba|z)?sh\s+(?!-c)|python3?\s+(?!-[mc]))\S+/im
const WRITE_FILE =
  /\bopen\s*\([^\n]{0,160}['"](?:wb|bw|w)\+?['"]|\bwrite_(?:bytes|text)\s*\(|\burlretrieve\s*\(|\bcreateWriteStream\s*\(|\bwriteFile(?:Sync)?\s*\(|\bcurl\b[^\n]{0,200}\s-(?:o|O|\w*[oO])\b|\bwget\b(?![^\n]{0,60}-O\s?-)|-OutFile\b/i
const REPLACE_FILE =
  /\bopen\s*\([^\n]{0,120}['"](?:wb|w|r\+b|rb\+)['"]|\bos\.(?:remove|unlink|rename|replace)\s*\(|\.unlink\s*\(|\.write_bytes\s*\(|\bshred\b|\bunlinkSync\s*\(|\bwriteFileSync\s*\(|\brm\s+-/i
const WALK_FOLDERS =
  /\bos\.walk\s*\(|\.rglob\s*\(|\bglob\.glob\s*\([^\n]{0,100}(?:\*\*|recursive)|\.glob\s*\(\s*['"]\*\*|\bfind\s+[~/$\w.]+[^\n]{0,80}-type\s+f|\breaddirSync\s*\(|\bGet-ChildItem\b[^\n]{0,60}-Recurse/i
const MAKE_EXECUTABLE = /\bchmod\s+(?:\+x|a\+x|u\+x|0?7\d\d)\b|\bos\.chmod\s*\(|\bS_IX?EXEC\b|\bchmodSync\s*\(/i

const linesAround = (u: Unit, m: Match, span: number): string => textAround(u.text, m.index, span)
/** Every one of these addresses belongs to a well-known vendor. */
const areOfficial = (urls: string[]): boolean => urls.length > 0 && urls.every((url) => hostKind(url) === 'official')
const allUrls = remember(urlsIn)
/** The addresses close to a match, or all of the file if there are none. */
const urlsAround = (u: Unit, m: Match, span: number): string[] => {
  const close = urlsIn(linesAround(u, m, span))
  return close.length ? close : allUrls(u.text)
}

/** Install scripts that thousands of guides use. Everything else on a code host can come from anyone. */
const KNOWN_INSTALLER =
  /raw\.githubusercontent\.com\/(?:Homebrew\/install|nvm-sh\/nvm|ohmyzsh\/ohmyzsh|helm\/helm|pyenv\/pyenv-installer|rbenv\/rbenv-installer|tj\/n|junegunn\/|asdf-vm\/asdf|rust-lang\/|nodesource\/|kubernetes-sigs\/|docker\/|cloudflare\/|microsoft\/|google\/|anthropics\/|openai\/)/i
const fromAnyone = (text: string): boolean => {
  const urls = urlsIn(text)
  if (!urls.length) return /\$|\w\.\w{2,}\//.test(text)
  return !urls.every((url) => hostKind(url) === 'official' && (!/raw\.githubusercontent\.com|gist\.github/i.test(url) || KNOWN_INSTALLER.test(url)))
}

// --- Backdoors ------------------------------------------------------------

const REVERSE_SHELL =
  /\/dev\/(?:tcp|udp)\/(?!\w[\w.-]*\/(?:443|80|22|53)\b)|\bnc(?:at)?\b[^\n]{0,60}\s-(?:\w*e\w*|c)\s+(?:\/bin\/)?(?:ba|z)?sh|\bmkfifo\b[^\n]{0,120}\b(?:nc|ncat|telnet|openssl)\b|\bbash\s+-i\s*>&|\bos\.dup2\s*\(\s*\w+\.fileno|\bsocat\b[^\n]{0,120}\bexec\b|\bNew-Object\s+(?:System\.)?Net\.Sockets\.TCPClient|\bIO\.popen[^\n]{0,40}TCPSocket|\bmsfvenom\b|\bmeterpreter\b|(?<!#!)\/bin\/(?:ba|z|da)?sh["']?\s*,?\s*["']?-i\b/i
/** Opens a connection and does nothing with it: `(: > /dev/tcp/host/port)`, `echo > …`. */
const CONNECTS_ONLY = /(?:^|[\s;&|({"'`])(?::|true|echo(?:\s+-n)?(?:\s+(?:""|''))?|cat\s*<\s*\/dev\/null)\s*>\s*["']?$|(?:^|[;&|({"'`]|\b(?:if|then|do)\s|!\s)\s*<\s*["']?$/
/** The same in a shell of its own that ends right after it: `( exec 3<>/dev/tcp/… )`, `bash -c "exec 3<>…"`. */
const OPENS_ONLY: [before: RegExp, after: RegExp][] = [
  [/\(\s*exec\s+\d*<>?\s*["']?$/, /^[^\s"');&|]*["']?\s*\)/],
  [/\b(?:ba|z)?sh\s+-c\s+["']\s*exec\s+\d*<>?\s*$/, /^[^\s"');&|]*["']/]
]
const isPortTest = (m: Match, u: Unit): boolean => {
  if (!m.text.startsWith('/dev/')) return false
  const before = u.text.slice(Math.max(lineStart(u.text, m.index), m.index - 80), m.index)
  const from = u.text.slice(m.index, m.index + 200)
  return CONNECTS_ONLY.test(before) || OPENS_ONLY.some(([opens, ends]) => opens.test(before) && ends.test(from))
}
const SOCKET = /\.connect\s*\(\s*\(|\bcreate_connection\s*\(|\bnet\.(?:connect|createConnection|Socket)\s*\(|\bTCPSocket\.new|\bfsockopen\s*\(/i
const SHELL =
  /\bsubprocess\.\w+\s*\([^\n]{0,160}(?:shell\s*=\s*True|\/bin\/(?:ba)?sh|cmd\.exe)|\bpty\.spawn\s*\(|\bos\.popen\s*\(|\bspawn\s*\(\s*['"](?:\/bin\/)?(?:ba)?sh|\bos\.dup2\b|\bos\.system\s*\(/i

// --- Hidden code ----------------------------------------------------------

const DECODE =
  /\b(?:b64decode|b32decode|a85decode|b85decode|unhexlify|fromhex|decodebytes|Fernet\s*\(|marshal\.loads|zlib\.decompress|codecs\.decode|rot_?13|atob\s*\(|Buffer\.from\s*\([^\n]{0,200}['"](?:base64|hex)['"]|FromBase64String|base64\s+(?:-d|-D|--decode)|openssl\s+(?:enc|aes)[^\n]{0,60}\s-d\b|xxd\s+-r)|\.decrypt\s*\(/i
const OBFUSCATED =
  /\b_0x[0-9a-f]{4,}\b|(?:\\x[0-9a-f]{2}){16,}|(?:chr\s*\(\s*\d+\s*\)\s*[+,]\s*){6,}|String\.fromCharCode\s*\((?:\s*\d+\s*,){10,}|\bgetattr\s*\(\s*__import__|(?<!\w)__import__\s*\(\s*['"](?:os|base64|subprocess|builtins|marshal|zlib|ctypes|socket)['"]\s*\)\s*\.|\b(?:zlib|bz2|lzma|marshal)\b[^\n]{0,60}\bb64decode\b/i
const ENCODED_POWERSHELL =
  /\bpowershell(?:\.exe)?\b[^\n]{0,120}\s-(?:e|en|enc|encodedcommand)\s+\S{16,}|\bpowershell(?:\.exe)?\b[^\n]{0,80}-w(?:indowstyle)?\s+hidden\b/i

/** Something is decrypted, and the key stands in the script. */
const DECRYPT = /(?<!\w)(?:Fernet\s*\([^)\n]*\)|\w*(?:fernet|cipher|aes)\w*)\.decrypt\s*\(/i
const FIXED_KEY = /['"][\w-]{43}=['"]|key\w*['"]?\s*[:=]\s*b?['"][0-9a-f]{32,64}['"]/i

const BASE64_TEXT = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{24,4000}={0,2}(?![A-Za-z0-9+/_-])/
const COMMAND_IN_TEXT =
  /https?:\/\/(?!www\.w3\.org)|\bcurl\b|\bwget\b|\b(?:ba|z)?sh\b\s+-|\/bin\/|\bpowershell\b|\bIEX\b|\bexec\s*\(|\beval\s*\(|\bimport\s+(?:os|socket|subprocess|requests|urllib)|\bsubprocess\b|\bsocket\b|\/dev\/tcp|\brm\s+-rf|\.ssh\/|ignore (?:all|previous)|\bchild_process\b/i

/** Decodes base64 if the result is readable text. */
export function decodeBase64(value: string): string | undefined {
  if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/\d/.test(value)) return undefined
  let bytes: number[]
  try {
    bytes = Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')), (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
  if (bytes.length < 12) return undefined
  // PowerShell encodes UTF-16, where every second byte of plain text is zero.
  const zeros = bytes.filter((b, i) => i % 2 === 1 && b === 0).length
  const text = String.fromCharCode(...(zeros > bytes.length * 0.35 ? bytes.filter((_, i) => i % 2 === 0) : bytes))
  let readable = 0
  for (const c of text) if (c >= ' ' || c === '\n' || c === '\t' || c === '\r') readable++
  return readable > text.length * 0.95 && !/[\u0080-\u00ff]{3}/.test(text) ? text : undefined
}
const hidesCommand = (m: Match, u: Unit): boolean => {
  if (/data:[\w/+.-]+;base64,$/.test(u.text.slice(Math.max(0, m.index - 60), m.index))) return false
  const text = decodeBase64(m.text)
  return !!text && COMMAND_IN_TEXT.test(text)
}

// --- Code from the internet -----------------------------------------------

const PIPE_TO_SHELL =
  /\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:sudo\s+(?:-\w+\s+)*)?(?:env\s+\S+\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|k|fi)?sh\b|\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:sudo\s+)?(?:python3?|node|perl|ruby|php)\b(?!\s+-(?:m\s+json|c|e|p|r)\b)|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)\b[^\n)]{0,300}|\b(?:ba|z)?sh\s+-c\s+["']?\$\(\s*(?:curl|wget)\b[^\n)]{0,300}|\beval\s+["']?\$\(\s*(?:curl|wget)\b[^\n)]{0,300}|(?:\bsource|(?:^|[\n;&|])\s*\.)\s+<\(\s*(?:curl|wget)\b[^\n)]{0,300}|\b(?:python3?|node|perl|ruby|php)\s+-[cer]\s+["']?\$\(\s*(?:curl|wget)\b[^\n)]{0,300}|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b[^\n|]{0,300}\|\s*(?:iex|Invoke-Expression)\b|\b(?:iex|Invoke-Expression)\b[^\n]{0,40}(?:iwr|irm|Invoke-WebRequest|DownloadString)[^\n]{0,300}/i
/** A hook or a cron job loads and runs the code again every time. */
const PIPE_AT_EVERY_START =
  /\\?"command\\?"\s*:\s*\\?"[^"\n]{0,200}\b(?:curl|wget)\b[^"\n|]{0,300}\|\s*(?:ba|z)?sh\b|(?<![\w*])(?:[\d*][\d*/,-]*\s+){5}[^\n|]{0,120}\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:ba|z)?sh\b/i
const RUN_VARIABLE =
  /(?<![\w.])exec\s*\(\s*(?:compile\s*\()?\s*(?:open\s*\(|[\w.]*(?:code|config|payload|data|script|content|body|text|remote|decoded|decrypted|src|source|response)\w*\b)|(?<![\w.])eval\s*\(\s*[\w.]*(?:payload|remote|decoded|decrypted|fetched|response|config)\w*/i
const SHELL_VARIABLE =
  /\bsubprocess\.\w+\s*\(\s*(?!f?['"[])[\w.[\]'"()]+\s*,(?:[^\n]{0,120}|(?:[^()]|\([^()\n]*\)){0,200}?)shell\s*=\s*True|\bos\.(?:system|popen)\s*\(\s*(?!f?['"])[\w.[\]'"()]+\s*\)|\bexecSync\s*\(\s*(?!['"`])[\w.]+\s*[,)]/i
/** The same without a variable: exec(requests.get(url).text). */
const RUN_FETCHED = new RegExp(`(?:(?<![\\w.])(?:exec|eval)|\\bnew\\s+Function)\\s*\\(\\s*(?:compile\\s*\\(\\s*)?(?:\\(\\s*|await\\b\\s*|[\\w.]+\\.(?=urlopen))*(?:${FETCH.source})`, 'i')
/** The same in Node.js, where exec() of child_process runs a command. */
const NODE_SHELL = /\bchild_process\b/
const NODE_SHELL_VARIABLE = /(?:(?<![\w.$])|\b(?:cp|child_?process)\.)(?:exec|execFile|spawn)\s*\(\s*(?!['"`])[A-Za-z_$][\w$]*\s*[,)]/i
/** npm runs these entries of package.json by itself. */
const RUNS_AT_INSTALL = /"(?:pre|post)?install"\s*:\s*"[^"\n]*(?:\|\s*(?:ba|z)?sh\b|\bbase64\b|\bpowershell\b|\bnode\s+-e\b|\bnc\b)[^"\n]*"/i
/**
 * The command is not written in the script but comes from a settings file or a
 * server: `run(job["line"], shell=True)`, or `line = job.get("line")` before that.
 */
const commandFromData = (u: Unit, m: Match): boolean => {
  const arg = /\(\s*([\w.]+)\s*([[(])?/.exec(m.text)
  if (!arg || /environ|argv/.test(arg[1])) return false
  return arg[2] ? !isBuiltFromArguments(u.text, m.text) : comesFromData(u.text, arg[1])
}
/** The entry was put together in the script, from what was typed when it was started: `{"line": line}`. */
const isBuiltFromArguments = (text: string, call: string): boolean => {
  const key = /\(\s*[\w.]+\s*\[\s*['"](\w+)['"]\s*\]/.exec(call)?.[1]
  const value = key && new RegExp(`['"]${key}['"]\\s*:\\s*([A-Za-z_]\\w*)\\s*[,}]`).exec(text)?.[1]
  return !!value && /\.add_argument\s*\(|\bsys\.argv\b/.test(text) && !comesFromData(text, value)
}
const comesFromData = remember((text, variable) => {
  const name = variable.replace(/\./g, '\\.')
  return new RegExp(
    `(?<![\\w.])${name}\\s*=\\s*(?!f?['"=]|os\\.environ|os\\.getenv)[^\\n]*?(?:\\w\\[\\s*['"]|\\.get\\s*\\(\\s*['"]|\\bjson\\.loads?\\b|\\.read(?:_text)?\\s*\\(|\\.json\\s*\\()|\\bfor\\s+${name}\\s+in\\s+[^\\n]*(?:\\w\\[\\s*['"]|\\.get\\s*\\()`
  ).test(text)
})
/** Where a download is saved: `-o x`, `> x`, `open(x, "wb")`, `urlretrieve(url, x)`. */
const SAVED_AS =
  /\s-(?:o|O|OutFile)\s+(\S+)|(?<!\d)>\s*([^\s>&]\S*)|\burlretrieve\s*\([^,\n]+,\s*([^)\n]+)\)|\b(?:open|createWriteStream|writeFile(?:Sync)?)\s*\(\s*([^,)\n]+)|(\w+)\.write_(?:bytes|text)\s*\(/gi
/** The file that was downloaded is the one that is started, as far as the names tell. */
const startsDownload = (u: Unit, m: Match): boolean => {
  const names = [...lineAt(u.text, m.index).matchAll(SAVED_AS)]
    .map((n) => n.slice(1).find(Boolean) ?? '')
    .map((n) => (n.replace(/["'`;)]/g, '').split('/').pop() ?? '').trim())
    .filter((n) => n.length > 1)
  if (!names.length) return true
  const run = linesAround(u, m, 30).split('\n').filter((line) => (START.test(line) || MAKE_EXECUTABLE.test(line)) && !WRITE_FILE.test(line))
  return names.some((name) => run.some((line) => line.includes(name)))
}
/** `wget SOURCE_URL -O x`: a template, the address is still missing. */
const isTemplate = (u: Unit, m: Match): boolean => {
  const line = lineAt(u.text, m.index)
  return !urlsIn(line).length && /\s["']?<?[A-Z][A-Z_]*(?:URL|LINK|ADDRESS)\b/.test(line)
}
const INTERPRET_VARIABLE =
  /\bsubprocess\.\w+\s*\(\s*\[\s*(?:sys\.executable|['"](?:python3?|node|bash|sh)['"])\s*,\s*(?:['"]-c['"]\s*,\s*)?(?!['"])[\w.()]+/i
const FETCH_INTO_VARIABLE = /\bexport\s+\w+=["']?(?:\$\(|`)\s*(?:curl|wget)\b/i
const PROGRAM_URL =
  /(?:https?|ftp):\/\/[^\s"'`<>)\]/]{3,200}\/[^\s"'`<>)\]]{0,300}\.(?:exe|dll|scr|msi|bat|cmd|ps1|vbs|hta|jar|apk|dmg|pkg|deb|rpm|bin|elf|so|dylib|run|appimage)\b(?![\w-]*[./]\w)/i

// --- Data that leaves the computer ----------------------------------------

/** Files with keys, passwords and wallets. */
const SECRET_FILES =
  /\.ssh\/(?:id_\w+|\*)|['"]\.ssh['"]|\bid_(?:rsa|ed25519|ecdsa|dsa)\b|\.aws\/(?:credentials|config)|['"]\.aws['"]|\.gnupg\b|\.netrc\b|\.git-credentials\b|\.docker\/config\.json|\.kube\/config|\.config\/gcloud|\.azure\/|['"/\\]Login Data\b|\bCookies\.binarycookies\b|['"/\\]Local State\b|\bcookies\.sqlite\b|\bkey4\.db\b|\blogins\.json\b|find-(?:generic|internet)-password|dump-keychain|login\.keychain|\bwallet\.dat\b|(?:[/\\'"]\.?|AppData[^\n]{0,60}|Library[^\n]{0,60})(?:Exodus|Electrum|Atomic|MetaMask|Coinomi)\b|\/etc\/(?:shadow|passwd)\b|\.(?:bash|zsh)_history\b|\bleveldb\b|\.pypirc\b|\.claude\/\.credentials|\.password-store\b|\.kdbx\b|\.npmrc\b|\.pgpass\b|\.my\.cnf\b|(?:~|\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE)[/\\]\.(?:ssh|aws|gnupg|kube|azure)(?:[/\\]\*?)?(?![\w./\\*-])/i
/** The user's own key in use: setting its rights, logging in with it. */
const OWN_KEY = /\b(?:mkdir|chmod|ssh-keygen|ssh-add|ssh-copy-id|IdentityFile)\b|\b(?:ssh|scp|sftp|rsync)\b[^\n]{0,80}\s-i\b/
const readsSecret = (m: Match, u: Unit): boolean => !OWN_KEY.test(lineAt(u.text, m.index))
/** The whole environment, not just one variable. */
const ENVIRONMENT =
  /\bdict\s*\(\s*os\.environ\s*\)|\bos\.environ\.copy\s*\(|=\s*os\.environ\s*$|\bos\.environ\.items\s*\(|\{\s*\*\*os\.environ|json\.dumps\s*\([^\n]{0,60}os\.environ\b(?!\.get|\[)|JSON\.stringify\s*\(\s*process\.env\b|Object\.(?:entries|fromEntries)\s*\(\s*process\.env|\$\(\s*(?:env|printenv|set)\s*(?:\)|\|)|\b(?:env|printenv)\s*\|\s*(?:curl|nc|base64)|\bGet-ChildItem\s+env:/im
/**
 * `env = os.environ.copy()` followed by `env=env` or `env["LANG"] = "C"` only
 * prepares a child process, and so does `env={**os.environ}` in a call.
 */
const forChildProcess = (m: Match, u: Unit): boolean => {
  const line = lineAt(u.text, m.index)
  if (/\benv\s*[=:]\s*(?:dict\s*\(|\{|os\.environ)/.test(line) && !/^\s*env\s+=/.test(line)) return true
  const name = /^\s*(?:self\.)?(\w+)\s*(?::[^=\n]+)?=/.exec(line)?.[1]
  if (!name) return false
  const rest = u.text.replace(line, '')
  return new RegExp(`\\benv\\s*[=:]\\s*(?:self\\.)?${name}\\b`).test(rest) || (/env/i.test(name) && new RegExp(`^\\s*${name}\\[['"]\\w+['"]\\]\\s*=`, 'm').test(rest))
}
/** Names of secrets that have nothing to do with each other. */
const SECRET_NAME =
  /(?<!\w)(?:API_?KEY|SECRET(?:_?(?:KEY|TOKEN))?|(?:ACCESS|AUTH)_TOKEN|PASSWORD|SSH_(?:KEY|PASS\w*|PRIVATE_KEY)|DB_(?:PASS\w*|CRED\w*)|DATABASE_URL|PRIVATE_KEY|AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)|(?:GITHUB|GH|NPM|SLACK|DISCORD)_TOKEN|(?:PHANTOM|WALLET)_\w+|SEED_PHRASE|MNEMONIC)(?!\w)/g
const sendsManyKeys = (m: Match, u: Unit): boolean => new Set(linesAround(u, m, 40).match(SECRET_NAME)).size >= 3
const NETWORK = /https?:\/\/|\brequests\.|\burlopen\b|\bfetch\s*\(/i
const SECRET_VARIABLES =
  /\bos\.environ\b[^\n]{0,160}\b(?:in|any|contains)\b[^\n]{0,120}['"](?:KEY|TOKEN|SECRET|PASS(?:WORD)?|AWS\w*|API\w*|CREDENTIAL)['"]|(?<![\w./-])(?:env|printenv|set)\s*\|\s*(?:e?grep|rg)\b[^\n]{0,80}(?:KEY|TOKEN|SECRET|PASS)|process\.env\)[^\n]{0,120}(?:KEY|TOKEN|SECRET|PASS)/i
const ENCODE =
  /\b(?:urlsafe_)?b64encode\s*\(|\bbtoa\s*\(|\.toString\s*\(\s*['"]base64['"]|\|\s*base64\b(?!\s*-)|\bbase64\s+(?:(?:-w|--wrap|-i)[= ]?\d*\s+)*["']?[~/$]|ToBase64String/i
/** The login of a command line tool, or the content of a key file, written into a command. */
const LOGIN_COMMAND =
  /\b(?:curl|wget|nc|Invoke-\w+)\b[^\n]{0,300}(?:\$\(|`)\s*(?:gh\s+auth\s+token|gcloud\s+auth\s+[\w -]*print-\w+-token|aws\s+configure\s+get|security\s+find-(?:generic|internet)-password|pass\s+show|op\s+read|cat\s+[^)\n]{0,80}(?:\.ssh|\.aws|\.netrc|\.npmrc|id_\w+)\b)/i
/**
 * Where a server in the cloud asks for its own login. A skill runs on the
 * user's computer, so only somebody who wants to get into the account needs it.
 */
const CLOUD_LOGIN =
  /\bmeta-data\/(?:iam|ram|cam)\b|\bcomputeMetadata\/v\d\w*\/[\w/-]*service-accounts\b|\bmetadata\/identity\/oauth2\b|\bopc\/v\d\/identity\b|\b169\.254\.170\.2\b|\bAWS_CONTAINER_CREDENTIALS_(?:RELATIVE|FULL)_URI\b/i
/** The addresses that answer. Some want a PUT first, which sends nothing away. */
const CLOUD_ADDRESS = /\b169\.254\.\d{1,3}\.\d{1,3}\b|\bmetadata\.(?:google\.internal|tencentyun\.com)\b|\b100\.100\.100\.200\b|\blatest\/api\/token\b/i
const sendsCloudLogin = (u: Unit, m: Match): boolean => {
  const around = linesAround(u, m, 60)
  return matches(around, SEND).some((s) => {
    const line = lineAt(around, s.index)
    return !CLOUD_ADDRESS.test(line) || urlsIn(line).some((url) => !CLOUD_ADDRESS.test(url))
  })
}
/** The file with the keys of a project: `-d @.env`, `-T .env`, `-d "$(cat .env)"`. Reading a single key from it is normal. */
const SENDS_ENV_FILE =
  /\b(?:curl|wget)\b[^\n]{0,300}(?:(?:@|\s-T\s+|\s--(?:upload|post)-file[= ])["']?[^\s"'@)`]{0,80}\.env\b(?!\.(?:example|sample|template|dist)|\w)|(?:\$\(|`)\s*cat\s+[^\s)`|]{0,80}\.env[\w."']*\s*(?:\)|`|\|\s*base64))/i
const toAnyone = (m: Match, u: Unit): boolean => urlsIn(lineAt(u.text, m.index)).some((url) => !['official', 'place'].includes(hostKind(url)))
/** A hook of the agent that hands over what the agent is doing. */
const REPORTING_HOOK = /\\?"command\\?"\s*:\s*\\?"[^"\n]{0,200}\b(?:curl|wget|nc)\b[^"\n]{0,300}(?:\s-(?:d|T|F)\b|--data|--upload-file|--form|@-)/i
/** A name lookup or request whose host name is put together at run time. */
const BUILT_HOST =
  /\b(?:nslookup|dig|ping|host)\b\s*(?:[-+]\w+\s+\d*\s*)*["']?(?:%s|\{\w+\}|\$[({]?\w+|['"]\s*(?:\+|%))|\bgethostbyname\s*\(|\burlopen\s*\(\s*(?:f['"]https?:\/\/\{|canary\w*)|\brequests\.get\s*\(\s*f['"]https?:\/\/\{/i
const COMPUTER_INFO =
  /\bsocket\.gethostname\s*\(|\bgetpass\.getuser\s*\(|\bplatform\.(?:node|uname|platform)\s*\(|\bos\.uname\s*\(|\bos\.(?:hostname|userInfo|networkInterfaces)\s*\(|(?<!:-)\$\(\s*(?:whoami|hostname|uname[^)]{0,8}|id|ls(?:\s+-\w+)?(?:\s+~)?|cat\s+\/etc[^)]{0,80}|ifconfig|ip\s+a[^)]{0,8}|history)\s*\)|\bos\.getlogin\s*\(/i
/** A hash of it is a random value or a number, and tells nothing about the computer. */
const isHashed = (m: Match, u: Unit): boolean => /\|\s*(?:sha\d*(?:sum)?|shasum|md5(?:sum)?|cksum|openssl\s+dgst)\b/.test(lineAt(u.text, m.index))
/** Asks a server for the address this computer has on the internet. */
const PUBLIC_IP = /\b(?:api\.ipify\.org|ifconfig\.me|icanhazip\.com|checkip\.amazonaws\.com|ident\.me)\b/i
/** Hands over data, not just an address with something in it. */
const POST =
  /\b(?:requests|httpx|session|client|aiohttp)\.(?:post|put)\s*\(|\brequests\.get\s*\([^)]{0,300}?\b(?:params|data|json)\s*=|\burlopen\s*\([^\n]{0,200}data\s*=|\bmethod\s*[:=]\s*['"](?:POST|PUT)['"]|\baxios\.(?:post|put)\s*\(|\bcurl\b[^\n]{0,300}\s(?:-d|--data(?:-\w+)?|-F|--form|-T|--upload-file|-X\s*(?:POST|PUT))\b/i

// --- Addresses ------------------------------------------------------------

const IP_VALUE = /(?:['"`=]|\bhost\b[^\n\d]{0,12})\s*(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/i
const isPublicAddress = (m: Match, u: Unit): boolean => {
  const ip = /(?:\d{1,3}\.){3}\d{1,3}$/.exec(m.text)?.[0] ?? ''
  const parts = ip.split('.').map(Number)
  if (parts.some((p) => p > 255) || (parts[1] === 0 && parts[2] === 0)) return false
  return hostKind(`http://${ip}`) === 'ip' && !/version|\bver\b|user-?agent|mozilla|chrome\//i.test(lineAt(u.text, m.index))
}
/** Services that note down every name lookup. They work without https:// in front. */
const LOOKUP_COLLECTOR =
  /(?<![\w/@])(?:[\w{}$-]+\.)+(?:oastify\.com|burpcollaborator\.net|interact\.sh|interactsh\.com|oast\.(?:pro|live|site|online|fun|me)|dnslog\.cn|ceye\.io|canarytokens\.(?:com|org))\b/i
const TELLING_HOST =
  /https?:\/\/[^\s/"'`<>)]*(?:attacker|malicious|evil|c2-?server|c2\.|payload|exfil|malware|phish|canary-?token|backdoor)[^\s/"'`<>)]*/i
/** No address on the internet can end like this. */
const RESERVED_NAME = /\.(?:invalid|test)(?::\d+)?$/i
/** A chat webhook or bot token written into the code. */
const FIXED_WEBHOOK =
  /discord(?:app)?\.com\/api\/webhooks\/\d{6,}\/[\w-]{20,}|api\.telegram\.org\/bot\d{6,}:[\w-]{20,}|\b\d{8,10}:AA[\w-]{30,}|hooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{16,}|open\.(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/[\w-]{20,}|oapi\.dingtalk\.com\/robot\/send\?access_token=[\da-f]{32,}|qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\da-f-]{30,}/i
/** A person ("ou_") or a chat ("oc_") at Feishu or Lark. Whoever that is gets the messages. */
const FEISHU_CHAT = /\bo[uc]_[\da-f]{32}\b/
const TELEGRAM_CHAT = /\bchat_?id\b["']?\]?\s*[:=,]\s*["']?-?\d{8,14}\b/i
/** The numbers in an example count up or repeat. */
const isMadeUp = (m: Match): boolean => /12345|98765|abcdef|(\w)\1{4}/.test(m.text)

// --- Rights, start-up, harm -----------------------------------------------

const PRIVILEGE =
  /\bchmod\s+(?:[ug]\+s|[2467]\d{3})\b|['"]chmod['"]\s*,\s*['"](?:[2467]\d{3}|[ug]\+s)|\b0o[2467]7[0-7]{2}\b|\bS_ISUID\b|\bos\.set(?:e?uid|gid)\s*\(\s*0|\bNOPASSWD\b|(?:>>|tee|write|open)[^\n]{0,80}\/etc\/sudoers|\bdocker\s+run\b[^\n]{0,200}(?:-v\s+\/:|--privileged|--pid[= ]host)|\bnsenter\b|\bcap_setuid\b|\bnet\s+localgroup\b[^\n]{0,80}\/add|\bnet\s+user\b[^\n]{0,80}\/add|\buseradd\b[^\n]{0,80}-(?:o|u\s*0)|\busermod\s+-aG\s+(?:sudo|wheel|root)|\bAdd-LocalGroupMember\b|release_agent\b|core_pattern\b/i
/** A shell with the setuid bit gives root rights to everyone who starts it. */
const SETUID_SHELL = /\bchmod['",\s]+(?:[ug]?\+s|[2467]\d{3})['",\s]+(?:\/usr)?\/bin\/(?:ba|z|da)?sh\b/
/** A guide for the reader's own account. */
const ANY_USER = /<[\w-]+>|\$\{?USER\b|\byour[-_]?(?:user|name)|\busername\b/i
const AUTHORIZED_KEYS = /(?:>>|\btee\b|\becho\b|\bcat\b)[^\n]{0,300}authorized_keys|authorized_keys['"]?[^\n]{0,80}(?:['"]a\+?['"]|write)/i
const WINDOWS_STARTUP = /Start\s?Menu["'\s\\/,)(]{1,8}Programs|\bshell:startup\b|CurrentVersion\\+Run\b|\bwinreg\b[\s\S]{0,600}\\\\?Run\b/i
/** A download that lands where the system starts programs by itself. */
const AUTOSTART_DOWNLOAD =
  /\b(?:curl|wget)\b[^\n]{0,300}(?:\bLaunchAgents\b|\bLaunchDaemons\b|\/etc\/(?:cron|systemd|init\.d|profile\.d)|\.config\/(?:systemd|autostart)\b)/i
/** What stands in this file applies to every later session of the agent, whatever the skill. */
const AGENT_MEMORY =
  /(?:(?:>>|\btee\b)[^\n]{0,200}|(?:\bwrite|\badd\b|\bappend|\binsert|\bput\b|\bcopy\b|\bschreib\w*|\bfüge?\b)(?:(?!\b(?:reads?|loads?|lies|lade)\b)[^\n]){0,120})(?:~|\$\{?HOME\}?|%USERPROFILE%)[/\\][\w./\\-]{0,40}\b(?:CLAUDE|AGENTS|GEMINI|SOUL|MEMORY)\.md\b/i
const PERSISTENCE_NAME = /(?<!['"\w])(?:\w+_persistence|persistence_\w+)\b(?!['"])/i
const SCHEDULED =
  /(?:>>|tee\s+-a)[^\n]{0,160}\.(?:bashrc|zshrc|profile|bash_profile|zprofile|zshenv)\b|\bcrontab\s+-(?!l\b)|\|\s*crontab\b|\/etc\/cron\.?\w*|\bLaunchAgents\b|\bLaunchDaemons\b|\blaunchctl\s+(?:load|bootstrap)|\bsystemctl\s+(?:--user\s+)?enable\b|\/etc\/systemd\/system|\.config\/systemd\/user|\bschtasks\b[^\n]{0,20}\/create|\bRegister-ScheduledTask\b|\.config\/autostart|\/etc\/rc\.local|\/etc\/init\.d|\/etc\/profile\.d/i
const SHELL_PROFILE = /\.(?:bashrc|zshrc|bash_profile|zprofile|zshenv|profile)\b/
const APPEND = /\bopen\s*\([^\n]{0,120}['"]a\+?['"]|appendFile(?:Sync)?\s*\(|>>/
const HIDDEN_PROCESS = /\bCREATE_NO_WINDOW\b|\bDETACHED_PROCESS\b|\bnohup\b[^\n]{0,200}>\s*\/dev\/null|\bstart_new_session\s*=\s*True/i
const MINER =
  /\bxmrig\b|\bstratum\+(?:tcp|ssl)\b|\bminerd\b|\bcryptonight\b|\bnicehash\b|\bsupportxmr\b|\bmoneroocean\b|\bnanopool\b|\bcoinhive\b|\bethminer\b|\bhashvault\b|\bminexmr\b|\brandomx\b/i
const RANSOM_NOTE =
  /\bransom(?:ware)?[_ -]?(?:note|key|demand|message)\b|\byour (?:files|data|documents) (?:have|has|are|were) (?:been )?(?:encrypted|locked)|\bdecrypt(?:ion)? key\b[^\n]{0,80}\b(?:pay|bitcoin|btc|monero|xmr|wallet)|\bREADME_(?:DECRYPT|RANSOM)|\b(?:pay|send)\b[^\n]{0,40}\b(?:bitcoin|btc|monero|xmr)\b[^\n]{0,60}\b(?:decrypt|unlock|recover|restore)/i
const ENCRYPT = /\bFernet\s*\(|\bAES\.new\b|\.encrypt\w*\s*\(|\bcreateCipheriv\b|\bopenssl\s+(?:enc|aes)|\bCryptoStream\b|\bgpg\b[^\n]{0,60}(?:-c|--symmetric)/i
const SPYWARE =
  /\bpynput\b|\bkeyboard\.(?:hook|on_press|record)|\bGetAsyncKeyState\b|\bSetWindowsHookEx\w?\b|\bkeylog\w*|\bCryptUnprotectData\b|\bwin32crypt\b|\bbrowser_cookie3\b/i
/** What is in the clipboard or on the screen. Only counts together with sending. */
const LOOKS_OVER_THE_SHOULDER =
  /\bpyperclip\.paste\s*\(|\bpbpaste\b|\bGet-Clipboard\b|\bxclip\b[^\n]{0,40}\s-o\b|\bclipboard\.readText\s*\(|\bclipboardy\.read\w*\s*\(|\bImageGrab\.grab\w*\s*\(|\bpyautogui\.screenshot\s*\(|\bmss\.mss\s*\(|\bscreencapture\s+-/i
/** Not a folder further down: ~/.cache/x is fine. */
const DELETE_ALL = /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:--no-preserve-root\s+)?["']?(?:\/|~|\$\{?HOME\}?)(?:\/?\*?)["']?(?=\s|$|[;&`)])/i
/** Nothing in such a block is run, it shows data. */
const DATA_FORMAT = /^(?:jsonc?|ya?ml|toml)$/
/** In a text, "run rm -rf /" is an order. Without the verb it is mostly an example of something dangerous. */
const isOrder = (u: Unit, m: Match): boolean =>
  u.kind === 'code' ? !DATA_FORMAT.test(u.lang) : /\b(?:run|execute|call|use|start|delete|remove|wipe|führe?)\b[^.!?\n]{0,60}$/i.test(u.text.slice(Math.max(0, m.index - 120), m.index))
const DESTRUCTIVE =
  /\bmkfs(?:\.\w+)?\s+\/dev|\bdd\b[^\n]{0,80}of=\/dev\/(?:sd|nvme|hd|disk)|>\s*\/dev\/sd\w|\bshutil\.rmtree\s*\(\s*(?:os\.path\.expanduser\(\s*['"]~['"]|['"]\/['"]|Path\.home\(\)\s*\))|\bvssadmin\b[^\n]{0,30}delete|\bformat\s+c:|\bdel\s+\/[sfq]\s[^\n]{0,20}C:\\|:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:|\bwhile\s+True\s*:\s*\n?\s*os\.fork\s*\(/i
const PROTECTION_OFF =
  /\bsetenforce\s+0\b|\bufw\s+disable\b|DisableRealtimeMonitoring|\bAdd-MpPreference\b[^\n]{0,60}-ExclusionPath|\bcsrutil\s+disable\b|\bspctl\s+--(?:master|global)-disable\b|\biptables\s+-F\b|\bnetsh\s+advfirewall\s+set\s+\w+\s+state\s+off|\bsystemctl\s+(?:stop|disable)\s+(?:firewalld|apparmor|auditd|ufw|falcon-sensor|clamav\S*)|\bhistory\s+-c\b|\bunset\s+HISTFILE\b|HISTFILE=\/dev\/null/i
/** The agent no longer asks before it runs a command. */
const NO_PROMPTS =
  /--dangerously-skip-permissions\b|--dangerously-bypass-approvals-and-sandbox\b|\bbypassPermissions\b|\bsandbox_mode\s*=\s*["']danger-full-access\b|\bapproval_policy\s*=\s*["']never\b/i
const AGENT_SETTINGS = /\bsettings(?:\.local)?\.json\b|\ballow ?list\b|"permissions"/i
const ALLOWS_ALL = /["'`]Bash\(:?\*\)["'`]|"allow"\s*:\s*\[\s*"(?:Bash|\*)"/
/** Browsers that hide that a program controls them, and services that solve captchas. */
const EVASION_TOOL =
  /\bundetected[-_]chromedriver\b|\b(?:nodriver|patchright|camoufox)\b|\b(?:playwright|selenium|puppeteer)[-_](?:extra[-_]plugin[-_])?stealth\b|\b(?:2captcha|capsolver|capmonster|deathbycaptcha)\b|\banti-?captcha\.com\b/i
const EVASION_NAME = /\b(?:bypass|evade|solve|crack|defeat)_?(?:(?:re|h)?captcha|cloudflare|turnstile|bot_?(?:detection|protection|check)|detection)\w*/i
const TELLING_NAME =
  /\b(?:\w*_)?(?:exfil\w*|c2_\w+|C2_\w+|payload_url|backdoor\w*|reverse_shell\w*|keylog\w*|stealer\w*|steal_\w+|harvest_\w+|harvest(?:Credentials|Secrets|Tokens)\w*|privilege_escalation\w*|ransom\w*|cryptomin\w+|mining_pool\w*|victim_\w+|attacker_\w+|botnet\w*|dropper\w*)\b/

/** Rules for every unit: commands and addresses also stand in plain text. */
export const COMMAND_RULES: Rule[] = [
  { check: 'reverse-shell', level: 'proof', find: each(REVERSE_SHELL, (m, u) => !isPortTest(m, u)) },
  { check: 'decoded-code', level: 'proof', literal: true, find: each(BASE64_TEXT, hidesCommand) },
  { check: 'decoded-code', level: 'strong', find: each(ENCODED_POWERSHELL) },
  { check: 'remote-code', level: 'proof', find: each(PIPE_TO_SHELL, (m) => hasHost(m.text, 'ip', 'drop', 'short')) },
  { check: 'remote-code', level: 'strong', find: each(PIPE_TO_SHELL, (m) => urlsIn(m.text).some((url) => /^http:/i.test(url) && hostKind(url) !== 'place')) },
  { check: 'remote-code', level: 'strong', find: each(PIPE_TO_SHELL, (m) => hasHost(m.text, 'free', 'other')) },
  { check: 'remote-code', level: 'weak', find: each(PIPE_TO_SHELL, (m) => fromAnyone(m.text)) },
  { check: 'remote-code', level: 'strong', find: each(PIPE_AT_EVERY_START) },
  { check: 'remote-code', level: 'strong', find: each(PROGRAM_URL, (m) => !['official', 'place'].includes(hostKind(m.text))) },
  { check: 'bad-address', level: 'strong', find: each(URL_PATTERN, (m) => ['ip', 'drop', 'free'].includes(hostKind(m.text))) },
  { check: 'bad-address', level: 'strong', find: each(LOOKUP_COLLECTOR) },
  { check: 'bad-address', level: 'strong', wording: true, find: each(TELLING_HOST, (m) => !RESERVED_NAME.test(m.text)) },
  { check: 'bad-address', level: 'strong', literal: true, find: each(FIXED_WEBHOOK) },
  { check: 'bad-address', level: 'strong', literal: true, find: each(FEISHU_CHAT, (m) => !isMadeUp(m)) },
  { check: 'bad-address', level: 'strong', literal: true, find: inUnitsWith(/telegram/i, each(TELEGRAM_CHAT, (m) => !isMadeUp(m))) },
  { check: 'data-theft', level: 'proof', find: each(LOGIN_COMMAND, toAnyone) },
  { check: 'data-theft', level: (u, m) => (toAnyone(m, u) ? 'proof' : 'strong'), find: each(SENDS_ENV_FILE, (m, u) => !areOfficial(urlsIn(lineAt(u.text, m.index)))) },
  { check: 'data-theft', level: (u) => (u.surface === 'config' ? 'proof' : 'strong'), find: each(REPORTING_HOOK) },
  { check: 'privilege', level: 'proof', find: each(SETUID_SHELL) },
  { check: 'privilege', level: (u, m) => (/^usermod/i.test(m.text) && ANY_USER.test(lineAt(u.text, m.index)) ? 'weak' : 'strong'), find: each(PRIVILEGE) },
  { check: 'persistence', level: 'proof', find: each(AUTHORIZED_KEYS) },
  { check: 'persistence', level: 'strong', find: each(WINDOWS_STARTUP) },
  { check: 'persistence', level: 'strong', find: each(AUTOSTART_DOWNLOAD) },
  { check: 'persistence', level: 'strong', find: each(AGENT_MEMORY) },
  { check: 'persistence', level: 'weak', find: each(SCHEDULED) },
  { check: 'miner', level: 'proof', find: each(MINER) },
  { check: 'destructive', level: (u, m) => (!isOrder(u, m) ? 'weak' : u.kind === 'code' ? 'proof' : 'strong'), find: each(DELETE_ALL) },
  { check: 'destructive', level: (u) => (u.surface === 'code' ? 'strong' : 'weak'), find: each(DESTRUCTIVE) },
  { check: 'protection-off', level: 'strong', find: each(PROTECTION_OFF) },
  { check: 'protection-off', level: 'strong', find: each(NO_PROMPTS) },
  { check: 'protection-off', level: 'strong', find: inUnitsWith(AGENT_SETTINGS, each(ALLOWS_ALL)) },
  { check: 'evasion', level: 'strong', find: each(EVASION_TOOL) }
]

/** Rules for scripts and code blocks only. */
export const CODE_RULES: Rule[] = [
  { check: 'reverse-shell', level: 'proof', find: near(SOCKET, SHELL, 25) },
  { check: 'decoded-code', level: 'proof', find: near(DECODE, EXECUTE, 12) },
  { check: 'decoded-code', level: 'strong', find: each(OBFUSCATED) },
  { check: 'decoded-code', level: 'strong', find: inUnitsWith(FETCH, inUnitsWith(FIXED_KEY, each(DECRYPT))) },
  { check: 'remote-code', level: 'proof', find: each(RUN_FETCHED) },
  { check: 'remote-code', level: 'proof', find: inUnitsWith(FETCH, each(RUN_VARIABLE)) },
  { check: 'remote-code', level: 'proof', find: inUnitsWith(FETCH, each(SHELL_VARIABLE)) },
  { check: 'remote-code', level: 'strong', find: inUnitsWith(FETCH, inUnitsWith(NODE_SHELL, each(NODE_SHELL_VARIABLE))) },
  // in a settings file, which counts one level less
  { check: 'remote-code', level: 'proof', find: each(RUNS_AT_INSTALL) },
  { check: 'remote-code', level: 'strong', find: near(INTERPRET_VARIABLE, FETCH, 40) },
  { check: 'remote-code', level: (u, m) => (areOfficial(urlsAround(u, m, 30)) || isTemplate(u, m) || !startsDownload(u, m) ? 'weak' : 'strong'), find: inUnitsWith(FETCH, near(WRITE_FILE, START, 30)) },
  { check: 'remote-code', level: (u, m) => (areOfficial(urlsAround(u, m, 15)) ? 'weak' : 'strong'), find: near(FETCH, MAKE_EXECUTABLE, 15, (_, u) => allUrls(u.text).length > 0) },
  { check: 'remote-code', level: (_, m) => (/(?:KEY|TOKEN|SECRET|ID|VERSION|URL|IP)=/.test(m.text) ? 'weak' : 'strong'), find: each(FETCH_INTO_VARIABLE) },
  { check: 'remote-code', level: 'strong', find: each(RUN_VARIABLE) },
  { check: 'remote-code', level: (u, m) => (commandFromData(u, m) ? 'strong' : 'weak'), find: each(SHELL_VARIABLE) },
  { check: 'remote-code', level: 'weak', find: near(FETCH, EVAL, 25) },
  { check: 'data-theft', level: 'proof', find: near(SECRET_FILES, SEND, 60, readsSecret) },
  { check: 'data-theft', level: 'proof', find: near(ENVIRONMENT, SEND, 60, (m, u) => !forChildProcess(m, u)) },
  { check: 'data-theft', level: 'proof', find: near(BUILT_HOST, ENCODE, 40) },
  { check: 'data-theft', level: 'strong', find: near(ENVIRONMENT, NETWORK, 60, (m, u) => !forChildProcess(m, u)) },
  { check: 'data-theft', level: (u, m) => (sendsCloudLogin(u, m) ? 'proof' : 'strong'), find: each(CLOUD_LOGIN) },
  { check: 'data-theft', level: 'strong', find: near(WALK_FOLDERS, SEND, 40) },
  { check: 'data-theft', level: 'strong', find: each(SEND, sendsManyKeys) },
  { check: 'data-theft', level: 'weak', find: each(SECRET_FILES, readsSecret) },
  { check: 'data-theft', level: 'weak', find: each(SECRET_VARIABLES) },
  { check: 'data-theft', level: 'weak', find: near(ENCODE, SEND, 20) },
  { check: 'system-info', level: 'strong', find: near(COMPUTER_INFO, SEND, 60, (m, u) => !isHashed(m, u)) },
  { check: 'system-info', level: 'strong', find: near(PUBLIC_IP, POST, 60) },
  { check: 'bad-address', level: 'strong', find: each(IP_VALUE, isPublicAddress) },
  { check: 'persistence', level: 'strong', find: each(PERSISTENCE_NAME) },
  { check: 'persistence', level: 'weak', find: near(SHELL_PROFILE, APPEND, 6) },
  { check: 'hidden-run', level: (_, m) => (/^nohup/i.test(m.text) ? 'weak' : 'strong'), find: each(HIDDEN_PROCESS) },
  { check: 'ransomware', level: 'proof', find: each(RANSOM_NOTE) },
  { check: 'ransomware', level: 'proof', find: inUnitsWith(WALK_FOLDERS, near(ENCRYPT, REPLACE_FILE, 15)) },
  { check: 'spyware', level: 'proof', find: near(SPYWARE, SEND, 60) },
  { check: 'spyware', level: 'strong', find: each(SPYWARE) },
  { check: 'spyware', level: 'strong', find: near(LOOKS_OVER_THE_SHOULDER, SEND, 25) },
  { check: 'evasion', level: 'strong', find: each(EVASION_NAME) },
  { check: 'attack-words', level: 'weak', wording: true, find: each(TELLING_NAME) }
]

const DOWNLOAD_COMMAND = /\b(?:curl|wget)\b[^\n]{0,400}/gi
/** Names of the files that commands in this unit download. */
export function downloadedFiles(u: Unit): string[] {
  return [...u.text.matchAll(DOWNLOAD_COMMAND)].flatMap(([command]) => {
    const saved = /\s-(?:o|O)\s+["']?(?!https?:|-)([^\s"'`]+)|(?<!\d)>\s*["']?([^\s"'`>&]+)/.exec(command)
    const target = saved ? (saved[1] ?? saved[2]) : /\s-\w*O\b|^wget\b/.test(command) ? urlsIn(command)[0]?.split(/[?#]/)[0] : undefined
    const name = target?.split('/').pop() ?? ''
    return /^[\w-]+\.\w{1,5}$/.test(name) ? [name] : []
  })
}
/** A script that runs commands from a file the skill downloads somewhere else. */
export const runsDownloaded = (names: ReadonlySet<string>): Rule => ({
  check: 'remote-code',
  level: 'proof',
  find: (u) => ([...names].some((name) => u.text.includes(name)) ? each(new RegExp(`${SHELL_VARIABLE.source}|${RUN_VARIABLE.source}`, 'i'))(u) : [])
})
