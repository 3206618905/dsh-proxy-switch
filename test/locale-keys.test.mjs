import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))

test('中英文字典键完全一致', () => {
  assert.deepEqual(Object.keys(zh.ui).sort(), Object.keys(en.ui).sort())
})

test('client.js 里出现的静态文案键都在两份字典里', () => {
  const keys = new Set()
  for (const match of clientSource.matchAll(/'((?:nav|panel)\.[A-Za-z.]+)'/g)) keys.add(match[1])
  assert.ok(keys.size >= 20, `只找到 ${keys.size} 个键，提取规则可能失效`)
  for (const key of keys) {
    assert.ok(zh.ui[key], `zh.json 缺少 ${key}`)
    assert.ok(en.ui[key], `en.json 缺少 ${key}`)
  }
})

test('每条字典文案都是非空字符串，占位符两边一致', () => {
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
  for (const [key, value] of Object.entries(zh.ui)) {
    assert.equal(typeof value, 'string', `${key} 必须是字符串`)
    assert.ok(value.trim() !== '', `${key} 不能为空`)
    assert.deepEqual(placeholders(value), placeholders(en.ui[key]), `${key} 的中英占位符不一致`)
  }
})
