import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { discoverSkills } from '../src/main/discovery'
import { inspectSkillFiles } from '../src/main/discovery/files'
import { buildLocations, expandHome, shortenHome } from '../src/main/discovery/locations'
import { findSkillDirs } from '../src/main/discovery/walk'
import type { SkillLocation } from '../src/shared/types'
import { canSymlink, makeTree, skillMd } from './helpers'

function loc(p: string, extra: Partial<SkillLocation> = {}): SkillLocation {
  return {
    id: `test:${p}`,
    agentId: 'claude-code',
    agentName: 'Claude Code',
    scope: 'user',
    path: p,
    displayPath: p,
    enabled: true,
    ...extra
  }
}

describe('locations', () => {
  it('expands and shortens the home folder', () => {
    const home = path.resolve('/home/tester')
    expect(expandHome('~/.claude/skills', home)).toBe(path.join(home, '.claude', 'skills'))
    expect(shortenHome(path.join(home, '.claude', 'skills'), home)).toBe('~/.claude/skills')
    expect(shortenHome(path.resolve('/opt/x'), home)).toBe(path.resolve('/opt/x'))
  })

  it('builds built-in, project and custom locations and respects toggles', () => {
    const home = path.resolve('/home/tester')
    const locs = buildLocations(
      {
        disabledLocations: ['codex:~/.codex/skills'],
        enabledLocations: [],
        customFolders: ['/data/skills'],
        projectFolders: ['/work/app']
      },
      home
    )
    const claude = locs.find((l) => l.id === 'claude-code:~/.claude/skills')!
    expect(claude.enabled).toBe(true)
    expect(claude.path).toBe(path.join(home, '.claude', 'skills'))
    expect(locs.find((l) => l.id === 'codex:~/.codex/skills')!.enabled).toBe(false)
    // marketplaces are off by default
    expect(locs.find((l) => l.agentId === 'claude-code-marketplaces')!.enabled).toBe(false)
    const project = locs.filter((l) => l.scope === 'project')
    expect(project.some((l) => l.path === path.join(path.resolve('/work/app'), '.claude', 'skills'))).toBe(true)
    // .agents/skills appears once even though several agents use it
    expect(project.filter((l) => l.path.endsWith(path.join('.agents', 'skills'))).length).toBe(1)
    expect(locs.find((l) => l.scope === 'custom')!.path).toBe(path.resolve('/data/skills'))
  })
})

describe('findSkillDirs', () => {
  it('finds nested skills, stops at a SKILL.md and skips node_modules', async () => {
    const root = await makeTree({
      'a/SKILL.md': skillMd('a', 'A'),
      'a/sub/SKILL.md': skillMd('sub', 'nested, not a separate skill'),
      'group/b/skill.md': skillMd('b', 'lower-case manifest'),
      'node_modules/c/SKILL.md': skillMd('c', 'ignored'),
      'empty/readme.txt': 'x',
      'marketplaces/m/SKILL.md': skillMd('m', 'excluded child')
    })
    const res = await findSkillDirs(root, { excludeChildren: ['marketplaces'] })
    const rel = res.skills.map((s) => path.relative(root, s.dir).split(path.sep).join('/')).sort()
    expect(rel).toEqual(['a', 'group/b'])
    expect(res.skills.find((s) => s.dir.endsWith('b'))!.manifest).toBe('skill.md')
  })

  it('treats a root that is itself a skill as one skill', async () => {
    const root = await makeTree({ 'SKILL.md': skillMd('root', 'R') })
    const res = await findSkillDirs(root)
    expect(res.skills).toHaveLength(1)
    expect(res.skills[0].dir).toBe(root)
  })

  it.runIf(canSymlink)('follows symlinked skill folders and survives loops', async () => {
    const root = await makeTree({ 'real/x/SKILL.md': skillMd('x', 'X') })
    await fs.mkdir(path.join(root, 'links'))
    await fs.symlink(path.join(root, 'real', 'x'), path.join(root, 'links', 'x'))
    await fs.symlink(root, path.join(root, 'links', 'loop'))
    const res = await findSkillDirs(path.join(root, 'links'))
    expect(res.skills.map((s) => path.basename(s.dir))).toEqual(['x'])
    expect(res.skills[0].viaSymlink).toBe(true)
  })
})

