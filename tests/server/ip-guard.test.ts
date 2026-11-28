import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { request, type Agent } from 'undici'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createGuardedDispatcher,
  isForbiddenAddress,
  isForbiddenHostError,
  type GuardLookup,
} from '../../src/server/security/ip-guard.js'

describe('isForbiddenAddress', () => {
  it.each([
    ['127.0.0.1', 'bouclage'],
    ['127.255.255.254', 'bouclage /8'],
    ['10.1.2.3', 'RFC 1918'],
    ['172.20.0.1', 'RFC 1918'],
    ['192.168.1.1', 'RFC 1918'],
    ['169.254.169.254', 'lien-local (métadonnées cloud)'],
    ['100.64.0.1', 'CGNAT'],
    ['0.0.0.0', 'non spécifié'],
    ['0.1.2.3', '0.0.0.0/8'],
    ['255.255.255.255', 'diffusion'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'réservé 240/4'],
    ['198.18.0.1', 'banc d’essai 198.18/15'],
    ['192.0.2.1', 'documentation'],
    ['::1', 'bouclage IPv6'],
    ['::', 'non spécifié IPv6'],
    ['fd00::1', 'ULA'],
    ['fc00::1', 'ULA'],
    ['fe80::1', 'lien-local IPv6'],
    ['fe80::1%eth0', 'lien-local avec zone'],
    ['ff02::1', 'multicast IPv6'],
    ['::ffff:127.0.0.1', 'IPv4 mappé (bouclage)'],
    ['::ffff:7f00:1', 'IPv4 mappé (forme hexadécimale)'],
    ['::ffff:10.0.0.1', 'IPv4 mappé (privé)'],
    ['::ffff:169.254.169.254', 'IPv4 mappé (lien-local)'],
    ['64:ff9b::7f00:1', 'NAT64 vers bouclage'],
    ['64:ff9b::a00:1', 'NAT64 vers privé'],
    ['64:ff9b:1::1', 'NAT64 local RFC 8215'],
    ['::7f00:1', 'IPv4 compatible (déprécié)'],
    ['2001:db8::1', 'documentation IPv6'],
    ['2002:7f00:1::1', '6to4'],
    ['not-an-ip', 'invalide'],
    ['', 'vide'],
    ['[::1]', 'crochets'],
  ])('%s (%s) → interdit', (ip) => {
    expect(isForbiddenAddress(ip)).toBe(true)
  })

  it.each([
    ['8.8.8.8'],
    ['1.1.1.1'],
    ['2606:4700::1111'],
    ['2a00:1450:4007:80e::200e'],
    ['::ffff:8.8.8.8'],
    ['64:ff9b::808:808'],
  ])('%s → permis', (ip) => {
    expect(isForbiddenAddress(ip)).toBe(false)
  })
})

describe('createGuardedDispatcher', () => {
  let server: Server
  let port: number
  beforeAll(async () => {
    server = createServer((_req, res) => res.end('ok'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const fakeLookup = (map: Record<string, string[]>, calls: string[] = []): GuardLookup =>
    async (hostname) => {
      calls.push(hostname)
      const list = map[hostname]
      if (!list) throw Object.assign(new Error(`ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' })
      return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    }

  async function get(url: string, dispatcher: Agent): Promise<string> {
    try {
      const res = await request(url, { dispatcher })
      return await res.body.text()
    } finally {
      await dispatcher.destroy()
    }
  }

  async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise
    } catch (err) {
      return err
    }
    throw new Error('aucune erreur')
  }

  it('blockPrivate: false atteint le serveur local, via le lookup injecté', async () => {
    const calls: string[] = []
    const dispatcher = createGuardedDispatcher({ blockPrivate: false, lookup: fakeLookup({ 'api.test': ['127.0.0.1'] }, calls) })
    expect(await get(`http://api.test:${port}/`, dispatcher)).toBe('ok')
    expect(calls).toEqual(['api.test'])
  })

  it('blockPrivate: true refuse une IP littérale privée sans se connecter', async () => {
    const err = await rejection(get(`http://127.0.0.1:${port}/`, createGuardedDispatcher({ blockPrivate: true })))
    expect(isForbiddenHostError(err)).toBe(true)
  })

  it('blockPrivate: true refuse une IPv6 littérale de bouclage', async () => {
    const err = await rejection(get(`http://[::1]:${port}/`, createGuardedDispatcher({ blockPrivate: true })))
    expect(isForbiddenHostError(err)).toBe(true)
  })

  it('blockPrivate: true refuse un nom résolu vers 127.0.0.1 (lookup appelé une seule fois)', async () => {
    const calls: string[] = []
    const dispatcher = createGuardedDispatcher({ blockPrivate: true, lookup: fakeLookup({ 'evil.test': ['127.0.0.1'] }, calls) })
    const err = await rejection(get(`http://evil.test:${port}/`, dispatcher))
    expect(isForbiddenHostError(err)).toBe(true)
    expect(calls).toEqual(['evil.test'])
  })

  it('blockPrivate: true refuse dès qu’une des adresses résolues est privée', async () => {
    const lookup = fakeLookup({ 'mixed.test': ['8.8.8.8', '::ffff:127.0.0.1'] })
    const err = await rejection(get(`http://mixed.test:${port}/`, createGuardedDispatcher({ blockPrivate: true, lookup })))
    expect(isForbiddenHostError(err)).toBe(true)
  })

  it('une erreur DNS n’est pas un refus d’hôte', async () => {
    const lookup = fakeLookup({})
    const err = await rejection(get(`http://nowhere.test:${port}/`, createGuardedDispatcher({ blockPrivate: true, lookup })))
    expect(isForbiddenHostError(err)).toBe(false)
  })
})
