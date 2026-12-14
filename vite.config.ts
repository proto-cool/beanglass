import { defineConfig, type Plugin } from 'vite';

/**
 * Strips GLSL comments and redundant indentation during production builds
 * while preserving every newline and preprocessor directive verbatim.
 */
function minifyGlslRawPlugin(): Plugin {
  return {
    name: 'minify-glsl-raw',
    apply: 'build',
    transform(code, id) {
      if (!/\.(glsl|vert|frag)\?raw$/.test(id)) return null;
      return code.replace(/^export default (".*");?\s*$/s, (_full, jsonLit: string) => {
        try {
          const src: string = JSON.parse(jsonLit);
          const compact = src
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .split('\n')
            .map((line) => line.replace(/\/\/.*$/, '').trim())
            .filter((line) => line.length > 0)
            .join('\n');
          return `export default ${JSON.stringify(compact)};`;
        } catch {
          return _full;
        }
      });
    },
  };
}

/**
 * Emits a single zero-dependency self-contained dist/index.html (inline CSS + IIFE JS).
 * Eliminates CORS/MIME/module-path failures on any static file/folder host or local file:// open.
 */
function singleFileStaticPlugin(): Plugin {
  return {
    name: 'single-file-static',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      let htmlAssetKey: string | null = null;
      const jsChunks: string[] = [];
      const cssAssets: string[] = [];
      const removeKeys: string[] = [];

      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'asset' && fileName.endsWith('.html')) {
          htmlAssetKey = fileName;
        } else if (output.type === 'chunk' && output.isEntry) {
          jsChunks.push(output.code);
          removeKeys.push(fileName);
        } else if (output.type === 'asset' && fileName.endsWith('.css')) {
          cssAssets.push(typeof output.source === 'string' ? output.source : Buffer.from(output.source).toString('utf8'));
          removeKeys.push(fileName);
        }
      }

      if (!htmlAssetKey) return;
      const htmlOutput = bundle[htmlAssetKey];
      if (htmlOutput.type !== 'asset') return;

      let html = typeof htmlOutput.source === 'string'
        ? htmlOutput.source
        : Buffer.from(htmlOutput.source).toString('utf8');

      // Remove external script/stylesheet tags emitted by Vite
      html = html.replace(/<script\b[^>]*\bsrc="[^"]*"[^>]*><\/script>\s*/gi, '');
      html = html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>\s*/gi, '');
      html = html.replace(/<link\b[^>]*\brel="modulepreload"[^>]*>\s*/gi, '');

      // Inline CSS into <head> (function replacer avoids $& / $' substitution!)
      if (cssAssets.length > 0) {
        const inlineCss = cssAssets.join('\n').replace(/<\/style/gi, '<\\/style');
        html = html.replace('</head>', () => `  <style>${inlineCss}</style>\n  </head>`);
      }

      // Inline IIFE JS at the end of <body> so DOM elements exist immediately
      if (jsChunks.length > 0) {
        const inlineJs = jsChunks.join('\n').replace(/<\/script/gi, '<\\/script');
        html = html.replace('</body>', () => `  <script>${inlineJs}</script>\n  </body>`);
      }

      htmlOutput.source = html;
      for (const key of removeKeys) {
        delete bundle[key];
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [minifyGlslRawPlugin(), singleFileStaticPlugin()],
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
});
