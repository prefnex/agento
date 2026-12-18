/**
 * The actor shape bouncer policies are allowed to inspect (IAM-11).
 *
 * Policies check role/status capabilities on this plain shape so that
 * controllers and middleware never need to import the Lucid user model
 * (ARC-33). The authenticated user satisfies this shape structurally.
 */
export interface AuthorizerUser {
  id: string
  role: string
  status: string
  emailVerifiedAt?: unknown
}
