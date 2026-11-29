import http from 'node:http'
import { pathToFileURL } from 'node:url'

/**
 * Sonde du HEALTHCHECK Docker : GET /api/health sur 127.0.0.1. Passe par `node:http` (le `fetch` de Node ignore
 * l'en-tête `Host`) et envoie l'hôte public en mode démo, sinon le garde d'hôte répond 421.
 */
export function probe(env: Readonly<Record<string, string | undefined>>, timeoutMs = 4000): Promise<boolean> {
  const port = env.APIVOLT_PORT || '4317'
  const host = env.APIVOLT_PUBLIC_HOST || `127.0.0.1:${port}`
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: Number(port), path: '/api/health', headers: { Host: host } }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.setTimeout(timeoutMs, () => {
      req.destroy()
      resolve(false)
    })
    req.on('error', () => resolve(false))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void probe(process.env).then((ok) => process.exit(ok ? 0 : 1))
}
