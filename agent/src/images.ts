import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {baseEnv, run} from './util.js'

// Keep in sync with web/src/agent/images.ts. Small enough to pass the Vercel rewrite.
export const MAX_IMAGES = 3
export const MAX_IMAGE_BYTES = 1_000_000
const UPLOAD_DIR = 'web/public/uploads'

export interface Upload {
  data: Buffer
  ext: string
}

/** The type comes from the file's first bytes, never from the client. No SVG: it can carry scripts. */
function sniff(b: Buffer): string | null {
  const head = b.subarray(0, 12).toString('latin1')
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (head.startsWith('\xff\xd8\xff')) return 'jpg'
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif'
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'webp'
  return null
}

/** `images` is the request field: a list of base64 strings. */
export function parseImages(images: unknown): Upload[] | {error: string} {
  if (images === undefined) return []
  if (!Array.isArray(images) || images.length > MAX_IMAGES) return {error: `Höchstens ${MAX_IMAGES} Bilder pro Nachricht.`}
  const uploads: Upload[] = []
  for (const item of images) {
    const data = typeof item === 'string' ? Buffer.from(item, 'base64') : Buffer.alloc(0)
    const ext = sniff(data)
    if (!ext) return {error: 'Nur PNG-, JPG-, GIF- und WebP-Bilder sind erlaubt.'}
    if (data.length > MAX_IMAGE_BYTES) return {error: 'Ein Bild ist zu groß (höchstens 1 MB).'}
    uploads.push({data, ext})
  }
  return uploads
}

/** Writes the images into the worktree and returns their repo-relative paths. */
export async function saveImages(worktree: string, uploads: Upload[]): Promise<string[]> {
  await fs.mkdir(path.join(worktree, UPLOAD_DIR), {recursive: true})
  return Promise.all(uploads.map(async ({data, ext}) => {
    const file = `${UPLOAD_DIR}/upload-${crypto.randomBytes(4).toString('hex')}.${ext}`
    await fs.writeFile(path.join(worktree, file), data)
    return file
  }))
}

export function imageNote(files: string[]): string {
  return `\n\nThe visitor attached ${files.length} image(s). Look at them with Read before you start:\n` +
    files.map((f) => `- ${f} (URL on the website: ${f.replace('web/public', '')})`).join('\n') +
    '\nThey are either material to show on the website (reference them by that URL) or only a screenshot/reference for the request.'
}

/** Uploads no page refers to (e.g. reference screenshots): they stay in the worktree but are not committed. */
export async function unusedUploads(worktree: string, files: string[]): Promise<string[]> {
  const unused: string[] = []
  for (const file of files.filter((f) => f.startsWith(`${UPLOAD_DIR}/`))) {
    const found = await run(
      'git', ['grep', '-q', '--untracked', '-F', path.basename(file), '--', 'web/src', 'web/index.html'],
      {cwd: worktree, env: baseEnv()},
    )
    if (found.code === 1) unused.push(file)
  }
  return unused
}
