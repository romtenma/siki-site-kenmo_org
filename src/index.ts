// Siki site plugin for 嫌儲.org (kenmo.org) and 00c.org, 2ch-compatible boards on one
// server software.
//
//   https://<host>/<board>/                           → board
//   https://<host>/test/read.cgi/<board>/<key>/[<n>]  → thread [post n]
//   https://<host>/<board>/dat/<key>.dat              → thread
//
// References use the same host, board and key as the built-in interpreter, so its logs
// (sites kenmo.org and 00c.org) continue.
//
// Reading: SETTING.TXT, lastmodify.txt (subject.txt when it cannot be read) and the dat in
// Shift_JIS, with the parts in @romtenma/siki-site-plugin-sdk/bbs2ch. A reporter's name at the end
// of a title ("… [xxx★]") becomes the thread's author, as the built-in did. A dat that has
// gone to the past log is redirected to /<board>/kako/…; the past-log warehouse is
// /<board>/dat/9244000000.dat.
// Writing: /test/bbs.cgi with the fields Siki's built-in 2ch writing sent.
// See docs/Site_Plugin_2ch_Compatible_Plan.md §11 in the Siki repository.

import type {
  ArchivePage, BoardInfo, BoardRef, PostContext, PostDraft, PostResult, SiteContext,
  SitePlugin, SiteRef, ThreadDraft, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'
import {
  boardInfoOf, decodeEntities, kakoPath, parseDat, parseSetting, parseSubject, plainText, postForm, readDat, sendPost,
} from '@romtenma/siki-site-plugin-sdk/bbs2ch'

export const HOSTS = ['kenmo.org', '00c.org']
const ENCODING = 'cp932'

const BOARD_RE = /^[A-Za-z0-9_]{1,64}$/
/** Path names that are not boards (the built-in's ignore_board). */
const NOT_BOARDS = new Set(['test', 'search', 'login', 'auth', 'cert', 'kako', 'sparrow'])
const KEY_RE = /^\d{9,10}$/
/** The board's past-log warehouse, a dat of its own. */
export const WAREHOUSE_KEY = '9244000000'

const hostOk = (host: string) => HOSTS.includes(host)
const boardOk = (board: string) => BOARD_RE.test(board) && !NOT_BOARDS.has(board.toLowerCase())
const refOk = (ref: SiteRef) => hostOk(ref.host) && boardOk(ref.board) && (ref.type === 'board' || KEY_RE.test(ref.threadkey))

export const boardUrl = (host: string, board: string) => `https://${host}/${board}/`
export const threadUrl = (host: string, board: string, key: string, res?: number) => `https://${host}/test/read.cgi/${board}/${key}/${res ? res : ''}`
export const datUrl = (host: string, board: string, key: string) => `https://${host}/${board}/dat/${key}.dat`
export const kakoUrl = (host: string, board: string, key: string) => `https://${host}/${kakoPath(board, key)}`
export const writeUrl = (host: string) => `https://${host}/test/bbs.cgi`

const fetchText = (ctx: SiteContext, url: string) => ctx.fetch(url, { encoding: ENCODING })

/** A title's "… [xxx★]" ending as the reporter's name, as the built-in's board list split it. */
export function splitReporter(title: string): { title: string, author?: string } {
  const m = title.match(/^(.*)\s\[([^\]]*?★)\]$/)
  return m && m[1].trim() ? { title: m[1].trim(), author: m[2] } : { title }
}

/**
 * A dat title's ending as its author, as the built-in's thread title did: "… [xxx★]" or
 * "… [12345]" (five digits or more; a BE number), after one or two spaces. Another
 * bracket stays in the title.
 */
export function splitThreadTitle(title: string): { title: string, author?: string } {
  const m = title.match(/^(.+?)\s{1,2}\[([^[\]]*?)\]$/)
  if (!m || !(/^\d{5,}$/.test(m[2]) || m[2].endsWith('★'))) return { title }
  return { title: m[1].trim(), author: m[2] }
}

/**
 * lastmodify.txt: <key>.dat<>title<>count<>…<>last post (unix seconds)<>date<>…. Titles
 * become plain text with the reporter's name taken off as the author.
 */
export function parseLastmodify(text: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  for (const line of text.split(/\r?\n/)) {
    const [file = '', rawTitle = '', count = '', , , last = ''] = line.split('<>')
    const key = file.match(/^(\d{9,10})\.dat$/)?.[1]
    if (!key || !/^\d+$/.test(count)) continue
    const { title, author } = splitReporter(plainText(rawTitle))
    if (!title) continue
    const updated = Number(last)
    rows.push({
      threadkey: key, title, resCount: Number(count), createdAt: Number(key) * 1000,
      ...(Number.isInteger(updated) && updated > 0 ? { updatedAt: updated * 1000 } : {}),
      ...(author ? { author } : {}),
    })
  }
  return rows
}

/** subject.txt rows, with the reporter's name taken off as in lastmodify.txt. */
export function parseSubjectRows(text: string): ThreadRow[] {
  return parseSubject(text).map(row => {
    const { title, author } = splitReporter(row.title)
    return title ? { ...row, title, ...(author ? { author } : {}) } : row
  })
}

