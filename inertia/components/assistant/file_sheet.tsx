import type { ReactNode } from 'react'

/** The sheet a file is written on, under the assistant's head, with its story beside it. */
export default function FileSheet({
  tabs,
  note,
  bar,
  aside,
  children,
}: {
  tabs: ReactNode
  note: ReactNode
  /** Floats over the end of the sheet. */
  bar: ReactNode
  aside: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <section className="bg-card border-border shadow-elevation-2 relative col-start-1 flex min-h-[36rem] min-w-0 flex-col rounded-2xl border">
        {tabs}
        <div className="flex flex-1 flex-col gap-6 px-6 pt-4 pb-8 @3xl:px-14">
          <p className="text-muted-foreground text-sm leading-relaxed">{note}</p>
          {children}
        </div>
        <div className="pointer-events-none sticky bottom-24 z-10 flex justify-center px-2 pb-4 md:bottom-4">
          <div className="bg-popover border-border shadow-elevation-3 pointer-events-auto flex max-w-full items-center gap-0.5 rounded-pill border p-1.5">
            {bar}
          </div>
        </div>
      </section>
      <aside className="px-2 pt-8 @4xl:col-start-2 @4xl:row-start-3 @4xl:px-0 @4xl:pt-6">
        {aside}
      </aside>
    </>
  )
}
