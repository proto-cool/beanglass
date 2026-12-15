# Beanglass

A hyperrealistic single-page WebGL2 baked-bean hourglass playground built with TypeScript, Vite, custom multi-pass GLSL shaders, 3D rigid-body physics, coupled SPH sauce simulation, and procedural Web Audio foley.

## Features

- **Photorealistic Multi-Pass WebGL2 Renderer**:
  - Exact tangent-circle blown twin-orb glass vessel with thin-wall refraction, dispersion, world-locked studio reflections, and curved-glass sauce smears.
  - Volumetric bean & sauce pipeline: GPU-blurred deep submerged beans veiled inside caramelized tomato-sienna broth, Beer-Lambert absorption gradients, crisp emergent haricot beans with live contact squash deformation, and velocity-stretched anisotropic pouring sauce ribbons.
  - Three studio environments (`Atelier`, `Void`, `Solar`), three vessel rings (`Pure`, `Halo`, `Ticks`), and four sauce recipes (`Classic Tomato`, `Boston Molasses`, `Smoky BBQ`, `Chili Inferno`).
- **True 3D Depth Physics & Coupled Viscous Fluid**:
  - 200 soft cooked beans in a curved 3D oblate twin-orb cavity with warm-started Symmetric Gauss-Seidel sequential impulses, split-impulse position solving, and natural idle sleep (`0.0000 px` settled stillness).
  - Packing-dependent squeeze-film lubrication calibrated to ~`01:00` (`60s`) for 200 beans with co-flowing SPH tomato sauce, smooth capillary liquid bridges, and viscous lateral slumping.
- **Interactive Controls & Procedural Foley**:
  - **Tilt** (drag to tilt/swirl), **Stir** (weighty spoon-in-sauce interaction), **+ Bean** / **+ Glaze**, **Tap** glass shockwave, **Flip** (`Space`), **Pause** (`P`), **Sound** (`M`), and **Zen** (`Z`).
  - Live **Tune** popover (neck width, viscosity, cohesion, warmth, bean count, gravity, lighting) with one-click **Defaults** reset.

## Development

```bash
pnpm install
pnpm dev
```

## Production Build

```bash
pnpm build
```

Builds `dist/index.html` with all CSS, TypeScript and GLSL shaders inlined (no module requests, no CORS), plus the static files that sit beside it:

| File | Purpose |
| --- | --- |
| `og.jpg` | 1200×630 social preview (Open Graph / Twitter card) |
| `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `icon-*.png` | Browser, home-screen and install icons |
| `site.webmanifest` | Install metadata |
| `robots.txt`, `sitemap.xml` | Generated at build time from the site URL |

Upload the whole `dist/` folder to any static host (Cloudflare Pages, Netlify, GitHub Pages, S3/R2, Nginx/Caddy). `dist/index.html` on its own still runs, but without icons or a link preview.

### Site URL & SEO

The canonical link, `og:url`, `og:image`, the JSON-LD block, `robots.txt` and `sitemap.xml` all use one absolute URL, `https://beanglass.proto.cool/` by default. Override it for another deploy:

```bash
SITE_URL=https://example.com/beanglass/ pnpm build
```

In `index.html` the URL is written as `__SITE_URL__`; `vite.config.ts` (`seoPlugin`) fills it in. To refresh the social image, replace `public/og.jpg` (1200×630).
