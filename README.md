# Abstract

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

`npm run build` runs `tsc -b`, `vite build`, then `estrogen -c estrogen.toml dist`
([@sysce/estrogen](https://www.npmjs.com/package/@sysce/estrogen), pinned to 0.5.5). estrogen
rewrites `dist/` in place: every served `.js`, `.mjs` and `.cjs` (the app chunks, `sw.js`, and the
proxy transports copied into `public/`) is compiled to its bytecode VM, with one shared runtime at
the root of `dist/`. Nothing is renamed, so the fixed paths (`/scram/`, `/controller/`, `/stomp/`,
...) still work. Three functions in `controller/controller.api.js` keep their source text, because
Scramjet stringifies its codec and rebuilds it with `Function()`; the build prints them.

- `npm run build:native` builds without estrogen, for debugging. Never deploy it.
- `npm run check:protect` runs estrogen's passes and canary check over `dist/` without writing.
- estrogen skips files it already wrote, so run it once over a fresh `vite build`, never twice.
- Bundler source maps never ship: estrogen strips `sourceMappingURL` and writes no map.

Files served outside `dist/` are not protected: `webblox/` (the `/blox/` host page) and `svg/`.

## Cross-origin isolated browsing (not ported to Scramjet 2)

The isolated browser page (`/?isolated`, for proxied sites that send COOP and COEP and need
`SharedArrayBuffer`, Blockshooter for one) was built on Scramjet 1's service worker hooks. The move to
the Scramjet 2 controller (`controller.sw.js`, `src/scramjet-engine.ts`) dropped it, so those sites
do not get `SharedArrayBuffer` on Scramjet. Porting it needs the controller's response hook.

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

The public policies are at `/terms.html` and `/privacy.html`. Visitors can enable the existing home banner and Google Analytics independently. RevIQ onboarding still requires the approved domain, publisher-specific tag, consent integration and any seller records supplied for that account.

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
