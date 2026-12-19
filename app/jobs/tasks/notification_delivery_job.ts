import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import NotificationService from '#services/tasks/notification_service'

/**
 * K053 notification delivery (BG-02/03): sends due `notifications`
 * rows (quiet hours already folded into `deliver_after`) through
 * `OutboundDeliveryService`. Enqueued on creation with the quiet
 * delay, and swept every minute by `task.sweep`'s maintenance
 * cadence as the Redis-wipe safety net.
 */
export const taskNotificationDeliverJob = defineJob({
  name: 'task.notification.deliver',
  queue: 'background',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const notifications = await app.container.make(NotificationService)
    await notifications.deliverDue()
  },
})
