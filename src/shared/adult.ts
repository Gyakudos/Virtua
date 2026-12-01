/**
 * Shared content-mode rules for Virtua's desktop and phone chats.
 *
 * Adults-only roleplay is opt-in and local-only. This module never generates
 * content itself; it only appends boundaries to the system prompt so both apps
 * behave the same way with the same GGUF model.
 */

export const ADULT_MODE_KEY = 'adult.enabled'
export const ADULT_VRM_KEY = 'adult.vrms'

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

export function adultVrmEnabled(raw: string | null, name: string): boolean {
  if (!name.trim()) return false
  try {
    const parsed = raw ? JSON.parse(raw) as Record<string, unknown> : {}
    return parsed[vrmKey(name)] === true
  } catch {
    return false
  }
}

export function setAdultVrmEnabled(raw: string | null, name: string, enabled: boolean): string {
  let parsed: Record<string, unknown> = {}
  try {
    parsed = raw ? JSON.parse(raw) as Record<string, unknown> : {}
  } catch {
    parsed = {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {}
  if (enabled) parsed[vrmKey(name)] = true
  else delete parsed[vrmKey(name)]
  return JSON.stringify(parsed)
}
