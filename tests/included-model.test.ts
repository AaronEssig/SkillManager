import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { parseModel, tokenizerOf } from '../src/main/ai/model-file'

const ROOT = path.join(import.meta.dirname, '..')

// Everybody who gets the app gets this file as well.
describe('the AI model that comes with the app', () => {
  const data = fs.readFileSync(path.join(ROOT, 'resources/skills.skillmodel'))
  const header = JSON.parse(data.toString('utf8', 12, 12 + data.readUInt32LE(8))) as {
    sources: { name: string; license: string }[]
    base: { name: string; license: string }
  }

  it('is complete, and this version can read it', () => {
    const model = parseModel(data)
    expect(tokenizerOf(model)).toHaveProperty('model')
    const [missed, found] = model.info.results.missed
    expect(found).toBeGreaterThan(missed / 2)
  })

  it('learned only from what allows any use, and the notice names all of it', () => {
    const notice = fs.readFileSync(path.join(ROOT, 'ai/NOTICE.md'), 'utf8')
    const origins = [...header.sources, header.base]
    expect(origins.length).toBeGreaterThan(1)
    for (const { name, license } of origins) {
      expect([name, license]).toEqual([name, expect.stringMatching(/^(MIT|CC BY 4\.0)$/)])
      expect(notice).toContain(`${name})`)
    }
  })

  it('has the notice next to the other licenses in the app', () => {
    const { extraResources } = parse(fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')) as { extraResources: { from: string; to: string }[] }
    expect(extraResources).toContainEqual({ from: 'ai/NOTICE.md', to: 'licenses/ai-model.md' })
  })
})
