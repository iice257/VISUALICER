import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|aac|ogg|opus|webm|aiff|aif)$/i

function resolveBeatsRoot() {
  if (process.env.LOCAL_BEATS_DIR && existsSync(process.env.LOCAL_BEATS_DIR)) {
    return path.resolve(process.env.LOCAL_BEATS_DIR)
  }
  return null
}

function cleanTitle(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export async function GET() {
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json({ available: false }, { status: 404 })
  }

  const root = resolveBeatsRoot()
  if (!root) {
    return NextResponse.json({ available: false, tracks: [] })
  }

  // Case 1: beats-player dist/ with tracks.js manifest
  const tracksJsPath = path.join(root, 'tracks.js')
  if (existsSync(tracksJsPath)) {
    try {
      const code = await readFile(tracksJsPath, 'utf-8')
      const sandbox: { window: { beatTracks?: Array<{ title?: string; file?: string; seconds?: number | null }> } } = {
        window: {},
      }
      vm.runInNewContext(code, sandbox, { timeout: 250 })
      const rawTracks = Array.isArray(sandbox.window.beatTracks) ? sandbox.window.beatTracks : []
      const tracks = rawTracks
        .filter((t) => t && typeof t.file === 'string')
        .map((t, idx) => {
          const rel = String(t.file).replace(/^\/+/, '')
          return {
            id: `dev-beat-${idx + 1}`,
            title: String(t.title || cleanTitle(path.basename(rel))),
            relPath: rel,
            url: `/api/local-beats/${rel.split('/').map(encodeURIComponent).join('/')}`,
            duration: typeof t.seconds === 'number' && Number.isFinite(t.seconds) ? t.seconds : null,
          }
        })

      return NextResponse.json(
        { available: true, folderName: 'Local Beats', tracks },
        { headers: { 'Cache-Control': 'no-store' } }
      )
    } catch {
      // Fall through to directory scan
    }
  }

  // Case 2: plain local folder of audio files
  const audioDir = existsSync(path.join(root, 'audio')) ? path.join(root, 'audio') : root
  const entries = await readdir(audioDir, { withFileTypes: true })
  const audioFiles = entries
    .filter((e) => e.isFile() && AUDIO_EXT_RE.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  const prefix = audioDir === root ? '' : 'audio/'
  const tracks = audioFiles.map((name, idx) => ({
    id: `dev-beat-${idx + 1}`,
    title: cleanTitle(name),
    relPath: `${prefix}${name}`,
    url: `/api/local-beats/${(prefix + name).split('/').map(encodeURIComponent).join('/')}`,
    duration: null,
  }))

  return NextResponse.json(
    { available: tracks.length > 0, folderName: path.basename(root), tracks },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
