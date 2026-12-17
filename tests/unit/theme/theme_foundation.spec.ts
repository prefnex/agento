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
  const featureGrid = await readFile(
    app.makePath('inertia/components/landing/feature_grid.tsx'),
    'utf8'
  )
  const arHome = await readFile(app.makePath('resources/lang/ar/home.json'), 'utf8')
  const enHome = await readFile(app.makePath('resources/lang/en/home.json'), 'utf8')

  assert.include(publicLayout, 'glass-regular')
  assert.include(heroPreview, 'glass-thick')
  assert.isFalse(featureGrid.includes('glass-'), 'repeated feature cards must stay flat (UI-31)')
  assert.isFalse(
    /\b(plans|pricing|subscription|billing|waitlist|invites)\b/i.test(enHome),
    'core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
  assert.isFalse(
    /(باقات|اشتراك|تسعير|قائمة انتظار|دعوات|دفع)/.test(arHome),
    'Arabic core landing copy must stay free of Cloud pricing/waitlist terms (OSS-02)'
  )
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
  })
  assert.include(fromDouble.style, '--radius-density:1.5')
  assert.include(fromDouble.style, '--spacing-density:1.125')
  assert.include(fromDouble.style, 'Readex Pro')

  const invalidCookie = resolveTheme('neon')
  assert.equal(invalidCookie.attributes['data-mode'], 'system')
  assert.equal(invalidCookie.attributes['data-scheme'], 'light')
})

test('AC5: no font or asset from an outside host', async ({ assert }) => {
  const css = await readFile(app.makePath('inertia/css/app.css'), 'utf8')

  assert.isFalse(/https?:\/\//.test(css), 'app.css references an outside host')
  assert.isFalse(/url\(\s*['"]?https?:/.test(css))
})
