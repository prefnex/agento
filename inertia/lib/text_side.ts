const RTL_LETTERS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/g
const LTR_LETTERS = /[A-Za-z\u00C0-\u024F\u0370-\u052F]/g

interface TextNode {
  type: string
  tagName?: string
  value?: string
  children?: TextNode[]
}

function wordsOf(node: TextNode): string {
  if (node.type === 'text') return node.value ?? ''
  // A file name or a command in an Arabic sentence does not turn it around.
  return node.tagName === 'code' ? '' : (node.children ?? []).map(wordsOf).join(' ')
}

/**
 * The side a block is written from, by most of its letters. `dir="auto"` goes by the
 * first one, so an Arabic sentence that opens with a file's name reads backwards.
 */
export function sideOf(node: TextNode | undefined): 'rtl' | 'ltr' | 'auto' {
  const words = node ? wordsOf(node) : ''
  const rtl = words.match(RTL_LETTERS)?.length ?? 0
  const ltr = words.match(LTR_LETTERS)?.length ?? 0
  if (rtl === 0 && ltr === 0) return 'auto'
  return rtl >= ltr ? 'rtl' : 'ltr'
}
