import { shell } from 'electron'
import type { UpdateInfo } from '../shared/types'
import { BUILD_VERSION } from '../shared/version'
import { checkForUpdate as checkGitHubUpdate, isTrustedUpdateUrl } from '../shared/update'

/** Manual, opt-in GitHub check. No request is made until the user clicks the button. */
export async function checkForUpdate(): Promise<UpdateInfo> {
  return checkGitHubUpdate(BUILD_VERSION)
}

export async function openUpdate(url: string): Promise<void> {
  if (!isTrustedUpdateUrl(url)) throw new Error('Refusing to open an untrusted update URL.')
  await shell.openExternal(url)
}
