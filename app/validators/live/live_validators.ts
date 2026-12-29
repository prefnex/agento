import vine from '@vinejs/vine'

/** The app names each connection with a new UUID (T109 API-30). */
const uid = () => vine.string().trim().toLowerCase().uuid()

export const liveStreamValidator = vine.create({ uid: uid() })

export const liveChannelValidator = vine.create({
  uid: uid(),
  channel: vine.string().trim().maxLength(255),
})
