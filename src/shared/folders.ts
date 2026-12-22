// Folders inside a skill that its author did not write.

/** Installed packages and caches. SkillSpector leaves them out as well. */
const TOOL_DIRS = ['node_modules', '__pycache__', '.venv', 'venv', '.tox', '.pytest_cache']

/** Folders whose files are not listed, so the own checks do not read them either. */
export const UNLISTED_DIRS: ReadonlySet<string> = new Set([...TOOL_DIRS, '.git'])

/** Folders that never contain skills of their own and can be huge. */
export const SKIP_DIRS: ReadonlySet<string> = new Set([...UNLISTED_DIRS, '.hg', '.svn', '.mypy_cache', '.ruff_cache', '.idea', '.vscode'])

/**
 * The folder with installed packages or a cache that a path leads into, with
 * "/" at the end: "scripts/__pycache__/" for "scripts/__pycache__/a.pyc".
 */
export function toolFolder(file: string): string | undefined {
  const parts = file.split('/')
  const i = parts.slice(0, -1).findIndex((p) => TOOL_DIRS.includes(p))
  return i === -1 ? undefined : `${parts.slice(0, i + 1).join('/')}/`
}
