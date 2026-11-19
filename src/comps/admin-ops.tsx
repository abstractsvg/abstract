import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  adminOps,
  type CloudflareRecord,
  type CloudflareZone,
  type OperationsLog,
  type OperationsOverview,
  type RecordDraft,
  type SpaceshipDomain,
  type SpaceshipRecord,
  type WispStatus,
} from '../admin-ops-api'
import { messageOf } from '../chat-api'

export type AdminOpsTab = 'system' | 'cloudflare' | 'spaceship' | 'wisp' | 'logs'

function Panel({ title, subtext, children, action }: { title: string; subtext?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="settings__card admin-ops__panel">
      <div className="admin-ops__panel-head">
        <div>
          <h2 className="settings__card-header">{title}</h2>
          {subtext && <p className="admin-ops__subtext">{subtext}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="admin__empty">{children}</p>
}

function StateMessage({ error, notice }: { error: string; notice: string }) {
  return <>{error ? <p className="admin__error">{error}</p> : notice ? <p className="admin-ops__notice">{notice}</p> : null}</>
}

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${(bytes / 1024).toFixed(0)} KB`
}

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`
}

function SystemPanel() {
  const [data, setData] = useState<OperationsOverview | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const load = () => {
    setLoading(true)
    adminOps.overview().then(setData).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  useEffect(() => load(), [])

  return (
    <div className="admin-ops">
      <Panel title="Server status" subtext="Live process health for this application server." action={<button type="button" className="admin__chip" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>}>
        <StateMessage error={error} notice="" />
        {data ? (
          <div className="admin-ops__metrics">
            <Metric label="Uptime" value={formatUptime(data.server.uptimeSeconds)} />
            <Metric label="Memory" value={`${formatBytes(data.server.memory.rss)} RSS`} detail={`${formatBytes(data.server.memory.heapUsed)} heap`} />
            <Metric label="Runtime" value={data.server.node} detail={data.server.platform} />
            <Metric label="Started" value={new Date(data.server.startedAt).toLocaleString()} />
          </div>
        ) : !error && <EmptyState>Loading server details…</EmptyState>}
      </Panel>

      <Panel title="Connected services" subtext="Credentials are loaded by the server from its environment. This panel never returns secret values.">
        {data ? (
          <div className="admin-ops__service-list">
            <ServiceRow name="Cloudflare" detail="Zones, DNS records, and URL cache purge" connected={data.providers.cloudflare} />
            <ServiceRow name="Spaceship" detail="Domains, renewal metadata, and DNS records" connected={data.providers.spaceship} />
          </div>
        ) : !error && <EmptyState>Loading service status…</EmptyState>}
      </Panel>
      <WispSummary value={data?.server.wisp ?? null} />
    </div>
  )
}

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <div className="admin-ops__metric"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>
}

function ServiceRow({ name, detail, connected }: { name: string; detail: string; connected: boolean }) {
  return (
    <div className="admin-ops__service">
      <div><strong>{name}</strong><span>{detail}</span></div>
      <span className={`admin__status admin__status--${connected ? 'ok' : 'muted'}`}>{connected ? 'Configured' : 'Not configured'}</span>
    </div>
  )
}

function WispSummary({ value }: { value: WispStatus | null }) {
  return (
    <Panel title="Wisp relay" subtext="The built-in WebSocket proxy used by the browsing service.">
      {value ? (
        <div className="admin-ops__service-list">
          <ServiceRow name="New connections" detail={`${value.activeConnections.toLocaleString()} active · ${value.totalConnections.toLocaleString()} since restart`} connected={value.enabled} />
          <ServiceRow name="Network policy" detail={`UDP ${value.allowUdpStreams ? 'enabled' : 'blocked'} · DNS ${value.dnsServers.join(', ')}`} connected={!value.allowUdpStreams} />
        </div>
      ) : <EmptyState>Wisp status loads in the Wisp tab.</EmptyState>}
    </Panel>
  )
}

function RecordForm({
  initial,
  onSave,
  onCancel,
  saving,
  spaceship = false,
}: {
  initial?: { type: string; name: string; content: string; ttl?: number; proxied?: boolean; priority?: number }
  onSave: (record: RecordDraft) => void
  onCancel?: () => void
  saving: boolean
  spaceship?: boolean
}) {
  const [type, setType] = useState(initial?.type ?? 'A')
  const [name, setName] = useState(initial?.name ?? '@')
  const [content, setContent] = useState(initial?.content ?? '')
  const [ttl, setTtl] = useState(initial?.ttl ?? 1)
  const [proxied, setProxied] = useState(initial?.proxied ?? false)
  const [priority, setPriority] = useState(initial?.priority ?? 10)
  const supportsProxy = !spaceship && ['A', 'AAAA', 'CNAME'].includes(type)

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSave({ type, name: name.trim(), content: content.trim(), ttl: spaceship && ttl === 1 ? 3600 : ttl, proxied: supportsProxy && proxied, ...(type === 'MX' ? { priority } : {}) })
  }

  return (
    <form className="admin-ops__record-form" onSubmit={submit}>
      <label>Type<select value={type} onChange={(event) => setType(event.target.value)}><option>A</option><option>AAAA</option><option>CNAME</option><option>TXT</option><option>MX</option><option>NS</option></select></label>
      <label>Name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="@ or www" required maxLength={253} /></label>
      <label>Value<input value={content} onChange={(event) => setContent(event.target.value)} placeholder="IP address or target" required maxLength={4096} /></label>
      <label>TTL<select value={ttl} onChange={(event) => setTtl(Number(event.target.value))}><option value={1}>Automatic</option><option value={300}>5 minutes</option><option value={1800}>30 minutes</option><option value={3600}>1 hour</option><option value={14_400}>4 hours</option><option value={86_400}>1 day</option></select></label>
      {type === 'MX' && <label>Priority<input type="number" min={0} max={65_535} value={priority} onChange={(event) => setPriority(Number(event.target.value))} required /></label>}
      {!spaceship && <label className="admin-ops__checkbox"><input type="checkbox" checked={supportsProxy && proxied} disabled={!supportsProxy} onChange={(event) => setProxied(event.target.checked)} /> Proxied{!supportsProxy && <span>available for A, AAAA, CNAME</span>}</label>}
      <div className="admin-ops__form-actions">
        {onCancel && <button type="button" className="admin__chip" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="admin__send" disabled={saving || !content.trim()}>{saving ? 'Saving…' : initial ? 'Save record' : 'Add record'}</button>
      </div>
    </form>
  )
}

function CloudflarePanel() {
  const [zones, setZones] = useState<CloudflareZone[]>([])
  const [zoneId, setZoneId] = useState('')
  const [records, setRecords] = useState<CloudflareRecord[]>([])
  const [editing, setEditing] = useState<CloudflareRecord | null>(null)
  const [purgeUrl, setPurgeUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadZones = () => {
    setLoading(true)
    adminOps.cloudflareZones().then(({ zones: next }) => {
      setZones(next)
      setZoneId((current) => current || next[0]?.id || '')
      setError('')
    }).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  const loadRecords = (selected = zoneId) => {
    if (!selected) return
    setLoading(true)
    adminOps.cloudflareRecords(selected).then(({ records: next }) => {
      setRecords(next)
      setError('')
    }).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  useEffect(() => loadZones(), [])
  useEffect(() => { if (zoneId) loadRecords(zoneId) }, [zoneId])

  const save = async (draft: RecordDraft) => {
    if (!zoneId) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (editing) await adminOps.updateCloudflareRecord(zoneId, editing.id, draft)
      else await adminOps.createCloudflareRecord(zoneId, draft)
      setEditing(null)
      setNotice('DNS record saved.')
      loadRecords()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setSaving(false)
    }
  }
  const remove = async (record: CloudflareRecord) => {
    if (!zoneId || !window.confirm(`Delete ${record.type} ${record.name}?`)) return
    setError('')
    try {
      await adminOps.deleteCloudflareRecord(zoneId, record.id)
      setNotice('DNS record deleted.')
      loadRecords()
    } catch (reason) { setError(messageOf(reason)) }
  }
  const purge = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!zoneId || !window.confirm(`Purge this URL from Cloudflare cache?\n\n${purgeUrl}`)) return
    setSaving(true)
    try {
      await adminOps.purgeCloudflareUrl(zoneId, purgeUrl)
      setPurgeUrl('')
      setNotice('Cache purge requested.')
      setError('')
    } catch (reason) { setError(messageOf(reason)) } finally { setSaving(false) }
  }

  return (
    <div className="admin-ops">
      <Panel title="Cloudflare zones" subtext="Token is kept on the server. Zone list and DNS edits require Cloudflare Zone Read and DNS Write permissions." action={<button type="button" className="admin__chip" onClick={loadZones} disabled={loading}>Refresh</button>}>
        <StateMessage error={error} notice={notice} />
        <div className="admin-ops__toolbar">
          <label className="admin-ops__select-label">Zone<select className="admin__filter" value={zoneId} onChange={(event) => setZoneId(event.target.value)}><option value="">Choose a zone</option>{zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} · {zone.status ?? 'unknown'}</option>)}</select></label>
          {zoneId && <button type="button" className="admin__chip" onClick={() => loadRecords()} disabled={loading}>Load DNS records</button>}
        </div>
        {zones.length === 0 && !loading ? <EmptyState>No zones returned. Check the server token and its zone permissions.</EmptyState> : null}
      </Panel>

      {zoneId && <>
        <Panel title={editing ? `Edit ${editing.name}` : 'Add DNS record'} subtext="Proxied is available for Cloudflare supported record types. Automatic TTL uses Cloudflare's default.">
          <RecordForm key={editing?.id ?? 'new'} initial={editing ? { type: editing.type, name: editing.name, content: editing.content, ttl: editing.ttl, proxied: editing.proxied, priority: editing.priority } : undefined} onSave={(draft) => void save(draft)} onCancel={editing ? () => setEditing(null) : undefined} saving={saving} />
        </Panel>

        <Panel title={`DNS records · ${records.length}`} subtext="Changes take effect in Cloudflare and may affect the live domain.">
          <div className="admin-ops__records">
            {records.map((record) => <div className="admin-ops__record" key={record.id}>
              <div className="admin-ops__record-main"><span className="admin__badge">{record.type}</span><strong>{record.name}</strong><code>{record.content}</code><small>TTL {record.ttl === 1 ? 'auto' : `${record.ttl}s`}{record.priority !== undefined ? ` · priority ${record.priority}` : ''}{record.proxied ? ' · proxied' : ''}</small></div>
              <div className="admin__user-actions"><button type="button" className="admin__chip" onClick={() => setEditing(record)}>Edit</button><button type="button" className="admin__chip admin__chip--danger" onClick={() => void remove(record)}>Delete</button></div>
            </div>)}
            {!records.length && !loading && <EmptyState>No DNS records found in this zone.</EmptyState>}
            {loading && <EmptyState>Loading DNS records…</EmptyState>}
          </div>
        </Panel>

        <Panel title="Purge a cached URL" subtext="Only purges one URL in the selected zone; full-zone purge is not exposed here.">
          <form className="admin-ops__purge" onSubmit={(event) => void purge(event)}><input value={purgeUrl} onChange={(event) => setPurgeUrl(event.target.value)} placeholder="https://example.com/path" type="url" required /><button className="admin__chip admin__chip--danger" type="submit" disabled={saving}>Purge URL</button></form>
        </Panel>
      </>}
    </div>
  )
}

