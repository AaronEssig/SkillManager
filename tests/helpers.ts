import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/** Creates a temp folder with the given files (path → content). */
export async function makeTree(files: Record<string, string>): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'skillmanager-test-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'))
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, content)
  }
  return root
}

export function skillMd(name: string, description: string, extra = '', body = '# Title\n\nBody text.'): string {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}\n`
}

export const canSymlink = process.platform !== 'win32'
