import app from '@adonisjs/core/services/app'
import { defineConfig, formatters, loaders } from '@adonisjs/i18n'
import ExtensionTranslationsLoader from '#services/i18n/extension_translations_loader'

const i18nConfig = defineConfig({
  defaultLocale: 'en',
  supportedLocales: ['ar', 'en'],
  fallbackLocales: {
    ar: 'en',
  },
  formatter: formatters.icu(),

  loaders: [
    /**
     * The fs loader will read translations from the
     * "resources/lang" directory.
     *
     * Each subdirectory represents a locale. For example:
     *   - "resources/lang/en"
     *   - "resources/lang/fr"
     *   - "resources/lang/it"
     */
    loaders.fs({
      location: app.languageFilesPath(),
    }),

    /**
     * Enabled extension packages' `lang/` directories (EPG-02, EXT-17).
     * Contributes nothing when `EXTENSIONS` is unset.
     */
    () => new ExtensionTranslationsLoader(),
  ],
})

export default i18nConfig
