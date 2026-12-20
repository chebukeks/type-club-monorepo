// Leave space for Markdown and base64 expansion in a new draft.
const MAX_PHOTO_BYTES = 480 * 1024

export async function encodePhoto(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) throw new Error('Empty camera frame')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  let scale = Math.min(1, 1920 / Math.max(width, height))
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      context.drawImage(source, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
      if (!blob?.size) throw new Error('Camera encoding failed')
      if (blob.size <= MAX_PHOTO_BYTES) {
        return new File([blob], 'photo.jpg', { type: blob.type })
      }
      scale *= 0.75
    }
    throw new Error('Camera image too large')
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function prepareCameraFile(file: File) {
  if (!file.size) throw new Error('Empty photo')
  if (file.size <= MAX_PHOTO_BYTES || !window.createImageBitmap) return file
  const image = await createImageBitmap(file)
  try {
    return await encodePhoto(image, image.width, image.height)
  } finally {
    image.close()
  }
}
