interface MapFabsProps {
  locating: boolean
  onLocate: () => void
  arUrl: string
}

function LocateIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" fill="currentColor" />
      <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12 1.5v3.5M12 19v3.5M1.5 12H5M19 12h3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function PanoramaIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        d="M3 7.5c6-2 12-2 18 0v9c-6-2-12-2-18 0z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M6.5 14l3-3.2 2.2 2.2 1.6-1.5 3.2 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export default function MapFabs({ locating, onLocate, arUrl }: MapFabsProps) {
  return (
    <div className="fab-stack">
      <a className="fab fab--pill" href={arUrl} target="_blank" rel="noopener noreferrer" aria-label="打开 720yun AR 全景（外部链接）">
        <PanoramaIcon />
        <span>AR 全景</span>
      </a>
      <button
        type="button"
        className={locating ? 'fab is-loading' : 'fab'}
        onClick={onLocate}
        disabled={locating}
        aria-label={locating ? '正在定位' : '定位到我'}
        title="定位到我"
      >
        {locating ? <span className="spinner" aria-hidden="true" /> : <LocateIcon />}
      </button>
    </div>
  )
}
