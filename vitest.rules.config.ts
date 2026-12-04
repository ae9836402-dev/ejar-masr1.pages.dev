import { defineConfig } from 'vitest/config'
// globals: true is required: the rules tests call describe/it/beforeAll without importing them.
// fileParallelism: false is REQUIRED: every file clears the SAME emulator database (clearFirestore) before each test. Run in parallel, one file wipes the
// profiles the other file's rules are reading in the middle of its test, which shows up as random "Null value error" / "evaluation error" failures.
export default defineConfig({ test: { environment: 'node', globals: true, include: ['tests/rules/**/*.test.ts'], testTimeout: 20000, fileParallelism: false } })
