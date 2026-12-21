import { useId, type ReactNode } from 'react'

/**
 * App-icon artwork for the public landing page (K092): the services and the
 * assistant's own tools drawn as rounded app icons. A logo asset module like
 * `common/brand_icons.tsx`: its fills are drawing data, not theme tokens.
 * Every icon is decorative; the caller names it in text next to it.
 */
export type AppIconKind =
  | 'gmail'
  | 'calendar'
  | 'drive'
  | 'telegram'
  | 'notion'
  | 'site'
  | 'vault'
  | 'reminders'
  | 'tasks'
  | 'memory'
  | 'log'
  | 'approve'

const SHAPE = 'M32 0C8 0 0 8 0 32s8 32 32 32 32-8 32-32S56 0 32 0z'

const ARTWORK: Record<AppIconKind, (id: string) => ReactNode> = {
  gmail: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}gmail1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#f1f2f5" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}gmail1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path fill="#4285F4" d="M13 47h7V29.500L12 23v21.500c0 1.400.6 2.500 1 2.500z" />
        <path fill="#34A853" d="M44 47h6.500c1 0 1.500-1 1.500-2.500V23l-8 6.500z" />
        <path fill="#FBBC04" d="M44 19.500v10l8-6v-3.300c0-4-4-5.700-7-3.500z" />
        <path fill="#EA4335" d="M20 29.500v-10l12 9 12-9v10l-12 9z" />
        <path fill="#C5221F" d="M12 20.200v3.300l8 6v-10l-1-.8c-3-2.200-7-.5-7 1.500z" />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  calendar: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}calendar1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eef1f6" />
        </linearGradient>
        <linearGradient id={`${id}calendar2`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b9bff" />
          <stop offset="1" stopColor="#1a5fe0" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}calendar1)`} />
      <g clipPath={`url(#${id}c)`}>
        <rect x="13" y="13" width="38" height="38" rx="8" fill={`url(#${id}calendar2)`} />
        <path d="M13 21a8 8 0 0 1 8-8h22a8 8 0 0 1 8 8v1H13z" fill="#fff" opacity=".28" />
        <path
          d="M21.500 30.500c1.200-3.800 8.500-3.300 8.500 1 0 2.600-2.200 3.600-4.500 3.600 2.800 0 5 1.200 5 4 0 4.900-8.200 5.200-9.500.8M36 30.500l4.500-2.700v15.600"
          fill="none"
          stroke="#fff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  drive: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}drive1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#f1f2f5" />
        </linearGradient>
        <linearGradient id={`${id}drive2`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#22c46b" />
          <stop offset="1" stopColor="#0b8a45" />
        </linearGradient>
        <linearGradient id={`${id}drive3`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd84d" />
          <stop offset="1" stopColor="#fbb400" />
        </linearGradient>
        <linearGradient id={`${id}drive4`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5a9bff" />
          <stop offset="1" stopColor="#2a6bea" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}drive1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          d="M26.500 16.500 14 38.500"
          stroke={`url(#${id}drive2)`}
          strokeWidth="13"
          strokeLinecap="round"
          transform="translate(4 1)"
          fill="none"
        />
        <path
          d="M37 17.500l10 20.500"
          stroke="#fbbc04"
          strokeWidth="13"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M20.500 43.500h24"
          stroke="#3b7df2"
          strokeWidth="13"
          strokeLinecap="round"
          fill="none"
        />
        <path d="M32 27.500l6.500 10h-13z" fill="#fff" />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  telegram: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}telegram1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#43bdf3" />
          <stop offset="1" stopColor="#1b8ad3" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}telegram1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          fill="#fff"
          d="M11.500 31.200 48.500 16.600c2-.7 3.700.5 3.100 3.200l-6.300 29.700c-.4 2.100-1.700 2.600-3.500 1.600l-9.600-7.100-4.700 4.500c-.9.900-1.900.7-1.900-.9l.4-8.500 17.600-15.900c.7-.7-.2-1-1.100-.4L20.800 36.500l-9.200-2.900c-2-.6-2-1.600-.1-2.400z"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
  notion: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}notion1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eeeef0" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}notion1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          d="M14 18.500 41 16l9 6.500V48L23 50l-9-9z"
          fill="#fff"
          stroke="#111112"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path
          d="M14 18.500l9 6.500 27-2.500M23 25v25"
          fill="none"
          stroke="#111112"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path
          d="M30 43V31l12 11V30"
          fill="none"
          stroke="#111112"
          strokeWidth="3.600"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  site: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}site1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4a52" />
          <stop offset="1" stopColor="#141416" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}site1)`} />
      <g clipPath={`url(#${id}c)`}>
        <circle
          cx="32"
          cy="32"
          r="17"
          fill="none"
          stroke="#fff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15 32h34M32 15c6 5 8 11 8 17s-2 12-8 17c-6-5-8-11-8-17s2-12 8-17z"
          fill="none"
          stroke="#fff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
  vault: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}vault1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#27436f" />
          <stop offset="1" stopColor="#0f1f3d" />
        </linearGradient>
        <linearGradient id={`${id}vault2`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#bcd3ff" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}vault1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          d="M22 29v-5a10 10 0 0 1 20 0v5"
          fill="none"
          stroke="#fff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="16" y="28" width="32" height="23" rx="6.500" fill={`url(#${id}vault2)`} />
        <circle cx="32" cy="38" r="3.200" fill="#17305a" />
        <path d="M32 39v5" stroke="#17305a" strokeWidth="3" strokeLinecap="round" />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
  reminders: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}reminders1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb340" />
          <stop offset="1" stopColor="#f57c00" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}reminders1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          fill="#fff"
          d="M32 13c-8 0-13 6-13 13.500 0 8-3 11-5 13.500-1 1.400-.2 3 1.500 3h33c1.700 0 2.500-1.600 1.500-3-2-2.500-5-5.500-5-13.500C45 19 40 13 32 13z"
        />
        <path d="M26.500 47.500a5.800 5.800 0 0 0 11 0z" fill="#fff" />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
  tasks: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}tasks1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2fd07a" />
          <stop offset="1" stopColor="#0c9a4e" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}tasks1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          d="M15 21.500l3.500 3.500 6-7M15 40.500l3.500 3.500 6-7M33 22h16M33 41h16"
          fill="none"
          stroke="#fff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
  memory: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}memory1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ececf0" />
        </linearGradient>
        <linearGradient id={`${id}memory2`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff6f91" />
          <stop offset="1" stopColor="#f0244f" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}memory1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          fill={`url(#${id}memory2)`}
          d="M32 50C20 42 13.500 35.500 13.500 27a9.800 9.800 0 0 1 18.500-4.500A9.800 9.800 0 0 1 50.500 27C50.500 35.500 44 42 32 50z"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  log: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}log1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eef1f6" />
        </linearGradient>
        <linearGradient id={`${id}log2`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b9bff" />
          <stop offset="1" stopColor="#1a5fe0" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}log1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          fill={`url(#${id}log2)`}
          d="M22 12h14l11 11v24a5 5 0 0 1-5 5H22a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5z"
        />
        <path fill="#bcd5ff" d="M36 12l11 11h-8a3 3 0 0 1-3-3z" />
        <path d="M24 33h16M24 41h10" stroke="#fff" strokeWidth="3.500" strokeLinecap="round" />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(17,17,18,.09)" strokeWidth="1" />
    </>
  ),
  approve: (id) => (
    <>
      <defs>
        <linearGradient id={`${id}approve1`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8b6cff" />
          <stop offset="1" stopColor="#5a35d6" />
        </linearGradient>
      </defs>
      <path d={SHAPE} fill={`url(#${id}approve1)`} />
      <g clipPath={`url(#${id}c)`}>
        <path
          fill="#fff"
          d="M32 12l16 6v12c0 10-6.500 17.500-16 21.500C22.500 47.500 16 40 16 30V18z"
        />
        <path
          d="M25 31.500l5 5 9.500-10"
          fill="none"
          stroke="#6a45e6"
          strokeWidth="4.500"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path d={SHAPE} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1" />
    </>
  ),
}

export default function AppIcon({ kind, className }: { kind: AppIconKind; className?: string }) {
  // `useId` may hold characters that are not valid inside `url(#...)`.
  const id = `app-icon-${useId().replace(/[^\w-]/g, '')}`

  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <clipPath id={`${id}c`}>
          <path d={SHAPE} />
        </clipPath>
      </defs>
      {ARTWORK[kind](id)}
    </svg>
  )
}
