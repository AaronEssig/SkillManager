import { parse as parseYaml } from 'yaml'

export interface ParsedSkillMd {
  hasFrontmatter: boolean
  data: Record<string, unknown>
  body: string
  /** Set when the frontmatter is not valid YAML; `data` then holds a lenient best-effort parse. */
  error?: string
}

const OPEN = /^---[ \t]*\r?\n/
const CLOSE = /^(?:---|\.\.\.)[ \t]*$/

/** Splits a SKILL.md into YAML frontmatter and Markdown body. Never throws. */
export function parseSkillMd(text: string): ParsedSkillMd {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  if (!OPEN.test(src)) {
    return { hasFrontmatter: false, data: {}, body: src }
  }
  const lines = src.split(/\r?\n/)
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (CLOSE.test(lines[i])) {
      end = i
      break
    }
  }
  if (end === -1) {
    return { hasFrontmatter: false, data: {}, body: src, error: 'Frontmatter is not closed with ---' }
  }
  const yamlText = lines.slice(1, end).join('\n')
  const body = lines.slice(end + 1).join('\n').replace(/^\s*\n/, '')

  try {
    const parsed: unknown = parseYaml(yamlText, { maxAliasCount: 100, prettyErrors: false })
    if (parsed === null || parsed === undefined) {
      return { hasFrontmatter: true, data: {}, body }
    }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        hasFrontmatter: true,
        data: lenientParse(yamlText),
        body,
        error: 'Frontmatter is not a key/value mapping'
      }
    }
    return { hasFrontmatter: true, data: parsed as Record<string, unknown>, body }
  } catch (err) {
    return {
      hasFrontmatter: true,
      data: lenientParse(yamlText),
      body,
      error: firstLine(err instanceof Error ? err.message : String(err))
    }
  }
}

/**
 * Agents are often more forgiving than strict YAML (e.g. unquoted colons in
 * descriptions). Read simple top-level "key: value" lines so such skills still
 * show a name and description.
 */
export function lenientParse(yamlText: string): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const line of yamlText.split('\n')) {
    const m = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2].trim()
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1)
    }
    if (!(m[1] in data)) data[m[1]] = value
  }
  return data
}

function firstLine(s: string): string {
  return s.split('\n')[0].slice(0, 300)
}

/** Reads a frontmatter value as a trimmed string, if it is a scalar. */
export function fmString(data: Record<string, unknown>, key: string): string | undefined {
  const v = data[key]
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return undefined
}

/** Reads `allowed-tools`, which may be a list or a comma/space separated string. */
export function fmStringList(data: Record<string, unknown>, key: string): string[] {
  const v = data[key]
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean)
  if (typeof v === 'string') {
    return v
      .split(/[,\n]|\s+(?![^(]*\))/)
      .map((x) => x.trim())
      .filter(Boolean)
  }
  return []
}
