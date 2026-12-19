import type { ConnectorDefinition } from '#contracts/connector'

/**
 * The statically registered connector definitions (K062, CN-01):
 * the five first-launch services (INT-42 order: Google services,
 * then Facebook, then Notion). K063+ connectors fill in their
 * `tools` lists; the framework (OAuth scopes, permission levels,
 * token host) is complete here.
 *
 * Google scopes are FULL URIs (K062-R1): Ally's GoogleDriver only
 * prefixes a fixed short-name list and has no `gmail.*` mapping, so
 * short names would reach Google unexpanded. `permissionScopes`
 * maps each INT-14 permission to the granted scopes it requires
 * (K062-R2 partial grants).
 */
const GOOGLE_AUTH = 'https://www.googleapis.com/auth'

export const CONNECTOR_DEFINITIONS: ConnectorDefinition[] = [
  {
    id: 'gmail',
    category: 'email',
    displayNameKey: 'connections.connectors.gmail.name',
    allyDriver: 'google',
    readScopes: [`${GOOGLE_AUTH}/userinfo.email`, `${GOOGLE_AUTH}/gmail.readonly`],
    writeScopes: [`${GOOGLE_AUTH}/gmail.send`, `${GOOGLE_AUTH}/gmail.modify`],
    readPermissions: ['read'],
    writePermissions: ['draft', 'send', 'delete', 'write'],
    permissionScopes: {
      read: [`${GOOGLE_AUTH}/gmail.readonly`],
      draft: [`${GOOGLE_AUTH}/gmail.modify`],
      send: [`${GOOGLE_AUTH}/gmail.send`],
      delete: [`${GOOGLE_AUTH}/gmail.modify`],
      write: [`${GOOGLE_AUTH}/gmail.modify`],
    },
    allowedHost: 'www.googleapis.com',
    supportsRefresh: true,
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    envClientIdKeys: ['GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID'],
    envClientSecretKeys: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    tools: [
      'gmail_search',
      'gmail_read',
      'gmail_create_draft',
      'gmail_archive',
      'gmail_label',
      'gmail_send',
      'gmail_delete',
    ],
  },
  {
    id: 'google_calendar',
    category: 'calendar',
    displayNameKey: 'connections.connectors.google_calendar.name',
    allyDriver: 'google',
    readScopes: [`${GOOGLE_AUTH}/userinfo.email`, `${GOOGLE_AUTH}/calendar.readonly`],
    // K064: write level adds calendar.events only — never the
    // full-access `calendar` scope (CN-02 least privilege).
    writeScopes: [`${GOOGLE_AUTH}/calendar.events`],
    readPermissions: ['read'],
    writePermissions: ['write', 'delete'],
    permissionScopes: {
      read: [`${GOOGLE_AUTH}/calendar.readonly`],
      write: [`${GOOGLE_AUTH}/calendar.events`],
      delete: [`${GOOGLE_AUTH}/calendar.events`],
    },
    allowedHost: 'www.googleapis.com',
    supportsRefresh: true,
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    envClientIdKeys: ['GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID'],
    envClientSecretKeys: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    tools: [
      'calendar_list_calendars',
      'calendar_list_events',
      'calendar_create_event',
      'calendar_update_event',
      'calendar_delete_event',
    ],
  },
  {
    id: 'google_drive',
    category: 'files',
    displayNameKey: 'connections.connectors.google_drive.name',
    allyDriver: 'google',
    readScopes: [`${GOOGLE_AUTH}/userinfo.email`, `${GOOGLE_AUTH}/drive.metadata.readonly`],
    writeScopes: [`${GOOGLE_AUTH}/drive.file`],
    readPermissions: ['read'],
    writePermissions: ['write', 'share', 'delete'],
    permissionScopes: {
      read: [`${GOOGLE_AUTH}/drive.metadata.readonly`],
      write: [`${GOOGLE_AUTH}/drive.file`],
      share: [`${GOOGLE_AUTH}/drive.file`],
      delete: [`${GOOGLE_AUTH}/drive.file`],
    },
    allowedHost: 'www.googleapis.com',
    supportsRefresh: true,
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    envClientIdKeys: ['GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID'],
    envClientSecretKeys: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    tools: [],
  },
  {
    id: 'facebook',
    category: 'social',
    displayNameKey: 'connections.connectors.facebook.name',
    allyDriver: 'facebook',
    readScopes: ['email', 'public_profile', 'pages_show_list', 'pages_read_engagement'],
    writeScopes: ['pages_manage_posts', 'pages_manage_engagement'],
    readPermissions: ['read'],
    writePermissions: ['write', 'delete'],
    permissionScopes: {
      read: ['pages_read_engagement'],
      write: ['pages_manage_posts'],
      delete: ['pages_manage_posts'],
    },
    allowedHost: 'graph.facebook.com',
    supportsRefresh: false,
    envClientIdKeys: ['FACEBOOK_CLIENT_ID'],
    envClientSecretKeys: ['FACEBOOK_CLIENT_SECRET'],
    tools: [],
  },
  {
    id: 'notion',
    category: 'work',
    displayNameKey: 'connections.connectors.notion.name',
    allyDriver: 'notion',
    // Notion authorization is capability-based (the user picks pages
    // on the provider page); there are no incremental OAuth scopes.
    readScopes: [],
    writeScopes: [],
    readPermissions: ['read'],
    writePermissions: ['write', 'delete'],
    allowedHost: 'api.notion.com',
    supportsRefresh: false,
    authorizeParams: { owner: 'user', response_type: 'code' },
    envClientIdKeys: ['NOTION_CLIENT_ID'],
    envClientSecretKeys: ['NOTION_CLIENT_SECRET'],
    tools: [],
  },
]
