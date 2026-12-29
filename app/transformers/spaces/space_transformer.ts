import { BaseTransformer } from '@adonisjs/core/transformers'
import type { SpaceItemDescriptor } from '#services/spaces/space_service'

/**
 * Plain space row produced by the spaces read side (K069): id,
 * name, description, membership count, timestamps — no owner id, no
 * secret fields (architecture.md §4.1). Item descriptors ride the
 * detail shape only; they are metadata assembled by the service.
 */
export interface SpaceResource {
  id: string
  name: string
  description: string | null
  itemCount: number
  createdAt: string | null
  updatedAt: string | null
  items?: SpaceItemDescriptor[]
  /** Add-item candidates for the detail pickers (K071); detail only. */
  candidates?: SpaceItemDescriptor[]
}

export type SpaceData = SpaceResource

/** The part of the service's space row that is shown. */
interface SpaceLike {
  id: string
  name: string
  description: string | null
  createdAt: { toISO(): string | null } | null
  updatedAt: { toISO(): string | null } | null
}

export function toSpaceResource(space: SpaceLike, itemCount: number): SpaceResource {
  return {
    id: space.id,
    name: space.name,
    description: space.description,
    itemCount,
    createdAt: space.createdAt?.toISO() ?? null,
    updatedAt: space.updatedAt?.toISO() ?? null,
  }
}

/** One space row of the spaces list/detail (screens §3.16, K071). */
export default class SpaceTransformer extends BaseTransformer<SpaceResource> {
  toObject(): SpaceData {
    return { ...this.resource }
  }
}
