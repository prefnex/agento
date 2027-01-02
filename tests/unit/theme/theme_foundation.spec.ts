import { test } from '@japa/runner'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import { themeDefaults } from '#theme/defaults'
import { resolveTheme } from '#theme/resolve_theme'

async function sourceFiles(
  dir: string,
  extensions: readonly string[] = ['.ts', '.tsx']
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await sourceFiles(path, extensions)))
    else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) files.push(path)
  }
  return files.sort()
}

test('AC1: app.css is tokens.md section 7 and has no starter class', async ({ assert }) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')

  assert.include(css, '--color-*: initial')
  assert.include(css, '@import "@fontsource/ibm-plex-sans-arabic/400.css"')
  assert.include(css, '@custom-variant dark (&:where([data-scheme="dark"]')
  assert.include(css, '--radius-md: calc(10px * var(--radius-density))')
  assert.isFalse(/(^|\n)\.btn\b/.test(css), 'starter .btn class is still present')
  assert.isFalse(/(^|\n)\.card\s*\{/.test(css), 'starter .card class is still present')
  assert.isFalse(css.includes('.field__input'), 'starter field classes are still present')
})

test('AC1: no component in inertia/ uses a raw color', async ({ assert }) => {
  const rawColor =
    /#[0-9a-fA-F]{3,8}\b|rgb\(|style=\{\{\s*color|rounded-\[|p-\[|shadow-(sm|md|lg)\b/
  const directional = /(^|[\s"'(])(ml|mr|pl|pr|left|right)-|(^|[\s"'(])text-(left|right)(?![\w-])/
  const offenders: string[] = []

  for (const file of await sourceFiles(app.makePath('inertia'))) {
    // brand_icons.tsx is a logo asset module: its fills are the
    // services' own brand colors (data), not theme tokens.
    if (file.endsWith('brand_icons.tsx')) continue
    // The ink of the picture editor becomes part of the picture that is sent,
    // so it must not change with the theme of who draws.
    if (file.endsWith('image_marks.ts')) continue
    const source = await readFile(file, 'utf8')
    if (rawColor.test(source) || directional.test(source)) offenders.push(file)
  }

  assert.deepEqual(offenders, [])
})

test('AC4: no hard-coded JSX text in pages, layouts or components', async ({ assert }) => {
  const offenders: string[] = []
  const dirs = ['inertia/pages', 'inertia/layouts', 'inertia/components']

  for (const dir of dirs) {
    for (const file of await sourceFiles(app.makePath(dir), ['.tsx'])) {
      // Brand glyphs (calendar "31", Notion "N") are drawn text in
      // logo assets, not hard-coded UI copy.
      if (file.endsWith('brand_icons.tsx')) continue
      const raw = await readFile(file, 'utf8')
      const source = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)[ \t]*\/\/.*$/gm, '$1')

      for (const match of source.matchAll(/>([^<>]*)</g)) {
        const content = match[1] ?? ''
        const text = content.trim()
        if (!text || text === 'Agento') continue
        if (/[{}()=;:"'/\\*,&?]/.test(content)) continue
        if (!/[\p{L}]/u.test(content)) continue
        if (!/^[\p{L}\p{N}\p{P}\s]+$/u.test(content)) continue
        offenders.push(`${file}: ${JSON.stringify(text)}`)
      }
    }
  }

  assert.deepEqual(offenders, [])
})

test('AC6: reduced transparency and reduced motion fallbacks are in the CSS', async ({
  assert,
}) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')

  assert.include(css, '[data-glass="reduced"]')
  assert.include(css, '@media (prefers-reduced-transparency: reduce)')
  assert.include(css, '@media (prefers-reduced-motion: reduce)')
})

test('AC8: the progress bar uses --brand', async ({ assert }) => {
  const source = await readFile(app.makePath('inertia/app.tsx'), 'utf8')

  assert.include(source, "'var(--brand)'")
  assert.isFalse(/#[0-9a-fA-F]{3,8}\b/.test(source), 'progress color is a raw value')
  assert.isFalse(/rgb\(/.test(source))
})

test('K009 review fixes: error icon, touch targets, glass-thick auth, reactive toaster', async ({
  assert,
}) => {
  const field = await readFile(app.makePath('inertia/components/ui/field.tsx'), 'utf8')
  const toggle = await readFile(app.makePath('inertia/components/ui/toggle.tsx'), 'utf8')
  const authLayout = await readFile(app.makePath('inertia/layouts/auth.tsx'), 'utf8')
  const sonner = await readFile(app.makePath('inertia/components/ui/sonner.tsx'), 'utf8')
  const edgeLayout = await readFile(app.makePath('resources/views/inertia_layout.edge'), 'utf8')

  assert.include(field, 'CircleAlert')
  assert.include(toggle, "default: 'h-11 min-w-11 px-4'")
  assert.include(authLayout, 'glass-thick')
  assert.include(sonner, 'MutationObserver')
  assert.include(edgeLayout, 'Agento')
  assert.isFalse(edgeLayout.includes('AdonisJS'))
})

test('K092: the core landing copy has no Cloud plans, prices or waitlist', async ({ assert }) => {
  const arHome = await readFile(app.makePath('resources/lang/ar/home.json'), 'utf8')
  const enHome = await readFile(app.makePath('resources/lang/en/home.json'), 'utf8')

  assert.isFalse(
    /\b(plans|pricing|prices?|subscriptions?|billing|waitlist|invites?)\b/i.test(enHome),
    'core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
  // "الدفع" alone is allowed: the page says the assistant asks before paying.
  assert.isFalse(
    /(باقات|باقة|اشتراك|تسعير|أسعار|قائمة انتظار|دعوات)/.test(arHome),
    'Arabic core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
})

test('K092: header has the section links, switchers stay in the footer', async ({ assert }) => {
  const layout = await readFile(app.makePath('inertia/layouts/public.tsx'), 'utf8')
  const header = await readFile(
    app.makePath('inertia/components/landing/landing_header.tsx'),
    'utf8'
  )
  const footer = layout.slice(layout.indexOf('<footer'), layout.indexOf('</footer>'))
  const landingDir = app.makePath('inertia/components/landing')
  const landingFiles = await sourceFiles(landingDir)
  const landingSources = await Promise.all(landingFiles.map((file) => readFile(file, 'utf8')))
  const sections = landingSources.join('\n')

  for (const id of ['try', 'services', 'channels', 'ideas', 'faq']) {
    assert.include(header, `href: '#${id}'`)
    assert.include(sections, `id="${id}"`, `the header links to #${id}, which no section has`)
  }
  assert.isFalse(header.includes('LocaleSwitcher'), 'header must not hold LocaleSwitcher')
  assert.isFalse(header.includes('ModeSwitcher'), 'header must not hold ModeSwitcher')
  assert.include(footer, 'LocaleSwitcher')
  assert.include(footer, 'ModeSwitcher')
})

test('K092: every start button goes through StartLink, which sends signed-in users to chats', async ({
  assert,
}) => {
  const landing = 'inertia/components/landing'
  const startLink = await readFile(app.makePath(`${landing}/start_link.tsx`), 'utf8')
  assert.match(startLink, /if \(signedIn\) \{\s*return \(\s*<Link route="chats\.index"/)

  for (const file of ['landing_header', 'hero', 'closing_section']) {
    const source = await readFile(app.makePath(`${landing}/${file}.tsx`), 'utf8')
    assert.include(source, '<StartLink')
    assert.isFalse(source.includes('new_account.create'), `${file} bypasses StartLink`)
  }
  const header = await readFile(app.makePath(`${landing}/landing_header.tsx`), 'utf8')
  assert.include(header, 'const showSignIn = !signedIn && registrationOpen')
})

test('K092: the landing motion stops with reduced motion and its CSS has no hex color', async ({
  assert,
}) => {
  const css = await readFile(app.makePath('inertia/css/landing.css'), 'utf8')

  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.sphere-wave \{ animation: none !important; \}/
  )
  assert.include(css, '[data-motion="reduced"] .landing-sphere .sphere-flow')
  assert.include(css, '[data-glass="reduced"] .landing-header::before { backdrop-filter: none;')
  assert.isFalse(/#[0-9a-fA-F]{3,8}\b/.test(css), 'landing.css uses a raw hex color')
  assert.isFalse(/https?:\/\//.test(css), 'landing.css references an outside host')
})

test('K013-AC5: home.json has the same keys in ar and en and every key is used', async ({
  assert,
}) => {
  const flatten = (value: unknown, prefix = ''): string[] => {
    if (value === null || typeof value !== 'object') return [prefix]
    return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) =>
      flatten(nested, prefix ? `${prefix}.${key}` : key)
    )
  }

  const enHome = JSON.parse(
    await readFile(app.makePath('resources/lang/en/home.json'), 'utf8')
  ) as Record<string, unknown>
  const arHome = JSON.parse(
    await readFile(app.makePath('resources/lang/ar/home.json'), 'utf8')
  ) as Record<string, unknown>

  const enKeys = flatten(enHome).sort()
  const arKeys = flatten(arHome).sort()
  assert.deepEqual(arKeys, enKeys)

  const inertiaFiles = await sourceFiles(app.makePath('inertia'))
  const inertiaContents = await Promise.all(inertiaFiles.map((file) => readFile(file, 'utf8')))
  const inertiaSources = inertiaContents.join('\n')

  for (const key of enKeys) {
    if (key === 'title' || key === 'description') continue
    assert.include(inertiaSources, `home.${key}`, `home.${key} is not used in inertia/`)
  }
})

test('K013-AC6: the logo link has a 44px minimum hit area', async ({ assert }) => {
  const logo = await readFile(app.makePath('inertia/components/common/logo.tsx'), 'utf8')

  assert.include(logo, 'min-h-11')
  assert.include(logo, 'min-w-11')
})

test('K026-R2: ModeSwitcher hides for signed-in users and stays for guests', async ({ assert }) => {
  const source = await readFile(app.makePath('inertia/components/common/mode_switcher.tsx'), 'utf8')

  assert.include(source, 'page.props.user')
  assert.include(source, 'signedInUser')
  assert.include(source, 'return null')
})

test('AC3: defaults.ts drives the render', ({ assert }) => {
  assert.deepEqual(themeDefaults, {
    accent: 'blue',
    preset: 'soft',
    glass: 'on',
    mode: 'system',
  })

  const fromDefaults = resolveTheme()
  assert.deepEqual(fromDefaults.attributes, {
    'data-mode': 'system',
    'data-scheme': 'light',
    'data-accent': 'blue',
    'data-glass': 'on',
    'data-motion': 'on',
  })
  assert.include(fromDefaults.style, '--radius-density:1')
  assert.include(fromDefaults.style, '--spacing-density:1')
  assert.include(fromDefaults.style, '--app-font:')
  assert.include(fromDefaults.style, 'IBM Plex Sans Arabic')

  const fromDouble = resolveTheme('dark', {
    accent: 'violet',
    preset: 'round',
    glass: 'reduced',
    mode: 'system',
  })
  assert.deepEqual(fromDouble.attributes, {
    'data-mode': 'dark',
    'data-scheme': 'dark',
    'data-accent': 'violet',
    'data-glass': 'reduced',
    'data-motion': 'on',
  })
  assert.include(fromDouble.style, '--radius-density:1.5')
  assert.include(fromDouble.style, '--spacing-density:1.125')
  assert.include(fromDouble.style, 'Readex Pro')

  const invalidCookie = resolveTheme('neon')
  assert.equal(invalidCookie.attributes['data-mode'], 'system')
  assert.equal(invalidCookie.attributes['data-scheme'], 'light')
})

test('K027-AC2/K028-AC1-AC3/K032: flat dim backdrop, glass-thick settings panel, thin token scrollbars', async ({
  assert,
}) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')
  const dialog = await readFile(app.makePath('inertia/components/ui/dialog.tsx'), 'utf8')
  const settingsShell = await readFile(
    app.makePath('inertia/components/common/settings_shell.tsx'),
    'utf8'
  )

  // K028 supersedes K027-AC1: no backdrop blur at all, flat bg-black/10 dim + slot retained.
  assert.isFalse(dialog.includes('backdrop-blur'), 'dialog backdrop still carries a blur class')
  assert.include(dialog, 'bg-black/10')
  assert.isFalse(dialog.includes('bg-black/30'), 'old dim is still present')
  assert.include(dialog, 'data-slot="dialog-backdrop"')

  // K032 supersedes the K028-AC2 solid panel: the shared DialogContent base
  // glass-thick applies to the settings panel again, with no solid override
  // in settings_shell. The K028 flat backdrop assertions above stay.
  assert.include(dialog, 'glass-thick')
  assert.isFalse(settingsShell.includes('bg-card!'), 'K032: solid panel override returned')
  assert.isFalse(
    settingsShell.includes('backdrop-blur-none!'),
    'K032: blur-killing panel override returned'
  )
  assert.include(settingsShell, 'rounded-xl')

  // K028-AC3: sidebar active item is a neutral pill, no brand fill.
  assert.isFalse(settingsShell.includes('bg-brand-soft'), 'settings nav still uses bg-brand-soft')
  assert.include(settingsShell, 'bg-accent text-accent-foreground')

  // AC2: standard thin scrollbar with a token-mixed thumb color.
  assert.include(css, 'scrollbar-width: thin')
  const scrollbarColor = css.match(/scrollbar-color:\s*([^;]+);/)?.[1] ?? ''
  assert.include(scrollbarColor, 'color-mix')
  assert.include(scrollbarColor, 'var(--foreground)')

  // AC2: WebKit bar is 6px (<= 8px), transparent track, token thumb.
  const barWidth = Number(
    css.match(/::-webkit-scrollbar\s*\{[^}]*width:\s*(\d+)px/)?.[1] ?? Number.NaN
  )
  assert.isTrue(barWidth > 0 && barWidth <= 8, `webkit scrollbar width ${barWidth} exceeds 8px`)
  assert.include(css, '::-webkit-scrollbar-track { background: transparent; }')
  const thumb = css.match(/::-webkit-scrollbar-thumb\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.include(thumb, 'color-mix')
  assert.include(thumb, 'var(--foreground)')
  assert.include(thumb, 'border-radius: var(--radius-pill)')

  // The scrollbar rules add no hex literals (tokens only).
  const scrollbarSection = css.slice(css.indexOf('Thin token-colored scrollbars'))
  assert.isFalse(
    /#[0-9a-fA-F]{3,8}\b/.test(scrollbarSection),
    'scrollbar rules use a raw hex color'
  )
})

test('AC5: no font or asset from an outside host', async ({ assert }) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')

  assert.isFalse(/https?:\/\//.test(css), 'app.css references an outside host')
  assert.isFalse(/url\(\s*['"]?https?:/.test(css))
})

test('K030: select popup disables alignItemWithTrigger so side placement anchors it in dialogs', async ({
  assert,
}) => {
  const select = await readFile(app.makePath('inertia/components/ui/select.tsx'), 'utf8')

  // Mechanism: Base UI's default align-with-trigger mode ignores
  // side/align/sideOffset and, with this wrapper's Popup-level max-h-72
  // scrollport, pinned long-list popups (selected item at the end, e.g.
  // UTC) to the viewport top inside the Settings dialog. The wrapper must
  // default it off and forward it to the Positioner (overridable by callers).
  assert.include(select, 'alignItemWithTrigger = false')
  assert.include(select, 'alignItemWithTrigger={alignItemWithTrigger}')

  // Declared placement defaults stay: below the trigger, start-aligned,
  // 4px offset — Floating UI flips above the trigger when space is short.
  assert.include(select, "side = 'bottom'")
  assert.include(select, "align = 'start'")
  assert.include(select, 'sideOffset = 4')

  // Visual classes unchanged: portal at body, z-60 positioner, glass popup.
  assert.include(select, '<SelectPrimitive.Portal>')
  assert.include(select, 'className="z-60"')
  assert.include(select, 'glass-thick max-h-72')
  assert.include(select, 'shadow-elevation-2')
})

test('K032: html backdrop is the three brand-tinted radial gradients over --background, fixed', async ({
  assert,
}) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')

  // The --backdrop token (consumed by `html { background: var(--backdrop) }`)
  // carries the mockup .ag recipe verbatim in values, token references only.
  const backdrop = css.match(/--backdrop:\s*([^;]+);/)?.[1] ?? ''
  assert.equal((backdrop.match(/radial-gradient/g) ?? []).length, 3)
  assert.include(
    backdrop,
    'radial-gradient(900px 640px at 0% 0%, color-mix(in oklab, var(--brand) 30%, transparent), transparent 62%)'
  )
  assert.include(
    backdrop,
    'radial-gradient(760px 600px at 100% 30%, color-mix(in oklab, var(--brand) 18%, transparent), transparent 60%)'
  )
  assert.include(
    backdrop,
    'radial-gradient(900px 700px at 40% 110%, color-mix(in oklab, var(--brand) 20%, transparent), transparent 60%)'
  )
  assert.include(backdrop, 'var(--background)')
  assert.isFalse(/#[0-9a-fA-F]{3,8}\b/.test(backdrop), '--backdrop uses a hex literal')
  assert.include(css, 'html { background: var(--backdrop); background-attachment: fixed; }')
})

test('K032: glass-card utility and Card default/interactive variants are liquid glass, inset stays solid', async ({
  assert,
}) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')
  const card = await readFile(app.makePath('inertia/components/ui/card.tsx'), 'utf8')
  const groupedList = await readFile(
    app.makePath('inertia/components/common/grouped_list.tsx'),
    'utf8'
  )

  const glassCard = css.match(/@utility glass-card\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.include(glassCard, '@apply glass-base')
  assert.include(glassCard, '--glass-fill: 58%')
  assert.include(glassCard, '--glass-blur: 24px')
  assert.include(glassCard, '--glass-sat: 180%')
  assert.include(glassCard, '--glass-shadow: var(--shadow-elevation-1)')

  // glass-base supplies the 1px glass-line border, the inset edge highlight,
  // and the elevation-2 default shadow that --glass-shadow overrides per utility.
  assert.include(css, 'border: 1px solid var(--glass-line)')
  assert.include(
    css,
    'box-shadow: inset 0 1px 0 var(--glass-edge), var(--glass-shadow, var(--shadow-elevation-2))'
  )

  assert.include(card, "default: 'glass-card p-5 text-card-foreground'")
  assert.include(
    card,
    "'press glass-card p-5 text-card-foreground hover:[--glass-shadow:var(--shadow-elevation-2)]'"
  )
  const insetVariant = card.match(/inset:\s*'([^']*)'/)?.[1] ?? ''
  assert.include(insetVariant, 'bg-muted')
  assert.isFalse(insetVariant.includes('glass-card'), 'inset variant took the glass surface')

  // GroupedList renders through Card (default variant) and carries no own surface.
  assert.include(groupedList, '<Card ')
  assert.isFalse(groupedList.includes('bg-card'), 'GroupedList carries its own solid bg')
})

test('K032: settings panel is glass-thick again over the flat K028 backdrop, dialog size unchanged', async ({
  assert,
}) => {
  const dialog = await readFile(app.makePath('inertia/components/ui/dialog.tsx'), 'utf8')
  const settingsShell = await readFile(
    app.makePath('inertia/components/common/settings_shell.tsx'),
    'utf8'
  )

  // Panel surface: shared DialogContent base glass-thick, no solid override.
  assert.include(dialog, "'glass-thick relative")
  assert.isFalse(settingsShell.includes('bg-card!'), 'solid panel override returned')
  assert.isFalse(settingsShell.includes('backdrop-blur-none!'), 'blur-killing override returned')
  assert.include(
    settingsShell,
    'h-[min(640px,85dvh)] max-w-4xl overflow-hidden rounded-xl p-0 shadow-elevation-3'
  )

  // Backdrop stays the K028 flat dim: bg-black/10, no blur class.
  assert.include(dialog, 'bg-black/10')
  assert.isFalse(dialog.includes('backdrop-blur'), 'dialog backdrop carries a blur class again')
})

test('K032: AdminLayout mounts SettingsOverlayProvider around Rail and BottomBar', async ({
  assert,
}) => {
  const admin = await readFile(app.makePath('inertia/layouts/admin.tsx'), 'utf8')

  assert.include(
    admin,
    "import SettingsOverlayProvider from '~/components/common/settings_overlay_provider'"
  )
  const providerOpen = admin.indexOf('<SettingsOverlayProvider>')
  const rail = admin.indexOf('<Rail />')
  const bottomBar = admin.indexOf('<BottomBar />')
  const providerClose = admin.indexOf('</SettingsOverlayProvider>')
  assert.isTrue(providerOpen >= 0 && providerOpen < rail, 'provider does not wrap Rail')
  assert.isTrue(bottomBar > rail && bottomBar < providerClose, 'provider does not wrap BottomBar')
})
