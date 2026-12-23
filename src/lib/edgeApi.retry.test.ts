import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEdge } from './edgeApi'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('fetchEdge retry', () => {
  it('retries once after a dropped connection and returns the second answer', async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(ok({ a: 1 }))
    vi.stubGlobal('fetch', f)
    expect(await fetchEdge('/api/units', 4000, () => 0)).toEqual({ a: 1 })
    expect(f).toHaveBeenCalledTimes(2)
  })
  it('gives up after the second dropped connection', async () => {
    const f = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', f)
    await expect(fetchEdge('/api/units', 4000, () => 0)).rejects.toThrow('Failed to fetch')
    expect(f).toHaveBeenCalledTimes(2)
  })
  it('never retries an answer from the server (4xx / 5xx / 429)', async () => {
    for (const status of [400, 429, 500, 503]) {
      const f = vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({}) } as unknown as Response)
      vi.stubGlobal('fetch', f)
      await expect(fetchEdge('/api/units', 4000, () => 0)).rejects.toThrow(`edge ${status}`)
      expect(f).toHaveBeenCalledTimes(1)
    }
  })
  it('never retries a timeout', async () => {
    const f = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => { init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))) }))
    vi.stubGlobal('fetch', f)
    await expect(fetchEdge('/api/units', 20, () => 0)).rejects.toThrow()
    expect(f).toHaveBeenCalledTimes(1)
  })
})
