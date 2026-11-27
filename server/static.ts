import { statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

// A path the filesystem rejects (ENAMETOOLONG from a proxied page asking for a data: URL under
// /~/sj/, ENOTDIR, EACCES) is a missing file. Before 2026-11-26 the error escaped the request
// handler and took the whole server down, with every open Wisp socket.
function isFile(file: string) {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false
  } catch {
    return false
  }
}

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
  if (isFile(file)) return file
  const extension = extname(decoded).toLowerCase()
  // A missing module is not a SPA navigation: returning HTML also poisons CDN caches.
  if ((extension && extension !== '.html') || /^\/(assets|api)\//.test(decoded)) return null
  const index = resolve(root, 'index.html')
  return isFile(index) ? index : null
}
