import { useState, type ReactNode } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { CheckIcon, CopyIcon } from './icons'

type Block =
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' }
  | { kind: 'math'; text: string }
  | { kind: 'paragraph'; text: string }

const FENCE = /^\s*```/
const HEADING = /^(#{1,4})\s+(.*)$/
const BULLET = /^\s*[-*+]\s+/
const NUMBERED = /^\s*(\d+)[.)]\s+/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const MATH_INLINE = /(\\\([\s\S]+?\\\)|\$[^$\n]+\$)/g

const startsBlock = (line: string) =>
  FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || NUMBERED.test(line) || line.startsWith('>') || RULE.test(line)

function parse(source: string): Block[] {
  const blocks: Block[] = []
  const lines = source.replace(/\r/g, '').split('\n')
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    if (FENCE.test(line)) {
      const lang = line.trim().slice(3).trim()
      const body: string[] = []
      index++
      while (index < lines.length && !FENCE.test(lines[index])) body.push(lines[index++])
      index++
      blocks.push({ kind: 'code', lang, text: body.join('\n') })
      continue
    }

    if (!line.trim()) {
      index++
      continue
    }

    if (line.trim().startsWith('\\[') || line.trim().startsWith('$$')) {
      const opening = line.trim().startsWith('\\[') ? '\\[' : '$$'
      const closing = opening === '\\[' ? '\\]' : '$$'
      const first = line.trim().slice(opening.length)
      if (first.includes(closing)) {
        blocks.push({ kind: 'math', text: first.slice(0, first.indexOf(closing)).trim() })
        index++
        continue
      }
      const body = [first]
      index++
      while (index < lines.length && !lines[index].includes(closing)) body.push(lines[index++])
      if (index < lines.length) {
        const end = body.length ? lines[index].indexOf(closing) : 0
        if (end > 0) body.push(lines[index].slice(0, end))
        index++
      }
      blocks.push({ kind: 'math', text: body.join('\n').trim() })
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
      index++
      continue
    }

    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' })
      index++
      continue
    }

    if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = NUMBERED.test(line)
      const marker = ordered ? NUMBERED : BULLET
      const start = ordered ? Number(line.match(NUMBERED)?.[1] ?? 1) : 1
      const items: string[] = []
      while (index < lines.length && marker.test(lines[index])) {
        items.push(lines[index].replace(marker, ''))
        index++
      }
      blocks.push({ kind: 'list', ordered, start, items })
      continue
    }

    if (line.startsWith('>')) {
      const quote: string[] = []
      while (index < lines.length && lines[index].startsWith('>')) {
        quote.push(lines[index].replace(/^>\s?/, ''))
        index++
      }
      blocks.push({ kind: 'quote', text: quote.join('\n') })
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && lines[index].trim() && (paragraph.length === 0 || !startsBlock(lines[index]))) {
      paragraph.push(lines[index])
      index++
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') })
  }

  return blocks
}

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(!\[[^\]\n]*\]\((?:https?:\/\/[^\s)]+|data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+)\))|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g

const IMAGE_TYPES: Record<string, string> = { png: 'png', jpeg: 'jpg', jpg: 'jpg', webp: 'webp', gif: 'gif' }

function saveName(alt: string, url: string) {
  const type = url.match(/^data:image\/(\w+)/)?.[1] ?? 'png'
  const base = alt.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image'
  return `${base}.${IMAGE_TYPES[type] ?? 'png'}`
}

type LinkHandler = (url: string) => void

function inline(text: string, key: string, onLink: LinkHandler): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(INLINE)) {
    const [token] = match
    const at = match.index
    const id = `${key}.${at}`
    if (at > last) nodes.push(text.slice(last, at))
    if (match[1]) nodes.push(<code key={id}>{token.slice(1, -1)}</code>)
    else if (match[2]) nodes.push(<strong key={id}>{inline(token.slice(2, -2), id, onLink)}</strong>)
    else if (match[3]) nodes.push(<em key={id}>{token.slice(1, -1)}</em>)
    else if (match[4]) {
      const split = token.indexOf('](')
      const alt = token.slice(2, split)
      const url = token.slice(split + 2, -1)
      nodes.push(
        <span key={id} className="md-image">
          <img src={url} alt={alt} loading="lazy" />
          {url.startsWith('data:') && (
            <a className="md-image_save" href={url} download={saveName(alt, url)}>
              save image
            </a>
          )}
        </span>,
      )
    } else {
      const split = token.indexOf('](')
      const url = token.slice(split + 2, -1)
      nodes.push(
        <a
          key={id}
          href={url}
          onClick={(event) => {
            event.preventDefault()
            onLink(url)
          }}
        >
          {token.slice(1, split)}
        </a>,
      )
    }
    last = at + token.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function formattedInline(text: string, key: string, onLink: LinkHandler): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(MATH_INLINE)) {
    const token = match[0]
    const at = match.index
    if (at > last) nodes.push(...inline(text.slice(last, at), `${key}.${last}`, onLink))
    const expression = token.startsWith('\\(') ? token.slice(2, -2) : token.slice(1, -1)
    nodes.push(
      <span
        key={`${key}.math${at}`}
        className="md-math-inline"
        dangerouslySetInnerHTML={{ __html: katex.renderToString(expression, { throwOnError: false }) }}
      />,
    )
    last = at + token.length
  }
  if (last < text.length) nodes.push(...inline(text.slice(last), `${key}.${last}`, onLink))
  return nodes
}

function lines(text: string, key: string, onLink: LinkHandler) {
  return text.split('\n').flatMap((line, index) => [
    ...(index > 0 ? [<br key={`${key}.br${index}`} />] : []),
    ...formattedInline(line, `${key}.${index}`, onLink),
  ])
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }

  return (
    <div className="md-code">
      <div className="md-code_bar">
        <span>{lang || 'code'}</span>
        <button type="button" className="md-code_copy" onClick={copy}>
          {copied ? <CheckIcon className="md-code_icon" /> : <CopyIcon className="md-code_icon" />}
          {copied ? 'copied' : 'copy'}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  )
}

function Markdown({ text, onLink }: { text: string; onLink: LinkHandler }) {
  return (
    <div className="md">
      {parse(text).map((block, index) => {
        const key = String(index)
        switch (block.kind) {
          case 'code':
            return <CodeBlock key={key} lang={block.lang} text={block.text} />
          case 'math':
            return (
              <div
                key={key}
                className="md-math-block"
                dangerouslySetInnerHTML={{ __html: katex.renderToString(block.text, { displayMode: true, throwOnError: false }) }}
              />
            )
          case 'heading':
            return block.level <= 2 ? (
              <h3 key={key}>{formattedInline(block.text, key, onLink)}</h3>
            ) : (
              <h4 key={key}>{formattedInline(block.text, key, onLink)}</h4>
            )
          case 'list': {
            const items = block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{formattedInline(item, `${key}.${itemIndex}`, onLink)}</li>
            ))
            return block.ordered ? (
              <ol key={key} start={block.start}>
                {items}
              </ol>
            ) : (
              <ul key={key}>{items}</ul>
            )
          }
          case 'quote':
            return <blockquote key={key}>{lines(block.text, key, onLink)}</blockquote>
          case 'rule':
            return <hr key={key} />
          case 'paragraph':
            return <p key={key}>{block.text.split('\n').flatMap((line, lineIndex) => [
              ...(lineIndex > 0 ? [<br key={`${key}.br${lineIndex}`} />] : []),
              ...formattedInline(line, `${key}.${lineIndex}`, onLink),
            ])}</p>
        }
      })}
    </div>
  )
}

export default Markdown
