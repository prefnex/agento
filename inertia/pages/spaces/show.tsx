import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type SpaceItem = Data.Spaces.Space

type PageProps = InertiaProps<{
  space: SpaceItem
  pageMessages: Record<string, string>
}>

/**
 * Placeholder for the space detail (K069): the real screens land in
 * K071. This stub only carries the props contract the controller
 * sends so the generated page types exist.
 */
export default function SpacesShow({ space }: PageProps) {
  return (
    <main>
      <h1>{space.name}</h1>
      {(space.items ?? []).map((item) => (
        <div key={`${item.itemType}:${item.itemId}`}>{item.title ?? item.itemId}</div>
      ))}
    </main>
  )
}
