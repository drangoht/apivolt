import { Hono } from 'hono'
import type { ServerOptions } from './options.js'

export function createApp(options: ServerOptions): Hono {
  const app = new Hono()
  // `options` sera exploité par les routes et middlewares des tâches suivantes.
  void options
  app.get('/api/health', (c) => c.json({ ok: true }))
  return app
}
