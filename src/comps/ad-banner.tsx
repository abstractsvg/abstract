import './ad-banner.css'

// Adsterra 728x90 banner. It runs inside an isolated iframe document so the
// vendor loader executes exactly as it would on a plain HTML page: its own
// injection and its Referer-gated request both work, which a single-page app's
// live DOM otherwise breaks. If the slot stays empty, the unit has no fill yet
// (new key / geo) or the browser is blocking the ad vendor.
const AD_KEY = '427133cdb2bc5dec94ac6f7e840c3efc'

const AD_DOC =
  `<!doctype html><html><head><meta charset="utf-8">` +
  `<style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}</style></head><body>` +
  `<script>atOptions={'key':'${AD_KEY}','format':'iframe','height':90,'width':728,'params':{}};</script>` +
  `<script src="https://bicea.org/22/${AD_KEY}"></script>` +
  `</body></html>`

function AdBanner() {
  return (
    <aside className="ad-banner" aria-label="advertisement">
      <span className="ad-banner_label">advertisement</span>
      <iframe className="ad-banner_frame" title="advertisement" width={728} height={90} sandbox="allow-scripts allow-popups" scrolling="no" srcDoc={AD_DOC} />
    </aside>
  )
}

export default AdBanner
