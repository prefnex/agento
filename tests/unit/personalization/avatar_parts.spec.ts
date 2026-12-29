import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import {
  avatarColors,
  avatarEyewear,
  avatarHeadwear,
  avatarLooks,
  avatarOutfits,
  defaultAvatarPreset,
  isValidAvatarPreset,
  parseAvatarPreset,
  serializeAvatarPreset,
} from '#theme/avatar_parts'

test.group('Assistant avatar look (ACC-28)', () => {
  test('every look, color and accessory round-trips, and unknown ones are refused', ({
    assert,
  }) => {
    const presets = [
      ...Object.values(avatarLooks).map((look) => ({ ...defaultAvatarPreset, ...look })),
      ...avatarColors.map((color) => ({ ...defaultAvatarPreset, color })),
      ...avatarHeadwear.map((headwear) => ({ ...defaultAvatarPreset, headwear })),
      ...avatarEyewear.map((eyewear) => ({ ...defaultAvatarPreset, eyewear })),
      ...avatarOutfits.map((outfit) => ({ ...defaultAvatarPreset, outfit })),
    ]
    for (const preset of presets) {
      const serialized = serializeAvatarPreset(preset)
      assert.deepEqual(parseAvatarPreset(serialized), preset)
      assert.isTrue(isValidAvatarPreset(serialized))
    }
    assert.isTrue(isValidAvatarPreset(''))
    assert.isTrue(isValidAvatarPreset('{"color":"mint"}'))
    for (const raw of [
      '{"color":"plaid"}',
      '{"color":"mint","headwear":"anchor"}',
      '{"color":"mint","eyewear":"monocle"}',
      '{"color":"mint","outfit":"tartan"}',
      '{}',
      'garbage',
    ]) {
      assert.isFalse(isValidAvatarPreset(raw), raw)
    }
  })

  test('older stored avatars keep their color, or fall back to the original look', ({ assert }) => {
    const built = (color: string) =>
      `{"shape":"drop","eyes":"happy","mouth":"grin","accessory":"bow","color":"${color}"}`
    assert.deepEqual(parseAvatarPreset(built('peach')), { ...defaultAvatarPreset, color: 'peach' })
    for (const raw of [built('accent'), '', null, undefined, 'not-json', '{"color":"nope"}']) {
      assert.deepEqual(parseAvatarPreset(raw), defaultAvatarPreset)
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
    for (const [group, keys] of [
      ['colors', avatarColors],
      ['looks', Object.keys(avatarLooks)],
      ['headwear', avatarHeadwear],
      ['eyewear', avatarEyewear],
      ['outfits', avatarOutfits],
    ] as const) {
      for (const key of ['title', ...keys]) {
        assert.isString(enAssistant[group][key], `en ${group}.${key}`)
        assert.isString(arAssistant[group][key], `ar ${group}.${key}`)
      }
    }
  })
})
