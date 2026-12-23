// Runs on the audio thread, beside the graph and connected to nothing. It is called once for every block the browser
// renders, so the time between two calls says how long a block took. The page works out the load from that.
type Processor = { readonly port: MessagePort }
const scope = globalThis as unknown as {
  AudioWorkletProcessor: new () => Processor
  registerProcessor(name: string, processor: new () => Processor): void
  currentFrame: number
  sampleRate: number
}

// Two reports a second. The clock here counts whole milliseconds, which even out over this many blocks.
const period = 0.5
const longest = 64

class Load extends scope.AudioWorkletProcessor {
  last = 0
  start = 0
  late = Infinity
  gaps = new Array<number>(longest).fill(0)

  process() {
    const now = Date.now()
    if (this.last) this.gaps[Math.max(0, Math.min(longest - 1, now - this.last))]++
    else this.start = scope.currentFrame
    this.last = now
    // How far the page's time is ahead of the audio clock. It grows when the sound breaks up and the clock waits.
    this.late = Math.min(this.late, now - scope.currentFrame / scope.sampleRate * 1000)
    if (scope.currentFrame - this.start < period * scope.sampleRate) return true
    this.port.postMessage({ gaps: this.gaps, frames: scope.currentFrame - this.start, late: this.late })
    this.start = scope.currentFrame
    this.late = Infinity
    this.gaps = new Array<number>(longest).fill(0)
    return true
  }
}

scope.registerProcessor('crust-load', Load)
// The other worklet uses the same names, and only a module keeps them apart.
export {}
