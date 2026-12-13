/**
 * dsh-proxy-switch —— Host 半边
 *
 * 它只做三件事：
 *   1. 精确改写 $DSH_HOME/.env 里受管的三行（HTTP_PROXY / HTTPS_PROXY / ALL_PROXY），
 *      其余内容（API key、注释、空行、行尾风格）逐字保留；
 *   2. 从 Windows 注册表读系统代理端口，作为「建议地址」返回给前端预填；
 *   3. 通过 /dsh-proxy-api 报告「文件里写了什么 / 当前进程实际带着什么」，
 *      并通过 /dsh-proxy-locale 把 locale/*.json 里的界面文案交给前端。
 *
 * 为什么必须靠 .env：DSH 只在启动时用 process.loadEnvFile() 读代理变量，
 * 运行中改进程环境对已经建好的 HTTP 客户端无效，所以「写文件 + 提示重启」才是真话。
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'

export const inject = ['webServer']

const LABEL = 'dsh-proxy-switch'
const MANAGED = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']
const LOCALE_DIR = fileURLToPath(new URL('./locale/', import.meta.url))
const REGISTRY_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const REGISTRY_TIMEOUT_MS = 3000
const TEST_TIMEOUT_MS = 20000

function homeDir() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function envFile() {
  return join(homeDir(), '.env')
}

function readText() {
  try {
    return readFileSync(envFile(), 'utf8')
  } catch {
    return ''
  }
}

/**
 * 切成 [{ body, eol }]，每行记住自己的行尾（CRLF / LF / 无）。
 * 受管行删除后，其它行连同行尾原样拼回去，不会被整份文件「统一换行」。
 */
function splitLines(text) {
  const lines = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '\n') continue
    const crlf = index > start && text[index - 1] === '\r'
    lines.push({
      body: text.slice(start, crlf ? index - 1 : index),
      eol: crlf ? '\r\n' : '\n',
    })
    start = index + 1
  }
  if (start < text.length) lines.push({ body: text.slice(start), eol: '' })
  return lines
}

/** 文件用哪种换行；空文件默认 LF。 */
function eolOf(text) {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

/** 一行属于哪个受管键；不是受管的返回 null（注释、空行、API key 都会得到 null）。 */
function managedKeyOf(line) {
  const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
  if (!match) return null
  const key = match[1].toUpperCase()
  return MANAGED.includes(key) ? key : null
}

/** 从 .env 文本里读出受管键的当前值。 */
function parseManaged(text) {
  const out = {}
  for (const line of splitLines(text)) {
    const key = managedKeyOf(line.body)
    if (!key) continue
    out[key] = line.body.slice(line.body.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '')
  }
  return out
}

/** 去掉受管行，保留其它一切（含注释、空行与各自的行尾）。 */
function stripManagedLines(text) {
  return splitLines(text).filter((line) => managedKeyOf(line.body) === null)
}

/** 关闭：只删受管行，其余字节不动。 */
function renderOff(text) {
  return stripManagedLines(text)
    .map((line) => line.body + line.eol)
    .join('')
}

/** 开启：删掉旧的受管行后追加两行，原有内容顺序与行尾不变。 */
function renderOn(text, url) {
  const eol = eolOf(text)
  let body = stripManagedLines(text)
    .map((line) => line.body + line.eol)
    .join('')
  if (body !== '' && !body.endsWith('\n')) body += eol
  return body + `HTTP_PROXY=${url}${eol}HTTPS_PROXY=${url}${eol}`
}

/** 只接受 http:// —— DSH 明确不支持 socks5://，https:// 的代理 URL 也不是这个用法。 */
function urlProblem(url) {
  if (typeof url !== 'string' || url.trim() === '') return 'url.empty'
  const value = url.trim()
  if (/^socks/i.test(value)) return 'url.socks'
  if (!/^http:\/\/[^\s"'`]+$/i.test(value)) return 'url.scheme'
  return null
}

/**
 * 从 `reg query` 的输出里取出 ProxyServer 的值。
 * 只认 REG_SZ / REG_EXPAND_SZ 的 ProxyServer 行，其它值（ProxyEnable、ProxyOverride…）忽略。
 */
function parseProxyServer(output) {
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const match = /^\s*ProxyServer\s+(?:REG_SZ|REG_EXPAND_SZ)\s+(.*)$/i.exec(line)
    if (match) return match[1].trim()
  }
  return ''
}

/** 把注册表里的一条地址补成 http:// 形式；不认识的协议（socks 等）返回空串。 */
function withHttpScheme(value) {
  const trimmed = String(value ?? '').trim().replace(/^"|"$/g, '').trim()
  if (trimmed === '') return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return /^https?:\/\//i.test(trimmed) ? trimmed : ''
  }
  return urlProblem(`http://${trimmed}`) ? '' : `http://${trimmed}`
}

/**
 * ProxyServer 可能是单条 `host:port`，也可能是
 * `http=host:port;https=host:port;socks=host:port` 这种按协议分开的写法。
 * 优先取 https=，其次 http=；只有 socks= 时返回空串（DSH 用不了）。
 */
function suggestFromProxyServer(value) {
  const raw = String(value ?? '').trim().replace(/^"|"$/g, '').trim()
  if (raw === '') return ''
  if (raw.includes('=')) {
    const entries = raw.split(';').map((entry) => entry.trim()).filter(Boolean)
    const pick = (name) => {
      const hit = entries.find((entry) => entry.toLowerCase().startsWith(`${name}=`))
      return hit ? hit.slice(hit.indexOf('=') + 1) : ''
    }
    const chosen = pick('https') || pick('http')
    return chosen ? withHttpScheme(chosen) : ''
  }
  return withHttpScheme(raw)
}

/**
 * 读系统代理地址。3 秒超时；非 Windows、reg 不存在、键不存在、输出异常都只返回空串，
 * 绝不让建议值影响状态里其它字段。
 */
function readSystemProxy() {
  if (process.platform !== 'win32') return Promise.resolve('')
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    let child
    try {
      const regExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
      child = spawn(regExe, ['query', REGISTRY_KEY], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch {
      finish('')
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // 已经退出
      }
      finish('')
    }, REGISTRY_TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()
    let output = ''
    child.stdout.on('data', (chunk) => {
      if (output.length < 64 * 1024) output += String(chunk)
    })
    child.on('error', () => {
      clearTimeout(timer)
      finish('')
    })
    child.on('close', () => {
      clearTimeout(timer)
      finish(suggestFromProxyServer(parseProxyServer(output)))
    })
  })
}

