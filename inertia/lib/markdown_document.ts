/**
 * The Markdown of the assistant's documents: headings, bullets, bold and
 * italic. Anything else stays in the text exactly as it was written.
 */
export type BlockKind = 'h1' | 'h2' | 'h3' | 'li' | 'p'

export interface Block {
  kind: BlockKind
  text: string
  /** A paragraph right under the one before it, with no empty line between them. */
  isTight?: boolean
}

export interface InlinePart {
  text: string
  isBold: boolean
  isItalic: boolean
}

const HEADINGS: BlockKind[] = ['h1', 'h2', 'h3']

export function parseBlock(line: string): Block {
  const heading = /^(#{1,3})\s+(.+)$/.exec(line)
  if (heading) {
    return { kind: HEADINGS[heading[1].length - 1], text: heading[2].trim() }
  }
  const item = /^[-*]\s+(.+)$/.exec(line)
  return item ? { kind: 'li', text: item[1].trim() } : { kind: 'p', text: line.trimEnd() }
}

export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = []
  let isAfterGap = true
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim()) {
      isAfterGap = true
      continue
    }
    const block = parseBlock(line)
    if (block.kind === 'p' && !isAfterGap && blocks.at(-1)?.kind === 'p') {
      block.isTight = true
    }
    blocks.push(block)
    isAfterGap = false
  }
  return blocks
}

const MARKS: Record<BlockKind, string> = { h1: '# ', h2: '## ', h3: '### ', li: '- ', p: '' }

export function blockLine({ kind, text }: Block): string {
  return `${MARKS[kind]}${text}`
}

export function blocksToMarkdown(blocks: Block[]): string {
  let markdown = ''
  let previous: Block | null = null
  for (const block of blocks) {
    if (previous) {
      const isTogether =
        (block.kind === 'li' && previous.kind === 'li') || (block.kind === 'p' && block.isTight)
      markdown += isTogether ? '\n' : '\n\n'
    }
    markdown += blockLine(block)
    previous = block
  }
  return markdown
}

export function parseInline(
  text: string,
  { isBold = false, isItalic = false }: Partial<Omit<InlinePart, 'text'>> = {}
): InlinePart[] {
  const parts: InlinePart[] = []
  let from = 0
  for (const match of text.matchAll(
    /\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)|\*(?=[^\s*])(.+?)(?<=[^\s*])\*/g
  )) {
    if (match.index > from) {
      parts.push({ text: text.slice(from, match.index), isBold, isItalic })
    }
    parts.push(
      ...(match[1] === undefined
        ? parseInline(match[2], { isBold, isItalic: true })
        : parseInline(match[1], { isBold: true, isItalic }))
    )
    from = match.index + match[0].length
  }
  if (from < text.length) {
    parts.push({ text: text.slice(from), isBold, isItalic })
  }
  return parts
}

/** The Markdown as elements of an editable page. Built from text nodes, so no HTML gets in. */
export function buildDocument(markdown: string): DocumentFragment {
  const page = document.createDocumentFragment()
  let list: HTMLUListElement | null = null
  for (const block of parseBlocks(markdown)) {
    const element = document.createElement(block.kind)
    if (block.isTight) {
      element.dataset.tight = ''
    }
    for (const { text, isBold, isItalic } of parseInline(block.text)) {
      let node: Node = document.createTextNode(text)
      for (const tag of [isItalic && 'em', isBold && 'strong']) {
        if (tag) {
          const around = document.createElement(tag)
          around.append(node)
          node = around
        }
      }
      element.append(node)
    }
    if (block.kind === 'li') {
      list ??= page.appendChild(document.createElement('ul'))
      list.append(element)
    } else {
      list = null
      page.append(element)
    }
  }
  if (!page.hasChildNodes()) {
    // Without a block to write in, the browser puts bare text in the page.
    page.appendChild(document.createElement('p')).append(document.createElement('br'))
  }
  return page
}

function inlineText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replaceAll('\u00a0', ' ')
  }
  if (!(node instanceof HTMLElement)) {
    return ''
  }
  if (node.tagName === 'BR') {
    return '\n'
  }
  const text = [...node.childNodes].map(inlineText).join('')
  const mark = { STRONG: '**', B: '**', EM: '*', I: '*' }[node.tagName]
  // Markdown takes no space beside its marks.
  const [, before, inside, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!
  return mark && inside ? `${before}${mark}${inside}${mark}${after}` : text
}

const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI'])
const isBlock = (node: Node): node is HTMLElement =>
  node instanceof HTMLElement && BLOCKS.has(node.tagName)

function kindOf(element: HTMLElement): BlockKind {
  const tag = element.tagName.toLowerCase()
  return tag === 'li' || HEADINGS.includes(tag as BlockKind) ? (tag as BlockKind) : 'p'
}

/** Back to Markdown, whatever elements the browser made while the user wrote. */
export function readDocument(root: HTMLElement): string {
  const blocks: Block[] = []
  const add = (kind: BlockKind, nodes: Node[], isTight: boolean) => {
    const lines = nodes.map(inlineText).join('').split('\n')
    for (const [index, line] of lines.entries()) {
      if (line.trim()) {
        blocks.push({
          kind: index === 0 ? kind : 'p',
          text: line.trim(),
          isTight: kind === 'p' && (isTight || index > 0) && blocks.at(-1)?.kind === 'p',
        })
      }
    }
  }
  const walk = (element: HTMLElement, kind: BlockKind) => {
    let run: Node[] = []
    const isTight = element.dataset.tight !== undefined
    for (const child of [...element.childNodes]) {
      if (isBlock(child)) {
        add(kind, run, isTight)
        run = []
        walk(child, kind === 'li' && child.tagName !== 'LI' ? 'li' : kindOf(child))
      } else {
        run.push(child)
      }
    }
    add(kind, run, isTight)
  }
  walk(root, 'p')
  return blocksToMarkdown(blocks)
}
