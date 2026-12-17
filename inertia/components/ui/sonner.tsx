import { useEffect, useState } from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from 'lucide-react'

function readScheme(): ToasterProps['theme'] {
  if (typeof document === 'undefined') return 'light'
  return document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light'
}

const Toaster = ({ ...props }: ToasterProps) => {
  const [theme, setTheme] = useState<ToasterProps['theme']>(readScheme)

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readScheme()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-scheme'],
    })
    return () => observer.disconnect()
  }, [])

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        classNames: {
          toast: 'glass-thick rounded-xl shadow-elevation-2',
          success: 'text-success',
          error: 'text-destructive',
          info: 'text-foreground',
          warning: 'text-warning',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
