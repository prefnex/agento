import { configApp } from '@adonisjs/eslint-config'
import { react } from '@adonisjs/eslint-config/react'

export default configApp(
  ...react,
  {
    // K068: the standalone executor app is a separate package with
    // its own tsconfig/eslint config and gates (executor/package.json);
    // core lint does not descend into it.
    ignores: ['executor/**'],
  },
  {
    // K025 (Q1=A): inertia imports the shared avatar catalog from
    // `app/theme/*` (pure TS, no backend code) via the `#theme/*` alias.
    files: ['inertia/**/*.{ts,tsx}'],
    rules: {
      '@adonisjs/no-backend-import-in-frontend': ['error', { allowed: ['#theme/*'] }],
    },
  }
)
