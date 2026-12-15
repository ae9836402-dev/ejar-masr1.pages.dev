import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', '.wrangler', 'monitoring'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.browser, ...globals.worker } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      // The input sanitizers (ad text, article text, ID/promo forms) strip control characters ON PURPOSE with /[\u0000-\u001f]/: that is the whole point of the regex.
      'no-control-regex': 'off',
    },
  },
  {
    // Firestore is imported ONLY through src/lib/firestore.ts (the small "lite" build). A direct import of the full SDK would bring back ~50 KB gzip on every first visit
    // and create a second, incompatible `Timestamp` class. The rules tests (tests/rules) run in Node against the emulator's own full SDK, so they are exempt.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/firestore.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'firebase/firestore', message: "Import Firestore from '../lib/firestore' (the lite build), never from 'firebase/firestore'." }] }],
    },
  },
  {
    // `useWorld()` in the API tests is a test fixture helper (sets up the fake database), not a React hook, so the hooks rule does not apply there.
    files: ['**/*.test.{ts,tsx}', 'functions/_tests/**/*.ts'],
    rules: { 'react-hooks/rules-of-hooks': 'off' },
  },
)
