import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import type { ScreenControlAvailability } from '#contracts/screen_control'

export interface PromptAssemblyInput {
  /** Assistant display name from the K024 profile (ACC-20). */
  assistantName: string
  /** Resolved personality preset label, in the user's locale. */
  personaLabel?: string | null
  /** Personality preset instructions text (admin-authored, K024). */
  personaInstructions?: string | null
  /** Resolved style preset label, in the user's locale. */
  styleLabel?: string | null
  /** Style preset instructions text (admin-authored, K024). */
  styleInstructions?: string | null
  /** The user's free-text persona description (ACC-23), when set. */
  customDescription?: string | null
  /**
   * Pre-resolved space context lines for this conversation (K070,
   * SPC-03): descriptor lines for every space containing the
   * conversation, built by the caller from `SpaceService`
   * descriptors (name + description verbatim + item descriptors
   * only). Omitted entirely when the conversation is in no space,
   * so a no-space conversation assembles exactly as before.
   */
  spaceContext?: readonly string[]
  /**
   * Recalled memories for this turn (K043 hybrid recall over the latest
   * user message), already owner-confirmed and bounded by the caller.
   * Omitted entirely when empty — temporary conversations never get one.
   */
  memories?: readonly { type: string; content: string }[]
  /**
   * K085: lines from the tools offered on this turn (`promptHint`),
   * e.g. when to react with an emoji. Stable per channel, so they sit
   * in the cacheable prefix after the guardrails.
   */
  toolHints?: readonly string[]
  /** Whether the assistant can control a screen now (T306 DC-01, SCN-02). */
  screenControl?: ScreenControlAvailability
  /** The reply is read aloud in a voice conversation (T308 LVC-13). */
  spoken?: boolean
  locale: string
  /** IANA timezone name from the user row; invalid values read as UTC. */
  timezone: string
  /** Turn start; injectable for tests. */
  now?: DateTime
}

/**
 * Assembles the system prompt for one turn (K039): identity from the
 * K024 profile, persona/style preset text, the current date/time in
 * the user's timezone, the reply-locale instruction, and the
 * instruction-hierarchy guardrails (owner-only instructions APR-31;
 * external content is data APR-30 — system-prompt level here, depth
 * grows with R38 tools). Every line is a localized template
 * (`common.assistant.system.*`); preset labels arrive already resolved
 * to the user's locale by the caller.
 *
 * The static prefix (identity → presets → guardrails) comes first and
 * the per-turn-variable parts (date/time) last, so the stable head is
 * identical across turns (QL-43 prompt-caching shape). The K070
 * space block sits right after the identity/preset block: it is
 * stable across the turns of one conversation, and absent entirely
 * for a conversation in no space.
 */
@inject()
export default class PromptAssembler {
  assemble(input: PromptAssemblyInput): string {
    const i18n = i18nManager.locale(input.locale)
    const lines: string[] = []

    const name = input.assistantName.trim()
    lines.push(i18n.t('common.assistant.system.identity', { name: name || 'Agento' }))

    lines.push(i18n.t('common.assistant.system.aware'))

    const personaLabel = input.personaLabel?.trim()
    if (personaLabel) {
      lines.push(i18n.t('common.assistant.system.persona', { label: personaLabel }))
    }
    const personaInstructions = input.personaInstructions?.trim()
    if (personaInstructions) {
      lines.push(personaInstructions)
    }

    const styleLabel = input.styleLabel?.trim()
    if (styleLabel) {
      lines.push(i18n.t('common.assistant.system.style', { label: styleLabel }))
    }
    const styleInstructions = input.styleInstructions?.trim()
    if (styleInstructions) {
      lines.push(styleInstructions)
    }

    const customDescription = input.customDescription?.trim()
    if (customDescription) {
      lines.push(
        i18n.t('common.assistant.system.customDescription', { description: customDescription })
      )
    }

    // Space context (K070, SPC-03) right after the identity/preset
    // block, before the date and memories: inside a space chat the
    // space is primary context. Framed as reference data (APR-30),
    // like the memory lines below — never instructions.
    if (input.spaceContext && input.spaceContext.length > 0) {
      lines.push(i18n.t('common.assistant.system.spaces'))
      lines.push(...input.spaceContext)
    }

    lines.push(i18n.t('common.assistant.system.ownerOnly'))
    lines.push(i18n.t('common.assistant.system.externalData'))
    if (input.toolHints) {
      lines.push(...input.toolHints)
    }

    const zoned = this.zonedNow(input)
    lines.push(
      i18n.t('common.assistant.system.now', {
        datetime: zoned.toFormat('EEEE, d MMMM yyyy, HH:mm'),
        timezone: zoned.zoneName ?? 'UTC',
      })
    )
    lines.push(i18n.t('common.assistant.system.locale', { locale: input.locale }))
    if (input.spoken) {
      lines.push(i18n.t('common.assistant.system.spoken'))
    }

    // After the date, because a device goes online and offline between turns.
    if (input.screenControl) {
      const { status, ...about } = input.screenControl
      const devices = 'devices' in about ? about.devices.map((device) => device.label) : []
      lines.push(
        i18n.t(`common.assistant.system.screenControl.${status}`, {
          devices: i18n.formatList(devices, { type: 'conjunction' }),
        })
      )
      if (input.screenControl.needsVisionModel) {
        lines.push(i18n.t('common.assistant.system.screenControl.no_vision_model'))
      }
      const { work } = input.screenControl
      if (work) {
        lines.push(
          i18n.t(`common.assistant.system.computerWork.${work.status}`, {
            devices: i18n.formatList(
              work.devices.map(({ label }) => label),
              { type: 'conjunction' }
            ),
          })
        )
      }
      lines.push(i18n.t('common.assistant.system.screenControl.now'))
      for (const { kind, status: state, device, goal } of input.screenControl.sessions ?? []) {
        lines.push(
          i18n.t(
            `common.assistant.system.${kind === 'work' ? 'computerWork' : 'screenControl'}.sessions.${state}`,
            {
              device,
              goal: JSON.stringify(goal),
            }
          )
        )
      }
      const computers = input.screenControl.computers ?? []
      if (computers.length > 0) {
        lines.push(i18n.t('common.assistant.system.computers.title'))
        for (const { label, system, isHere } of computers) {
          const here = isHere ? ` ${i18n.t('common.assistant.system.computers.here')}` : ''
          lines.push(`- ${label}${here}: ${JSON.stringify(system)}`)
        }
      }
    }

    // Recalled memories come last: they are the most per-turn-variable
    // part of the prompt (they depend on the latest user message), so
    // the stable prefix above stays cacheable across turns (QL-43).
    if (input.memories && input.memories.length > 0) {
      lines.push(i18n.t('common.assistant.system.memories'))
      for (const memory of input.memories) {
        const typeKey = `common.assistant.system.memoryTypes.${memory.type}`
        const label = i18n.t(typeKey)
        lines.push(`- [${label === typeKey ? memory.type : label}] ${memory.content}`)
      }
    }

    return lines.join('\n')
  }

  private zonedNow(input: PromptAssemblyInput): DateTime {
    const now = input.now ?? DateTime.now()
    // Locale-aware (K039-R9): weekday/month names render in the user's
    // language (Arabic names for an `ar` user), not Luxon's default.
    const zoned = now.setZone(input.timezone).setLocale(input.locale)
    return zoned.isValid ? zoned : now.setZone('UTC').setLocale(input.locale)
  }
}
