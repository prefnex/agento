import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import UserPreference from '#models/user_preference'
import ThemeService, { resolveFromAvatarBrand } from '#services/appearance/theme_service'
import ThemeSettingsService, {
  type AdminThemeInput,
} from '#services/settings/theme_settings_service'
import ThemeChoiceNotAllowedException from '#exceptions/appearance/theme_choice_not_allowed_exception'
import CustomAccentContrastException from '#exceptions/appearance/custom_accent_contrast_exception'
import { accents, accentNames, presetNames, type Theme } from '#theme/defaults'
import { resolveTheme } from '#theme/resolve_theme'
import {
  ON_BRAND,
  checkAccentContrast,
  contrastRatio,
  readableAvatarAccent,
  readableShade,
} from '#theme/contrast'
import { avatarPalettes, serializeAvatarPreset } from '#theme/avatar_parts'

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Theme User',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    ...overrides,
  })
}

function adminThemeInput(overrides: Partial<AdminThemeInput> = {}): AdminThemeInput {
  return {
    default: { accent: 'blue', preset: 'soft', glass: 'on', mode: 'system' },
    custom: null,
    customAccent: null,
    allow: {
      userChoice: true,
      accents: [...accentNames, 'from_avatar'],
      presets: [...presetNames],
    },
    ...overrides,
  }
}

const SEMANTIC_HEXES = ['#d92d20', '#ff6b5e', '#1a7f37', '#4ac26b', '#b54708', '#f5a524']

