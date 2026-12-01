import { useMemo, useState } from 'react'
import type { Campus, Category } from '../data/campuses'
import type { PinItem } from '../services/api'
import { formatDistance } from '../services/geo'

interface NearbySheetProps {
  campus: Campus
  categories: Category[]
  pins: PinItem[]
  loading: boolean
  error: string | null
  sortedBy: 'distance' | 'recent'
  hasActiveFilter: boolean
  selectedPinId: number | null
  onSelectPin: (pin: PinItem) => void
  onClearFilter: () => void
  onRetry: () => void
}

/** 底部“离我最近的指引点”折叠卡片流抽屉。 */
export default function NearbySheet({
  campus,
  categories,
  pins,
  loading,
  error,
  sortedBy,
  hasActiveFilter,
  selectedPinId,
  onSelectPin,
  onClearFilter,
  onRetry,
}: NearbySheetProps) {
  const [open, setOpen] = useState(false)

  const catMap = useMemo(() => {
    const m = new Map<string, Category>()
    for (const c of categories) m.set(c.id, c)
    return m
  }, [categories])

  const subtitle = useMemo(() => {
    if (loading) return `${campus.name} · 正在加载指引点…`
    if (error) return `${campus.name} · 加载失败`
    const countText = `共 ${pins.length} 条指引`
    const sortText = sortedBy === 'distance' ? '按距离由近到远' : '定位后可按距离排序'
    return `${campus.name} · ${countText} · ${sortText}`
  }, [campus.name, loading, error, pins.length, sortedBy])

  return (
    <section className={open ? 'sheet is-open' : 'sheet'} aria-label="离我最近的指引点">
      <button
        type="button"
        className="sheet__header"
        aria-expanded={open}
        aria-controls="nearby-sheet-body"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sheet__grabber" aria-hidden="true" />
        <span className="sheet__title-row">
          <span className="sheet__title">
            {sortedBy === 'distance' ? '离我最近的指引点' : '附近指引点'}
            {!loading && !error && <span className="sheet__count">{pins.length}</span>}
          </span>
          <span className="sheet__chevron" aria-hidden="true">
            ▴
          </span>
        </span>
        <span className="sheet__subtitle">{subtitle}</span>
      </button>

      <div id="nearby-sheet-body" className="sheet__body" hidden={!open}>
        {loading && (
          <div className="sheet-state">
            <span className="spinner" aria-hidden="true" />
            <p className="sheet-state__text">正在加载附近指引…</p>
          </div>
        )}

        {!loading && error && (
          <div className="sheet-state">
            <p className="sheet-state__title">获取指引点失败</p>
            <p className="sheet-state__text">{error}</p>
            <button type="button" className="btn-soft" onClick={onRetry}>
              重试加载
            </button>
          </div>
        )}

        {!loading && !error && pins.length === 0 && (
          <div className="empty-state">
            <div className="empty-state__icon" aria-hidden="true">
              🧭
            </div>
            <p className="empty-state__title">
              {hasActiveFilter ? '没有找到匹配的指引点' : '这里还没有指引点'}
            </p>
            <p className="empty-state__desc">
              {hasActiveFilter
                ? '可以换个楼名俗称再搜，或清除当前分类/关键词筛选。'
                : '点击左下角「+ 标一个点」，就能分享楼门入口、卫生间或校车实拍指引。'}
            </p>
            {hasActiveFilter && (
              <button type="button" className="btn-soft" onClick={onClearFilter}>
                清除筛选
              </button>
            )}
          </div>
        )}

        {!loading && !error && pins.length > 0 && (
          <ul className="pin-list">
            {pins.map((pin) => {
              const rev = pin.latest_revision ?? null
              const displayCatId = rev?.category ?? pin.category
              const displayFloor = rev?.floor_hint ?? pin.floor_hint
              const displayGuide = rev?.guide_text ?? pin.guide_text
              const displayThumb = rev?.thumb_url || pin.thumb_url
              const cat = catMap.get(displayCatId)
              const dist = formatDistance(pin.distance_m)
              const dimmed = pin.status === 'outdated' || pin.is_maybe_expired
              const active = pin.id === selectedPinId
              return (
                <li key={pin.id}>
                  <button
                    type="button"
                    className={`pin-card${dimmed ? ' is-dimmed' : ''}${active ? ' is-active' : ''}`}
                    onClick={() => onSelectPin(pin)}
                  >
                    <div className="pin-card__thumb">
                      {displayThumb ? (
                        <img src={displayThumb} alt="" loading="lazy" />
                      ) : (
                        <div
                          className="pin-card__thumb-text"
                          style={{ borderColor: cat?.color ?? '#2563eb' }}
                        >
                          <span
                            className="pin-card__thumb-dot"
                            style={{ backgroundColor: cat?.color ?? '#2563eb' }}
                            aria-hidden="true"
                          />
                          <span>纯文字</span>
                        </div>
                      )}
                    </div>
                    <div className="pin-card__content">
                      <div className="pin-card__tags">
                        <span
                          className="tag tag--cat"
                          style={{ backgroundColor: cat?.color ?? '#2563eb' }}
                        >
                          {cat?.label ?? displayCatId}
                        </span>
                        {displayFloor && <span className="tag tag--floor">{displayFloor}</span>}
                        {rev && <span className="tag tag--rev">已修改</span>}
                        {pin.status === 'outdated' && (
                          <span className="tag tag--warn">可能已失效</span>
                        )}
                        {pin.status !== 'outdated' && pin.is_maybe_expired && (
                          <span className="tag tag--warn">可能过期</span>
                        )}
                        {pin.is_temporary && !pin.is_maybe_expired && (
                          <span className="tag tag--temp">临时通知</span>
                        )}
                        {dist && <span className="pin-card__dist">{dist}</span>}
                      </div>
                      <p className="pin-card__guide">{displayGuide}</p>
                      <div className="pin-card__meta">
                        <span>👍 {pin.helpful_count}</span>
                        <span>·</span>
                        <span>{pin.author_name}</span>
                      </div>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
