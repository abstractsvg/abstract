import { statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

export function findStaticFile(root: string, pathname: string) {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
  if (!decoded.startsWith('/') || decoded.includes('\0')) return null
  const file = resolve(root, `.${decoded}`)
  if (file !== root && !file.startsWith(root + sep)) return null
  if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file
  const extension = extname(decoded).toLowerCase()
  // A missing module is not a SPA navigation: returning HTML also poisons CDN caches.
  if ((extension && extension !== '.html') || /^\/(assets|api)\//.test(decoded)) return null
  const index = resolve(root, 'index.html')
  return statSync(index, { throwIfNoEntry: false })?.isFile() ? index : null
}
