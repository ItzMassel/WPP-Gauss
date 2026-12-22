// Keep in sync with agent/src/images.ts.
export const MAX_IMAGES = 3
const MAX_BYTES = 1_000_000
const MAX_EDGE = 1600

const asDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

const bytes = (dataUrl: string) => ((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4

/** Shrinks a picture in the browser so uploads stay small. Small GIFs are kept as they are (animation). */
export async function prepareImage(file: File): Promise<string> {
  if (file.type === 'image/gif' && file.size <= MAX_BYTES) return asDataUrl(file)
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`„${file.name}“ ist kein lesbares Bild.`)
  })
  let scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  for (let attempt = 0; attempt < 4; attempt++) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/webp', 0.85)
    if (bytes(url) <= MAX_BYTES) return url
    scale *= 0.7
  }
  throw new Error(`„${file.name}“ ist zu groß.`)
}
