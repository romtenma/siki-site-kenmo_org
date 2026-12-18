import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runArchive, runCreateThread, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import type { FetchInit } from '@romtenma/siki-site-plugin-sdk'
import plugin, { datUrl, kakoUrl, splitThreadTitle, WAREHOUSE_KEY, writeUrl } from '../src/index'

// lastmodify.txt, subject.txt, SETTING.TXT, the dat and the warehouse here are written in
// the form kenmo.org served them (December 2026) rather than copied, so the tests hold no
// one's posts. ctx.fetch gives text already decoded from Shift_JIS, so byte counts are
// made up but consistent.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const HOST = 'kenmo.org'
const KEY = '1765900000'
const board = { type: 'board', host: HOST, board: 'poverty' } as const
const thread = { type: 'thread', host: HOST, board: 'poverty', threadkey: KEY } as const
const THREAD_URL = `https://${HOST}/test/read.cgi/poverty/${KEY}/`
const DAT = datUrl(HOST, 'poverty', KEY)
const BASE = `https://${HOST}/poverty/`

const DAT_TEXT = [
  '非営利の名無し＠転載禁止<><>2026/12/17(木) 10:00:00.00 ID:AbCdEfGh0<> 本文 <br> 2行目 <>ニュースの見出し &amp; 続き  [w4JMqN★]',
  '非営利の名無し＠転載禁止<>sage<>2026/12/17(木) 10:01:00.00 ID:IjKlMnOp0<> &gt;&gt;1 <>',
].join('\n') + '\n'

const range = (init: FetchInit) => init.headers?.range

test('the manifest is valid and declares both hosts, slips, replies and threads', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, 'kenmo_org')
  assert.deepEqual(manifest?.domains, ['kenmo.org', '00c.org'])
  assert.deepEqual(manifest?.thread, { slip: true })
  assert.deepEqual(manifest?.post, { reply: true, createThread: true })
})

test('URLs resolve with the built-in interpreter\'s host, board and key', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve(BASE)).ref, board)
  assert.deepEqual((await resolve(`http://${HOST}/poverty`)).ref, board)
  assert.deepEqual((await resolve(`${BASE}subback.html`)).ref, board)
  assert.deepEqual((await resolve(THREAD_URL)).ref, thread)
  assert.deepEqual((await resolve(`${THREAD_URL}5-10`)).ref, { ...thread, res: 5 })
  assert.deepEqual((await resolve(`${THREAD_URL}l50`)).ref, thread)
  assert.deepEqual((await resolve(DAT)).ref, thread)
  assert.deepEqual((await resolve(kakoUrl(HOST, 'poverty', KEY))).ref, thread)
  assert.deepEqual((await resolve('https://00c.org/news4vip/')).ref, { type: 'board', host: '00c.org', board: 'news4vip' })
  assert.deepEqual((await resolve(`https://00c.org/test/read.cgi/news4vip/${KEY}/`)).ref, { type: 'thread', host: '00c.org', board: 'news4vip', threadkey: KEY })
  for (const url of [`https://${HOST}/`, `https://${HOST}/test/`, `https://${HOST}/kako/`, `https://${HOST}/sparrow/`, `https://${HOST}/Search/`,
    `https://${HOST}/test/read.cgi/poverty/12345/`, `https://www.${HOST}/poverty/`, 'https://example.org/poverty/']) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal(plugin.buildUrl({ ...thread, host: '00c.org', res: 3 }), `https://00c.org/test/read.cgi/poverty/${KEY}/3`)
  assert.equal(plugin.buildUrl(board), BASE)
})

test('the board reads SETTING.TXT and lastmodify.txt in Shift_JIS; the reporter\'s name becomes the author', async () => {
  const ctx = createTestContext({
    routes: {
      [`${BASE}SETTING.TXT`]: 'poverty@kenmo\nBBS_TITLE=嫌儲.org\nBBS_NONAME_NAME=非営利の名無し＠転載禁止\n',
      [`${BASE}lastmodify.txt`]: [
        `${KEY}.dat<>ニュースの見出し &amp; 続き  [w4JMqN★]<>12<>0<>0666<>1765903600<>2026/12/17 10:00<>----<>`,
        '1765800000.dat<>雑談 [やや] <b>太字</b><>3<>0<>0666<>0<>2026/12/16 06:00<>!chid<>',
        'broken line',
        '',
      ].join('\n'),
    },
  })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: '嫌儲.org', noname: '非営利の名無し＠転載禁止' })
  const { rows } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(rows, [
    { threadkey: KEY, title: 'ニュースの見出し & 続き', resCount: 12, createdAt: Number(KEY) * 1000, updatedAt: 1765903600000, author: 'w4JMqN★' },
    { threadkey: '1765800000', title: '雑談 [やや] 太字', resCount: 3, createdAt: 1765800000000 },
  ])
  for (const r of ctx.requests) {
    assert.equal(r.init.encoding, 'cp932')
    assert.equal(r.init.headers, undefined, 'no user agent of its own, as the built-in')
  }
  assert.deepEqual(ctx.requests.map(r => r.url), [`${BASE}SETTING.TXT`, `${BASE}lastmodify.txt`])
})

