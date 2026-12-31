export type ChatSidebarDocument = {
  kind: 'soul' | 'style'
  excerpt: string
  author: 'user' | 'assistant' | 'default'
  updatedAt: string | null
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
