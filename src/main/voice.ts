import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import whisperFactory, { type WhisperModule } from 'whisper.cpp'
import type { SpokenAudio, TranscriptionResult, VoiceConfig, VoiceProfile, VoiceStatus } from '../shared/types'
import { localAssetPath } from './assets'
import * as store from './storage'

const SAMPLE_RATE = 16_000
const MAX_TRANSCRIBE_SECONDS = 30
const MAX_SPEAK_CHARS = 2_000

const DEFAULT_CONFIG: VoiceConfig = {
  ttsEngine: 'sapi',
  sapiVoice: '',
  sapiRate: 0,
  sapiVolume: 100,
  sapiPitch: 100,
  piperExecutable: '',
  piperModel: '',
  piperConfig: '',
  sttLanguage: 'en',
  autoSpeak: false,
  activeProfileId: '',
  profiles: [],
  personaVoices: {}
}

function clampRate(value: unknown): number {
  return Math.max(-10, Math.min(10, Number(value) || 0))
}

function clampVolume(value: unknown): number {
  return Math.max(0, Math.min(100, Number(value ?? 100) || 0))
}

function clampPitch(value: unknown): number {
  return Math.max(50, Math.min(200, Number(value ?? 100) || 100))
}

function sanitizeProfile(raw: unknown): VoiceProfile | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<VoiceProfile>
  const id = String(value.id ?? '').trim().slice(0, 120)
  const name = String(value.name ?? '').trim().slice(0, 80)
  if (!id || !name) return null
  return {
    id,
    name,
    ttsEngine: value.ttsEngine === 'piper' ? 'piper' : 'sapi',
    sapiVoice: String(value.sapiVoice ?? '').slice(0, 200),
    sapiRate: clampRate(value.sapiRate),
    sapiVolume: clampVolume(value.sapiVolume),
    sapiPitch: clampPitch(value.sapiPitch)
  }
}

function sanitizeVoiceConfig(config: Partial<VoiceConfig> | null | undefined): VoiceConfig {
  const base = { ...DEFAULT_CONFIG, ...(config ?? {}) }
  const profiles = Array.isArray(base.profiles)
    ? base.profiles.map(sanitizeProfile).filter((item): item is VoiceProfile => Boolean(item)).slice(0, 50)
    : []
  const personaVoices: Record<string, string> = {}
  if (base.personaVoices && typeof base.personaVoices === 'object') {
    for (const [personaId, profileId] of Object.entries(base.personaVoices)) {
      const key = String(personaId).trim().slice(0, 120)
      const value = String(profileId).trim().slice(0, 120)
      if (key && value) personaVoices[key] = value
    }
  }
  const activeProfileId = profiles.some((profile) => profile.id === base.activeProfileId)
    ? String(base.activeProfileId)
    : ''
  return {
    ttsEngine: base.ttsEngine === 'piper' ? 'piper' : 'sapi',
    sapiVoice: String(base.sapiVoice ?? '').slice(0, 200),
    sapiRate: clampRate(base.sapiRate),
    sapiVolume: clampVolume(base.sapiVolume),
    sapiPitch: clampPitch(base.sapiPitch),
    piperExecutable: String(base.piperExecutable ?? '').slice(0, 1000),
    piperModel: String(base.piperModel ?? '').slice(0, 1000),
    piperConfig: String(base.piperConfig ?? '').slice(0, 1000),
    sttLanguage: String(base.sttLanguage ?? 'en').slice(0, 20) || 'en',
    autoSpeak: base.autoSpeak === true,
    activeProfileId,
    profiles,
    personaVoices
  }
}

let activeSpeech: ChildProcess | null = null
let cachedSapiVoices: string[] | null = null
let whisperPromise: Promise<WhisperModule> | null = null
let whisperReady = false
let modelBytes: Uint8Array | null = null
let printSink: (line: string) => void = () => {}

