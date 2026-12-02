import { useEffect, useMemo, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MarkerClusterGroup } from 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import type { Campus, Category } from '../data/campuses'
import { resolveApiUrl, type PinItem } from '../services/api'
import type { UserPosition } from '../services/geo'

interface MapViewProps {
  campus: Campus
  categories: Category[]
  pins: PinItem[]
  selectedPinId: number | null
  focusPin: { lat: number; lng: number; token: number } | null
  userPos: UserPosition | null
  /** 每次递增时把地图飞到用户位置 */
  focusUserToken: number
  /** 是否处于拖图十字准星选点模式 */
  pickMode: boolean
  /** 每次递增时把地图居中到当前校区中心 */
  resetCampusCenterToken: number
  onCenterChange?: (lat: number, lng: number) => void
  onSelectPin: (pin: PinItem) => void
  onTileError?: () => void
}

// 默认走同域后端瓦片缓存转发，解决国内手机不翻墙直连 tile.openstreetmap.org 超时问题
const OSM_TILE_URL = resolveApiUrl('/api/tiles/{z}/{x}/{y}.png')
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者'
const LANZHOU_TILE_BOUNDS: L.LatLngBoundsExpression = [
  [35.98, 103.65],
  [36.12, 103.88],
]

// 预留顶部搜索筛选栏与底部抽屉的遮挡区域
const FIT_PADDING_TOP_LEFT: L.PointTuple = [16, 152]
const FIT_PADDING_BOTTOM_RIGHT: L.PointTuple = [16, 118]

