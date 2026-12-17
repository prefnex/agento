import { OutboxSchema } from '#database/schema'

export default class OutboxEntry extends OutboxSchema {
  static table = 'outbox'
}
