import { type ReactNode } from 'react'
import FlashToasts from '~/components/common/flash_toasts'

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 lg:px-10">
        {children}
      </div>
      <FlashToasts />
    </>
  )
}
