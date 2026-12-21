/** A provider is compiled into the trusted main process. Never load user-supplied code or model URLs. */
export type SpeechResult =
  | {status:'recognized'; text:string}
  | {status:'empty' | 'unavailable' | 'cancelled'}

export interface SpeechRun {
  result: Promise<SpeechResult>
  /** End audio capture, returning the current utterance when possible. */
  stop(): void
  /** Release resources immediately and discard all text. */
  cancel(): void
}

export interface SpeechProvider {
  readonly id: string
  readonly name: string
  readonly offline: true
  /** Available dictation languages in order of preference. Must not activate a microphone. */
  languages(): Promise<string[]>
  /** One user-initiated utterance. No persistence, remote services or application actions. */
  start(options:{language:string; onReady:() => void}): SpeechRun
}

export interface VoiceCapabilities {
  provider:string
  name:string
  offline:true
  available:boolean
  languages:string[]
  language:string | null
}
