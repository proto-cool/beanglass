import { NECK_MAX, NECK_MIN } from '../geometry/hourglass';
import { DEFAULT_CONFIG, PRESETS, PRESET_LIST } from '../presets';
import type {
  BackdropMode,
  InteractionTool,
  PresetId,
  SimulationConfig,
  TelemetryData,
  VesselStyle,
} from '../types';

export interface ControlCallbacks {
  onConfigChange: (patch: Partial<SimulationConfig>) => void;
  onSelectPreset: (id: PresetId) => void;
  onResetTune: () => void;
  onFlip: () => void;
  onTap: () => void;
  onShake: () => void;
  onReset: () => void;
}

const ICON_SOUND_OFF = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`;
const ICON_SOUND_ON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_SLIDERS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><circle cx="9" cy="7" r="2.2" fill="currentColor"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="15" cy="17" r="2.2" fill="currentColor"/></svg>`;
const ICON_FLIP = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
const ICON_RESET = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;

export class ControlsUI {
  private readonly callbacks: ControlCallbacks;
  private config: SimulationConfig;

  private readonly elCountReadout: HTMLElement;
  private readonly elTimer: HTMLElement;
  private readonly elJamBadge: HTMLElement;
  private readonly elTapBtn: HTMLButtonElement;
  private readonly elPresetLabel: HTMLElement;
  private readonly elBeanCount: HTMLElement;

  private readonly sliderNeck: HTMLInputElement;
  private readonly valNeck: HTMLElement;
  private readonly sliderWarmth: HTMLInputElement;
  private readonly valWarmth: HTMLElement;
  private readonly sliderVisc: HTMLInputElement;
  private readonly valVisc: HTMLElement;
  private readonly sliderGravity: HTMLInputElement;
  private readonly valGravity: HTMLElement;

  private readonly btnPause: HTMLButtonElement;
  private readonly btnSound: HTMLButtonElement;
  private readonly btnResetTune: HTMLButtonElement;
  private readonly btnZen: HTMLButtonElement;
  private readonly btnZenExit: HTMLButtonElement;
  private readonly btnTune: HTMLButtonElement;
  private readonly popoverEl: HTMLElement;
  private readonly hintEl: HTMLElement;

  private readonly presetButtons = new Map<PresetId, HTMLButtonElement>();
  private readonly toolButtons = new Map<InteractionTool, HTMLButtonElement>();
  private readonly backdropButtons = new Map<BackdropMode, HTMLButtonElement>();
  private readonly vesselButtons = new Map<VesselStyle, HTMLButtonElement>();

  private tuneOpen = false;

  constructor(root: HTMLElement, initialConfig: SimulationConfig, callbacks: ControlCallbacks) {
    this.config = { ...initialConfig };
    this.callbacks = callbacks;

    root.innerHTML = this.renderMarkup();

    this.elCountReadout = root.querySelector('[data-tel="counts"]')!;
    this.elTimer = root.querySelector('[data-tel="timer"]')!;
    this.elJamBadge = root.querySelector('[data-tel="jam"]')!;
    this.elTapBtn = root.querySelector('[data-action="tap"]')!;
    this.elPresetLabel = root.querySelector('[data-preset-label]')!;
    this.elBeanCount = root.querySelector('[data-val="beans"]')!;

    this.sliderNeck = root.querySelector('[data-slider="neck"]')!;
    this.valNeck = root.querySelector('[data-val="neck"]')!;
    this.sliderWarmth = root.querySelector('[data-slider="warmth"]')!;
    this.valWarmth = root.querySelector('[data-val="warmth"]')!;
    this.sliderVisc = root.querySelector('[data-slider="visc"]')!;
    this.valVisc = root.querySelector('[data-val="visc"]')!;
    this.sliderGravity = root.querySelector('[data-slider="gravity"]')!;
    this.valGravity = root.querySelector('[data-val="gravity"]')!;

    this.btnPause = root.querySelector('[data-toggle="pause"]')!;
    this.btnSound = root.querySelector('[data-toggle="sound"]')!;
    this.btnResetTune = root.querySelector('[data-action="reset-tune"]')!;
    this.btnZen = root.querySelector('[data-action="zen"]')!;
    this.btnZenExit = root.querySelector('[data-action="zen-exit"]')!;
    this.btnTune = root.querySelector('[data-action="toggle-tune"]')!;
    this.popoverEl = root.querySelector('.tune-popover')!;
    this.hintEl = root.querySelector('.gesture-whisper')!;

    for (const preset of PRESET_LIST) {
      const btn = root.querySelector<HTMLButtonElement>(`[data-preset="${preset.id}"]`);
      if (btn) this.presetButtons.set(preset.id, btn);
    }
    for (const t of ['grab', 'poke', 'drop-bean', 'squeeze-sauce'] as InteractionTool[]) {
      const btn = root.querySelector<HTMLButtonElement>(`[data-tool="${t}"]`);
      if (btn) this.toolButtons.set(t, btn);
    }
    for (const b of ['studio', 'dark', 'lightbox'] as BackdropMode[]) {
      const btn = root.querySelector<HTMLButtonElement>(`[data-backdrop="${b}"]`);
      if (btn) this.backdropButtons.set(b, btn);
    }
    for (const v of ['monolith', 'beanmorphic', 'heirloom'] as VesselStyle[]) {
      const btn = root.querySelector<HTMLButtonElement>(`[data-vessel="${v}"]`);
      if (btn) this.vesselButtons.set(v, btn);
    }

    this.bindEvents(root);
    this.syncUI(this.config);
    this.applyPopoverState();
  }

