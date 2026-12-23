import { contextBridge, ipcRenderer } from 'electron'
import { CH, type SkillManagerApi } from '@shared/api'
import type { ScanEvent } from '@shared/types'

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>

const api: SkillManagerApi = {
  getAppInfo: () => invoke(CH.getAppInfo),
  getSettings: () => invoke(CH.getSettings),
  updateSettings: (patch) => invoke(CH.updateSettings, patch),
  discover: () => invoke(CH.discover),
  getResults: () => invoke(CH.getResults),
  getRawReport: (id) => invoke(CH.getRawReport, id),
  clearResults: (ids) => invoke(CH.clearResults, ids),
  getReviews: () => invoke(CH.getReviews),
  setFileReviewed: (id, file, reviewed) => invoke(CH.setFileReviewed, id, file, reviewed),
  getSkillspectorStatus: () => invoke(CH.getSkillspectorStatus),
  checkSkillspector: () => invoke(CH.checkSkillspector),
  startScans: (ids) => invoke(CH.startScans, ids),
  cancelScans: (ids) => invoke(CH.cancelScans, ids),
  getQueue: () => invoke(CH.getQueue),
  onScanEvent: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, event: ScanEvent): void => callback(event)
    ipcRenderer.on(CH.scanEvent, listener)
    return () => {
      ipcRenderer.removeListener(CH.scanEvent, listener)
    }
  },
  getAiModel: () => invoke(CH.getAiModel),
  chooseAiModel: () => invoke(CH.chooseAiModel),
  removeAiModel: () => invoke(CH.removeAiModel),
  readSkillFile: (id, rel) => invoke(CH.readSkillFile, id, rel),
  revealSkill: (id) => invoke(CH.revealSkill, id),
  openSkillFile: (id) => invoke(CH.openSkillFile, id),
  trashSkill: (id, originPath) => invoke(CH.trashSkill, id, originPath),
  pickFolder: () => invoke(CH.pickFolder),
  pickFile: () => invoke(CH.pickFile),
  exportReport: (format, ids) => invoke(CH.exportReport, format, ids),
  getSecretStatus: () => invoke(CH.getSecretStatus),
  setSecret: (name, value) => invoke(CH.setSecret, name, value),
  copyText: (text) => invoke(CH.copyText, text),
  openExternal: (url) => invoke(CH.openExternal, url)
}

contextBridge.exposeInMainWorld('skillManager', api)
