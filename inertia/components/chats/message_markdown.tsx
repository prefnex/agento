import Markdown, { type Components } from 'react-markdown'
import { isSafeMarkdownUrl } from '~/components/chats/markdown_url'

const markdownComponents: Components = {
  p({ children }) {
    return (
      <p dir="auto" className="leading-relaxed whitespace-pre-wrap">
        {children}
      </p>
    )
  },
  strong({ children }) {
    return <strong className="font-semibold text-foreground">{children}</strong>
  },
  em({ children }) {
    return <em className="italic">{children}</em>
  },
  ul({ children }) {
    return (
      <ul dir="auto" className="list-disc space-y-1 ps-5">
        {children}
      </ul>
    )
  },
  ol({ children }) {
    return (
      <ol dir="auto" className="list-decimal space-y-1 ps-5">
        {children}
      </ol>
    )
  },
  li({ children }) {
    // Without a direction of its own: the list finds its side from this text, and its marks follow.
    return <li className="leading-relaxed">{children}</li>
  },
  h1({ children }) {
    return (
      <h1 dir="auto" className="text-base font-semibold text-foreground">
        {children}
      </h1>
    )
  },
  h2({ children }) {
    return (
      <h2 dir="auto" className="text-base font-semibold text-foreground">
        {children}
      </h2>
    )
  },
  h3({ children }) {
    return (
      <h3 dir="auto" className="text-sm font-semibold text-foreground">
        {children}
      </h3>
    )
  },
  h4({ children }) {
    return (
      <h4 dir="auto" className="text-sm font-semibold text-foreground">
        {children}
      </h4>
    )
  },
  h5({ children }) {
    return (
      <h5 dir="auto" className="text-sm font-semibold text-foreground">
        {children}
      </h5>
    )
  },
  h6({ children }) {
    return (
      <h6 dir="auto" className="text-sm font-semibold text-foreground">
        {children}
      </h6>
    )
  },
  blockquote({ children }) {
    return (
      <blockquote dir="auto" className="border-s-2 border-border ps-3 text-muted-foreground">
        {children}
      </blockquote>
    )
  },
  hr() {
    return <hr className="border-border" />
  },
  pre({ children }) {
    return (
      <pre className="overflow-x-auto rounded-md border border-border bg-background/70 p-3 font-mono text-xs leading-relaxed [&_code]:rounded-none [&_code]:bg-transparent [&_code]:p-0">
        {children}
      </pre>
    )
  },
  code({ children }) {
    return (
      <code className="rounded-sm bg-background/70 px-1 py-0.5 font-mono text-xs">{children}</code>
    )
  },
  a({ href, children }) {
    if (!isSafeMarkdownUrl(href)) {
      return <span>{children}</span>
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-brand hover:text-brand-hover break-all underline underline-offset-4"
      >
        {children}
      </a>
    )
  },
}

/**
 * Renders untrusted assistant Markdown inside a chat bubble (T107, K088):
 * - No `rehype-raw`, no `dangerouslySetInnerHTML` — raw HTML never executes (MDR-02).
 * - Only `http`, `https`, and `mailto` links are clickable (MDR-03).
 * - Styled exclusively with design-system tokens and RTL logical properties (MDR-06).
 */
export default function MessageMarkdown({ text }: { text: string }) {
  return (
    <div dir="auto" className="min-w-0 space-y-2 break-words">
      <Markdown
        components={markdownComponents}
        urlTransform={(url) => (isSafeMarkdownUrl(url) ? url : '')}
      >
        {text}
      </Markdown>
    </div>
  )
}
