import Markdown, { type Components } from 'react-markdown'
import { isSafeMarkdownUrl } from '~/components/chats/markdown_url'
import { sideOf } from '~/lib/text_side'

const markdownComponents: Components = {
  p({ node, children }) {
    return (
      <p dir={sideOf(node)} className="leading-[1.75] whitespace-pre-wrap">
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
  ul({ node, children }) {
    return (
      <ul dir={sideOf(node)} className="list-disc space-y-1 ps-5">
        {children}
      </ul>
    )
  },
  ol({ node, children }) {
    return (
      <ol dir={sideOf(node)} className="list-decimal space-y-1 ps-5">
        {children}
      </ol>
    )
  },
  li({ children }) {
    // Without a direction of its own: the list finds its side from this text, and its marks follow.
    return <li className="leading-[1.75]">{children}</li>
  },
  h1({ node, children }) {
    return (
      <h1 dir={sideOf(node)} className="text-lg font-semibold text-foreground">
        {children}
      </h1>
    )
  },
  h2({ node, children }) {
    return (
      <h2 dir={sideOf(node)} className="text-lg font-semibold text-foreground">
        {children}
      </h2>
    )
  },
  h3({ node, children }) {
    return (
      <h3 dir={sideOf(node)} className="text-base font-semibold text-foreground">
        {children}
      </h3>
    )
  },
  h4({ node, children }) {
    return (
      <h4 dir={sideOf(node)} className="text-base font-semibold text-foreground">
        {children}
      </h4>
    )
  },
  h5({ node, children }) {
    return (
      <h5 dir={sideOf(node)} className="text-base font-semibold text-foreground">
        {children}
      </h5>
    )
  },
  h6({ node, children }) {
    return (
      <h6 dir={sideOf(node)} className="text-base font-semibold text-foreground">
        {children}
      </h6>
    )
  },
  blockquote({ node, children }) {
    return (
      <blockquote
        dir={sideOf(node)}
        className="border-s-2 border-border ps-3 text-muted-foreground"
      >
        {children}
      </blockquote>
    )
  },
  hr() {
    return <hr className="border-border" />
  },
  pre({ children }) {
    return (
      <pre className="overflow-x-auto rounded-lg bg-muted p-4 font-mono text-sm leading-[1.75] [&_code]:rounded-none [&_code]:bg-transparent [&_code]:p-0">
        {children}
      </pre>
    )
  },
  code({ children }) {
    return <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-sm">{children}</code>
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
 * Renders untrusted assistant Markdown in the chat (T107, K088):
 * - No `rehype-raw`, no `dangerouslySetInnerHTML` — raw HTML never executes (MDR-02).
 * - Only `http`, `https`, and `mailto` links are clickable (MDR-03).
 * - Styled exclusively with design-system tokens and RTL logical properties (MDR-06).
 */
export default function MessageMarkdown({ text }: { text: string }) {
  return (
    <div dir="auto" className="min-w-0 space-y-3 break-words">
      <Markdown
        components={markdownComponents}
        urlTransform={(url) => (isSafeMarkdownUrl(url) ? url : '')}
      >
        {text}
      </Markdown>
    </div>
  )
}
