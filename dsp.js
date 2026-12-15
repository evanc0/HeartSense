const clamp = (x) => Math.min(1, Math.max(0, x))
const sorted = (a) => [...a].sort((a, b) => a - b)
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length

// One dominant sound per cycle. Allow weak secondary peaks and one missed cycle.
function dominantRhythm(peaks, e, n, noise, top, corr, hz) {
  const strong = peaks.filter((i) => e[i] >= Math.max(noise * 4, top * 0.6))
  if (strong.length < 5) return
  const gaps = strong.slice(1).map((p, i) => p - strong[i])
  const lag = sorted(gaps)[Math.floor(gaps.length / 2)]
  if (lag < 48 || lag > 150 || n - strong.at(-1) > lag * 1.22) return
  const matches = (d) => Math.abs(d - lag) <= Math.max(4, lag * 0.09)
  const good = gaps.filter(matches)
  if (good.length < 4 || good.length < 0.8 * gaps.length || !gaps.slice(-2).every(matches)) return
  // Alternating amplitudes or spacing can indicate two sounds per cycle.
  const parity = (xs, k) => avg(xs.filter((_, i) => i % 2 === k))
  const amplitudes = strong.map((i) => e[i])
  const ratio = parity(amplitudes, 0) / parity(amplitudes, 1)
  const alternating = amplitudes
    .slice(1)
    .every((a, i) =>
      (i % 2 === 0) === ratio > 1 ? a < amplitudes[i] * 0.87 : amplitudes[i] < a * 0.87,
    )
  if (
    alternating ||
    ratio < 0.72 ||
    ratio > 1 / 0.72 ||
    Math.abs(parity(gaps, 0) - parity(gaps, 1)) > lag * 0.09
  )
    return
  const best = (d) => Math.max(...Array.from({ length: 7 }, (_, i) => corr(d + i - 3)))
  const ac = best(lag)
  if (ac < 0.54 || best(Math.round(lag / 2)) > ac * 0.85 || best(2 * lag) > ac + 0.16) return
  const coverage = clamp((strong.length * lag) / n)
  if (coverage < 0.65) return
  const stability = good.length / gaps.length
  const quality = Math.round(90 * ac * Math.sqrt(coverage * stability))
  if (quality < 45) return
  return {
    marks: strong,
    bpm: Math.round((60 * hz) / avg(good.slice(-8))),
    quality,
    stability: Math.round(100 * stability),
    reason: 'Ритм по основным пикам',
  }
}

