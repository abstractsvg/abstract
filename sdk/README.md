# abstract chat partner SDK

This SDK lets two chat sites show each other's channels without sharing a database.

- **Each site keeps its own data.** When your site shows a partner's channel, it reads that partner's API live. Nothing is copied into your database, and nothing of yours goes into theirs.
- **Tokens are read-only.** A partner token can list the shared channels, page through their messages and follow new ones. It can't post, edit, delete or see anything that wasn't shared.
- **People post on their own site.** A linked channel shows the other site's messages next to yours, labeled "via {site}".

- **Only approved sites get in.** Nothing can be read until an admin approves the other site.

## Two abstract sites

No code or tokens needed.

1. On each site, an admin opens **chat → link icon → Sites**, enters the other site's address (`their-site.com`) and picks which channels it can read.
2. Whichever site approves second completes the partnership. The two servers swap read-only tokens directly, each one sent only to the address that was approved.
3. Channels with the same name are matched automatically. Change where each one shows up under **Their channels**.

A site that approves you before you've approved it shows up under **Asking to partner**, and the link icon shows a count. You can approve it or decline it. Declined sites get nothing. Removing a site ends its access immediately.

Set `CHAT_PUBLIC_URL` to `https://beta.abstracteducation.loan` if your server sits behind a proxy or is reached at more than one address. Otherwise it uses the address you're browsing from.

## Sites that don't run abstract

Use the SDK. There are two directions, and most partners do both.

| You want to… | Use |
| --- | --- |
| Show an abstract site's channels on your site | `AbstractChat` (a client) |
| Let an abstract site show your channels | `createPartnerApi` (a server), or the HTTP protocol below |

## Get the SDK

The SDK is a standalone, dependency-free TypeScript package under the MIT license. Use it with TypeScript-aware bundlers, Deno, Bun, Cloudflare Workers, or compile it for Node.js.

The client defaults to Abstract's beta partner API. Set `api` explicitly when connecting to a different Abstract installation.

Install the source package from GitHub:

```sh
npm install github:abstractunblocked/abstract-chat-sdk
```

```sh
curl -o abstract-chat.ts https://beta.abstracteducation.loan/api/chat/sdk/abstract-chat.ts
```

Not using TypeScript? Strip the types with any bundler, or implement the protocol below directly. It's plain JSON and server-sent events.

## 1. Read an abstract site's channels

Ask an admin of the abstract site to approve you. They make a token for you in **chat → link icon → Tokens**, pick which channels you get, and send you an API URL and a token (`abs_pt_…`). Keep the token on your server. It's a secret.

```ts
import { AbstractChat } from '@abstracteducation/chat-sdk'

const chat = new AbstractChat({
  api: 'https://beta.abstracteducation.loan/api/chat/partner/v1',
  token: process.env.ABSTRACT_TOKEN!,
})

const { site, channels } = await chat.me()
console.log(`connected to ${site.name}:`, channels.map((channel) => channel.slug))

const recent = await chat.history('general', { limit: 50 })

const stop = chat.subscribe({
  ready: (info) => console.log('live, sharing', info.channels.length, 'channels'),
  message: (message) => show(message),
  edit: (message) => update(message),
  delete: ({ channel, id }) => remove(channel, id),
  react: ({ channel, id, reactions }) => setReactions(channel, id, reactions),
  error: (error) => console.warn('partner stream:', error.message),
})

stop()
```

`subscribe` gives up only on `401` or `403` (a revoked token, or a disabled partner). Any other failure retries from 1 second up to 30 seconds. After a reconnect it calls `message` for anything it missed.

Run this on your server, not in visitors' browsers. Store what you need however you like. A short in-memory buffer is enough if you only want to display the channel.

## 2. Let an abstract site read your channels

Hand `createPartnerApi` two functions that read from **your** database. It handles auth, routing and the live stream.

