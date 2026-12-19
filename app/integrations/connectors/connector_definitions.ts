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
    // K065 scope decision (CN-02 least privilege, INT-34): a fresh
    // link requests `drive.readonly` (search/read any file's
    // metadata + text content). Raising to write requests the full
    // `drive` scope — `drive.file` alone cannot edit, share, or
    // delete the user's pre-existing files, which INT-34 covers —
    // and only at write level, when the user opts in. The detail
    // sheet states this reach via `scopeNoteKey`.
    //
    // K065-R4 refinement considered and rejected: splitting
    // `create` onto `drive.file` alone (edit/share/delete on full
    // `drive`) cannot be expressed cleanly by the K062 mechanism —
    // `grantedPermissionsFor` grants a permission only when EVERY
    // scope in its `permissionScopes` list appears verbatim in the
    // provider-granted set, but Google returns only the `drive`
    // URI (not `drive.file`) once full access is granted, so a
    // `drive.file`-mapped create would silently lose its grant on
    // the common full-access upgrade path. All write permissions
    // therefore ride the single full-`drive` write scope, which
    // the scopeNote states plainly to the user.
    readScopes: [`${GOOGLE_AUTH}/userinfo.email`, `${GOOGLE_AUTH}/drive.readonly`],
    writeScopes: [`${GOOGLE_AUTH}/drive`],
    readPermissions: ['read'],
    writePermissions: ['create', 'edit', 'share', 'delete'],
    permissionScopes: {
      read: [`${GOOGLE_AUTH}/drive.readonly`],
      create: [`${GOOGLE_AUTH}/drive`],
      edit: [`${GOOGLE_AUTH}/drive`],
      share: [`${GOOGLE_AUTH}/drive`],
      delete: [`${GOOGLE_AUTH}/drive`],
    },
    allowedHost: 'www.googleapis.com',
    supportsRefresh: true,
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    envClientIdKeys: ['GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID'],
    envClientSecretKeys: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    tools: [
      'drive_search',
      'drive_read',
      'drive_create_file',
      'drive_update_file',
      'drive_share_file',
      'drive_delete_file',
      'drive_list_permissions',
    ],
    scopeNoteKey: 'connections.connectors.google_drive.scopeNote',
  },
  {
    id: 'facebook',
    category: 'social',
    displayNameKey: 'connections.connectors.facebook.name',
    allyDriver: 'facebook',
    readScopes: ['email', 'public_profile', 'pages_show_list', 'pages_read_engagement'],
    writeScopes: ['pages_manage_posts', 'pages_manage_engagement'],
    readPermissions: ['read'],
    // K066 CN-03 permission names (INT-32): draft/publish ride
    // pages_manage_posts; engage (replies) rides
    // pages_manage_engagement; delete rides pages_manage_posts.
    writePermissions: ['draft', 'publish', 'engage', 'delete'],
    permissionScopes: {
      read: ['pages_read_engagement'],
      draft: ['pages_manage_posts'],
      publish: ['pages_manage_posts'],
      engage: ['pages_manage_engagement'],
      delete: ['pages_manage_posts'],
    },
    allowedHost: 'graph.facebook.com',
    // Facebook user tokens do not refresh through K062 (K066):
    // expiry resolves to the typed stopped flow (INT-23).
    supportsRefresh: false,
    envClientIdKeys: ['FACEBOOK_CLIENT_ID'],
    envClientSecretKeys: ['FACEBOOK_CLIENT_SECRET'],
    tools: [
      'facebook_page_insights',
      'facebook_prepare_post',
      'facebook_publish_post',
      'facebook_reply_comment',
      'facebook_delete_post',
      'facebook_schedule_post',
    ],
  },
  {
    id: 'notion',
    category: 'work',
    displayNameKey: 'connections.connectors.notion.name',
    allyDriver: 'notion',
    // Notion authorization is capability-based (the user picks pages
    // on the provider page); there are no incremental OAuth scopes,
    // so no `permissionScopes` map: the whole level pool is granted
    // (K062 scope-less providers). K067 permissions are the INT-14
    // fine-grained names the tools gate on (CN-03): read at read
    // level; create/edit/delete added at write level.
    readScopes: [],
    writeScopes: [],
    readPermissions: ['read'],
    writePermissions: ['create', 'edit', 'delete'],
    allowedHost: 'api.notion.com',
    supportsRefresh: false,
    authorizeParams: { owner: 'user', response_type: 'code' },
    envClientIdKeys: ['NOTION_CLIENT_ID'],
    envClientSecretKeys: ['NOTION_CLIENT_SECRET'],
    tools: [
      'notion_search',
      'notion_read_page',
      'notion_query_database',
      'notion_create_page',
      'notion_update_page',
      'notion_archive_page',
    ],
  },
]
