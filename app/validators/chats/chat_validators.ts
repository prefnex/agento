import vine from '@vinejs/vine'

/**
 * Load-older cursor for the chats history page (K042): both halves of
 * the `(createdAt, id)` cursor arrive together or not at all — the
 * controller rejects a half cursor before the service sees it.
 */
export const chatHistoryQueryValidator = vine.create({
  // ISO string (Luxon `toISO()` output, offset included): the
  // controller parses it with `DateTime.fromISO` and rejects invalid
  // values, so no datetime-format surprises at this boundary.
  beforeCreatedAt: vine.string().trim().minLength(1).optional(),
  beforeId: vine.string().trim().uuid().optional(),
})
