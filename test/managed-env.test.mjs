import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  parseManaged,
  parseProxyServer,
  renderOff,
  renderOn,
  suggestFromProxyServer,
  urlProblem,
} from '../index.js'

const URL = 'http://127.0.0.1:21752'

test('开 → 关 → 开 往返，受管行只出现一次', () => {
  const original = [
    'DEEPSEEK_API_KEY=sk-test-123',
    '# 代理设置（下面三行由插件管理）',
    '',
    'HTTP_PROXY=http://old:1',
    'HTTPS_PROXY=http://old:1',
    'ALL_PROXY=socks5://old:2',
    'OTHER=1',
    '',
  ].join('\n')

  const on = renderOn(original, URL)
  assert.equal(
    on,
    [
      'DEEPSEEK_API_KEY=sk-test-123',
      '# 代理设置（下面三行由插件管理）',
      '',
      'OTHER=1',
      `HTTP_PROXY=${URL}`,
      `HTTPS_PROXY=${URL}`,
      '',
    ].join('\n'),
  )

  const off = renderOff(on)
  assert.equal(
    off,
    ['DEEPSEEK_API_KEY=sk-test-123', '# 代理设置（下面三行由插件管理）', '', 'OTHER=1', ''].join('\n'),
  )

  const again = renderOn(off, URL)
  assert.equal(again, on)
})

test('其它行逐字不变：大小写、引号、行内等号、尾随空格、CRLF', () => {
  const original = 'API_KEY="sk a=b"\r\n# 中文注释\r\n  INDENTED = value  \r\n'
  const on = renderOn(original, 'http://127.0.0.1:8080')

  assert.equal(on, `${original}HTTP_PROXY=http://127.0.0.1:8080\r\nHTTPS_PROXY=http://127.0.0.1:8080\r\n`)
  assert.equal(renderOff(on), original)
})

test('文件末尾没有换行时不会把相邻两行粘在一起', () => {
  const on = renderOn('A=1', URL)
  assert.equal(on, `A=1\nHTTP_PROXY=${URL}\nHTTPS_PROXY=${URL}\n`)
  assert.equal(renderOff(on), 'A=1\n')
})

test('小写受管键与重复受管键都被清掉，其它键保留', () => {
  const original = 'http_proxy=http://a:1\nKEEP=1\nHTTPS_PROXY=http://b:2\nexport HTTPS_PROXY=http://c:3\n'
  const on = renderOn(original, URL)
  assert.equal(on, `KEEP=1\nexport HTTPS_PROXY=http://c:3\nHTTP_PROXY=${URL}\nHTTPS_PROXY=${URL}\n`)
  assert.equal(renderOff(on), 'KEEP=1\nexport HTTPS_PROXY=http://c:3\n')
})

test('parseManaged 去掉引号，重复键以后出现的为准', () => {
  const parsed = parseManaged(
    'HTTP_PROXY="http://a:1"\nHTTP_PROXY=http://b:2\nhttps_proxy=\'http://c:3\'\nALL_PROXY=socks5://d:4\n',
  )
  assert.deepEqual(parsed, {
    HTTP_PROXY: 'http://b:2',
    HTTPS_PROXY: 'http://c:3',
    ALL_PROXY: 'socks5://d:4',
  })
})

test('urlProblem：只接受 http://，socks5 被拒', () => {
  assert.equal(urlProblem(URL), null)
  assert.equal(urlProblem(`  ${URL}  `), null)
  assert.equal(urlProblem('socks5://127.0.0.1:1080'), 'url.socks')
  assert.equal(urlProblem('SOCKS://127.0.0.1:1080'), 'url.socks')
  assert.equal(urlProblem('https://127.0.0.1:443'), 'url.scheme')
  assert.equal(urlProblem(''), 'url.empty')
  assert.equal(urlProblem('   '), 'url.empty')
  assert.equal(urlProblem(undefined), 'url.empty')
  assert.equal(urlProblem('http://127.0.0.1:1/has space'), 'url.scheme')
})

test('parseProxyServer 只认 ProxyServer 的字符串值', () => {
  const sample = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    127.0.0.1:21752',
    '    ProxyOverride    REG_SZ    <local>',
    '',
  ].join('\r\n')
  assert.equal(parseProxyServer(sample), '127.0.0.1:21752')
  assert.equal(parseProxyServer('    ProxyServer    REG_EXPAND_SZ    http://127.0.0.1:1'), 'http://127.0.0.1:1')
  assert.equal(parseProxyServer('    ProxyServer    REG_DWORD    0x1'), '')
  assert.equal(parseProxyServer(''), '')
})

test('suggestFromProxyServer：单条、按协议分开、socks-only', () => {
  assert.equal(suggestFromProxyServer('127.0.0.1:21752'), 'http://127.0.0.1:21752')
  assert.equal(suggestFromProxyServer('"127.0.0.1:21752"'), 'http://127.0.0.1:21752')
  assert.equal(suggestFromProxyServer('http://127.0.0.1:21752'), 'http://127.0.0.1:21752')
  assert.equal(
    suggestFromProxyServer('http=127.0.0.1:1;https=127.0.0.1:2;socks=127.0.0.1:3'),
    'http://127.0.0.1:2',
  )
  assert.equal(suggestFromProxyServer('http=127.0.0.1:1;socks=127.0.0.1:3'), 'http://127.0.0.1:1')
  assert.equal(suggestFromProxyServer('socks=127.0.0.1:3'), '')
  assert.equal(suggestFromProxyServer('socks5://127.0.0.1:3'), '')
  assert.equal(suggestFromProxyServer(''), '')
})
