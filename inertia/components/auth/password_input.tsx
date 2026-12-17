import * as React from 'react'
import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { cn } from '~/lib/utils'

export default function PasswordInput({
  className,
  showLabel,
  hideLabel,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type' | 'dir'> & { showLabel: string; hideLabel: string }) {
  const [visible, setVisible] = useState(false)

  return (
    <div className={cn('relative', className)}>
      <Input type={visible ? 'text' : 'password'} className="pe-12" {...props} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute end-0 top-1/2 -translate-y-1/2"
        onClick={() => setVisible((value) => !value)}
        aria-label={visible ? hideLabel : showLabel}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </Button>
    </div>
  )
}
