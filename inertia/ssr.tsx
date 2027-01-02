import { client } from '~/client'
import ReactDOMServer from 'react-dom/server'
import { TuyauProvider } from '@adonisjs/inertia/react'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import { extensionPages } from 'virtual:agento-web-extensions'
import { createInertiaApp, type ResolvedComponent } from '@inertiajs/react'

export default function render(page: any) {
  return createInertiaApp({
    page,
    render: ReactDOMServer.renderToString,
    resolve: async (name) => {
      try {
        const resolvedPage = await resolvePageComponent(
          `./pages/${name}.tsx`,
          import.meta.glob<{ default: ResolvedComponent }>('./pages/**/*.tsx', { eager: true })
        )
        return resolvedPage.default
      } catch {
        const loader = extensionPages[name]
        if (!loader) throw new Error(`Page component not found: ${name}`)
        const extPage = await loader()
        return extPage.default as ResolvedComponent
      }
    },
    setup: ({ App, props }) => {
      return (
        <TuyauProvider client={client}>
          <App {...props} />
        </TuyauProvider>
      )
    },
  })
}