test('subject.txt is read only when lastmodify.txt cannot be', async () => {
  const ctx = createTestContext({ routes: { [`${BASE}subject.txt`]: `${KEY}.dat<>見出し  [w4JMqN★] (12)\n` } })
  const { rows } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(rows, [{ threadkey: KEY, title: '見出し', resCount: 12, createdAt: Number(KEY) * 1000, author: 'w4JMqN★' }])
  assert.deepEqual(ctx.requests.map(r => r.url), [`${BASE}lastmodify.txt`, `${BASE}subject.txt`])
  await assert.rejects(plugin.getThreadList(board, createTestContext()), (e: any) => e.code === 'not_found')
  assert.deepEqual(await plugin.getBoardInfo!(board, createTestContext()), {}, 'a board without SETTING.TXT still opens')
})

test('a thread is read whole, its title\'s author split off as the built-in did, and updated from its byte length', async () => {
  const REST = '非営利の名無し＠転載禁止<><>2026/12/17(木) 10:02:00.00 ID:QrStUvWx0<> 3 <>\n'
  const ctx = createTestContext({
    routes: { [DAT]: (_url, init) => {
      const r = range(init as FetchInit)
      if (r === 'bytes=0-') return { status: 206, text: DAT_TEXT, headers: { 'content-range': 'bytes 0-299/300' } }
      if (r === 'bytes=299-') return { status: 206, text: `\n${REST}`, headers: { 'content-range': 'bytes 299-399/400' } }
      return { status: 416 }
    } },
  })
  const { page, text } = await runThread(plugin, thread, ctx)
  assert.equal(page.title, 'ニュースの見出し & 続き')
  assert.equal(page.author, 'w4JMqN★')
  assert.equal(page.cursor, '300:2')
  assert.equal(page.posts[1].dateText, '2026/12/17(木) 10:01:00.00 ID:IjKlMnOp0')
  assert.match(text.split('\n')[0], /<>ニュースの見出し & 続き<>(?:<>)*w4JMqN★$/, 'the author is the last column of post 1')

  const { page: next } = await runThread(plugin, thread, ctx, { knownCount: 2, cursor: page.cursor })
  assert.deepEqual(next.posts.map(p => p.num), [3])
  assert.equal(next.cursor, '400:3')
  assert.equal(next.author, undefined)
  assert.equal(next.title, undefined)
})

test('the thread title keeps other brackets, and a BE number is the author', () => {
  assert.deepEqual(splitThreadTitle('見出し [w4JMqN★]'), { title: '見出し', author: 'w4JMqN★' })
  assert.deepEqual(splitThreadTitle('見出し  [123456789]'), { title: '見出し', author: '123456789' })
  assert.deepEqual(splitThreadTitle('見出し [1234]'), { title: '見出し [1234]' })
  assert.deepEqual(splitThreadTitle('見出し [その2]'), { title: '見出し [その2]' })
  assert.deepEqual(splitThreadTitle('見出し\t[w4JMqN★]'), { title: '見出し', author: 'w4JMqN★' })
  assert.deepEqual(splitThreadTitle('[w4JMqN★]'), { title: '[w4JMqN★]' })
})

test('a dat redirected to kako/ is archived; one that is missing is gone', async () => {
  const KAKO = kakoUrl(HOST, 'poverty', KEY)
  const moved = createTestContext({ routes: { [DAT]: { status: 200, url: KAKO, text: DAT_TEXT, headers: { 'content-length': '300' } } } })
  const { page } = await runThread(plugin, thread, moved)
  assert.equal(page.archived, true)
  assert.equal(page.author, 'w4JMqN★')
  assert.equal(page.cursor, '300:2')

  const kako = createTestContext({ routes: { [DAT]: { status: 404 }, [KAKO]: DAT_TEXT } })
  assert.equal((await runThread(plugin, thread, kako)).page.archived, true)
  const gone = createTestContext({ routes: { [DAT]: { status: 404 } } })
  await assert.rejects(plugin.getThread(thread, { knownCount: 2, retry: false }, gone), (e: any) => e.code === 'gone')
})

