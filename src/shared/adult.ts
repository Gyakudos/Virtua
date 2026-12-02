/**
 * Shared content-mode rules for Virtua's desktop and phone chats.
 *
 * Adults-only roleplay is opt-in and local-only. This module never generates
 * content itself; it only appends boundaries to the system prompt and stores
 * per-VRM toggles so both apps behave the same way.
 */

export const ADULT_MODE_KEY = 'adult.enabled'
export const ADULT_VRM_KEY = 'adult.vrms'
export const ADULT_VISUAL_KEY = 'adult.visual.vrms'

const STANDARD_BOUNDARY =
  'Keep replies and roleplay SFW. Do not generate explicit sexual content.'

function adultBoundary(identity?: string): string {
  return [
    'Adult mode is enabled.',
    identity ? `The active character is ${identity}.` : '',
    'Consenting adult fictional roleplay may include mature romantic or sexual themes when the user asks.',
    'The character and user are adults. No minors, coercion, non-consent, sexual violence, real-person impersonation, or illegal content.',
    'Respect the user’s stated limits and keep everything fictional.'
  ].filter(Boolean).join(' ')
}

export function applyContentMode(
  systemPrompt: string,
  adultEnabled: boolean,
  identity?: string
): string {
  return `${systemPrompt}\n\n${adultEnabled ? adultBoundary(identity) : STANDARD_BOUNDARY}`
}

/** Display name for a linked VRM path, e.g. `Rain Beta.vrm` → `Rain Beta`. */
export function vrmDisplayName(path: string | null | undefined): string {
  if (!path) return ''
  const file = path.split(/[\\/]/).pop()?.trim() ?? ''
  return file.replace(/\.[^.]+$/, '').trim()
}

function vrmKey(name: string): string {
  return name.trim().toLowerCase()
}

function readMap(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

function mapEnabled(raw: string | null, name: string): boolean {
  if (!name.trim()) return false
  return readMap(raw)[vrmKey(name)] === true
}

function mapSet(raw: string | null, name: string, enabled: boolean): string {
  const next = readMap(raw)
  if (enabled) next[vrmKey(name)] = true
  else delete next[vrmKey(name)]
  return JSON.stringify(next)
}

export function adultVrmEnabled(raw: string | null, name: string): boolean {
  return mapEnabled(raw, name)
}

export function setAdultVrmEnabled(raw: string | null, name: string, enabled: boolean): string {
  return mapSet(raw, name, enabled)
}

export function adultVisualEnabled(raw: string | null, name: string): boolean {
  return mapEnabled(raw, name)
}

export function setAdultVisualEnabled(raw: string | null, name: string, enabled: boolean): string {
  return mapSet(raw, name, enabled)
}
