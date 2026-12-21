import { describe, expect, it } from 'vitest'
import { AGENTS } from '../src/shared/agents'

// Guards the agent list against the mistakes that are easy to make when an
// agent is added or a path is changed by hand.
describe('agent list', () => {
  it('has unique ids and names', () => {
    const ids = AGENTS.map((a) => a.id)
    const names = AGENTS.map((a) => a.name)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(names).size).toBe(names.length)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it('lists at least one folder for every agent', () => {
    for (const a of AGENTS) expect(a.global.length + a.project.length, a.id).toBeGreaterThan(0)
  })

  it('writes global folders below the home folder with "/" separators', () => {
    for (const a of AGENTS) {
      for (const p of a.global) {
        expect(p, a.id).toMatch(/^~\//)
        expect(p, a.id).not.toContain('\\')
        expect(p, a.id).not.toMatch(/\/$/)
      }
    }
  })

  it('writes project folders as relative paths with "/" separators', () => {
    for (const a of AGENTS) {
      for (const p of a.project) {
        expect(p, a.id).not.toMatch(/^([~/]|[A-Za-z]:)/)
        expect(p, a.id).not.toContain('\\')
        expect(p, a.id).not.toContain('..')
        expect(p, a.id).not.toMatch(/\/$/)
      }
    }
  })
})
