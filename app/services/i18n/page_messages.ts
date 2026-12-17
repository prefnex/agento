import type { I18n } from '@adonisjs/i18n'
import i18nManager from '@adonisjs/i18n/services/main'

export function messagesForLocale(locale: string, namespace: string): Record<string, string> {
  const prefix = `${namespace}.`
  const localeTranslations = i18nManager.getTranslationsFor(locale)
  const englishTranslations = i18nManager.getTranslationsFor('en')
  const messages: Record<string, string> = {}

  for (const [key, englishMessage] of Object.entries(englishTranslations)) {
    if (key.startsWith(prefix)) {
      messages[key] = localeTranslations[key] ?? englishMessage
    }
  }
  for (const [key, message] of Object.entries(localeTranslations)) {
    if (key.startsWith(prefix) && !(key in messages)) {
      messages[key] = message
    }
  }

  return messages
}

export function pageMessages(
  i18n: I18n,
  namespace: string
): { pageMessages: Record<string, string> } {
  return { pageMessages: messagesForLocale(i18n.locale, namespace) }
}
