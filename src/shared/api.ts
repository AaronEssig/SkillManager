// The API the preload script exposes to the renderer as `window.skillManager`.

import type { SettingsPatch } from './settings'
import type {
  AiModel,
  AppInfo,
  DiscoveryResult,
  ExportFormat,
  FileReview,
  QueueSnapshot,
  ScanEvent,
  ScanResult,
  Settings,
  SkillspectorStatus
} from './types'

export interface FileContent {
  content: string
  truncated: boolean
  binary: boolean
  size: number
}

export interface SecretStatus {
  /** False when the OS offers no secure storage; keys are then not saved. */
  available: boolean
  stored: Record<string, boolean>
}

/** Why a file could not be marked as reviewed. */
export type ReviewError = 'not-scanned' | 'file-changed' | 'invalid'

/** Why a file is not used as the AI model. */
export type AiModelError = 'not-a-model' | 'other-version' | 'damaged'

export interface AiModelChange {
  /** The model that is used now. */
  model: AiModel | null
  /** Why nothing changed: an AiModelError or the message of the system. */
  error?: string
}

export interface SkillManagerApi {
  getAppInfo(): Promise<AppInfo>
  getSettings(): Promise<Settings>
  updateSettings(patch: SettingsPatch): Promise<Settings>

  discover(): Promise<DiscoveryResult>

  getResults(): Promise<Record<string, ScanResult>>
  getRawReport(skillId: string): Promise<unknown>
  clearResults(skillIds?: string[]): Promise<void>

  /** Files marked as reviewed, keyed by the SHA-256 of their content. */
  getReviews(): Promise<Record<string, FileReview>>
  setFileReviewed(
    skillId: string,
    file: string,
    reviewed: boolean
  ): Promise<{ reviews: Record<string, FileReview>; error?: ReviewError }>

  getSkillspectorStatus(): Promise<SkillspectorStatus | null>
  checkSkillspector(): Promise<SkillspectorStatus>
  startScans(skillIds: string[]): Promise<{ started: number; error?: string }>
  cancelScans(skillIds?: string[]): Promise<void>
  getQueue(): Promise<QueueSnapshot>
  onScanEvent(callback: (event: ScanEvent) => void): () => void

  /** The AI model that is used unless the settings switch it off, or null if it cannot be read. */
  getAiModel(): Promise<AiModel | null>
  /** Asks for a file and uses it as the AI model. */
  chooseAiModel(): Promise<AiModelChange>
  /** Goes back to the AI model that comes with the app. */
  removeAiModel(): Promise<AiModelChange>

  readSkillFile(skillId: string, relPath: string): Promise<FileContent>
  revealSkill(skillId: string): Promise<void>
  openSkillFile(skillId: string): Promise<{ error?: string }>
  trashSkill(skillId: string, originPath: string): Promise<{ trashed: boolean; error?: string }>

  pickFolder(): Promise<string | null>
  pickFile(): Promise<string | null>
  exportReport(format: ExportFormat, skillIds: string[]): Promise<{ path?: string; error?: string }>

  getSecretStatus(): Promise<SecretStatus>
  setSecret(envName: string, value: string | null): Promise<SecretStatus>

  copyText(text: string): Promise<void>
  openExternal(url: string): Promise<void>
}

/** IPC channel names. */
export const CH = {
  getAppInfo: 'app:info',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  discover: 'skills:discover',
  getResults: 'results:get',
  getRawReport: 'results:raw',
  clearResults: 'results:clear',
  getReviews: 'reviews:get',
  setFileReviewed: 'reviews:set',
  getSkillspectorStatus: 'skillspector:status',
  checkSkillspector: 'skillspector:check',
  startScans: 'scan:start',
  cancelScans: 'scan:cancel',
  getQueue: 'scan:queue',
  scanEvent: 'scan:event',
  getAiModel: 'ai:get',
  chooseAiModel: 'ai:choose',
  removeAiModel: 'ai:remove',
  readSkillFile: 'skill:readFile',
  revealSkill: 'skill:reveal',
  openSkillFile: 'skill:open',
  trashSkill: 'skill:trash',
  pickFolder: 'dialog:folder',
  pickFile: 'dialog:file',
  exportReport: 'export:report',
  getSecretStatus: 'secrets:status',
  setSecret: 'secrets:set',
  copyText: 'clipboard:copy',
  openExternal: 'shell:openExternal'
} as const
