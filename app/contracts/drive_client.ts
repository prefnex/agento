/**
 * Google Drive API transport contract (K065, CN-01/T501): the
 * connector's service/tool layer speaks only this plain-data
 * surface; the Drive v3 implementation lives under
 * `app/integrations/connectors/google_drive/` and is bound by the
 * connections provider (ARC-21). Auth is per-connection: callers
 * pass the K062-resolved access token (refresh-on-use + 401 force
 * refresh live in `ConnectionService`, never here). Implementations
 * return TRIMMED shapes only (CN-07): file metadata, a bounded text
 * excerpt, permission rows — never full file bytes.
 */

/**
 * A Drive API failure with its provider status/reason kept typed
 * (K065, T102): quota exhaustion (429, or 403
 * rateLimitExceeded/userRateLimitExceeded/quotaExceeded) carries
 * `DRIVE_QUOTA_EXCEEDED` so callers surface it distinctly from a
 * generic API error. Messages never carry tokens.
 */
export class DriveClientError extends Error {
  readonly code: 'DRIVE_API_ERROR' | 'DRIVE_QUOTA_EXCEEDED' | 'DRIVE_RESUMABLE_INCOMPLETE'
  readonly status: number
  readonly reason: string | null
  /** Retryable transient failures: quota backoff and resumable 308s. */
  readonly retryable: boolean

  constructor(status: number, reason: string | null) {
    const quota =
      status === 429 ||
      reason === 'rateLimitExceeded' ||
      reason === 'userRateLimitExceeded' ||
      reason === 'quotaExceeded'
    // K065-R6: a 308 on the final resumable PUT means the session
    // did not complete — typed separately so callers can retry the
    // upload instead of treating it as a generic API failure.
    const incomplete = status === 308
    super(
      quota
        ? 'Google Drive quota exceeded; try again later.'
        : incomplete
          ? 'Google Drive resumable upload did not complete (308 Resume Incomplete).'
          : `Google Drive API error (status ${status}${reason ? `, ${reason}` : ''}).`
    )
    this.name = 'DriveClientError'
    this.code = quota
      ? 'DRIVE_QUOTA_EXCEEDED'
      : incomplete
        ? 'DRIVE_RESUMABLE_INCOMPLETE'
        : 'DRIVE_API_ERROR'
    this.status = status
    this.reason = reason
    this.retryable = quota || incomplete || status >= 500
  }
}

export interface DriveClientAuth {
  accessToken: string
}

/** Trimmed Drive file metadata (CN-07): no content, no raw payload. */
export interface DriveFileSummary {
  id: string
  name: string
  mimeType: string
  size: number | null
  parents: string[]
  modifiedTime: string | null
  trashed: boolean
  webViewLink: string | null
}

/** Trimmed Drive permission row (CN-07). */
export interface DrivePermissionInfo {
  id: string
  type: string
  role: string
  emailAddress: string | null
  displayName: string | null
}

export abstract class DriveClient {
  abstract listFiles(input: {
    auth: DriveClientAuth
    nameContains?: string | null
    mimeType?: string | null
    parentFolderId?: string | null
    maxResults: number
  }): Promise<DriveFileSummary[]>

  abstract getFile(input: { auth: DriveClientAuth; id: string }): Promise<DriveFileSummary>

  /**
   * Bounded text excerpt of a file's content (CN-07): text-like
   * mime types decode to at most a short excerpt; binary and
   * Google-native types return `text: null` (metadata only) without
   * downloading the file.
   */
  abstract readTextExcerpt(input: {
    auth: DriveClientAuth
    id: string
  }): Promise<{ text: string | null; truncated: boolean }>

  abstract createFile(input: {
    auth: DriveClientAuth
    name: string
    mimeType: string
    content: string
    parentFolderId?: string | null
  }): Promise<DriveFileSummary>

  abstract updateFileContent(input: {
    auth: DriveClientAuth
    id: string
    content: string
    mimeType?: string | null
  }): Promise<DriveFileSummary>

  /** Moves a file to trash (recoverable), never a permanent delete. */
  abstract trashFile(input: { auth: DriveClientAuth; id: string }): Promise<{ id: string }>

  abstract listPermissions(input: {
    auth: DriveClientAuth
    fileId: string
  }): Promise<DrivePermissionInfo[]>

  abstract createPermission(input: {
    auth: DriveClientAuth
    fileId: string
    role: string
    type: string
    emailAddress?: string | null
  }): Promise<DrivePermissionInfo>
}