export function getVoiceConfig(): VoiceConfig {
  const raw = store.getSetting('voice.config')
  if (!raw) return { ...DEFAULT_CONFIG }
  try {
    return sanitizeVoiceConfig(JSON.parse(raw) as Partial<VoiceConfig>)
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function setVoiceConfig(config: VoiceConfig): void {
  store.setSetting('voice.config', JSON.stringify(sanitizeVoiceConfig(config)))
}

function resolveVoiceConfig(config: VoiceConfig, personaId?: string | null): VoiceConfig {
  const personaProfileId = personaId ? config.personaVoices[personaId] : undefined
  const profileId = personaProfileId || config.activeProfileId
  const profile = profileId ? config.profiles.find((item) => item.id === profileId) : undefined
  if (!profile) return config
  return {
    ...config,
    ttsEngine: profile.ttsEngine,
    sapiVoice: profile.sapiVoice,
    sapiRate: profile.sapiRate,
    sapiVolume: profile.sapiVolume,
    sapiPitch: profile.sapiPitch
  }
}

export function sttModelPath(): string {
  if (process.env.VA_VOICE_MODEL) return resolve(process.env.VA_VOICE_MODEL)
  return localAssetPath('voice', 'ggml-tiny.en.bin')
}

/** Installed Windows SAPI voice names, cached for the process lifetime. */
function listSapiVoices(): string[] {
  if (process.platform !== 'win32') return []
  if (cachedSapiVoices) return cachedSapiVoices
  try {
    const script = [
      'Add-Type -AssemblyName System.Speech',
      '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      '$synth.GetInstalledVoices() | ForEach-Object { if ($_.Enabled) { $_.VoiceInfo.Name } }',
      '$synth.Dispose()'
    ].join('; ')
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script
    ], { encoding: 'utf8', timeout: 5_000, windowsHide: true })
    cachedSapiVoices = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  } catch {
    cachedSapiVoices = []
  }
  return cachedSapiVoices
}

export function status(config: VoiceConfig = getVoiceConfig()): VoiceStatus {
  return {
    sapi: process.platform === 'win32',
    whisperModel: sttModelPath(),
    whisperReady: whisperReady && existsSync(sttModelPath()),
    piperConfigured: Boolean(
      config.piperExecutable && existsSync(config.piperExecutable) &&
      config.piperModel && existsSync(config.piperModel)
    ),
    sampleRate: SAMPLE_RATE,
    sapiVoices: listSapiVoices()
  }
}

async function loadWhisper(): Promise<WhisperModule> {
  if (!whisperPromise) {
    whisperPromise = (async () => {
      const modelPath = sttModelPath()
      if (!existsSync(modelPath)) {
        throw new Error(`Local Whisper model is missing: ${modelPath}`)
      }
      const module = await whisperFactory({
        print: (line) => printSink(line),
        printErr: () => {}
      })
      modelBytes = new Uint8Array(readFileSync(modelPath))
      // The WASM module has its own filesystem, so mount the local model file
      // into it. Nothing is uploaded or fetched at runtime.
      const mountedName = `voice-model-${randomUUID()}.bin`
      module.FS_createDataFile('/', mountedName, modelBytes, true, false, true)
      if (!module.init(`/${mountedName}`)) {
        throw new Error('Whisper could not load the local model file.')
      }
      whisperReady = true
      return module
    })().catch((error) => {
      whisperPromise = null
      whisperReady = false
      throw error
    })
  }
  return whisperPromise
}

/** Transcribes 16 kHz mono PCM captured locally in the renderer. */
export async function transcribe(samples: Float32Array, language?: string): Promise<TranscriptionResult> {
  if (samples.length < SAMPLE_RATE / 2) throw new Error('Recording is too short to transcribe.')
  if (samples.length > SAMPLE_RATE * MAX_TRANSCRIBE_SECONDS) {
    throw new Error(`Recording is too long; limit is ${MAX_TRANSCRIBE_SECONDS} seconds.`)
  }

  const module = await loadWhisper()
  const printed: string[] = []
  printSink = (line) => printed.push(line)
  const started = Date.now()
  try {
    module.full_default(samples, language || getVoiceConfig().sttLanguage, false)
  } finally {
    printSink = () => {}
  }

  const text = printed.join('\n')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\[[^\]]*\]\s*/, '').trim())
    .filter((line) => line && !/^(system_info|operator\(\)|whisper_|ERR)/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    text,
    durationMs: Date.now() - started,
    engine: 'whisper.cpp · ggml-tiny.en (local WASM)'
  }
}

