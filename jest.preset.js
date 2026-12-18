const nxPreset = require('@nx/jest/preset').default;
const path = require('path');

// @shelf/jest-mongodb looks for its config in each project's folder unless it is told where the file is.
process.env.MONGO_MEMORY_SERVER_FILE ??= path.join(__dirname, 'jest-mongodb-config.js');

module.exports = {
  ...nxPreset,
  setupFiles: [path.join(__dirname, '.jest', 'polyfills.js')],
  moduleNameMapper: {
    ...nxPreset.moduleNameMapper,
    '^\\./runtime_adapters$': path.join(__dirname, '.jest', 'mongodbRuntimeAdapters.js'),
  },
  coverageReporters: ['html', 'text', 'cobertura'],
  coverageThreshold: {
    global: {
      branches: 80,
      functions: 80,
      lines: 80,
      statements: 80,
    },
  },
  transformIgnorePatterns: ['node_modules/(?!(uuid)/)'],
};
process.env.TZ = 'UTC';
