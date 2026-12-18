import { Avatar as AvatarPrimitive } from '@base-ui/react/avatar'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '~/lib/utils'

const avatarVariants = cva(
  'inline-flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-medium text-brand select-none',
  {
    variants: {
      size: {
        sm: 'size-7 text-xs',
        md: 'size-9 text-sm',
        lg: 'size-14 text-lg',
      },
    },
    defaultVariants: {
      size: 'md',
    },
  }
)

function Avatar({
  className,
  size = 'md',
  children,
  ...props
}: AvatarPrimitive.Root.Props & VariantProps<typeof avatarVariants>) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      className={cn(avatarVariants({ size }), className)}
      {...props}
    >
      <AvatarPrimitive.Fallback data-slot="avatar-fallback">{children}</AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  )
}

export { Avatar, avatarVariants }
