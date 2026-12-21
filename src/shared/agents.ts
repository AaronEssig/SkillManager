// Registry of AI agents and where they keep their skills.
//
// Sources: the Agent Skills specification (agentskills.io), the agents' own
// documentation and the agent table of the open-source `skills` CLI
// (vercel-labs/skills, docs/agents.md). Paths start with "~" for the user's
// home folder and use "/" separators; they are converted per platform.
// Missing folders are harmless: the app shows them as "not found".

import type { SkillScope } from './types'

export interface AgentDef {
  id: string
  name: string
  /** Global (user-level) skill folders. */
  global: string[]
  /** Skill folders relative to a project root. */
  project: string[]
  /** Scope used for the global folders (default "user"). */
  scope?: SkillScope
  /** Child folders of a global folder that are not searched. */
  excludeChildren?: string[]
  /** Off unless the user switches it on. */
  disabledByDefault?: boolean
  /** Short explanation shown in the settings. */
  note?: string
}

export const AGENTS: AgentDef[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    global: ['~/.claude/skills'],
    project: ['.claude/skills']
  },
  {
    id: 'claude-code-plugins',
    name: 'Claude Code plugins',
    scope: 'plugin',
    global: ['~/.claude/plugins'],
    project: [],
    excludeChildren: ['marketplaces'],
    note: 'Installed Claude Code plugins (plugin cache).'
  },
  {
    id: 'claude-code-marketplaces',
    name: 'Claude Code marketplaces',
    scope: 'plugin',
    global: ['~/.claude/plugins/marketplaces'],
    project: [],
    disabledByDefault: true,
    note: 'Every plugin of every added marketplace, installed or not.'
  },
  {
    id: 'agents',
    name: 'Shared agent skills (.agents)',
    global: ['~/.agents/skills', '~/.config/agents/skills'],
    project: ['.agents/skills'],
    note: 'Shared folder used by Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Amp, Cline, Goose, Windsurf and many more.'
  },
  { id: 'codex', name: 'OpenAI Codex', global: ['~/.codex/skills'], project: ['.codex/skills'] },
  { id: 'gemini-cli', name: 'Gemini CLI', global: ['~/.gemini/skills'], project: ['.gemini/skills'] },
  { id: 'antigravity', name: 'Antigravity', global: ['~/.gemini/config/skills'], project: [] },
  { id: 'cursor', name: 'Cursor', global: ['~/.cursor/skills'], project: ['.cursor/skills'] },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    global: ['~/.copilot/skills'],
    project: ['.github/skills']
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    global: ['~/.config/opencode/skills', '~/.config/opencode/skill'],
    project: ['.opencode/skills', '.opencode/skill']
  },
  { id: 'kiro', name: 'Kiro', global: ['~/.kiro/skills'], project: ['.kiro/skills'] },
  { id: 'pi', name: 'Pi', global: ['~/.pi/agent/skills'], project: ['.pi/skills'] },
  { id: 'factory', name: 'Factory Droid', global: ['~/.factory/skills'], project: ['.factory/skills'] },
  { id: 'continue', name: 'Continue', global: ['~/.continue/skills'], project: ['.continue/skills'] },
  { id: 'openclaw', name: 'OpenClaw', global: ['~/.openclaw/skills'], project: [] },
  { id: 'hermes-agent', name: 'Hermes Agent', global: ['~/.hermes/skills'], project: [] },
  { id: 'trae', name: 'Trae', global: ['~/.trae/skills', '~/.trae-cn/skills'], project: ['.trae/skills'] },
  { id: 'codebuddy', name: 'CodeBuddy', global: ['~/.codebuddy/skills'], project: ['.codebuddy/skills'] },
  { id: 'cortex', name: 'Cortex Code', global: ['~/.snowflake/cortex/skills'], project: [] },
  { id: 'bob', name: 'IBM Bob', global: ['~/.bob/skills'], project: ['.bob/skills'] },
  { id: 'aider-desk', name: 'AiderDesk', global: ['~/.aider-desk/skills'], project: ['.aider-desk/skills'] },
  { id: 'kode', name: 'Kode', global: ['~/.kode/skills'], project: ['.kode/skills'] },
  { id: 'lingma', name: 'Lingma', global: ['~/.lingma/skills'], project: ['.lingma/skills'] },
  { id: 'neovate', name: 'Neovate', global: ['~/.neovate/skills'], project: ['.neovate/skills'] }
]

export const CUSTOM_AGENT_ID = 'custom'
export const CUSTOM_AGENT_NAME = 'Custom folder'

export function agentName(id: string): string {
  if (id === CUSTOM_AGENT_ID) return CUSTOM_AGENT_NAME
  return AGENTS.find((a) => a.id === id)?.name ?? id
}
