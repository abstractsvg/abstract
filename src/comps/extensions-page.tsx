import { useRef, useState, type FormEvent } from 'react'
import type { InstalledExtensionSummary } from '../proxy'
import { useExtensionList, useProxyEngine } from '../use-extensions'
import { extensionIdIn, STORE_URL } from '../web-store'
import { GlobeIcon, PlusIcon, PuzzleIcon, SettingsIcon, TrashIcon } from './icons'
import './extensions-page.css'

type ExtensionsPageProps = {
  onOpenInBrowser: (url: string) => void
}

type Status = { kind: 'busy' | 'done' | 'error'; text: string } | null

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function ExtensionsPage({ onOpenInBrowser }: ExtensionsPageProps) {
  const { engine, error } = useProxyEngine()
  const extensions = engine?.extensions ?? null
  const list = useExtensionList(extensions, null)
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [status, setStatus] = useState<Status>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const run = async (label: string, job: () => Promise<string>) => {
    if (!extensions) return
    setStatus({ kind: 'busy', text: `Installing ${label}…` })
    try {
      const id = await job()
      const name = extensions.list(null).find((ext) => ext.id === id)?.name ?? label
      setStatus({ kind: 'done', text: `Installed ${name}` })
    } catch (reason) {
      setStatus({ kind: 'error', text: `Couldn't install ${label}: ${describe(reason)}` })
    }
  }

  const installFromStore = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!extensions) return
    const id = extensionIdIn(source)
    if (!id) {
      setStatus({ kind: 'error', text: 'Paste a Chrome Web Store link or a 32-letter extension ID' })
      return
    }
    setSource('')
    void run('extension', () => extensions.installFromStore(id))
  }

  const installFile = (files: FileList | null) => {
    const file = files?.[0]
    if (fileRef.current) fileRef.current.value = ''
    if (file && extensions) void run(file.name, () => extensions.installFile(file))
  }

  const remove = async (ext: InstalledExtensionSummary) => {
    if (!extensions || !window.confirm(`Remove ${ext.name}?`)) return
    try {
      await extensions.uninstall(ext.id)
      setStatus({ kind: 'done', text: `Removed ${ext.name}` })
    } catch (reason) {
      setStatus({ kind: 'error', text: `Couldn't remove ${ext.name}: ${describe(reason)}` })
    }
  }

  const needle = query.trim().toLowerCase()
  const shown = needle ? list.filter((ext) => `${ext.name} ${ext.description}`.toLowerCase().includes(needle)) : list
  const ready = !!extensions
  const busy = status?.kind === 'busy'

  let content
  if (error) {
    content = <Empty text={`Couldn't start the proxy: ${error}`} />
  } else if (!engine) {
    content = <Empty text="Starting the extension engine…" loading />
  } else if (!extensions) {
    content = <Empty text="Extensions only work with the Scramjet proxy engine. Switch the engine in Settings to use them." />
  } else if (shown.length === 0) {
    content = <Empty text={needle ? 'No extensions match your search' : 'No extensions yet. Find some in the web store.'} />
  } else {
    content = (
      <ul className="extpage__grid">
        {shown.map((ext, index) => (
          <li key={ext.id} className={`extcard ${ext.enabled ? '' : 'extcard--off'}`} style={{ animationDelay: `${index * 30}ms` }}>
            <div className="extcard__top">
              {ext.iconUrl ? (
                <img className="extcard__icon" src={ext.iconUrl} alt="" />
              ) : (
                <span className="extcard__icon extcard__icon--letter">{ext.name.charAt(0)}</span>
              )}
              <div className="extcard__text">
                <h2 className="extcard__name">
                  {ext.name}
                  {ext.version && <span className="extcard__version">{ext.version}</span>}
                </h2>
                <p className="extcard__description">{ext.description || 'No description'}</p>
                <p className="extcard__id">ID: {ext.id}</p>
              </div>
            </div>
            <div className="extcard__actions">
              <button type="button" className="extpage__button" onClick={() => onOpenInBrowser(`${STORE_URL}/detail/${ext.id}`)}>
                Details
              </button>
              {ext.optionsUrl && (
                <button
                  type="button"
                  className="extcard__tool"
                  onClick={() => onOpenInBrowser(ext.optionsUrl!)}
                  aria-label={`${ext.name} options`}
                  title="Options"
                >
                  <SettingsIcon className="extcard__tool-icon" />
                </button>
              )}
              <button
                type="button"
                className="extcard__tool extcard__tool--danger"
                onClick={() => void remove(ext)}
                aria-label={`remove ${ext.name}`}
                title="Remove"
              >
                <TrashIcon className="extcard__tool-icon" />
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={ext.enabled}
                aria-label={`${ext.enabled ? 'turn off' : 'turn on'} ${ext.name}`}
                className={`extcard__switch ${ext.enabled ? 'extcard__switch--on' : ''}`}
                onClick={() => void extensions.sapphire.setExtensionEnabled(ext.id, !ext.enabled)}
              />
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <main className="extpage">
      <header className="extpage__header">
        <h1 className="extpage__title">Extensions</h1>
        <input
          className="extpage__search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search extensions"
          aria-label="Search extensions"
          spellCheck={false}
        />
        <button type="button" className="extpage__button extpage__button--primary" onClick={() => onOpenInBrowser(STORE_URL)}>
          <GlobeIcon className="extpage__button-icon" />
          Open web store
        </button>
      </header>

      <section className="extpage__install" aria-label="Install an extension">
        <form className="extpage__source" onSubmit={installFromStore}>
          <input
            value={source}
            onChange={(event) => setSource(event.target.value)}
            placeholder="Paste a Chrome Web Store link or extension ID"
            aria-label="Chrome Web Store link or extension ID"
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" className="extpage__button extpage__button--primary" disabled={!ready || busy}>
            <PlusIcon className="extpage__button-icon" />
            Install
          </button>
        </form>
        <button type="button" className="extpage__button" onClick={() => fileRef.current?.click()} disabled={!ready || busy}>
          Load .crx or .zip
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".crx,.zip,application/x-chrome-extension,application/zip"
          hidden
          onChange={(event) => installFile(event.target.files)}
        />
        {status && (
          <p className={`extpage__status extpage__status--${status.kind}`} role={status.kind === 'error' ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
      </section>

      {content}
    </main>
  )
}

function Empty({ text, loading }: { text: string; loading?: boolean }) {
  return (
    <div className="extpage__empty">
      <PuzzleIcon className={`extpage__empty-icon ${loading ? 'extpage__empty-icon--loading' : ''}`} />
      <p>{text}</p>
    </div>
  )
}

export default ExtensionsPage
