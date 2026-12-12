// Run with: node --test monitoring/log-tail/normalize.test.mjs   (plain Node, no dependencies; vitest does not pick this file up)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { ObjectSplitter, normalize } from './normalize.mjs'

const event = (over = {}) => ({
  outcome: 'ok', scriptName: null, eventTimestamp: 1_765_500_000_000, exceptions: [], diagnosticsChannelEvents: [],
  logs: [],
  event: {
    request: { url: 'https://ejar-masr1.pages.dev/api/pay-webhook?hmac=SECRETHMAC&token=abc123', method: 'POST',
      headers: { authorization: 'Bearer eyJhbGciOi.AAAAAAAAAAAA.BBBBBBBBBBBB', cookie: 'session=topsecret', 'cf-connecting-ip': '203.0.113.9' }, cf: { country: 'EG', asn: 1234 } },
    response: { status: 200 },
  },
  ...over,
})

test('drops headers, the cf block and the query string', () => {
  const line = JSON.stringify(normalize(event()))
  for (const secret of ['SECRETHMAC', 'abc123', 'topsecret', 'Bearer', 'eyJhbGciOi', '203.0.113.9', 'asn', 'authorization', 'cookie']) assert.ok(!line.includes(secret), `leaked: ${secret}`)
  assert.equal(normalize(event()).path, '/api/pay-webhook')
})

test('status class, outcome and flags', () => {
  assert.equal(normalize(event()).status_class, '2xx')
  assert.equal(normalize(event({ event: { request: { url: 'https://x.test/a' }, response: { status: 503 } } })).status_class, '5xx')
  assert.equal(normalize(event({ event: { request: { url: 'https://x.test/a' } } })).status_class, '0xx')
  assert.equal(normalize(event({ outcome: 'exceededCpu' })).outcome, 'exceededCpu')
  assert.equal(normalize(event({ outcome: 'weird value!' })).outcome, 'unknown')           // only a safe token may become a label
  assert.equal(normalize(event({ exceptions: [{ name: 'Error', message: 'boom', stack: 'at x' }] })).has_exception, 'yes')
  assert.equal(normalize(event({ logs: [{ level: 'error', message: ['x'] }] })).has_error_log, 'yes')
  assert.equal(normalize(event()).has_exception, 'no')
})

test('extracts the security events the site really writes', () => {
  const logs = [
    { level: 'warn', message: [JSON.stringify({ security: 'webhook-bad-signature', ip: '1.2.3.4', path: '/api/pay-webhook' })] },
    { level: 'warn', message: [JSON.stringify({ security: 'rate-limited', ip: '1.2.3.4' })] },
    { level: 'log', message: ['not json'] },
    { level: 'warn', message: [JSON.stringify({ security: 'BAD NAME WITH SPACES' })] },     // rejected: could be used to inject text
  ]
  assert.equal(normalize(event({ logs })).security, 'rate-limited,webhook-bad-signature')
  assert.equal(normalize(event()).security, '')
})

test('bounds the size of what is kept', () => {
  const logs = Array.from({ length: 50 }, () => ({ level: 'log', message: ['x'.repeat(10_000)] }))
  const n = normalize(event({ logs }))
  assert.equal(n.logs.length, 20)
  assert.ok(n.logs[0].message[0].length < 2100)
})

test('survives garbage', () => {
  for (const bad of [null, undefined, 5, 'x', [], { logs: 'no', exceptions: 7, event: 3 }]) assert.doesNotThrow(() => normalize(bad))
})

test('splitter handles pretty-printed events, back-to-back objects, banners and braces inside strings', () => {
  const a = JSON.stringify(event(), null, 2)
  const b = JSON.stringify(event({ logs: [{ level: 'log', message: ['a } brace and a { brace and "quotes" \\ backslash'] }] }))
  const s = new ObjectSplitter()
  const text = `⛅️ wrangler 4.20.0\nSuccessfully created tail\n${a}\n${b}${a}`
  const out = []
  for (let i = 0; i < text.length; i += 7) out.push(...s.push(text.slice(i, i + 7)))   // arbitrary chunk boundaries
  assert.equal(out.length, 3)
  for (const o of out) assert.doesNotThrow(() => JSON.parse(o))
})

test('end to end as a filter: one compact JSON line per event, malformed input skipped', () => {
  const input = `${JSON.stringify(event(), null, 2)}\n{ this is not json }\n${JSON.stringify(event({ outcome: 'exception' }))}\n`
  const r = spawnSync(process.execPath, [new URL('./normalize.mjs', import.meta.url).pathname], { input, encoding: 'utf8' })
  const lines = r.stdout.trim().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(lines.map((l) => JSON.parse(l).outcome), ['ok', 'exception'])
  assert.ok(!r.stdout.includes('SECRETHMAC'))
})