  private renderMarkup(): string {
    const presetDots = PRESET_LIST.map(
      (p) => `
      <button class="bean-dot-btn" data-preset="${p.id}" title="${p.name} — ${p.tagline}" aria-label="${p.name}">
        <span class="bean-dot" style="--swatch: ${p.swatch}"></span>
      </button>`
    ).join('');

    return `
      <!-- Zen Mode Restore Pill -->
      <button class="zen-restore-pill glass-pill" data-action="zen-exit" title="Restore HUD (H)">
        <span class="mini-bean-mark"></span>
        <span>beanglass</span>
      </button>

      <!-- Minimal Top-Left Wordmark & Quiet Live Telemetry -->
      <header class="hud-brand hud-chrome">
        <div class="brand-line">
          <span class="mini-bean-mark"></span>
          <h1 class="brand-name">beanglass</h1>
        </div>
        <div class="quiet-meta">
          <span data-tel="counts">200 / 0</span>
          <span class="meta-dot">·</span>
          <span data-tel="timer">00:00</span>
        </div>
        <div class="jam-pill glass-pill" data-tel="jam" aria-live="polite">
          <span class="jam-dot"></span>
          <span>tap glass</span>
        </div>
      </header>

      <!-- Minimal Top-Right Controls & Collapsible Frosted Popover -->
      <aside class="top-right-wrap hud-chrome">
        <div class="top-right-bar">
          <button class="icon-pill glass-pill" data-toggle="sound" title="Toggle foley audio" aria-label="Toggle audio">
            ${ICON_SOUND_OFF}
          </button>
          <button class="tune-pill glass-pill" data-action="toggle-tune" aria-expanded="false">
            ${ICON_SLIDERS}
            <span>Tune</span>
          </button>
        </div>

        <section class="tune-popover glass-card">
          <div class="tune-top-bar">
            <span class="tune-title">Tune</span>
            <button class="micro-pill tune-reset-btn" data-action="reset-tune" title="Restore default Tune settings">
              ${ICON_RESET}
              <span>Defaults</span>
            </button>
          </div>

          <div class="tune-block">
            <div class="tune-head">
              <span>Glaze</span>
              <span class="tune-val" data-preset-label>Classic Tomato</span>
            </div>
            <div class="bean-dots-row">${presetDots}</div>
          </div>

          <div class="tune-block tune-sliders">
            <label class="clean-slider">
              <div class="tune-head">
                <span>Narrowing</span>
                <span class="tune-val" data-val="neck">12.2 mm</span>
              </div>
              <input type="range" data-slider="neck" min="${NECK_MIN}" max="${NECK_MAX}" step="0.002" />
            </label>

            <label class="clean-slider">
              <div class="tune-head">
                <span>Warmth</span>
                <span class="tune-val" data-val="warmth">44°C</span>
              </div>
              <input type="range" class="warmth-track" data-slider="warmth" min="0.0" max="1.0" step="0.01" />
            </label>

            <label class="clean-slider">
              <div class="tune-head">
                <span>Viscosity</span>
                <span class="tune-val" data-val="visc">58%</span>
              </div>
              <input type="range" data-slider="visc" min="0.12" max="1.0" step="0.01" />
            </label>

            <div class="clean-slider">
              <div class="tune-head">
                <span>Gravity</span>
                <div class="grav-quick">
                  <button class="micro-pill" data-grav="0">0g</button>
                  <button class="micro-pill" data-grav="1">1g</button>
                  <span class="tune-val" data-val="gravity">1.0g</span>
                </div>
              </div>
              <input type="range" data-slider="gravity" min="0.0" max="2.2" step="0.02" />
            </div>
          </div>

          <div class="tune-block tune-switches">
            <div class="seg-track" aria-label="Environment">
              <button class="seg-opt" data-backdrop="studio">Atelier</button>
              <button class="seg-opt" data-backdrop="dark">Void</button>
              <button class="seg-opt" data-backdrop="lightbox">Solar</button>
            </div>

            <div class="seg-track" aria-label="Glass detail">
              <button class="seg-opt" data-vessel="monolith">Pure</button>
              <button class="seg-opt" data-vessel="beanmorphic">Halo</button>
              <button class="seg-opt" data-vessel="heirloom">Ticks</button>
            </div>
          </div>

          <div class="tune-footer">
            <div class="bean-stepper">
              <button class="step-btn" data-beans-delta="-20" aria-label="Fewer beans">−</button>
              <span class="step-val"><span data-val="beans">200</span> beans</span>
              <button class="step-btn" data-beans-delta="20" aria-label="More beans">+</button>
            </div>
            <div class="footer-actions">
              <button class="micro-pill" data-toggle="pause">Pause</button>
              <button class="micro-pill" data-action="zen" title="Hide UI (H)">Zen</button>
            </div>
          </div>
        </section>
      </aside>

      <!-- Subtle First-Visit Gesture Whisper (dissolves cleanly on first interaction) -->
      <div class="gesture-whisper hud-chrome" aria-hidden="true">drag to tilt · tap glass · space to flip</div>

      <!-- Ultra-Sleek Floating Dynamic-Island Capsule Dock -->
      <nav class="floating-dock glass-pill hud-chrome" aria-label="Beanglass controls">
        <button class="dock-flip" data-action="flip" title="Flip 180° (Space)">
          ${ICON_FLIP}
          <span>Flip</span>
        </button>

        <button class="dock-tap" data-action="tap" title="Knock glass to break jams (T)">
          <span>Tap</span>
        </button>

        <div class="dock-div"></div>

        <div class="dock-modes" role="radiogroup" aria-label="Interaction mode">
          <button class="mode-pill" data-tool="grab" title="Click glass to knock · Drag to tilt (1)">Tilt</button>
          <button class="mode-pill" data-tool="poke" title="Stir beans inside glass (2)">Stir</button>
          <button class="mode-pill" data-tool="drop-bean" title="Drop beans inside (3)">+ Bean</button>
          <button class="mode-pill" data-tool="squeeze-sauce" title="Inject glaze inside (4)">+ Glaze</button>
        </div>

        <div class="dock-div"></div>

        <button class="dock-icon" data-action="reset" title="Refill &amp; clean glass (R)" aria-label="Reset">
          ${ICON_RESET}
        </button>
      </nav>
    `;
  }

