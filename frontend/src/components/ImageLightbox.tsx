import { useCallback, useEffect, useRef, useState } from 'react'

interface ImageLightboxProps {
  src: string
  alt: string
  onClose: () => void
}

const MIN_SCALE = 1
const MAX_SCALE = 4

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

/** 全屏图片缩放查看器：支持双指缩放、滚轮缩放、双击放大/还原、放大后拖拽与按钮控制。 */
export default function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })

  const dragRef = useRef<{
    active: boolean
    startX: number
    startY: number
    baseX: number
    baseY: number
  }>({ active: false, startX: 0, startY: 0, baseX: 0, baseY: 0 })

  const pinchRef = useRef<{
    active: boolean
    startDist: number
    startScale: number
  }>({ active: false, startDist: 0, startScale: 1 })

  const lastTapRef = useRef(0)

  const reset = useCallback(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = clamp(Number((prev + delta).toFixed(2)), MIN_SCALE, MAX_SCALE)
      if (next <= 1) setOffset({ x: 0, y: 0 })
      return next
    })
  }, [])

  const toggleDoubleZoom = useCallback(() => {
    setScale((prev) => {
      if (prev > 1.2) {
        setOffset({ x: 0, y: 0 })
        return 1
      }
      return 2.4
    })
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === '+' || e.key === '=') zoomBy(0.5)
      else if (e.key === '-') zoomBy(-0.5)
      else if (e.key === '0') reset()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, zoomBy, reset])

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    zoomBy(e.deltaY < 0 ? 0.35 : -0.35)
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1) return
    e.preventDefault()
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      baseX: offset.x,
      baseY: offset.y,
    }
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragRef.current.active) return
    setOffset({
      x: dragRef.current.baseX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.baseY + (e.clientY - dragRef.current.startY),
    })
  }

  const handleMouseUp = () => {
    dragRef.current.active = false
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      pinchRef.current = {
        active: true,
        startDist: Math.hypot(dx, dy) || 1,
        startScale: scale,
      }
      dragRef.current.active = false
    } else if (e.touches.length === 1) {
      const now = Date.now()
      if (now - lastTapRef.current < 280) {
        toggleDoubleZoom()
        lastTapRef.current = 0
        return
      }
      lastTapRef.current = now
      if (scale > 1) {
        dragRef.current = {
          active: true,
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          baseX: offset.x,
          baseY: offset.y,
        }
      }
    }
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current.active) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      const dist = Math.hypot(dx, dy)
      const next = clamp(
        Number((pinchRef.current.startScale * (dist / pinchRef.current.startDist)).toFixed(2)),
        MIN_SCALE,
        MAX_SCALE,
      )
      setScale(next)
      if (next <= 1) setOffset({ x: 0, y: 0 })
    } else if (e.touches.length === 1 && dragRef.current.active) {
      setOffset({
        x: dragRef.current.baseX + (e.touches[0].clientX - dragRef.current.startX),
        y: dragRef.current.baseY + (e.touches[0].clientY - dragRef.current.startY),
      })
    }
  }

  const handleTouchEnd = () => {
    pinchRef.current.active = false
    dragRef.current.active = false
  }

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="全屏查看实拍图"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="lightbox__bar">
        <span className="lightbox__zoom">{Math.round(scale * 100)}%</span>
        <div className="lightbox__controls">
          <button
            type="button"
            className="lightbox__btn"
            onClick={() => zoomBy(-0.5)}
            disabled={scale <= MIN_SCALE}
            aria-label="缩小"
          >
            −
          </button>
          <button
            type="button"
            className="lightbox__btn"
            onClick={() => zoomBy(0.5)}
            disabled={scale >= MAX_SCALE}
            aria-label="放大"
          >
            +
          </button>
          <button type="button" className="lightbox__btn" onClick={reset} aria-label="重置缩放">
            重置
          </button>
          <button
            type="button"
            className="lightbox__btn lightbox__btn--close"
            onClick={onClose}
            aria-label="关闭全屏预览"
          >
            关闭
          </button>
        </div>
      </div>

      <div
        className="lightbox__stage"
        onWheel={handleWheel}
        onDoubleClick={toggleDoubleZoom}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="lightbox__img"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            cursor: scale > 1 ? 'grab' : 'zoom-in',
          }}
        />
      </div>

      <p className="lightbox__tip">双指捏合 / 滚轮 / 双击均可缩放，放大后可拖动查看细节</p>
    </div>
  )
}
