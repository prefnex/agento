export type ActorVia = 'dashboard' | 'channel' | 'job' | 'admin'

export interface Actor {
  userId: string
  via: ActorVia
}
