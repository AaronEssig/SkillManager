import os from 'node:os'
import path from 'node:path'
import { BrowserWindow, Menu, app, nativeTheme, safeStorage, shell } from 'electron'
import { CH } from '@shared/api'
import type { AiCheck, AppInfo } from '@shared/types'
import includedModel from '../../resources/skills.skillmodel?asset'
import type { AiRequest } from './ai/request'
import startAi from './ai.worker?nodeWorker'
import { CheckRunner } from './check-runner'
import startChecks from './checks.worker?nodeWorker'
import { isSafeExternalUrl, registerIpc } from './ipc'
import { SkillManagerService } from './service'
import { ThreadRunner } from './thread'

// Allow tests to isolate the app from the real user profile.
if (process.env.SKILLMANAGER_USER_DATA) app.setPath('userData', process.env.SKILLMANAGER_USER_DATA)
const home = process.env.SKILLMANAGER_HOME || os.homedir()

let mainWindow: BrowserWindow | null = null

const checks = new CheckRunner(() => startChecks({ resourceLimits: { maxOldGenerationSizeMb: 512 } }))
/**
 * A long skill takes a while on a slow computer. The model needs about half a
 * gigabyte, so it does not stay in memory. One that needs far more ends only
 * this thread and not the app.
 */
const ai = new ThreadRunner<AiRequest, AiCheck>(() => startAi({ resourceLimits: { maxOldGenerationSizeMb: 1500 } }), { timeoutMs: 10 * 60_000, idleMs: 30_000 })

const service = new SkillManagerService({
  userDataDir: app.getPath('userData'),
  home,
  platform: process.platform,
  env: process.env,
  cipher: {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  },
  check: (skillDir, files) => checks.run(skillDir, files),
  ai,
  includedModel,
  emit: (event) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(CH.scanEvent, event)
  }
})

function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    platform: process.platform,
    locale: app.getLocale(),
    homeDir: home,
    userDataDir: app.getPath('userData')
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: 'SkillManager',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14161a' : '#f6f7f9',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // Never navigate away from the app or open new windows; real web links go to the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) e.preventDefault()
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'SkillManager on GitHub',
          click: () => void shell.openExternal('https://github.com/AaronEssig/SkillManager')
        },
        {
          label: 'NVIDIA SkillSpector',
          click: () => void shell.openExternal('https://github.com/NVIDIA/SkillSpector')
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('io.github.aaronessig.skillmanager')
    registerIpc(service, appInfo)
    buildMenu()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting) return
    quitting = true
    e.preventDefault()
    service
      .shutdown()
      .then(() => Promise.all([checks.close(), ai.close()]))
      .catch(() => undefined)
      .finally(() => app.quit())
  })
}
