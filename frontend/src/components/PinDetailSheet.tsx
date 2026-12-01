import { useMemo, useState } from 'react'
import type { Campus, Category } from '../data/campuses'
import {
  ApiError,
  getVoterKey,
  hasLocalVoted,
  markLocalVoted,
  votePin,
  type PinItem,
  type ReportResponse,
  type UserInfo,
  type VoteType,
} from '../services/api'
import { formatDistance, formatShortDate } from '../services/geo'
import ImageLightbox from './ImageLightbox'
import ReportModal from './ReportModal'

interface PinDetailSheetProps {
  pin: PinItem
  campus: Campus
  categories: Category[]
  category?: Category
  currentUser: UserInfo | null
  isPinBlocked: boolean
  isAuthorBlocked: boolean
  onClose: () => void
  onFocusMap: (pin: PinItem) => void
  onShare: (pin: PinItem) => void
  onRequestEdit: (pin: PinItem) => void
  onToggleBlockPin: (pin: PinItem) => void
  onToggleBlockAuthor: (authorId: number, authorName: string) => void
  onPinUpdated: (pin: PinItem) => void
  onPinHidden: (pinId: number) => void
  onToast: (message: string, tone?: 'info' | 'warn') => void
}

function formatLockRemaining(lockedUntil: string | null | undefined): string | null {
  if (!lockedUntil) return null
  const ms = Date.parse(lockedUntil) - Date.now()
  if (!Number.isFinite(ms) || ms <= 0) return null
  const hours = Math.ceil(ms / 3600000)
  if (hours >= 24) {
    const days = Math.ceil(hours / 24)
    return `${days} 天内不可再改`
  }
  return `${hours} 小时内不可再改`
}

