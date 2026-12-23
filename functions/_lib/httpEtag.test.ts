// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { etagMatches, jsonWithEtag } from './http'

const get = (ifNoneMatch?: string) => new Request('https://site.test/api/units', { headers: ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {} })
const CC = 'public, max-age=60'

describe('jsonWithEtag', () => {
  it('answers 200 with the body, the cache header and a quoted ETag', async () => {
    const r = await jsonWithEtag(get(), { a: 1 }, CC)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ a: 1 })
    expect(r.headers.get('Cache-Control')).toBe(CC)
    expect(r.headers.get('Content-Type')).toContain('application/json')
    expect(r.headers.get('ETag')).toMatch(/^"[0-9a-f]{24}"$/)
  })
  it('gives the same ETag for the same data and a different one when the data changes', async () => {
    const a = (await jsonWithEtag(get(), { a: 1 }, CC)).headers.get('ETag')
    expect((await jsonWithEtag(get(), { a: 1 }, CC)).headers.get('ETag')).toBe(a)
    expect((await jsonWithEtag(get(), { a: 2 }, CC)).headers.get('ETag')).not.toBe(a)
  })
  it('answers 304 with no body when the browser already has this exact answer', async () => {
    const etag = (await jsonWithEtag(get(), { a: 1 }, CC)).headers.get('ETag') as string
    const r = await jsonWithEtag(get(etag), { a: 1 }, CC)
    expect(r.status).toBe(304)
    expect(await r.text()).toBe('')
    expect(r.headers.get('ETag')).toBe(etag)
    expect(r.headers.get('Cache-Control')).toBe(CC)
  })
  it('sends the full answer again when the data changed since the browser copy', async () => {
    const old = (await jsonWithEtag(get(), { a: 1 }, CC)).headers.get('ETag') as string
    const r = await jsonWithEtag(get(old), { a: 2 }, CC)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ a: 2 })
  })
})

describe('etagMatches', () => {
  it('handles weak tags, lists, "*" and an empty header', () => {
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true)
    expect(etagMatches('"x", "abc"', '"abc"')).toBe(true)
    expect(etagMatches('*', '"abc"')).toBe(true)
    expect(etagMatches('"nope"', '"abc"')).toBe(false)
    expect(etagMatches(null, '"abc"')).toBe(false)
    expect(etagMatches('', '"abc"')).toBe(false)
  })
})
