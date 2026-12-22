import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/*.js',
      'dist/**',
      'dist-electron/**',
      'release/**',
      'node_modules/**',
      'services/macos/ControlWidgets/build/**',
    ],
  },
  {
    files: ['src/desktop/**/*.{ts,tsx}', 'services/electron/**/*.ts', 'tests/**/*.ts', 'vite.config.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
      globals: { Buffer: 'readonly', console: 'readonly', process: 'readonly' },
    },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      // Start with rules that identify actual React correctness risks. The
      // existing unused-code/style backlog can be tightened independently.
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  }
);
