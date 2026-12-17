import emitter from '@adonisjs/core/services/emitter'
import logger from '@adonisjs/core/services/logger'

const loggedMisses = new Set<string>()

emitter.on('i18n:missing:translation', (event) => {
  const dedupeKey = `${event.locale}:${event.identifier}`
  if (loggedMisses.has(dedupeKey)) {
    return
  }
  loggedMisses.add(dedupeKey)

  logger.use('app').warn({ locale: event.locale, key: event.identifier }, 'Missing translation')
})
