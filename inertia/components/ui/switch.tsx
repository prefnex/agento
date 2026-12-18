import { Switch as SwitchPrimitive } from '@base-ui/react/switch'
import { cn } from '~/lib/utils'

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <span data-slot="switch-touch-target" className="inline-flex min-h-11 items-center">
      <SwitchPrimitive.Root
        data-slot="switch"
        className={cn(
          'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-input p-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive data-checked:bg-primary',
          className
        )}
        {...props}
      >
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className="block size-5 rounded-full bg-card shadow-elevation-1 transition-transform data-checked:translate-x-5 rtl:data-checked:-translate-x-5"
        />
      </SwitchPrimitive.Root>
    </span>
  )
}

export { Switch }