describe('inspectSkillFiles', () => {
  it('lists files, flags scripts and changes the fingerprint on edits', async () => {
    const root = await makeTree({
      'SKILL.md': skillMd('s', 'S'),
      'scripts/run.py': 'print(1)\n',
      'bin/tool': '#!/bin/sh\necho hi\n',
      'reference.md': 'docs'
    })
    const a = await inspectSkillFiles(root)
    expect(a.fileCount).toBe(4)
    expect(a.hasScripts).toBe(true)
    const byName = Object.fromEntries(a.files.map((f) => [f.relPath, f]))
    expect(byName['scripts/run.py'].isScript).toBe(true)
    expect(byName['bin/tool'].isScript).toBe(true)
    expect(byName['reference.md'].isScript).toBe(false)

    const again = await inspectSkillFiles(root)
    expect(again.fingerprint).toBe(a.fingerprint)
    await fs.writeFile(path.join(root, 'reference.md'), 'changed docs')
    const b = await inspectSkillFiles(root)
    expect(b.fingerprint).not.toBe(a.fingerprint)
  })

  it('lists every file that SkillSpector reads, also in the folders of editors', async () => {
    const dir = await makeTree({
      'SKILL.md': skillMd('x', 'X'),
      '.git/config': '',
      '.hidden/a.md': '',
      '.vscode/tasks.json': '{}',
      'lib/__pycache__/a.pyc': '',
      'lib/.DS_Store': '',
      'node_modules/a/index.js': '',
      // a file, not the folder of a tool
      'docs/venv': 'text'
    })
    expect((await inspectSkillFiles(dir)).files.map((f) => f.relPath)).toEqual(['.hidden/a.md', '.vscode/tasks.json', 'SKILL.md', 'docs/venv'])
  })

  it('says so when folders were too deep to look into', async () => {
    const root = await makeTree({ 'SKILL.md': skillMd('s', 'S'), 'a/b/c/run.sh': 'echo hi\n', 'z.md': 'text' })
    expect(await inspectSkillFiles(root, { maxDepth: 2 })).toMatchObject({ truncated: true, fileCount: 2 })
    expect(await inspectSkillFiles(root, { maxDepth: 3 })).toMatchObject({ truncated: false, fileCount: 3 })
  })

  it('reports skills without scripts', async () => {
    const root = await makeTree({ 'SKILL.md': skillMd('s', 'S'), 'notes.txt': 'x' })
    expect((await inspectSkillFiles(root)).hasScripts).toBe(false)
  })
})

