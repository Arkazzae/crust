// Runs on the audio thread. It copies what the input hears in blocks, each tagged with the frame of the audio clock
// where it starts, so the page can cut a take at an exact time however late the blocks reach it.
type Processor = { readonly port: MessagePort }
const scope = globalThis as unknown as {
  AudioWorkletProcessor: new () => Processor
  registerProcessor(name: string, processor: new () => Processor): void
  currentFrame: number
}

const block = 4096

class Capture extends scope.AudioWorkletProcessor {
  channels: Float32Array[] = []
  start = 0
  filled = 0
  stopped = false

  constructor() {
    super()
    // Stop sends what is left and says so, so the page need not wait for a block to fill.
    this.port.onmessage = () => {
      this.flush()
      this.stopped = true
      this.port.postMessage('done')
    }
  }

  flush() {
    if (!this.filled) return
    const channels = this.channels.map(channel => channel.slice(0, this.filled))
    this.port.postMessage({ frame: this.start, channels }, channels.map(channel => channel.buffer))
    this.filled = 0
  }

  process(inputs: Float32Array[][]) {
    if (this.stopped) return false
    const input = inputs[0] ?? []
    const size = input[0]?.length ?? 128
    // Two channels at most. An input that goes away leaves silence, which keeps the frames in step.
    const count = Math.max(1, Math.min(2, input.length))
    if (this.filled && (count !== this.channels.length || this.filled + size > block)) this.flush()
    if (!this.filled) {
      this.start = scope.currentFrame
      if (this.channels.length !== count) this.channels = Array.from({ length: count }, () => new Float32Array(block))
    }
    this.channels.forEach((channel, i) => {
      if (input[i]) channel.set(input[i], this.filled)
      else channel.fill(0, this.filled, this.filled + size)
    })
    this.filled += size
    return true
  }
}

scope.registerProcessor('crust-capture', Capture)
