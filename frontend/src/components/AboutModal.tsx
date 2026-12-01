interface AboutModalProps {
  onClose: () => void
  onOpenAdmin: () => void
}

/** 轻量“关于与社区公约”弹窗（文案源自 提示语和线上推广.txt）。 */
export default function AboutModal({ onClose, onOpenAdmin }: AboutModalProps) {
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="关于与社区公约"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">关于兰理磨合地图</h2>
            <p className="modal-card__sub">兰工坪 · 彭家坪两校区轻量级众包微观指路</p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            aria-label="关闭关于弹窗"
          >
            ×
          </button>
        </div>

        <div className="modal-form modal-form--scroll">
          <div className="about-block">
            <h3 className="about-block__title">众包免责与社区公约</h3>
            <p className="about-block__text">
              “兰理磨合地图”由兰理工在校生与校友共同维护，旨在分享两校区实用指路细节。所有点位信息仅供参考，若遇校园改造或调整，请以现场实际情况为准。为保持地图干净好用，请勿发布商业广告、虚假指引或泄露他人隐私的内容。如发现地点搬迁、关闭或信息有误，欢迎随手点击“已失效”或举报，一起帮后来的同学少走弯路。
            </p>
          </div>

          <ul className="posting-tips" aria-label="使用与风控说明">
            <li>浏览、搜索、点“有用 / 已失效”免登录；发布标点仅需自定义昵称与密码（免邮箱）。</li>
            <li>同一标点累计 3 次“已失效”自动标灰提示；累计 2 次举报自动临时隐藏等待核查。</li>
            <li>所有实拍图均在浏览器本地压缩为 WebP 并自动清除 EXIF 定位隐私。</li>
          </ul>

          <div className="about-footer">
            <button type="button" className="btn-primary modal-submit" onClick={onClose}>
              我知道了
            </button>
            <button
              type="button"
              className="about-admin-link"
              onClick={() => {
                onClose()
                onOpenAdmin()
              }}
            >
              管理员审核入口 →
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
