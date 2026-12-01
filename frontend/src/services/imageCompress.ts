/**
 * 前端图片压缩与隐私清理工具（Canvas 转 WebP + 自动剥离 EXIF）。
 *
 * 规格约束（见 AGENTS.md / SPEC.md）：
 * - 缩略图：长边 <= 400px，体积 <= 80KB
 * - 原图：长边 <= 1280px，体积 <= 300KB
 * - 通过 Canvas 重新绘制，天然剥离全部 EXIF（拍摄定位、设备型号等）
 */

export interface CompressedPinImages {
  thumbFile: File
  imageFile: File
  previewUrl: string
  originalBytes: number
  thumbBytes: number
  imageBytes: number
  thumbWidth: number
  thumbHeight: number
  imageWidth: number
  imageHeight: number
  mimeType: string
}

const THUMB_MAX_SIDE = 400
const THUMB_MAX_BYTES = 80 * 1024
const IMAGE_MAX_SIDE = 1280
const IMAGE_MAX_BYTES = 300 * 1024

interface LoadedImage {
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}

async function loadImageForCanvas(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }
    } catch {
      /* 某些浏览器或格式不支持 createImageBitmap，降级为 Image 元素 */
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('无法读取所选图片，请换一张常见格式的照片（JPG / PNG / WebP）。'))
    }
    img.src = objectUrl
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('图片压缩失败，请重试'))
        else resolve(blob)
      },
      mime,
      quality,
    )
  })
}

function calcDimensions(srcW: number, srcH: number, maxSide: number): { width: number; height: number } {
  const longest = Math.max(srcW, srcH)
  if (longest <= maxSide) return { width: srcW, height: srcH }
  const ratio = maxSide / longest
  return {
    width: Math.max(1, Math.round(srcW * ratio)),
    height: Math.max(1, Math.round(srcH * ratio)),
  }
}

async function renderUnderLimit(
  loaded: LoadedImage,
  maxSide: number,
  maxBytes: number,
): Promise<{ blob: Blob; width: number; height: number }> {
  let currentMaxSide = maxSide
  const qualities = [0.84, 0.74, 0.64, 0.54, 0.44, 0.34]
  let bestBlob: Blob | null = null
  let bestDims = { width: loaded.width, height: loaded.height }

  for (let pass = 0; pass < 4; pass += 1) {
    const dims = calcDimensions(loaded.width, loaded.height, currentMaxSide)
    const canvas = document.createElement('canvas')
    canvas.width = dims.width
    canvas.height = dims.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持 Canvas 图片处理')

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, dims.width, dims.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(loaded.source, 0, 0, dims.width, dims.height)

    // 优先 WebP；若极老旧内核不支持 WebP 编码会自动降级为 JPEG
    let targetMime = 'image/webp'
    const probe = await canvasToBlob(canvas, 'image/webp', qualities[0])
    if (probe.type !== 'image/webp') {
      targetMime = 'image/jpeg'
    } else if (probe.size <= maxBytes) {
      return { blob: probe, ...dims }
    }

    bestBlob = probe
    bestDims = dims

    for (const q of targetMime === 'image/webp' ? qualities.slice(1) : qualities) {
      const blob = await canvasToBlob(canvas, targetMime, q)
      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob
        bestDims = dims
      }
      if (blob.size <= maxBytes) {
        return { blob, ...dims }
      }
    }

    currentMaxSide = Math.max(160, Math.round(currentMaxSide * 0.82))
  }

  if (bestBlob && bestBlob.size <= maxBytes) {
    return { blob: bestBlob, ...bestDims }
  }
  throw new Error(`图片内容过于复杂，压缩后仍超过 ${Math.round(maxBytes / 1024)}KB，请换一张照片。`)
}

export async function compressPinImage(file: File): Promise<CompressedPinImages> {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i.test(file.name)) {
    throw new Error('请选择图片文件')
  }

  const loaded = await loadImageForCanvas(file)
  try {
    const [thumbRes, imageRes] = await Promise.all([
      renderUnderLimit(loaded, THUMB_MAX_SIDE, THUMB_MAX_BYTES),
      renderUnderLimit(loaded, IMAGE_MAX_SIDE, IMAGE_MAX_BYTES),
    ])

    const ext = imageRes.blob.type === 'image/webp' ? 'webp' : 'jpg'
    const thumbFile = new File([thumbRes.blob], `thumb.${ext}`, { type: thumbRes.blob.type })
    const imageFile = new File([imageRes.blob], `image.${ext}`, { type: imageRes.blob.type })
    const previewUrl = URL.createObjectURL(imageFile)

    return {
      thumbFile,
      imageFile,
      previewUrl,
      originalBytes: file.size,
      thumbBytes: thumbFile.size,
      imageBytes: imageFile.size,
      thumbWidth: thumbRes.width,
      thumbHeight: thumbRes.height,
      imageWidth: imageRes.width,
      imageHeight: imageRes.height,
      mimeType: imageFile.type,
    }
  } finally {
    loaded.cleanup()
  }
}

export function formatKB(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  return `${Math.max(1, Math.round(bytes / 1024))}KB`
}