const SAPI_SCRIPT = [
  'Add-Type -AssemblyName System.Speech',
  '$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:VA_TTS_TEXT))',
  '$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  "if ($env:VA_TTS_RATE -ne '') { $voice.Rate = [int]$env:VA_TTS_RATE }",
  "if ($env:VA_TTS_VOLUME -ne '') { $voice.Volume = [int]$env:VA_TTS_VOLUME }",
  "if ($env:VA_TTS_VOICE -ne '') { try { $voice.SelectVoice($env:VA_TTS_VOICE) } catch {} }",
  '$voice.SetOutputToWaveFile($env:VA_TTS_OUT)',
  '$escaped = [System.Security.SecurityElement]::Escape($text)',
  "$ssml = '<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xml:lang=\"en-US\"><prosody pitch=\"' + $env:VA_TTS_PITCH + '\">' + $escaped + '</prosody></speak>'",
  'try { $voice.SpeakSsml($ssml) } catch { $voice.Speak($text) }',
  '$voice.Dispose()'
].join('; ')

function runSynth(child: ChildProcess, outputPath: string, text: string): Promise<SpokenAudio> {
  return new Promise((resolve, reject) => {
    let stderr = ''
    activeSpeech = child
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', (error) => { activeSpeech = null; reject(error) })
    child.on('close', (code) => {
      activeSpeech = null
      try {
        if (code !== 0) throw new Error(stderr.trim() || `Speech process exited with code ${code}`)
        if (!existsSync(outputPath)) throw new Error('Speech engine produced no audio.')
        const audio = new Uint8Array(readFileSync(outputPath))
        resolve({ audio, mimeType: 'audio/wav', engine: 'sapi', characters: text.length })
      } catch (error) {
        reject(error)
      } finally {
        rmSync(outputPath, { force: true })
      }
    })
  })
}

function speakWithSapi(text: string, config: VoiceConfig, outputPath: string): Promise<SpokenAudio> {
  const volume = Math.max(0, Math.min(100, Number(config.sapiVolume ?? 100) || 0))
  const pitch = Math.max(50, Math.min(200, Number(config.sapiPitch ?? 100) || 100)) - 100
  const pitchText = `${pitch >= 0 ? '+' : ''}${pitch}%`
  const child = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SAPI_SCRIPT
  ], {
    windowsHide: true,
    env: {
      ...process.env,
      VA_TTS_TEXT: Buffer.from(text, 'utf8').toString('base64'),
      VA_TTS_OUT: outputPath,
      VA_TTS_RATE: String(config.sapiRate),
      VA_TTS_VOICE: config.sapiVoice,
      VA_TTS_VOLUME: String(volume),
      VA_TTS_PITCH: pitchText
    }
  })
  return runSynth(child, outputPath, text)
}

function speakWithPiper(text: string, config: VoiceConfig, outputPath: string): Promise<SpokenAudio> {
  if (!existsSync(config.piperExecutable)) throw new Error(`Piper executable not found: ${config.piperExecutable}`)
  if (!existsSync(config.piperModel)) throw new Error(`Piper model not found: ${config.piperModel}`)
  const args = ['--model', config.piperModel, '--output_file', outputPath]
  if (config.piperConfig && existsSync(config.piperConfig)) args.push('--config', config.piperConfig)
  const child = spawn(config.piperExecutable, args, { windowsHide: true })
  const result = runSynth(child, outputPath, text)
  child.stdin?.end(text, 'utf8')
  return result
}

export async function speak(text: string, config: VoiceConfig = getVoiceConfig(), personaId?: string | null): Promise<SpokenAudio> {
  const clean = text.trim()
  if (!clean) throw new Error('Nothing to speak.')
  if (clean.length > MAX_SPEAK_CHARS) throw new Error(`Text is too long to speak; limit is ${MAX_SPEAK_CHARS} characters.`)
  stopSpeech()
  const resolved = resolveVoiceConfig(config, personaId)
  const outputPath = join(tmpdir(), `va-voice-${randomUUID()}.wav`)
  const audio = resolved.ttsEngine === 'piper'
    ? await speakWithPiper(clean, resolved, outputPath)
    : await speakWithSapi(clean, resolved, outputPath)
  return { ...audio, engine: resolved.ttsEngine }
}

export function stopSpeech(): void {
  if (activeSpeech && !activeSpeech.killed) {
    activeSpeech.kill()
    activeSpeech = null
  }
}
