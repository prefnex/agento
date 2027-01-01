const files = import.meta.glob<string>('../assets/voice/samples/*/*.mp3', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
})

/** A recorded sentence in this voice, or undefined when there is none (P005 ACC-49). */
export function voiceSample(voice: string, locale: string): string | undefined {
  const language = locale === 'ar' ? 'ar' : 'en'
  return files[`../assets/voice/samples/${language}/${voice}.mp3`]
}
