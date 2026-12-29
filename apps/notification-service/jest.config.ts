/* eslint-disable */


export default {
  displayName: 'notification-service',
  preset: './jest.preset.js',
  globals: {},
  coverageDirectory: '../../coverage/apps/notification-service',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^uuid$': require.resolve('uuid'),
  },
  // domutils 4.x (forced by root overrides) is ESM-only and required by botbuilder via htmlparser2.
  // Also covers domutils' own nested ESM dependencies (domhandler, entities, etc.).
  transformIgnorePatterns: ['^(?!.*/node_modules/domutils/).*/node_modules/(?!uuid/)'],
  transform: {
    '^.+/node_modules/domutils/.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs' } }],
    '^.+\\.hbs$': '../../hbs-raw-loader.js',
  },
};