  private bindEvents(root: HTMLElement): void {
    root.querySelector('[data-action="flip"]')?.addEventListener('click', () => this.callbacks.onFlip());
    root.querySelector('[data-action="tap"]')?.addEventListener('click', () => this.callbacks.onTap());
    root.querySelector('[data-action="reset"]')?.addEventListener('click', () => this.callbacks.onReset());
    this.btnResetTune.addEventListener('click', () => this.callbacks.onResetTune());

    this.btnTune.addEventListener('click', (e) => {
      e.stopPropagation();
      this.tuneOpen = !this.tuneOpen;
      this.applyPopoverState();
    });

    // Click outside Tune popover closes it effortlessly
    window.addEventListener('pointerdown', (e) => {
      if (!this.tuneOpen) return;
      const target = e.target as Node | null;
      if (target && !this.popoverEl.contains(target) && !this.btnTune.contains(target)) {
        this.setTuneOpen(false);
      }
    });

    this.btnZen.addEventListener('click', () => {
      this.tuneOpen = false;
      this.applyPopoverState();
      this.callbacks.onConfigChange({ zenMode: true });
    });

    this.btnZenExit.addEventListener('click', () => {
      this.callbacks.onConfigChange({ zenMode: false });
    });

    for (const [id, btn] of this.presetButtons) {
      btn.addEventListener('click', () => this.callbacks.onSelectPreset(id));
      btn.addEventListener('mouseenter', () => {
        this.elPresetLabel.textContent = PRESETS[id].name;
      });
      btn.addEventListener('mouseleave', () => {
        this.elPresetLabel.textContent = PRESETS[this.config.presetId].name;
      });
    }

    for (const [tool, btn] of this.toolButtons) {
      btn.addEventListener('click', () => this.callbacks.onConfigChange({ tool }));
    }

    for (const [backdrop, btn] of this.backdropButtons) {
      btn.addEventListener('click', () => this.callbacks.onConfigChange({ backdrop }));
    }

    for (const [vesselStyle, btn] of this.vesselButtons) {
      btn.addEventListener('click', () => this.callbacks.onConfigChange({ vesselStyle }));
    }

    root.querySelectorAll<HTMLButtonElement>('[data-grav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onConfigChange({ gravityScale: parseFloat(btn.dataset.grav ?? '1') });
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-beans-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseInt(btn.dataset.beansDelta ?? '0', 10);
        const next = Math.max(60, Math.min(320, this.config.beanCount + delta));
        this.callbacks.onConfigChange({ beanCount: next });
      });
    });

    this.sliderNeck.addEventListener('input', () => {
      this.callbacks.onConfigChange({ neckRadius: parseFloat(this.sliderNeck.value) });
    });

    this.sliderWarmth.addEventListener('input', () => {
      this.callbacks.onConfigChange({ warmth: parseFloat(this.sliderWarmth.value) });
    });

    this.sliderVisc.addEventListener('input', () => {
      const v = parseFloat(this.sliderVisc.value);
      this.callbacks.onConfigChange({ viscosity: v, cohesion: Math.min(1, v * 0.92 + 0.08) });
    });

    this.sliderGravity.addEventListener('input', () => {
      this.callbacks.onConfigChange({ gravityScale: parseFloat(this.sliderGravity.value) });
    });

    this.btnSound.addEventListener('click', () => {
      this.callbacks.onConfigChange({ soundEnabled: !this.config.soundEnabled });
    });

    this.btnPause.addEventListener('click', () => {
      this.callbacks.onConfigChange({ paused: !this.config.paused });
    });
  }

  private applyPopoverState(): void {
    this.popoverEl.classList.toggle('is-open', this.tuneOpen);
    this.btnTune.classList.toggle('is-active', this.tuneOpen);
    this.btnTune.setAttribute('aria-expanded', String(this.tuneOpen));
  }

  setTuneOpen(open: boolean): void {
    this.tuneOpen = open;
    this.applyPopoverState();
  }

  isTuneOpen(): boolean {
    return this.tuneOpen;
  }

  dismissHint(): void {
    this.hintEl.classList.add('is-hidden');
  }

  syncUI(config: SimulationConfig): void {
    this.config = { ...config };

    document.body.dataset.backdrop = config.backdrop;
    document.body.classList.toggle('is-zen', config.zenMode);

    this.elPresetLabel.textContent = PRESETS[config.presetId].name;
    this.elBeanCount.textContent = String(config.beanCount);

    this.sliderNeck.value = String(config.neckRadius);
    this.valNeck.textContent = `${(config.neckRadius * 100).toFixed(1)} mm`;

    this.sliderWarmth.value = String(config.warmth);
    const tempC = Math.round(6 + config.warmth * 79);
    this.valWarmth.textContent = `${tempC}°C`;

    this.sliderVisc.value = String(config.viscosity);
    this.valVisc.textContent = `${Math.round(config.viscosity * 100)}%`;

    this.sliderGravity.value = String(config.gravityScale);
    this.valGravity.textContent = `${config.gravityScale.toFixed(1)}g`;

    this.btnSound.classList.toggle('is-active', config.soundEnabled);
    this.btnSound.innerHTML = config.soundEnabled ? ICON_SOUND_ON : ICON_SOUND_OFF;
    this.btnPause.classList.toggle('is-active', config.paused);
    this.btnPause.textContent = config.paused ? 'Resume' : 'Pause';

    for (const [id, btn] of this.presetButtons) {
      btn.classList.toggle('is-active', id === config.presetId);
    }
    for (const [tool, btn] of this.toolButtons) {
      btn.classList.toggle('is-active', tool === config.tool);
    }
    for (const [backdrop, btn] of this.backdropButtons) {
      btn.classList.toggle('is-active', backdrop === config.backdrop);
    }
    for (const [vessel, btn] of this.vesselButtons) {
      btn.classList.toggle('is-active', vessel === config.vesselStyle);
    }

    document.documentElement.style.setProperty('--accent', PRESETS[config.presetId].swatch);

    const isDefault =
      config.presetId === DEFAULT_CONFIG.presetId &&
      Math.abs(config.neckRadius - DEFAULT_CONFIG.neckRadius) < 1e-4 &&
      Math.abs(config.warmth - DEFAULT_CONFIG.warmth) < 1e-3 &&
      Math.abs(config.viscosity - DEFAULT_CONFIG.viscosity) < 1e-3 &&
      Math.abs(config.gravityScale - DEFAULT_CONFIG.gravityScale) < 1e-3 &&
      config.backdrop === DEFAULT_CONFIG.backdrop &&
      config.vesselStyle === DEFAULT_CONFIG.vesselStyle &&
      config.beanCount === DEFAULT_CONFIG.beanCount;
    this.btnResetTune.classList.toggle('is-muted', isDefault);
  }

  updateTelemetry(t: TelemetryData): void {
    this.elCountReadout.textContent = `${t.topBeans} / ${t.bottomBeans}`;

    const mins = Math.floor(t.elapsedSeconds / 60);
    const secs = Math.floor(t.elapsedSeconds % 60);
    this.elTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    this.elJamBadge.classList.toggle('is-visible', t.jammed);
    this.elTapBtn.classList.toggle('is-pulsing', t.jammed);
  }
}
