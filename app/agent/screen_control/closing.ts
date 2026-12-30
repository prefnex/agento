/**
 * `work`, or the signal's reason as soon as this worker shuts down. A session is long and a
 * closing worker takes no other job, so waiting for it would hold every reply back (T306 DC-22).
 */
export async function unlessClosing<Result>(
  work: Promise<Result>,
  closing: AbortSignal | undefined
): Promise<Result> {
  if (!closing) {
    return work
  }
  let stop = () => {}
  const closed = new Promise<never>((_, reject) => {
    stop = () => reject(closing.reason)
    closing.addEventListener('abort', stop, { once: true })
  })
  if (closing.aborted) {
    stop()
  }
  try {
    return await Promise.race([work, closed])
  } finally {
    closing.removeEventListener('abort', stop)
  }
}
