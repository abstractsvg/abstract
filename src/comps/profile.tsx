import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  bannerOf,
  chatApi,
  displayName,
  MAX_AVATAR,
  messageOf,
  type ChatProfile,
  type ChatSession,
  type ProfileChanges,
} from '../chat-api'
import AuthCard from './auth'
import Avatar from './avatar'
import { CheckIcon, CopyIcon } from './icons'
import './profile.css'

const BANNERS = ['#7f2630', '#7c3a12', '#6b5b16', '#1f5f3a', '#155e63', '#1e3a8a', '#4c1d95', '#701a75', '#3f3f46']
const LATER_KEY = 'abstract:recovery-later'
const LATER_MS = 7 * 86_400_000
const MAX_DISPLAY = 32
const MAX_BIO = 190

type Draft = { display: string; name: string; bio: string; banner: string | null }

const draftOf = (profile: ChatProfile): Draft => ({
  display: profile.display ?? '',
  name: profile.name,
  bio: profile.bio,
  banner: profile.banner,
})

const joinedOn = (at: number) => new Date(at).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })

function postponedRecovery() {
  try {
    return Date.now() - Number(localStorage.getItem(LATER_KEY) ?? 0) < LATER_MS
  } catch {
    return false
  }
}

function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }

  const download = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([`abstract recovery code\n\n${code}\n`], { type: 'text/plain' }))
    link.download = 'abstract-recovery-code.txt'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div className="profile-code">
      <code className="profile-code_value">{code}</code>
      <p className="profile-code_text">
        Keep this somewhere safe. It only works once, and this is the only time you'll see it.
      </p>
      <div className="profile-code_actions">
        <button type="button" className="profile-button profile-button--ghost" onClick={copy}>
          {copied ? <CheckIcon className="profile-button_icon" /> : <CopyIcon className="profile-button_icon" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="profile-button profile-button--ghost" onClick={download}>
          Download
        </button>
        <button type="button" className="profile-button profile-button--primary" onClick={onDone}>
          I saved it
        </button>
      </div>
    </div>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const current = String(form.get('current') ?? '')
    const next = String(form.get('next') ?? '')
    if (next !== String(form.get('confirm') ?? '')) {
      setError("the new passwords don't match")
      return
    }
    setBusy(true)
    setError('')
    try {
      await chatApi.changePassword(current, next)
      onDone()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="profile-password" onSubmit={submit}>
      <input className="profile-input" name="current" type="password" placeholder="Current password" autoComplete="current-password" required />
      <input className="profile-input" name="next" type="password" placeholder="New password" autoComplete="new-password" minLength={8} maxLength={200} required />
      <input className="profile-input" name="confirm" type="password" placeholder="Confirm new password" autoComplete="new-password" minLength={8} maxLength={200} required />
      {error && (
        <p className="profile-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="profile-button profile-button--primary" disabled={busy}>
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  )
}

type EditorProps = {
  session: ChatSession
  onChange: (session: ChatSession) => void
  onSignedOut: () => void
}

function ProfileEditor({ session, onChange, onSignedOut }: EditorProps) {
  const { profile } = session
  const [draft, setDraft] = useState(() => draftOf(profile))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [code, setCode] = useState<string | null>(null)
  const [later, setLater] = useState(postponedRecovery)
  const [changingPassword, setChangingPassword] = useState(false)
  const [notice, setNotice] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const saved = draftOf(profile)
  const changes: ProfileChanges = {}
  if (draft.display.trim() !== saved.display) changes.display = draft.display
  if (draft.name.trim() !== saved.name) changes.name = draft.name
  if (draft.bio.trim() !== saved.bio) changes.bio = draft.bio
  if (draft.banner !== saved.banner) changes.banner = draft.banner
  const dirty = Object.keys(changes).length > 0
  const preview = { ...profile, display: draft.display.trim() || null, name: draft.name.trim() || profile.name, banner: draft.banner }

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const update = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }))
    setError('')
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const next = await chatApi.updateProfile(changes)
      onChange(next)
      setDraft(draftOf(next.profile))
      setNotice('Profile saved')
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setSaving(false)
    }
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    setPhotoError('')
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      setPhotoError('Use a PNG, JPEG, WebP or GIF.')
      return
    }
    if (file.size > MAX_AVATAR) {
      setPhotoError('That file is over 2 MB.')
      return
    }
    setPhotoBusy(true)
    try {
      onChange(await chatApi.uploadAvatar(file))
    } catch (reason) {
      setPhotoError(messageOf(reason))
    } finally {
      setPhotoBusy(false)
    }
  }

  const removePhoto = async () => {
    setPhotoBusy(true)
    setPhotoError('')
    try {
      onChange(await chatApi.removeAvatar())
    } catch (reason) {
      setPhotoError(messageOf(reason))
    } finally {
      setPhotoBusy(false)
    }
  }

  const makeCode = async () => {
    try {
      setCode((await chatApi.recoveryCode()).code)
    } catch (reason) {
      setNotice(messageOf(reason))
    }
  }

  const finishCode = () => {
    setCode(null)
    onChange({ ...session, recovery: true })
    setNotice('Recovery code saved')
  }

  const postpone = () => {
    try {
      localStorage.setItem(LATER_KEY, String(Date.now()))
    } catch {}
    setLater(true)
  }

  const signOut = async () => {
    await chatApi.logout().catch(() => {})
    onSignedOut()
  }

  return (
    <main className="profile">
      <div className="profile_column">
        {!session.recovery && !later && (
          <section className="profile-card profile-recovery">
            <div className="profile-recovery_text">
              <h2 className="profile-recovery_title">Save a recovery code</h2>
              <p className="profile-recovery_note">If you forget your password, it's how you get back into your account.</p>
            </div>
            {code === null ? (
              <div className="profile-recovery_actions">
                <button type="button" className="profile-button profile-button--primary" onClick={() => void makeCode()}>
                  Get my code
                </button>
                <button type="button" className="profile-button profile-button--ghost" onClick={postpone}>
                  Not now
                </button>
              </div>
            ) : (
              <RecoveryCode code={code} onDone={finishCode} />
            )}
          </section>
        )}

        <section className="profile-card profile-hero">
          <div className="profile-hero_banner" style={{ background: bannerOf(preview) } as CSSProperties} />
          <div className="profile-hero_body">
            <Avatar user={preview} size="xl" className="profile-hero_avatar" />
            <div className="profile-hero_text">
              <h1 className="profile-hero_name">{displayName(preview)}</h1>
              <p className="profile-hero_meta">
                @{preview.name} · Joined {joinedOn(profile.joined)}
              </p>
              {draft.bio.trim() && <p className="profile-hero_bio">{draft.bio.trim()}</p>}
            </div>
          </div>
        </section>

        <section className="profile-card profile-section">
          <h2 className="profile-section_label">Profile</h2>

          <div className="profile-row">
            <div className="profile-row_text">
              <h3 className="profile-row_title">Photo</h3>
              <p className="profile-row_note">PNG, JPEG, WebP or an animated GIF up to 2 MB.</p>
              {photoError && <p className="profile-error">{photoError}</p>}
            </div>
            <div className="profile-row_control profile-row_control--end">
              {profile.avatar && (
                <button
                  type="button"
                  className="profile-button profile-button--ghost"
                  onClick={() => void removePhoto()}
                  disabled={photoBusy}
                >
                  Remove
                </button>
              )}
              <button
                type="button"
                className="profile-button profile-button--primary"
                onClick={() => fileRef.current?.click()}
                disabled={photoBusy}
              >
                {photoBusy ? 'Uploading…' : profile.avatar ? 'Change photo' : 'Upload photo'}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={(event) => {
                  void upload(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </div>
          </div>

          <label className="profile-row">
            <span className="profile-row_text">
              <span className="profile-row_title">Display name</span>
              <span className="profile-row_note">Shown instead of your username in Chat.</span>
            </span>
            <input
              className="profile-input"
              value={draft.display}
              maxLength={MAX_DISPLAY}
              placeholder="Add a display name"
              onChange={(event) => update({ display: event.target.value })}
            />
          </label>

          <label className="profile-row">
            <span className="profile-row_text">
              <span className="profile-row_title">Username</span>
              <span className="profile-row_note">3-20 letters, numbers, dots, dashes or underscores. You sign in with this.</span>
            </span>
            <input
              className="profile-input"
              value={draft.name}
              maxLength={20}
              spellCheck={false}
              autoComplete="username"
              onChange={(event) => update({ name: event.target.value })}
            />
          </label>

          <label className="profile-row">
            <span className="profile-row_text">
              <span className="profile-row_title">Bio</span>
              <span className="profile-row_note">A line or two about yourself, on your profile card.</span>
            </span>
            <span className="profile-bio">
              <textarea
                className="profile-input profile-input--area"
                value={draft.bio}
                maxLength={MAX_BIO}
                rows={3}
                placeholder="Say something about yourself"
                onChange={(event) => update({ bio: event.target.value })}
              />
              <span className="profile-bio_count">
                {draft.bio.length}/{MAX_BIO}
              </span>
            </span>
          </label>

          <div className="profile-row">
            <div className="profile-row_text">
              <h3 className="profile-row_title">Banner color</h3>
              <p className="profile-row_note">The strip behind your photo on your profile card.</p>
            </div>
            <div className="profile-swatches" role="radiogroup" aria-label="Banner color">
              <button
                type="button"
                role="radio"
                aria-checked={draft.banner === null}
                aria-label="Automatic"
                title="Automatic"
                className="profile-swatch profile-swatch--auto"
                style={{ background: bannerOf({ name: profile.name, banner: null }) }}
                onClick={() => update({ banner: null })}
              />
              {BANNERS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={draft.banner === color}
                  aria-label={color}
                  className="profile-swatch"
                  style={{ background: color }}
                  onClick={() => update({ banner: color })}
                />
              ))}
              <label className="profile-swatch profile-swatch--custom" title="Pick any color">
                <input
                  type="color"
                  value={draft.banner ?? '#7f2630'}
                  onChange={(event) => update({ banner: event.target.value })}
                  aria-label="Custom banner color"
                />
              </label>
            </div>
          </div>
        </section>

        <section className="profile-card profile-section">
          <h2 className="profile-section_label">Account</h2>

          <div className="profile-row profile-row--stack">
            <div className="profile-row_text">
              <h3 className="profile-row_title">Password</h3>
              <p className="profile-row_note">Changing it signs you out everywhere else.</p>
            </div>
            {changingPassword ? (
              <PasswordForm
                onDone={() => {
                  setChangingPassword(false)
                  setNotice('Password changed')
                }}
              />
            ) : (
              <div className="profile-row_control profile-row_control--end">
                <button type="button" className="profile-button profile-button--ghost" onClick={() => setChangingPassword(true)}>
                  Change password
                </button>
              </div>
            )}
          </div>

          <div className="profile-row profile-row--stack">
            <div className="profile-row_text">
              <h3 className="profile-row_title">Recovery code</h3>
              <p className="profile-row_note">
                {session.recovery ? 'You have a code saved. Making a new one replaces it.' : "You don't have one yet."}
              </p>
            </div>
            {code !== null && (session.recovery || later) ? (
              <RecoveryCode code={code} onDone={finishCode} />
            ) : (
              <div className="profile-row_control profile-row_control--end">
                <button type="button" className="profile-button profile-button--ghost" onClick={() => void makeCode()}>
                  {session.recovery ? 'Make a new code' : 'Get my code'}
                </button>
              </div>
            )}
          </div>

          <div className="profile-row">
            <div className="profile-row_text">
              <h3 className="profile-row_title">Sign out</h3>
              <p className="profile-row_note">Signed in as @{profile.name}.</p>
            </div>
            <div className="profile-row_control profile-row_control--end">
              <button type="button" className="profile-button profile-button--danger" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </section>
      </div>

      {dirty && (
        <div className="profile-savebar" role="region" aria-label="Unsaved changes">
          <span className={`profile-savebar_text ${error ? 'profile-savebar_text--error' : ''}`}>
            {error || 'You have unsaved changes'}
          </span>
          <button type="button" className="profile-button profile-button--ghost" onClick={() => setDraft(saved)} disabled={saving}>
            Reset
          </button>
          <button type="button" className="profile-button profile-button--primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      )}

      {notice && !dirty && (
        <div className="profile-toast" role="status">
          <CheckIcon className="profile-toast_icon" />
          {notice}
        </div>
      )}
    </main>
  )
}

function Profile() {
  const [session, setSession] = useState<ChatSession | null | undefined>(undefined)

  useEffect(() => {
    chatApi.me().then(
      ({ profile, recovery }) => setSession(profile ? { profile, recovery } : null),
      () => setSession(null),
    )
  }, [])

  if (session === undefined) {
    return (
      <main className="auth">
        <img className="auth_logo auth_logo--waiting" src="/logo.png" alt="loading profile" />
      </main>
    )
  }
  if (!session) return <AuthCard onSignedIn={setSession} />
  return (
    <ProfileEditor key={session.profile.id} session={session} onChange={setSession} onSignedOut={() => setSession(null)} />
  )
}

export default Profile
