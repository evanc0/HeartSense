import http from 'node:http'
import https from 'node:https'
import { readFileSync as read } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { WebSocketServer } from 'ws'
import { BlockList } from 'node:net'
import { chooseAddress } from './network.mjs'

const iface = chooseAddress(process.argv[2])
const ip = iface.address
const lan = new BlockList()
lan.addSubnet(ip, Number(iface.cidr.split('/')[1]))
execFileSync(
  process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['cert.py', ip],
  { stdio: 'inherit' },
)
const tls = (file) => read('tls/' + ip + '/' + file)
const local = (req) => req.socket.remoteAddress === '127.0.0.1'
const allowed = (req) => local(req) || lan.check(req.socket.remoteAddress)
const assets = {
  '/': 'index.html',
  '/monitor': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
  '/audio.js': 'audio.js',
  '/dsp.js': 'dsp.js',
}
function serve(req, res) {
  const path = req.url.split('?')[0]
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self' ws://127.0.0.1:8080 wss://" +
      ip +
      ":8443 wss://localhost:8443; object-src 'none'; frame-ancestors 'none'",
  )
  if (allowed(req) && path === '/HeartSense.crt') {
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename=HeartSense.crt',
    })
    return res.end(tls('HeartSense.crt'))
  }
  if (
    !allowed(req) ||
    (!local(req) && (!req.socket.encrypted || path === '/monitor')) ||
    !Object.hasOwn(assets, path)
  ) {
    res.writeHead(404)
    return res.end()
  }
  res.setHeader(
    'Content-Type',
    { js: 'text/javascript', css: 'text/css', html: 'text/html' }[assets[path].split('.')[1]] +
      '; charset=utf-8',
  )
  res.end(read(assets[path]))
}
const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 })
const screens = new Set()
let source, last, stamp
function broadcast(data) {
  last = data
  for (const client of screens) if (client.readyState === 1) client.send(data)
}
setInterval(() => {
  if (source && Date.now() - stamp > 4000) {
    source = undefined
    broadcast('null')
  }
}, 1000)
for (const [port, server] of [
  [8443, https.createServer({ key: tls('server.key'), cert: tls('server.pem') }, serve)],
  [8080, http.createServer(serve)],
]) {
  server.on('upgrade', (req, socket, head) => {
    const monitor = req.url === '/screen'
    const hosts = [ip, '127.0.0.1', 'localhost'].map((h) => h + ':' + port)
    if (
      !allowed(req) ||
      !hosts.includes(req.headers.host) ||
      req.headers.origin !== (port === 8443 ? 'https://' : 'http://') + req.headers.host ||
      (monitor ? !local(req) : req.url !== '/stream' || port !== 8443)
    )
      return socket.destroy()
    ws.handleUpgrade(req, socket, head, (c) => {
      c.on('error', () => c.terminate())
      if (monitor) {
        screens.add(c)
        if (last) c.send(last)
        c.on('close', () => screens.delete(c))
        return
      }
      c.on('message', (buf) => {
        if (source && source !== c) return
        try {
          const d = JSON.parse(buf)
          const fields = ['bpm', 'quality', 'min', 'mean', 'max', 'seconds', 'beats', 'stability']
          if (!fields.every((k) => d[k] === null || Number.isFinite(d[k]))) return
          source = c
          stamp = Date.now()
          broadcast(JSON.stringify(Object.fromEntries(fields.map((k) => [k, d[k]]))))
        } catch {}
      })
      c.on('close', () => {
        if (source === c) {
          source = undefined
          broadcast('null')
        }
      })
    })
  })
  server.listen(port, '0.0.0.0', () =>
    console.log(port === 8443 ? 'https://' + ip + ':8443/' : 'http://127.0.0.1:8080/monitor'),
  )
}
