import type { AppConfig } from '../data/campuses'
import type { BlockedState } from '../services/blocked'
import { formatShortDate } from '../services/geo'

interface BlockedPinsModalProps {
  config: AppConfig
  blocked: BlockedState
  onUnblockPin: (pinId: number) => void
  onUnblockAuthor: (authorId: number) => void
  onClearAll: () => void
  onInspectPin: (pinId: number) => void
  onClose: () => void
}

export default function BlockedPinsModal({
  config,
  blocked,
  onUnblockPin,
  onUnblockAuthor,
  onClearAll,
  onInspectPin,
  onClose,
}: BlockedPinsModalProps) {
  const totalCount = blocked.pins.length + blocked.authors.length
  const catMap = new Map(config.categories.map((c) => [c.id, c]))

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="我已屏蔽的标记点管理"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card modal-card--tall">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">🚫 已屏蔽管理</h2>
            <p className="modal-card__sub">
              屏蔽仅保存在本机浏览器，不影响其他同学，可随时查看或恢复
            </p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            aria-label="关闭已屏蔽列表"
          >
            ×
          </button>
        </div>

        <div className="modal-form modal-form--scroll blocked-body">
          {totalCount === 0 ? (
            <div className="empty-state">
              <div className="empty-state__icon" aria-hidden="true">
                ✨
              </div>
              <p className="empty-state__title">还没有屏蔽任何标点</p>
              <p className="empty-state__desc">
                点开任意标点详情后，可选择「屏蔽此点」或「屏蔽该作者」，屏蔽后的点位会收纳在这里。
              </p>
            </div>
          ) : (
            <>
              <div className="blocked-toolbar">
                <span>
                  共屏蔽 {blocked.pins.length} 个标点、{blocked.authors.length} 位作者
                </span>
                <button type="button" className="link-btn" onClick={onClearAll}>
                  全部恢复显示
                </button>
              </div>

              {blocked.pins.length > 0 && (
                <section className="blocked-section">
                  <h3 className="blocked-section__title">已屏蔽的标记点（{blocked.pins.length}）</h3>
                  <ul className="blocked-list">
                    {blocked.pins.map((item) => {
                      const cat = catMap.get(item.category)
                      const campusShort = config.campuses[item.campus]?.short_name ?? item.campus
                      return (
                        <li key={item.id} className="blocked-card">
                          <div className="blocked-card__head">
                            <span
                              className="tag tag--cat"
                              style={{ backgroundColor: cat?.color ?? '#2563eb' }}
                            >
                              {cat?.label ?? item.category}
                            </span>
                            <span className="tag tag--floor">{campusShort}</span>
                            {item.floor_hint && <span className="tag tag--floor">{item.floor_hint}</span>}
                          </div>
                          <p className="blocked-card__guide">{item.guide_text}</p>
                          <div className="blocked-card__foot">
                            <span className="blocked-card__meta">
                              作者：{item.author_name} · 屏蔽于 {formatShortDate(item.blocked_at)}
                            </span>
                            <div className="blocked-card__ops">
                              <button
                                type="button"
                                className="blocked-op-btn"
                                onClick={() => onInspectPin(item.id)}
                              >
                                查看
                              </button>
                              <button
                                type="button"
                                className="blocked-op-btn is-restore"
                                onClick={() => onUnblockPin(item.id)}
                              >
                                取消屏蔽
                              </button>
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )}

              {blocked.authors.length > 0 && (
                <section className="blocked-section">
                  <h3 className="blocked-section__title">
                    已屏蔽的作者（{blocked.authors.length}）
                  </h3>
                  <ul className="blocked-list">
                    {blocked.authors.map((a) => (
                      <li key={a.author_id} className="blocked-author-row">
                        <div>
                          <div className="blocked-author-row__name">{a.author_name}</div>
                          <div className="blocked-card__meta">
                            已隐藏该用户的所有标点 · {formatShortDate(a.blocked_at)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="blocked-op-btn is-restore"
                          onClick={() => onUnblockAuthor(a.author_id)}
                        >
                          取消屏蔽
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
