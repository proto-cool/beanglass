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

## Production Build (Static Single-File Output)

```bash
pnpm build
```

Builds a single self-contained `dist/index.html` with all CSS, TypeScript, GLSL shaders, and SVG icon inlined (zero external assets or CORS module requests). Upload either the `dist/` folder or `dist/index.html` directly to any static host (Cloudflare Pages, Netlify Drop, GitHub Pages, S3/R2, Nginx/Caddy).
