export default {
  displayName: 'adsp-proxy',
  preset: '../../jest-cover.preset.js',
  globals: {},
  transform: {
    '^.+\\.[tj]s$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.spec.json',
      },
    ],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/apps/adsp-proxy',
  testEnvironment: 'node',
  coverageThreshold: { global: { lines: 80 } },
  coveragePathIgnorePatterns: ['/node_modules/', '/src/testing/'],
};
