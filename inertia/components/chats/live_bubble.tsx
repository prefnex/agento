import { useEffect, useRef, useState, type ComponentProps, type RefObject } from 'react'
import ChatBubble from '~/components/chats/chat_bubble'
import { nextLength, sharedLength } from '~/lib/typed_text'

const FRAME_MS = 32

function standsStill(): boolean {
  return (
    document.hidden ||
    document.documentElement.dataset.motion === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * A reply being written. Some providers send it in a few big parts, or all at once: here
 * it still appears word after word. `typed` keeps what is on screen, so the stored message
 * goes on from where its draft was.
 */
export default function LiveBubble({
  text,
  typed,
  onGrow,
  onDone,
  ...bubble
}: Omit<ComponentProps<typeof ChatBubble>, 'text'> & {
  text: string
  typed: RefObject<string>
  onGrow: () => void
  onDone?: () => void
}) {
  const [length, setLength] = useState(() => sharedLength(typed.current, text))
  const callbacks = useRef({ onGrow, onDone })
  useEffect(() => {
    callbacks.current = { onGrow, onDone }
  })

  useEffect(() => {
    let shown = sharedLength(typed.current, text)
    let last = performance.now()
    const grow = () => {
      const now = performance.now()
      shown = standsStill() ? text.length : nextLength(text, shown, now - last)
      last = now
      typed.current = text.slice(0, shown)
      setLength(shown)
      callbacks.current.onGrow()
      if (shown >= text.length) {
        clearInterval(timer)
        callbacks.current.onDone?.()
      }
    }
    const timer = setInterval(grow, FRAME_MS)
    return () => clearInterval(timer)
  }, [text, typed])

  return <ChatBubble {...bubble} text={text.slice(0, length)} />
}
