// Sorts internet addresses by what they say about a skill.

/**
 * - ip: a public IP address instead of a name
 * - drop: a service for collecting data, tunnels and throwaway file hosts
 * - free: free web hosting that anyone can use without a name
 * - short: a link shortener, the target is hidden
 * - official: well-known vendors and package registries
 * - place: examples, placeholders, this computer and private networks
 */
export type HostKind = 'ip' | 'drop' | 'free' | 'short' | 'official' | 'place' | 'other' | 'none'

const suffix = (...names: string[]): RegExp => new RegExp(`(?:^|\\.)(?:${names.map((n) => n.replace(/\./g, '\\.')).join('|')})$`)

const OFFICIAL = suffix(
  // only governments get names here
  'gov',
  // languages, runtimes and package managers
  'rustup.rs', 'rust-lang.org', 'golang.org', 'go.dev', 'python.org', 'nodejs.org', 'pypi.org', 'pypa.io', 'npmjs.org', 'npmjs.com',
  'astral.sh', 'bun.sh', 'bun.com', 'deno.land', 'deno.com', 'pnpm.io', 'python-poetry.org', 'sdkman.io', 'nodesource.com', 'volta.sh',
  'getcomposer.org', 'anaconda.com', 'conda.io', 'pixi.sh', 'prefix.dev', 'mamba.pm', 'dot.net', 'nixos.org', 'determinate.systems',
  'mise.run', 'mise.jdx.dev', 'jetify.com', 'scoop.sh', 'chocolatey.org', 'brew.sh', 'webi.sh', 'webinstall.dev', 'taskfile.dev', 'just.systems',
  // systems and platforms
  'llvm.org', 'docker.com', 'helm.sh', 'k3s.io', 'rke2.io', 'k8s.io', 'kubernetes.io', 'debian.org', 'ubuntu.com', 'apache.org', 'apple.com', 'mozilla.org',
  'microsoft.com', 'aka.ms', 'google.com', 'googleapis.com', 'amazonaws.com', 'nvidia.com', 'hashicorp.com', 'cloudflare.com', 'pytorch.org',
  // code hosting
  'github.com', 'githubusercontent.com', 'gitlab.com', 'git-scm.com', 'huggingface.co', 'hf.co',
  // developer tools and services
  'ollama.com', 'ollama.ai', 'tailscale.com', 'fly.io', 'railway.app', 'railway.com', 'cursor.com', 'claude.ai', 'anthropic.com', 'openai.com',
  'opencode.ai', 'openclaw.ai', 'clawhub.ai', 'clawhub.com', 'starship.rs', 'paradigm.xyz', 'solana.com', 'anza.xyz', 'doppler.com', 'supabase.com',
  'trunk.io', 'sentry.io', 'sentry.dev', 'vercel.com', 'fnm.vercel.app', 'modular.com', 'sst.dev', 'pulumi.com', 'tur.so', 'turso.tech', 'neon.tech',
  'inference.sh', 'vapi.ai', 'packagecloud.io', 'opencode.dev', 'stripe.com', 'stripe.dev', 'anchore.io', 'rclone.org', 'code-server.dev', 'acme.sh', 'atuin.sh', 'n8n.io', 'expo.dev', 'figma.com'
)
const DROP = suffix(
  'webhook.site', 'requestbin.com', 'requestbin.net', 'pipedream.net', 'hookbin.com', 'beeceptor.com', 'requestcatcher.com',
  'ngrok.io', 'ngrok.app', 'ngrok.dev', 'ngrok-free.app', 'ngrok-free.dev', 'trycloudflare.com', 'loca.lt', 'localtunnel.me', 'serveo.net', 'bore.pub',
  'interact.sh', 'interactsh.com', 'oast.pro', 'oast.live', 'oast.site', 'oast.online', 'oast.fun', 'oast.me', 'oastify.com', 'burpcollaborator.net',
  'canarytokens.com', 'canarytokens.org', 'dnslog.cn', 'ceye.io', 'duckdns.org', 'no-ip.org', 'no-ip.com', 'no-ip.biz', 'ddns.net', 'hopto.org', 'zapto.org',
  'pastebin.com', 'rentry.co', 'glot.io', 'paste.ee', 'hastebin.com', 'ghostbin.com', 'ghostbin.co', 'dpaste.com', 'dpaste.org', 'controlc.com',
  'transfer.sh', 'file.io', 'anonfiles.com', 'gofile.io', 'bashupload.com', '0x0.st', 'temp.sh', 'catbox.moe', 'filebin.net',
  'cdn.discordapp.com', 'media.discordapp.net'
)
/** Not workers.dev, vercel.app and the like: many well-known projects have their pages there. */
const FREE = suffix(
  'pythonanywhere.com', 'herokuapp.com', 'glitch.me', 'repl.co', 'replit.app', '000webhostapp.com', 'onrender.com', 'filebase.com',
  'tcloudbaseapp.com', 'surge.sh'
)
const SHORT = suffix('bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy', 'shorturl.at', 'ow.ly', 'v.gd', 't.ly')
const PLACE = /(?:^|\.)(?:example\.(?:com|org|net|io)|localhost|local|internal|test|invalid|your-?\w*\.\w+)$/
/** This computer, private networks, addresses reserved for documentation, and well-known example or DNS addresses. */
const PLACE_IP =
  /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|203\.0\.113\.|198\.51\.100\.|192\.0\.2\.|76\.76\.(?:2|10|19|21)\.|(?:1\.1\.1\.1|1\.0\.0\.1|8\.8\.[48]\.[48]|9\.9\.9\.9|4\.4\.4\.4|1\.2\.3\.4|5\.6\.7\.8|11\.22\.33\.44|12\.34\.56\.78|123\.45\.67\.89|93\.184\.216\.34|2(?:2[4-9]|[3-5]\d)\.[\d.]+)$)/
const PLACE_NAME = /^(?:x{2,}|abc\w*|your|my|random|example|sample|foo|bar|test|demo|some|xyz|<|\{|\$|\*)/

export function hostKind(url: string): HostKind {
  const m = /^(?:https?|ftp|wss?):\/\/(?:[^\s/@]*@)?(\[[^\]]+\]|[^\s/:?#"'`)<>\]]+)/i.exec(url)
  if (!m) return 'none'
  const host = m[1].toLowerCase()
  if (PLACE.test(host) || PLACE_IP.test(host) || host.startsWith('[')) return 'place'
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return 'ip'
  if (OFFICIAL.test(host)) return 'official'
  if (SHORT.test(host)) return 'short'
  for (const [re, kind] of [[DROP, 'drop'], [FREE, 'free']] as const) {
    if (re.test(host)) return PLACE_NAME.test(host) ? 'place' : kind
  }
  return 'other'
}

export const URL_PATTERN = /(?:https?|ftp|wss?):\/\/[^\s"'`<>)\]}|\\]+/gi

export const urlsIn = (text: string): string[] => text.match(URL_PATTERN) ?? []
export const hasHost = (text: string, ...kinds: HostKind[]): boolean => urlsIn(text).some((u) => kinds.includes(hostKind(u)))
