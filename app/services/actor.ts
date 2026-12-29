export type ActorVia = 'dashboard' | 'app' | 'channel' | 'job' | 'admin'

export interface Actor {
  userId: string
  via: ActorVia
}
