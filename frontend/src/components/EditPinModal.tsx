import { useEffect, useRef, useState } from 'react'
import type { Campus, Category } from '../data/campuses'
import {
  ApiError,
  createPinRevision,
  type PinItem,
  type UserInfo,
} from '../services/api'
import {
  compressPinImage,
  formatKB,
  type CompressedPinImages,
} from '../services/imageCompress'

interface EditPinModalProps {
  pin: PinItem
  campus: Campus
  categories: Category[]
  currentUser: UserInfo
  onClose: () => void
  onUpdated: (pin: PinItem) => void
  onAuthExpired: () => void
}

export default function EditPinModal({
  pin,
  campus,
  categories,
  currentUser,
  onClose,
  onUpdated,
  onAuthExpired,
}: EditPinModalProps) {
  const baseline = pin.latest_revision ?? pin

  const [category, setCategory] = useState(baseline.category)
  const [floorHint, setFloorHint] = useState(baseline.floor_hint ?? '')
  const [guideText, setGuideText] = useState(baseline.guide_text)
  const [isTemporary, setIsTemporary] = useState(baseline.is_temporary)
  const [editNote, setEditNote] = useState('')

  const [compressing, setCompressing] = useState(false)
  const [compressed, setCompressed] = useState<CompressedPinImages | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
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
      setError('修改后的一句话指引请填写 5~100 字')
      return
    }
    if (floorHint.trim().length > 20) {
      setError('楼层/位置标签最多 20 字')
      return
    }
    if (editNote.trim().length > 60) {
      setError('修改说明最多 60 字')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const updated = await createPinRevision(pin.id, {
        category,
        floor_hint: floorHint.trim() || undefined,
        guide_text: cleanGuide,
        is_temporary: isTemporary,
        edit_note: editNote.trim() || undefined,
        thumb_file: compressed?.thumbFile ?? null,
        image_file: compressed?.imageFile ?? null,
      })
      onUpdated({ ...updated, distance_m: pin.distance_m })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired()
        return
      }
      setError(err instanceof ApiError ? err.message : '提交修改失败，请稍后重试')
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
      aria-label="申请修改指引点"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="modal-card modal-card--tall">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">申请修改指引内容</h2>
            <p className="modal-card__sub">
              {campus.name} · 修改人：{currentUser.username}
            </p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭修改弹窗"
          >
            ×
          </button>
        </div>

        <form className="modal-form modal-form--scroll" onSubmit={handleSubmit}>
          <ul className="posting-tips" aria-label="修改规则说明">
            <li>发布修改后，详情页将<strong>同时展示原版与你的修改版</strong>，方便同学交叉对照。</li>
            <li>同一个标记点修改后，<strong>7 天内无法再次被修改</strong>，请核对准确再提交。</li>
          </ul>

          {/* 原版摘要 */}
          <div className="rev-origin-preview">
            <span className="rev-origin-preview__label">原版（{pin.author_name}）：</span>
            <span>{pin.guide_text}</span>
          </div>

          {/* 分类 */}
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

          {/* 楼层/位置标签 */}
          <label className="field">
            <span className="field__label">楼层 / 入口位置标签（可选，最多 20 字）</span>
            <input
              type="text"
              className="field__input"
              value={floorHint}
              onChange={(e) => setFloorHint(e.target.value)}
              placeholder="例如：1F 北侧门、B1 地下通道"
              maxLength={20}
            />
          </label>

          {/* 修改后指引文案 */}
          <label className="field">
            <div className="field__label-row">
              <span className="field__label">修改后的一句话指引（5~100 字）</span>
              <span className={guideLen > 100 || (guideLen > 0 && guideLen < 5) ? 'char-count is-bad' : 'char-count'}>
                {guideLen}/100
              </span>
            </div>
            <textarea
              className="field__textarea"
              value={guideText}
              onChange={(e) => setGuideText(e.target.value)}
              rows={3}
              maxLength={100}
              required
            />
          </label>

          {/* 修改说明 */}
          <label className="field">
            <span className="field__label">修改说明（选填，最多 60 字）</span>
            <input
              type="text"
              className="field__input"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="例如：补拍了新门牌 / 寒假后入口改到了东侧"
              maxLength={60}
            />
          </label>

          {/* 可选补充/更新实拍图 */}
          <div className="field">
            <span className="field__label">补充或更新实拍图（选填，不传则保留纯文字修改）</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="visually-hidden"
              id="rev-photo-input"
              onChange={handleFileChange}
              disabled={compressing || submitting}
            />
            {compressed ? (
              <div className="photo-preview">
                <img src={compressed.previewUrl} alt="新实拍图预览" />
                <div className="photo-preview__bar">
                  <span className="photo-preview__stats">
                    ✓ 已压缩并清除 EXIF · 原图 {formatKB(compressed.imageBytes)} · 缩略图{' '}
                    {formatKB(compressed.thumbBytes)}
                  </span>
                  <div className="photo-preview__ops">
                    <label htmlFor="rev-photo-input" className="photo-preview__change">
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
              <label htmlFor="rev-photo-input" className="photo-dropzone photo-dropzone--compact">
                {compressing ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>正在压缩图片…</span>
                  </>
                ) : (
                  <>
                    <span className="photo-dropzone__title">📷 点击补充或更新实拍图（可选）</span>
                    <span className="photo-dropzone__sub">自动转 WebP 并清除 EXIF</span>
                  </>
                )}
              </label>
            )}
          </div>

          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={isTemporary}
              onChange={(e) => setIsTemporary(e.target.checked)}
            />
            <span>
              <strong>这是一条临时通知</strong>（14 天后自动提示“可能过期”）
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
            {submitting ? '正在发布修改…' : '发布修改版（7 天内不可再改）'}
          </button>
        </form>
      </div>
    </div>
  )
}