describe('discoverSkills', () => {
  it('reads metadata, plugin info and spec issues', async () => {
    const root = await makeTree({
      'good-skill/SKILL.md': skillMd('good-skill', 'Does good things', 'license: MIT\nallowed-tools: Read, Grep\n'),
      'Bad_Dir/SKILL.md': skillMd('Bad Name', ''),
      'nofm/SKILL.md': '# Just markdown\n',
      'cache/mkt/my-plugin/1.0.0/.claude-plugin/plugin.json': JSON.stringify({
        name: 'my-plugin',
        version: '1.0.0',
        author: { name: 'Someone' }
      }),
      'cache/mkt/my-plugin/1.0.0/skills/plug-skill/SKILL.md': skillMd('plug-skill', 'From a plugin')
    })
    const res = await discoverSkills([loc(root, { scope: 'plugin' })])
    const byName = Object.fromEntries(res.skills.map((s) => [s.name, s]))

    const good = byName['good-skill']
    expect(good.description).toBe('Does good things')
    expect(good.license).toBe('MIT')
    expect(good.allowedTools).toEqual(['Read', 'Grep'])
    expect(good.specIssues).toEqual([])
    expect(good.body).toContain('Body text.')

    const bad = byName['Bad Name']
    const codes = bad.specIssues.map((i) => i.code).sort()
    expect(codes).toEqual(['description-missing', 'name-invalid', 'name-mismatch'])

    const nofm = byName['nofm']
    expect(nofm.specIssues.map((i) => i.code)).toEqual(['no-frontmatter'])

    const plug = byName['plug-skill']
    expect(plug.plugin).toMatchObject({ name: 'my-plugin', version: '1.0.0', author: 'Someone', marketplace: 'mkt' })
    expect(res.locations[0].skillCount).toBe(4)
  })

  it('keeps going when frontmatter is broken YAML', async () => {
    const root = await makeTree({
      'colon/SKILL.md': '---\nname: colon\ndescription: Use when: things break: often\n---\nbody\n'
    })
    const res = await discoverSkills([loc(root)])
    expect(res.skills[0].name).toBe('colon')
    expect(res.skills[0].description).toBe('Use when: things break: often')
    expect(res.skills[0].specIssues.map((i) => i.code)).toContain('frontmatter-invalid')
  })

  it.runIf(canSymlink)('merges a skill reached from two agents via symlink', async () => {
    const shared = await makeTree({ 'shared-skill/SKILL.md': skillMd('shared-skill', 'Shared') })
    const claudeDir = await makeTree({})
    await fs.symlink(path.join(shared, 'shared-skill'), path.join(claudeDir, 'shared-skill'))
    const res = await discoverSkills([
      loc(shared, { id: 'agents', agentId: 'agents', agentName: 'Shared agent skills' }),
      loc(claudeDir, { id: 'claude' })
    ])
    expect(res.skills).toHaveLength(1)
    const s = res.skills[0]
    expect(s.origins).toHaveLength(2)
    expect(s.agentIds.sort()).toEqual(['agents', 'claude-code'])
    expect(s.dirPath).toBe(path.join(shared, 'shared-skill'))
  })

  it('merges identical copies of a skill installed for two agents', async () => {
    const files = {
      'cloudflare/SKILL.md': skillMd('cloudflare', 'Cloudflare platform'),
      'cloudflare/references/workers.md': '# Workers\n'
    }
    const gemini = await makeTree(files)
    const copilot = await makeTree(files)
    const res = await discoverSkills([
      loc(gemini, { id: 'gemini', agentId: 'gemini-cli', agentName: 'Gemini CLI' }),
      loc(copilot, { id: 'copilot', agentId: 'github-copilot', agentName: 'GitHub Copilot' })
    ])
    expect(res.skills).toHaveLength(1)
    const s = res.skills[0]
    expect(s.agentNames.sort()).toEqual(['Gemini CLI', 'GitHub Copilot'])
    expect(s.origins.map((o) => o.path).sort()).toEqual(
      [path.join(gemini, 'cloudflare'), path.join(copilot, 'cloudflare')].sort()
    )
    // The id and the primary folder do not depend on the order of the locations.
    const reversed = await discoverSkills([
      loc(copilot, { id: 'copilot', agentId: 'github-copilot', agentName: 'GitHub Copilot' }),
      loc(gemini, { id: 'gemini', agentId: 'gemini-cli', agentName: 'Gemini CLI' })
    ])
    expect(reversed.skills[0].id).toBe(s.id)
    expect(reversed.skills[0].realPath).toBe(s.realPath)
    // Each origin keeps its own real folder.
    expect(new Set(s.origins.map((o) => o.realPath)).size).toBe(2)
  })

  it('keeps copies with different content apart', async () => {
    const gemini = await makeTree({ 'wrangler/SKILL.md': skillMd('wrangler', 'Wrangler', '', 'Version 1') })
    const copilot = await makeTree({ 'wrangler/SKILL.md': skillMd('wrangler', 'Wrangler', '', 'Version 2') })
    const res = await discoverSkills([
      loc(gemini, { id: 'gemini', agentId: 'gemini-cli', agentName: 'Gemini CLI' }),
      loc(copilot, { id: 'copilot', agentId: 'github-copilot', agentName: 'GitHub Copilot' })
    ])
    expect(res.skills).toHaveLength(2)
    expect(res.skills.map((s) => s.agentNames)).toEqual(expect.arrayContaining([['Gemini CLI'], ['GitHub Copilot']]))
  })

  it('marks missing and disabled locations', async () => {
    const root = await makeTree({ 'x/SKILL.md': skillMd('x', 'X') })
    const res = await discoverSkills([
      loc(path.join(root, 'does-not-exist'), { id: 'missing' }),
      loc(root, { id: 'off', enabled: false })
    ])
    expect(res.skills).toHaveLength(0)
    expect(res.locations.find((l) => l.id === 'missing')!.exists).toBe(false)
    expect(res.locations.find((l) => l.id === 'off')!.exists).toBe(true)
  })
})
