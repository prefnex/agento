export type ChatSidebarReminder = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
}

export type ChatSidebarDocument = {
  kind: 'soul' | 'style'
  excerpt: string
  author: 'user' | 'assistant' | 'default'
  updatedAt: string | null
}

export type ChatWelcome = {
  isWaiting: boolean
  canMeet: boolean
}

export type ChatSidebarMemory = {
  counts: {
    fact: number
    person: number
    commitment: number
    preference: number
  }
  latest: {
    id: string
    content: string
    type: string
    pending: boolean
    createdAt: string
  } | null
}

export type ChatSidebarActivity = {
  id: string
  action: string
  occurredAt: string | null
}
