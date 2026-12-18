import { test } from '@japa/runner'
import { access, readdir, readFile } from 'node:fs/promises'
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

test('K012: public landing page uses tokens, shared components, and zero Cloud pricing copy', async ({
  assert,
}) => {
  const publicLayout = await readFile(app.makePath('inertia/layouts/public.tsx'), 'utf8')
  const heroPreview = await readFile(
    app.makePath('inertia/components/landing/hero_preview.tsx'),
    'utf8'
  )
  const keyPoints = await readFile(
    app.makePath('inertia/components/landing/key_points.tsx'),
    'utf8'
  )
  const arHome = await readFile(app.makePath('resources/lang/ar/home.json'), 'utf8')
  const enHome = await readFile(app.makePath('resources/lang/en/home.json'), 'utf8')

  assert.include(publicLayout, 'glass-regular')
  assert.include(heroPreview, 'glass-thick')
  assert.isFalse(keyPoints.includes('glass-'), 'the key points card must stay flat (UI-31)')
  assert.isFalse(
    /\b(plans|pricing|subscription|billing|waitlist|invites)\b/i.test(enHome),
    'core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
  assert.isFalse(
    /(باقات|اشتراك|تسعير|قائمة انتظار|دعوات|دفع)/.test(arHome),
    'Arabic core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
})

test('K013-AC1: the top bar holds only the logo and the two sign-in links; switchers live in the footer', async ({
  assert,
}) => {
  const source = await readFile(app.makePath('inertia/layouts/public.tsx'), 'utf8')
  const header = source.slice(
    source.indexOf('<header'),
    source.indexOf('</header>') + '</header>'.length
  )
  const footer = source.slice(
    source.indexOf('<footer'),
    source.indexOf('</footer>') + '</footer>'.length
  )

  assert.isFalse(header.includes('LocaleSwitcher'), 'top bar must not hold LocaleSwitcher')
  assert.isFalse(header.includes('ModeSwitcher'), 'top bar must not hold ModeSwitcher')
  assert.isFalse(header.includes('href="#'), 'top bar must not hold section links')
  assert.include(footer, 'LocaleSwitcher')
  assert.include(footer, 'ModeSwitcher')
})

test('K013-AC3: no badge outside the hero preview, no theme strip, removed section files are gone', async ({
  assert,
}) => {
  const home = await readFile(app.makePath('inertia/pages/home.tsx'), 'utf8')
  const keyPoints = await readFile(
    app.makePath('inertia/components/landing/key_points.tsx'),
    'utf8'
  )

  assert.isFalse(home.includes("from '~/components/ui/badge'"), 'home page must not import Badge')
  assert.isFalse(
    keyPoints.includes("from '~/components/ui/badge'"),
    'key points must not import Badge'
  )

  for (const deleted of ['theme_taste_bar.tsx', 'feature_grid.tsx', 'trust_section.tsx']) {
    await assert.rejects(async () => {
      await access(app.makePath(`inertia/components/landing/${deleted}`))
    })
  }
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

test('K027-AC2/K028-AC1-AC3: flat dim backdrop, solid settings panel, thin token scrollbars', async ({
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

  // K028-AC2: settings panel is a solid opaque surface, no glass, 20px radius token.
  assert.isFalse(settingsShell.includes('glass-thick'), 'settings panel still uses glass-thick')
  // K028-R1: '!' is load-bearing — without it the DialogContent base glass-thick wins again.
  assert.include(settingsShell, 'bg-card!')
  assert.include(settingsShell, 'backdrop-blur-none!')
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
