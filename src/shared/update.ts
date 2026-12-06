import type { UpdateInfo } from './types'
import { BUILD_VERSION } from './version'

export const UPDATE_REPO = 'Gyakudos/Virtua'
const API = `https://api.github.com/repos/${UPDATE_REPO}`

interface GitHubRelease {
  tag_name: string
  name: string | null
  body: string | null
  html_url: string
  published_at: string | null
}

interface GitHubTag {
  name: string
}

export function parseVersion(value: string): number[] {
  return value.replace(/^v/i, '').trim().split('.').map((part) => Number.parseInt(part, 10) || 0)
}

export function versionIsNewer(current: string, latest: string): boolean {
  const left = parseVersion(current)
  const right = parseVersion(latest)
  const length = Math.max(left.length, right.length, 3)
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    if (b > a) return true
    if (b < a) return false
  }
  return false
}

export function isTrustedUpdateUrl(url: string): boolean {
  return url.startsWith(`https://github.com/${UPDATE_REPO}/`)
}

/**
 * Keeps the request a simple CORS GET so it also works inside the Android
 * WebView. No request is made until the user explicitly asks for a check.
 */
async function getJson<T>(path: string): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch(`${API}${path}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal
    })
    if (!response.ok) {
      const error = new Error(`GitHub returned ${response.status} ${response.statusText}.`) as Error & { status?: number }
      error.status = response.status
      throw error
    }
    return response.json() as Promise<T>
  } finally {
    clearTimeout(timer)
  }
}

function pickLatestTag(names: string[]): string | undefined {
  return names
    .filter((name) => parseVersion(name).length >= 2)
    .sort((a, b) => {
      const left = parseVersion(a)
      const right = parseVersion(b)
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (right[index] ?? 0) - (left[index] ?? 0)
        if (difference !== 0) return difference
      }
      return 0
    })[0]
}

/** Manual, opt-in GitHub check used by desktop and Android. */
export async function checkForUpdate(current: string = BUILD_VERSION): Promise<UpdateInfo> {
  let release: GitHubRelease | null = null

  // Prefer the releases list so pre-releases are visible when they are the newest tag.
  try {
    const releases = await getJson<Array<GitHubRelease & { draft?: boolean }>>('/releases?per_page=20')
    const latest = releases
      .filter((item) => !item.draft && item.tag_name)
      .sort((a, b) => {
        const left = parseVersion(a.tag_name)
        const right = parseVersion(b.tag_name)
        for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
          const difference = (right[index] ?? 0) - (left[index] ?? 0)
          if (difference !== 0) return difference
        }
        return 0
      })[0]
    if (latest) release = latest
  } catch {
    // Fall back below.
  }

  if (!release) {
    try {
      release = await getJson<GitHubRelease>('/releases/latest')
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status !== 404) throw error
    }
  }

  if (!release) {
    const tags = await getJson<GitHubTag[]>('/tags?per_page=20')
    const latest = pickLatestTag(tags.map((tag) => tag.name))
    if (!latest) {
      throw new Error('No GitHub release or version tag found yet. The first post should be tagged 000.015.000.2026 (Major.Minor.Sub.Year).')
    }
    release = {
      tag_name: latest,
      name: `Virtua ${latest}`,
      body: 'No release notes were provided for this tag.',
      html_url: `https://github.com/${UPDATE_REPO}/releases/tag/${encodeURIComponent(latest)}`,
      published_at: null
    }
  }

  return {
    current,
    latest: release.tag_name.replace(/^v/i, ''),
    tag: release.tag_name,
    name: release.name || release.tag_name,
    notes: (release.body || 'No release notes provided.').slice(0, 4000),
    url: release.html_url,
    publishedAt: release.published_at,
    newer: versionIsNewer(current, release.tag_name)
  }
}
