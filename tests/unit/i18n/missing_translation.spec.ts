import { test } from '@japa/runner'
import { writeFile, rm } from 'node:fs/promises'
import emitter from '@adonisjs/core/services/emitter'
import logger from '@adonisjs/core/services/logger'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'

test('AC5: a key missing in ar falls back to en and the miss is logged once', async ({
  assert,
}) => {
  const englishPath = app.makePath('resources/lang/en/ac5_temp.json')
  const events: Array<{ locale: string; identifier: string; hasFallback: boolean }> = []
  const warnings: Array<Record<string, unknown>> = []

  const onMissing = (event: (typeof events)[number]) => {
    events.push(event)
  }
  emitter.on('i18n:missing:translation', onMissing)

  const appLogger = logger.use('app') as unknown as {
    warn: (...args: unknown[]) => void
  }
  const originalWarn = appLogger.warn
  appLogger.warn = (...args: unknown[]) => {
    warnings.push(args[0] as Record<string, unknown>)
  }

  try {
    await writeFile(englishPath, JSON.stringify({ onlyInEnglish: 'English only text' }), 'utf8')
    await i18nManager.reloadTranslations()

    const arabic = i18nManager.locale('ar')
    assert.equal(arabic.t('ac5_temp.onlyInEnglish'), 'English only text')
    assert.equal(arabic.t('ac5_temp.onlyInEnglish'), 'English only text')
    await new Promise((resolve) => setImmediate(resolve))

    assert.deepEqual(events, [
      { locale: 'ar', identifier: 'ac5_temp.onlyInEnglish', hasFallback: true },
      { locale: 'ar', identifier: 'ac5_temp.onlyInEnglish', hasFallback: true },
    ])
    assert.deepEqual(warnings, [{ locale: 'ar', key: 'ac5_temp.onlyInEnglish' }])
  } finally {
    appLogger.warn = originalWarn
    emitter.off('i18n:missing:translation', onMissing)
    await rm(englishPath, { force: true })
    await i18nManager.reloadTranslations()
  }
})