/** The posts of dat text whose first line is post `from`, with the title's author split off. */
export function parseThread(text: string, from = 1): { posts: ThreadPage['posts'], title?: string, author?: string } {
  const { posts } = parseDat(text, from)
  if (from !== 1) return { posts }
  const subject = text.slice(0, text.indexOf('\n') < 0 ? undefined : text.indexOf('\n')).replace(/\r$/, '').split('<>')[4]
  if (!subject) return { posts }
  // As the built-in: the split runs on the title before spaces are folded.
  const raw = decodeEntities(subject.replace(/<[^>]*>/g, '')).replace(/[\t ]+$/, '')
  const { title, author } = splitThreadTitle(raw)
  const plain = plainText(title)
  return { posts, ...(plain ? { title: plain } : {}), ...(author ? { author: plainText(author) } : {}) }
}

/** The past-log warehouse: <><>date ID<> title (count)<br>https://…/test/read.cgi/<board>/<key>/ <>. */
export function parseWarehouse(text: string, board: string): ThreadRow[] {
  const threads: ThreadRow[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split(/<>|<br>/)
    if (parts.length < 5) continue
    const t = parts[4].trim().match(/\/test\/read\.cgi\/([^/]+)\/(\d{9,10})\/?/)
    if (!t || t[1] !== board || seen.has(t[2])) continue
    const field = plainText(parts[3])
    const count = field.match(/\((\d+)\)$/)
    const title = field.replace(/\s*\(\d+\)$/, '').trim()
    if (!title) continue
    threads.push({ threadkey: t[2], title, resCount: count ? Number(count[1]) : 0 })
    seen.add(t[2])
  }
  return threads
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    const host = url.hostname.toLowerCase()
    if (!hostOk(host) || !/^https?:$/.test(url.protocol)) return null
    const path = url.pathname
    const read = path.match(/^\/test\/read\.cgi\/([^/]+)\/(\d{9,10})(?:\/(.*))?$/)
    if (read) {
      const [, board, threadkey, rest] = read
      if (!boardOk(board)) return null
      // …/5, …/5-10, …/5n name post 5; l50 and -100 name no single post.
      const n = Number(rest?.match(/^(\d+)(?:[-n,]|$)/)?.[1] ?? 0)
      return { type: 'thread', host, board, threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const dat = path.match(/^\/([^/]+)\/(?:dat|kako\/\d{4}\/\d{5})\/(\d{9,10})\.dat$/)
    if (dat) return boardOk(dat[1]) ? { type: 'thread', host, board: dat[1], threadkey: dat[2] } : null
    const board = path.match(/^\/([^/]+)\/?(?:index\.html?|subback\.html)?$/)
    if (board && boardOk(board[1])) return { type: 'board', host, board: board[1] }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board' ? boardUrl(ref.host, ref.board) : threadUrl(ref.host, ref.board, ref.threadkey, ref.res)
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const res = await fetchText(ctx, `${boardUrl(ref.host, ref.board)}SETTING.TXT`)
    return res.status === 200 ? boardInfoOf(parseSetting(res.text)) : {}
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const base = boardUrl(ref.host, ref.board)
    const last = await fetchText(ctx, `${base}lastmodify.txt`)
    if (last.status === 200) return parseLastmodify(last.text)
    ctx.log.info(`${base}lastmodify.txt answered HTTP ${last.status}; reading subject.txt`)
    const res = await fetchText(ctx, `${base}subject.txt`)
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    return parseSubjectRows(res.text)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    return readDat(opts, ctx, {
      url: datUrl(ref.host, ref.board, ref.threadkey),
      kakoUrl: kakoUrl(ref.host, ref.board, ref.threadkey),
      encoding: ENCODING,
      parse: parseThread,
    })
  },

  async getArchive(ref: BoardRef, _page: number, ctx: SiteContext): Promise<ArchivePage> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const ranges = [{ page: 0, label: 'kako' }]
    const res = await fetchText(ctx, datUrl(ref.host, ref.board, WAREHOUSE_KEY))
    if (res.status !== 200) return { page: 0, ranges, threads: [] }
    return { page: 0, ranges, threads: parseWarehouse(res.text, ref.board) }
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!refOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      return sendPost(ctx, {
        url: writeUrl(ref.host),
        referer: threadUrl(ref.host, ref.board, ref.threadkey),
        form: postForm(draft, { board: ref.board, threadkey: ref.threadkey }),
        confirmed: draft.confirmed,
        domains: HOSTS,
      })
    },

    async createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
      if (!refOk(ref)) return { status: 'error', message: '板の URL が正しくありません' }
      return sendPost(ctx, {
        url: writeUrl(ref.host),
        referer: boardUrl(ref.host, ref.board),
        form: postForm(draft, { board: ref.board, subject: draft.subject }),
        confirmed: draft.confirmed,
        domains: HOSTS,
      })
    },
  },
}

export default plugin
