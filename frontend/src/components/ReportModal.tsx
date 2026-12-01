import { useState } from 'react'
import { ApiError, reportPin, type ReportReason, type ReportResponse } from '../services/api'

interface ReportModalProps {
  pinId: number
  guideText: string
  onClose: () => void
  onSubmitted: (res: ReportResponse) => void
}

const REPORT_REASONS: Array<{ value: ReportReason; title: string; desc: string }> = [
  { value: 'privacy', title: '含隐私 / 清晰正脸', desc: '拍到同学清晰正脸、门禁密码或个人联系方式' },
  { value: 'inaccurate', title: '位置偏差 / 指引有误', desc: '实际找不到入口、楼层写错或标点偏离严重' },
  { value: 'spam', title: '商业广告 / 无关灌水', desc: '推销引流、违规图片或与校园指路无关的内容' },
  { value: 'duplicate', title: '重复标点', desc: '与附近已有的同位置指引点重复' },
]

/** 轻量级众包举报弹窗（免登录，累计 2 次 open 举报自动临时隐藏待审）。 */
export default function ReportModal({
  pinId,
  guideText,
  onClose,
  onSubmitted,
}: ReportModalProps) {
  const [reason, setReason] = useState<ReportReason>('inaccurate')
  const [detail, setDetail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      const res = await reportPin(pinId, reason, detail)
      onSubmitted(res)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '提交失败，请检查网络后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="举报该指引点"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="modal-card">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">举报指引点</h2>
            <p className="modal-card__sub">免登录即可提交 · 累计收到 2 次举报将自动隐藏待审</p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭举报弹窗"
          >
            ×
          </button>
        </div>

        <form className="modal-form modal-form--scroll" onSubmit={handleSubmit}>
          <p className="report-quote" title={guideText}>
            “{guideText}”
          </p>

          <div className="field">
            <span className="field__label">请选择举报原因</span>
            <div className="reason-list" role="radiogroup" aria-label="举报原因">
              {REPORT_REASONS.map((item) => {
                const active = reason === item.value
                return (
                  <label
                    key={item.value}
                    className={active ? 'reason-option is-active' : 'reason-option'}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      value={item.value}
                      checked={active}
                      onChange={() => setReason(item.value)}
                      disabled={submitting}
                    />
                    <span className="reason-option__text">
                      <strong>{item.title}</strong>
                      <small>{item.desc}</small>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>

          <label className="field">
            <div className="field__label-row">
              <span className="field__label">补充说明（可选，最多 200 字）</span>
              <span className="char-count">{detail.trim().length}/200</span>
            </div>
            <textarea
              className="field__textarea"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="例如：该门已封锁，或实际位于北侧 20 米处……"
              rows={2}
              maxLength={200}
              disabled={submitting}
            />
          </label>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <div className="report-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={onClose}
              disabled={submitting}
            >
              取消
            </button>
            <button type="submit" className="btn-danger" disabled={submitting}>
              {submitting ? '正在提交…' : '提交举报'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