// Find a repeating short-long pattern even if quieter S2 sounds cross the
// global peak threshold only intermittently. Timing is in ~10 ms frames.
function pairedRhythm(peaks, e, noise, sensitivity, hz) {
  const n = e.length
  const s = sensitivity / 100
  const recent = peaks.filter((p) => p >= n - 500)
  if (recent.length < 6) return
  const reference = sorted(recent.map((p) => e[p])).at(-3)
  const minContrast = noise * (3.4 - 1.3 * s)
  if (reference < minContrast * 1.5) return

  // Try several separation levels because S1 and S2 can overlap in amplitude.
  for (const fraction of [0.72, 0.58, 0.84, 0.46]) {
    const anchors = recent.filter((p) => e[p] >= reference * fraction)
    if (anchors.length < 4) continue
    const gaps = anchors.slice(1).map((p, i) => p - anchors[i])
    const lag = avg(gaps.slice(-3))
    if (lag < 62 || lag > 150 || n - anchors.at(-1) > 1.14 * lag) continue
    let start = gaps.length
    while (start && Math.abs(gaps[start - 1] - lag) <= lag * (0.075 + 0.08 * s)) start--
    const marks = anchors.slice(start)
    if (marks.length < 4 || marks.at(-1) - marks[0] < 250) continue

    const offsets = []
    const secondaries = []
    for (const a of marks) {
      const limit = Math.min(46, Math.floor(lag * 0.44))
      const minHeight = Math.max(minContrast, noise + (e[a] - noise) * (0.3 - 0.2 * s))
      const candidates = recent.filter(
        (p) => p - a >= 14 && p - a <= limit && e[p] >= minHeight && e[p] < e[a] * 0.94,
      )
      if (!candidates.length) continue
      const b = candidates.reduce((x, y) => (e[x] > e[y] ? x : y))
      offsets.push(b - a)
      secondaries.push(b)
    }
    if (offsets.length < 3) continue
    const offset = sorted(offsets)[Math.floor(offsets.length / 2)]
    const matched = secondaries.filter((_, i) => Math.abs(offsets[i] - offset) <= 4 + 4 * s)
    const expected = marks.filter((a) => a + offset + 6 < n).length
    if (matched.length < Math.max(3, expected * 0.72)) continue

    // Impulsive noise can contain apparently regular subsets by chance.
    // Require most of the excess energy to belong to the matched sounds.
    const sounds = [...marks, ...matched]
    const extras = recent.filter(
      (p) => p >= marks[0] && !sounds.includes(p) && e[p] > reference * 0.3,
    )
    if (extras.length > marks.length / 2) continue
    let explained = 0,
      energy = 0
    for (let i = marks[0]; i < n; i++) {
      const power = Math.max(0, e[i] - noise) ** 2
      energy += power
      if (sounds.some((t) => Math.abs(t - i) <= 7)) explained += power
    }
    if (!energy || explained / energy < 0.72 - 0.12 * s) continue

    // Compare each cycle with the next one at its actual spacing. A single
    // fixed lag loses correlation when narrow bursts move by a few frames.
    const similarities = []
    for (let k = 1; k < marks.length; k++) {
      const a = marks[k - 1],
        b = marks[k]
      let ab = 0,
        aa = 0,
        bb = 0
      for (let j = -Math.min(7, a); j < Math.min(b - a - 7, n - b); j++) {
        const x = Math.max(0, e[a + j] - noise)
        const y = Math.max(0, e[b + j] - noise)
        aa += x * x
        bb += y * y
        ab += x * y
      }
      similarities.push(ab / Math.sqrt(aa * bb || 1))
    }
    const similarity = avg(similarities)
    if (similarity < 0.78 - 0.18 * s) continue
    const period = avg(gaps.slice(start))
    const deviation = avg(gaps.slice(start).map((g) => Math.abs(g - period))) / period
    const stability = clamp(1 - 4 * deviation)
    const quality = Math.round(100 * similarity * stability * clamp(matched.length / expected))
    if (quality < 45) continue
    return {
      marks,
      secondaries: matched,
      quality,
      stability: Math.round(100 * stability),
      bpm: Math.round((60 * hz) / period),
      reason: 'Ритм по парам звуков',
    }
  }
}