function runningProxy() {
  const out = {}
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    const value = process.env[key]
    if (value) out[key] = value
  }
  return out
}

async function status(options = {}) {
  const text = readText()
  const file = parseManaged(text)
  const running = runningProxy()
  const enabled = Boolean(file.HTTPS_PROXY || file.HTTP_PROXY)
  const effective = Boolean(running.HTTPS_PROXY || running.HTTP_PROXY)
  const sameValue = (file.HTTPS_PROXY || '') === (running.HTTPS_PROXY || '')
  return {
    ok: true,
    envFile: envFile(),
    exists: existsSync(envFile()),
    file: { http: file.HTTP_PROXY || '', https: file.HTTPS_PROXY || '' },
    running,
    enabled,
    effective,
    // 文件开了但进程没带上、或两边地址不一致 —— 都需要重启 DSH
    pendingRestart: enabled !== effective || (enabled && !sameValue),
    suggested: await readSystemProxy(),
    defaultUrl: typeof options.defaultUrl === 'string' ? options.defaultUrl : '',
  }
}

/** 先写同目录临时文件再 rename：中途失败也不会留下半截 .env。 */
function writeEnvFile(next) {
  const file = envFile()
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temp, next, 'utf8')
    renameSync(temp, file)
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      // 临时文件清理失败就算了，不能盖住真正的错误
    }
    throw error
  }
}

/** 用子进程跑一次 git，环境里带上传入的代理 —— 验证的是「这个地址能不能用」。 */
function testProxy(url) {
  return new Promise((resolve) => {
    const started = Date.now()
    let stderr = ''
    let child
    try {
      child = spawn('git', ['ls-remote', '--heads', 'https://github.com/octocat/Hello-World'], {
        env: { ...process.env, HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: '' },
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: TEST_TIMEOUT_MS,
      })
    } catch (error) {
      resolve({
        ok: false,
        ms: Date.now() - started,
        code: null,
        signal: null,
        detail: String(error && error.message ? error.message : error),
      })
      return
    }
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 2000) stderr += String(chunk)
    })
    child.on('error', (error) => {
      resolve({
        ok: false,
        ms: Date.now() - started,
        code: null,
        signal: null,
        detail: String(error && error.message ? error.message : error),
      })
    })
    child.on('close', (code, signal) => {
      resolve({
        ok: code === 0,
        ms: Date.now() - started,
        code,
        signal: signal || null,
        detail: stderr.trim().slice(0, 500),
      })
    })
  })
}

