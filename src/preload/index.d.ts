import type { SkillManagerApi } from '../shared/api'

declare global {
  interface Window {
    skillManager: SkillManagerApi
  }
}

export {}
