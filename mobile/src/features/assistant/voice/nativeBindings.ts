// Wires the native speech engines to the installed Expo modules.
// The speech recognition module is loaded lazily inside try/catch so builds
// without the native module (for example Expo Go) show NOT_CONFIGURED instead
// of crashing the assistant screen. expo-speech remains usable for replies.

import * as Speech from 'expo-speech'
import type { NativeSpeechEngine, NativeSttEngine, NativeSttSubscription } from './nativeSpeechCore.ts'

export const expoSpeechEngine: NativeSpeechEngine = {
  speak: (text, options) => {
    Speech.speak(text, options as never)
  },
  stop: () => Speech.stop(),
  pause: () => Speech.pause(),
  resume: () => Speech.resume(),
  getAvailableVoicesAsync: async () => {
    const voices = await Speech.getAvailableVoicesAsync()
    return voices.map(voice => ({
      identifier: voice.identifier,
      language: voice.language,
      name: voice.name,
    }))
  },
}

let cachedStt: NativeSttEngine | null | undefined

export async function loadExpoSttEngine(): Promise<NativeSttEngine | null> {
  if (cachedStt !== undefined) return cachedStt
  try {
    const module = await import('expo-speech-recognition')
    const native = module.ExpoSpeechRecognitionModule
    const wrap = (subscription: unknown): NativeSttSubscription => ({
      remove: () => {
        try {
          ;(subscription as { remove?: () => void }).remove?.()
        } catch {
          // Listener may already be removed.
        }
      },
    })
    cachedStt = {
      isRecognitionAvailable: () => {
        try {
          return native.isRecognitionAvailable()
        } catch {
          return false
        }
      },
      requestPermissionsAsync: async () => {
        const result = await native.requestPermissionsAsync()
        return { granted: result.granted, canAskAgain: result.canAskAgain }
      },
      getPermissionsAsync: async () => {
        const result = await native.getPermissionsAsync()
        return { granted: result.granted, canAskAgain: result.canAskAgain }
      },
      start: options => native.start(options as never),
      stop: () => native.stop(),
      abort: () => native.abort(),
      onResult: listener => wrap(native.addListener('result', listener as never)),
      onError: listener => wrap(native.addListener('error', listener as never)),
      onEnd: listener => wrap(native.addListener('end', listener as never)),
      onNoMatch: listener => wrap(native.addListener('nomatch', listener as never)),
    }
  } catch {
    // Native module is not present in this build (for example Expo Go).
    cachedStt = null
  }
  return cachedStt
}