/** 读出 locale/zh.json、locale/en.json 里的 ui 字典；结构不对就是 null，由前端兜底。 */
function readUiDict(name) {
  const parsed = JSON.parse(readFileSync(join(LOCALE_DIR, `${name}.json`), 'utf8'))
  const ui = parsed && typeof parsed === 'object' ? parsed.ui : null
  if (!ui || typeof ui !== 'object') return null
  const dict = {}
  for (const [key, value] of Object.entries(ui)) {
    if (key !== '' && typeof value === 'string') dict[key] = value
  }
  return Object.keys(dict).length > 0 ? dict : null
}

function localePayload() {
  try {
    const zh = readUiDict('zh')
    const en = readUiDict('en')
    if (!zh || !en) return { ok: false, error: 'locale.missing' }
    return { ok: true, dicts: { zh, en } }
  } catch {
    return { ok: false, error: 'locale.read' }
  }
}

export function apply(ctx, config = {}) {
  const webServer = ctx.webServer ?? ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function') {
    console.log(`[${LABEL}] 当前宿主没有 webServer，开关面板不可用`)
    return
  }

  const defaultUrl = typeof config.url === 'string' ? config.url.trim() : ''

  const json = (res, body, code = 200) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }

  const isLoopback = (req) => {
    const address = req.socket && req.socket.remoteAddress
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
  }

  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > 64 * 1024) {
          req.destroy()
          resolve({})
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
        } catch {
          resolve({})
        }
      })
      req.on('error', () => resolve({}))
    })

  const handleStatus = async (req, res) => {
    if (!isLoopback(req)) {
      json(res, { ok: false, error: 'request.loopback' }, 403)
      return
    }

    try {
      if (req.method === 'GET') {
        json(res, await status({ defaultUrl }))
        return
      }

      if (req.method !== 'POST') {
        json(res, { ok: false, error: 'request.method' }, 405)
        return
      }

      const body = await readBody(req)
      const op = String(body.op || 'save')

      if (op === 'test') {
        const problem = urlProblem(body.url)
        if (problem) {
          json(res, { ok: false, error: problem }, 400)
          return
        }
        const result = await testProxy(String(body.url).trim())
        json(res, { ...result, url: String(body.url).trim() })
        return
      }

      if (op !== 'save') {
        json(res, { ok: false, error: 'request.op', op }, 400)
        return
      }

      const text = readText()
      let next
      if (body.enabled) {
        const problem = urlProblem(body.url)
        if (problem) {
          json(res, { ok: false, error: problem }, 400)
          return
        }
        next = renderOn(text, String(body.url).trim())
      } else {
        next = renderOff(text)
      }

      const changed = next !== text
      if (changed) {
        writeEnvFile(next)
        console.log(`[${LABEL}] .env 已更新：${body.enabled ? '代理开启' : '代理关闭'}`)
      } else {
        console.log(`[${LABEL}] .env 无需改动：${body.enabled ? '代理已是开启状态' : '代理已是关闭状态'}`)
      }
      json(res, { ...(await status({ defaultUrl })), saved: true, changed })
    } catch (error) {
      json(res, { ok: false, error: 'status.failed', detail: String(error && error.message ? error.message : error) }, 500)
    }
  }

  const handleLocale = (req, res) => {
    if (!isLoopback(req)) {
      json(res, { ok: false, error: 'request.loopback' }, 403)
      return
    }
    if (req.method !== 'GET') {
      json(res, { ok: false, error: 'request.method' }, 405)
      return
    }
    json(res, localePayload())
  }

  ctx.effect(
    () => {
      const disposeStatus = webServer.register({ kind: 'exact', path: '/dsh-proxy-api', handler: handleStatus })
      const disposeLocale = webServer.register({ kind: 'exact', path: '/dsh-proxy-locale', handler: handleLocale })
      return () => {
        disposeLocale()
        disposeStatus()
      }
    },
    `${LABEL}: /dsh-proxy-api`,
  )

  console.log(`[${LABEL}] 就绪，配置文件 ${envFile()}，默认地址 ${defaultUrl || '(未设置)'}`)
}

// 纯函数导出，方便单测（node --test test/*.test.mjs）
export {
  parseManaged,
  parseProxyServer,
  renderOff,
  renderOn,
  splitLines,
  status,
  suggestFromProxyServer,
  urlProblem,
}
