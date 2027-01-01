/* global AudioWorkletProcessor, registerProcessor, sampleRate */

/**
 * Makes 16-bit PCM of the server's rate out of the microphone, a tenth of a
 * second at a time. Averaging the samples between two outputs is the filter.
 */
registerProcessor(
  'voice-capture',
  class extends AudioWorkletProcessor {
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
  }
)
