import './style.css';
import { BeanAudio } from './audio/beanAudio';
import { HOURGLASS_WALL_THICKNESS, NECK_MAX, NECK_MIN, sdHourglassInterior } from './geometry/hourglass';
import { BeanPhysics, computeEffectiveRheology, type PointerForce } from './physics/beanPhysics';
import { FrameDynamics } from './physics/frameDynamics';
import { DEFAULT_CONFIG, PRESETS } from './presets';
import { BeanRenderer, type TapVisualState } from './renderer/BeanRenderer';
import type { PresetId, SimulationConfig } from './types';
import { ControlsUI } from './ui/Controls';

function main(): void {
  const canvas = document.getElementById('gl-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) return;

  let renderer: BeanRenderer;
  try {
    renderer = new BeanRenderer(canvas);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    uiRoot.innerHTML = `
      <div class="webgl-error">
        <div class="webgl-error-card">
          <h2>WebGL2 Initialization Failed</h2>
          <p>${msg}</p>
        </div>
      </div>`;
    return;
  }

  const config: SimulationConfig = { ...DEFAULT_CONFIG };
  const frameDynamics = new FrameDynamics();
  const physics = new BeanPhysics(config);
  const audio = new BeanAudio();

  // Pointer & localized glass-tap state
  let pointerDown = false;
  let pointerHover = false;
  let pointerDownClientX = 0;
  let pointerDownClientY = 0;
  let pointerDownTime = 0;
  let pointerMovedPx = 0;
  let pointerLocalX = 0;
  let pointerLocalY = 0;
  let prevWorldX = 0;
  let prevWorldY = 0;
  let pointerLocalVx = 0;
  let pointerLocalVy = 0;
  let pointerSpawnCooldown = 0;
  let lastClickTime = 0;

  const tapVisual: TapVisualState = {
    localX: 0,
    localY: 0,
    age: -1,
  };

  const pointerForce: PointerForce = {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 0.21,
    strength: 0.92,
  };

  let currentFrame = frameDynamics.step(0.016);

  function triggerLocalizedTap(localX: number, localY: number, strength = 1.0): void {
    const fillDensity = physics.applyLocalizedTap(localX, localY, config.neckRadius, strength);
    frameDynamics.tapAt(localX, localY, strength * 0.85);
    tapVisual.localX = localX;
    tapVisual.localY = localY;
    tapVisual.age = 0.0;
    audio.playGlassTap(strength, fillDensity);
  }

  const controls = new ControlsUI(uiRoot, config, {
    onConfigChange(patch) {
      const prevBeanCount = config.beanCount;
      Object.assign(config, patch);
      if (patch.soundEnabled !== undefined) {
        audio.setEnabled(config.soundEnabled);
      }
      if (patch.beanCount !== undefined && patch.beanCount !== prevBeanCount) {
        physics.syncBeanCount(config.beanCount, currentFrame.angle, config.neckRadius);
      }
      controls.syncUI(config);
      updateCursorClass();
    },
    onSelectPreset(id: PresetId) {
      const p = PRESETS[id];
      config.presetId = id;
      config.viscosity = p.viscosity;
      config.cohesion = p.cohesion;
      controls.syncUI(config);
    },
    onResetTune() {
      const prevBeans = config.beanCount;
      config.presetId = DEFAULT_CONFIG.presetId;
      config.neckRadius = DEFAULT_CONFIG.neckRadius;
      config.viscosity = DEFAULT_CONFIG.viscosity;
      config.cohesion = DEFAULT_CONFIG.cohesion;
      config.warmth = DEFAULT_CONFIG.warmth;
      config.gravityScale = DEFAULT_CONFIG.gravityScale;
      config.backdrop = DEFAULT_CONFIG.backdrop;
      config.vesselStyle = DEFAULT_CONFIG.vesselStyle;
      config.beanCount = DEFAULT_CONFIG.beanCount;
      config.lightAngleDeg = DEFAULT_CONFIG.lightAngleDeg;
      config.lightElevation = DEFAULT_CONFIG.lightElevation;
      config.glassOpacity = DEFAULT_CONFIG.glassOpacity;
      if (config.beanCount !== prevBeans) {
        physics.syncBeanCount(config.beanCount, currentFrame.angle, config.neckRadius);
      }
      controls.syncUI(config);
    },
    onFlip() {
      controls.dismissHint();
      frameDynamics.flip(1);
      audio.playFlip();
    },
    onTap() {
      controls.dismissHint();
      // Target the hourglass throat / jammed shoulder smartly
      const side = Math.random() < 0.5 ? -1 : 1;
      const upSign = Math.cos(currentFrame.angle) >= 0 ? 1 : -1;
      triggerLocalizedTap(side * (config.neckRadius + 0.04), upSign * 0.14, 1.0);
    },
    onShake() {
      frameDynamics.shake(1.05);
      audio.playGlassTap(0.65, 0.5);
    },
    onReset() {
      frameDynamics.reset();
      physics.reset(config);
      renderer.clearResidue();
      tapVisual.age = -1;
      audio.playFlip();
    },
  });

  function updateCursorClass(): void {
    canvas!.classList.toggle('cursor-grabbing', pointerDown && config.tool === 'grab');
    canvas!.classList.toggle('cursor-tool', config.tool !== 'grab');
  }
  updateCursorClass();

  function updatePointerCoords(e: PointerEvent): { worldX: number; worldY: number; localX: number; localY: number } {
    const rect = canvas!.getBoundingClientRect();
    return renderer.screenToHourglass(e.clientX, e.clientY, rect, currentFrame);
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    controls.dismissHint();
    canvas.setPointerCapture(e.pointerId);
    pointerDown = true;
    pointerHover = true;
    pointerDownClientX = e.clientX;
    pointerDownClientY = e.clientY;
    pointerDownTime = performance.now();
    pointerMovedPx = 0;

    const coords = updatePointerCoords(e);
    pointerLocalX = coords.localX;
    pointerLocalY = coords.localY;
    prevWorldX = coords.worldX;
    prevWorldY = coords.worldY;
    pointerLocalVx = 0;
    pointerLocalVy = 0;

    // Double-click in Tilt mode smoothly flips the vessel 180°
    const now = performance.now();
    if (config.tool === 'grab' && now - lastClickTime < 300) {
      lastClickTime = 0;
      pointerDown = false;
      frameDynamics.flip(1);
      audio.playFlip();
      updateCursorClass();
      return;
    }
    lastClickTime = now;

    if (config.tool === 'grab') {
      const ang = Math.atan2(coords.worldY - currentFrame.offsetY, coords.worldX - currentFrame.offsetX);
      frameDynamics.startDrag(ang);
    } else if (config.tool === 'drop-bean') {
      if (sdHourglassInterior(coords.localX, coords.localY, config.neckRadius) < -0.032) {
        if (physics.spawnBeanAt(coords.localX, coords.localY, (Math.random() - 0.5) * Math.PI * 2, config.neckRadius, true)) {
          config.beanCount = physics.beanCount;
          controls.syncUI(config);
          audio.playPlop(0.7, computeEffectiveRheology(config).viscosity);
        }
      }
      pointerSpawnCooldown = 0.11;
    } else if (config.tool === 'squeeze-sauce') {
      injectSauceBurst(coords.localX, coords.localY);
      pointerSpawnCooldown = 0.04;
    }

    updateCursorClass();
  });

  canvas.addEventListener('pointermove', (e) => {
    pointerHover = true;
    if (pointerDown) {
      pointerMovedPx = Math.max(
        pointerMovedPx,
        Math.hypot(e.clientX - pointerDownClientX, e.clientY - pointerDownClientY)
      );
    }

    const coords = updatePointerCoords(e);
    const dwx = coords.worldX - prevWorldX;
    const dwy = coords.worldY - prevWorldY;

    const c = Math.cos(currentFrame.angle);
    const s = Math.sin(currentFrame.angle);
    const dlx = c * dwx + s * dwy;
    const dly = -s * dwx + c * dwy;
    pointerLocalVx = pointerLocalVx * 0.4 + (dlx / 0.016) * 0.6;
    pointerLocalVy = pointerLocalVy * 0.4 + (dly / 0.016) * 0.6;

    pointerLocalX = coords.localX;
    pointerLocalY = coords.localY;
    prevWorldX = coords.worldX;
    prevWorldY = coords.worldY;

    if (pointerDown && config.tool === 'grab' && pointerMovedPx > 4) {
      const ang = Math.atan2(coords.worldY - currentFrame.offsetY, coords.worldX - currentFrame.offsetX);
      frameDynamics.updateDrag(ang, dwx, dwy);
    }
  });

  function endPointer(): void {
    if (!pointerDown) return;
    pointerDown = false;
    const holdMs = performance.now() - pointerDownTime;

    if (config.tool === 'grab') {
      frameDynamics.endDrag(true);
      // Quick crisp click directly on the glass triggers a localized glass knock!
      if (pointerMovedPx < 7 && holdMs < 260) {
        const dGlass = sdHourglassInterior(pointerLocalX, pointerLocalY, config.neckRadius);
        if (dGlass <= HOURGLASS_WALL_THICKNESS + 0.04) {
          triggerLocalizedTap(pointerLocalX, pointerLocalY, 0.95);
        }
      }
    }
    pointerForce.active = false;
    updateCursorClass();
  }

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => {
    pointerHover = false;
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (e.shiftKey) {
        e.preventDefault();
        const delta = -Math.sign(e.deltaY) * 0.008;
        config.neckRadius = Math.max(NECK_MIN, Math.min(NECK_MAX, config.neckRadius + delta));
        controls.syncUI(config);
      }
    },
    { passive: false }
  );

  function injectSauceBurst(lx: number, ly: number): void {
    if (sdHourglassInterior(lx, ly, config.neckRadius) > -0.02) return;
    for (let k = 0; k < 4; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.032;
      const px = lx + Math.cos(a) * r;
      const py = ly + Math.sin(a) * r;
      if (sdHourglassInterior(px, py, config.neckRadius) < -0.015) {
        physics.spawnSauceAt(px, py, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3);
      }
    }
  }

  // --- Keyboard Shortcuts ---
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'Escape') {
      if (controls.isTuneOpen()) {
        controls.setTuneOpen(false);
      } else if (config.zenMode) {
        config.zenMode = false;
        controls.syncUI(config);
      }
    } else if (e.code === 'Space') {
      e.preventDefault();
      controls.dismissHint();
      frameDynamics.flip(1);
      audio.playFlip();
    } else if (e.key === 'h' || e.key === 'H') {
      config.zenMode = !config.zenMode;
      controls.syncUI(config);
    } else if (e.key === 't' || e.key === 'T') {
      const side = Math.random() < 0.5 ? -1 : 1;
      const upSign = Math.cos(currentFrame.angle) >= 0 ? 1 : -1;
      triggerLocalizedTap(side * (config.neckRadius + 0.04), upSign * 0.14, 1.0);
    } else if (e.key === 's' || e.key === 'S') {
      frameDynamics.shake(1.05);
      audio.playGlassTap(0.65, 0.5);
    } else if (e.key === 'r' || e.key === 'R') {
      frameDynamics.reset();
      physics.reset(config);
      renderer.clearResidue();
      tapVisual.age = -1;
      audio.playFlip();
    } else if (e.key === 'p' || e.key === 'P') {
      config.paused = !config.paused;
      controls.syncUI(config);
    } else if (e.key === '1') {
      config.tool = 'grab';
      controls.syncUI(config);
      updateCursorClass();
    } else if (e.key === '2') {
      config.tool = 'poke';
      controls.syncUI(config);
      updateCursorClass();
    } else if (e.key === '3') {
      config.tool = 'drop-bean';
      controls.syncUI(config);
      updateCursorClass();
    } else if (e.key === '4') {
      config.tool = 'squeeze-sauce';
      controls.syncUI(config);
      updateCursorClass();
    }
  });

  window.addEventListener('resize', () => {
    renderer.resize(window.innerWidth, window.innerHeight);
  });

  // Reset frame clock cleanly when returning from background tab
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      lastTime = performance.now();
    }
  });

  // --- Main High-Precision Loop ---
  let lastTime = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let displayFps = 60;
  let telemetryTimer = 0;

  function tick(now: number): void {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.036);

    fpsAccum += rawDt;
    fpsFrames++;
    if (fpsAccum >= 0.4) {
      displayFps = Math.round(fpsFrames / fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
    }

    if (tapVisual.age >= 0) {
      tapVisual.age += dt;
      if (tapVisual.age > 0.5) tapVisual.age = -1;
    }

    if (pointerDown && !config.paused) {
      pointerSpawnCooldown -= dt;
      if (config.tool === 'drop-bean' && pointerSpawnCooldown <= 0) {
        if (sdHourglassInterior(pointerLocalX, pointerLocalY, config.neckRadius) < -0.032) {
          if (
            physics.spawnBeanAt(
              pointerLocalX + (Math.random() - 0.5) * 0.02,
              pointerLocalY + (Math.random() - 0.5) * 0.02,
              (Math.random() - 0.5) * Math.PI * 2,
              config.neckRadius,
              true
            )
          ) {
            config.beanCount = physics.beanCount;
            controls.syncUI(config);
            audio.playPlop(0.55, computeEffectiveRheology(config).viscosity);
          }
        }
        pointerSpawnCooldown = 0.13;
      } else if (config.tool === 'squeeze-sauce' && pointerSpawnCooldown <= 0) {
        injectSauceBurst(pointerLocalX, pointerLocalY);
        pointerSpawnCooldown = 0.032;
      }
    }

    pointerForce.active = pointerDown && config.tool === 'poke';
    pointerForce.x = pointerLocalX;
    pointerForce.y = pointerLocalY;
    pointerForce.vx = Math.max(-3.8, Math.min(3.8, pointerLocalVx * 0.92));
    pointerForce.vy = Math.max(-3.8, Math.min(3.8, pointerLocalVy * 0.92));
    pointerLocalVx *= 0.78;
    pointerLocalVy *= 0.78;

    if (!config.paused) {
      currentFrame = frameDynamics.step(dt);
      physics.step(dt, config, currentFrame, pointerForce);

      const effVisc = computeEffectiveRheology(config).viscosity;
      const events = physics.consumeEvents();
      for (const ev of events) {
        if (ev.type === 'plop') {
          audio.playPlop(ev.intensity, effVisc);
        }
      }
    }

    renderer.render(
      dt,
      physics,
      currentFrame,
      config,
      {
        active: pointerHover && config.tool !== 'grab',
        localX: pointerLocalX,
        localY: pointerLocalY,
        radius: pointerForce.radius,
      },
      tapVisual
    );

    telemetryTimer += dt;
    if (telemetryTimer >= 0.12) {
      telemetryTimer = 0;
      controls.updateTelemetry({
        topBeans: physics.topBeans,
        bottomBeans: physics.bottomBeans,
        totalBeans: physics.beanCount,
        sauceParticles: physics.sauceCount,
        activeBubbles: 0,
        activeFilaments: physics.activeFilamentCount,
        beansPerMin: physics.beansPerMin,
        elapsedSeconds: physics.elapsedSinceFlip,
        fps: displayFps,
        jammed: physics.jammed,
      });
    }

    requestAnimationFrame(tick);
  }

  // Synchronous warm initial frame so there is zero blank flash on first paint
  for (let pre = 0; pre < 18; pre++) {
    currentFrame = frameDynamics.step(1 / 60);
    physics.step(1 / 60, config, currentFrame, pointerForce);
  }
  physics.elapsedSinceFlip = 0;
  controls.updateTelemetry({
    topBeans: physics.topBeans,
    bottomBeans: physics.bottomBeans,
    totalBeans: physics.beanCount,
    sauceParticles: physics.sauceCount,
    activeBubbles: 0,
    activeFilaments: physics.activeFilamentCount,
    beansPerMin: physics.beansPerMin,
    elapsedSeconds: physics.elapsedSinceFlip,
    fps: 60,
    jammed: physics.jammed,
  });
  renderer.render(
    1 / 60,
    physics,
    currentFrame,
    config,
    { active: false, localX: 0, localY: 0, radius: pointerForce.radius },
    tapVisual
  );

  requestAnimationFrame(tick);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main, { once: true });
} else {
  main();
}
