export type ActorVia = 'dashboard' | 'app' | 'channel' | 'job' | 'admin'

export interface Actor {
  userId: string
  via: ActorVia
  /** The signed-in device, when `via` is `app`. */
  deviceId?: string
}
