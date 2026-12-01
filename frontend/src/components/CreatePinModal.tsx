import { useEffect, useRef, useState } from 'react'
import type { Campus, Category } from '../data/campuses'
import { ApiError, createPin, type PinItem, type UserInfo } from '../services/api'
import {
  compressPinImage,
  formatKB,
  type CompressedPinImages,
} from '../services/imageCompress'

interface CreatePinModalProps {
  campus: Campus
  coords: { lat: number; lng: number }
  categories: Category[]
  currentUser: UserInfo
  onRepick: () => void
  onClose: () => void
  onCreated: (pin: PinItem) => void
  onAuthExpired: () => void
}

const POSTING_TIPS = [
  '请拍清门牌或标志物，方便同学认路。',
  '请避开同学清晰正脸及个人隐私信息。',
  '图片自动压缩并清除定位(EXIF)。',
]

export default function CreatePinModal({
  campus,
  coords,
  categories,
  currentUser,
  onRepick,
  onClose,
  onCreated,
  onAuthExpired,
}: CreatePinModalProps) {
  const [category, setCategory] = useState(categories[1]?.id ?? categories[0]?.id ?? 'entrance')
  const [floorHint, setFloorHint] = useState('')
  const [guideText, setGuideText] = useState('')
  const [isTemporary, setIsTemporary] = useState(false)

  const [compressing, setCompressing] = useState(false)
  const [compressed, setCompressed] = useState<CompressedPinImages | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
      }
    }
  }, [])

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setCompressing(true)
    setError(null)
    try {
      const result = await compressPinImage(file)
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = result.previewUrl
      setCompressed(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片压缩失败，请换一张照片重试')
    } finally {
      setCompressing(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleClearPhoto = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    setCompressed(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanGuide = guideText.trim()
    if (cleanGuide.length < 5 || cleanGuide.length > 100) {
      setError('一句话指引请填写 5~100 字')
      return
    }
    if (floorHint.trim().length > 20) {
      setError('楼层/位置标签最多 20 字')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const created = await createPin({
        campus: campus.id,
        lat: coords.lat,
        lng: coords.lng,
        category,
        floor_hint: floorHint.trim() || undefined,
        guide_text: cleanGuide,
        is_temporary: isTemporary,
        thumb_file: compressed?.thumbFile ?? null,
        image_file: compressed?.imageFile ?? null,
      })
      onCreated(created)
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired()
        return
      }
      setError(err instanceof ApiError ? err.message : '提交失败，请检查网络后重试')
    } finally {
      setSubmitting(false)
    }
  }

  const guideLen = guideText.trim().length

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="发布新指引点"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="modal-card modal-card--tall">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">发布新指引点</h2>
            <p className="modal-card__sub">
              {campus.name} · 发布者：{currentUser.username}
            </p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭发布弹窗"
          >
            ×
          </button>
        </div>

        <form className="modal-form modal-form--scroll" onSubmit={handleSubmit}>
          {/* 位置摘要与微调入口 */}
          <div className="loc-summary">
            <div className="loc-summary__text">
              <span className="loc-summary__dot" aria-hidden="true" />
              <span>
                {campus.short_name}（{coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}）
              </span>
            </div>
            <button
              type="button"
              className="loc-summary__btn"
              onClick={onRepick}
              disabled={submitting}
            >
              重新微调位置
            </button>
          </div>

          {/* 发点前提示 */}
          <ul className="posting-tips" aria-label="发点前提示">
            {POSTING_TIPS.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>

          {/* 图片上传与 Canvas WebP 压缩预览（选填） */}
          <div className="field">
            <span className="field__label">实拍指引图（选填，不拍也可直接发布文字指引）</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="visually-hidden"
              id="pin-photo-input"
              onChange={handleFileChange}
              disabled={compressing || submitting}
            />
            {compressed ? (
              <div className="photo-preview">
                <img src={compressed.previewUrl} alt="已压缩指引图预览" />
                <div className="photo-preview__bar">
                  <span className="photo-preview__stats">
                    ✓ 已转 {compressed.mimeType === 'image/webp' ? 'WebP' : 'JPEG'} 并清除 EXIF ·
                    原图 {formatKB(compressed.imageBytes)}（{compressed.imageWidth}×
                    {compressed.imageHeight}） · 缩略图 {formatKB(compressed.thumbBytes)}（
                    {compressed.thumbWidth}×{compressed.thumbHeight}）
                  </span>
                  <div className="photo-preview__ops">
                    <label htmlFor="pin-photo-input" className="photo-preview__change">
                      重选
                    </label>
                    <button
                      type="button"
                      className="photo-preview__remove"
                      onClick={handleClearPhoto}
                      disabled={submitting}
                    >
                      移除
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <label htmlFor="pin-photo-input" className="photo-dropzone">
                {compressing ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>正在转为 WebP 并清除 EXIF…</span>
                  </>
                ) : (
                  <>
                    <span className="photo-dropzone__icon" aria-hidden="true">
                      📷
                    </span>
                    <span className="photo-dropzone__title">点击拍照或从相册选图（可跳过）</span>
                    <span className="photo-dropzone__sub">
                      自动生成缩略图 ≤80KB + 原图 ≤300KB，不含定位隐私
                    </span>
                  </>
                )}
              </label>
            )}
          </div>

          {/* 分类选择 */}
          <div className="field">
            <span className="field__label">分类</span>
            <div className="cat-grid" role="radiogroup" aria-label="选择标点分类">
              {categories.map((cat) => {
                const active = cat.id === category
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? 'cat-option is-active' : 'cat-option'}
                    style={active ? { backgroundColor: cat.color, borderColor: cat.color } : undefined}
                    onClick={() => setCategory(cat.id)}
                  >
                    <span
                      className="cat-chip__dot"
                      style={{ backgroundColor: active ? '#ffffff' : cat.color }}
                      aria-hidden="true"
                    />
                    {cat.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 可选楼层标签 */}
          <label className="field">
            <span className="field__label">楼层 / 入口位置标签（可选，最多 20 字）</span>
            <input
              type="text"
              className="field__input"
              value={floorHint}
              onChange={(e) => setFloorHint(e.target.value)}
              placeholder="例如：1F 北侧门、B1 地下通道、西门内侧"
              maxLength={20}
            />
          </label>

          {/* 一句话指引 */}
          <label className="field">
            <div className="field__label-row">
              <span className="field__label">一句话指引（5~100 字）</span>
              <span className={guideLen > 100 || (guideLen > 0 && guideLen < 5) ? 'char-count is-bad' : 'char-count'}>
                {guideLen}/100
              </span>
            </div>
            <textarea
              className="field__textarea"
              value={guideText}
              onChange={(e) => setGuideText(e.target.value)}
              placeholder="说清从哪进、往哪拐或有什么坑，例如：从北侧小门进去右转就是电梯，不用绕前广场大台阶。"
              rows={3}
              maxLength={100}
              required
            />
          </label>

          {/* 是否临时通知 */}
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={isTemporary}
              onChange={(e) => setIsTemporary(e.target.checked)}
            />
            <span>
              <strong>这是一条临时通知</strong>（如施工围挡、临时改道；勾选后 14
              天自动标灰提示“可能过期”，常规点位请保持不勾选）
            </span>
          </label>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn-primary modal-submit"
            disabled={submitting || compressing}
          >
            {submitting ? '正在上传并发布…' : '立即发布指引点'}
          </button>
        </form>
      </div>
    </div>
  )
}
