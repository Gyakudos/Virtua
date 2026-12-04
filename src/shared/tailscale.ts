/** Helpers for recognising Tailscale addresses without contacting any service. */

export function bareHost(host: string): string {
  const lower = host.trim().toLowerCase()
  const withoutBrackets = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower
  return withoutBrackets.split('%')[0]
}

export function isTailscaleIpv4(address: string): boolean {
  const octets = bareHost(address).split('.').map(Number)
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false
  }
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127
}

export function isTailscaleIpv6(address: string): boolean {
  return bareHost(address).startsWith('fd7a:115c:a1e0:')
}

export function isTailscaleHost(host: string): boolean {
  const lower = host.trim().toLowerCase()
  if (!lower) return false
  if (lower.endsWith('.ts.net')) return true
  return isTailscaleIpv4(lower) || isTailscaleIpv6(lower)
}

export function isTailscaleUrl(value: string): boolean {
  try {
    return isTailscaleHost(new URL(value).hostname)
  } catch {
    return false
  }
}

export function firstTailscaleUrl(urls: string[]): string | null {
  return urls.find(isTailscaleUrl) ?? null
}
