#!/usr/bin/env node
// Generates the VAPID key pair that lets this site send phone notifications (Web Push). No packages needed: node scripts/generate-vapid.mjs
// Run it ONCE and keep the output: if you ever generate a new pair, every phone has to turn notifications on again.
import { generateKeyPairSync } from 'node:crypto'

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const jwk = privateKey.export({ format: 'jwk' })
const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url')

console.log(`
Add these two in Cloudflare Pages > Settings > Variables and secrets (Production), then redeploy:

  VAPID_PUBLIC_KEY   (Text)    ${publicKey}
  VAPID_PRIVATE_KEY  (Secret)  ${jwk.d}

The private key is a SECRET: do not put it in GitHub, in chat messages or in the browser code.
Optional: VAPID_SUBJECT = mailto:you@example.com (defaults to your site address).
`)
