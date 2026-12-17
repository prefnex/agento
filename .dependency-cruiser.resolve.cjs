// Feeds dependency-cruiser's enhanced-resolve only; this app is not built with webpack.
const path = require('node:path')

module.exports = {
  resolve: {
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.d.ts', '.js'],
      '.mjs': ['.mts', '.d.mts', '.mjs'],
      '.cjs': ['.cts', '.d.cts', '.cjs'],
    },
    alias: {
      '~': path.resolve(__dirname, 'inertia'),
      '@generated': path.resolve(__dirname, '.adonisjs/client'),
    },
  },
}
