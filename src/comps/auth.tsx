import { useEffect, useState, type FormEvent } from 'react'
import { chatApi, messageOf, type ChatSession } from '../chat-api'
import { deviceId } from '../device'
import { useHCaptcha } from './hcaptcha'
import './auth.css'

type Mode = 'login' | 'register' | 'recover'

const COPY: Record<Mode, { title: string; text: string; submit: string }> = {
  login: { title: 'welcome back', text: 'sign in to chat and edit your profile', submit: 'sign in' },
  register: { title: 'join abstract', text: "pick a username, it's how people find you", submit: 'create account' },
  recover: { title: 'forgot your password?', text: 'use your recovery code to set a new one', submit: 'reset password' },
}

type AuthCardProps = { onSignedIn: (session: ChatSession) => void; note?: string }

function AuthCard({ onSignedIn, note }: AuthCardProps) {
  const [mode, setMode] = useState<Mode>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [captchaSiteKey, setCaptchaSiteKey] = useState<string | null>(null)
  const [captchaReady, setCaptchaReady] = useState(false)
  const { container: captchaContainer, getToken: getHCaptchaToken } = useHCaptcha(captchaSiteKey)

  useEffect(() => {
    chatApi.authConfig()
      .then(({ hcaptchaSiteKey }) => setCaptchaSiteKey(hcaptchaSiteKey))
      .catch(() => setCaptchaSiteKey(null))
      .finally(() => setCaptchaReady(true))
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    const password = String(form.get('password') ?? '')
    const code = String(form.get('code') ?? '')
    setBusy(true)
    setError('')
    try {
      const device = await deviceId().catch(() => '')
      const session =
        mode === 'login'
          ? await chatApi.login(name, password, captchaSiteKey ? await getHCaptchaToken() : '', device)
          : mode === 'register'
            ? await chatApi.register(name, password, captchaSiteKey ? await getHCaptchaToken() : '', device)
            : await chatApi.recover(name, code, password)
      onSignedIn(session)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (next: Mode) => {
    setMode(next)
    setError('')
  }

  return (
    <main className="auth">
      <form className="auth_card" onSubmit={submit}>
        <img className="auth_logo" src="/logo.png" alt="" />
        <h1 className="auth_title">{COPY[mode].title}</h1>
        <p className="auth_text">{mode === 'login' && note ? note : COPY[mode].text}</p>

        {mode !== 'recover' && (
          <div className="auth_tabs" data-mode={mode} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className="auth_tab"
              onClick={() => switchTo('login')}
            >
              sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className="auth_tab"
              onClick={() => switchTo('register')}
            >
              create account
            </button>
          </div>
        )}

        <label className="auth_field">
          username
          <input name="name" autoComplete="username" required minLength={3} maxLength={20} spellCheck={false} autoFocus />
        </label>

        {mode === 'recover' && (
          <label className="auth_field">
            recovery code
            <input
              name="code"
              required
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="one-time-code"
              spellCheck={false}
              className="auth_code"
            />
          </label>
        )}

        <label className="auth_field">
          {mode === 'recover' ? 'new password' : 'password'}
          <input
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'login' ? 1 : 8}
            maxLength={200}
          />
        </label>

        {mode === 'register' && (
          <p className="auth_hint">By creating an account, you agree to the <a href="/terms.html">Terms of Service</a>. Read our <a href="/privacy.html">Privacy Notice</a>. </p>
        )}
        {mode === 'register' && (
          <p className="auth_hint">3-20 letters, numbers, dots, dashes or underscores. passwords need 8+ characters.</p>
        )}
        {mode !== 'recover' && captchaReady && !captchaSiteKey && (
          <p className="auth_hint" role="status">Security verification is unavailable. Try again later.</p>
        )}
        {mode !== 'recover' && captchaSiteKey && <div ref={captchaContainer} className="auth_hcaptcha" />}
        {error && (
          <p className="auth_error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="auth_submit" disabled={busy}>
          {busy ? 'one sec…' : COPY[mode].submit}
        </button>

        {mode === 'login' && (
          <button type="button" className="auth_link" onClick={() => switchTo('recover')}>
            forgot password?
          </button>
        )}
        {mode === 'recover' && (
          <button type="button" className="auth_link" onClick={() => switchTo('login')}>
            back to sign in
          </button>
        )}
      </form>
    </main>
  )
}

export default AuthCard
