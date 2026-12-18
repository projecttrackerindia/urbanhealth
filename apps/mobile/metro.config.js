// Metro config: lets the app import the shared package that lives outside the app root
// (packages/shared), as `@uh/shared`.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, '../../packages/shared');

const config = getDefaultConfig(projectRoot);

// 1. Watch the shared folder so edits there hot-reload.
config.watchFolders = [...(config.watchFolders ?? []), sharedRoot];

// 2. Resolve `@uh/shared` to the package folder (its package.json points at src/index.ts).
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  '@uh/shared': sharedRoot,
};

// 3. Dependencies of files in packages/shared resolve from this app's node_modules first,
//    so there is only one copy of each library in the bundle.
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

module.exports = config;
