import { networkInterfaces } from 'node:os'

// Prefer private physical adapters over VPNs and virtual machines.
export function chooseAddress(requested, interfaces = networkInterfaces()) {
  const candidates = Object.entries(interfaces).flatMap(([name, rows]) =>
    rows
      .filter((row) => row.family === 'IPv4' && !row.internal && row.cidr)
      .map((row) => ({ ...row, name })),
  )
  if (requested) {
    const selected = candidates.find((row) => row.address === requested)
    if (!selected) throw Error('Укажите IPv4 активного сетевого адаптера')
    return selected
  }
  const options = candidates.filter(
    (row) =>
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address) &&
      !/virtual|vpn|vmware|tailscale|vEthernet|docker|^br-|^tun|^vbox/i.test(row.name),
  )
  if (!options.length) throw Error('Укажите адрес локальной сети явно: npm start -- IP')
  if (options.length > 1)
    console.warn(
      'Доступные адреса:',
      options.map((row) => row.address).join(', '),
      '· Выбор вручную: npm start -- IP',
    )
  return options[0]
}
