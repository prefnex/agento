import type { BlockKind } from '~/lib/markdown_document'

/** Some browsers start a new line as a `div`. */
const BLOCKS = 'h1, h2, h3, p, li, div:not(:has(h1, h2, h3, p, li, div))'

/** Takes a list item out of its list, which splits around it. */
function leaveList(item: Element): void {
  const list = item.parentElement
  if (!list || !/^[UO]L$/.test(list.tagName)) return
  const rest = document.createElement('ul')
  while (item.nextSibling) {
    rest.append(item.nextSibling)
  }
  list.after(item, ...(rest.childElementCount > 0 ? [rest] : []))
  if (list.childElementCount === 0) {
    list.remove()
  }
}

/** Puts a list item in the list beside it, or in a new one. */
function joinList(item: Element): void {
  const [before, after] = [item.previousElementSibling, item.nextElementSibling]
  let list = before
  if (list?.tagName === 'UL') {
    list.append(item)
  } else {
    list = document.createElement('ul')
    item.replaceWith(list)
    list.append(item)
  }
  if (after?.tagName === 'UL') {
    list.append(...after.childNodes)
    after.remove()
  }
}

/**
 * Makes the selected blocks headings or list items, or plain again when they
 * all are already. The browsers' own commands nest one inside the other.
 */
export function toggleBlockKind(kind: Extract<BlockKind, 'h2' | 'li'>): void {
  const selection = document.getSelection()
  const page = selection?.anchorNode?.parentElement?.closest<HTMLElement>('[contenteditable=true]')
  if (!selection || !page || selection.rangeCount === 0) return

  const range = selection.getRangeAt(0)
  const blocks = [...page.querySelectorAll(BLOCKS)].filter((block) => range.intersectsNode(block))
  const isThatKind = (block: Element) =>
    kind === 'li' ? block.tagName === 'LI' : block.tagName.startsWith('H')
  const wanted = blocks.every(isThatKind) ? 'p' : kind

  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  const replaced = new Map<Node, Node>()
  for (const block of blocks) {
    const next = document.createElement(wanted)
    next.append(...block.childNodes)
    block.replaceWith(next)
    replaced.set(block, next)
    leaveList(next)
    if (wanted === 'li') {
      joinList(next)
    }
  }
  if (anchorNode && focusNode) {
    selection.setBaseAndExtent(
      replaced.get(anchorNode) ?? anchorNode,
      anchorOffset,
      replaced.get(focusNode) ?? focusNode,
      focusOffset
    )
  }
  page.dispatchEvent(new InputEvent('input', { bubbles: true }))
}