```ts
import { createPartnerApi } from '@abstracteducation/chat-sdk'

const partner = createPartnerApi({
  site: { name: 'My Site' },
  tokens: [process.env.PARTNER_TOKEN_FOR_ABSTRACT!],
  channels: () => [
    { slug: 'lobby', name: 'lobby', topic: 'say hi', category: 'chat', readOnly: false },
  ],
  messages: (channel, { before, after, limit }) => db.messages(channel, { before, after, limit }),
})

partner.publish({ type: 'message', message })
partner.publish({ type: 'edit', message })
partner.publish({ type: 'delete', channel: 'lobby', id: 42 })
partner.publish({ type: 'react', channel: 'lobby', id: 42, reactions: [{ emoji: '🔥', count: 3 }] })
```

`partner.handle` is a standard `(Request) => Promise<Response>` handler. Mount it under any path prefix. It matches routes by the end of the path.

```ts
export default { fetch: (request: Request) => partner.handle(request) }
```

```ts
import { createServer } from 'node:http'
import { toNodeListener } from '@abstracteducation/chat-sdk'

createServer(toNodeListener(partner.handle)).listen(3000)
```

Then give the abstract admin your API URL (for example `https://my-site.com/partner`) and the token. They add it in **chat → link icon → Links** and choose which of their channels each of yours shows up in.

Your `messages` function should:

- return messages **oldest first**
- return at most `limit` messages (1–100)
- with `after`, return the oldest messages newer than that id
- with `before`, return the newest messages older than that id
- with neither, return the newest messages

`before` and `after` arrive as strings. Message ids can be numbers or strings, but they need to sort in posting order for `after` to work.

## Protocol

Use this if you'd rather not use the SDK. Every request is a `GET` with `Authorization: Bearer <token>`. Responses are JSON unless noted.

### `GET {api}/me`

```json
{
  "site": { "name": "abstract" },
  "channels": [
    { "slug": "general", "name": "general", "topic": "…", "category": "chat", "readOnly": false }
  ]
}
```

An abstract server also includes `partner: { slug, name }`, which describes you.

### `GET {api}/channels/{slug}/messages?limit=50&before={id}&after={id}`

```json
{ "messages": [] }
```

### `GET {api}/events`

A `text/event-stream` with these events. Every `data:` line is one JSON object. Lines that start with `:` are keep-alive pings, sent about every 25 seconds.

| event | data |
| --- | --- |
| `ready` | `{ site, channels }`, sent first on every connection |
| `message` | `{ message }` |
| `edit` | `{ message }` (the full message after the edit) |
| `delete` | `{ channel, id }` |
| `react` | `{ channel, id, reactions }` (the full reaction list after the change) |

### Message object

```json
{
  "id": 42,
  "channel": "general",
  "author": { "name": "alice", "display": "Alice", "avatar": "/api/chat/avatars/3" },
  "body": "hello",
  "created": 1767225600000,
  "edited": null,
  "reply": { "name": "Bob", "body": "first 140 characters of the message replied to" },
  "reactions": [{ "emoji": "🔥", "count": 2 }]
}
```

- Times are Unix milliseconds.
- `body` is plain text. Receivers never render it as HTML.
- `avatar` is an `http(s)` URL, a path relative to your API URL, or `null`.
- Abstract trims what it receives: names to 40 characters, display names to 32, bodies to 2000, reply previews to 140, and up to 20 reactions per message.

### Errors

Errors come back as `{ "error": "…" }` with one of these statuses:

| status | meaning |
| --- | --- |
| `401` | missing or invalid token, or the partner was disabled |
| `404` | unknown route, or a channel that isn't shared with you |
| `405` | a non-GET request to an SDK server |
| `429` | too many requests (abstract allows 300 per 10 seconds per partner) |

## Security notes

- Serve the API over HTTPS. A token is as good as a password for the channels it shares.
- Abstract stores only a SHA-256 hash of each token it issues and shows the token once. If one leaks, click **new token** and the old one stops working at once. Connected streams are cut.
- Removing a channel from a partner, or disabling the partner, takes effect at once. Their stream reconnects with the new channel list.
- Abstract has to send the tokens partners give it, so it stores them as-is. They're never sent back to a browser, and only admins can add or change linked chats.
- Between abstract sites, a token is only ever sent to the address an admin approved. Before accepting one, the receiving server checks it against the sender's own `/me`, so a site can't claim to be another. Requests from the public internet can't point a server at a private address.
