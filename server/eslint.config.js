import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/storage/**',
      '**/.private-storage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/src/**/*.ts', '**/tests/**/*.ts', '**/*.config.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: globals.node,
    },
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'inline-type-imports',
        },
      ],
      eqeqeq: ['error', 'always'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-console': 'warn',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/client/**', '../../../client/**', '../../client/**'],
              message: 'Server code must NEVER import from client/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/src/seeds/**/*.ts', '**/src/server.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/src/controllers/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/client/**', '../../../client/**', '../../client/**'],
              message: 'Server code must NEVER import from client/.',
            },
            {
              group: ['@/models/*', '@/models/**', '../models/*', '../models/**', '**/models/**'],
              message:
                'Controllers must stay thin MVC adapters and call services, not Mongoose models directly.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/src/routes/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/client/**', '../../../client/**', '../../client/**'],
              message: 'Server code must NEVER import from client/.',
            },
            {
              group: [
                '@/models/**',
                '@/models/*',
                '@/repositories/**',
                '@/repositories/*',
                '../models/**',
                '../models/*',
                '../repositories/**',
                '../repositories/*',
              ],
              message: 'Routes must wire controllers and middlewares only.',
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