function SpaceshipPanel() {
  const [domains, setDomains] = useState<SpaceshipDomain[]>([])
  const [total, setTotal] = useState(0)
  const [selected, setSelected] = useState('')
  const [records, setRecords] = useState<SpaceshipRecord[]>([])
  const [editing, setEditing] = useState<SpaceshipRecord | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadDomains = () => {
    setLoading(true)
    adminOps.spaceshipDomains().then(({ items, total: count }) => {
      setDomains(items)
      setTotal(count)
      setSelected((current) => current || items[0]?.name || '')
      setError('')
    }).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  const loadMoreDomains = async () => {
    setLoading(true)
    try {
      const next = await adminOps.spaceshipDomains(domains.length)
      setDomains((current) => [...current, ...next.items])
      setTotal(next.total)
    } catch (reason) { setError(messageOf(reason)) } finally { setLoading(false) }
  }
  const loadRecords = (domain = selected) => {
    if (!domain) return
    setLoading(true)
    adminOps.spaceshipRecords(domain).then(({ items }) => {
      setRecords(items)
      setError('')
    }).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  useEffect(() => loadDomains(), [])
  useEffect(() => { if (selected) loadRecords(selected) }, [selected])

  const save = async (draft: RecordDraft) => {
    if (!selected) return
    setSaving(true)
    setError('')
    try {
      await adminOps.saveSpaceshipRecord(selected, draft)
      setEditing(null)
      setNotice('Spaceship DNS record saved.')
      loadRecords()
    } catch (reason) { setError(messageOf(reason)) } finally { setSaving(false) }
  }
  const remove = async (record: SpaceshipRecord) => {
    if (!window.confirm(`Delete ${record.type} ${record.name} from ${selected}?`)) return
    setError('')
    try {
      await adminOps.deleteSpaceshipRecord(selected, record)
      setNotice('Spaceship DNS record deleted.')
      loadRecords()
    } catch (reason) { setError(messageOf(reason)) }
  }

  return (
    <div className="admin-ops">
      <Panel title="Spaceship domains" subtext="Domain and DNS data are retrieved using your server-side API key. DNS changes require the dnsrecords:write permission." action={<button type="button" className="admin__chip" onClick={loadDomains} disabled={loading}>Refresh</button>}>
        <StateMessage error={error} notice={notice} />
        <div className="admin-ops__toolbar">
          <label className="admin-ops__select-label">Domain<select className="admin__filter" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">Choose a domain</option>{domains.map((domain) => <option key={domain.name} value={domain.name}>{domain.unicodeName ?? domain.name}</option>)}</select></label>
          <span className="admin__hint">{total.toLocaleString()} domain{total === 1 ? '' : 's'} on account</span>
          {domains.length < total && <button type="button" className="admin__chip" onClick={() => void loadMoreDomains()} disabled={loading}>Load more</button>}
        </div>
        {selected && <div className="admin-ops__domain-summary">
          {domains.filter((domain) => domain.name === selected).map((domain) => <ReactFragment key={domain.name}>
            <Metric label="Status" value={domain.lifecycleStatus ?? 'Unknown'} />
            <Metric label="Renews" value={domain.expirationDate ? new Date(domain.expirationDate).toLocaleDateString() : 'Not available'} detail={domain.autoRenew ? 'Auto-renew on' : 'Auto-renew off'} />
            <Metric label="Nameservers" value={domain.nameservers?.provider ?? 'Provider'} detail={domain.nameservers?.hosts?.join(', ') || 'Not available'} />
          </ReactFragment>)}
        </div>}
      </Panel>

      {selected && <>
        <Panel title={editing ? `Edit ${editing.name}` : 'Add or update DNS record'} subtext="Spaceship matches records by type, name, and value. TTL defaults to one hour.">
          <RecordForm
            key={`${selected}:${editing?.type ?? 'new'}:${editing?.name ?? ''}`}
            spaceship
            initial={editing ? { type: editing.type, name: editing.name, content: editing.address ?? editing.value ?? '', ttl: editing.ttl ?? 3600, priority: editing.priority } : undefined}
            onSave={(draft) => void save(draft)}
            onCancel={editing ? () => setEditing(null) : undefined}
            saving={saving}
          />
        </Panel>
        <Panel title={`DNS records · ${records.length}`}>
          <div className="admin-ops__records">{records.map((record, index) => <div className="admin-ops__record" key={`${record.type}:${record.name}:${record.address ?? record.value}:${index}`}>
            <div className="admin-ops__record-main"><span className="admin__badge">{record.type}</span><strong>{record.name}</strong><code>{record.address ?? record.value ?? '—'}</code><small>TTL {record.ttl ?? 'default'}{record.priority !== undefined ? ` · priority ${record.priority}` : ''}{record.group?.type ? ` · ${record.group.type}` : ''}</small></div>
            <div className="admin__user-actions"><button type="button" className="admin__chip" onClick={() => setEditing(record)}>Edit</button><button type="button" className="admin__chip admin__chip--danger" onClick={() => void remove(record)}>Delete</button></div>
          </div>)}{!records.length && !loading && <EmptyState>No records returned for this domain.</EmptyState>}{loading && <EmptyState>Loading DNS records…</EmptyState>}</div>
        </Panel>
      </>}
    </div>
  )
}

function ReactFragment({ children }: { children: ReactNode }) {
  return <>{children}</>
}

function WispPanel() {
  const [data, setData] = useState<WispStatus | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const load = () => {
    setLoading(true)
    adminOps.overview().then((value) => setData(value.server.wisp)).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  useEffect(() => load(), [])
  const toggle = async () => {
    if (!data) return
    const enable = !data.enabled
    if (!enable && !window.confirm('Pause new Wisp connections? Existing proxy sessions will stay open.')) return
    setLoading(true)
    setError('')
    try { setData((await adminOps.wisp(enable)).wisp) } catch (reason) { setError(messageOf(reason)) } finally { setLoading(false) }
  }
  return (
    <div className="admin-ops">
      <Panel title="Wisp relay" subtext="Control whether this server accepts new proxy WebSocket connections. Existing sessions are not terminated." action={<button type="button" className="admin__chip" onClick={load} disabled={loading}>Refresh</button>}>
        <StateMessage error={error} notice="" />
        {data ? <>
          <div className="admin-ops__metrics">
            <Metric label="Endpoint" value={data.enabled ? 'Accepting connections' : 'Paused'} />
            <Metric label="Active" value={data.activeConnections.toLocaleString()} detail="Tracked open connections" />
            <Metric label="Since restart" value={data.totalConnections.toLocaleString()} detail="Connections handled" />
            <Metric label="UDP" value={data.allowUdpStreams ? 'Allowed' : 'Blocked'} detail={`DNS ${data.dnsServers.join(', ')}`} />
          </div>
          <div className="admin-ops__toolbar admin-ops__toolbar--end">
            <span className="admin__hint">Pausing affects proxy browsing for new sessions.</span>
            <button type="button" className={`admin__chip ${data.enabled ? 'admin__chip--danger' : ''}`} onClick={() => void toggle()} disabled={loading}>{loading ? 'Updating…' : data.enabled ? 'Pause new connections' : 'Resume connections'}</button>
          </div>
        </> : !error && <EmptyState>Loading Wisp status…</EmptyState>}
      </Panel>
    </div>
  )
}

function LogsPanel() {
  const [logs, setLogs] = useState<OperationsLog[]>([])
  const [level, setLevel] = useState<'all' | OperationsLog['level']>('all')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const load = () => {
    setLoading(true)
    adminOps.logs().then(({ logs: value }) => { setLogs(value); setError('') }).catch((reason) => setError(messageOf(reason))).finally(() => setLoading(false))
  }
  useEffect(() => { load(); const timer = window.setInterval(load, 30_000); return () => window.clearInterval(timer) }, [])
  const filtered = logs.filter((entry) => {
    const matchesLevel = level === 'all' || entry.level === level
    const q = query.trim().toLowerCase()
    return matchesLevel && (!q || `${entry.source} ${entry.message}`.toLowerCase().includes(q))
  })
  const exportLogs = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `abstract-server-logs-${new Date().toISOString()}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  return (
    <div className="admin-ops">
      <Panel title="Recent server events" subtext="The latest 500 application HTTP and admin-operation events since the current process started. Reverse-proxy and operating-system logs are not available from this app." action={<div className="admin__user-actions"><button type="button" className="admin__chip" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button><button type="button" className="admin__chip" onClick={exportLogs} disabled={!filtered.length}>Export JSON</button></div>}>
        <StateMessage error={error} notice="" />
        <div className="admin-ops__log-filters"><input className="admin__search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events" aria-label="Search server logs" /><select className="admin__filter" value={level} onChange={(event) => setLevel(event.target.value as typeof level)} aria-label="Filter log severity"><option value="all">All levels</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option></select></div>
        <div className="admin-ops__logs">{filtered.map((entry, index) => <div className="admin-ops__log" key={`${entry.at}:${entry.source}:${index}`}>
          <time>{new Date(entry.at).toLocaleTimeString()}</time><span className={`admin-ops__level admin-ops__level--${entry.level}`}>{entry.level}</span><span className="admin-ops__log-source">{entry.source}</span><code>{entry.message}</code>
        </div>)}{!filtered.length && !error && <EmptyState>No events match these filters.</EmptyState>}</div>
        <p className="admin__hint">Logs are held in memory and reset when the server restarts. They never include request bodies or query strings.</p>
      </Panel>
    </div>
  )
}

export function AdminOperations({ tab }: { tab: AdminOpsTab }) {
  if (tab === 'system') return <SystemPanel />
  if (tab === 'cloudflare') return <CloudflarePanel />
  if (tab === 'spaceship') return <SpaceshipPanel />
  if (tab === 'wisp') return <WispPanel />
  return <LogsPanel />
}