test('the past-log warehouse lists 9244000000.dat for the same board', async () => {
  const ctx = createTestContext({
    routes: {
      [datUrl(HOST, 'poverty', WAREHOUSE_KEY)]: [
        '過去ログ倉庫<><> <> 500スレッドまでの過去ログです<>★過去ログ倉庫',
        `<><>2026/12/10(木) 00:00:00.00 ID:x<> 古い見出し &amp; その1 (1002)<br>https://kenmo.org/test/read.cgi/poverty/1765300000/ <>`,
        `<><>2026/12/11(金) 00:00:00.00 ID:y<> 見出し (12) (34)<br>https://kenmo.org/test/read.cgi/poverty/1765400000/ <>`,
        `<><>2026/12/11(金) 00:00:00.00 ID:y<> 重複 (1)<br>https://kenmo.org/test/read.cgi/poverty/1765400000/ <>`,
        `<><>2026/12/12(土) 00:00:00.00 ID:z<> 他の板 (5)<br>https://kenmo.org/test/read.cgi/liveorg/1765500000/ <>`,
      ].join('\n'),
    },
  })
  const { value, warnings } = await runArchive(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(value.ranges, [{ page: 0, label: 'kako' }])
  assert.deepEqual(value.threads, [
    { threadkey: '1765300000', title: '古い見出し & その1', resCount: 1002 },
    { threadkey: '1765400000', title: '見出し (12)', resCount: 34 },
  ])
  assert.deepEqual((await runArchive(plugin, board, createTestContext())).value.threads, [])
})

test('a reply goes to the thread\'s host in Shift_JIS with the fields and headers of Siki\'s built-in 2ch writing', async () => {
  const done = { text: '<html><head><title>書きこみました。</title></head><body>書きこみが終わりました。</body></html>', headers: { 'x-resnum': '13' } }
  const ctx = createTestContext({ routes: { [`POST https://00c.org/test/bbs.cgi`]: done }, domains })
  const vip = { ...thread, host: '00c.org', board: 'news4vip' }
  const { result } = await runReply(plugin, vip, ctx, { name: '名無し', mail: 'sage', message: '〜テスト～' }, domains)
  assert.deepEqual(result, { status: 'posted', num: 13 })
  const [{ url, init }] = ctx.sends
  assert.equal(url, writeUrl('00c.org'))
  assert.equal(init.encoding, 'cp932')
  assert.deepEqual(init.headers, { referer: `https://00c.org/test/read.cgi/news4vip/${KEY}/`, 'content-type': 'application/x-www-form-urlencoded', accept: '*/*', 'upgrade-insecure-requests': '1' })
  const form = init.body as Record<string, string>
  assert.deepEqual(Object.keys(form), ['submit', 'time', 'bbs', 'key', 'FROM', 'mail', 'MESSAGE'])
  assert.deepEqual([form.submit, form.bbs, form.key, form.FROM, form.MESSAGE], ['書き込む', 'news4vip', KEY, '名無し', '&#12316;テスト&#12316;'])

  const created = createTestContext({ routes: { [`POST ${writeUrl(HOST)}`]: done }, domains })
  assert.equal((await runCreateThread(plugin, board, created, { subject: '新スレ', message: '本文' }, domains)).result.status, 'posted')
  const t = created.sends[0].init
  assert.equal((t.headers as Record<string, string>).referer, BASE)
  assert.deepEqual(t.body, { submit: '新規スレッド作成', time: (t.body as any).time, bbs: 'poverty', FROM: '', mail: '', MESSAGE: '本文', subject: '新スレ' })
})

test('a confirmation page\'s hidden fields go with the confirmed post; a site URL opens in the browser', async () => {
  let answer = '<html><head><title>■ 書き込み確認 ■</title></head><!-- 2ch_X:cookie --><body>書き込み確認します。<input type=hidden name="yuki" value="akari"></body></html>'
  const ctx = createTestContext({ routes: { [`POST ${writeUrl(HOST)}`]: () => ({ text: answer }) }, domains })
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'confirm', message: '書き込み確認します。' })
  assert.deepEqual(ctx.storeData()[`confirm:${HOST}`], { yuki: 'akari' })
  answer = '<title>書きこみました。</title>'
  assert.equal((await runReply(plugin, thread, ctx, { message: 'a', confirmed: true }, domains)).result.status, 'posted')
  assert.equal((ctx.sends[1].init.body as Record<string, string>).yuki, 'akari')
  assert.equal(ctx.storeData()[`confirm:${HOST}`], undefined)

  answer = 'https://00c.org/test/auth.cgi'
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'browser', url: 'https://00c.org/test/auth.cgi' })
  answer = '<html><head><title>ＥＲＲＯＲ！</title></head><body><b>ＥＲＲＯＲ：本文がありません！</b></body></html>'
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'error', message: 'ＥＲＲＯＲ：本文がありません！' })
})
