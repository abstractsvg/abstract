# Abstract

This directory is the source for the current production app at `/opt/abstract`.
The repository's top-level `main/`, infrastructure and services are retained legacy components.
Remote-desktop development belongs on `abstract-rdp`, not in this production directory.

## Wisp relay key

The browsing service's Wisp relay is keyed. The client connects to `/wisp/<key>/`, and with Mullvad
on to `/mwisp/<key>/<location>/`. The server refuses any other `/wisp/` or `/mwisp/` upgrade, and
the front proxy on amph (abulxt's `deploy/openresty`) returns 403 for them too.

The key is abulxt's `gateKeys.wisp`, so the old abulxt static builds' `/wisp/<key>/` keeps working.
Set it in `.env.local` as `VITE_WISP_KEY`. The build bakes it into the client and the server reads
it at runtime, so rebuild and restart after changing it. Never commit it. The key ships in the
client bundle (inside estrogen's VM bytecode, but readable by anyone who runs the page), so it keeps
out other sites and casual scanners. It does not keep out anyone who loads the page. The Roblox host
page (`/blox/`, `webblox/host.js`) is not built by Vite; `server/blox.ts` fills its `RELAY_PATH` with
the keyed path as it serves it. Leave it unset for local development, and every path is accepted.

The server listens on `127.0.0.1` (`HOST` overrides it), so the relay is reachable only through
the front proxy.

## Build protection (estrogen)

`npm run build` runs `tsc -b` and [scripts/build.mjs](scripts/build.mjs) with protection enabled
([@sysce/estrogen](https://www.npmjs.com/package/@sysce/estrogen), pinned to 0.5.8). It builds into
a fresh temporary directory, protects the output and verifies coverage before publishing it to
`dist/`. Every served `.js`, `.mjs` and `.cjs` (the app chunks, `sw.js`, and the
proxy transports copied into `public/`) is compiled to its bytecode VM, with one shared runtime at
the root of `dist/`. Nothing is renamed, so the fixed paths (`/scram/`, `/controller/`, `/stomp/`,
...) still work. Three functions in `controller/controller.api.js` keep their source text, because
Scramjet stringifies its codec and rebuilds it with `Function()`; the build prints them.

- `npm run build:native` builds without estrogen, for debugging. Never deploy it.
- `npm run check:protect` runs estrogen's passes and canary check over `dist/` without writing.
- The wrapper always protects fresh Vite output; estrogen skips already-protected files.
- Bundler source maps never ship: estrogen strips `sourceMappingURL` and writes no map.

Vite hashes files before protection changes their bytes. Each build therefore uses a fresh
`assets/<release-id>/` namespace; never reuse a release path with different contents. Publication
copies dependencies first and atomically replaces entry HTML last. Old chunks and shared runtimes
remain available for cached pages. Deploy without deleting the existing `dist/` contents. Retained
releases consume disk space; only prune them after their cache lifetime and active clients expire.
Missing scripts, styles and asset paths return a non-cacheable 404, never the SPA document.

Use Node 24.2 or newer. Run `npm test`, `npm run build` and `npm run check:protect` before deployment.
The `Check Abstract app` workflow validates this directory; it does not deploy. The legacy deployment
workflow triggers only for legacy source/infrastructure changes or an explicit manual dispatch.

Files served outside `dist/` are not protected: `webblox/` (the `/blox/` host page) and `svg/`.

## Cross-origin isolated browsing

A proxied site that sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy`
(Blockshooter, which needs `SharedArrayBuffer`) works only inside a cross-origin isolated page.
Isolation blocks cross-origin content that sends no CORP (hCaptcha, game frames, ads), so the app is
not isolated. Scramjet strips those headers, so a plugin on each tab (`IsolationWatch`,
`src/scramjet-engine.ts`) reads them from the raw response (`hooks.fetch.preresponse`). When such a
site becomes a tab's top-level page, the app reopens the browser as its isolated page,
`/?isolated#<url>`, which the server sends with COOP and COEP and without the ad tag. There Scramjet
sets COOP and COEP on proxied documents and workers itself. Leaving the browser from there is a full
page load back to the app. Every other non-HTML file the server sends has
`Cross-Origin-Embedder-Policy: require-corp`, because an isolated page blocks workers without it.
STomp handles the headers itself and works on the isolated page, but it does not trigger the reopen.

Scramjet 2 (2.0.67-alpha.1) still resolves a relative `<base href>` against the origin in its client's
base for rewriting URLs. The build patches `public/scram/scramjet*.js` for it (`server/proxy.ts`) and
fails if the code no longer matches.

## hCaptcha setup

Chat signups, sign-ins, and AI requests require hCaptcha. The server rejects these requests until both hCaptcha keys are configured.

1. Create an hCaptcha account and add a site for each environment you use.
2. Add the production hostname (and `localhost` for local development) to that site's allowed hostnames.
3. Copy its site key and secret key into the server's `.env.local` file:

   ```env
   ai_hcaptcha_site_key=your-site-key
   ai_hcaptcha_secret_key=your-secret-key
   ```

4. Keep the secret key on the server. Do not add it to frontend environment variables or commit it.
5. Restart the server and try creating an account, signing in, and sending an AI message. hCaptcha can show a challenge if it needs one.

The site key is public and is served to the browser. The secret stays in `.env.local`; the server verifies each one-use response with hCaptcha.

## Chat moderation and advertising

Chat checks new local room posts, direct messages, edits and announcements before saving or broadcasting them. The server can send anonymous requests or use the optional `ai_key` credential. The moderator requests `gpt-6-luna` using the existing DeepAI chat transport. Only an explicit ALLOW releases the message. Provider errors, timeouts and unrecognized responses return a retryable error. Verify both an allowed message and a policy violation against your DeepAI account before rollout. The same message policy covers linked-channel text before display. Admins and owners can page through stored channel, direct and group messages. System information, Wisp details and AI budget changes require an owner session.

The public policies are at `/terms.html` and `/privacy.html`. Participating public app pages share
two RevIQ placements (`left-rail-1` and `right-rail-1`, both 300x250). There is no additional home
banner. Wide layouts reserve a rail only when a placement is filled; smaller layouts put the units
below the content. Empty units and rails collapse instead of leaving blank placeholders. The script
loads once, after the informational startup notice, not in background, legal or isolated-browser
documents. Advertising opt-outs and Global Privacy Control prevent loading; analytics remains opt-in.
The notice appears once per tab session, without a second automatic update notice.

RevIQ onboarding still requires the approved domain, publisher-specific tag, consent integration
and seller records. Disable automatic anchor, interstitial, rewarded and custom overlay formats in
the publisher configuration to enforce **two total ads**, rather than just two app placements.
The [public management API](https://dash.rev.iq/api/v1/pub/docs) exposes token verification and revenue
reporting, not ad-format configuration; its token cannot change those settings through that API.

## Admin operations integrations

The Admin dashboard's Operations tabs use optional server-side credentials. Set them in the root `.env.local` and restart the server. The browser only receives whether each provider is configured; credentials are never returned by the admin API.

### Cloudflare

Create a Cloudflare API token scoped to only the zones you manage. Grant Zone Read, DNS Write, and Cache Purge. Put the token in `CLOUDFLARE_API_TOKEN`. The dashboard can list zones, view and edit DNS records, and purge an individual URL from a selected zone. It does not expose full-zone cache purge.

### Spaceship

Create an API key in Spaceship API Manager and use the narrow `domains:read`, `dnsrecords:read`, and `dnsrecords:write` permissions. Set `SPACESHIP_API_KEY` and `SPACESHIP_API_SECRET`. The dashboard lists domain status and expiry and can read, add/update, and delete DNS records. It does not expose purchases, transfers, billing, or renewals.

Wisp status and pausing new proxy connections work without provider credentials. Server logs in the dashboard are the last 500 application HTTP/admin events held in memory; they reset on restart and do not include reverse-proxy or operating-system logs.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
