export default {
  displayName: 'unified-workspace-app',
  preset: '../../../jest.preset.js',
  transform: { '^.+\\.[tj]sx?$': ['babel-jest', { presets: ['@nx/react/babel'] }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  coverageDirectory: '../../../coverage/apps/unified-workspace/app',
};
