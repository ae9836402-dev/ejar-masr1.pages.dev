// Only the two Sentry functions we use. Importing them by name here (and loading THIS file lazily from monitoring.ts) lets the bundler drop the rest of
// the library (replay, tracing, feedback ...), which keeps the Sentry download small.
export { init, captureException } from '@sentry/react'
