export type ServerMode = 'local' | 'demo'

export interface ServerOptions {
  mode: ServerMode
  projectsDir: string
  host: string
  port: number
  token?: string
  allowHosts?: string[]
}
