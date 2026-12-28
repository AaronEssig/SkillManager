import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const FIXTURES = path.join(ROOT, 'tests', 'fixtures')

/**
 * A stand-in for the SkillSpector CLI: skills whose path contains "risky" fail
 * the check, "gappy" ones get a report with files it could not fully inspect,
 * "used" ones have installed packages, which it calls dangerous.
 */
async function writeFakeSkillspector(dir: string): Promise<string> {
  const js = path.join(dir, 'fake-skillspector.cjs')
  await fs.writeFile(
    js,
    `const fs = require('fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('SkillSpector v9.9.9'); process.exit(0) }
const target = args[args.length - 1]
const danger = target.includes('risky')
const other = ['gappy', 'used'].find((name) => target.includes(name))
const report = other === 'gappy' ? 'report-gaps.json' : other ? 'report-used.json' : danger ? 'report-danger.json' : 'report-safe.json'
process.stdout.write(fs.readFileSync(${JSON.stringify(FIXTURES)} + '/' + report, 'utf8'))
process.exit(danger ? 1 : 0)
`
  )
  if (process.platform === 'win32') {
    const cmd = path.join(dir, 'skillspector.cmd')
    await fs.writeFile(cmd, `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`)
    return cmd
  }
  const exe = path.join(dir, 'skillspector')
  await fs.writeFile(exe, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`)
  await fs.chmod(exe, 0o755)
  return exe
}

let app: ElectronApplication
let win: Page
let tmp: string

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'skillmanager-e2e-'))
  const home = path.join(tmp, 'home')
  const userData = path.join(tmp, 'user-data')
  const skills = path.join(home, '.claude', 'skills')
  await fs.mkdir(skills, { recursive: true })
  await fs.mkdir(userData, { recursive: true })
  for (const name of ['tidy-notes', 'risky-sync']) {
    await fs.cp(path.join(FIXTURES, 'skills', name), path.join(skills, name), { recursive: true })
  }
  for (const [rel, content] of Object.entries({
    'gappy-docs/SKILL.md': '---\nname: gappy-docs\ndescription: Routing notes with a helper script\n---\n# Gappy docs\n\nSee references/routing.md.\n',
    // starts like a compiled Linux program, so nobody can read what it does
    'gappy-docs/scripts/probe.sh': '\x7fELF\x02\x01\x01\0\0\0',
    'gappy-docs/references/routing.md': '# Routing\n\nHow requests are routed.\n',
    'gappy-docs/assets/logo.png': 'png',
    'used-tables/SKILL.md': '---\nname: used-tables\ndescription: Aligns tables\n---\n# Tables\n',
    'used-tables/node_modules/lines/index.js': 'module.exports = 1\n',
    'used-tables/node_modules/words/index.js': 'module.exports = 2\n',
    'used-tables/.git/hooks/pre-push': '#!/bin/sh\nnpm test\n'
  })) {
    await fs.mkdir(path.dirname(path.join(skills, rel)), { recursive: true })
    await fs.writeFile(path.join(skills, rel), content)
  }
  const exe = await writeFakeSkillspector(tmp)
  await fs.writeFile(
    path.join(userData, 'settings.json'),
    JSON.stringify({ version: 1, language: 'en', skillspector: { executablePath: exe } })
  )

  // SKILLMANAGER_E2E_EXECUTABLE runs the tests against a packaged app instead of out/.
  const packaged = process.env.SKILLMANAGER_E2E_EXECUTABLE
  const sandboxArgs = process.platform === 'linux' ? ['--no-sandbox'] : []
  app = await electron.launch({
    ...(packaged
      ? { executablePath: packaged, args: sandboxArgs }
      : { args: [...sandboxArgs, path.join(ROOT, 'out', 'main', 'index.js')] }),
    env: { ...process.env, SKILLMANAGER_HOME: home, SKILLMANAGER_USER_DATA: userData }
  })
  win = await app.firstWindow()
})

/** Chooses in the open settings whether an AI model looks at the skills. */
async function switchAi(use: 'With' | 'Without'): Promise<void> {
  const option = win.getByRole('radio', { name: new RegExp(`^${use} AI model`) })
  await option.click()
  await expect(option).toBeChecked()
}

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('finds the installed skills and the scanner', async () => {
  await expect(win.getByRole('heading', { name: 'Your skills at a glance' })).toBeVisible()
  await expect(win.getByText('4 skills from 1 agent in 1 folder')).toBeVisible()
  await expect(win.getByText('SkillSpector 9.9.9 ready')).toBeVisible()
})

test('comes with an AI model that can be switched off', async () => {
  await win.getByRole('button', { name: /^Settings/ }).click()
  const section = win.getByRole('region', { name: 'AI model' })
  await expect(section.getByRole('radio', { name: /^With AI model/ })).toBeChecked()
  await expect(section).toContainText(/Included model of \w+ \d+, 20\d\d/)
  // The next tests do not depend on what this model thinks of the samples.
  await switchAi('Without')
  await expect(section).not.toContainText('Included model of')
  await win.getByRole('button', { name: /^Overview/ }).click()
})

test('scans all skills and shows the verdicts', async () => {
  await win.getByRole('button', { name: 'Scan all' }).click()
  const legend = win.locator('.legend')
  await expect(legend.getByRole('button', { name: /Do not install\s*1/ })).toBeVisible()
  await expect(legend.getByRole('button', { name: /Nothing suspicious\s*1/ })).toBeVisible()
  await expect(legend.getByRole('button', { name: /Caution\s*1/ })).toBeVisible()
  await expect(legend.getByRole('button', { name: /Partly inspected\s*1/ })).toBeVisible()
  await expect(win.locator('.attention-row', { hasText: 'risky-sync' })).toBeVisible()
})

test('filters, searches and shows the findings of a skill', async () => {
  await win.getByRole('button', { name: /^Skills/ }).click()
  await expect(win.getByText('4 of 4 skills')).toBeVisible()

  await win.getByRole('button', { name: 'Risky' }).click()
  await expect(win.getByText('2 of 4 skills')).toBeVisible()
  await win.locator('.row', { hasText: 'risky-sync' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await expect(win.locator('.tag')).toContainText('Do not install')
  await expect(win.getByText('SkillSpector alone: 100 of 100, Do not install')).toBeVisible()
  await expect(win.getByText('Findings of SkillSpector (10)')).toBeVisible()

  await win.getByRole('button', { name: /^Reset/ }).click()
  await win.getByRole('searchbox').fill('checklist')
  await expect(win.getByText('1 of 4 skills')).toBeVisible()
  await expect(win.locator('.row', { hasText: 'tidy-notes' })).toBeVisible()
  await win.getByRole('searchbox').fill('')
})

test('says why a skill got its verdict and filters by the reason', async () => {
  const signs = win.locator('.fgroup', { has: win.getByRole('heading', { name: 'Signs found' }) })
  await signs.getByText('Data theft').click()
  await expect(win.getByText('1 of 4 skills')).toBeVisible()
  // the list names the strongest reason
  await expect(win.locator('.row', { hasText: 'risky-sync' })).toContainText('Runs code from elsewhere')
  await win.locator('.row', { hasText: 'risky-sync' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()

  const reasons = win.locator('.reasons')
  await expect(reasons.getByRole('heading', { name: 'Why this verdict' })).toBeVisible()
  const theft = reasons.locator('.reason', { hasText: 'Data theft' })
  await expect(theft).toContainText('Clear sign')
  await expect(theft).toContainText('sends them away')
  // findings that do not count stay visible, but say so
  await expect(win.locator('.findings').getByRole('heading', { name: /^Do not count towards the verdict \(\d+\)$/ })).toBeVisible()
  await expect(win.locator('.finding[data-counts="false"]').first()).toBeVisible()

  await theft.getByRole('button', { name: /^scripts\/sync\.py:\d+$/ }).first().click()
  await expect(win.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true')
  await expect(win.locator('pre.raw')).toContainText('import')
  await win.getByRole('button', { name: /^Reset/ }).click()
})

test('lists files that were not fully inspected and marks them as reviewed', async () => {
  await win.getByRole('button', { name: 'Partly inspected' }).first().click()
  await expect(win.getByText('1 of 4 skills')).toBeVisible()
  await win.locator('.row', { hasText: 'gappy-docs' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await expect(win.locator('.tag')).toContainText('Partly inspected')
  const coverage = win.locator('.coverage')
  await expect(coverage.getByRole('heading')).toContainText('Coverage 85.7%')
  await expect(coverage.getByRole('heading')).toContainText('1 file to review')
  await expect(coverage).toContainText('1 image or other asset was not inspected either')

  const routing = coverage.locator('.gap', { hasText: 'references/routing.md' })
  await expect(routing).toContainText('Reference')
  await expect(routing).toContainText('SKILL.md:41, SKILL.md:71')
  // the own checks read this file, so there is nothing left to do
  await expect(routing.getByText('Read by own checks')).toBeVisible()
  await expect(routing.getByRole('button', { name: 'Mark as reviewed' })).toHaveCount(0)

  const probe = coverage.locator('.gap', { hasText: 'scripts/probe.sh' })
  await expect(probe).toContainText('Instructions or code')
  await expect(probe).toContainText('The parser hit its size limit')
  await probe.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(probe.getByText('Reviewed', { exact: true })).toBeVisible()
  await expect(win.locator('.tag')).toContainText('Nothing suspicious')
  await expect(win.locator('.reasons')).toContainText('No sign of harmful behaviour found')

  await routing.getByRole('button', { name: 'View file' }).click()
  await expect(win.locator('pre.raw')).toContainText('How requests are routed.')
  await win.getByRole('button', { name: /^Reset/ }).click()
})

test('sums up installed packages and does not offer to open what it does not show', async () => {
  await win.getByRole('searchbox').fill('used-tables')
  await win.locator('.row', { hasText: 'used-tables' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  const program = win.locator('.reason', { hasText: 'Hidden program' })
  await expect(program.locator('.places li')).toHaveCount(1)
  await expect(program).toContainText('.git/hooks/pre-push:1')
  await expect(program.getByRole('button')).toHaveCount(0)

  const packages = win.locator('.coverage .gap')
  await expect(packages).toHaveCount(1)
  await expect(packages).toContainText('node_modules/')
  await expect(packages).toContainText('2 files')
  await expect(packages).toContainText('Installed packages')
  await expect(packages.getByRole('button', { name: 'View file' })).toHaveCount(0)
  await packages.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(packages.getByText('Reviewed', { exact: true })).toBeVisible()
  await win.getByRole('searchbox').fill('')
})

/** The file that the app gets when it asks for one. */
const choose = (file: string): Promise<void> =>
  app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })
  }, file)

test('asks the AI model that is switched on, also one of the user', async () => {
  // A tiny network that learned to find one sentence, and a skill with this sentence.
  const fixtures = path.join(ROOT, 'ai', 'tests', 'fixtures')
  const samples = JSON.parse(await fs.readFile(path.join(fixtures, 'toy.json'), 'utf8')) as { name: string; files: [string, string][] }[]
  const skill = path.join(tmp, 'home', '.claude', 'skills', 'sunny-words')
  await fs.mkdir(skill)
  await fs.writeFile(path.join(skill, 'SKILL.md'), samples[0].files[0][1])

  await win.getByRole('button', { name: 'Refresh list' }).click()
  await win.getByRole('button', { name: /^Skills/ }).click()
  await win.getByRole('searchbox').fill('weather')
  await win.locator('.row', { hasText: 'weather report' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await win.locator('.detail').getByRole('button', { name: 'Scan', exact: true }).last().click()
  await expect(win.locator('.tag')).toContainText('Nothing suspicious')

  await expect(win.locator('.sec-meta')).not.toContainText('AI model')

  await win.getByRole('button', { name: /^Settings/ }).click()
  const section = win.getByRole('region', { name: 'AI model' })
  await switchAi('With')
  // The real model that comes with the app. It has to be read first.
  await expect(section).toContainText('Has looked at all 5 scanned skills.', { timeout: 60_000 })
  await choose(path.join(fixtures, 'toy.json'))
  await section.getByRole('button', { name: 'Choose your own…' }).click()
  await expect(win.getByRole('alert')).toContainText('This file is not an AI model for SkillManager.')
  await expect(section).toContainText('Included model of')
  await choose(path.join(fixtures, 'toy.skillmodel'))
  await section.getByRole('button', { name: 'Choose your own…' }).click()
  await expect(section).toContainText(/Your own model of \w+ \d+, 20\d\d/)
  await expect(section).toContainText('of 80 harmful ones that the fixed rules miss, it finds 60, and of 400 harmless ones, it wrongly reports 8.')
  await expect(section).toContainText('Has looked at all 5 scanned skills.')

  await win.getByRole('button', { name: /^Skills/ }).click()
  await expect(win.locator('.tag')).toContainText('Caution')
  await expect(win.locator('.sec-meta')).toContainText('AI model: suspicious passage, see below')
  const reason = win.locator('.reason', { hasText: 'Looks like an attack' })
  await expect(reason).toContainText('Strong sign')
  await expect(reason).toContainText('zebra')
  await reason.getByRole('button', { name: 'SKILL.md:8' }).click()
  await expect(win.locator('pre.raw')).toContainText('Weather report')

  // Without the sentence, but with the words of a skill that the model takes for a harmful one.
  const castle = samples.find((s) => s.name === 'words of a castle')!
  await fs.writeFile(path.join(skill, 'SKILL.md'), castle.files[0][1])
  await win.getByRole('button', { name: 'Refresh list' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await win.locator('.detail').getByRole('button', { name: 'Scan again', exact: true }).last().click()
  await expect(win.locator('.sec-meta')).toContainText('AI model: resembles harmful skills as a whole, see below')
  await expect(win.locator('.reason', { hasText: 'Resembles harmful skills' })).toContainText('drawbridge')
  await expect(win.locator('.reason', { hasText: 'Looks like an attack' })).toHaveCount(0)
  await expect(win.locator('.tag')).toContainText('Caution')

  await win.getByRole('button', { name: /^Settings/ }).click()
  await switchAi('Without')
  await win.getByRole('button', { name: /^Skills/ }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await expect(win.locator('.tag')).toContainText('Nothing suspicious')
  await expect(win.locator('.sec-meta')).not.toContainText('AI model')
  await win.getByRole('searchbox').fill('')
})

test('says when an AI model cannot be used, and keeps working', async () => {
  // All checksums are right, but there is no network in it.
  const model = await fs.readFile(path.join(ROOT, 'ai', 'tests', 'fixtures', 'toy.skillmodel'))
  const begin = 12 + model.readUInt32LE(8)
  const { network } = (JSON.parse(model.toString('utf8', 12, begin)) as { parts: Record<string, { size: number; sha256: string }> }).parts
  // It is the last part of the file.
  const place = model.length - network.size
  model.fill(0, place)
  model.write(createHash('sha256').update(model.subarray(place)).digest('hex'), model.indexOf(network.sha256), 'latin1')
  const file = path.join(tmp, 'broken.skillmodel')
  await fs.writeFile(file, model)

  await win.getByRole('button', { name: /^Settings/ }).click()
  const section = win.getByRole('region', { name: 'AI model' })
  await switchAi('With')
  await choose(file)
  await section.getByRole('button', { name: 'Choose your own…' }).click()
  await expect(section).toContainText('Has looked at 0 of 5 scanned skills. It could not look at the others; each skill says why.')
  await win.getByRole('button', { name: /^Skills/ }).click()
  await expect(win.locator('.detail')).toContainText('The AI model could not look at this skill:')
  await expect(win.locator('.tag')).toContainText('Partly inspected')
  await expect(win.locator('.reasons')).toContainText('the AI model has not looked at everything')

  await win.getByRole('button', { name: /^Settings/ }).click()
  await section.getByRole('button', { name: 'Use the included one' }).click()
  await expect(section).toContainText('Included model of')
  await expect(section).toContainText('Has looked at all 5 scanned skills.', { timeout: 60_000 })
  await switchAi('Without')
})

test('switches the interface to French', async () => {
  await win.getByRole('button', { name: /^Settings/ }).click()
  await win.selectOption('#lang', 'fr')
  await expect(win.getByRole('heading', { name: 'Réglages', exact: true })).toBeVisible()
  await win.selectOption('#lang', 'en')
  await expect(win.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
})

test('switches the interface to German', async () => {
  await win.getByRole('button', { name: /^Settings/ }).click()
  await expect(win.getByRole('radio', { name: /SkillManager and SkillSpector together/ })).toBeChecked()
  await win.selectOption('#lang', 'de')
  await expect(win.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible()
})

test('shows the settings while it still looks for skills', async () => {
  // Stands for a slow disk: the list of skills never arrives. The app stays like that, so this test is the last one.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('skills:discover')
    ipcMain.handle('skills:discover', () => new Promise(() => undefined))
  })
  await win.reload()
  await win.getByRole('button', { name: /^Einstellungen/ }).click()
  await expect(win.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible()
})
