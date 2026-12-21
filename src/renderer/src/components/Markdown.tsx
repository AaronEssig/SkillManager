import type { ReactElement } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// SKILL.md files come from third parties. Raw HTML is never rendered, links open
// in the system browser (http/https only, checked again in the main process)
// and remote images are not loaded, so viewing a skill cannot phone home.
const components: Components = {
  a({ href, children }) {
    const external = typeof href === 'string' && /^https?:\/\//i.test(href)
    return (
      <a
        href={external ? href : undefined}
        title={href}
        onClick={(e) => {
          e.preventDefault()
          if (external) void window.skillManager.openExternal(href)
        }}
      >
        {children}
      </a>
    )
  },
  img({ alt, src }) {
    return (
      <span className="chip" title={typeof src === 'string' ? src : undefined}>
        [{alt || 'image'}]
      </span>
    )
  }
}

export function Markdown({ text }: { text: string }): ReactElement {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
