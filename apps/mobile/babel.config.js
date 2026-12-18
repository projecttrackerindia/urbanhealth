// Project-wide babel config. It also applies to ../../packages/shared when Jest transforms it.
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
