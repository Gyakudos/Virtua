import { useCallback, useEffect, useState } from 'react'
import { vrmDisplayName } from '../shared/adult'
import type { AvatarConfig, TailscaleStatus, UpdateInfo } from '../shared/types'
import { BUILD_VERSION } from '../shared/version'
import MobileChat from './MobileChat'
import MobileSync from './MobileSync'
import type { LinkStatus } from './linkedApi'
import type { MobileControls, MobileMode } from './mobile'
import { openExternalLink } from './native'

type View = 'assistant' | 'rp' | 'sync'

interface Props {
  mode: MobileMode
  controls: MobileControls
}

export default function MobileHost({ mode, controls }: Props) {
  const [view, setView] = useState<View>('assistant')
  const [status, setStatus] = useState<LinkStatus>(controls.linkStatus())
  const [showSetup, setShowSetup] = useState(false)
  const [setupNotice, setSetupNotice] = useState('')
  const [modelInfo, setModelInfo] = useState('')
  const [modeBusy, setModeBusy] = useState(false)
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig | null>(null)
  const [adultName, setAdultName] = useState('')
  const [adultEnabled, setAdultEnabled] = useState(false)
  const [adultVisual, setAdultVisual] = useState(false)
  const [adultBusy, setAdultBusy] = useState(false)
  const [tailscale, setTailscale] = useState<TailscaleStatus | null>(null)
  const [tailscaleBusy, setTailscaleBusy] = useState(false)
  const [tailscaleMessage, setTailscaleMessage] = useState('')
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')

  useEffect(() => controls.onLinkStatus(setStatus), [controls])

  const report = (error: unknown): void => {
    setSetupNotice(error instanceof Error ? error.message : String(error))
  }

  const adultKey = vrmDisplayName(avatarConfig?.vrmPath ?? null)

  const loadAdult = useCallback(async (): Promise<void> => {
    try {
      const config = await window.api.avatar.getConfig()
      setAvatarConfig(config)
      const key = vrmDisplayName(config.vrmPath)
      const title = config.vrmPath
        ? await window.api.avatar.getTitle(config.vrmPath).catch(() => key)
        : ''
      setAdultName(title || key)
      const [enabled, visual] = await Promise.all([
        window.api.adult.get(key || null),
        window.api.adult.getVisual(key || null)
      ])
      setAdultEnabled(enabled)
      setAdultVisual(enabled && visual)
    } catch (error) {
      report(error)
    }
  }, [])

  const toggleAdult = async (enabled: boolean): Promise<void> => {
    if (enabled && !window.confirm(
      `Enable Adult mode${adultName ? ` for ${adultName}` : ''}? This allows mature fictional roleplay between consenting adult characters. No minors, coercion, or real-person impersonation. You can turn it off any time.`
    )) return
    setAdultBusy(true)
    try {
      setAdultEnabled(enabled)
      if (!enabled) setAdultVisual(false)
      await window.api.adult.set(enabled, adultKey || null)
      if (!enabled) await window.api.adult.setVisual(false, adultKey || null)
      window.dispatchEvent(new CustomEvent('virtua-adult-changed'))
    } catch (error) {
      report(error)
    } finally {
      setAdultBusy(false)
    }
  }

  const toggleAdultVisual = async (enabled: boolean): Promise<void> => {
    if (!adultName) return
    if (enabled && !window.confirm(
      `Show mature visuals for ${adultName}? This hides that VRM's separately modeled clothing and reveals any mature parts the model author built in. Only use a model whose license allows this. Everything stays on this phone.`
    )) return
    setAdultVisual(enabled)
    try {
      await window.api.adult.setVisual(enabled, adultKey || null)
      window.dispatchEvent(new CustomEvent('virtua-adult-changed'))
    } catch (error) {
      report(error)
    }
  }

  const loadTailscale = async (): Promise<void> => {
    try {
      setTailscale(await window.api.tailscale.status())
    } catch (error) {
      setTailscaleMessage(error instanceof Error ? error.message : String(error))
    }
  }

  const openTailscale = async (): Promise<void> => {
    setTailscaleBusy(true)
    setTailscaleMessage('')
    try {
      const result = await window.api.tailscale.openApp()
      setTailscaleMessage(result.message)
      window.setTimeout(() => { void loadTailscale() }, 1500)
    } catch (error) {
      report(error)
    } finally {
      setTailscaleBusy(false)
    }
  }

  const checkUpdate = async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateMessage('')
    try {
      const info = await window.api.update.check()
      setUpdate(info)
      setUpdateMessage(info.newer
        ? `Virtua ${info.latest} is available.`
        : `You are up to date on ${info.latest}.`)
    } catch (error) {
      report(error)
    } finally {
      setUpdateBusy(false)
    }
  }

  const openRelease = async (): Promise<void> => {
    if (!update) return
    try {
      await openExternalLink(update.url)
    } catch (error) {
      report(error)
    }
  }

  const openSettings = (): void => {
    setShowSetup(true)
    setSetupNotice('')
    setTailscaleMessage('')
    void loadAdult()
    void loadTailscale()
  }

  const switchMode = async (next: MobileMode): Promise<void> => {
    setModeBusy(true)
    setSetupNotice('')
    try {
      await controls.setMode(next)
    } catch (error) {
      report(error)
    } finally {
      setModeBusy(false)
    }
  }

  const listModels = async (): Promise<void> => {
    try {
      const list = await controls.models()
      setModelInfo(list.length ? list.map((item) => item.name).join(' · ') : 'No GGUF imported yet.')
    } catch (error) {
      report(error)
    }
  }

  useEffect(() => {
    const refresh = (): void => { void listModels() }
    window.addEventListener('virtua-models-changed', refresh)
    return () => window.removeEventListener('virtua-models-changed', refresh)
  }, [controls])

  const importModel = async (): Promise<void> => {
    try {
      await controls.pickModel()
      setSetupNotice('GGUF imported. Open a chat’s model list to select it.')
      await listModels()
    } catch (error) {
      report(error)
    }
  }

  const importBundle = async (): Promise<void> => {
    try {
      const summary = await controls.importBundle()
      setSetupNotice(`Imported ${summary.conversations} chats and ${summary.messages} messages.`)
    } catch (error) {
      report(error)
    }
  }

  const exportBundle = async (): Promise<void> => {
    try {
      await controls.exportBundle()
      setSetupNotice('Backup exported from this phone.')
    } catch (error) {
      report(error)
    }
  }

  return (
    <div className="mobile-shell">
      <header className="mobile-topbar">
        <div className="mobile-brand">
          <span className="brand-mark" aria-hidden="true">V</span>
          <div>
            <strong>Virtua</strong>
            <small>
              <span className={status === 'connected' ? 'model-dot online' : 'model-dot'} />
              {mode === 'linked' ? `Desktop · ${status}` : 'Running on this phone'}
            </small>
          </div>
        </div>
        <button type="button" className="topbar-action" onClick={openSettings}>
          Settings
        </button>
      </header>

      <main className="mobile-main">
        {view === 'sync'
          ? <MobileSync controls={controls} status={status} />
          : <MobileChat key={view} kind={view} controls={controls} mode={mode} />}
      </main>

      <nav className="mobile-tabs" aria-label="Main views">
        <button
          type="button"
          className={view === 'assistant' ? 'active' : ''}
          onClick={() => setView('assistant')}
        >
          <span className="tab-icon" aria-hidden="true">✦</span>
          <span>Assistant</span>
        </button>
        <button
          type="button"
          className={view === 'rp' ? 'active' : ''}
          onClick={() => setView('rp')}
        >
          <span className="tab-icon" aria-hidden="true">◈</span>
          <span>Roleplay</span>
        </button>
        <button
          type="button"
          className={view === 'sync' ? 'active' : ''}
          onClick={() => setView('sync')}
        >
          <span className="tab-icon" aria-hidden="true">⇄</span>
          <span>Portable Sync</span>
        </button>
      </nav>

      {showSetup && (
        <div className="sheet-backdrop" onClick={() => setShowSetup(false)}>
          <section className="sheet setup-sheet" onClick={(event) => event.stopPropagation()}>
            <header className="sheet-head">
              <strong>Settings</strong>
              <button type="button" onClick={() => setShowSetup(false)}>Close</button>
            </header>
            <div className="sheet-body">
              <div className="setup-group">
                <h4>Where Virtua runs</h4>
                <div className="segmented">
                  <button
                    type="button"
                    className={mode === 'local' ? 'active' : ''}
                    disabled={modeBusy}
                    onClick={() => void switchMode('local')}
                  >
                    Phone
                  </button>
                  <button
                    type="button"
                    className={mode === 'linked' ? 'active' : ''}
                    disabled={modeBusy}
                    onClick={() => void switchMode('linked')}
                  >
                    Desktop link
                  </button>
                </div>
                <p className="sheet-hint">
                  {modeBusy
                    ? 'Copying your current avatar to this phone and switching…'
                    : mode === 'local'
                      ? 'GGUF models and data stay on this phone. No PC or internet needed.'
                      : 'Uses your desktop over LAN or Tailscale. No cloud relay.'}
                </p>
              </div>

              {mode === 'local' && (
                <div className="setup-group">
                  <h4>On-device files</h4>
                  <div className="setup-actions">
                    <button type="button" className="sync-button" onClick={() => void listModels()}>
                      Model list
                    </button>
                    <button type="button" className="sync-button primary" onClick={() => void importModel()}>
                      Import GGUF
                    </button>
                    <button type="button" className="sync-button" onClick={() => void importBundle()}>
                      Import backup
                    </button>
                    <button type="button" className="sync-button" onClick={() => void exportBundle()}>
                      Export backup
                    </button>
                  </div>
                  {modelInfo && <p className="sheet-hint">{modelInfo}</p>}
                </div>
              )}

              {mode === 'linked' && (
                <div className="setup-group">
                  <h4>Desktop bridge</h4>
                  <p className="sheet-hint">
                    Open <strong>Portable Sync</strong> on the PC and scan its QR from the Portable Sync tab.
                  </p>
                </div>
              )}

              <div className="setup-group">
                <h4>{mode === 'linked' ? 'Tailscale account · desktop' : 'Tailscale account · phone'}</h4>
                {!tailscale
                  ? <p className="sheet-hint">Checking the local Tailscale app…</p>
                  : (
                    <>
                      <p className="sheet-hint">
                        {tailscale.available
                          ? `${tailscale.running ? 'Connected' : tailscale.backendState}${tailscale.account ? ` · ${tailscale.account}` : ''}${tailscale.tailnet ? ` · ${tailscale.tailnet}` : ''}`
                          : (tailscale.error ?? 'Tailscale is not installed.')}
                      </p>
                      {tailscale.available && (
                        <p className="sheet-hint">
                          {tailscale.hostName ?? (mode === 'linked' ? 'Desktop' : 'Android phone')}
                          {tailscale.ipv4 ? ` · ${tailscale.ipv4}` : ''}
                          {mode === 'linked' && tailscale.bridgeUrl ? <><br /><code>{tailscale.bridgeUrl}</code></> : null}
                        </p>
                      )}
                    </>
                  )}
                <div className="setup-actions">
                  <button
                    type="button"
                    className="sync-button"
                    disabled={tailscaleBusy}
                    onClick={() => void loadTailscale()}
                  >
                    {tailscaleBusy ? 'Checking…' : 'Refresh'}
                  </button>
                  <button
                    type="button"
                    className="sync-button primary"
                    disabled={tailscaleBusy}
                    onClick={() => void openTailscale()}
                  >
                    {tailscale?.installed ? 'Open Tailscale' : 'Get Tailscale'}
                  </button>
                  {mode === 'linked' && tailscale?.bridgeUrl && (
                    <button
                      type="button"
                      className="sync-button"
                      onClick={() => {
                        void navigator.clipboard.writeText(tailscale.bridgeUrl ?? '')
                          .then(() => setTailscaleMessage('Copied the PC bridge address.'))
                          .catch(report)
                      }}
                    >
                      Copy address
                    </button>
                  )}
                </div>
                {tailscaleMessage && <p className="sheet-hint">{tailscaleMessage}</p>}
                <p className="sheet-hint">
                  Sign in to the same tailnet on both devices, then pair the PC address from Portable Sync.
                  The Virtua bridge is still opt-in and direct — no cloud relay.
                </p>
              </div>

              <div className="setup-group">
                <h4>Updates</h4>
                <p className="sheet-hint">
                  Current build <code>{BUILD_VERSION}</code>. Checking contacts GitHub only when you tap the button
                  and compares the latest release tag, <code>Major.Minor.Sub.Year</code>, with this build.
                </p>
                <div className="setup-actions">
                  <button
                    type="button"
                    className="sync-button primary"
                    disabled={updateBusy}
                    onClick={() => void checkUpdate()}
                  >
                    {updateBusy ? 'Checking GitHub…' : 'Check for updates'}
                  </button>
                  {update?.newer && (
                    <button
                      type="button"
                      className="sync-button"
                      onClick={() => void openRelease()}
                    >
                      Open release
                    </button>
                  )}
                </div>
                {updateMessage && <p className="sheet-hint">{updateMessage}</p>}
                {update?.newer && update.tag && (
                  <p className="sheet-hint">Latest tag <code>{update.tag}</code> · {update.name}</p>
                )}
              </div>

              <div className="setup-group">
                <h4>Adult mode{adultName ? ` · ${adultName}` : ''}</h4>
                <p className="sheet-hint">
                  Off by default and stored per VRM on this device. Consenting adult fictional characters only —
                  no minors, coercion, non-consent, sexual violence, real-person impersonation, or illegal content.
                </p>
                <div className="setup-actions">
                  <button
                    type="button"
                    className={`sync-button ${adultEnabled ? 'primary' : ''}`}
                    disabled={adultBusy}
                    onClick={() => void toggleAdult(!adultEnabled)}
                  >
                    {adultEnabled ? 'Adult mode on' : 'Adult mode off'}
                  </button>
                  {adultEnabled && avatarConfig?.vrmPath && (
                    <button
                      type="button"
                      className={`sync-button ${adultVisual ? 'primary' : ''}`}
                      onClick={() => void toggleAdultVisual(!adultVisual)}
                    >
                      {adultVisual ? 'Mature visual on' : 'Mature visual off'}
                    </button>
                  )}
                </div>
                <p className="sheet-hint">
                  {avatarConfig?.vrmPath
                    ? 'Mature visual hides only separately modeled clothing and reveals parts the VRM author built in.'
                    : 'No VRM linked. Adult text still applies to the shared chat, and turning it off clears this setting.'}
                </p>
              </div>

              {setupNotice && <div className="sync-message">{setupNotice}</div>}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
