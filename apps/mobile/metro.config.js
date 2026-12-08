const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(projectRoot);

// Monorepo workspace watchFolders & node_modules resolution
config.watchFolders = Array.from(new Set([...(config.watchFolders || []), monorepoRoot]));
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

// Preserve React Native main fields so @solana/kit & MWA resolve RN entry points instead of browser/ESM
const existingMainFields = Array.isArray(config.resolver.resolverMainFields)
  ? config.resolver.resolverMainFields
  : ['react-native', 'browser', 'main'];
config.resolver.resolverMainFields = [
  'react-native',
  ...existingMainFields.filter((field) => field !== 'react-native'),
];

// Preserve unstable_conditionNames if set, ensuring 'react-native' condition is prioritized
if (Array.isArray(config.resolver.unstable_conditionNames)) {
  config.resolver.unstable_conditionNames = [
    'react-native',
    ...config.resolver.unstable_conditionNames.filter((name) => name !== 'react-native'),
  ];
}

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(projectRoot, 'node_modules', '.cache', 'metro') }),
];

module.exports = config;
