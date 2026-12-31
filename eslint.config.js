import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'preview/', 'browser/screenshots/'] },
  js.configs.recommended,
  { files: ['browser/**/*.js'], languageOptions: { globals: { window: 'readonly', document: 'readonly', getComputedStyle: 'readonly' } } },
  {
    languageOptions: { globals: globals.node },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
      eqeqeq: 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      'no-var': 'error',
    },
  },
  {
    // These run in the page. Engines run on the server too.
    files: ['widget/**/*.js', 'games/**/*.js'],
    ignores: ['games/*/server.js', 'games/*/server/**'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, Arcade: 'readonly' } },
  },
];
