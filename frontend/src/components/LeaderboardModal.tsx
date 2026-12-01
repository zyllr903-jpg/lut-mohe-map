import { useEffect, useState } from 'react'
import {
  fetchLeaderboard,
  type LeaderboardEntry,
  type LeaderboardSort,
  type UserInfo,
} from '../services/api'

interface LeaderboardModalProps {
  currentUser: UserInfo | null
  blockedAuthorIds: Set<number>
  onToggleBlockAuthor: (authorId: number, authorName: string) => void
  onClose: () => void
}

export default function LeaderboardModal({
  currentUser,
  blockedAuthorIds,
  onToggleBlockAuthor,
  onClose,
}: LeaderboardModalProps) {
  const [sort, setSort] = useState<LeaderboardSort>('helpful')
  const [items, setItems] = useState<LeaderboardEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)
    fetchLeaderboard(sort, ctrl.signal)
      .then((res) => {
        setItems(res.items)
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return
        setError('排行榜加载失败，请稍后重试。')
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [sort])

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="校园贡献与监督排行榜"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card modal-card--tall">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">🏆 标点排行榜</h2>
            <p className="modal-card__sub">鼓励热心指路，也欢迎公众监督低质灌水标点</p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            aria-label="关闭排行榜"
          >
            ×
          </button>
        </div>

        <div className="lb-tabs" role="tablist" aria-label="排序维度">
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'helpful'}
            className={sort === 'helpful' ? 'lb-tab is-active' : 'lb-tab'}
            onClick={() => setSort('helpful')}
          >
            👍 按获赞数排行
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'pins'}
            className={sort === 'pins' ? 'lb-tab is-active' : 'lb-tab'}
            onClick={() => setSort('pins')}
          >
            📍 按标点数排行
          </button>
        </div>

        <div className="modal-form modal-form--scroll lb-body">
          {loading && (
            <div className="sheet-state">
              <span className="spinner" aria-hidden="true" />
              <p className="sheet-state__text">正在统计排行数据…</p>
            </div>
          )}

          {!loading && error && (
            <div className="sheet-state">
              <p className="sheet-state__text">{error}</p>
            </div>
          )}

          {!loading && !error && items.length === 0 && (
            <div className="empty-state">
              <div className="empty-state__icon" aria-hidden="true">
                🏆
              </div>
              <p className="empty-state__title">暂无上榜记录</p>
              <p className="empty-state__desc">发布第一个校园指引点，立刻登上榜首！</p>
            </div>
          )}

          {!loading && !error && items.length > 0 && (
            <ul className="lb-list">
              {items.map((item) => {
                const isSelf = currentUser?.id === item.user_id
                const isBlocked = blockedAuthorIds.has(item.user_id)
                const rankCls =
                  item.rank === 1
                    ? 'lb-rank is-gold'
                    : item.rank === 2
                      ? 'lb-rank is-silver'
                      : item.rank === 3
                        ? 'lb-rank is-bronze'
                        : 'lb-rank'
                const hasWarnStats = item.outdated_count > 0 || item.hidden_count > 0

                return (
                  <li key={item.user_id} className="lb-item">
                    <span className={rankCls}>{item.rank}</span>
                    <div className="lb-item__main">
                      <div className="lb-item__name-row">
                        <span className="lb-item__name">{item.username}</span>
                        {isSelf && <span className="tag tag--floor">我</span>}
                        {item.revision_count > 0 && (
                          <span className="tag tag--rev">补改 {item.revision_count}</span>
                        )}
                      </div>
                      <div className="lb-item__stats">
                        <span className={sort === 'pins' ? 'lb-stat is-primary' : 'lb-stat'}>
                          📍 标点 {item.pin_count}
                        </span>
                        <span className={sort === 'helpful' ? 'lb-stat is-primary' : 'lb-stat'}>
                          👍 获赞 {item.helpful_count}
                        </span>
                        {hasWarnStats && (
                          <span className="lb-stat is-warn">
                            ⚠ 失效 {item.outdated_count}
                            {item.hidden_count > 0 ? ` · 被隐藏 ${item.hidden_count}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    {!isSelf && (
                      <button
                        type="button"
                        className={isBlocked ? 'lb-block-btn is-blocked' : 'lb-block-btn'}
                        onClick={() => onToggleBlockAuthor(item.user_id, item.username)}
                      >
                        {isBlocked ? '已屏蔽' : '屏蔽TA'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
