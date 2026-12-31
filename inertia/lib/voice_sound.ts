/**
 * Makes 16-bit PCM of the server's rate out of the microphone, a tenth of a
 * second at a time. Averaging the samples between two outputs is the filter.
 */
const CAPTURE_WORKLET = `
registerProcessor('voice-capture', class extends AudioWorkletProcessor {
  constructor({ processorOptions: { rate } }) {
    super()
    this.step = sampleRate / rate
    this.size = Math.round(rate / 10)
    this.out = new Int16Array(this.size)
    this.filled = this.phase = this.sum = this.count = this.last = 0
  }
  process([[samples]]) {
    if (!samples) return true
    for (const sample of samples) {
      this.sum += sample
      this.count += 1
      this.phase += 1
      while (this.phase >= this.step) {
        this.phase -= this.step
        if (this.count) this.last = this.sum / this.count
        this.sum = this.count = 0
        this.out[this.filled++] = Math.max(-1, Math.min(1, this.last)) * 32767
        if (this.filled === this.size) {
          this.port.postMessage(this.out.buffer, [this.out.buffer])
          this.out = new Int16Array(this.size)
          this.filled = 0
        }
      }
    }
    return true
  }
})`

/** Louder than ordinary speech reads as full. */
const FULL_LEVEL_RMS = 0.18

/** What a sound looks like right now, for the animations. */
export class SoundMeter {
  readonly node: AnalyserNode
  private samples: Float32Array<ArrayBuffer>
  private spectrum: Uint8Array<ArrayBuffer>

  constructor(context: AudioContext) {
    this.node = new AnalyserNode(context, { fftSize: 512, smoothingTimeConstant: 0.7 })
    this.samples = new Float32Array(this.node.fftSize)
    this.spectrum = new Uint8Array(this.node.frequencyBinCount)
  }

  /** From 0, silent, to 1. */
  level(): number {
    this.node.getFloatTimeDomainData(this.samples)
    const energy = this.samples.reduce((sum, sample) => sum + sample * sample, 0)
    return Math.min(1, Math.sqrt(energy / this.samples.length) / FULL_LEVEL_RMS)
  }

  /** How strong each part of the voice is, from 0 to 1, low tones first. */
  bands(count: number): number[] {
    this.node.getByteFrequencyData(this.spectrum)
    const hzPerBin = this.node.context.sampleRate / this.node.fftSize
    const width = 3_600 / hzPerBin / count
    return Array.from({ length: count }, (_, index) => {
      const from = Math.floor(index * width) + 1
      const part = this.spectrum.subarray(from, Math.max(from + 1, Math.floor(from + width)))
      return Math.max(...part) / 255
    })
  }
}

export class VoiceMicrophone {
  readonly meter: SoundMeter

  private constructor(
    private stream: MediaStream,
    private context: AudioContext,
    onLost: () => void
  ) {
    this.meter = new SoundMeter(context)
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', onLost)
  }

  /** Asks the user for the microphone. Nothing is heard before `listen`. */
  static async open(onLost: () => void): Promise<VoiceMicrophone> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    return new VoiceMicrophone(stream, new AudioContext(), onLost)
  }

  /** Goes on during silence and when muted: the server hears a pause by it. */
  async listen(rate: number, onSound: (pcm: ArrayBuffer) => void): Promise<void> {
    const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'text/javascript' }))
    try {
      await this.context.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    if (this.context.state === 'closed') return
    const capture = new AudioWorkletNode(this.context, 'voice-capture', {
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { rate },
    })
    capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onSound(data)
    const source = this.context.createMediaStreamSource(this.stream)
    source.connect(this.meter.node)
    // A node that leads nowhere may not run; this one's output is silent.
    source.connect(capture).connect(this.context.destination)
    await this.context.resume()
  }

  set muted(isMuted: boolean) {
    for (const track of this.stream.getAudioTracks()) track.enabled = !isMuted
  }

  close(): void {
    for (const track of this.stream.getTracks()) track.stop()
    if (this.context.state !== 'closed') void this.context.close()
  }
}

/** Plays what arrives one piece after the other, and can drop the rest at once. */
export class VoicePlayer {
  readonly meter: SoundMeter
  private context: AudioContext
  private playing = new Set<AudioBufferSourceNode>()
  private waiting = 0
  private endsAt = 0
  private round = 0
  private chain: Promise<void> = Promise.resolve()

  constructor(
    rate: number,
    private onChange: () => void
  ) {
    // At the voice's own rate, so its pieces join without a click.
    this.context = new AudioContext({ sampleRate: rate })
    this.meter = new SoundMeter(this.context)
    this.meter.node.connect(this.context.destination)
    void this.context.resume()
  }

  get isPlaying(): boolean {
    return this.playing.size > 0 || this.waiting > 0
  }

  /** 16-bit mono PCM, or a whole file. */
  add(sound: ArrayBuffer, kind: 'pcm' | 'file'): void {
    const mine = this.round
    this.waiting += 1
    this.chain = this.chain.then(async () => {
      try {
        if (mine !== this.round) return
        const buffer =
          kind === 'pcm' ? this.fromPcm(sound) : await this.context.decodeAudioData(sound)
        if (buffer && mine === this.round) this.schedule(buffer)
      } catch {
        // A piece that can't be played is skipped; its text is in the chat.
      } finally {
        this.waiting -= 1
        this.onChange()
      }
    })
    this.onChange()
  }

  drop(): void {
    this.round += 1
    this.endsAt = 0
    for (const source of this.playing) source.stop()
    this.playing.clear()
    this.onChange()
  }

  close(): void {
    this.round += 1
    this.playing.clear()
    if (this.context.state !== 'closed') void this.context.close()
  }

  private fromPcm(sound: ArrayBuffer): AudioBuffer | null {
    const pcm = new Int16Array(sound, 0, Math.floor(sound.byteLength / 2))
    if (pcm.length === 0) return null
    const buffer = this.context.createBuffer(1, pcm.length, this.context.sampleRate)
    const samples = buffer.getChannelData(0)
    for (const [index, sample] of pcm.entries()) samples[index] = sample / 32768
    return buffer
  }

  private schedule(buffer: AudioBuffer): void {
    const source = new AudioBufferSourceNode(this.context, { buffer })
    source.connect(this.meter.node)
    source.onended = () => {
      if (this.playing.delete(source)) this.onChange()
    }
    const startsAt = Math.max(this.endsAt, this.context.currentTime + 0.05)
    this.endsAt = startsAt + buffer.duration
    this.playing.add(source)
    source.start(startsAt)
  }
}
