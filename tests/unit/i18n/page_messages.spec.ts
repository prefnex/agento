import { test } from '@japa/runner'
import { writeFile, rm } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'
import { pageMessages } from '#services/i18n/page_messages'

test('AC4: pageMessages returns only its namespace, filling keys missing in ar from en', async ({
  assert,
}) => {
  const englishPath = app.makePath('resources/lang/en/ac4_temp.json')
  const arabicPath = app.makePath('resources/lang/ar/ac4_temp.json')

  try {
    await writeFile(
      englishPath,
      JSON.stringify({ title: 'Sign in', onlyInEnglish: 'English only text' }),
      'utf8'
    )
    await writeFile(arabicPath, JSON.stringify({ title: 'تسجيل الدخول' }), 'utf8')
    await i18nManager.reloadTranslations()

    const { pageMessages: arabicMessages } = pageMessages(i18nManager.locale('ar'), 'ac4_temp')

    assert.deepEqual(arabicMessages, {
      'ac4_temp.title': 'تسجيل الدخول',
      'ac4_temp.onlyInEnglish': 'English only text',
    })

    assert.equal(
      pageMessages(i18nManager.locale('en'), 'ac4_temp').pageMessages['ac4_temp.title'],
      'Sign in'
    )
  } finally {
    await rm(englishPath, { force: true })
    await rm(arabicPath, { force: true })
    await i18nManager.reloadTranslations()
  }
})
