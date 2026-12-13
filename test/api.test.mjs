import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'

const tempHome = mkdtempSync(join(tmpdir(), 'dsh-proxy-switch-test-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = tempHome

after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(tempHome, { recursive: true, force: true })
})

/** 用假的 webServer/context 拉起插件，拿到真实注册的 handler。 */
function boot() {
  const routes = new Map()
  const disposers = []
  const ctx = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    effect(callback) {
      const disposer = callback()
      disposers.push(disposer)
      return () => disposer && disposer()
    },
  }
  apply(ctx, { url: 'http://127.0.0.1:21752' })
  return { routes, disposers }
}

/** 直接调用注册的 handler，模拟一次 HTTP 请求。 */
function call(handler, options = {}) {
  const { method = 'GET', body, remote = '127.0.0.1' } = options
  const req = new EventEmitter()
  req.method = method
  req.socket = { remoteAddress: remote }
  req.destroy = () => {}
  let status = 0
  let payload = ''
  const res = {
    writeHead(code) {
      status = code
    },
    end(value) {
      payload = value == null ? '' : String(value)
    },
  }
  const done = Promise.resolve(handler(req, res))
  if (method === 'POST') {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  }
  return done.then(() => ({ status, json: payload ? JSON.parse(payload) : null }))
}

const envPath = join(tempHome, '.env')
const routes = boot().routes
const api = routes.get('/dsh-proxy-api')
const localeApi = routes.get('/dsh-proxy-locale')

test('GET 状态带 suggested / defaultUrl，且不创建 .env', async () => {
  assert.ok(api, '应注册 /dsh-proxy-api')
  const result = await call(api.handler)
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.equal(result.json.enabled, false)
  assert.equal(result.json.exists, false)
  assert.equal(result.json.defaultUrl, 'http://127.0.0.1:21752')
  assert.equal(typeof result.json.suggested, 'string')
  assert.equal(existsSync(envPath), false, 'GET 不应创建 .env')
})

test('POST save 拒绝 socks5，且不写文件', async () => {
  const result = await call(api.handler, { method: 'POST', body: { op: 'save', enabled: true, url: 'socks5://127.0.0.1:1080' } })
  assert.equal(result.status, 400)
  assert.equal(result.json.error, 'url.socks')
  assert.equal(existsSync(envPath), false)
})

test('POST test 拒绝空地址', async () => {
  const result = await call(api.handler, { method: 'POST', body: { op: 'test', url: '' } })
  assert.equal(result.status, 400)
  assert.equal(result.json.error, 'url.empty')
})

test('POST save 开启：只追加受管两行，其它内容逐字保留', async () => {
  writeFileSync(envPath, 'DEEPSEEK_API_KEY=sk-keep\n# 保留这行\nHTTP_PROXY=http://old:1\n', 'utf8')
  const result = await call(api.handler, {
    method: 'POST',
    body: { op: 'save', enabled: true, url: 'http://127.0.0.1:21752' },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.saved, true)
  assert.equal(result.json.changed, true)
  assert.equal(result.json.enabled, true)
  assert.equal(result.json.file.https, 'http://127.0.0.1:21752')
  assert.equal(
    readFileSync(envPath, 'utf8'),
    'DEEPSEEK_API_KEY=sk-keep\n# 保留这行\nHTTP_PROXY=http://127.0.0.1:21752\nHTTPS_PROXY=http://127.0.0.1:21752\n',
  )
})

test('POST save 关闭：只删受管行，API key 仍在', async () => {
  const result = await call(api.handler, { method: 'POST', body: { op: 'save', enabled: false } })
  assert.equal(result.status, 200)
  assert.equal(result.json.enabled, false)
  assert.equal(readFileSync(envPath, 'utf8'), 'DEEPSEEK_API_KEY=sk-keep\n# 保留这行\n')
})

test('关闭一个本来就没有 .env 的状态不会凭空创建文件', async () => {
  rmSync(envPath, { force: true })
  const result = await call(api.handler, { method: 'POST', body: { op: 'save', enabled: false } })
  assert.equal(result.status, 200)
  assert.equal(result.json.enabled, false)
  assert.equal(result.json.changed, false)
  assert.equal(existsSync(envPath), false)
})

test('未知操作、非回环、错误方法都被拒绝', async () => {
  const unknown = await call(api.handler, { method: 'POST', body: { op: 'nope' } })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, 'request.op')

  const remote = await call(api.handler, { remote: '10.0.0.8' })
  assert.equal(remote.status, 403)

  const method = await call(api.handler, { method: 'PUT' })
  assert.equal(method.status, 405)
})

test('GET /dsh-proxy-locale 返回完整的中英文字典', async () => {
  assert.ok(localeApi, '应注册 /dsh-proxy-locale')
  const result = await call(localeApi.handler)
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.equal(result.json.dicts.zh['nav.label'], '网络代理')
  assert.equal(result.json.dicts.en['nav.label'], 'Network proxy')
  assert.deepEqual(Object.keys(result.json.dicts.zh).sort(), Object.keys(result.json.dicts.en).sort())
})

test('locale 路由只接受本机 GET', async () => {
  const remote = await call(localeApi.handler, { remote: '192.168.1.2' })
  assert.equal(remote.status, 403)
  const method = await call(localeApi.handler, { method: 'POST', body: {} })
  assert.equal(method.status, 405)
})
