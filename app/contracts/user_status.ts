/**
 * The `users.status` lifecycle states (ACC-12, ACC-13): the DB CHECK
 * constraint admits exactly these values. Lives in contracts because
 * both the account module (services) and other modules' transformers
 * need the precise type without importing the account-owned Lucid
 * user model or its repository (ARC-31).
 */
export type UserStatus = 'active' | 'paused' | 'closed' | 'suspended'
