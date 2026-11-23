import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { adminAi, type AiAdminOverview } from '../admin-api'

const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
const errText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

function Panel({ title, subtext, children }: { title: string; subtext?: string; children: ReactNode }) {
  return (
    <section className="settings__card admin-ops__panel">
      <div className="admin-ops__panel-head">
        <div>
          <h2 className="settings__card-header">{title}</h2>
          {subtext && <p className="admin-ops__subtext">{subtext}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function LimitField({ value, onSave }: { value: number; onSave: (limit: number) => Promise<unknown> }) {
  const [draft, setDraft] = useState(String(value))
  const [busy, setBusy] = useState(false)
  useEffect(() => setDraft(String(value)), [value])
  const save = async () => {
    const limit = Number(draft)
    if (!Number.isFinite(limit) || busy) return
    setBusy(true)
    try {
      await onSave(limit)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="admin-ops__toolbar">
      <input
        className="admin__filter"
        inputMode="numeric"
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, ''))}
        aria-label="Daily token limit"
      />
      <button type="button" className="admin__chip admin__chip--on" disabled={busy || draft === String(value)} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  )
}

function BudgetCell({ user, onSet }: { user: { id: number; spent: number }; onSet: (spent: number) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(user.spent))
  const [busy, setBusy] = useState(false)
  const commit = async (value: number) => {
    setBusy(true)
    try {
      await onSet(value)
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }
  if (!editing) {
    return (
      <div className="admin__user-actions">
        <button type="button" className="admin__chip" disabled={busy} onClick={() => void commit(0)}>
          Reset
        </button>
        <button type="button" className="admin__chip" onClick={() => { setDraft(String(user.spent)); setEditing(true) }}>
          Set
        </button>
      </div>
    )
  }
  return (
    <div className="admin__user-actions">
      <input
        className="admin__filter"
        inputMode="numeric"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, ''))}
        aria-label={`Tokens used by user ${user.id}`}
      />
      <button type="button" className="admin__chip admin__chip--on" disabled={busy} onClick={() => void commit(Number(draft) || 0)}>
        OK
      </button>
      <button type="button" className="admin__chip" disabled={busy} onClick={() => setEditing(false)}>
        Cancel
      </button>
    </div>
  )
}

export function AdminAi({ isOwner }: { isOwner: boolean }) {
  const [data, setData] = useState<AiAdminOverview | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => {
    adminAi
      .overview()
      .then((overview) => {
        setData(overview)
        setError('')
      })
      .catch((reason) => setError(errText(reason)))
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, tick])

  const apply = (promise: Promise<AiAdminOverview>) =>
    promise.then((overview) => setData(overview)).catch((reason) => setError(errText(reason)))

  if (!data) {
    return (
      <div className="admin-ops">
        {error ? <p className="admin__error">{error}</p> : <p className="admin__empty">Loading…</p>}
        {error && (
          <button type="button" className="admin__chip" onClick={() => setTick((value) => value + 1)}>
            Retry
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="admin-ops">
      {error && <p className="admin__error">{error}</p>}

      <div className="admin-ops__metrics">
        <div className="admin-ops__metric">
          <span>Active users (week)</span>
          <strong>{fmt(data.stats.activeUsers)}</strong>
        </div>
        <div className="admin-ops__metric">
          <span>Tokens used</span>
          <strong>{fmt(data.stats.totalSpent)}</strong>
        </div>
        <div className="admin-ops__metric">
          <span>Daily limit</span>
          <strong>{fmt(data.defaultDailyLimit)}</strong>
        </div>
        <div className="admin-ops__metric">
          <span>Default model</span>
          <strong>{data.defaultModel}</strong>
        </div>
      </div>

      {isOwner && <Panel
        title="Default daily token limit"
        subtext={`Applies to every member. Usage resets daily (next ${new Date(data.resetAt).toLocaleString()}).`}
      >
        <LimitField value={data.defaultDailyLimit} onSave={(limit) => apply(adminAi.setLimit(limit))} />
      </Panel>}

      <Panel title="Models" subtext="Toggle which models appear in the AI picker and set the default.">
        <div className="admin-ops__records">
          {data.models.map((model) => (
            <div className="admin-ops__record" key={model.id}>
              <div className="admin-ops__record-main">
                <strong>{model.id}</strong>
                {model.isDefault ? (
                  <span className="admin__badge admin__badge--admin">Default</span>
                ) : !model.available ? (
                  <span className="admin__badge">No provider</span>
                ) : model.down ? (
                  <span className="admin__badge admin__badge--muted">Down</span>
                ) : (
                  <span className="admin__badge admin__badge--ok">Ready</span>
                )}
              </div>
              <div className="admin__user-actions">
                {!model.isDefault && (
                  <button
                    type="button"
                    className="admin__chip"
                    disabled={!model.available || !model.enabled}
                    onClick={() => void apply(adminAi.setDefaultModel(model.id))}
                  >
                    Make default
                  </button>
                )}
                <button
                  type="button"
                  className={`admin__chip ${model.enabled ? 'admin__chip--on' : ''}`}
                  disabled={!model.available || (model.isDefault && model.enabled)}
                  onClick={() => void apply(adminAi.setModel(model.id, !model.enabled))}
                >
                  {model.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Usage this week" subtext="Per-user token usage.">
        {data.users.length === 0 ? (
          <p className="admin__empty">No AI usage yet this week.</p>
        ) : (
          <div className="admin-ops__records">
            {data.users.map((user) => (
              <div className="admin-ops__record" key={user.id}>
                <div className="admin-ops__record-main">
                  <strong>{user.name ?? `#${user.id}`}</strong>
                  <small>
                    {fmt(user.spent)} used · {fmt(user.remaining)} left
                  </small>
                </div>
                {isOwner && <BudgetCell user={user} onSet={(spent) => apply(adminAi.setUserBudget(user.id, spent))} />}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
