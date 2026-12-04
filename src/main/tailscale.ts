import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { shell } from 'electron'
import { isTailscaleIpv4, isTailscaleIpv6 } from '../shared/tailscale'
import type { TailscaleAction, TailscaleStatus } from '../shared/types'

const execFileAsync = promisify(execFile)
const DOWNLOAD_URL = 'https://tailscale.com/download'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function cliCandidates(): string[] {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
    const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA ?? ''
    return [
      join(programFiles, 'Tailscale', 'tailscale.exe'),
      join(programFilesX86, 'Tailscale', 'tailscale.exe'),
      localAppData ? join(localAppData, 'Tailscale', 'tailscale.exe') : ''
    ].filter(Boolean)
  }
  return ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale']
}

export function findTailscaleCli(): string | null {
  return cliCandidates().find((path) => existsSync(path)) ?? null
}

function emptyStatus(): TailscaleStatus {
  return {
    available: false,
    installed: false,
    running: false,
    backendState: 'Not installed',
    account: null,
    displayName: null,
    tailnet: null,
    magicDnsSuffix: null,
    hostName: null,
    dnsName: null,
    ipv4: null,
    ipv6: null,
    version: null,
    bridgeUrl: null,
    error: 'Tailscale is not installed on this PC.'
  }
}

function describeStatus(raw: Record<string, unknown>): TailscaleStatus {
  const self = asRecord(raw.Self)
  const users = asRecord(raw.User)
  const userId = self.UserID === undefined || self.UserID === null ? '' : String(self.UserID)
  const user = asRecord(users[userId])
  const tailnet = asRecord(raw.CurrentTailnet)
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs.filter(isString) : []
  const backendState = text(raw.BackendState) ?? 'Unknown'
  const running = backendState.toLowerCase() === 'running'
  const needsLogin = backendState.toLowerCase() === 'needslogin'
  const magicDnsSuffix = text(tailnet.MagicDNSSuffix) ?? text(raw.MagicDNSSuffix)
  const dnsName = text(self.DNSName)?.replace(/\.$/, '') ?? null

  return {
    available: true,
    installed: true,
    running,
    backendState,
    account: text(user.LoginName),
    displayName: text(user.DisplayName),
    tailnet: text(tailnet.Name) ?? magicDnsSuffix,
    magicDnsSuffix,
    hostName: text(self.HostName),
    dnsName,
    ipv4: ips.find(isTailscaleIpv4) ?? null,
    ipv6: ips.find(isTailscaleIpv6) ?? null,
    version: text(raw.Version),
    bridgeUrl: null,
    error: needsLogin
      ? 'Tailscale needs a sign-in on this PC.'
      : running
        ? null
        : `Tailscale is ${backendState.toLowerCase() || 'not connected'}.`
  }
}

/** Reads the local Tailscale daemon through its own CLI. No cloud request is made. */
export async function getTailscaleStatus(): Promise<TailscaleStatus> {
  const cli = findTailscaleCli()
  if (!cli) return emptyStatus()
  try {
    const { stdout } = await execFileAsync(cli, ['status', '--json'], {
      timeout: 6000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    })
    const raw = JSON.parse(String(stdout)) as unknown
    return describeStatus(asRecord(raw))
  } catch (error) {
    const stdout = (error as { stdout?: string | Buffer }).stdout
    if (stdout) {
      try {
        return describeStatus(asRecord(JSON.parse(String(stdout))))
      } catch {
        // Fall through to the CLI error below.
      }
    }
    return {
      ...emptyStatus(),
      available: false,
      installed: true,
      backendState: 'Unavailable',
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function launchDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', () => { /* status refresh reports the result */ })
  child.unref()
}

function openDownload(): void {
  void shell.openExternal(DOWNLOAD_URL)
}

/** Open the installed Tailscale tray app, or the download page when it is absent. */
export async function openTailscale(): Promise<TailscaleAction> {
  const cli = findTailscaleCli()
  if (cli) {
    if (process.platform === 'win32') {
      const gui = join(cli, '..', 'tailscale-ipn.exe')
      if (existsSync(gui)) {
        launchDetached(gui, [])
        return { ok: true, message: 'Opened the Tailscale app.' }
      }
    }
    return { ok: true, message: 'Tailscale is installed. Use its tray icon to manage the account.' }
  }
  openDownload()
  return { ok: true, message: 'Opened the Tailscale download page.' }
}

/** Start Tailscale sign-in through the local CLI. This runs only after an explicit click. */
export async function signInTailscale(): Promise<TailscaleAction> {
  const cli = findTailscaleCli()
  if (!cli) {
    openDownload()
    return { ok: true, message: 'Opened the Tailscale download page.' }
  }
  launchDetached(cli, ['up'])
  return {
    ok: true,
    message: 'Tailscale sign-in started. If a browser did not open, use Open Tailscale and sign in there.'
  }
}
