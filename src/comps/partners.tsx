import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  chatApi,
  messageOf,
  type LinkData,
  type LinkedChat,
  type LinkMapping,
  type PartnerData,
  type PartnerSite,
  type SharedChannel,
  type SharedPartner,
  type SiteData,
} from '../chat-api'
import { CheckIcon, CloseIcon, CopyIcon, LinkIcon, PlusIcon, TrashIcon } from './icons'
import { useOutside } from './popover'
import './partners.css'

type Tab = 'sites' | 'tokens' | 'links'

const REFRESH_MS = 4000
const API_PATH = '/api/chat/partner/v1'
const DOCS_PATH = '/api/chat/sdk/README.md'

const TABS: { id: Tab; label: string }[] = [
  { id: 'sites', label: 'Sites' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'links', label: 'Links' },
]

const ago = (stamp: number | null, now: number) => {
  if (!stamp) return 'never'
  const seconds = Math.max(0, Math.round((now - stamp) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86_400)}d ago`
}

const STATUS_TEXT: Record<LinkedChat['status'], string> = {
  connected: 'connected',
  connecting: 'connecting…',
  error: 'error',
  off: 'off',
}

const toggled = (list: string[], slug: string) => (list.includes(slug) ? list.filter((item) => item !== slug) : [...list, slug])

function siteStatus(site: PartnerSite): { dot: string; text: string } {
  if (site.error || site.link?.status === 'error') return { dot: 'error', text: 'error' }
  if (site.link?.status === 'connected') return { dot: 'connected', text: 'linked' }
  if (site.remoteState === 'pending' || !site.link) return { dot: 'idle', text: 'waiting for them' }
  return { dot: 'connecting', text: 'connecting…' }
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1400)
      },
      () => {},
    )
  return (
    <div className="partners-copy">
      <span className="partners-copy_label">{label}</span>
      <code className="partners-copy_value">{value}</code>
      <button type="button" className="partners-icon" onClick={() => void copy()} aria-label={`copy ${label}`} title="copy">
        {copied ? <CheckIcon className="partners-icon_svg" /> : <CopyIcon className="partners-icon_svg" />}
      </button>
    </div>
  )
}

type ChipsProps = {
  channels: SharedChannel[]
  selected: string[]
  label: string
  disabled?: boolean
  onToggle: (slug: string) => void
}

function ChannelChips({ channels, selected, label, disabled, onToggle }: ChipsProps) {
  if (channels.length === 0) return null
  return (
    <div className="partners-chips" role="group" aria-label={label}>
      {channels.map((channel) => {
        const on = selected.includes(channel.slug)
        return (
          <button
            key={channel.slug}
            type="button"
            className={`partners-chip ${on ? 'partners-chip--on' : ''}`}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(channel.slug)}
          >
            #{channel.name}
          </button>
        )
      })}
    </div>
  )
}

type MappingProps = {
  link: LinkedChat
  localChannels: { slug: string; name: string }[]
  disabled: boolean
  onMap: (channels: LinkMapping[]) => void
}

function ChannelMapping({ link, localChannels, disabled, onMap }: MappingProps) {
  const remotes = [
    ...link.remoteChannels,
    ...link.channels
      .filter((item) => !link.remoteChannels.some((channel) => channel.slug === item.remote))
      .map((item) => ({ slug: item.remote, name: item.remote })),
  ]
  if (remotes.length === 0) {
    return link.active ? <p className="partners-map_hint">Their channels show up here once it connects.</p> : null
  }
  const pick = (remote: string, local: string) => {
    const channels = link.channels.filter((item) => item.remote !== remote)
    onMap(local ? [...channels, { remote, local }] : channels)
  }
  return (
    <div className="partners-map">
      {link.channels.length === 0 && (
        <p className="partners-map_hint">Pick where each of their channels shows up. Nothing appears until you do.</p>
      )}
      {remotes.map((channel) => (
        <label key={channel.slug} className="partners-map_row">
          <span className="partners-map_remote">#{channel.name}</span>
          <span className="partners-map_arrow" aria-hidden="true">
            →
          </span>
          <select
            className="partners-select"
            value={link.channels.find((item) => item.remote === channel.slug)?.local ?? ''}
            disabled={disabled}
            onChange={(event) => pick(channel.slug, event.target.value)}
          >
            <option value="">don't show</option>
            {localChannels.map((local) => (
              <option key={local.slug} value={local.slug}>
                #{local.name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}

export default function PartnersPanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<Tab>('sites')
  const [sites, setSites] = useState<SiteData | null>(null)
  const [partners, setPartners] = useState<PartnerData | null>(null)
  const [links, setLinks] = useState<LinkData | null>(null)
  const [now, setNow] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState('')
  const [siteAddress, setSiteAddress] = useState('')
  const [siteChannels, setSiteChannels] = useState<string[]>([])
  const [requestChannels, setRequestChannels] = useState<Record<number, string[]>>({})
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)
  const [partnerName, setPartnerName] = useState('')
  const [partnerChannels, setPartnerChannels] = useState<string[]>([])
  const [linkUrl, setLinkUrl] = useState('')
  const [linkToken, setLinkToken] = useState('')
  const [tokenFor, setTokenFor] = useState<number | null>(null)
  const [tokenDraft, setTokenDraft] = useState('')

  useOutside(panelRef, onClose)

  useEffect(() => {
    let alive = true
    const load = () => {
      const request =
        tab === 'sites'
          ? chatApi.sites().then(setSites)
          : tab === 'tokens'
            ? chatApi.partners().then(setPartners)
            : chatApi.links().then(setLinks)
      request.then(
        () => alive && setNow(Date.now()),
        (reason: unknown) => alive && setError(messageOf(reason)),
      )
    }
    load()
    const timer = window.setInterval(load, REFRESH_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [tab])

  const run = async <T,>(action: () => Promise<T>, then: (result: T) => void) => {
    setBusy(true)
    setError('')
    setArmed('')
    try {
      then(await action())
      setNow(Date.now())
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const armOr = (key: string, action: () => void) => (armed === key ? action() : setArmed(key))

  const switchTab = (next: Tab) => {
    setTab(next)
    setError('')
    setArmed('')
  }

  const approveSite = (event: FormEvent) => {
    event.preventDefault()
    void run(
      () => chatApi.approveSite(siteAddress.trim(), siteChannels),
      (result) => {
        setSites(result)
        setSiteAddress('')
        setSiteChannels([])
      },
    )
  }

  const sharedWith = (site: PartnerSite, slug: string) => {
    const partnerId = site.partnerId
    if (partnerId === null) return
    void run(async () => {
      await chatApi.updatePartner(partnerId, { channels: toggled(site.sharing, slug) })
      return chatApi.sites()
    }, setSites)
  }

  const mapSite = (link: LinkedChat, channels: LinkMapping[]) =>
    void run(async () => {
      await chatApi.updateLink(link.id, { channels })
      return chatApi.sites()
    }, setSites)

  const createPartner = (event: FormEvent) => {
    event.preventDefault()
    const name = partnerName.trim()
    void run(
      () => chatApi.createPartner(name, partnerChannels),
      (result) => {
        setPartners(result)
        setRevealed({ name, token: result.token })
        setPartnerName('')
        setPartnerChannels([])
      },
    )
  }

  const rotate = (partner: SharedPartner) =>
    armOr(`rotate-${partner.id}`, () =>
      void run(
        () => chatApi.newPartnerToken(partner.id),
        (result) => {
          setPartners(result)
          setRevealed({ name: partner.name, token: result.token })
        },
      ),
    )

  const createLink = (event: FormEvent) => {
    event.preventDefault()
    void run(
      () => chatApi.createLink(linkUrl.trim(), linkToken.trim()),
      (result) => {
        setLinks(result)
        setLinkUrl('')
        setLinkToken('')
      },
    )
  }

  const saveToken = (event: FormEvent, link: LinkedChat) => {
    event.preventDefault()
    void run(
      () => chatApi.updateLink(link.id, { token: tokenDraft.trim() }),
      (result) => {
        setLinks(result)
        setTokenFor(null)
        setTokenDraft('')
      },
    )
  }

  const requests = sites?.sites.filter((site) => site.state === 'pending') ?? []
  const approved = sites?.sites.filter((site) => site.state === 'approved') ?? []

  const sitesPane = (
    <>
      <p className="partners_intro">
        Only sites you approve can read your channels or show up in yours. Approve their address here and have them
        approve yours on their site. The two servers swap read-only tokens themselves, so there's nothing to copy.
        Each site keeps its own messages in its own database.
      </p>

      {sites?.you && <CopyField label="yours" value={sites.you} />}

      <form className="partners-form" onSubmit={approveSite}>
        <h3 className="partners-form_title">Approve a site</h3>
        <input
          className="partners-input"
          value={siteAddress}
          onChange={(event) => setSiteAddress(event.target.value)}
          placeholder="their-site.com"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-label="their site's address"
        />
        <p className="partners-form_label">Channels they can read</p>
        <ChannelChips
          channels={sites?.channels ?? []}
          selected={siteChannels}
          label="channels to share"
          onToggle={(slug) => setSiteChannels(toggled(siteChannels, slug))}
        />
        <button type="submit" className="partners-button" disabled={busy || !siteAddress.trim()}>
          <CheckIcon className="partners-button_icon" />
          {busy ? 'contacting them…' : 'approve'}
        </button>
      </form>

      {requests.length > 0 && <h3 className="partners_section">Asking to partner</h3>}
      {requests.map((site) => {
        const picked = requestChannels[site.id] ?? []
        return (
          <article key={site.id} className="partners-item partners-item--request">
            <header className="partners-item_head">
              <span className="partners-dot partners-dot--idle" />
              <span className="partners-item_name">{site.name}</span>
              <span className="partners-item_meta">{ago(site.created, now)}</span>
            </header>
            <p className="partners-item_url">{site.address}</p>
            <p className="partners-form_label">Approve and let them read</p>
            <ChannelChips
              channels={sites?.channels ?? []}
              selected={picked}
              label={`channels to share with ${site.name}`}
              disabled={busy}
              onToggle={(slug) => setRequestChannels({ ...requestChannels, [site.id]: toggled(picked, slug) })}
            />
            <div className="partners-item_actions">
              <button
                type="button"
                className="partners-button"
                disabled={busy}
                onClick={() => void run(() => chatApi.acceptSite(site.id, picked), setSites)}
              >
                <CheckIcon className="partners-button_icon" />
                approve
              </button>
              <button
                type="button"
                className="partners-link partners-link--danger"
                disabled={busy}
                onClick={() => void run(() => chatApi.removeSite(site.id), setSites)}
              >
                decline
              </button>
            </div>
          </article>
        )
      })}

      {sites && approved.length === 0 && requests.length === 0 && <p className="partners_empty">No approved sites yet.</p>}
      {approved.length > 0 && <h3 className="partners_section">Approved</h3>}
      {approved.map((site) => {
        const status = siteStatus(site)
        const problem = site.error || (site.link?.status === 'error' ? site.link.error : '')
        return (
          <article key={site.id} className="partners-item">
            <header className="partners-item_head">
              <span className={`partners-dot partners-dot--${status.dot}`} />
              <span className="partners-item_name">{site.name}</span>
              <span className="partners-item_meta">{status.text}</span>
            </header>
            <p className="partners-item_url">{site.address}</p>
            {problem && <p className="partners_error">{problem}</p>}
            {!problem && status.text === 'waiting for them' && (
              <p className="partners-map_hint">
                They need to approve <strong>{sites?.you || 'your address'}</strong> on their site too.
              </p>
            )}

            <p className="partners-form_label">They can read</p>
            <ChannelChips
              channels={sites?.channels ?? []}
              selected={site.sharing}
              label={`channels shared with ${site.name}`}
              disabled={busy || site.partnerId === null}
              onToggle={(slug) => sharedWith(site, slug)}
            />

            {site.link && (
              <>
                <p className="partners-form_label">Their channels</p>
                <ChannelMapping
                  link={site.link}
                  localChannels={sites?.localChannels ?? []}
                  disabled={busy}
                  onMap={(channels) => site.link && mapSite(site.link, channels)}
                />
              </>
            )}

            <div className="partners-item_actions">
              <button
                type="button"
                className="partners-link"
                disabled={busy}
                onClick={() => void run(() => chatApi.resendSite(site.id), setSites)}
                title="send them a fresh token and ask for theirs again"
              >
                reconnect
              </button>
              <button
                type="button"
                className="partners-link partners-link--danger"
                disabled={busy}
                onClick={() => armOr(`site-${site.id}`, () => void run(() => chatApi.removeSite(site.id), setSites))}
              >
                <TrashIcon className="partners-link_icon" />
                {armed === `site-${site.id}` ? 'click again, their access ends now' : 'remove'}
              </button>
            </div>
          </article>
        )
      })}
    </>
  )

  const tokensPane = (
    <>
      <p className="partners_intro">
        For sites that don't run abstract. Make a token only for a site you approve, and send it to them privately.
        It's read-only, and they build on it with the SDK.
      </p>

      {revealed && (
        <div className="partners-reveal" role="status">
          <p className="partners-reveal_title">
            Token for <strong>{revealed.name}</strong>. Copy it now, it won't be shown again.
          </p>
          <CopyField label="api" value={`${window.location.origin}${API_PATH}`} />
          <CopyField label="token" value={revealed.token} />
          <button type="button" className="partners-link" onClick={() => setRevealed(null)}>
            done
          </button>
        </div>
      )}

      <form className="partners-form" onSubmit={createPartner}>
        <h3 className="partners-form_title">New token</h3>
        <input
          className="partners-input"
          value={partnerName}
          onChange={(event) => setPartnerName(event.target.value)}
          placeholder="their site's name"
          maxLength={40}
          aria-label="partner name"
        />
        <ChannelChips
          channels={partners?.channels ?? []}
          selected={partnerChannels}
          label="channels to share"
          onToggle={(slug) => setPartnerChannels(toggled(partnerChannels, slug))}
        />
        <button type="submit" className="partners-button" disabled={busy || !partnerName.trim()}>
          <PlusIcon className="partners-button_icon" />
          create token
        </button>
      </form>

      {partners?.partners.length === 0 && <p className="partners_empty">No manual tokens.</p>}

      {partners?.partners.map((partner) => (
        <article key={partner.id} className={`partners-item ${partner.active ? '' : 'partners-item--off'}`}>
          <header className="partners-item_head">
            <span className={`partners-dot partners-dot--${partner.active ? (partner.connected ? 'connected' : 'idle') : 'off'}`} />
            <span className="partners-item_name">{partner.name}</span>
            <span className="partners-item_meta">
              {partner.active ? (partner.connected ? `${partner.connected} live` : `last seen ${ago(partner.lastUsed, now)}`) : 'disabled'}
            </span>
          </header>
          <ChannelChips
            channels={partners.channels}
            selected={partner.channels}
            label={`channels shared with ${partner.name}`}
            disabled={busy}
            onToggle={(slug) =>
              void run(() => chatApi.updatePartner(partner.id, { channels: toggled(partner.channels, slug) }), setPartners)
            }
          />
          <div className="partners-item_actions">
            <button type="button" className="partners-link" disabled={busy} onClick={() => rotate(partner)}>
              {armed === `rotate-${partner.id}` ? 'click again, the old token stops working' : 'new token'}
            </button>
            <button
              type="button"
              className="partners-link"
              disabled={busy}
              onClick={() => void run(() => chatApi.updatePartner(partner.id, { active: !partner.active }), setPartners)}
            >
              {partner.active ? 'disable' : 'enable'}
            </button>
          </div>
        </article>
      ))}
    </>
  )

  const linksPane = (
    <>
      <p className="partners_intro">
        For sites that don't run abstract. Paste the partner API address and token they gave you. Their messages stay
        in their database, and this server only keeps the latest 100 per channel in memory.
      </p>

      <form className="partners-form" onSubmit={createLink}>
        <h3 className="partners-form_title">Link a chat</h3>
        <input
          className="partners-input"
          value={linkUrl}
          onChange={(event) => setLinkUrl(event.target.value)}
          placeholder="https://their-site.com/partner"
          inputMode="url"
          aria-label="their partner api url"
        />
        <input
          className="partners-input"
          value={linkToken}
          onChange={(event) => setLinkToken(event.target.value)}
          placeholder="the token they gave you"
          autoComplete="off"
          spellCheck={false}
          aria-label="their partner token"
        />
        <button type="submit" className="partners-button" disabled={busy || !linkUrl.trim() || !linkToken.trim()}>
          <LinkIcon className="partners-button_icon" />
          {busy ? 'connecting…' : 'connect'}
        </button>
      </form>

      {links?.links.length === 0 && <p className="partners_empty">No manual links.</p>}

      {links?.links.map((link) => {
        const status = link.active ? link.status : 'off'
        return (
          <article key={link.id} className={`partners-item ${link.active ? '' : 'partners-item--off'}`}>
            <header className="partners-item_head">
              <span className={`partners-dot partners-dot--${status}`} />
              <span className="partners-item_name">{link.name}</span>
              <span className="partners-item_meta">{STATUS_TEXT[status]}</span>
            </header>
            <p className="partners-item_url">{link.url}</p>
            {link.error && status === 'error' && <p className="partners_error">{link.error}</p>}

            <ChannelMapping
              link={link}
              localChannels={links.localChannels}
              disabled={busy}
              onMap={(channels) => void run(() => chatApi.updateLink(link.id, { channels }), setLinks)}
            />

            {tokenFor === link.id && (
              <form className="partners-token" onSubmit={(event) => saveToken(event, link)}>
                <input
                  className="partners-input"
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                  placeholder="new token"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={`new token for ${link.name}`}
                />
                <button type="submit" className="partners-button" disabled={busy || !tokenDraft.trim()}>
                  save
                </button>
              </form>
            )}

            <div className="partners-item_actions">
              <button
                type="button"
                className="partners-link"
                onClick={() => {
                  setTokenFor(tokenFor === link.id ? null : link.id)
                  setTokenDraft('')
                }}
              >
                {tokenFor === link.id ? 'cancel' : 'replace token'}
              </button>
              <button
                type="button"
                className="partners-link"
                disabled={busy}
                onClick={() => void run(() => chatApi.updateLink(link.id, { active: !link.active }), setLinks)}
              >
                {link.active ? 'disable' : 'enable'}
              </button>
              <button
                type="button"
                className="partners-link partners-link--danger"
                disabled={busy}
                onClick={() => armOr(`remove-${link.id}`, () => void run(() => chatApi.removeLink(link.id), setLinks))}
              >
                <TrashIcon className="partners-link_icon" />
                {armed === `remove-${link.id}` ? 'click again to remove' : 'remove'}
              </button>
            </div>
          </article>
        )
      })}
    </>
  )

  return (
    <div className="partners-scrim">
      <div ref={panelRef} className="partners" role="dialog" aria-modal="true" aria-labelledby="partners-title">
        <header className="partners_head">
          <h2 id="partners-title" className="partners_title">
            Partners
          </h2>
          <a className="partners-link" href={DOCS_PATH} target="_blank" rel="noreferrer">
            sdk docs
          </a>
          <button type="button" className="partners-icon" onClick={onClose} aria-label="close partners">
            <CloseIcon className="partners-icon_svg" />
          </button>
        </header>

        <div className="partners-tabs" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`partners-tab ${tab === item.id ? 'partners-tab--on' : ''}`}
              onClick={() => switchTab(item.id)}
            >
              {item.label}
              {item.id === 'sites' && requests.length > 0 && <span className="partners-tab_count">{requests.length}</span>}
            </button>
          ))}
        </div>

        <div className="partners_body">
          {error && (
            <p className="partners_error" role="alert">
              {error}
            </p>
          )}
          {tab === 'sites' ? sitesPane : tab === 'tokens' ? tokensPane : linksPane}
        </div>
      </div>
    </div>
  )
}
