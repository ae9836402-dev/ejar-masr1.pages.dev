// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * firestore.rules refuses any field of a listing that the ad form does not write (unitFields() + the owner/status fields on create).
 * The rules emulator cannot run everywhere, so this guards the SAME promise statically: if someone adds a field to the form and forgets the rules,
 * every publish would fail in production. It reads both files, so no rules emulator is needed.
 */
const rules = readFileSync('firestore.rules', 'utf8')
const form = ts.createSourceFile('UnitForm.tsx', readFileSync('src/pages/UnitForm.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

const listIn = (text: string): string[] => [...text.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1])
const unitFields = listIn(/function unitFields\(\) \{\s*return \[([\s\S]*?)\]\s*;?\s*\}/.exec(rules)![1])
const createExtras = listIn(/hasOnly\(unitFields\(\)\.concat\(\[([^\]]*)\]\)\)\s*\n\s*&& request\.resource\.data\.ownerId/.exec(rules)![1])
const updateExtras = listIn(/affectedKeys\(\)\.hasOnly\(unitFields\(\)\.concat\(\[([^\]]*)\]\)\)/.exec(rules)![1])

const names = (o: ts.ObjectLiteralExpression): string[] => o.properties.flatMap((p) => (ts.isSpreadAssignment(p) ? [] : ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p) ? [p.name.getText(form)] : []))
let editable: string[] = []
let created: string[] = []
const visit = (n: ts.Node): void => {
  if (ts.isVariableDeclaration(n) && n.name.getText(form) === 'editable' && n.initializer && ts.isObjectLiteralExpression(n.initializer)) editable = names(n.initializer)
  if (ts.isCallExpression(n) && n.expression.getText(form) === 'batch.set' && n.arguments[0]?.getText(form) === 'ref' && n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1])) created = names(n.arguments[1])
  ts.forEachChild(n, visit)
}
visit(form)

describe('ad form <-> firestore.rules field lists', () => {
  it('the parser found what it is supposed to compare (so this test cannot pass by comparing nothing)', () => {
    expect(editable.length).toBeGreaterThan(20)
    expect(created.length).toBeGreaterThan(8)
    expect(unitFields.length).toBeGreaterThan(20)
  })
  it('every field the form edits is allowed by the rules', () => {
    expect(editable.filter((f) => !unitFields.includes(f))).toEqual([])
  })
  it('every field written when an ad is created is allowed on create', () => {
    const allowed = [...unitFields, ...createExtras]
    expect(created.filter((f) => !allowed.includes(f))).toEqual([])
  })
  it('an owner edit (the editable fields plus ownerName, ownerType, updatedAt) is allowed', () => {
    const allowed = [...unitFields, ...updateExtras]
    for (const f of [...editable, 'ownerName', 'ownerType', 'updatedAt']) expect(allowed, f).toContain(f)
  })
  it('the rules never let an owner write a field the server alone controls', () => {
    for (const f of ['featuredUntil', 'featuredScope', 'lockedUntil', 'rentedUntil', 'rentedLeaseId', 'hiddenByLimit', 'expiryNoticeFor', 'viewCount']) {
      expect(unitFields).not.toContain(f)
      expect(createExtras).not.toContain(f)
      expect(updateExtras).not.toContain(f)
    }
  })
})
