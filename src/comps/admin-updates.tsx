import { useEffect, useState } from 'react'
import { adminUpdates, type UpdateItem } from '../admin-api'

const errText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

export function AdminUpdates() {
  const [version, setVersion] = useState('')
  const [items, setItems] = useState<UpdateItem[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    adminUpdates
      .get()
      .then((doc) => {
        setVersion(doc.version)
        setItems(doc.items)
      })
      .catch((reason) => setStatus(errText(reason)))
  }, [])

  const setField = (index: number, field: keyof UpdateItem, value: string) =>
    setItems((current) => current.map((item, i) => (i === index ? { ...item, [field]: value } : item)))
  const add = () => setItems((current) => [...current, { title: '', body: '' }])
  const remove = (index: number) => setItems((current) => current.filter((_, i) => i !== index))

  const save = async () => {
    setBusy(true)
    setStatus('')
    try {
      const doc = await adminUpdates.save({
        version: version.trim(),
        items: items.filter((item) => item.title.trim()),
      })
      setVersion(doc.version)
      setItems(doc.items)
      setStatus('Saved. A changed version re-shows the popup to everyone.')
    } catch (reason) {
      setStatus(errText(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-ops">
      <section className="settings__card admin-ops__panel">
        <div className="admin-ops__panel-head">
          <div>
            <h2 className="settings__card-header">Updates popup</h2>
            <p className="admin-ops__subtext">
              Edit what the "What's new" popup shows. Bump the version to re-show it to everyone.
            </p>
          </div>
        </div>

        <div className="admin-ops__toolbar">
          <input
            className="admin__filter"
            value={version}
            onChange={(event) => setVersion(event.target.value)}
            placeholder="version (e.g. 2026-11-18)"
            aria-label="version"
          />
          <button type="button" className="admin__chip" onClick={add}>
            Add update
          </button>
          <button type="button" className="admin__chip admin__chip--on" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save & publish'}
          </button>
        </div>

        {status && <p className="admin-ops__subtext">{status}</p>}

        <div className="admin-ops__records">
          {items.map((item, index) => (
            <div className="admin-updates__item" key={index}>
              <input
                className="admin__filter"
                value={item.title}
                onChange={(event) => setField(index, 'title', event.target.value)}
                placeholder="title"
                aria-label={`update ${index + 1} title`}
              />
              <textarea
                className="admin__textarea"
                rows={2}
                value={item.body}
                onChange={(event) => setField(index, 'body', event.target.value)}
                placeholder="description"
                aria-label={`update ${index + 1} description`}
              />
              <button type="button" className="admin__chip admin__chip--danger" onClick={() => remove(index)}>
                Remove
              </button>
            </div>
          ))}
          {items.length === 0 && <p className="admin__empty">No updates yet — add one.</p>}
        </div>
      </section>
    </div>
  )
}