// Each frame spans ~10 ms.
export function analyse(frames, sensitivity, gain, hz = 100) {
  const n = frames.length
  const e = frames.map(
    ({ env }, i) => (env * 2 + (frames[i - 1]?.env ?? env) + (frames[i + 1]?.env ?? env)) / 4,
  )
  const levels = sorted(e),
    noise = levels[Math.floor(n * 0.25)] || 0
  const top = levels[Math.floor(n * 0.96)] || 0
  const out = { noise, quality: 0, stability: 0, bpm: null, marks: [], reason: 'Сбор сигнала' }
  if (n < 400) return out
  out.reason = 'Слабый сигнал'
  if (top < 0.000025 || top < noise * 2.6) return out
  const recent = frames.slice(-150)
  const energy = (key) => recent.reduce((s, f) => s + f[key] ** 2, 0)
  out.reason = 'Помехи · сохраняйте тишину'
  if (
    energy('env') < 0.07 * gain ** 2 * energy('rms') ||
    recent.some((f) => f.wave[0] < -0.98 || f.wave[1] > 0.98 || f.env > top * 6)
  )
    return out
  const threshold = noise + (top - noise) * (0.55 - 0.004 * sensitivity)
  const candidates = []
  const floor = Math.max(noise * (3.4 - sensitivity * 0.013), top * 0.09)
  for (let i = 2; i < n - 2; i++) {
    if (e[i] < Math.min(threshold, floor) || e[i] < e[i - 1] || e[i] <= e[i + 1]) continue
    if (i - candidates.at(-1) < 12) {
      if (e[i] > e[candidates.at(-1)]) candidates[candidates.length - 1] = i
    } else candidates.push(i)
  }
  const peaks = candidates.filter((p) => e[p] >= threshold)
  out.peaks = candidates.length
  const pair = pairedRhythm(candidates, e, noise, sensitivity, hz)
  if (pair) return { ...out, ...pair }
  out.reason = 'Ищем устойчивый ритм'
  if (peaks.length < 5 || peaks.length > n / 15 || peaks.at(-1) < n - 160) return out
  const y = e.map((v) => Math.min(v, top * 1.6)),
    mean = avg(y)
  const corr = (lag) => {
    let ab = 0,
      aa = 0,
      bb = 0
    for (let i = lag; i < n; i++) {
      const a = y[i] - mean,
        b = y[i - lag] - mean
      ab += a * b
      aa += a * a
      bb += b * b
    }
    return ab / Math.sqrt(aa * bb || 1)
  }
  const single = dominantRhythm(peaks, e, n, noise, top, corr, hz)
  if (single) return { ...out, ...single }
  if (peaks.length < 7 || peaks.at(-1) < n - 110) return out
  // Estimate S1-to-S1 lag independently from envelope correlation.
  const intervals = peaks.slice(2).map((p, i) => p - peaks[i])
  const med = sorted(intervals)[Math.floor(intervals.length / 2)]
  if (med < 38 || med > 150) return out
  let lag = med,
    ac = -1
  for (let l = Math.max(38, med - 6); l <= Math.min(150, med + 6); l++) {
    const r = corr(l)
    if (r > ac) {
      lag = l
      ac = r
    }
  }
  const matches = (d) => Math.abs(d - lag) <= Math.max(5, lag * 0.11)
  const good = intervals.filter(matches)
  const stable = good.length / intervals.length
  out.stability = Math.round(100 * stable)
  // Prefer the shorter intra-cycle gap, then the stronger first sound.
  const pairs = [[], []]
  for (let i = 0; i < peaks.length - 1; i++) {
    const a = peaks[i],
      b = peaks[i + 1],
      gap = b - a
    if (
      gap >= 13 &&
      gap <= Math.min(46, lag * 0.68) &&
      (i === 0 || matches(b - peaks[i - 1])) &&
      (i + 2 >= peaks.length || matches(peaks[i + 2] - a)) &&
      Math.min(e[a], e[b]) > 0.14 * Math.max(e[a], e[b])
    )
      pairs[i % 2].push(a)
  }
  const score = (arr) =>
    arr.reduce(
      (s, p) => s + 1 + (e[p] / top) * 0.08 - ((peaks[peaks.indexOf(p) + 1] - p) / lag) * 0.3,
      0,
    )
  const marks = score(pairs[0]) >= score(pairs[1]) ? pairs[0] : pairs[1]
  const coverage = clamp((marks.length * lag) / n)
  out.quality = Math.round(
    100 * clamp(ac) * Math.sqrt(stable * coverage) * clamp((top / noise - 1) / 3),
  )
  out.reason = 'Ищем устойчивый ритм'
  if (
    ac < 0.49 ||
    stable < 0.72 ||
    coverage < 0.58 ||
    marks.length < 3 ||
    out.quality < 45 ||
    !intervals.slice(-2).every(matches) ||
    n - peaks.at(-1) > lag * 0.84 + 6 ||
    marks.at(-1) < n - lag * 1.55
  )
    return out
  // Nearly identical equally spaced sounds are ambiguous at half the rate.
  if (corr(Math.round(lag / 2)) > ac * 0.94 && corr(Math.round(lag / 2)) > 0.78) {
    out.quality = 0
    out.reason = 'Неоднозначный ритм'
    return out
  }
  out.marks = marks
  out.bpm = Math.round((60 * hz) / avg(good.slice(-8)))
  out.reason = 'Ритм обнаружен'
  return out
}

export function wav(chunks, rate) {
  const size = chunks.reduce((s, x) => s + x.length * 2, 0)
  const buf = new ArrayBuffer(44 + size),
    v = new DataView(buf)
  const tag = (i, s) => [...s].forEach((c, j) => v.setUint8(i + j, c.charCodeAt(0)))
  tag(0, 'RIFF')
  tag(8, 'WAVEfmt ')
  tag(36, 'data')
  for (const [i, x] of [
    [4, 36 + size],
    [16, 16],
    [24, rate],
    [28, rate * 2],
    [40, size],
  ])
    v.setUint32(i, x, true)
  for (const [i, x] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    v.setUint16(i, x, true)
  let pos = 44
  for (const chunk of chunks)
    for (const x of chunk) {
      v.setInt16(pos, Math.round(Math.max(-1, Math.min(1, x)) * (x < 0 ? 32768 : 32767)), true)
      pos += 2
    }
  return new Blob([buf], { type: 'audio/wav' })
}
