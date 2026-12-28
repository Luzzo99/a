/** Everything runs twice: iOS and Android differ in notifications, permissions and storage. */
const project = (platform) => {
  // The two options left out belong to the main configuration, not to a project.
  const { passWithNoTests: _passWithNoTests, watchPlugins: _watchPlugins, ...preset } = require(
    `jest-expo/${platform}/jest-preset`,
  );
  return {
    ...preset,
    displayName: platform,
    rootDir: __dirname,
    testMatch: ['<rootDir>/tests/**/*.test.{ts,tsx}'],
    setupFiles: [
      ...preset.setupFiles,
      require.resolve('react-native-gesture-handler/jestSetup'),
      '<rootDir>/tests/setup.ts',
    ],
    clearMocks: true,
    resolver: 'react-native-reanimated/jest/resolver.js',
    // These two libraries exist only as ES modules, which Jest must translate.
    transform: { ...preset.transform, '\\.mjs$': preset.transform['\\.[jt]sx?$'] },
    transformIgnorePatterns: preset.transformIgnorePatterns.map((pattern) =>
      pattern.replace('(?!(.pnpm|', '(?!(.pnpm|lucide-react-native|marked|'),
    ),
  };
};

module.exports = { projects: ['ios', 'android'].map(project) };
