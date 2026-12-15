/**
 * THE ONLY place the app imports Firestore from. Import from here (`'../lib/firestore'`), never from 'firebase/firestore'.
 *
 * It is the "lite" build: plain HTTPS requests, about half the download of the full SDK, and no long-lived connection to open before the first read.
 * This app only does one-off reads and writes (no live listeners, no offline cache, no transactions), so nothing is lost.
 * Two builds must never be mixed: their `Timestamp` classes are different, and `instanceof` between them is false. ESLint (no-restricted-imports) enforces this.
 *
 * If you ever need onSnapshot / offline persistence / runTransaction, they live in the full SDK: change this one file (and use it everywhere), not single imports.
 */
export * from 'firebase/firestore/lite'
