// @vitest-environment node
import { readJson } from './http'

const post = (body: string): Request => new Request('https://x.test/api/anything', { method: 'POST', body })

describe('readJson', () => {
  it('returns a JSON object', async () => { expect(await readJson(post('{"a":1}'))).toEqual({ a: 1 }) })
  // Every handler reads fields off the result, so a body that parses to null / a number / an array used to end in a TypeError (HTTP 500) instead of a clean 400.
  it.each(['null', '[]', '[{"a":1}]', '5', '"text"', 'true'])('rejects %s with a 400', async (body) => {
    await expect(readJson(post(body))).rejects.toMatchObject({ status: 400, code: 'bad-json' })
  })
  it('rejects malformed JSON and an empty body with a 400', async () => {
    for (const body of ['{', '', 'not json']) await expect(readJson(post(body))).rejects.toMatchObject({ status: 400 })
  })
  it('rejects a body over the size limit', async () => {
    await expect(readJson(post(JSON.stringify({ a: 'x'.repeat(2000) })), 1000)).rejects.toMatchObject({ status: 413 })
  })
})