export default function PinDetailSheet({
  pin,
  campus,
  categories,
  category,
  currentUser,
  isPinBlocked,
  isAuthorBlocked,
  onClose,
  onFocusMap,
  onShare,
  onRequestEdit,
  onToggleBlockPin,
  onToggleBlockAuthor,
  onPinUpdated,
  onPinHidden,
  onToast,
}: PinDetailSheetProps) {
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [votingType, setVotingType] = useState<VoteType | null>(null)
  const [voteVersion, setVoteVersion] = useState(0)

  const catMap = useMemo(() => {
    const m = new Map<string, Category>()
    for (const c of categories) m.set(c.id, c)
    return m
  }, [categories])

  const voterKey = useMemo(() => getVoterKey(currentUser), [currentUser])
  const votedHelpful = useMemo(
    () => hasLocalVoted(voterKey, pin.id, 'helpful'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [voterKey, pin.id, voteVersion],
  )
  const votedOutdated = useMemo(
    () => hasLocalVoted(voterKey, pin.id, 'outdated'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [voterKey, pin.id, voteVersion],
  )

  const dist = formatDistance(pin.distance_m)
  const showWarning = pin.status === 'outdated' || pin.is_maybe_expired
  const rev = pin.latest_revision ?? null
  const revCategory = rev ? catMap.get(rev.category) : undefined
  const lockText = formatLockRemaining(pin.edit_locked_until)
  const isSelfAuthor = currentUser?.id === pin.author_id

  const handleVote = async (voteType: VoteType) => {
    if (votingType) return
    setVotingType(voteType)
    try {
      const res = await votePin(pin.id, voterKey, voteType)
      markLocalVoted(voterKey, pin.id, voteType)
      setVoteVersion((v) => v + 1)
      onPinUpdated({
        ...res.pin,
        distance_m: pin.distance_m,
      })
      onToast(res.message, res.already_voted || voteType === 'outdated' ? 'warn' : 'info')
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onToast('该指引点已被隐藏或删除。', 'warn')
        onPinHidden(pin.id)
      } else {
        onToast(err instanceof ApiError ? err.message : '操作失败，请稍后重试。', 'warn')
      }
    } finally {
      setVotingType(null)
    }
  }

  const handleReportSubmitted = (res: ReportResponse) => {
    setReportOpen(false)
    if (res.auto_hidden) {
      onToast(res.message, 'warn')
      onPinHidden(pin.id)
    } else {
      onToast(res.message, 'info')
    }
  }

  return (
    <>
      <section className="detail-sheet" role="dialog" aria-modal="false" aria-label="指引点详情">
        <div className="detail-sheet__head">
          <div className="detail-sheet__badges">
            <span
              className="tag tag--cat"
              style={{ backgroundColor: category?.color ?? '#2563eb' }}
            >
              {category?.label ?? pin.category}
            </span>
            {pin.floor_hint && <span className="tag tag--floor">{pin.floor_hint}</span>}
            {rev && <span className="tag tag--rev">含修改对照</span>}
            {pin.status === 'outdated' && <span className="tag tag--warn">可能已失效</span>}
            {pin.is_temporary && !pin.is_maybe_expired && (
              <span className="tag tag--temp">临时通知</span>
            )}
            {dist && <span className="detail-sheet__dist">距我 {dist}</span>}
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            aria-label="关闭详情"
          >
            ×
          </button>
        </div>

        <div className="detail-sheet__body">
          {(isPinBlocked || isAuthorBlocked) && (
            <div className="detail-alert detail-alert--blocked" role="note">
              <span>
                {isPinBlocked ? '你已屏蔽此标记点' : `你已屏蔽作者「${pin.author_name}」的全部标点`}
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  isPinBlocked
                    ? onToggleBlockPin(pin)
                    : onToggleBlockAuthor(pin.author_id, pin.author_name)
                }
              >
                取消屏蔽
              </button>
            </div>
          )}

          {showWarning && (
            <div className="detail-alert" role="note">
              {pin.status === 'outdated'
                ? '该指引点已被多位同学反馈“已失效”，请结合现场情况确认。'
                : '这是一条发布超过 14 天的临时通知，现场情况可能已有变化。'}
            </div>
          )}

          {rev ? (
            <div className="version-compare" aria-label="修改版与原版对照">
              {/* 修改版本 */}
              <div className="version-card version-card--revised">
                <div className="version-card__head">
                  <span className="version-badge version-badge--revised">最新修改版</span>
                  <span className="version-card__who">
                    {rev.editor_name} · {formatShortDate(rev.created_at)}
                  </span>
                </div>
                <div className="version-card__tags">
                  <span
                    className="tag tag--cat"
                    style={{ backgroundColor: revCategory?.color ?? '#2563eb' }}
                  >
                    {revCategory?.label ?? rev.category}
                  </span>
                  {rev.floor_hint && <span className="tag tag--floor">{rev.floor_hint}</span>}
                </div>
                {rev.image_url && (
                  <button
                    type="button"
                    className="detail-photo detail-photo--compact"
                    onClick={() => setLightboxImage({ src: rev.image_url, alt: rev.guide_text })}
                    aria-label="全屏查看修改版实拍图"
                  >
                    <img src={rev.image_url} alt={rev.guide_text} />
                    <span className="detail-photo__hint">点击全屏缩放</span>
                  </button>
                )}
                <p className="detail-guide version-card__guide">{rev.guide_text}</p>
                {rev.edit_note && (
                  <p className="version-card__note">修改说明：{rev.edit_note}</p>
                )}
              </div>

              {/* 原版 */}
              <div className="version-card version-card--origin">
                <div className="version-card__head">
                  <span className="version-badge version-badge--origin">原版内容</span>
                  <span className="version-card__who">
                    {pin.author_name} · {formatShortDate(pin.created_at)}
                  </span>
                </div>
                <div className="version-card__tags">
                  <span
                    className="tag tag--cat"
                    style={{ backgroundColor: category?.color ?? '#2563eb' }}
                  >
                    {category?.label ?? pin.category}
                  </span>
                  {pin.floor_hint && <span className="tag tag--floor">{pin.floor_hint}</span>}
                </div>
                {pin.image_url ? (
                  <button
                    type="button"
                    className="detail-photo detail-photo--compact"
                    onClick={() => setLightboxImage({ src: pin.image_url, alt: pin.guide_text })}
                    aria-label="全屏查看原版实拍图"
                  >
                    <img src={pin.image_url} alt={pin.guide_text} />
                    <span className="detail-photo__hint">点击全屏缩放</span>
                  </button>
                ) : (
                  <div className="detail-nophoto">原版为纯文字指引，未附实拍图</div>
                )}
                <p className="detail-guide version-card__guide">{pin.guide_text}</p>
              </div>
            </div>
          ) : (
            <>
              {pin.image_url ? (
                <button
                  type="button"
                  className="detail-photo"
                  onClick={() => setLightboxImage({ src: pin.image_url, alt: pin.guide_text })}
                  aria-label="点击全屏查看大图并缩放"
                >
                  <img src={pin.image_url} alt={pin.guide_text} />
                  <span className="detail-photo__hint">点击全屏缩放</span>
                </button>
              ) : (
                <div className="detail-nophoto">
                  📝 纯文字指引（暂未上传实拍图，路过可点下方「申请修改」补充照片）
                </div>
              )}

              <p className="detail-guide">{pin.guide_text}</p>
            </>
          )}

          <div className="detail-meta">
            <span>{campus.name}</span>
            <span>·</span>
            <span>由 {pin.author_name} 标记</span>
            <span>·</span>
            <span>更新于 {formatShortDate(pin.last_verified_at)}</span>
          </div>

          {/* 众包反馈条：免登录防刷票 */}
          <div className="detail-feedback" aria-label="众包纠错反馈">
            <button
              type="button"
              className={`feedback-btn feedback-btn--helpful${votedHelpful ? ' is-voted' : ''}`}
              onClick={() => handleVote('helpful')}
              disabled={votingType !== null}
              aria-pressed={votedHelpful}
            >
              <span>👍 有用</span>
              <span className="feedback-btn__count">{pin.helpful_count}</span>
            </button>
            <button
              type="button"
              className={`feedback-btn feedback-btn--outdated${votedOutdated ? ' is-voted' : ''}`}
              onClick={() => handleVote('outdated')}
              disabled={votingType !== null}
              aria-pressed={votedOutdated}
            >
              <span>⚠ 已失效</span>
              <span className="feedback-btn__count">{pin.outdated_count}</span>
            </button>
            <button
              type="button"
              className="feedback-btn feedback-btn--report"
              onClick={() => setReportOpen(true)}
              disabled={votingType !== null}
            >
              举报
            </button>
          </div>

          {/* 申请修改 & 屏蔽控制 */}
          <div className="detail-tools">
            <button
              type="button"
              className={lockText ? 'detail-tool-btn is-locked' : 'detail-tool-btn'}
              disabled={Boolean(lockText)}
              onClick={() => onRequestEdit(pin)}
            >
              {lockText ? `🔒 ${lockText}` : '✏ 申请修改'}
            </button>
            {!isSelfAuthor && (
              <>
                <button
                  type="button"
                  className={isPinBlocked ? 'detail-tool-btn is-active' : 'detail-tool-btn'}
                  onClick={() => onToggleBlockPin(pin)}
                >
                  {isPinBlocked ? '✓ 已屏蔽此点' : '🚫 屏蔽此点'}
                </button>
                <button
                  type="button"
                  className={isAuthorBlocked ? 'detail-tool-btn is-active' : 'detail-tool-btn'}
                  onClick={() => onToggleBlockAuthor(pin.author_id, pin.author_name)}
                >
                  {isAuthorBlocked ? '✓ 已屏蔽作者' : '屏蔽该作者'}
                </button>
              </>
            )}
          </div>

          <div className="detail-actions">
            <button type="button" className="btn-secondary" onClick={() => onFocusMap(pin)}>
              在地图上居中
            </button>
            <button type="button" className="btn-primary" onClick={() => onShare(pin)}>
              复制分享链接
            </button>
          </div>
        </div>
      </section>

      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={() => setLightboxImage(null)}
        />
      )}

      {reportOpen && (
        <ReportModal
          pinId={pin.id}
          guideText={pin.guide_text}
          onClose={() => setReportOpen(false)}
          onSubmitted={handleReportSubmitted}
        />
      )}
    </>
  )
}
