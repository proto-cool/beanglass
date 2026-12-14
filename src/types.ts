export type PresetId = 'heinz' | 'boston' | 'bbq' | 'chili';

export type BackdropMode = 'studio' | 'dark' | 'lightbox';

export type VesselStyle = 'beanmorphic' | 'monolith' | 'heirloom';

export type InteractionTool = 'grab' | 'poke' | 'drop-bean' | 'squeeze-sauce';

export interface BeanRecipePreset {
  id: PresetId;
  name: string;
  tagline: string;
  swatch: string;
  /** Creamy cooked bean interior / core flesh RGB (linear-ish sRGB) */
  beanBaseColor: [number, number, number];
  /** Sauce-stained skin tint RGB */
  beanStainColor: [number, number, number];
  /** Primary tomato / molasses sauce surface albedo RGB */
  sauceColor: [number, number, number];
  /** Beer-Lambert RGB optical absorption coefficients (higher = absorbed faster) */
  sauceAbsorption: [number, number, number];
  /** Backlit subsurface forward-scatter glow RGB */
  sauceScatterColor: [number, number, number];
  /** Suspended pepper / paprika / herb / caramelized flecks intensity (0..1) */
  spiceIntensity: number;
  /** Wet clearcoat glossiness (0..1) */
  glossiness: number;
  /** Default physical viscosity (0.15..1.0) */
  viscosity: number;
  /** Default sauce cohesion / stickiness (0.15..1.0) */
  cohesion: number;
  /** Roast darkness variation across beans (0..1) */
  roastVariation: number;
}

export interface SimulationConfig {
  presetId: PresetId;
  neckRadius: number;        // 0.068 .. 0.235
  viscosity: number;         // 0.12 .. 1.0 (base recipe viscosity)
  cohesion: number;          // 0.15 .. 1.0
  warmth: number;            // 0.0 (6°C cold pantry) .. 1.0 (85°C piping hot)
  beanCount: number;         // 60 .. 300 (split evenly across 2 coupled 2.5D layers)
  gravityScale: number;      // 0.0 .. 2.4 (1.0 = Earth)
  lightAngleDeg: number;     // -160 .. 160 studio softbox angle
  lightElevation: number;    // 0.25 .. 0.92
  backdrop: BackdropMode;
  vesselStyle: VesselStyle;
  glassOpacity: number;      // 0.15 .. 1.0
  soundEnabled: boolean;
  paused: boolean;
  zenMode: boolean;
  tool: InteractionTool;
}

export interface TelemetryData {
  topBeans: number;
  bottomBeans: number;
  totalBeans: number;
  sauceParticles: number;
  activeBubbles: number;
  activeFilaments: number;
  beansPerMin: number;
  elapsedSeconds: number;
  fps: number;
  jammed: boolean;
}
