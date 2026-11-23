# Abstract SVG loader

`index.svg` is a self-contained SVG whose `<foreignObject>` holds a tiny HTML
app. Opened in a browser it finds a reachable Abstract mirror and loads the site
in a full-page iframe. It's an unblock-friendly entry point: `.svg` is allowed in
many places a normal page isn't, and the file can be hosted on a CDN that's hard
to block.

## How it works

1. The mirror URLs are XOR+base64 obfuscated in the `M` array (key `K`).
2. On load it decodes them, then CORS-probes each mirror's root in a staggered
   race (1.2s apart, 8s timeout), keeping the first that returns HTML containing
   `id="root"` (the Abstract app shell).
3. It iframes that mirror. The last working mirror is remembered in
   `localStorage` and tried first next time.
4. `?direct` redirects to the mirror instead of iframing it.

## Hosting

Host `index.svg` anywhere that serves it over HTTPS with CORS. The classic spot
is a GitHub repo via jsDelivr, e.g. push this folder to a repo and open:

```
https://cdn.jsdelivr.net/gh/<you>/<repo>@main/index.svg
```

jsDelivr sets `Access-Control-Allow-Origin: *`, so the file loads from anywhere.

## Requirement: CORS on the mirrors

The probe reads each mirror's HTML cross-origin, so every mirror origin must send
`Access-Control-Allow-Origin`. The Abstract app now sets it on its static/SPA
responses (not the API), so `abstracteducation.loan` and `beta.` both work.

## Changing mirrors

Edit `encode.mjs` (mirror list and, if you want, the key `K`), run
`node svg/encode.mjs`, and paste the printed `var K=...,M=[...]` over the same
line in `index.svg`.
