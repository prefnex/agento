import '@adonisjs/inertia/types'

import type React from 'react'
import type { Prettify } from '@adonisjs/core/types/common'

type ExtractProps<T> =
  T extends React.FC<infer Props>
    ? Prettify<Omit<Props, 'children'>>
    : T extends React.Component<infer Props>
      ? Prettify<Omit<Props, 'children'>>
      : never

declare module '@adonisjs/inertia/types' {
  export interface InertiaPages {
    'account/closed': ExtractProps<(typeof import('../../inertia/pages/account/closed.tsx'))['default']>
    'admin/accounts': ExtractProps<(typeof import('../../inertia/pages/admin/accounts.tsx'))['default']>
    'admin/ai_providers': ExtractProps<(typeof import('../../inertia/pages/admin/ai_providers.tsx'))['default']>
    'admin/appearance': ExtractProps<(typeof import('../../inertia/pages/admin/appearance.tsx'))['default']>
    'admin/assistant_presets': ExtractProps<(typeof import('../../inertia/pages/admin/assistant_presets.tsx'))['default']>
    'admin/channels': ExtractProps<(typeof import('../../inertia/pages/admin/channels.tsx'))['default']>
    'admin/connectors': ExtractProps<(typeof import('../../inertia/pages/admin/connectors.tsx'))['default']>
    'admin/goal_categories': ExtractProps<(typeof import('../../inertia/pages/admin/goal_categories.tsx'))['default']>
    'admin/instance': ExtractProps<(typeof import('../../inertia/pages/admin/instance.tsx'))['default']>
    'admin/storage_backends': ExtractProps<(typeof import('../../inertia/pages/admin/storage_backends.tsx'))['default']>
    'assistant/files': ExtractProps<(typeof import('../../inertia/pages/assistant/files.tsx'))['default']>
    'auth/accept_terms': ExtractProps<(typeof import('../../inertia/pages/auth/accept_terms.tsx'))['default']>
    'auth/authorize_app': ExtractProps<(typeof import('../../inertia/pages/auth/authorize_app.tsx'))['default']>
    'auth/forgot_password': ExtractProps<(typeof import('../../inertia/pages/auth/forgot_password.tsx'))['default']>
    'auth/login': ExtractProps<(typeof import('../../inertia/pages/auth/login.tsx'))['default']>
    'auth/reset_password': ExtractProps<(typeof import('../../inertia/pages/auth/reset_password.tsx'))['default']>
    'auth/signup': ExtractProps<(typeof import('../../inertia/pages/auth/signup.tsx'))['default']>
    'auth/two_factor': ExtractProps<(typeof import('../../inertia/pages/auth/two_factor.tsx'))['default']>
    'auth/verify_email': ExtractProps<(typeof import('../../inertia/pages/auth/verify_email.tsx'))['default']>
    'chats/index': ExtractProps<(typeof import('../../inertia/pages/chats/index.tsx'))['default']>
    'chats/show': ExtractProps<(typeof import('../../inertia/pages/chats/show.tsx'))['default']>
    'connections/index': ExtractProps<(typeof import('../../inertia/pages/connections/index.tsx'))['default']>
    'dashboard': ExtractProps<(typeof import('../../inertia/pages/dashboard.tsx'))['default']>
    'errors/forbidden': ExtractProps<(typeof import('../../inertia/pages/errors/forbidden.tsx'))['default']>
    'errors/not_found': ExtractProps<(typeof import('../../inertia/pages/errors/not_found.tsx'))['default']>
    'errors/server_error': ExtractProps<(typeof import('../../inertia/pages/errors/server_error.tsx'))['default']>
    'feed/index': ExtractProps<(typeof import('../../inertia/pages/feed/index.tsx'))['default']>
    'home': ExtractProps<(typeof import('../../inertia/pages/home.tsx'))['default']>
    'memory/import': ExtractProps<(typeof import('../../inertia/pages/memory/import.tsx'))['default']>
    'memory/index': ExtractProps<(typeof import('../../inertia/pages/memory/index.tsx'))['default']>
    'privacy/forget_preview': ExtractProps<(typeof import('../../inertia/pages/privacy/forget_preview.tsx'))['default']>
    'schedule/index': ExtractProps<(typeof import('../../inertia/pages/schedule/index.tsx'))['default']>
    'settings/account': ExtractProps<(typeof import('../../inertia/pages/settings/account.tsx'))['default']>
    'settings/appearance': ExtractProps<(typeof import('../../inertia/pages/settings/appearance.tsx'))['default']>
    'settings/approvals': ExtractProps<(typeof import('../../inertia/pages/settings/approvals.tsx'))['default']>
    'settings/assistant': ExtractProps<(typeof import('../../inertia/pages/settings/assistant.tsx'))['default']>
    'settings/channels': ExtractProps<(typeof import('../../inertia/pages/settings/channels.tsx'))['default']>
    'settings/privacy': ExtractProps<(typeof import('../../inertia/pages/settings/privacy.tsx'))['default']>
    'settings/secrets': ExtractProps<(typeof import('../../inertia/pages/settings/secrets.tsx'))['default']>
    'settings/security': ExtractProps<(typeof import('../../inertia/pages/settings/security.tsx'))['default']>
    'settings/system': ExtractProps<(typeof import('../../inertia/pages/settings/system.tsx'))['default']>
    'spaces/index': ExtractProps<(typeof import('../../inertia/pages/spaces/index.tsx'))['default']>
    'spaces/show': ExtractProps<(typeof import('../../inertia/pages/spaces/show.tsx'))['default']>
    'tasks/ideas': ExtractProps<(typeof import('../../inertia/pages/tasks/ideas.tsx'))['default']>
    'tasks/index': ExtractProps<(typeof import('../../inertia/pages/tasks/index.tsx'))['default']>
    'vault/index': ExtractProps<(typeof import('../../inertia/pages/vault/index.tsx'))['default']>
  }
}
