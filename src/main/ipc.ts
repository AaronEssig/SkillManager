import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { CH } from '@shared/api'
import { EXPORT_EXTENSIONS, exportContent } from '@shared/export'
import type { SettingsPatch } from '@shared/settings'
import type { AppInfo, ExportFormat } from '@shared/types'
import type { SkillManagerService } from './service'
import { writeFileAtomic } from './store'

const isStr = (v: unknown): v is string => typeof v === 'string'
const strArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : [])

function windowOf(e: IpcMainInvokeEvent): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(e.sender) ?? undefined
}

export function isSafeExternalUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

export function registerIpc(service: SkillManagerService, appInfo: () => AppInfo): void {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (e, ...args) => fn(e, ...args))
  }

  handle(CH.getAppInfo, () => appInfo())
  handle(CH.getSettings, () => service.getSettings())
  handle(CH.updateSettings, (_e, patch) => service.updateSettings((patch ?? {}) as SettingsPatch))
  handle(CH.discover, () => service.discover())

  handle(CH.getResults, () => service.getResults())
  handle(CH.getRawReport, (_e, id) => (isStr(id) ? service.results.getRaw(id) : null))
  handle(CH.clearResults, (_e, ids) => service.results.clear(ids === undefined ? undefined : strArray(ids)))
  handle(CH.getReviews, () => service.getReviews())
  handle(CH.setFileReviewed, async (_e, id, file, reviewed) => {
    if (!isStr(id) || !isStr(file) || typeof reviewed !== 'boolean') {
      return { reviews: await service.getReviews(), error: 'invalid' as const }
    }
    return service.setFileReviewed(id, file, reviewed)
  })

  handle(CH.getSkillspectorStatus, () => service.getSkillspectorStatus())
  handle(CH.checkSkillspector, () => service.checkSkillspector())
  handle(CH.startScans, (_e, ids) => service.startScans(strArray(ids)))
  handle(CH.cancelScans, (_e, ids) => service.cancelScans(ids === undefined ? undefined : strArray(ids)))
  handle(CH.getQueue, () => service.getQueue())

  handle(CH.getAiModel, () => service.getAiModel())
  handle(CH.chooseAiModel, async (e) => {
    const win = windowOf(e)
    const opts = { properties: ['openFile' as const], filters: [{ name: 'SkillManager AI model', extensions: ['skillmodel'] }] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const file = res.canceled ? undefined : res.filePaths[0]
    return file ? service.setAiModel(file) : { model: await service.getAiModel() }
  })
  handle(CH.removeAiModel, () => service.setAiModel(null))

  handle(CH.readSkillFile, (_e, id, rel) => {
    if (!isStr(id) || !isStr(rel)) throw new Error('Invalid arguments')
    return service.readSkillFile(id, rel)
  })

  handle(CH.revealSkill, (_e, id) => {
    if (!isStr(id)) return
    shell.showItemInFolder(service.getSkill(id).skillFile)
  })

  handle(CH.openSkillFile, async (_e, id) => {
    if (!isStr(id)) return { error: 'Invalid arguments' }
    // Opens SKILL.md (a Markdown document) with the user's default app. Scripts are never opened.
    const err = await shell.openPath(service.getSkill(id).skillFile)
    return err ? { error: err } : {}
  })

  handle(CH.trashSkill, async (e, id, originPath) => {
    if (!isStr(id) || !isStr(originPath)) return { trashed: false, error: 'Invalid arguments' }
    const allowed = service.trashableOrigin(id, originPath)
    if (!allowed.path) return { trashed: false, error: allowed.error }
    const skill = service.getSkill(id)
    const win = windowOf(e)
    const opts = {
      type: 'warning' as const,
      buttons: ['Move to Trash', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Move the skill "${skill.name}" to the trash?`,
      detail: allowed.path
    }
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    if (res.response !== 0) return { trashed: false }
    try {
      await shell.trashItem(allowed.path)
      return { trashed: true }
    } catch (err) {
      return { trashed: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  handle(CH.pickFolder, async (e) => {
    const win = windowOf(e)
    const opts = { properties: ['openDirectory' as const, 'createDirectory' as const] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0] ?? null
  })

  handle(CH.pickFile, async (e) => {
    const win = windowOf(e)
    const opts = { properties: ['openFile' as const] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0] ?? null
  })

  handle(CH.exportReport, async (e, format, ids) => {
    const fmt: ExportFormat = format === 'csv' || format === 'markdown' ? format : 'json'
    const wanted = new Set(strArray(ids))
    const discovery = service.discovered
    if (!discovery) return { error: 'Nothing to export yet' }
    const skills = discovery.skills.filter((s) => wanted.size === 0 || wanted.has(s.id))
    const results = await service.getResults()
    const reviewed = new Set(Object.keys(await service.getReviews()))
    const date = new Date().toISOString().slice(0, 10)
    const win = windowOf(e)
    const opts = {
      defaultPath: `skillmanager-report-${date}.${EXPORT_EXTENSIONS[fmt]}`,
      filters: [{ name: fmt.toUpperCase(), extensions: [EXPORT_EXTENSIONS[fmt]] }]
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return {}
    try {
      await fs.mkdir(path.dirname(res.filePath), { recursive: true })
      await writeFileAtomic(res.filePath, exportContent(fmt, skills, results, undefined, reviewed))
      return { path: res.filePath }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  })

  handle(CH.getSecretStatus, () => service.secretStatus())
  handle(CH.setSecret, (_e, name, value) => {
    if (!isStr(name) || !(value === null || isStr(value))) throw new Error('Invalid arguments')
    return service.setSecret(name, value)
  })

  handle(CH.copyText, (_e, text) => {
    if (isStr(text)) clipboard.writeText(text.slice(0, 100_000))
  })

  handle(CH.openExternal, async (_e, url) => {
    if (isStr(url) && isSafeExternalUrl(url)) await shell.openExternal(url)
  })
}
