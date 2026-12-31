import { test } from '@japa/runner'
import { spokenLanguage } from '#services/voice/spoken_language'

const said = (text: string, inputType = 'text', role = 'user') => ({ role, inputType, text })

test.group('Spoken language (T308 LVC-11)', () => {
  test('English screens never make Arabic speech be written as English', ({ assert }) => {
    // Nothing to go by: the model finds out by itself.
    assert.isUndefined(spokenLanguage('en', []))
    assert.equal(spokenLanguage('ar', []), 'ar')
    // The chat tells more than the screens do, both ways.
    assert.equal(spokenLanguage('en', [said('افتح لي VS Code')]), 'ar')
    assert.isUndefined(spokenLanguage('ar', [said('Open the calendar please')]))
    // What was heard wrong before is no evidence.
    assert.equal(
      spokenLanguage('en', [
        said('Esmeke Evesha.', 'voice'),
        said('أنا مساعدك', 'text', 'assistant'),
      ]),
      'ar'
    )
  })
})
