import assert from 'node:assert/strict'
import { analyse, wav } from './dsp.js'
globalThis.sampleRate = 48000
globalThis.AudioWorkletProcessor = class {
  port = { postMessage: (f) => frames.push(f) }
}
let Processor, frames
globalThis.registerProcessor = (_, p) => (Processor = p)
await import('./audio.js')
function run(hz, period, gap, secondary = 0.65) {
  const proc = new Processor()
  frames = []
  for (let i = 0; i < 800; i++) {
    const block = Float32Array.from({ length: 480 }, (_, j) => {
      const t = i + j / 480
      const burst = (x) => Math.exp(-(((t % period) - x) ** 2) / 5)
      return (
        0.03 *
        Math.sin(t * 0.02 * Math.PI * hz) *
        (period ? burst(5) + (gap ? secondary * burst(5 + gap) : 0) : 1)
      )
    })
    proc.process([[block]])
  }
  const r = analyse(frames, 50, 1)
  console.log({ hz, period, gap, bpm: r.bpm, quality: r.quality, reason: r.reason })
  return r.bpm
}
for (const [p, g] of [
  [100, 30],
  [80, 26],
  [60, 23],
  [50, 19],
  [120, 32],
])
  assert.equal(run(65, p, g), Math.round(6000 / p))
for (const args of [[0], [70], [1000, 80, 26], [6, 80, 26], [65, 40]])
  assert.equal(run(...args), null)
const v = new DataView(await wav([[-1, 0, 1]], 44100).arrayBuffer())
assert.equal(v.byteLength, 50)
assert.equal(v.getUint32(24, true), 44100)
assert.equal(v.getInt16(44, true), -32768)
for (const p of [53, 60, 80, 100]) assert.equal(run(65, p), Math.round(6000 / p))
assert.equal(run(65, 53, 21, 0.11), 113)
assert.equal(run(65, 106, 53, 0.75), null)
assert.equal(run(65, 53), 113)
const varying = frames.map((f, i) => {
  const a = [0.55, 0.65, 0.7, 1, 1.1, 0.95, 0.72, 0.83][Math.floor(i / 53) % 8]
  return { ...f, env: f.env * a, rms: f.rms * a }
})
for (let end = 400; end <= 800; end += 20) {
  const r = analyse(varying.slice(0, end), 50, 1)
  assert.ok(Math.abs(r.bpm - 113) <= 1, JSON.stringify(r))
}
assert.equal(
  analyse([...varying.slice(150), ...Array(150).fill({ env: 0, rms: 0, wave: [0, 0] })], 50, 1).bpm,
  null,
)
// Mild timing jitter and broadband background, with varying amplitudes.
const jitter = [0, 1, -1, 0, 1, 1, 0, -1]
const shifted = varying.map((_, i) => {
  const f = varying[i + jitter[Math.floor(i / 53) % 8]] ?? varying[i]
  return { ...f, env: f.env + 0.0005 * (1 + Math.sin(i * 1.17) * 0.3), rms: f.rms + 0.001 }
})
assert.ok(Math.abs(analyse(shifted, 50, 1).bpm - 113) <= 2)
assert.equal(
  analyse(
    shifted.map((f) => ({ ...f, wave: [-1, 1] })),
    50,
    1,
  ).bpm,
  null,
)
const irregular = Array.from({ length: 800 }, (_, i) => {
  const distance = Math.min(
    ...[5, 78, 111, 205, 272, 312, 408, 461, 557, 591, 681, 749].map((p) => Math.abs(p - i)),
  )
  return frames[Math.min(distance + 5, 35)]
})
assert.equal(analyse(irregular, 50, 1).bpm, null)

import { chooseAddress } from './network.mjs'
const adapter = (address) => [{ address, family: 'IPv4', cidr: address + '/24' }]
const network = { vEthernet: adapter('172.16.0.1'), 'Wi-Fi': adapter('10.0.0.6') }
assert.equal(chooseAddress(null, network).address, '10.0.0.6')
assert.equal(chooseAddress('172.16.0.1', network).name, 'vEthernet')
assert.throws(() => chooseAddress('10.0.0.7', network))
