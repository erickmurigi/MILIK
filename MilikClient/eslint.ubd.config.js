// Fast pre-build guard (no plugins): fails the build on a binding used before its
// definition, which crashes at runtime with "Cannot access X before initialization".
export default [
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    // Ignore inline eslint-disable comments: they name plugin rules this config doesn't load.
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-use-before-define': ['error', { functions: false, classes: true, variables: true }],
    },
  },
]
