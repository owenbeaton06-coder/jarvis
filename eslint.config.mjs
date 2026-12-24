// Finds real mistakes, not style. Rules that only argue about taste are off, so a warning always means something.
import tseslint from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
  { ignores: ['**/node_modules/**', 'out/**', 'dist/**', 'dist-web/**', 'server/dist/**', 'resources/**', 'src/renderer/public/**', '**/*.min.js', 'native/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    files: ['**/*.{ts,tsx,mts}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { '@typescript-eslint': tseslint.plugin, 'react-hooks': hooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none', destructuredArrayIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-misused-new': 'error',
      '@typescript-eslint/no-unsafe-function-type': 'error'
    }
  },
  {
    files: ['**/*.{ts,tsx,mts,mjs,js}'],
    rules: {
      'no-debugger': 'error', 'no-dupe-keys': 'error', 'no-dupe-else-if': 'error', 'no-duplicate-case': 'error', 'no-unreachable': 'error', 'no-self-assign': 'error', 'no-self-compare': 'error',
      'no-constant-binary-expression': 'error', 'no-unsafe-finally': 'error', 'no-unsafe-negation': 'error', 'no-loss-of-precision': 'error', 'no-sparse-arrays': 'error', 'use-isnan': 'error', 'valid-typeof': 'error',
      'no-eval': 'error', 'no-new-func': 'error', 'no-implied-eval': 'error', 'no-async-promise-executor': 'error', 'no-invalid-regexp': 'error', 'no-empty-pattern': 'error', 'no-template-curly-in-string': 'error'
    }
  },
  // Playwright needs the empty pattern, and tests feed odd strings on purpose.
  { files: ['tests/**'], rules: { 'no-empty-pattern': 'off', 'no-template-curly-in-string': 'off' } }
)
