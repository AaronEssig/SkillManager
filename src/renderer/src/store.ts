import { create } from 'zustand'
import { EMPTY_FILTER, type SkillFilter, type SortDir, type SortKey } from '@shared/filters'
import type { AiModelChange, ReviewError } from '@shared/api'
import type { SettingsPatch } from '@shared/settings'
import type {
  AiModel,
  AppInfo,
  DiscoveryResult,
  FileReview,
  QueueSnapshot,
  ScanEvent,
  ScanResult,
  Settings,
  SkillspectorStatus
} from '@shared/types'
import { resolveLang, type Lang } from './i18n/lang'

export type Page = 'overview' | 'skills' | 'settings'
export type DetailTab = 'overview' | 'skillmd' | 'files' | 'security'

export interface Toast {
  id: number
  kind: 'info' | 'error'
  text: string
}

const api = (): typeof window.skillManager => window.skillManager

const EMPTY_QUEUE: QueueSnapshot = { jobs: [], running: 0, queued: 0, done: 0, failed: 0, cancelled: 0, total: 0 }

interface State {
  ready: boolean
  lang: Lang
  appInfo: AppInfo | null
  settings: Settings | null
  discovery: DiscoveryResult | null
  discovering: boolean
  results: Record<string, ScanResult>
  /** Files marked as reviewed, by content hash. */
  reviews: Record<string, FileReview>
  /** The hashes of `reviews`, for the verdict. */
  reviewed: ReadonlySet<string>
  queue: QueueSnapshot
  skillspector: SkillspectorStatus | null
  checkingSkillspector: boolean
  aiModel: AiModel | null

  page: Page
  query: string
  filter: SkillFilter
  sortKey: SortKey
  sortDir: SortDir
  selectedId: string | null
  checked: string[]
  detailTab: DetailTab
  /** File to open in the files tab, e.g. from the coverage list. */
  detailFile: string | null
  toasts: Toast[]

  init(): Promise<void>
  discover(): Promise<void>
  updateSettings(patch: SettingsPatch, rediscover?: boolean): Promise<void>
  checkSkillspector(): Promise<void>
  startScans(ids: string[]): Promise<void>
  cancelScans(ids?: string[]): Promise<void>
  clearResults(): Promise<void>
  /** Uses the AI model that the user chooses in a dialog, or none. Returns why it could not. */
  setAiModel(change: 'choose' | 'remove'): Promise<string | undefined>
  /** Returns why the mark could not be set, if it could not. */
  setFileReviewed(skillId: string, file: string, reviewed: boolean): Promise<ReviewError | undefined>
  handleScanEvent(e: ScanEvent): void

  setPage(p: Page): void
  setQuery(q: string): void
  setFilter(f: Partial<SkillFilter>): void
  resetFilter(): void
  showSkills(f: Partial<SkillFilter>): void
  setSort(key: SortKey, dir?: SortDir): void
  select(id: string | null, tab?: DetailTab): void
  setDetailTab(t: DetailTab): void
  showFile(relPath: string): void
  toggleChecked(id: string): void
  setChecked(ids: string[]): void
  toast(kind: Toast['kind'], text: string): void
  dismissToast(id: number): void
}

let toastId = 0

