import js from '@eslint/js';
import expoConfig from 'eslint-config-expo/flat.js';
import globals from 'globals';
import { config, configs } from 'typescript-eslint';

export default config(
  { ignores: ['dist/**', 'node_modules/**', 'dataset/**', '.expo/**', 'src/data/normalized/**'] },
  js.configs.recommended,
  ...configs.recommended,
  ...expoConfig,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
);
