/**
 * The update types the bot asks Telegram for, shared by polling and the
 * webhook registration (CH-24): `message_reaction` is opt-in, so it must
 * be listed here for user reactions to arrive at all (K084).
 */
export const TELEGRAM_ALLOWED_UPDATES = ['message', 'callback_query', 'message_reaction'] as const
