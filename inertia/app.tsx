import './css/app.css'
import { client } from './client'
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { TuyauProvider } from '@adonisjs/inertia/react'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import { createInertiaApp, router, type ResolvedComponent } from '@inertiajs/react'

const appName = import.meta.env.VITE_APP_NAME || 'Agento'

type Direction = 'rtl' | 'ltr'

function directionFrom(locale: string | undefined, direction: unknown): Direction {
  if (direction === 'rtl' || direction === 'ltr') return direction
  return locale === 'ar' ? 'rtl' : 'ltr'
}

/**
 * Keeps `<html lang>`/`<html dir>` and the Base UI `DirectionProvider` in
 * sync with the current page's shared `locale`/`direction` props on every
 * Inertia visit (LNG-20), not only the first server render. This wrapper
 * sits above `<App>`, where `usePage()` cannot be called, so it follows
 * the router's events instead: `success` fires on every successful visit,
 * and `navigate` covers back/forward history moves (it is skipped when a
 * redirect back replaces the current history entry, so `success` is the
 * one that catches a language switch).
 */
function LocaleSync({
  initialLocale,
  initialDirection,
  children,
}: {
  initialLocale: string
  initialDirection: Direction
  children: ReactNode
}) {
  const [state, setState] = useState({ locale: initialLocale, direction: initialDirection })

  useEffect(() => {
    const syncFromPage = (rawProps: { locale?: unknown; direction?: unknown }) => {
      setState((prev) => {
        const locale =
          typeof rawProps.locale === 'string' && rawProps.locale ? rawProps.locale : prev.locale
        return { locale, direction: directionFrom(locale, rawProps.direction) }
      })
    }

    const offSuccess = router.on('success', (event) => {
      syncFromPage(event.detail.page.props as { locale?: unknown; direction?: unknown })
    })
    const offNavigate = router.on('navigate', (event) => {
      syncFromPage(event.detail.page.props as { locale?: unknown; direction?: unknown })
    })

    return () => {
      offSuccess()
      offNavigate()
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = state.locale
    document.documentElement.dir = state.direction
  }, [state])

  return <DirectionProvider direction={state.direction}>{children}</DirectionProvider>
}

createInertiaApp({
  title: (title) => (title ? `${title} - ${appName}` : appName),
  resolve: async (name) => {
    const page = await resolvePageComponent(
      `./pages/${name}.tsx`,
      import.meta.glob<{ default: ResolvedComponent }>('./pages/**/*.tsx')
    )
    return page.default
  },
  setup({ el, App, props }) {
    const initialProps = props.initialPage.props as { locale?: unknown; direction?: unknown }
    const initialLocale =
      typeof initialProps.locale === 'string' && initialProps.locale
        ? initialProps.locale
        : document.documentElement.lang || 'en'

    createRoot(el).render(
      <TuyauProvider client={client}>
        <LocaleSync
          initialLocale={initialLocale}
          initialDirection={directionFrom(initialLocale, initialProps.direction)}
        >
          <App {...props} />
        </LocaleSync>
      </TuyauProvider>
    )
  },
  progress: {
    color: 'var(--brand)',
  },
})
