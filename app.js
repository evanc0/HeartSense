import { analyse, wav } from './dsp.js'
const $ = (id) => document.getElementById(id)
const monitor = location.pathname === '/monitor'
const canvas = document.querySelector('canvas'),
  pen = canvas.getContext('2d')
const clock = (s) => [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':')
const db = (x) => (20 * Math.log10(x || 1e-6)).toFixed(1) + ' dBFS'
const blank = () => ({
  bpm: null,
  quality: 0,
  stability: 0,
  min: null,
  mean: null,
  max: null,
  beats: 0,
  seconds: 0,
})
let data = blank(),
  frames = [],
  socket,
  stream,
  ctx,
  node,
  live = false,
  total = 0,
  lastBeat = -Infinity,
  sum = 0,
  num = 0
let recording = false,
  chunks = [],
  saved = 0,
  finish,
  rate,
  watch,
  lastFrame,
  offset = 0
const config = () => ({ lo: +$('lo').value, hi: +$('hi').value, gain: +$('gain').value })
function render(d, reason) {
  for (const key of ['bpm', 'min', 'mean', 'max'])
    $(key).textContent = d[key] ?? (key === 'bpm' ? '––' : '—')
  $('quality').textContent = d.quality + '%'
  $('meter').value = d.quality
  $('reason').textContent = reason
  $('timer').textContent = $('duration').textContent = clock(d.seconds)
  $('stable').textContent = d.stability + '%'
  $('count').textContent = d.beats
}
function pulse() {
  $('heart').animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.38)' }, { transform: 'scale(1)' }],
    300,
  )
}
function connect() {
  const s = (socket = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') +
      location.host +
      (monitor ? '/screen' : '/stream'),
  ))
  s.onopen = () => {
    $('link').textContent = monitor ? 'Монитор ПК' : 'Сервер подключён'
    $('link').className = 'online'
  }
  s.onclose = () => {
    $('link').textContent = 'Нет связи'
    $('link').className = ''
    if (monitor) render(blank(), 'Соединение потеряно')
    setTimeout(connect, 1800)
  }
  if (monitor)
    s.onmessage = (event) => {
      const d = JSON.parse(event.data)
      if (d?.beats > data.beats) pulse()
      data = d || blank()
      render(data, !d ? 'Ожидание смартфона' : d.bpm ? 'Ритм обнаружен' : 'Анализ сигнала')
    }
}
function send() {
  if (socket.readyState === 1 && socket.bufferedAmount < 2048) socket.send(JSON.stringify(data))
}
function draw() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    r = devicePixelRatio
  canvas.width = w * r
  canvas.height = h * r
  pen.scale(r, r)
  const arr = frames.slice(-400),
    dx = w / 400
  for (const i of [0, 2]) {
    const center = h * (i ? 0.75 : 0.25)
    pen.strokeStyle = i ? '#56efca' : '#939fff'
    const scale =
      (h * 0.22) / Math.max(0.0005, ...arr.map((f) => Math.max(-f.wave[i], f.wave[i + 1])))
    pen.beginPath()
    arr.forEach((f, j) => {
      const x = w - (arr.length - j) * dx
      pen.moveTo(x, center - scale * f.wave[i + 1] - 0.5)
      pen.lineTo(x, center - scale * f.wave[i] + 0.5)
      if (i && f.mark && $('debug').open) {
        pen.fillStyle = f.mark === 2 ? '#ffcd70' : '#ff6987'
        pen.fillRect(x, h / 2, 2, h / 2)
      }
    })
    pen.stroke()
  }
}
function receive({ data: f }) {
  if (f.pcm) {
    chunks.push(f.pcm)
    saved += f.pcm.length
    if (recording && saved >= rate * 120) endRecord()
    return
  }
  if (f.done) {
    const a = $('download')
    if (a.href) URL.revokeObjectURL(a.href)
    a.href = URL.createObjectURL(wav(chunks, rate))
    a.download = 'HeartSense-' + Date.now() + '.wav'
    a.textContent = 'Скачать WAV · ' + (saved / rate).toFixed(1) + ' с'
    a.hidden = false
    chunks = []
    finish()
    finish = null
    $('rec').disabled = !live
    return
  }
  if (!live) return
  lastFrame = performance.now()
  frames.push(f)
  if (frames.length > 800) frames.shift()
  total++
  if (total % 4 === 0) draw()
  if (total % 20) return
  const result = analyse(frames, +$('sens').value, config().gain, rate / Math.round(rate / 100))
  const { bpm, quality, stability, marks, noise, reason } = result
  Object.assign(data, { bpm, quality, stability, seconds: Math.floor(ctx.currentTime - offset) })
  frames.forEach((f) => (f.mark = false))
  for (const i of marks) frames[i].mark = 1
  for (const i of result.secondaries ?? []) frames[i].mark = 2
  if (bpm) {
    const beat = total - frames.length + marks.at(-1)
    if (beat - lastBeat > Math.max(28, 3900 / bpm)) {
      lastBeat = beat
      data.beats++
      pulse()
      sum += bpm
      num++
      data.mean = Math.round(sum / num)
      data.min = Math.min(data.min ?? bpm, bpm)
      data.max = Math.max(data.max ?? bpm, bpm)
    }
  }
  $('info').textContent = [
    'Вход: ' + db(f.rms),
    'Огибающая: ' + db(f.env),
    'Фон после фильтра: ' + db(noise),
    'Стабильность: ' + stability + '%',
    'Циклы: ' + data.beats,
    'Пиков в окне: ' + (result.peaks ?? '—'),
    ...(result.secondaries ? ['Розовый — основной пик, жёлтый — второй звук'] : []),
    'Метки циклов (с): ' +
      marks.map((i) => ((total - frames.length + i) / 100).toFixed(2)).join(', '),
  ].join('\n')
  render(data, reason)
  send()
}
function endRecord() {
  if (finish) return pending
  if (!recording) return
  recording = false
  $('rec').className = ''
  $('rec').disabled = true
  $('rec').ariaLabel = 'Записать WAV'
  pending = new Promise((resolve) => (finish = resolve))
  node.port.postMessage({ record: false })
  return pending
}
let pending
$('rec').onclick = () => {
  if (recording) return endRecord()
  recording = true
  saved = 0
  chunks = []
  $('rec').className = 'active'
  $('rec').ariaLabel = 'Завершить запись'
  node.port.postMessage({ record: true })
}
async function stop(reason = 'Измерение завершено') {
  live = false
  clearInterval(watch)
  $('start').disabled = true
  const done = endRecord()
  stream?.getTracks().forEach((t) => t.stop())
  if (done) await Promise.race([done, new Promise((r) => setTimeout(r, 700))])
  if (finish) {
    finish()
    finish = null
    reason += ' · запись прервана'
  }
  if (node) {
    node.port.onmessage = null
    node.port.close()
    node.disconnect()
    if ('onaudioprocess' in node) node.onaudioprocess = null
  }
  await ctx?.close().catch(() => {})
  node = ctx = stream = null
  data.bpm = null
  data.quality = data.stability = 0
  render(data, reason)
  socket.close()
  $('start').disabled = false
  $('start').className = ''
  $('rec').disabled = true
  $('start').lastElementChild.textContent = 'Начать измерение'
}
$('start').onclick = async () => {
  if (live) return stop()
  $('start').disabled = true
  render(blank(), 'Запрашиваем микрофон…')
  try {
    if (!isSecureContext || !navigator.mediaDevices) throw Error('Откройте доверенный HTTPS-адрес')
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    const ready = ctx.resume()
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        autoGainControl: { ideal: false },
        noiseSuppression: { ideal: false },
        echoCancellation: { ideal: false },
      },
    })
    $('reason').textContent = 'Запуск аудио…'
    await ready
    $('reason').textContent = 'Загрузка фильтров…'
    let mode = 'AudioWorklet'
    try {
      await Promise.race([
        ctx.audioWorklet.addModule('/audio.js'),
        new Promise((_, reject) => setTimeout(() => reject(Error('AudioWorklet timeout')), 2500)),
      ])
      node = new AudioWorkletNode(ctx, 'heart-input')
    } catch {
      mode = 'ScriptProcessor'
      const { Engine } = await import('./audio.js')
      const channel = new MessageChannel()
      const engine = new Engine(channel.port1, ctx.sampleRate)
      node = ctx.createScriptProcessor(2048, 1, 1)
      node.port = channel.port2
      node.onaudioprocess = (e) => engine.process([[e.inputBuffer.getChannelData(0)]])
    }
    node.port.postMessage(config())
    node.port.onmessage = receive
    ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination)
    const track = stream.getAudioTracks()[0]
    track.onended = () => live && stop('Микрофон отключён')
    rate = ctx.sampleRate
    const { deviceId, groupId, ...settings } = track.getSettings()
    $('params').textContent =
      mode +
      ' · ' +
      track.label +
      '\nAudioContext: ' +
      rate +
      ' Гц\n' +
      JSON.stringify(settings, null, 2)
    frames = []
    data = blank()
    lastBeat = -Infinity
    total = num = sum = 0
    live = true
    offset = ctx.currentTime
    $('start').disabled = false
    $('start').className = 'active'
    $('rec').disabled = false
    $('start').lastElementChild.textContent = 'Остановить'
    render(data, 'Сбор сигнала')
    lastFrame = performance.now()
    watch = setInterval(() => {
      if (live && performance.now() - lastFrame > 1500) stop('Звук прерван · запустите снова')
    }, 500)
  } catch (e) {
    console.error(e)
    await stop(e.name === 'NotAllowedError' ? 'Разрешите доступ к микрофону' : e.message)
  }
}
function tune(event) {
  const high = $('hi'),
    low = $('lo')
  if (+high.value < +low.value + 10) {
    if (event?.target === high) low.value = +high.value - 10
    else high.value = +low.value + 10
  }
  for (const input of document.querySelectorAll('input')) {
    input.previousElementSibling.value = input.value + ({ gain: '×', sens: '%' }[input.id] || ' Гц')
  }
  if (live && event?.target !== $('sens')) {
    node.port.postMessage(config())
    frames = []
    data.bpm = null
    data.quality = data.stability = 0
    send()
    render(data, 'Сбор сигнала')
  }
}
if (monitor) {
  document.body.className = 'monitor'
  render(data, 'Ожидание смартфона')
} else {
  tune()
  document.querySelectorAll('input').forEach((el) => (el.oninput = tune))
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && live) stop('Измерение приостановлено')
  })
}
connect()
