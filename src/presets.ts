import type { BeanRecipePreset, PresetId, SimulationConfig } from './types';

// All RGB colors here are calibrated in TRUE LINEAR optical space for our HDR + ACES WebGL2 pipeline!
export const PRESETS: Record<PresetId, BeanRecipePreset> = {
  heinz: {
    id: 'heinz',
    name: 'Classic Tomato',
    tagline: 'Plump creamy ivory-peach haricot beans in deep caramelized sienna-tomato sauce',
    swatch: '#b83c14',
    // Reference-calibrated luminous creamy ivory-peach haricot crowns (matches ladle #F0CCA6 after ACES!)
    beanBaseColor: [0.77, 0.43, 0.255],
    // Soft warm rosy-apricot cooked bean shoulder
    beanStainColor: [0.58, 0.21, 0.082],
    // Deep caramelized burnt-sienna / dark brick-tomato broth (matches pot #6c1a02 -> #8c2a0c!)
    sauceColor: [0.185, 0.017, 0.0028],
    // Beer-Lambert extinction: rosy creamy crown -> luminous amber-orange (#e47e2a) -> deep russet (#9b3902) -> dark mahogany!
    sauceAbsorption: [0.40, 1.68, 3.65],
    // Luminous warm tomato-amber backlit scatter
    sauceScatterColor: [0.76, 0.175, 0.018],
    spiceIntensity: 0.0,
    glossiness: 0.96,
    viscosity: 0.44,
    cohesion: 0.48,
    roastVariation: 0.22,
  },
  boston: {
    id: 'boston',
    name: 'Boston Molasses',
    tagline: 'Slow-baked golden beans in glossy dark brown-sugar molasses',
    swatch: '#5e1d08',
    beanBaseColor: [0.52, 0.26, 0.125],
    beanStainColor: [0.30, 0.095, 0.030],
    sauceColor: [0.095, 0.0095, 0.0016],
    sauceAbsorption: [0.85, 2.40, 4.85],
    sauceScatterColor: [0.56, 0.105, 0.012],
    spiceIntensity: 0.08,
    glossiness: 0.97,
    viscosity: 0.86,
    cohesion: 0.78,
    roastVariation: 0.28,
  },
  bbq: {
    id: 'bbq',
    name: 'Smoky BBQ',
    tagline: 'Rich smoked mahogany paprika glaze with glossy maple sheen',
    swatch: '#85280c',
    beanBaseColor: [0.58, 0.30, 0.15],
    beanStainColor: [0.38, 0.125, 0.042],
    sauceColor: [0.145, 0.014, 0.0022],
    sauceAbsorption: [0.62, 2.05, 4.25],
    sauceScatterColor: [0.68, 0.135, 0.014],
    spiceIntensity: 0.16,
    glossiness: 0.95,
    viscosity: 0.72,
    cohesion: 0.66,
    roastVariation: 0.26,
  },
  chili: {
    id: 'chili',
    name: 'Chili Inferno',
    tagline: 'Deep spiced brick-crimson chili broth with crushed red paprika',
    swatch: '#9c1709',
    beanBaseColor: [0.60, 0.30, 0.155],
    beanStainColor: [0.44, 0.12, 0.040],
    sauceColor: [0.23, 0.012, 0.0022],
    sauceAbsorption: [0.38, 2.35, 4.75],
    sauceScatterColor: [0.82, 0.090, 0.012],
    spiceIntensity: 0.28,
    glossiness: 0.94,
    viscosity: 0.38,
    cohesion: 0.38,
    roastVariation: 0.24,
  },
};

export const PRESET_LIST: BeanRecipePreset[] = [
  PRESETS.heinz,
  PRESETS.boston,
  PRESETS.bbq,
  PRESETS.chili,
];

export const DEFAULT_CONFIG: SimulationConfig = {
  presetId: 'heinz',
  neckRadius: 0.079,
  viscosity: PRESETS.heinz.viscosity,
  cohesion: PRESETS.heinz.cohesion,
  warmth: 0.48,
  beanCount: 200,
  gravityScale: 1.0,
  lightAngleDeg: -34,
  lightElevation: 0.56,
  backdrop: 'studio',
  vesselStyle: 'monolith',
  glassOpacity: 0.94,
  soundEnabled: false,
  paused: false,
  zenMode: false,
  tool: 'grab',
};
