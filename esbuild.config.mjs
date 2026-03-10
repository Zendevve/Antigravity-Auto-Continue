/**
 * esbuild configuration for Nova VS Code extension
 * Bundles src/ into dist/extension.js with CommonJS format
 */

import * as esbuild from 'esbuild';

const isProduction = process.env.NODE_ENV === 'production';

/** @type {esbuild.BuildOptions} */
const baseConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  external: ['vscode', 'ws'],
  treeShaking: true,
  sourcemap: isProduction ? false : 'inline',
  minify: isProduction,
  outfile: 'dist/extension.js',
};

if (isProduction) {
  // Production build: minified, no sourcemaps
  await esbuild.build(baseConfig);
  console.log('Production build complete: dist/extension.js');
} else {
  // Development build: with sourcemaps and watch mode
  const ctx = await esbuild.context(baseConfig);
  await ctx.watch();
  console.log('Development build ready: watching for changes...');

  // Optional: serve for development
  // await ctx.serve({ servedir: 'dist', port: 3000 });
}
