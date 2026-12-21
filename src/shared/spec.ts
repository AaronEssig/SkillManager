// Checks a skill against the Agent Skills specification (agentskills.io).

import type { SpecIssue } from './types'

export const NAME_MAX = 64
export const DESCRIPTION_MAX = 1024
export const COMPATIBILITY_MAX = 500
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface SpecInput {
  hasFrontmatter: boolean
  frontmatterError?: string
  data: Record<string, unknown>
  dirName: string
}

export function validateSkillSpec(input: SpecInput): SpecIssue[] {
  const issues: SpecIssue[] = []
  if (!input.hasFrontmatter) {
    issues.push({ code: 'no-frontmatter', detail: input.frontmatterError })
    return issues
  }
  if (input.frontmatterError) {
    issues.push({ code: 'frontmatter-invalid', detail: input.frontmatterError })
  }

  const name = input.data['name']
  if (typeof name !== 'string' || name.trim() === '') {
    issues.push({ code: 'name-missing' })
  } else {
    const n = name.trim()
    if (n.length > NAME_MAX || !NAME_RE.test(n)) {
      issues.push({ code: 'name-invalid', detail: n })
    }
    if (n !== input.dirName) {
      issues.push({ code: 'name-mismatch', detail: `${n} ≠ ${input.dirName}` })
    }
  }

  const description = input.data['description']
  if (typeof description !== 'string' || description.trim() === '') {
    issues.push({ code: 'description-missing' })
  } else if (description.length > DESCRIPTION_MAX) {
    issues.push({ code: 'description-too-long', detail: String(description.length) })
  }

  const compatibility = input.data['compatibility']
  if (typeof compatibility === 'string' && compatibility.length > COMPATIBILITY_MAX) {
    issues.push({ code: 'compatibility-too-long', detail: String(compatibility.length) })
  }
  return issues
}
