import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', '.wrangler'] },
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
    // functions/ is Cloudflare worker code, not React. Its test helpers are named like useWorld() (a plain function that builds a fake environment), and the
    // "rules of hooks" check mistakes any function whose name starts with "use" for a React hook. The React rules do not apply there.
    files: ['functions/**/*.{ts,tsx}'],
    rules: { 'react-hooks/rules-of-hooks': 'off', 'react-hooks/exhaustive-deps': 'off' },
  },
  {
    // Firestore is imported ONLY through src/lib/firestore.ts (the small "lite" build). A direct import of the full SDK would bring back ~50 KB gzip on every first visit
    // and create a second, incompatible `Timestamp` class.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/firestore.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'firebase/firestore', message: "Import Firestore from '../lib/firestore' (the lite build), never from 'firebase/firestore'." }] }],
    },
  },
)
