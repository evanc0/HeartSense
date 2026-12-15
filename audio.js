export class Engine {
  constructor(port, sampleRate) {
    this.port = port
    this.rate = sampleRate
    this.record = false
    this.size = Math.round(sampleRate / 100)
    this.port.onmessage = ({ data }) => {
      if ('record' in data) {
        if (!data.record && this.record) {
          this.port.postMessage({ pcm: this.buf.slice(0, this.i) })
          this.port.postMessage({ done: true })
        }
        this.record = data.record
        this.buf = new Float32Array(this.rate / 2)
        this.i = 0
      } else this.setup(data)
    }
    this.setup({ lo: 20, hi: 150, gain: 1 })
  }
  setup({ lo, hi, gain }) {
    this.gain = gain
    const stage = (freq, hp) => {
      const w = (2 * Math.PI * freq) / this.rate,
        c = Math.cos(w),
        a = Math.sin(w) / Math.SQRT2
      const b = (1 + (hp ? c : -c)) / (2 * (1 + a)),
        m = hp ? -2 * b : 2 * b,
        p = (2 * c) / (1 + a),
        q = (a - 1) / (1 + a)
      let z = 0,
        t = 0
      return (x) => {
        const y = b * x + z
        z = m * x + p * y + t
        t = b * x + q * y
        return y
      }
    }
    this.hp = stage(lo, true)
    this.hp2 = stage(lo, true)
    this.lp = stage(hi, false)
    this.lp2 = stage(hi, false)
    this.reset()
  }
  reset() {
    this.n = this.energy = this.raw = this.peak = this.a = this.b = this.c = this.d = 0
  }
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (const x of channel) {
      if (this.record) {
        this.buf[this.i++] = x
        if (this.i === this.buf.length) {
          this.port.postMessage({ pcm: this.buf }, [this.buf.buffer])
          this.buf = new Float32Array(this.rate / 2)
          this.i = 0
        }
      }
      const y = this.lp2(this.lp(this.hp2(this.hp(x)))) * this.gain
      this.raw += x * x
      this.energy += y * y
      this.a = Math.min(this.a, x)
      this.b = Math.max(this.b, x)
      this.c = Math.min(this.c, y)
      this.d = Math.max(this.d, y)
      if (++this.n === this.size) {
        this.port.postMessage({
          env: Math.sqrt(this.energy / this.n),
          rms: Math.sqrt(this.raw / this.n),
          wave: [this.a, this.b, this.c, this.d],
        })
        this.reset()
      }
    }
    return true
  }
}
if (typeof registerProcessor === 'function') {
  registerProcessor(
    'heart-input',
    class extends AudioWorkletProcessor {
      constructor() {
        super()
        this.engine = new Engine(this.port, sampleRate)
      }
      process(inputs) {
        return this.engine.process(inputs)
      }
    },
  )
}
