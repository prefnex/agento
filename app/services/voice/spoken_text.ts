/** Long enough to sound natural, short enough for the voice to start soon. */
const PIECE_LENGTH = 160
const LONGEST_PIECE = 600

/** What a written reply sounds like: no Markdown, links or code read aloud. */
export function toSpokenText(markdown: string): string {
  return markdown
    .replaceAll(/```[\s\S]*?(```|$)/g, ' ')
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll(/https?:\/\/\S+/g, ' ')
    .replaceAll(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replaceAll(/^\s*(#{1,6}|>|[-*+•])\s+/gm, '')
    .replaceAll(/[*_`~|]+/g, ' ')
    .replaceAll(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .replaceAll(/[ \t]+/g, ' ')
    .replaceAll(/\s*\n\s*/g, '\n')
    .trim()
}

/** Whole sentences together, so the first is heard while the next is prepared. */
export function spokenPieces(markdown: string): string[] {
  const sentences = toSpokenText(markdown).match(/[^\n.!?؟…]+(?:[.!?؟…]+(?=\s|$)|\n|$|[.!?؟…])/gu)
  const pieces: string[] = []
  for (const sentence of sentences ?? []) {
    for (let at = 0; at < sentence.length; at += LONGEST_PIECE) {
      const part = sentence.slice(at, at + LONGEST_PIECE)
      const last = pieces.at(-1)
      if (last !== undefined && last.length + part.length <= PIECE_LENGTH) {
        pieces[pieces.length - 1] = last + part
      } else {
        pieces.push(part)
      }
    }
  }
  return pieces.map((piece) => piece.trim()).filter((piece) => /[\p{L}\p{N}]/u.test(piece))
}
