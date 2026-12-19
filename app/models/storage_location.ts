import { scope } from '@adonisjs/lucid/orm'
import { StorageLocationSchema } from '#database/schema'

export const STORAGE_LOCATION_KINDS = ['managed', 'google_drive'] as const
export type StorageLocationKind = (typeof STORAGE_LOCATION_KINDS)[number]

export const STORAGE_LOCATION_STATUSES = ['available', 'unavailable', 'disconnected'] as const
export type StorageLocationStatus = (typeof STORAGE_LOCATION_STATUSES)[number]

/**
 * One per-user storage location (K049 creates the table per §4;
 * K050 manages the rows — VLT-10/12).
 */
export default class StorageLocation extends StorageLocationSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
