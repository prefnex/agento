import { Cable, Server } from 'lucide-react'

/**
 * Brand marks for external connectors (K062 tiles, admin cards,
 * channels sections). Simplified multicolor glyphs drawn inline —
 * recognizable at tile size without shipping logo assets.
 */

export function GmailIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#4285F4" d="M2 4h4v16H2z" />
      <path fill="#34A853" d="M18 4h4v16h-4z" />
      <path fill="#EA4335" d="M2 4l4 0 6 6-3.5 3.5z" />
      <path fill="#FBBC04" d="M22 4h-4l-6 6 3.5 3.5z" />
      <path
        fill="#EA4335"
        d="M8.5 13.5 12 17l3.5-3.5V20L12 23l-3.5-3z"
        transform="translate(0 -3)"
      />
    </svg>
  )
}

export function GoogleCalendarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" stroke="#dadce0" />
      <path d="M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v3H3z" fill="#4285F4" />
      <rect x="7" y="2" width="2" height="5" rx="1" fill="#4285F4" />
      <rect x="15" y="2" width="2" height="5" rx="1" fill="#4285F4" />
      <text
        x="12"
        y="18.5"
        textAnchor="middle"
        fontSize="9"
        fontWeight="700"
        fill="#1a73e8"
        fontFamily="Arial, sans-serif"
      >
        31
      </text>
    </svg>
  )
}

export function GoogleDriveIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <polygon fill="#FFC107" points="7,2.5 17,2.5 21.5,10.5 11.5,10.5" />
      <polygon fill="#0F9D58" points="7,2.5 2.5,10.5 7,21.5 11.5,10.5" />
      <polygon fill="#4285F4" points="11.5,10.5 21.5,10.5 17,21.5 7,21.5" />
    </svg>
  )
}

export function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#1877F2" />
      <path
        fill="#fff"
        d="M13.2 21v-6.8h2.3l.35-2.7H13.2V9.75c0-.78.22-1.32 1.35-1.32h1.44V5.99c-.25-.03-1.1-.1-2.09-.1-2.07 0-3.49 1.26-3.49 3.58v2.03H8.1v2.7h2.31V21z"
      />
    </svg>
  )
}

export function NotionIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="3" fill="#111111" />
      <text
        x="12"
        y="17.5"
        textAnchor="middle"
        fontSize="12"
        fontWeight="700"
        fill="#fff"
        fontFamily="Georgia, serif"
      >
        N
      </text>
    </svg>
  )
}

export function TelegramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#229ED9"
        fillRule="evenodd"
        d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
      />
    </svg>
  )
}

export function OpenAiIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3.5v17M4.6 7.8l14.8 8.4M19.4 7.8 4.6 16.2" opacity="0.65" />
    </svg>
  )
}

export function AnthropicIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#D97757"
        d="M14.3 4h2.9l5.3 16h-2.9l-1.1-3.5h-5.6L11.8 20H8.9L14.3 4Zm1.4 4.1-2 6h4l-2-6ZM6.9 4h2.9L15.1 20h-2.9l-.8-2.6H7.8L4.9 20H2L6.9 4Z"
      />
    </svg>
  )
}

export function GeminiIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M12 2c.7 5.5 4.5 9.3 10 10-5.5.7-9.3 4.5-10 10-.7-5.5-4.5-9.3-10-10 5.5-.7 9.3-4.5 10-10Z"
      />
    </svg>
  )
}

export function PollinationsIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="#10B981"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" fill="#10B981" />
      <circle cx="12" cy="5.5" r="2.2" />
      <circle cx="12" cy="18.5" r="2.2" />
      <circle cx="5.5" cy="12" r="2.2" />
      <circle cx="18.5" cy="12" r="2.2" />
    </svg>
  )
}

export function OpenCodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="m9 9-3 3 3 3M15 9l3 3-3 3M13 8l-2 8" />
    </svg>
  )
}

export function CustomProviderIcon({ className }: { className?: string }) {
  return <Server aria-hidden="true" className={className} />
}

/** Picks the brand mark for an AI provider (K082). */
export function AiProviderBrandIcon({
  sdkProvider,
  preset,
  className = 'size-6 shrink-0',
}: {
  sdkProvider: string
  preset?: string | null
  className?: string
}) {
  if (sdkProvider === 'openai') {
    return <OpenAiIcon className={className} />
  }
  if (sdkProvider === 'anthropic') {
    return <AnthropicIcon className={className} />
  }
  if (sdkProvider === 'google') {
    return <GeminiIcon className={className} />
  }
  if (sdkProvider === 'openai_compatible') {
    if (preset === 'pollinations') {
      return <PollinationsIcon className={className} />
    }
    if (preset === 'opencode' || preset === 'opencode_go') {
      return <OpenCodeIcon className={className} />
    }
    return <CustomProviderIcon className={className} />
  }
  return <CustomProviderIcon className={className} />
}

/** Picks the brand mark for a connector id (falls back to a generic link glyph). */
export function ConnectorBrandIcon({
  connectorId,
  className = 'size-6 shrink-0',
}: {
  connectorId: string
  className?: string
}) {
  switch (connectorId) {
    case 'gmail':
      return <GmailIcon className={className} />
    case 'google_calendar':
      return <GoogleCalendarIcon className={className} />
    case 'google_drive':
      return <GoogleDriveIcon className={className} />
    case 'facebook':
      return <FacebookIcon className={className} />
    case 'notion':
      return <NotionIcon className={className} />
    case 'telegram':
      return <TelegramIcon className={className} />
    default:
      return <Cable aria-hidden="true" className={className} />
  }
}
