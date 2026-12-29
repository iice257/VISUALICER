import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { NextRequest } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
}

function resolveBeatsRoot() {
  if (process.env.LOCAL_BEATS_DIR && existsSync(process.env.LOCAL_BEATS_DIR)) {
    return path.resolve(process.env.LOCAL_BEATS_DIR)
  }
  return null
}

function parseRange(header: string, size: number) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start <= end && start < size ? { start, end } : null
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ file: string[] }> }
) {
  if (process.env.NODE_ENV !== 'development') {
    return new Response(null, { status: 404 })
  }

  const root = resolveBeatsRoot()
  if (!root) return new Response(null, { status: 404 })

  const { file } = await context.params
  const joined = (file || []).join('/')
  const resolved = path.resolve(root, joined)
  const rel = path.relative(root, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return new Response(null, { status: 403 })
  }

  const ext = path.extname(resolved).toLowerCase()
  const contentType = MIME_BY_EXT[ext]
  if (!contentType) {
    return new Response(null, { status: 404 })
  }

  let size: number
  try {
    ({ size } = await stat(resolved))
  } catch {
    return new Response(null, { status: 404 })
  }

  const rangeHeader = request.headers.get('range')
  const range = rangeHeader ? parseRange(rangeHeader, size) : null
  if (rangeHeader && !range) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}` },
    })
  }

  const headers = new Headers({
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  })

  if (range) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    headers.set('Content-Length', String(range.end - range.start + 1))
    const nodeStream = createReadStream(resolved, { start: range.start, end: range.end })
    return new Response(Readable.toWeb(nodeStream) as ReadableStream, { status: 206, headers })
  }

  headers.set('Content-Length', String(size))
  const nodeStream = createReadStream(resolved)
  return new Response(Readable.toWeb(nodeStream) as ReadableStream, { status: 200, headers })
}