function createPinIcon(color: string, dimmed: boolean, selected: boolean): L.DivIcon {
  const size = selected ? 34 : 28
  const fill = dimmed ? '#94a3b8' : color
  const ring = selected ? ' is-selected' : ''
  const dim = dimmed ? ' is-dimmed' : ''
  return L.divIcon({
    className: `pin-marker${ring}${dim}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 2],
    html: `<svg viewBox="0 0 32 36" width="${size}" height="${size}" aria-hidden="true">
      <path d="M16 2C8.8 2 3 7.8 3 15c0 9.4 13 19 13 19s13-9.6 13-19C29 7.8 23.2 2 16 2z" fill="${fill}" stroke="#ffffff" stroke-width="2.5"/>
      <circle cx="16" cy="14.5" r="4.8" fill="#ffffff"/>
    </svg>`,
  })
}

export default function MapView({
  campus,
  categories,
  pins,
  selectedPinId,
  focusPin,
  userPos,
  focusUserToken,
  pickMode,
  resetCampusCenterToken,
  onCenterChange,
  onSelectPin,
  onTileError,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const fenceRef = useRef<L.Rectangle | null>(null)
  const clusterRef = useRef<MarkerClusterGroup | null>(null)
  const userLayerRef = useRef<L.LayerGroup | null>(null)
  const tileErrorRef = useRef(onTileError)
  const selectPinRef = useRef(onSelectPin)
  const centerChangeRef = useRef(onCenterChange)
  const pickModeRef = useRef(pickMode)
  tileErrorRef.current = onTileError
  selectPinRef.current = onSelectPin
  centerChangeRef.current = onCenterChange
  pickModeRef.current = pickMode

  const categoryColorMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of categories) m.set(c.id, c.color)
    return m
  }, [categories])

  // 初始化地图（仅一次）
  useEffect(() => {
    if (!containerRef.current) return
    const map = L.map(containerRef.current, {
      zoomControl: false,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      minZoom: 12,
      maxZoom: 19,
      maxBounds: LANZHOU_TILE_BOUNDS,
      maxBoundsViscosity: 0.7,
      center: campus.center,
      zoom: campus.default_zoom,
    })
    map.attributionControl.setPrefix(
      '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>',
    )

    let reported = false
    L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      bounds: LANZHOU_TILE_BOUNDS,
      attribution: OSM_ATTRIBUTION,
    })
      .on('tileerror', () => {
        if (!reported) {
          reported = true
          tileErrorRef.current?.()
        }
      })
      .addTo(map)

    const cluster = new MarkerClusterGroup({
      maxClusterRadius: 46,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      iconCreateFunction: (c) => {
        const count = c.getChildCount()
        const cls = count >= 10 ? 'mohe-cluster mohe-cluster--lg' : 'mohe-cluster'
        return L.divIcon({
          html: `<div><span>${count}</span></div>`,
          className: cls,
          iconSize: L.point(38, 38),
        })
      },
    })
    map.addLayer(cluster as unknown as L.Layer)
    clusterRef.current = cluster

    userLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    const emitCenter = () => {
      if (!pickModeRef.current) return
      const c = map.getCenter()
      centerChangeRef.current?.(c.lat, c.lng)
    }
    map.on('move', emitCenter)
    map.on('moveend', emitCenter)

    const onResize = () => map.invalidateSize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      map.off('move', emitCenter)
      map.off('moveend', emitCenter)
      map.remove()
      mapRef.current = null
      fenceRef.current = null
      clusterRef.current = null
      userLayerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 校区切换：重绘淡色虚线围栏并定位视野
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const { south, west, north, east } = campus.bounds
    const bounds = L.latLngBounds([south, west], [north, east])

    fenceRef.current?.remove()
    fenceRef.current = L.rectangle(bounds, {
      color: '#2563eb',
      weight: pickModeRef.current ? 2.4 : 1.8,
      opacity: pickModeRef.current ? 0.78 : 0.45,
      dashArray: '6 8',
      fillColor: '#3b82f6',
      fillOpacity: pickModeRef.current ? 0.05 : 0.03,
      interactive: false,
    }).addTo(map)

    map.fitBounds(bounds, {
      paddingTopLeft: FIT_PADDING_TOP_LEFT,
      paddingBottomRight: FIT_PADDING_BOTTOM_RIGHT,
      maxZoom: campus.default_zoom,
      animate: false,
    })

    if (pickModeRef.current) {
      const c = map.getCenter()
      centerChangeRef.current?.(c.lat, c.lng)
    }
  }, [campus])

  // 选点模式切换时突出显示围栏并立即同步当前中心坐标
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    fenceRef.current?.setStyle({
      weight: pickMode ? 2.4 : 1.8,
      opacity: pickMode ? 0.78 : 0.45,
      fillOpacity: pickMode ? 0.05 : 0.03,
    })
    if (pickMode) {
      const c = map.getCenter()
      centerChangeRef.current?.(c.lat, c.lng)
    }
  }, [pickMode])

  // 回到当前校区中心（选点超出围栏时的一键复位）
  useEffect(() => {
    const map = mapRef.current
    if (!map || resetCampusCenterToken === 0) return
    map.flyTo(campus.center, Math.max(map.getZoom(), campus.default_zoom), { duration: 0.55 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetCampusCenterToken])

  // 渲染标点聚合图层
  useEffect(() => {
    const cluster = clusterRef.current
    if (!cluster) return
    cluster.clearLayers()

    const markers: L.Marker[] = pins.map((pin) => {
      const color = categoryColorMap.get(pin.category) ?? '#2563eb'
      const dimmed = pin.status === 'outdated' || pin.is_maybe_expired
      const selected = pin.id === selectedPinId
      const marker = L.marker([pin.lat, pin.lng], {
        icon: createPinIcon(color, dimmed, selected),
        zIndexOffset: selected ? 600 : 0,
        title: pin.guide_text,
      })
      marker.on('click', () => {
        if (!pickModeRef.current) selectPinRef.current(pin)
      })
      return marker
    })

    if (markers.length > 0) {
      cluster.addLayers(markers)
    }
  }, [pins, selectedPinId, categoryColorMap])

  // 飞到选中的标点
  useEffect(() => {
    const map = mapRef.current
    if (!map || !focusPin) return
    map.flyTo([focusPin.lat, focusPin.lng], Math.max(map.getZoom(), 17.5), { duration: 0.65 })
  }, [focusPin])

  // 用户位置图层
  useEffect(() => {
    const layer = userLayerRef.current
    if (!layer) return
    layer.clearLayers()
    if (!userPos) return
    const latlng: L.LatLngTuple = [userPos.lat, userPos.lng]
    L.circle(latlng, {
      radius: Math.min(userPos.accuracy, 500),
      color: '#2563eb',
      weight: 1,
      opacity: 0.4,
      fillColor: '#3b82f6',
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(layer)
    L.circleMarker(latlng, {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#2563eb',
      fillOpacity: 1,
    })
      .bindTooltip('我的位置', { direction: 'top', offset: [0, -8] })
      .addTo(layer)
  }, [userPos])

  // 定位成功后飞到用户位置
  useEffect(() => {
    const map = mapRef.current
    if (!map || !userPos || focusUserToken === 0) return
    map.flyTo([userPos.lat, userPos.lng], Math.max(map.getZoom(), 17), { duration: 0.8 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusUserToken])

  return <div ref={containerRef} className="map" role="application" aria-label={`${campus.name}地图`} />
}
