import { defineConfig, type Plugin } from 'vite';

/**
 * Public origin the site is served from. Canonical link, Open Graph/Twitter image URLs,
 * JSON-LD, robots.txt and sitemap.xml all derive from it (scrapers require absolute URLs).
 * Override per deploy with `SITE_URL=https://example.com/ pnpm build`.
 */
const SITE_URL = (process.env.SITE_URL ?? 'https://beanglass.proto.cool/').replace(/\/*$/, '/');

/**
 * Injects SITE_URL into index.html (`__SITE_URL__` tokens) and emits robots.txt + sitemap.xml.
 * Runs `pre` so Vite's HTML asset pass sees absolute https URLs and leaves og:image alone.
 */
function seoPlugin(): Plugin {
  return {
    name: 'seo-site-url',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replaceAll('__SITE_URL__', SITE_URL),
    },
    generateBundle() {
      if (this.meta.watchMode) return;
      const lastmod = new Date().toISOString().slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source:
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          `  <url>\n    <loc>${SITE_URL}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>\n` +
          '</urlset>\n',
      });
    },
  };
}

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
  plugins: [seoPlugin(), minifyGlslRawPlugin(), singleFileStaticPlugin()],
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
