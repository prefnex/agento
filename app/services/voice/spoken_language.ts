/** A message of the chat before the voice conversation. */
export interface EarlierMessage {
  role: string
  inputType: string
  text: string
}

/**
 * The language to tell the model that writes what the user says, or
 * undefined to let it find out (T308 LVC-11). The account's language is the
 * language of the screens: a user with English screens may well speak Arabic,
 * and a model told "English" writes Arabic as English-looking nonsense. Short
 * Egyptian sentences are written wrong without a hint, so an Arabic chat gives
 * one. What was heard before does not count: it may be that nonsense.
 */
export function spokenLanguage(
  accountLocale: string,
  earlier: readonly EarlierMessage[]
): string | undefined {
  const text = earlier
    .filter(({ role, inputType }) => role !== 'user' || inputType !== 'voice')
    .map((message) => message.text)
    .join(' ')
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0
  if (arabic + latin === 0) {
    return accountLocale === 'ar' ? 'ar' : undefined
  }
  return arabic >= latin ? 'ar' : undefined
}
