const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  { ignores: ['dist/**', '.expo/**', 'android/**', 'ios/**', 'expo-env.d.ts'] },
  expo,
  { files: ['jest.config.js'], languageOptions: { globals: { __dirname: 'readonly' } } },
  { files: ['public/sw.js'], languageOptions: { globals: { self: 'readonly' } } },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': 'error',
      // TypeScript checks these better.
      'import/namespace': 'off',
      'import/no-named-as-default-member': 'off',
    },
  },
  {
    files: ['app/**/*.tsx', 'src/**/*.tsx'],
    ignores: ['src/components/text.tsx', 'src/components/markdown.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-native',
              importNames: ['Text'],
              message: 'Use @/components/text, which has a limit for enlarged text.',
            },
          ],
          patterns: [
            {
              group: ['lucide-react-native', 'lucide-react-native/*'],
              message: 'Use @/components/icons: from the library all of them would come.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'JSXOpeningElement[name.name="TextInput"]:not(:has(JSXAttribute[name.name="maxFontSizeMultiplier"]))',
          message: 'A field needs a limit for enlarged text: maxFontSizeMultiplier.',
        },
      ],
    },
  },
]);
