import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type SpaceItem = Data.Spaces.Space

type PageProps = InertiaProps<{
  spaces: SpaceItem[]
  pageMessages: Record<string, string>
}>

/**
 * Placeholder for the spaces list (K069): the real screens land in
 * K071. This stub only carries the props contract the controller
 * sends so the generated page types exist.
 */
export default function SpacesIndex({ spaces }: PageProps) {
  return (
    <main>
      {spaces.map((space) => (
        <div key={space.id}>{space.name}</div>
      ))}
    </main>
  )
}
