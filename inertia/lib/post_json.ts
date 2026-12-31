/** The server's own message for the user, when it sent one. */
export class PostJsonError extends Error {
  constructor(
    status: number,
    readonly userMessage: string | null
  ) {
    super(`The request failed (${status})`)
  }
}

/** For the few answers that are data and not a page: Inertia handles every other form. */
export async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const token = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]*)/)?.[1]
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as {
      errors?: { message?: string }[]
    } | null
    throw new PostJsonError(response.status, answer?.errors?.[0]?.message ?? null)
  }

  return (await response.json()) as T
}
