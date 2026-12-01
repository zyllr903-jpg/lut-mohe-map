import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ImageLightbox from '../components/ImageLightbox'
import Toast, { type ToastState } from '../components/Toast'
import { bundledConfig, type AppConfig } from '../data/campuses'
import {
  ApiError,
  clearStoredAdminToken,
  deleteAdminPin,
  fetchAdminPins,
  fetchConfig,
  getStoredAdminToken,
  getStoredToken,
  patchAdminPin,
  setStoredAdminToken,
  type AdminCounts,
  type AdminFilter,
  type AdminPinItem,
} from '../services/api'
import { formatShortDate } from '../services/geo'

interface AdminPageProps {
  onNavigate?: (path: string) => void
}

const FILTER_TABS: Array<{ id: AdminFilter; label: string }> = [
  { id: 'reported', label: '被举报' },
  { id: 'outdated', label: '已失效' },
  { id: 'recent', label: '最新发布' },
]

const STATUS_BADGE: Record<AdminPinItem['status'], { label: string; cls: string }> = {
  published: { label: '正常展示', cls: 'admin-status--published' },
  outdated: { label: '已标灰失效', cls: 'admin-status--outdated' },
  hidden: { label: '已临时隐藏', cls: 'admin-status--hidden' },
}

export default function AdminPage({ onNavigate }: AdminPageProps = {}) {
  const [config, setConfig] = useState<AppConfig>(bundledConfig)
  const [adminToken, setAdminToken] = useState<string | null>(() => getStoredAdminToken())
  const [authed, setAuthed] = useState(false)
  const [checkingAutoAuth, setCheckingAutoAuth] = useState(true)

  const [passwordInput, setPasswordInput] = useState('')
  const [loginSubmitting, setLoginSubmitting] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)

  const [filter, setFilter] = useState<AdminFilter>('reported')
  const [pins, setPins] = useState<AdminPinItem[]>([])
  const [counts, setCounts] = useState<AdminCounts>({ reported: 0, outdated: 0, recent: 0 })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyPinId, setBusyPinId] = useState<number | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [lightboxPin, setLightboxPin] = useState<AdminPinItem | null>(null)

  const [toast, setToast] = useState<ToastState | null>(null)
  const toastSeq = useRef(0)

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    toastSeq.current += 1
    setToast({ id: toastSeq.current, message, tone })
  }, [])

  useEffect(() => {
    fetchConfig()
      .then((cfg) => {
        if (cfg?.campuses) setConfig(cfg)
      })
      .catch(() => {
        /* 使用内置配置 */
      })
  }, [])

  const loadPins = useCallback(
    async (targetFilter: AdminFilter, tokenOverride?: string | null) => {
      setLoading(true)
      setLoadError(null)
      try {
        const res = await fetchAdminPins(targetFilter, tokenOverride ?? adminToken)
        setPins(res.items)
        setCounts(res.counts)
        setAuthed(true)
        return true
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearStoredAdminToken()
          setAdminToken(null)
          setAuthed(false)
          setLoginError(err.message)
          return false
        }
        setLoadError(err instanceof ApiError ? err.message : '加载审核列表失败，请重试')
        return false
      } finally {
        setLoading(false)
      }
    },
    [adminToken],
  )

  // 进入页面时若已有 sessionStorage 令牌或管理员 JWT，自动尝试进入
  useEffect(() => {
    let active = true
    const storedToken = getStoredAdminToken()
    const hasJwt = Boolean(getStoredToken())
    if (!storedToken && !hasJwt) {
      setCheckingAutoAuth(false)
      return
    }
    fetchAdminPins('reported', storedToken)
      .then((res) => {
        if (!active) return
        setPins(res.items)
        setCounts(res.counts)
        setAuthed(true)
      })
      .catch(() => {
        if (!active) return
        clearStoredAdminToken()
        setAdminToken(null)
        setAuthed(false)
      })
      .finally(() => {
        if (active) setCheckingAutoAuth(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const pwd = passwordInput.trim()
    if (!pwd) {
      setLoginError('请输入管理员密码')
      return
    }
    setLoginSubmitting(true)
    setLoginError(null)
    try {
      const res = await fetchAdminPins(filter, pwd)
      setStoredAdminToken(pwd)
      setAdminToken(pwd)
      setPasswordInput('')
      setPins(res.items)
      setCounts(res.counts)
      setAuthed(true)
      showToast('管理员验证通过，已进入审核瀑布流。')
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : '验证失败，请检查后端服务是否已启动')
    } finally {
      setLoginSubmitting(false)
    }
  }

  const handleSwitchFilter = (next: AdminFilter) => {
    setFilter(next)
    setConfirmDeleteId(null)
    void loadPins(next)
  }

  const handleExitAdmin = () => {
    clearStoredAdminToken()
    setAdminToken(null)
    setAuthed(false)
    setPins([])
    setLoginError(null)
    showToast('已退出审核后台。')
  }

  const handleBackHome = () => {
    if (onNavigate) onNavigate('/')
    else window.location.assign('/')
  }

  const handleRestore = async (pin: AdminPinItem) => {
    if (busyPinId !== null) return
    setBusyPinId(pin.id)
    setConfirmDeleteId(null)
    try {
      const res = await patchAdminPin(
        pin.id,
        { status: 'published', reset_outdated: true, resolve_reports: true },
        adminToken,
      )
      setCounts(res.counts)
      setPins((prev) => {
        if (filter === 'reported' || filter === 'outdated') {
          return prev.filter((item) => item.id !== pin.id)
        }
        return prev.map((item) => (item.id === pin.id ? res.pin : item))
      })
      showToast(`已恢复点位 #${pin.id} 并重置失效计数与待审举报。`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '操作失败，请重试。', 'warn')
    } finally {
      setBusyPinId(null)
    }
  }

  const handleHide = async (pin: AdminPinItem) => {
    if (busyPinId !== null) return
    setBusyPinId(pin.id)
    setConfirmDeleteId(null)
    try {
      const res = await patchAdminPin(pin.id, { status: 'hidden' }, adminToken)
      setCounts(res.counts)
      setPins((prev) => prev.map((item) => (item.id === pin.id ? res.pin : item)))
      showToast(`已临时隐藏点位 #${pin.id}，前台地图将不再显示。`, 'warn')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '隐藏失败，请重试。', 'warn')
    } finally {
      setBusyPinId(null)
    }
  }

  const handleDelete = async (pin: AdminPinItem) => {
    if (busyPinId !== null) return
    setBusyPinId(pin.id)
    try {
      const res = await deleteAdminPin(pin.id, adminToken)
      setCounts(res.counts)
      setPins((prev) => prev.filter((item) => item.id !== pin.id))
      setConfirmDeleteId(null)
      showToast(`已彻底删除点位 #${pin.id} 及对应图片文件。`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '删除失败，请重试。', 'warn')
    } finally {
      setBusyPinId(null)
    }
  }

  const catMap = useMemo(() => {
    const map = new Map(config.categories.map((c) => [c.id, c]))
    return map
  }, [config.categories])

  if (checkingAutoAuth) {
    return (
      <div className="admin-page admin-page--center">
        <div className="admin-login-card">
          <div className="sheet-state">
            <span className="spinner" aria-hidden="true" />
            <p className="sheet-state__text">正在验证管理员状态…</p>
          </div>
        </div>
      </div>
    )
  }

  if (!authed) {
    return (
      <div className="admin-page admin-page--center">
        <Toast toast={toast} onDismiss={() => setToast(null)} />
        <main className="admin-login-card">
          <div className="admin-login-card__head">
            <span className="admin-badge">ADMIN</span>
            <h1>兰理磨合地图 · 审核后台</h1>
            <p>输入管理员密码即可进入瀑布流审核页（处理被举报、已失效与最新标点）。</p>
          </div>

          <form className="admin-login-form" onSubmit={handleLoginSubmit}>
            <label className="field">
              <span className="field__label">管理员密码</span>
              <input
                type="password"
                className="field__input"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="请输入 MOHE_ADMIN_PASSWORD"
                autoComplete="current-password"
                autoFocus
                required
              />
            </label>

            {loginError && (
              <div className="form-error" role="alert">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              className="btn-primary modal-submit"
              disabled={loginSubmitting}
            >
              {loginSubmitting ? '正在验证…' : '验证并进入后台'}
            </button>
          </form>

          <div className="admin-login-card__foot">
            <button type="button" className="link-btn" onClick={handleBackHome}>
              ← 返回地图首页
            </button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="admin-page">
      <Toast toast={toast} onDismiss={() => setToast(null)} />

      <header className="admin-header">
        <div className="admin-header__inner">
          <div className="admin-header__top">
            <div className="admin-header__title-wrap">
              <span className="admin-badge">ADMIN</span>
              <h1 className="admin-header__title">兰理磨合地图 · 瀑布流审核</h1>
            </div>
            <div className="admin-header__actions">
              <button type="button" className="admin-top-btn" onClick={handleBackHome}>
                返回地图
              </button>
              <button
                type="button"
                className="admin-top-btn"
                onClick={() => void loadPins(filter)}
                disabled={loading}
              >
                刷新
              </button>
              <button
                type="button"
                className="admin-top-btn admin-top-btn--danger"
                onClick={handleExitAdmin}
              >
                退出
              </button>
            </div>
          </div>

          <nav className="admin-tabs" role="tablist" aria-label="审核筛选">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? 'admin-tab is-active' : 'admin-tab'}
                  onClick={() => handleSwitchFilter(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="admin-tab__count">{counts[tab.id]}</span>
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      <main className="admin-main">
        {loading && (
          <div className="admin-state-box">
            <span className="spinner" aria-hidden="true" />
            <p>正在加载审核列表…</p>
          </div>
        )}

        {!loading && loadError && (
          <div className="admin-state-box">
            <p className="sheet-state__title">加载失败</p>
            <p className="sheet-state__text">{loadError}</p>
            <button type="button" className="btn-soft" onClick={() => void loadPins(filter)}>
              重试
            </button>
          </div>
        )}

        {!loading && !loadError && pins.length === 0 && (
          <div className="admin-state-box">
            <div className="empty-state__icon" aria-hidden="true">
              ✅
            </div>
            <p className="empty-state__title">当前分组暂无待处理标点</p>
            <p className="empty-state__desc">
              {filter === 'reported'
                ? '目前没有待处理的举报或自动隐藏点位。'
                : filter === 'outdated'
                  ? '目前没有被标记为已失效的指引点。'
                  : '还没有已发布的指引点。'}
            </p>
          </div>
        )}

        {!loading && !loadError && pins.length > 0 && (
          <div className="admin-masonry" aria-label="标点图片瀑布流">
            {pins.map((pin) => {
              const cat = catMap.get(pin.category)
              const campusName = config.campuses[pin.campus]?.short_name ?? pin.campus
              const statusInfo = STATUS_BADGE[pin.status]
              const isBusy = busyPinId === pin.id
              const needsRestore =
                pin.status !== 'published' || pin.outdated_count > 0 || pin.open_report_count > 0

              return (
                <article key={pin.id} className={`admin-card admin-card--${pin.status}`}>
                  <button
                    type="button"
                    className="admin-card__photo"
                    onClick={() => {
                      if (pin.image_url) setLightboxPin(pin)
                    }}
                    disabled={!pin.image_url}
                    aria-label={pin.image_url ? `放大查看点位 #${pin.id} 原图` : `点位 #${pin.id} 无实拍图`}
                  >
                    {pin.image_url ? (
                      <img src={pin.image_url} alt={pin.guide_text} loading="lazy" />
                    ) : (
                      <div className="admin-card__nophoto">📝 纯文字指引（无实拍图）</div>
                    )}
                    <span className={`admin-status ${statusInfo.cls}`}>{statusInfo.label}</span>
                    <span className="admin-card__id">#{pin.id}</span>
                  </button>

                  <div className="admin-card__body">
                    <div className="admin-card__tags">
                      <span
                        className="tag tag--cat"
                        style={{ backgroundColor: cat?.color ?? '#2563eb' }}
                      >
                        {cat?.label ?? pin.category}
                      </span>
                      <span className="tag tag--floor">{campusName}</span>
                      {pin.floor_hint && <span className="tag tag--floor">{pin.floor_hint}</span>}
                      {pin.is_temporary && <span className="tag tag--temp">临时通知</span>}
                    </div>

                    <p className="admin-card__guide">{pin.guide_text}</p>

                    <div className="admin-card__stats">
                      <span>👍 {pin.helpful_count}</span>
                      <span>⚠ 失效 {pin.outdated_count}</span>
                      <span>🚩 待审举报 {pin.open_report_count}</span>
                    </div>

                    {pin.open_reports.length > 0 && (
                      <div className="admin-report-box" aria-label="举报原因摘要">
                        <div className="admin-report-box__head">
                          举报原因：{pin.report_reason_labels.join(' / ')}
                        </div>
                        <ul className="admin-report-box__list">
                          {pin.open_reports.map((rep) => (
                            <li key={rep.id}>
                              <strong>[{rep.reason_label}]</strong>{' '}
                              {rep.detail ? rep.detail : '未填写补充说明'}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="admin-card__meta">
                      <span>发布者：{pin.author_name}</span>
                      <span>·</span>
                      <span>{formatShortDate(pin.created_at)}</span>
                      <span>·</span>
                      <span>
                        {pin.lat.toFixed(4)}, {pin.lng.toFixed(4)}
                      </span>
                    </div>

                    <div className="admin-card__actions">
                      {needsRestore && (
                        <button
                          type="button"
                          className="admin-act admin-act--restore"
                          disabled={isBusy}
                          onClick={() => void handleRestore(pin)}
                        >
                          恢复正常（重置失效）
                        </button>
                      )}

                      {pin.status !== 'hidden' && (
                        <button
                          type="button"
                          className="admin-act admin-act--hide"
                          disabled={isBusy}
                          onClick={() => void handleHide(pin)}
                        >
                          临时隐藏
                        </button>
                      )}

                      {confirmDeleteId === pin.id ? (
                        <div className="admin-confirm-row">
                          <button
                            type="button"
                            className="admin-act admin-act--delete-confirm"
                            disabled={isBusy}
                            onClick={() => void handleDelete(pin)}
                          >
                            {isBusy ? '删除中…' : '确认彻底删除'}
                          </button>
                          <button
                            type="button"
                            className="admin-act admin-act--cancel"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="admin-act admin-act--delete"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(pin.id)}
                        >
                          彻底删除
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>

      {lightboxPin && (
        <ImageLightbox
          src={lightboxPin.image_url}
          alt={lightboxPin.guide_text}
          onClose={() => setLightboxPin(null)}
        />
      )}
    </div>
  )
}
