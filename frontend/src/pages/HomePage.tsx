import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AboutModal from '../components/AboutModal'
import AuthModal from '../components/AuthModal'
import BlockedPinsModal from '../components/BlockedPinsModal'
import CampusSwitcher from '../components/CampusSwitcher'
import CreatePinModal from '../components/CreatePinModal'
import EditPinModal from '../components/EditPinModal'
import LeaderboardModal from '../components/LeaderboardModal'
import MapFabs from '../components/MapFabs'
import MapView from '../components/MapView'
import NearbySheet from '../components/NearbySheet'
import PinDetailSheet from '../components/PinDetailSheet'
import SearchFilterBar from '../components/SearchFilterBar'
import Toast, { type ToastState } from '../components/Toast'
import { bundledConfig, type AppConfig, type CampusId } from '../data/campuses'
import {
  clearStoredToken,
  fetchConfig,
  fetchCurrentUser,
  fetchHealth,
  fetchPinById,
  fetchPins,
  getStoredToken,
  logoutUser,
  type MatchedAlias,
  type PinItem,
  type UserInfo,
} from '../services/api'
import {
  addBlockedAuthor,
  addBlockedPin,
  clearAllBlocked,
  readBlockedState,
  removeBlockedAuthor,
  removeBlockedPin,
  type BlockedState,
} from '../services/blocked'
import {
  detectCampus,
  isInBounds,
  LocateError,
  locateUser,
  matchLocalAliases,
  type UserPosition,
} from '../services/geo'

type ApiStatus = 'checking' | 'ok' | 'offline'

const CAMPUS_STORAGE_KEY = 'mohe.campus'

function readStoredCampus(): CampusId {
  try {
    const v = window.localStorage.getItem(CAMPUS_STORAGE_KEY)
    if (v === 'lgp' || v === 'pjp') return v
  } catch {
    /* 部分 WebView 禁用 localStorage */
  }
  return 'lgp'
}

function storeCampus(id: CampusId) {
  try {
    window.localStorage.setItem(CAMPUS_STORAGE_KEY, id)
  } catch {
    /* ignore */
  }
}

function readPinIdFromUrl(): number | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('pin')
    if (!raw) return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

function syncPinIdToUrl(pinId: number | null) {
  try {
    const url = new URL(window.location.href)
    if (pinId == null) url.searchParams.delete('pin')
    else url.searchParams.set('pin', String(pinId))
    window.history.replaceState(null, '', url.toString())
  } catch {
    /* ignore */
  }
}

const API_STATUS_LABEL: Record<ApiStatus, string> = {
  checking: '正在连接后端接口',
  ok: '后端接口已连通',
  offline: '后端接口未连通（使用内置配置）',
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* 微信 WebView / 非 HTTPS 下走降级方案 */
    }
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-9999px'
    textarea.style.left = '-9999px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

interface HomePageProps {
  onNavigate?: (path: string) => void
}

