// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The browser app (src/) and the server code (functions/) share a few small, pure modules (prices, rent schedule, text rules). Sharing is safe only while those
 * modules stay pure: one import of the database layer, a secret, or a Node-only API inside one of them would ship server code to every visitor or crash the page.
 * This test walks the real import graph and fails, naming the file, the moment a boundary is crossed. To share one more module on purpose, add it to the list.
 */
const ROOT = process.cwd()
const SHARED_SERVER_FILES_THE_BROWSER_MAY_USE = [
  'functions/_lib/articleEditor.ts', 'functions/_lib/factsType.ts', 'functions/_lib/keywordBank.ts', 'functions/_lib/logic.ts', 'functions/_lib/notifCategory.ts', 'functions/_lib/promoCore.ts',
  'functions/_lib/referralCore.ts', 'functions/_lib/rent.ts', 'functions/_lib/systemCore.ts', 'functions/_lib/topicLimits.ts',
]
const NODE_ONLY = /^(node:|fs$|path$|crypto$|child_process$|os$|http$|https$|stream$)/

const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) { if (!['node_modules', 'dist', '_tests'].includes(e)) walk(p, out) } else if (/\.(ts|tsx)$/.test(e) && !/\.test\.tsx?$/.test(e)) out.push(relative(ROOT, p))
  }
  return out
}
const resolve = (from: string, spec: string): string | null => {
  const base = normalize(join(dirname(from), spec))
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.json`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(join(ROOT, c)) && statSync(join(ROOT, c)).isFile()) return c
  return null
}
const importsOf = (file: string): string[] => {
  if (file.endsWith('.json')) return []
  const text = readFileSync(join(ROOT, file), 'utf8')
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"\n]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3])
}
/** Everything reachable from `starts`, plus the bare package names (react, firebase/..., node:...) met on the way. */
function closure(starts: string[]): { files: Set<string>; packages: Map<string, string> } {
  const files = new Set<string>(), packages = new Map<string, string>(), queue = [...starts]
  while (queue.length) {
    const f = queue.pop() as string
    if (files.has(f)) continue
    files.add(f)
    for (const spec of importsOf(f)) {
      if (spec.startsWith('.')) { const r = resolve(f, spec); if (r) queue.push(r) } else packages.set(spec, f)
    }
  }
  return { files, packages }
}

describe('src/ and functions/ may share only a short list of pure modules', () => {
  const browser = closure(walk('src').filter((f) => f.startsWith('src/')))
  const server = closure(walk('functions').filter((f) => f.startsWith('functions/')))

  it('the browser reaches only the listed shared server modules (never the database layer, secrets, email, push, payments)', () => {
    const reached = [...browser.files].filter((f) => f.startsWith('functions/')).sort()
    expect(reached, 'the browser app now pulls in server code that is not on the shared list').toEqual([...SHARED_SERVER_FILES_THE_BROWSER_MAY_USE].sort().filter((f) => reached.includes(f)))
  })
  it('the shared server modules use no Node-only API', () => {
    const bad = [...browser.packages].filter(([spec, from]) => from.startsWith('functions/') && NODE_ONLY.test(spec))
    expect(bad).toEqual([])
  })
  it('the server never imports React, Firebase, the router or the map library from src/', () => {
    const fromSrc = [...server.packages].filter(([spec, from]) => from.startsWith('src/') && /^(react|react-dom|react-router|react-router-dom|firebase|leaflet)(\/|$)/.test(spec))
    expect(fromSrc, 'a src/ module used by the server imports a browser-only package').toEqual([])
  })
  it('the server uses no browser-only package at all', () => {
    const bad = [...server.packages].filter(([spec]) => /^(react|react-dom|react-router|react-router-dom|firebase|leaflet)(\/|$)/.test(spec))
    expect(bad).toEqual([])
  })
})
