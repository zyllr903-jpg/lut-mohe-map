import { useState } from 'react'
import { ApiError, loginUser, registerUser, type UserInfo } from '../services/api'

interface AuthModalProps {
  onSuccess: (user: UserInfo) => void
  onClose: () => void
}

/** 5 秒极简“昵称 + 密码”无邮箱注册/登录弹窗。 */
export default function AuthModal({ onSuccess, onClose }: AuthModalProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanName = username.trim()
    if (cleanName.length < 2 || cleanName.length > 20) {
      setError('昵称长度需在 2~20 个字符之间')
      return
    }
    if (/\s/.test(cleanName)) {
      setError('昵称不能包含空格')
      return
    }
    if (mode === 'register' && password.length < 6) {
      setError('密码至少 6 位，请再多输几位')
      return
    }
    if (!password) {
      setError('请输入密码')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const res =
        mode === 'register'
          ? await registerUser(cleanName, password)
          : await loginUser(cleanName, password)
      onSuccess(res.user)
    } catch (err) {
      if (err instanceof ApiError && err.status === 408 && mode === 'register') {
        setError(
          '请求超时（可能是云端刚唤醒），请再点一次；若提示昵称已被使用，切到「已有账号登录」即可。',
        )
      } else {
        setError(err instanceof ApiError ? err.message : '网络异常，请稍后重试')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="登录或快速注册"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="modal-card">
        <div className="modal-card__head">
          <div>
            <h2 className="modal-card__title">5 秒登录即可标点</h2>
            <p className="modal-card__sub">免邮箱、免验证码，仅用于署名与防刷屏</p>
          </div>
          <button
            type="button"
            className="detail-sheet__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭弹窗"
          >
            ×
          </button>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'auth-tab is-active' : 'auth-tab'}
            onClick={() => {
              setMode('register')
              setError(null)
            }}
          >
            快速注册
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'auth-tab is-active' : 'auth-tab'}
            onClick={() => {
              setMode('login')
              setError(null)
            }}
          >
            已有账号登录
          </button>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <label className="field">
            <span className="field__label">昵称（2~20 字，全站唯一）</span>
            <input
              type="text"
              className="field__input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如：工大指路人"
              autoComplete="username"
              maxLength={20}
              required
              autoFocus
            />
          </label>

          <label className="field">
            <span className="field__label">
              密码{mode === 'register' ? '（至少 6 位，请记住以便下次登录）' : ''}
            </span>
            <input
              type="password"
              className="field__input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? '设置 6 位以上密码' : '输入登录密码'}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              maxLength={72}
              required
            />
          </label>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn-primary modal-submit" disabled={submitting}>
            {submitting
              ? mode === 'register'
                ? '正在注册…'
                : '正在登录…'
              : mode === 'register'
                ? '注册并开始选点'
                : '登录并开始选点'}
          </button>
        </form>
      </div>
    </div>
  )
}
