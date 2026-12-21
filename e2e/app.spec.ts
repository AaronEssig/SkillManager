import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const FIXTURES = path.join(ROOT, 'tests', 'fixtures')

/** A stand-in for the SkillSpector CLI: skills whose path contains "risky" fail the check. */
async function writeFakeSkillspector(dir: string): Promise<string> {
  const js = path.join(dir, 'fake-skillspector.cjs')
  await fs.writeFile(
    js,
    `const fs = require('fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('SkillSpector v9.9.9'); process.exit(0) }
const target = args[args.length - 1]
const danger = target.includes('risky')
process.stdout.write(fs.readFileSync(${JSON.stringify(FIXTURES)} + '/' + (danger ? 'report-danger.json' : 'report-safe.json'), 'utf8'))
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

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('finds the installed skills and the scanner', async () => {
  await expect(win.getByRole('heading', { name: 'Your skills at a glance' })).toBeVisible()
  await expect(win.getByText('2 skills from 1 agent in 1 folder')).toBeVisible()
  await expect(win.getByText('SkillSpector 9.9.9 ready')).toBeVisible()
})

test('scans all skills and shows the verdicts', async () => {
  await win.getByRole('button', { name: 'Scan all' }).click()
  const legend = win.locator('.legend')
  await expect(legend.getByRole('button', { name: /Do not install\s*1/ })).toBeVisible()
  await expect(legend.getByRole('button', { name: /Safe\s*1/ })).toBeVisible()
  await expect(win.locator('.attention-row', { hasText: 'risky-sync' })).toBeVisible()
})

test('filters, searches and shows the findings of a skill', async () => {
  await win.getByRole('button', { name: /^Skills/ }).click()
  await expect(win.getByText('2 of 2 skills')).toBeVisible()

  await win.getByRole('button', { name: 'Risky' }).click()
  await expect(win.getByText('1 of 2 skills')).toBeVisible()
  await win.locator('.row', { hasText: 'risky-sync' }).click()
  await win.getByRole('tab', { name: /Security/ }).click()
  await expect(win.locator('.tag')).toContainText('Do not install')
  await expect(win.getByText('Findings (10)')).toBeVisible()

  await win.getByRole('button', { name: /^Reset/ }).click()
  await win.getByRole('searchbox').fill('checklist')
  await expect(win.getByText('1 of 2 skills')).toBeVisible()
  await expect(win.locator('.row', { hasText: 'tidy-notes' })).toBeVisible()
})

test('switches the interface to German', async () => {
  await win.getByRole('button', { name: /^Settings/ }).click()
  await win.selectOption('#lang', 'de')
  await expect(win.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible()
})