export default function HomePage({ onNavigate }: HomePageProps = {}) {
  const [config, setConfig] = useState<AppConfig>(bundledConfig)
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking')
  const [campusId, setCampusId] = useState<CampusId>(readStoredCampus)
  const [userPos, setUserPos] = useState<UserPosition | null>(null)
  const [locating, setLocating] = useState(false)
  const [focusUserToken, setFocusUserToken] = useState(0)
  const [aboutModalOpen, setAboutModalOpen] = useState(false)

  // 登录态（发布标点 / 申请修改需要）
  const [currentUser, setCurrentUser] = useState<UserInfo | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [pendingPickAfterAuth, setPendingPickAfterAuth] = useState(false)
  const [pendingEditPinAfterAuth, setPendingEditPinAfterAuth] = useState<PinItem | null>(null)

  // 排行榜、修改弹窗与本地屏蔽管理
  const [leaderboardOpen, setLeaderboardOpen] = useState(false)
  const [blockedModalOpen, setBlockedModalOpen] = useState(false)
  const [editingPin, setEditingPin] = useState<PinItem | null>(null)
  const [blocked, setBlocked] = useState<BlockedState>(readBlockedState)

  // 拖图十字准星选点 & 发布弹窗状态
  const [pickMode, setPickMode] = useState(false)
  const [pickCoords, setPickCoords] = useState<{ lat: number; lng: number }>({
    lat: bundledConfig.campuses.lgp.center[0],
    lng: bundledConfig.campuses.lgp.center[1],
  })
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [resetCampusCenterToken, setResetCampusCenterToken] = useState(0)

  // 搜索与分类筛选
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)

  // 标点列表状态
  const [pins, setPins] = useState<PinItem[]>([])
  const [pinsLoading, setPinsLoading] = useState(true)
  const [pinsError, setPinsError] = useState<string | null>(null)
  const [sortedBy, setSortedBy] = useState<'distance' | 'recent'>('recent')
  const [serverAliases, setServerAliases] = useState<MatchedAlias[]>([])
  const [reloadTick, setReloadTick] = useState(0)

  // 当前查看的标点详情与定位聚焦
  const [selectedPin, setSelectedPin] = useState<PinItem | null>(null)
  const [focusPin, setFocusPin] = useState<{ lat: number; lng: number; token: number } | null>(null)
  const focusPinSeq = useRef(0)

  const [toast, setToast] = useState<ToastState | null>(null)
  const toastSeq = useRef(0)

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    toastSeq.current += 1
    setToast({ id: toastSeq.current, message, tone })
  }, [])

  // 搜索词防抖
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 180)
    return () => window.clearTimeout(timer)
  }, [query])

  // 启动时检查接口连通性、配置与已保存登录态
  useEffect(() => {
    let cancelled = false
    Promise.allSettled([fetchConfig(), fetchHealth()]).then(([cfg, health]) => {
      if (cancelled) return
      if (cfg.status === 'fulfilled' && cfg.value?.campuses) setConfig(cfg.value)
      const ok =
        cfg.status === 'fulfilled' && health.status === 'fulfilled' && health.value.status === 'ok'
      setApiStatus(ok ? 'ok' : 'offline')
      if (!ok) showToast('后端接口暂未连通，已使用内置校区配置显示地图。', 'warn')
    })

    if (getStoredToken()) {
      fetchCurrentUser()
        .then((res) => {
          if (!cancelled) setCurrentUser(res.user)
        })
        .catch(() => {
          clearStoredToken()
        })
    }

    return () => {
      cancelled = true
    }
  }, [showToast])

  // 支持分享链接 ?pin=<id> 直达单个标点
  useEffect(() => {
    const initialPinId = readPinIdFromUrl()
    if (!initialPinId) return
    const ctrl = new AbortController()
    fetchPinById(initialPinId, null, ctrl.signal)
      .then((pin) => {
        setCampusId(pin.campus)
        storeCampus(pin.campus)
        setSelectedPin(pin)
        focusPinSeq.current += 1
        setFocusPin({ lat: pin.lat, lng: pin.lng, token: focusPinSeq.current })
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return
        syncPinIdToUrl(null)
        showToast('该分享指引点不存在或已被隐藏。', 'warn')
      })
    return () => ctrl.abort()
  }, [showToast])

  // 拉取当前校区的标点列表
  useEffect(() => {
    const ctrl = new AbortController()
    setPinsLoading(true)
    setPinsError(null)
    fetchPins(
      {
        campus: campusId,
        category: selectedCategory,
        q: debouncedQuery,
        lat: userPos?.lat ?? null,
        lng: userPos?.lng ?? null,
      },
      ctrl.signal,
    )
      .then((res) => {
        setPins(res.items)
        setSortedBy(res.sorted_by)
        setServerAliases(res.matched_aliases)
        setSelectedPin((curr) => {
          if (!curr) return null
          const updated = res.items.find((p) => p.id === curr.id)
          return updated ?? curr
        })
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return
        setPinsError('请确认后端服务已启动，稍后点击重试。')
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setPinsLoading(false)
      })
    return () => ctrl.abort()
  }, [campusId, selectedCategory, debouncedQuery, userPos, reloadTick])

  const campus = config.campuses[campusId] ?? config.campuses.lgp
  const pickInFence = useMemo(
    () => isInBounds(campus.bounds, pickCoords.lat, pickCoords.lng),
    [campus.bounds, pickCoords.lat, pickCoords.lng],
  )

  const switchCampus = useCallback((id: CampusId) => {
    setCampusId(id)
    storeCampus(id)
    setSelectedPin(null)
    syncPinIdToUrl(null)
  }, [])

  const handleSelectPin = useCallback((pin: PinItem) => {
    setSelectedPin(pin)
    syncPinIdToUrl(pin.id)
    focusPinSeq.current += 1
    setFocusPin({ lat: pin.lat, lng: pin.lng, token: focusPinSeq.current })
  }, [])

  const handleCloseDetail = useCallback(() => {
    setSelectedPin(null)
    syncPinIdToUrl(null)
  }, [])

  const handleFocusPin = useCallback((pin: PinItem) => {
    focusPinSeq.current += 1
    setFocusPin({ lat: pin.lat, lng: pin.lng, token: focusPinSeq.current })
  }, [])

  const handleSharePin = useCallback(
    async (pin: PinItem) => {
      const url = new URL(window.location.href)
      url.searchParams.set('pin', String(pin.id))
      const shareUrl = url.toString()
      const copied = await copyTextWithFallback(shareUrl)
      if (copied) {
        showToast('分享链接已复制，可直接发给同学打开直达该点位。')
      } else {
        showToast(`链接已更新到地址栏：?pin=${pin.id}，可直接复制当前网址分享。`)
      }
    },
    [showToast],
  )

  const handlePinUpdated = useCallback((updated: PinItem) => {
    setPins((prev) =>
      prev.map((p) => (p.id === updated.id ? { ...updated, distance_m: p.distance_m } : p)),
    )
    setSelectedPin((curr) =>
      curr && curr.id === updated.id ? { ...updated, distance_m: curr.distance_m } : curr,
    )
  }, [])

  const handlePinHidden = useCallback((pinId: number) => {
    setPins((prev) => prev.filter((p) => p.id !== pinId))
    setSelectedPin((curr) => (curr && curr.id === pinId ? null : curr))
    syncPinIdToUrl(null)
  }, [])

  const handleOpenAdmin = useCallback(() => {
    if (onNavigate) {
      onNavigate('/admin')
    } else {
      window.location.assign('/admin')
    }
  }, [onNavigate])

  const handleStartAddPin = useCallback(() => {
    setSelectedPin(null)
    syncPinIdToUrl(null)
    if (!currentUser) {
      setPendingPickAfterAuth(true)
      setAuthModalOpen(true)
      return
    }
    setPickMode(true)
  }, [currentUser])

  const handleAuthSuccess = useCallback(
    (user: UserInfo) => {
      setCurrentUser(user)
      setAuthModalOpen(false)
      if (pendingEditPinAfterAuth) {
        const target = pendingEditPinAfterAuth
        setPendingEditPinAfterAuth(null)
        setEditingPin(target)
        showToast(`欢迎 ${user.username}，现在可以提交修改内容了。`)
        return
      }
      showToast(`欢迎 ${user.username}，拖动地图对准要标记的位置即可！`)
      if (pendingPickAfterAuth) {
        setPendingPickAfterAuth(false)
        setPickMode(true)
      }
    },
    [pendingPickAfterAuth, pendingEditPinAfterAuth, showToast],
  )

  const handleRequestEditPin = useCallback(
    (pin: PinItem) => {
      if (!currentUser) {
        setPendingEditPinAfterAuth(pin)
        setPendingPickAfterAuth(false)
        setAuthModalOpen(true)
        showToast('请先登录或快速注册昵称，再提交修改内容。')
        return
      }
      setEditingPin(pin)
    },
    [currentUser, showToast],
  )

  const handleRevisionCreated = useCallback(
    (updated: PinItem) => {
      setEditingPin(null)
      handlePinUpdated(updated)
      showToast('修改已发布！详情页现已同时展示原版与修改版（7 天内不可再次修改）。')
    },
    [handlePinUpdated, showToast],
  )

  const handleToggleBlockPin = useCallback(
    (pin: PinItem) => {
      const exists = blocked.pins.some((p) => p.id === pin.id)
      if (exists) {
        setBlocked((prev) => removeBlockedPin(prev, pin.id))
        showToast('已取消屏蔽，该标记点已恢复显示。')
      } else {
        setBlocked((prev) => addBlockedPin(prev, pin))
        setSelectedPin((curr) => (curr && curr.id === pin.id ? null : curr))
        syncPinIdToUrl(null)
        showToast('已屏蔽此标记点，可在左下角「已屏蔽」中随时查看或恢复。')
      }
    },
    [blocked.pins, showToast],
  )

  const handleToggleBlockAuthor = useCallback(
    (authorId: number, authorName: string) => {
      const exists = blocked.authors.some((a) => a.author_id === authorId)
      if (exists) {
        setBlocked((prev) => removeBlockedAuthor(prev, authorId))
        showToast(`已取消屏蔽「${authorName}」，其标记点已恢复显示。`)
      } else {
        setBlocked((prev) => addBlockedAuthor(prev, authorId, authorName))
        setSelectedPin((curr) => (curr && curr.author_id === authorId ? null : curr))
        syncPinIdToUrl(null)
        showToast(`已屏蔽「${authorName}」的全部标记点，可在「已屏蔽」中恢复。`)
      }
    },
    [blocked.authors, showToast],
  )

  const handleUnblockPinById = useCallback(
    (pinId: number) => {
      setBlocked((prev) => removeBlockedPin(prev, pinId))
      showToast('已取消屏蔽，该标记点已恢复显示。')
    },
    [showToast],
  )

  const handleUnblockAuthorById = useCallback(
    (authorId: number) => {
      setBlocked((prev) => removeBlockedAuthor(prev, authorId))
      showToast('已取消屏蔽该作者。')
    },
    [showToast],
  )

  const handleClearAllBlocked = useCallback(() => {
    setBlocked(clearAllBlocked())
    showToast('已恢复显示所有曾屏蔽的标记点与作者。')
  }, [showToast])

  const handleInspectBlockedPin = useCallback(
    async (pinId: number) => {
      setBlockedModalOpen(false)
      const localFound = pins.find((p) => p.id === pinId)
      if (localFound) {
        handleSelectPin(localFound)
        return
      }
      try {
        const fetched = await fetchPinById(
          pinId,
          userPos ? { lat: userPos.lat, lng: userPos.lng } : null,
        )
        if (fetched.campus !== campusId) {
          setCampusId(fetched.campus)
          storeCampus(fetched.campus)
        }
        handleSelectPin(fetched)
      } catch {
        showToast('该标点可能已被管理员删除或隐藏。', 'warn')
      }
    },
    [pins, userPos, campusId, handleSelectPin, showToast],
  )

  const handleLogout = useCallback(async () => {
    await logoutUser()
    setCurrentUser(null)
    setPickMode(false)
    setCreateModalOpen(false)
    showToast('已退出登录。')
  }, [showToast])

  const handleCenterChange = useCallback((lat: number, lng: number) => {
    setPickCoords({ lat, lng })
  }, [])

  const handleConfirmPickLocation = useCallback(() => {
    if (!pickInFence) {
      showToast(`请将准星拖回${campus.name}蓝色虚线框内后再确认。`, 'warn')
      return
    }
    setCreateModalOpen(true)
  }, [pickInFence, campus.name, showToast])

  const handlePinCreated = useCallback(
    (newPin: PinItem) => {
      setCreateModalOpen(false)
      setPickMode(false)
      // 清空可能屏蔽新点的筛选条件，确保立即在地图与“离我最近”列表回显
      setQuery('')
      setDebouncedQuery('')
      setSelectedCategory(null)
      setPins((prev) => [newPin, ...prev.filter((p) => p.id !== newPin.id)])
      setSelectedPin(newPin)
      syncPinIdToUrl(newPin.id)
      focusPinSeq.current += 1
      setFocusPin({ lat: newPin.lat, lng: newPin.lng, token: focusPinSeq.current })
      setReloadTick((t) => t + 1)
      showToast('发布成功！新指引点已实时显示在地图与附近列表中。')
    },
    [showToast],
  )

  const handleAuthExpired = useCallback(() => {
    clearStoredToken()
    setCurrentUser(null)
    setCreateModalOpen(false)
    setPendingPickAfterAuth(true)
    setAuthModalOpen(true)
    showToast('登录已失效，请重新登录后继续发布。', 'warn')
  }, [showToast])

  const handleLocate = useCallback(async () => {
    if (locating) return
    setLocating(true)
    try {
      const pos = await locateUser()
      setUserPos(pos)
      const inCampus = detectCampus(config, pos.lat, pos.lng)
      if (inCampus && inCampus !== campusId) {
        switchCampus(inCampus)
        showToast(`检测到你在${config.campuses[inCampus].name}，已自动切换并按距离排序。`)
      } else if (!inCampus) {
        showToast('你当前不在两校区范围内。若位置有偏差，可点顶部切换校区后拖动地图查看。', 'warn')
      } else {
        showToast('已更新定位，下方指引点已按离你距离由近到远排序。')
      }
      setFocusUserToken((t) => t + 1)
    } catch (err) {
      const msg =
        err instanceof LocateError ? err.message : '定位失败，请手动切换校区并拖动地图查找。'
      showToast(msg, 'warn')
    } finally {
      setLocating(false)
    }
  }, [locating, config, campusId, switchCampus, showToast])

  const handleTileError = useCallback(() => {
    showToast('部分地图瓦片加载失败，可能是网络较慢，请稍后重试。', 'warn')
  }, [showToast])

  const handleClearFilter = useCallback(() => {
    setQuery('')
    setDebouncedQuery('')
    setSelectedCategory(null)
  }, [])

  const blockedPinIds = useMemo(() => new Set(blocked.pins.map((p) => p.id)), [blocked.pins])
  const blockedAuthorIds = useMemo(
    () => new Set(blocked.authors.map((a) => a.author_id)),
    [blocked.authors],
  )
  const blockedTotal = blocked.pins.length + blocked.authors.length

  const visiblePins = useMemo(
    () => pins.filter((p) => !blockedPinIds.has(p.id) && !blockedAuthorIds.has(p.author_id)),
    [pins, blockedPinIds, blockedAuthorIds],
  )

  const matchedAliases = useMemo(() => {
    if (!query.trim()) return []
    const local = matchLocalAliases(config, campusId, query)
    return local.length > 0 ? local : serverAliases
  }, [config, campusId, query, serverAliases])

  const selectedCategoryObj = useMemo(() => {
    if (!selectedPin) return undefined
    return config.categories.find((c) => c.id === selectedPin.category)
  }, [config.categories, selectedPin])

  const hasActiveFilter = Boolean(query.trim() || selectedCategory)

  return (
    <div className="app">
      <MapView
        campus={campus}
        categories={config.categories}
        pins={visiblePins}
        selectedPinId={selectedPin?.id ?? null}
        focusPin={focusPin}
        userPos={userPos}
        focusUserToken={focusUserToken}
        pickMode={pickMode}
        resetCampusCenterToken={resetCampusCenterToken}
        onCenterChange={handleCenterChange}
        onSelectPin={handleSelectPin}
        onTileError={handleTileError}
      />

      <header className="topbar">
        <div className="topbar__row">
          <button
            type="button"
            className="brand brand--btn"
            title={`${API_STATUS_LABEL[apiStatus]} · 点击查看关于与社区公约`}
            aria-label="关于兰理磨合地图与社区公约"
            onClick={() => setAboutModalOpen(true)}
          >
            <span className={`status-dot status-dot--${apiStatus}`} aria-hidden="true" />
            <span className="brand__name">磨合地图</span>
            <span className="brand__info-badge" aria-hidden="true">
              公约
            </span>
            <span className="visually-hidden">{API_STATUS_LABEL[apiStatus]}</span>
          </button>
          <CampusSwitcher config={config} value={campusId} onChange={switchCampus} />
        </div>

        {!pickMode && (
          <SearchFilterBar
            query={query}
            onQueryChange={setQuery}
            categories={config.categories}
            selectedCategory={selectedCategory}
            onCategoryChange={setSelectedCategory}
            matchedAliases={matchedAliases}
          />
        )}
      </header>

      <Toast toast={toast} onDismiss={() => setToast(null)} />

      {/* 拖图十字准星选点覆层 */}
      {pickMode && (
        <>
          <div className="crosshair" aria-hidden="true">
            <div className={pickInFence ? 'crosshair__pin is-valid' : 'crosshair__pin is-invalid'}>
              <svg viewBox="0 0 36 44" width="36" height="44">
                <path
                  d="M18 2C9.7 2 3 8.7 3 17c0 11 15 24 15 24s15-13 15-24C33 8.7 26.3 2 18 2z"
                  fill="currentColor"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                />
                <circle cx="18" cy="16.5" r="5.5" fill="#ffffff" />
              </svg>
            </div>
            <div className="crosshair__target" />
          </div>

          <section className="pick-panel" aria-label="拖动地图选点">
            <div className="pick-panel__status-row">
              <span className={pickInFence ? 'fence-badge is-valid' : 'fence-badge is-invalid'}>
                {pickInFence
                  ? `✓ 位于${campus.name}围栏内`
                  : `⚠ 超出${campus.name}围栏，请拖回蓝色虚线框内`}
              </span>
              {!pickInFence && (
                <button
                  type="button"
                  className="pick-panel__reset"
                  onClick={() => setResetCampusCenterToken((t) => t + 1)}
                >
                  回到校区中心
                </button>
              )}
            </div>

            <div className="pick-panel__meta">
              <span>
                拖动地图微调准星 · {pickCoords.lat.toFixed(5)}, {pickCoords.lng.toFixed(5)}
              </span>
              {currentUser && (
                <span className="pick-panel__user">
                  {currentUser.username} ·{' '}
                  <button type="button" className="link-btn" onClick={handleLogout}>
                    退出
                  </button>
                </span>
              )}
            </div>

            <div className="pick-panel__actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setPickMode(false)
                  setCreateModalOpen(false)
                }}
              >
                取消选点
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!pickInFence}
                onClick={handleConfirmPickLocation}
              >
                确认此位置，去填指引
              </button>
            </div>
          </section>
        </>
      )}

      {/* 常规浏览模式控件 */}
      {!pickMode && !selectedPin && (
        <>
          <div className="fab-stack-left">
            <button
              type="button"
              className="fab fab--pill"
              onClick={() => setLeaderboardOpen(true)}
              aria-label="查看标点与点赞排行榜"
            >
              <span aria-hidden="true">🏆</span>
              <span>排行</span>
            </button>
            <button
              type="button"
              className="fab fab--pill"
              onClick={() => setBlockedModalOpen(true)}
              aria-label="查看已屏蔽的标记点"
            >
              <span aria-hidden="true">🚫</span>
              <span>已屏蔽</span>
              {blockedTotal > 0 && <span className="fab-pill-badge">{blockedTotal}</span>}
            </button>
            <button
              type="button"
              className="add-pin-fab"
              onClick={handleStartAddPin}
              aria-label="发布一个新指引点"
            >
              <span className="add-pin-fab__plus" aria-hidden="true">
                +
              </span>
              <span>标一个点</span>
            </button>
          </div>
          <MapFabs locating={locating} onLocate={handleLocate} arUrl={config.ar_panorama_url} />
        </>
      )}

      {!pickMode &&
        (selectedPin ? (
          <PinDetailSheet
            pin={selectedPin}
            campus={config.campuses[selectedPin.campus] ?? campus}
            categories={config.categories}
            category={selectedCategoryObj}
            currentUser={currentUser}
            isPinBlocked={blockedPinIds.has(selectedPin.id)}
            isAuthorBlocked={blockedAuthorIds.has(selectedPin.author_id)}
            onClose={handleCloseDetail}
            onFocusMap={handleFocusPin}
            onShare={handleSharePin}
            onRequestEdit={handleRequestEditPin}
            onToggleBlockPin={handleToggleBlockPin}
            onToggleBlockAuthor={handleToggleBlockAuthor}
            onPinUpdated={handlePinUpdated}
            onPinHidden={handlePinHidden}
            onToast={showToast}
          />
        ) : (
          <NearbySheet
            campus={campus}
            categories={config.categories}
            pins={visiblePins}
            loading={pinsLoading}
            error={pinsError}
            sortedBy={sortedBy}
            hasActiveFilter={hasActiveFilter}
            selectedPinId={null}
            onSelectPin={handleSelectPin}
            onClearFilter={handleClearFilter}
            onRetry={() => setReloadTick((t) => t + 1)}
          />
        ))}

      {aboutModalOpen && (
        <AboutModal
          onClose={() => setAboutModalOpen(false)}
          onOpenAdmin={handleOpenAdmin}
        />
      )}

      {authModalOpen && (
        <AuthModal
          onSuccess={handleAuthSuccess}
          onClose={() => {
            setAuthModalOpen(false)
            setPendingPickAfterAuth(false)
            setPendingEditPinAfterAuth(null)
          }}
        />
      )}

      {createModalOpen && currentUser && (
        <CreatePinModal
          campus={campus}
          coords={pickCoords}
          categories={config.categories}
          currentUser={currentUser}
          onRepick={() => setCreateModalOpen(false)}
          onClose={() => {
            setCreateModalOpen(false)
            setPickMode(false)
          }}
          onCreated={handlePinCreated}
          onAuthExpired={handleAuthExpired}
        />
      )}

      {editingPin && currentUser && (
        <EditPinModal
          pin={editingPin}
          campus={config.campuses[editingPin.campus] ?? campus}
          categories={config.categories}
          currentUser={currentUser}
          onClose={() => setEditingPin(null)}
          onUpdated={handleRevisionCreated}
          onAuthExpired={() => {
            const target = editingPin
            setEditingPin(null)
            clearStoredToken()
            setCurrentUser(null)
            setPendingEditPinAfterAuth(target)
            setAuthModalOpen(true)
            showToast('登录已失效，请重新登录后继续提交修改。', 'warn')
          }}
        />
      )}

      {leaderboardOpen && (
        <LeaderboardModal
          currentUser={currentUser}
          blockedAuthorIds={blockedAuthorIds}
          onToggleBlockAuthor={handleToggleBlockAuthor}
          onClose={() => setLeaderboardOpen(false)}
        />
      )}

      {blockedModalOpen && (
        <BlockedPinsModal
          config={config}
          blocked={blocked}
          onUnblockPin={handleUnblockPinById}
          onUnblockAuthor={handleUnblockAuthorById}
          onClearAll={handleClearAllBlocked}
          onInspectPin={handleInspectBlockedPin}
          onClose={() => setBlockedModalOpen(false)}
        />
      )}
    </div>
  )
}