test.group('Theme engine service & contrast (K026)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC3: contrast check passes readable pairs and rejects unreadable ones per scheme with structured reasons', async ({
    assert,
  }) => {
    const readable = checkAccentContrast(accents.blue.light, accents.blue.dark)
    assert.isTrue(readable.ok)
    assert.isAtLeast(readable.lightRatio, 4.5)
    assert.isAtLeast(readable.darkRatio, 4.5)
    assert.deepEqual(readable.reasons, [])

    const washedOut = checkAccentContrast('#ffffff', accents.blue.dark)
    assert.isFalse(washedOut.ok)
    assert.include(washedOut.reasons, 'too_light_in_light_mode')

    const murky = checkAccentContrast(accents.blue.light, '#0b0b0c')
    assert.isFalse(murky.ok)
    assert.include(murky.reasons, 'too_dark_in_dark_mode')

    const invalid = checkAccentContrast('not-a-color', accents.blue.dark)
    assert.isFalse(invalid.ok)
    assert.deepEqual(invalid.reasons, ['invalid_color'])
  })

  test('AC3/AC4: readable shade adjustment and avatar-derived accents guarantee 4.5:1 in both schemes', async ({
    assert,
  }) => {
    const lightened = readableShade('#ffffff', ON_BRAND.light)
    assert.isAtLeast(contrastRatio(ON_BRAND.light, lightened), 4.5)

    for (const palette of Object.values(avatarPalettes)) {
      const brand = readableAvatarAccent(palette)
      assert.isAtLeast(contrastRatio(ON_BRAND.light, brand.light), 4.5)
      assert.isAtLeast(contrastRatio(ON_BRAND.dark, brand.dark), 4.5)
    }

    const fromSky = resolveFromAvatarBrand(
      serializeAvatarPreset({
        shape: 'blob',
        eyes: 'dots',
        mouth: 'smile',
        accessory: 'none',
        color: 'sky',
      })
    )
    assert.exists(fromSky)
    assert.isAtLeast(contrastRatio(ON_BRAND.light, fromSky!.light), 4.5)
    assert.isAtLeast(contrastRatio(ON_BRAND.dark, fromSky!.dark), 4.5)

    // K026-Q1=A: the 'accent' avatar part has no fixed hex, so it resolves to null (admin default).
    const fromAccent = resolveFromAvatarBrand(
      serializeAvatarPreset({
        shape: 'blob',
        eyes: 'dots',
        mouth: 'smile',
        accessory: 'none',
        color: 'accent',
      })
    )
    assert.isNull(fromAccent)
  })

  test('AC1: three-layer precedence defaults -> admin -> user, guest cookie mode overrides admin mode only', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('layer-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('layer-user@test.local')

    // Layer 1: code defaults only.
    const defaultsOnly = await themes.resolve({})
    assert.equal(defaultsOnly.attributes['data-accent'], 'blue')
    assert.equal(defaultsOnly.attributes['data-mode'], 'system')

    // Layer 2: admin instance theme.
    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'violet', preset: 'round', glass: 'on', mode: 'dark' },
      })
    )
    const guest = await themes.resolve({})
    assert.equal(guest.attributes['data-accent'], 'violet')
    assert.equal(guest.attributes['data-mode'], 'dark')
    assert.equal(guest.variables['--radius-density'], '1.5')

    // Guest cookie changes the mode only, never the accent.
    const guestCookie = await themes.resolve({ guestMode: 'light' })
    assert.equal(guestCookie.attributes['data-mode'], 'light')
    assert.equal(guestCookie.attributes['data-accent'], 'violet')

    // Layer 3: signed-in user preference wins over the admin layer.
    await themes.saveUserAppearance(
      { userId: user.id, via: 'dashboard' },
      { themeMode: 'light', themeAccent: 'teal', themePreset: 'compact' }
    )
    const signedIn = await themes.resolve({ userId: user.id, guestMode: 'dark' })
    assert.equal(signedIn.attributes['data-accent'], 'teal')
    assert.equal(signedIn.attributes['data-mode'], 'light')
    assert.equal(signedIn.variables['--radius-density'], '0.75')
  })

  test('AC2: revoking an accent or locking user choice falls back to the admin default without mutating the row', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('revoke-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('revoke-user@test.local')

    await themes.saveUserAppearance(
      { userId: user.id, via: 'dashboard' },
      { themeAccent: 'teal', themePreset: 'compact', reduceTransparency: true, reduceMotion: true }
    )

    // Admin removes teal from the allow list: clean fallback, row untouched.
    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'violet', preset: 'soft', glass: 'on', mode: 'system' },
        allow: {
          userChoice: true,
          accents: [...accentNames.filter((name) => name !== 'teal'), 'from_avatar'],
          presets: [...presetNames],
        },
      })
    )
    const revoked = await themes.resolve({ userId: user.id })
    assert.equal(revoked.attributes['data-accent'], 'violet')

    const stored = await UserPreference.findByOrFail('userId', user.id)
    assert.equal(stored.themeAccent, 'teal')
    assert.equal(stored.themePreset, 'compact')

    // Locking user choice falls back for accent/preset but accessibility always applies.
    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'orange', preset: 'round', glass: 'on', mode: 'system' },
        allow: {
          userChoice: false,
          accents: [...accentNames, 'from_avatar'],
          presets: [...presetNames],
        },
      })
    )
    const locked = await themes.resolve({ userId: user.id })
    assert.equal(locked.attributes['data-accent'], 'orange')
    assert.equal(locked.attributes['data-glass'], 'reduced')
    assert.equal(locked.attributes['data-motion'], 'reduced')

    const stillStored = await UserPreference.findByOrFail('userId', user.id)
    assert.equal(stillStored.themeAccent, 'teal')
    assert.equal(stillStored.themePreset, 'compact')
  })

  test('AC3: a custom admin accent below 4.5:1 in either scheme is rejected with structured reasons, a readable one applies', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('custom-admin@test.local', { role: 'instance_admin' })

    let caught: unknown = null
    try {
      await settings.save(
        { userId: admin.id, via: 'admin' },
        adminThemeInput({
          default: { accent: 'custom', preset: 'soft', glass: 'on', mode: 'system' },
          customAccent: { light: '#ffffff', dark: '#0b0b0c' },
        })
      )
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, CustomAccentContrastException)
    assert.include((caught as CustomAccentContrastException).reasons, 'too_light_in_light_mode')
    assert.include((caught as CustomAccentContrastException).reasons, 'too_dark_in_dark_mode')

    const unchanged = await settings.getSettings()
    assert.isNull(unchanged.customAccent)
    assert.notEqual(unchanged.default.accent, 'custom')

    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'custom', preset: 'soft', glass: 'on', mode: 'system' },
        customAccent: { light: '#0a66d9', dark: '#4c9bff' },
      })
    )
    const guest = await themes.resolve({})
    assert.equal(guest.attributes['data-accent'], 'custom')
    assert.equal(guest.variables['--brand-light'], '#0a66d9')
    assert.equal(guest.variables['--brand-dark'], '#4c9bff')
  })

  test('AC4: from_avatar resolves to a readable brand, and to the admin default when the avatar color is accent', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('avatar-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('avatar-user@test.local')

    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'violet', preset: 'soft', glass: 'on', mode: 'system' },
      })
    )
    await themes.saveUserAppearance(
      { userId: user.id, via: 'dashboard' },
      { themeAccent: 'from_avatar' }
    )

    const skyPreset = serializeAvatarPreset({
      shape: 'round',
      eyes: 'happy',
      mouth: 'smile',
      accessory: 'none',
      color: 'mint',
    })
    const fromAvatar = await themes.resolve({ userId: user.id, avatarPreset: skyPreset })
    assert.equal(fromAvatar.attributes['data-accent'], 'custom')
    assert.exists(fromAvatar.variables['--brand-light'])
    assert.isAtLeast(contrastRatio(ON_BRAND.light, fromAvatar.variables['--brand-light']!), 4.5)
    assert.isAtLeast(contrastRatio(ON_BRAND.dark, fromAvatar.variables['--brand-dark']!), 4.5)

    const accentPart = serializeAvatarPreset({
      shape: 'round',
      eyes: 'happy',
      mouth: 'smile',
      accessory: 'none',
      color: 'accent',
    })
    const fallback = await themes.resolve({ userId: user.id, avatarPreset: accentPart })
    assert.equal(fallback.attributes['data-accent'], 'violet')
    assert.isUndefined(fallback.variables['--brand-light'])
  })

  test('AC3: semantic status colors never change with the accent (THM-02)', async ({ assert }) => {
    for (const accent of accentNames) {
      const source: Theme = { accent, preset: 'soft', glass: 'on', mode: 'light' }
      const resolved = resolveTheme('light', source)
      for (const hex of SEMANTIC_HEXES) {
        assert.isFalse(resolved.style.includes(hex), `${accent} leaked semantic ${hex}`)
      }
      assert.isUndefined(resolved.variables['--destructive'])
      assert.isUndefined(resolved.variables['--success'])
      assert.isUndefined(resolved.variables['--warning'])
    }

    const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')
    for (const line of css.split('\n')) {
      if (
        line.includes('--destructive:') ||
        line.includes('--success:') ||
        line.includes('--warning:')
      ) {
        assert.isFalse(line.includes('data-accent'), `semantic token scoped to an accent: ${line}`)
      }
    }
  })

  test('AC5: reduce transparency and reduce motion emit data-glass/data-motion reduced', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const user = await createUser('reduced@test.local')

    await themes.saveUserAppearance(
      { userId: user.id, via: 'dashboard' },
      { reduceTransparency: true, reduceMotion: true }
    )

    const resolved = await themes.resolve({ userId: user.id })
    assert.equal(resolved.attributes['data-glass'], 'reduced')
    assert.equal(resolved.attributes['data-motion'], 'reduced')

    const guest = await themes.resolve({})
    assert.equal(guest.attributes['data-glass'], 'on')
    assert.equal(guest.attributes['data-motion'], 'on')

    // K026-R1: the attribute counterpart of the global reduced-motion
    // rule lives in @layer base with the same duration overrides.
    const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')
    const layerBase = css.slice(css.lastIndexOf('@layer base'))
    assert.isTrue(
      /\[data-motion="reduced"\][\s\S]*?animation-duration:\s*1ms\s*!important;[\s\S]*?transition-duration:\s*1ms\s*!important;/.test(
        layerBase
      ),
      'missing [data-motion="reduced"] global duration rule in @layer base'
    )
  })

  test('AC1: admin custom knobs override the preset radius, density and font', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('knobs-admin@test.local', { role: 'instance_admin' })

    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        default: { accent: 'blue', preset: 'soft', glass: 'on', mode: 'system' },
        custom: { radius: 0.5, density: 'compact', font: 'readex' },
      })
    )

    const resolved = await themes.resolve({})
    assert.equal(resolved.variables['--radius-density'], '0.5')
    assert.equal(resolved.variables['--spacing-density'], '0.875')
    assert.include(resolved.variables['--app-font']!, 'Readex Pro')
  })

  test('AC2/AC4: user saves are clamped to the live allow lists and custom accents are admin-only', async ({
    assert,
  }) => {
    const themes = await app.container.make(ThemeService)
    const settings = await app.container.make(ThemeSettingsService)
    const admin = await createUser('clamp-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('clamp-user@test.local')

    await settings.save(
      { userId: admin.id, via: 'admin' },
      adminThemeInput({
        allow: {
          userChoice: true,
          accents: ['blue', 'violet'],
          presets: ['soft'],
        },
      })
    )

    await assert.rejects(
      () =>
        themes.saveUserAppearance({ userId: user.id, via: 'dashboard' }, { themeAccent: 'pink' }),
      ThemeChoiceNotAllowedException
    )
    await assert.rejects(
      () =>
        themes.saveUserAppearance({ userId: user.id, via: 'dashboard' }, { themePreset: 'sharp' }),
      ThemeChoiceNotAllowedException
    )
    // 'custom' is not a user-selectable accent value at all (UI-10).
    await assert.rejects(() =>
      themes.saveUserAppearance({ userId: user.id, via: 'dashboard' }, { themeAccent: 'custom' })
    )

    const row = await UserPreference.findBy('userId', user.id)
    assert.isNull(row)
  })
})
