import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import {
  avatarAccessories,
  avatarColors,
  avatarEyes,
  avatarMouths,
  avatarPalettes,
  avatarShapes,
  defaultAvatarPreset,
  isValidAvatarPreset,
  parseAvatarPreset,
  randomAvatarPreset,
  serializeAvatarPreset,
} from '#theme/avatar_parts'

test.group('Avatar parts catalog (K025)', () => {
  test('ACC-28: allowed ids match the Avatar mockups', ({ assert }) => {
    assert.deepEqual([...avatarShapes], ['round', 'drop', 'blob', 'squircle'])
    assert.deepEqual([...avatarEyes], ['dots', 'happy', 'curious', 'sleepy'])
    assert.deepEqual([...avatarMouths], ['smile', 'grin', 'open', 'flat'])
    assert.deepEqual([...avatarAccessories], ['none', 'glasses', 'headset', 'sprout', 'bow'])
    assert.deepEqual([...avatarColors], ['accent', 'sky', 'mint', 'peach', 'lilac', 'sun'])
    assert.deepEqual(defaultAvatarPreset, {
      shape: 'blob',
      eyes: 'dots',
      mouth: 'smile',
      accessory: 'none',
      color: 'accent',
    })
  })

  test('ACC-28: serialization round-trips through parse', ({ assert }) => {
    const preset = {
      shape: 'drop' as const,
      eyes: 'curious' as const,
      mouth: 'open' as const,
      accessory: 'headset' as const,
      color: 'mint' as const,
    }
    const serialized = serializeAvatarPreset(preset)
    assert.equal(
      serialized,
      '{"shape":"drop","eyes":"curious","mouth":"open","accessory":"headset","color":"mint"}'
    )
    assert.deepEqual(parseAvatarPreset(serialized), preset)
  })

  test('ACC-28: parse falls back per-part for partial and invalid stored values', ({ assert }) => {
    // Empty K024 sentinel and garbage resolve to the builder defaults.
    assert.deepEqual(parseAvatarPreset(''), defaultAvatarPreset)
    assert.deepEqual(parseAvatarPreset(null), defaultAvatarPreset)
    assert.deepEqual(parseAvatarPreset('not-json'), defaultAvatarPreset)
    assert.deepEqual(parseAvatarPreset(undefined), defaultAvatarPreset)

    // A partial stored value keeps its valid parts.
    assert.deepEqual(parseAvatarPreset('{"shape":"round","eyes":"nope"}'), {
      shape: 'round',
      eyes: 'dots',
      mouth: 'smile',
      accessory: 'none',
      color: 'accent',
    })
    assert.deepEqual(parseAvatarPreset({ shape: 'squircle', color: 'lilac', mouth: 'bogus' }), {
      shape: 'squircle',
      eyes: 'dots',
      mouth: 'smile',
      accessory: 'none',
      color: 'lilac',
    })
  })

  test('ACC-28: strict validity rejects bad part ids but keeps the empty sentinel', ({
    assert,
  }) => {
    assert.isTrue(isValidAvatarPreset(''))
    assert.isTrue(
      isValidAvatarPreset(
        '{"shape":"blob","eyes":"dots","mouth":"smile","accessory":"none","color":"sun"}'
      )
    )
    assert.isFalse(isValidAvatarPreset('{"shape":"hexagon"}'))
    assert.isFalse(
      isValidAvatarPreset(
        '{"shape":"blob","eyes":"dots","mouth":"smile","accessory":"none","color":"pink"}'
      )
    )
    assert.isFalse(isValidAvatarPreset('garbage'))
    assert.isFalse(isValidAvatarPreset('{"shape":"blob","eyes":"dots"}'))
  })

  test('ACC-28: palettes expose hexes for THM-11 and accent stays token-based', ({ assert }) => {
    assert.deepEqual(avatarPalettes.sky, { light: '#cfe8ff', mid: '#6fb2ff', strong: '#2f7fe0' })
    assert.deepEqual(avatarPalettes.mint, {
      light: '#d4f7e6',
      mid: '#6fd3a4',
      strong: '#1f9a63',
    })
    assert.deepEqual(avatarPalettes.peach, {
      light: '#ffe2d2',
      mid: '#ffaa86',
      strong: '#e2643a',
    })
    assert.deepEqual(avatarPalettes.lilac, {
      light: '#eadfff',
      mid: '#b49bff',
      strong: '#6d4ae0',
    })
    assert.deepEqual(avatarPalettes.sun, {
      light: '#fff3c4',
      mid: '#ffd25e',
      strong: '#d99a00',
    })
    assert.notProperty(avatarPalettes, 'accent')
  })

  test('ACC-28: random preset always picks allowed ids', ({ assert }) => {
    for (const value of [0, 0.25, 0.5, 0.99]) {
      const preset = randomAvatarPreset(() => value)
      assert.include([...avatarShapes], preset.shape)
      assert.include([...avatarEyes], preset.eyes)
      assert.include([...avatarMouths], preset.mouth)
      assert.include([...avatarAccessories], preset.accessory)
      assert.include([...avatarColors], preset.color)
      assert.isTrue(isValidAvatarPreset(serializeAvatarPreset(preset)))
    }
  })

  test('UI-42: reduced-motion suppression covers avatar animations', async ({ assert }) => {
    const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')
    assert.include(css, '@media (prefers-reduced-motion: reduce)')
    assert.include(css, '[data-motion="reduced"] .assistant-avatar')
    assert.include(css, '.assistant-avatar.paused')
    assert.include(css, '@keyframes agav-float')
    assert.include(css, '@keyframes agav-spin')
  })

  test('ACC-28: avatar components use shared common keys present in both locales', async ({
    assert,
  }) => {
    const readJson = async (path: string) =>
      JSON.parse(await readFile(app.makePath(path), 'utf8')) as Record<string, unknown>
    const en = await readJson('resources/lang/en/common.json')
    const ar = await readJson('resources/lang/ar/common.json')
    const enAssistant = en.assistant as Record<string, Record<string, string>>
    const arAssistant = ar.assistant as Record<string, Record<string, string>>
    for (const state of ['idle', 'working', 'workingOn', 'paused']) {
      assert.isString(enAssistant.status[state])
      assert.isString(arAssistant.status[state])
    }
    assert.isString(enAssistant.builder.random)
    assert.isString(arAssistant.builder.random)
    assert.notEqual(enAssistant.builder.random, arAssistant.builder.random)
  })
})
