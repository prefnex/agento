import { type ReactNode } from 'react'
import BottomBar from '~/components/common/bottom_bar'
import FlashToasts from '~/components/common/flash_toasts'
import Rail from '~/components/common/rail'
import SystemProblemToast from '~/components/common/system_problem_toast'
import UpdateAvailableToast from '~/components/common/update_available_toast'
import SettingsOverlayProvider from '~/components/common/settings_overlay_provider'

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SettingsOverlayProvider>
      <div className="flex min-h-dvh w-full">
        <Rail />
        <div className="flex min-w-0 flex-1 flex-col pb-24 md:pb-0">
          <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
            {children}
          </main>
        </div>
        <BottomBar />
        <FlashToasts />
        <SystemProblemToast />
        <UpdateAvailableToast />
      </div>
    </SettingsOverlayProvider>
  )
}
