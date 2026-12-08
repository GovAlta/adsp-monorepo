const { composePlugins, withNx } = require('@nx/webpack');
const { withReact } = require('@nx/react');

module.exports = composePlugins(withNx(), withReact(), (config) => {
  config.resolve.fallback = { ...config.resolve.fallback, path: false, fs: false };
  return config;
});
