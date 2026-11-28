import { spawn } from 'node:child_process'

/** Seule forme d'URL ouverte : celle construite par la CLI (aucun caractère interprétable par un shell). */
const OPENABLE_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/\?token=[A-Za-z0-9_-]+$/

/**
 * Ouvre l'URL dans le navigateur par défaut, sans shell : tableau d'arguments, URL vérifiée au préalable.
 * Renvoie `false` si l'ouverture n'a pas pu être tentée (l'URL reste affichée dans le terminal).
 */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!OPENABLE_URL.test(url)) return false
  const [command, args] =
    platform === 'win32'
      ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
      : platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, shell: false, windowsHide: true })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}