export const useStore = create<State>((set, get) => ({
  ready: false,
  lang: 'en',
  appInfo: null,
  settings: null,
  discovery: null,
  discovering: false,
  results: {},
  reviews: {},
  reviewed: new Set<string>(),
  queue: EMPTY_QUEUE,
  skillspector: null,
  checkingSkillspector: false,
  aiModel: null,

  page: 'overview',
  query: '',
  filter: EMPTY_FILTER,
  sortKey: 'name',
  sortDir: 'asc',
  selectedId: null,
  checked: [],
  detailTab: 'overview',
  detailFile: null,
  toasts: [],

  async init() {
    const [appInfo, settings, results, queue, reviews, aiModel] = await Promise.all([
      api().getAppInfo(),
      api().getSettings(),
      api().getResults(),
      api().getQueue(),
      api().getReviews(),
      api().getAiModel()
    ])
    set({
      appInfo,
      settings,
      results,
      reviews,
      reviewed: new Set(Object.keys(reviews)),
      queue,
      aiModel,
      lang: resolveLang(settings.language, appInfo.locale),
      ready: true
    })
    api().onScanEvent((e) => get().handleScanEvent(e))
    await Promise.all([get().discover(), get().checkSkillspector()])
  },

  async discover() {
    set({ discovering: true })
    try {
      const discovery = await api().discover()
      const ids = new Set(discovery.skills.map((s) => s.id))
      set((s) => ({
        discovery,
        selectedId: s.selectedId && ids.has(s.selectedId) ? s.selectedId : null,
        checked: s.checked.filter((id) => ids.has(id))
      }))
    } catch (err) {
      get().toast('error', String(err instanceof Error ? err.message : err))
    } finally {
      set({ discovering: false })
    }
  },

  async updateSettings(patch, rediscover = false) {
    const settings = await api().updateSettings(patch)
    set((s) => ({ settings, lang: resolveLang(settings.language, s.appInfo?.locale) }))
    if (rediscover) await get().discover()
    if (patch.skillspector?.executablePath !== undefined) await get().checkSkillspector()
  },

  async checkSkillspector() {
    set({ checkingSkillspector: true })
    try {
      set({ skillspector: await api().checkSkillspector() })
    } finally {
      set({ checkingSkillspector: false })
    }
  },

  async startScans(ids) {
    if (!ids.length) return
    const res = await api().startScans(ids)
    if (res.error) get().toast('error', res.error)
  },

  async cancelScans(ids) {
    await api().cancelScans(ids)
  },

  async clearResults() {
    await api().clearResults()
    set({ results: {} })
  },

  async setAiModel(change) {
    const { model, error }: AiModelChange = await (change === 'choose' ? api().chooseAiModel() : api().removeAiModel())
    set({ aiModel: model })
    return error
  },

  async setFileReviewed(skillId, file, reviewed) {
    const res = await api().setFileReviewed(skillId, file, reviewed)
    set({ reviews: res.reviews, reviewed: new Set(Object.keys(res.reviews)) })
    return res.error
  },

  handleScanEvent(e) {
    if (e.type === 'result') {
      set((s) => ({ results: { ...s.results, [e.result.skillId]: e.result } }))
    } else {
      set({ queue: e.snapshot })
    }
  },

  setPage(page) {
    set({ page })
  },
  setQuery(query) {
    set({ query })
  },
  setFilter(f) {
    set((s) => ({ filter: { ...s.filter, ...f } }))
  },
  resetFilter() {
    set({ filter: EMPTY_FILTER, query: '' })
  },
  showSkills(f) {
    set({ filter: { ...EMPTY_FILTER, ...f }, query: '', page: 'skills' })
  },
  setSort(sortKey, dir) {
    set((s) => ({
      sortKey,
      sortDir: dir ?? (s.sortKey === sortKey ? (s.sortDir === 'asc' ? 'desc' : 'asc') : sortKey === 'name' ? 'asc' : 'desc')
    }))
  },
  select(selectedId, tab) {
    set((s) => ({ selectedId, detailTab: tab ?? s.detailTab, detailFile: null }))
  },
  setDetailTab(detailTab) {
    set({ detailTab })
  },
  showFile(detailFile) {
    set({ detailFile, detailTab: 'files' })
  },
  toggleChecked(id) {
    set((s) => ({ checked: s.checked.includes(id) ? s.checked.filter((x) => x !== id) : [...s.checked, id] }))
  },
  setChecked(checked) {
    set({ checked })
  },
  toast(kind, text) {
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }))
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 8000 : 4000)
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  }
}))
