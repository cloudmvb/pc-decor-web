/* ============================================================================
   S25 // SKYCRUMB — REALISTIC WEATHER FX & LENS OPTICS
   - Background falling rain sprites + organic gusting slant + distant lightning (ThreeUI landscape)
   - Foreground screen-glass raindrop impacts, splash rings, coalescence & gravity trails (ThreeUI condensation)
   - Stage-synced sunbeams, light leaks & chromatic lens flare ghosts (HyperFrames optical presets)
   - Zero per-frame DOM writes or layout reads when idle to preserve 0 idle LayoutCount delta
   ============================================================================ */

const DESKTOP_RAIN_DROPS = 125;
const MOBILE_RAIN_DROPS = 60;
const FRAME_INTERVAL_MS = 28; // ~35fps cap

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;

const fxState = {
  rainIntensity: 0,
  rainDarkness: 0,
  sunIntensity: 0,
  sunWarmth: 0,
  sunParallax: 0,
  rainActive: false,
  glassActive: false,
  glassDrying: false,
  sunActive: false,
  initialized: false,
  reducedMotion: false
};

const prevDom = {
  rainDisplay: '',
  rainAttr: '',
  glassDisplay: '',
  glassAttr: '',
  glassCountAttr: '',
  sunDisplay: '',
  sunAttr: '',
  sunOpacity: '',
  sunPostRain: null,
  flareDisplay: '',
  flareOpacity: '',
  flarePostRain: null,
  flareShift: ''
};

let rainCanvas = null;
let rainCtx = null;
let glassCanvas = null;
let glassCtx = null;
let sunOverlay = null;
let sunFlare = null;

let viewportW = 1280;
let viewportH = 800;
let isMobileViewport = false;
let dirtyRainSize = true;
let dirtyGlassSize = true;
let lastRenderMs = 0;
let simTimeSec = 0;

/* ----- Pre-baked offscreen sprites (zero per-frame gradient allocation) ----- */
let darkRainSprite = null;
let lightRainSprite = null;
const glassBeadSprites = new Map();
const TRAIL_MAX = 72;

/* ----- Pre-allocated background falling rain pool ----- */
const rainPool = new Array(DESKTOP_RAIN_DROPS);

/* ----- Foreground screen-glass droplet & splash pools ----- */
let glassDrops = [];
let glassSplashes = [];
let glassTrails = [];
let impactAccum = 0;
let cascadeTimer = 0;

/* ----- Subtle distant storm lightning state ----- */
let boltNextSec = 2.6;
let boltAge = 0;
let boltPulses = [];
let boltVal = 0;
let boltCenterX = 0.72;

function getRainSprites() {
  if (darkRainSprite && lightRainSprite) return;

  const buildStreak = (bodyRgb, coreRgb) => {
    const c = document.createElement('canvas');
    c.width = 10;
    c.height = 110;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 110);
    gr.addColorStop(0, `rgba(${bodyRgb}, 0)`);
    gr.addColorStop(0.24, `rgba(${bodyRgb}, 0.55)`);
    gr.addColorStop(0.72, `rgba(${bodyRgb}, 0.92)`);
    gr.addColorStop(0.92, `rgba(${coreRgb}, 1)`);
    gr.addColorStop(1, `rgba(${coreRgb}, 0)`);
    g.fillStyle = gr;
    g.fillRect(3.2, 0, 3.6, 110);

    // Bright center spine for liquid sheen
    const spine = g.createLinearGradient(0, 12, 0, 108);
    spine.addColorStop(0, `rgba(${coreRgb}, 0)`);
    spine.addColorStop(0.55, `rgba(${coreRgb}, 0.75)`);
    spine.addColorStop(1, `rgba(${coreRgb}, 0)`);
    g.fillStyle = spine;
    g.fillRect(4.3, 12, 1.4, 96);
    return c;
  };

  darkRainSprite = buildStreak('38, 72, 114', '98, 146, 198');
  lightRainSprite = buildStreak('168, 210, 245', '236, 246, 255');
}

function getGlassBeadSprite(radiusPx, isDarkSky, isTeardrop) {
  const qR = Math.max(1.5, Math.min(8.5, Math.round(radiusPx * 2) / 2));
  const modeKey = isDarkSky ? 'd' : 'l';
  const shapeKey = isTeardrop ? 't' : 'r';
  const key = `${qR}_${modeKey}_${shapeKey}`;
  const cached = glassBeadSprites.get(key);
  if (cached) return cached;

  // 2x supersampled crisp water lens bead with shadow, dark upper dome, bottom caustic & specular glints
  const scale = 2;
  const rx = qR * (isTeardrop ? 0.90 : 1.0) * scale;
  const ry = qR * (isTeardrop ? 1.28 : 1.0) * scale;
  const pad = Math.ceil(5 * scale + rx * 0.25);
  const w = Math.ceil(rx * 2 + pad * 2);
  const h = Math.ceil(ry * 2 + pad * 2);
  const cx = w * 0.5;
  const cy = h * 0.46;

  const sprite = document.createElement('canvas');
  sprite.width = w;
  sprite.height = h;
  const g = sprite.getContext('2d');

  // 1) Soft downward contact shadow under convex water bead
  const shGrad = g.createRadialGradient(
    cx + rx * 0.08,
    cy + ry * 0.26,
    rx * 0.15,
    cx + rx * 0.08,
    cy + ry * 0.26,
    ry * 1.18
  );
  shGrad.addColorStop(0, isDarkSky ? 'rgba(2, 10, 22, 0.44)' : 'rgba(6, 28, 56, 0.24)');
  shGrad.addColorStop(0.7, isDarkSky ? 'rgba(2, 10, 22, 0.16)' : 'rgba(6, 28, 56, 0.08)');
  shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = shGrad;
  g.beginPath();
  g.ellipse(cx + rx * 0.08, cy + ry * 0.26, rx * 1.12, ry * 1.12, 0, 0, Math.PI * 2);
  g.fill();

  // Droplet path helper (circular or subtle pear-shaped sliding bead)
  const traceDropPath = () => {
    g.beginPath();
    if (!isTeardrop) {
      g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      return;
    }
    const topY = cy - ry * 1.08;
    const botY = cy + ry * 0.92;
    g.moveTo(cx, topY);
    g.bezierCurveTo(cx + rx * 0.55, cy - ry * 0.35, cx + rx, cy + ry * 0.12, cx + rx, cy + ry * 0.36);
    g.bezierCurveTo(cx + rx, botY + ry * 0.12, cx + rx * 0.45, botY, cx, botY);
    g.bezierCurveTo(cx - rx * 0.45, botY, cx - rx, botY + ry * 0.12, cx - rx, cy + ry * 0.36);
    g.bezierCurveTo(cx - rx, cy + ry * 0.12, cx - rx * 0.55, cy - ry * 0.35, cx, topY);
    g.closePath();
  };

  // 2) Internal refractive gradient (shaded top -> luminous bottom meniscus caustic)
  g.save();
  traceDropPath();
  g.clip();

  const bodyGrad = g.createLinearGradient(cx, cy - ry, cx, cy + ry);
  if (isDarkSky) {
    bodyGrad.addColorStop(0, 'rgba(6, 18, 36, 0.54)');
    bodyGrad.addColorStop(0.46, 'rgba(62, 128, 196, 0.18)');
    bodyGrad.addColorStop(0.78, 'rgba(170, 224, 255, 0.34)');
    bodyGrad.addColorStop(1, 'rgba(222, 245, 255, 0.62)');
  } else {
    bodyGrad.addColorStop(0, 'rgba(24, 58, 98, 0.34)');
    bodyGrad.addColorStop(0.48, 'rgba(130, 186, 232, 0.12)');
    bodyGrad.addColorStop(0.80, 'rgba(226, 244, 255, 0.42)');
    bodyGrad.addColorStop(1, 'rgba(255, 255, 255, 0.72)');
  }
  g.fillStyle = bodyGrad;
  g.fillRect(cx - rx - 2, cy - ry - 2, rx * 2 + 4, ry * 2 + 4);

  // Focussed bottom internal refraction caustic crescent
  const causticGrad = g.createRadialGradient(
    cx,
    cy + ry * 0.54,
    0,
    cx,
    cy + ry * 0.54,
    rx * 0.92
  );
  causticGrad.addColorStop(0, isDarkSky ? 'rgba(226, 247, 255, 0.70)' : 'rgba(255, 255, 255, 0.86)');
  causticGrad.addColorStop(0.55, isDarkSky ? 'rgba(148, 210, 255, 0.24)' : 'rgba(196, 230, 255, 0.30)');
  causticGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = causticGrad;
  g.fillRect(cx - rx - 2, cy - ry * 0.2, rx * 2 + 4, ry * 1.4 + 2);
  g.restore();

  // 3) Crisp outer water meniscus rim
  traceDropPath();
  g.lineWidth = 1.15;
  g.strokeStyle = isDarkSky ? 'rgba(186, 226, 255, 0.48)' : 'rgba(54, 102, 154, 0.42)';
  g.stroke();

  // 4) Top-left primary specular glint + tiny secondary opposite reflection
  g.fillStyle = isDarkSky ? 'rgba(255, 255, 255, 0.88)' : 'rgba(255, 255, 255, 0.95)';
  g.beginPath();
  g.ellipse(
    cx - rx * 0.33,
    cy - ry * 0.32,
    Math.max(1.1, rx * 0.25),
    Math.max(0.85, ry * 0.16),
    -0.55,
    0,
    Math.PI * 2
  );
  g.fill();

  if (qR >= 3) {
    g.fillStyle = 'rgba(232, 248, 255, 0.65)';
    g.beginPath();
    g.arc(cx + rx * 0.28, cy + ry * 0.32, Math.max(0.9, rx * 0.11), 0, Math.PI * 2);
    g.fill();
  }

  glassBeadSprites.set(key, sprite);
  return sprite;
}

function seedRainDrop(drop, index, randomY) {
  const p = index / DESKTOP_RAIN_DROPS;
  drop.depth = p < 0.45 ? 0 : (p < 0.82 ? 1 : 2); // far mist / mid / near foreground streaks
  drop.x = (Math.random() - 0.15) * (viewportW + 320);
  drop.y = randomY ? Math.random() * (viewportH + 140) - 100 : -(Math.random() * 140 + 40);
  drop.seed = Math.random();
  return drop;
}

function initRainPool() {
  for (let i = 0; i < DESKTOP_RAIN_DROPS; i++) {
    rainPool[i] = seedRainDrop({ depth: 0, x: 0, y: 0, seed: 0 }, i, true);
  }
}

function targetGlassCountFor(intensity) {
  if (intensity <= 0.005 || fxState.reducedMotion) return 0;
  const scale = isMobileViewport ? 0.5 : 1;
  if (intensity < 0.45) return Math.round(14 * scale);
  if (intensity < 0.82) return Math.round(38 * scale);
  return Math.round(56 * scale);
}

/** Perimeter-weighted position (~75% outer sky/margins so central card text remains clean). */
function pickGlassImpactCoords() {
  const pad = 14;
  const uw = Math.max(60, viewportW - pad * 2);
  const uh = Math.max(60, viewportH - pad * 2);
  if (Math.random() < 0.76) {
    const zone = Math.random();
    if (zone < 0.30) {
      // Top sky header / margin zone
      return { x: pad + Math.random() * uw, y: pad + Math.random() * (uh * 0.26) };
    }
    if (zone < 0.54) {
      // Bottom foreground strip
      return { x: pad + Math.random() * uw, y: pad + uh * (0.76 + Math.random() * 0.24) };
    }
    if (zone < 0.77) {
      // Left edge gutter
      return { x: pad + Math.random() * (uw * 0.23), y: pad + Math.random() * uh };
    }
    // Right edge gutter
    return { x: pad + uw * (0.77 + Math.random() * 0.23), y: pad + Math.random() * uh };
  }
  return { x: pad + uw * (0.18 + Math.random() * 0.64), y: pad + uh * (0.20 + Math.random() * 0.58) };
}

function spawnGlassImpact(intensity, initialHeadStart) {
  const pt = pickGlassImpactCoords();
  const rBase = lerp(1.6, 3.8, Math.pow(Math.random(), 1.15)) * lerp(0.85, 1.25, intensity);
  const r = clamp01(rBase / 6.5) * 6.5;
  const clampedR = Math.max(1.5, Math.min(5.6, r));
  const drop = {
    x: pt.x,
    y: pt.y,
    r: clampedR,
    rMax: Math.max(clampedR + 0.8, 3.6 + Math.random() * 2.8),
    grow: lerp(0.08, 0.24, intensity) * (0.6 + Math.random() * 0.7),
    running: initialHeadStart && Math.random() < 0.18,
    vy: initialHeadStart ? 24 + Math.random() * 38 : 0,
    wobblePhase: Math.random() * Math.PI * 2,
    trailAccum: 0,
    age: initialHeadStart ? 0.35 + Math.random() * 1.4 : 0,
    alpha: initialHeadStart ? 1 : 0.85
  };
  glassDrops.push(drop);

  if (!initialHeadStart && glassSplashes.length < 22) {
    glassSplashes.push({
      x: pt.x,
      y: pt.y,
      r0: clampedR * 0.65,
      age: 0,
      life: 0.24 + Math.random() * 0.12,
      ang: Math.random() * Math.PI * 2
    });
  }
}

function preSeedGlassScene(intensity, targetCount) {
  glassDrops = [];
  glassSplashes = [];
  glassTrails = [];
  for (let i = 0; i < targetCount; i++) {
    spawnGlassImpact(intensity, true);
  }
  // Seed micro-trails behind any already-running beads + 2 live impact splash rings for instant realism
  for (let i = 0; i < glassDrops.length; i++) {
    const d = glassDrops[i];
    if (d.running) {
      for (let t = 1; t <= 3; t++) {
        if (glassTrails.length < TRAIL_MAX) {
          glassTrails.push({
            x: d.x + Math.sin(d.wobblePhase - t * 0.4) * 1.4,
            y: d.y - t * (6 + Math.random() * 5),
            r: Math.max(0.8, 1.5 - t * 0.22),
            alpha: 0.75 - t * 0.15
          });
        }
      }
    }
  }
  const initialSplashes = intensity > 0.5 ? 3 : 1;
  for (let s = 0; s < initialSplashes; s++) {
    const pt = pickGlassImpactCoords();
    glassSplashes.push({
      x: pt.x,
      y: pt.y,
      r0: 2.2 + Math.random() * 1.6,
      age: 0.04 + s * 0.05,
      life: 0.28 + Math.random() * 0.08,
      ang: Math.random() * Math.PI * 2
    });
  }
}

function clearGlassBuffers() {
  glassDrops = [];
  glassSplashes = [];
  glassTrails = [];
  if (glassCtx && glassCanvas) {
    glassCtx.clearRect(0, 0, glassCanvas.width, glassCanvas.height);
  }
}

function syncViewportDimensions() {
  viewportW = Math.max(1, window.innerWidth || 1280);
  viewportH = Math.max(1, window.innerHeight || 800);
  isMobileViewport = viewportW <= 768;
  dirtyRainSize = true;
  dirtyGlassSize = true;
}

function ensureDomRefs() {
  if (fxState.initialized) return;
  fxState.initialized = true;

  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  fxState.reducedMotion = Boolean(mq?.matches);
  mq?.addEventListener?.('change', (e) => {
    fxState.reducedMotion = Boolean(e.matches);
    applyFxDomState();
  });

  rainCanvas = document.getElementById('weatherRainCanvas');
  glassCanvas = document.getElementById('weatherGlassCanvas');
  sunOverlay = document.getElementById('weatherSunOverlay');
  sunFlare = document.getElementById('weatherSunFlare');

  if (rainCanvas) {
    rainCtx = rainCanvas.getContext('2d', { alpha: true });
    rainCanvas.style.display = 'none';
    prevDom.rainDisplay = 'none';
  }
  if (glassCanvas) {
    glassCtx = glassCanvas.getContext('2d', { alpha: true });
    glassCanvas.style.display = 'none';
    prevDom.glassDisplay = 'none';
  }
  if (sunOverlay) {
    sunOverlay.style.display = 'none';
    prevDom.sunDisplay = 'none';
  }
  if (sunFlare) {
    sunFlare.style.display = 'none';
    prevDom.flareDisplay = 'none';
  }

  syncViewportDimensions();
  initRainPool();
  getRainSprites();
  window.addEventListener('resize', syncViewportDimensions, { passive: true });
}

function applyFxDomState(prevRainIntensity = 0) {
  ensureDomRefs();

  const shouldShowRain = !fxState.reducedMotion && fxState.rainIntensity > 0.005;
  fxState.rainActive = shouldShowRain;

  if (rainCanvas) {
    const nextDisplay = shouldShowRain ? 'block' : 'none';
    if (prevDom.rainDisplay !== nextDisplay) {
      prevDom.rainDisplay = nextDisplay;
      rainCanvas.style.display = nextDisplay;
      if (shouldShowRain) {
        lastRenderMs = performance.now() - FRAME_INTERVAL_MS;
      } else if (rainCtx) {
        rainCtx.setTransform(1, 0, 0, 1, 0, 0);
        rainCtx.clearRect(0, 0, rainCanvas.width, rainCanvas.height);
        boltPulses = [];
        boltVal = 0;
      }
    }
    const nextRainAttr = fxState.rainIntensity.toFixed(2);
    if (prevDom.rainAttr !== nextRainAttr) {
      prevDom.rainAttr = nextRainAttr;
      rainCanvas.dataset.rainIntensity = nextRainAttr;
    }
  }

  // Screen-glass condensation & impact overlay sync
  const targetCount = targetGlassCountFor(fxState.rainIntensity);
  const bigScrollDropToDry = !shouldShowRain && (
    prevRainIntensity - fxState.rainIntensity > 0.18 ||
    fxState.sunIntensity >= 0.45 ||
    fxState.reducedMotion
  );

  if (bigScrollDropToDry) {
    clearGlassBuffers();
    fxState.glassDrying = false;
    fxState.glassActive = false;
  } else if (shouldShowRain) {
    const wasOff = !fxState.glassActive;
    fxState.glassActive = true;
    fxState.glassDrying = false;
    if (wasOff || (glassDrops.length === 0 && targetCount > 0)) {
      preSeedGlassScene(fxState.rainIntensity, targetCount);
    }
  } else if (fxState.glassActive) {
    if (glassDrops.length > 0 || glassSplashes.length > 0) {
      fxState.glassDrying = true;
    } else {
      fxState.glassActive = false;
      fxState.glassDrying = false;
    }
  }

  const showGlassDom = fxState.glassActive && !fxState.reducedMotion && (shouldShowRain || fxState.glassDrying);
  if (glassCanvas) {
    const nextGlassDisplay = showGlassDom ? 'block' : 'none';
    if (prevDom.glassDisplay !== nextGlassDisplay) {
      prevDom.glassDisplay = nextGlassDisplay;
      glassCanvas.style.display = nextGlassDisplay;
      if (!showGlassDom) clearGlassBuffers();
    }
    const nextGlassRain = fxState.rainIntensity.toFixed(2);
    if (prevDom.glassAttr !== nextGlassRain) {
      prevDom.glassAttr = nextGlassRain;
      glassCanvas.dataset.rainIntensity = nextGlassRain;
    }
    const nextDropsStr = String(showGlassDom ? targetCount : 0);
    if (prevDom.glassCountAttr !== nextDropsStr) {
      prevDom.glassCountAttr = nextDropsStr;
      glassCanvas.dataset.glassDrops = nextDropsStr;
    }
  }

  // Atmospheric Sun Overlay & Foreground Lens Flare Sync
  const shouldShowSun = fxState.sunIntensity > 0.005;
  fxState.sunActive = shouldShowSun;
  const isPostRain = fxState.sunWarmth >= 0.55;
  const nextSunOpacity = shouldShowSun ? fxState.sunIntensity.toFixed(3) : '0';
  const nextSunAttr = fxState.sunIntensity.toFixed(2);

  if (sunOverlay) {
    const nextSunDisplay = shouldShowSun ? 'block' : 'none';
    if (prevDom.sunDisplay !== nextSunDisplay) {
      prevDom.sunDisplay = nextSunDisplay;
      sunOverlay.style.display = nextSunDisplay;
    }
    if (prevDom.sunAttr !== nextSunAttr) {
      prevDom.sunAttr = nextSunAttr;
      sunOverlay.dataset.sunIntensity = nextSunAttr;
    }
    if (prevDom.sunOpacity !== nextSunOpacity) {
      prevDom.sunOpacity = nextSunOpacity;
      sunOverlay.style.opacity = nextSunOpacity;
    }
    if (prevDom.sunPostRain !== isPostRain) {
      prevDom.sunPostRain = isPostRain;
      sunOverlay.classList.toggle('is-post-rain', isPostRain);
    }
  }

  if (sunFlare) {
    const nextFlareDisplay = shouldShowSun ? 'block' : 'none';
    if (prevDom.flareDisplay !== nextFlareDisplay) {
      prevDom.flareDisplay = nextFlareDisplay;
      sunFlare.style.display = nextFlareDisplay;
    }
    if (prevDom.flareOpacity !== nextSunOpacity) {
      prevDom.flareOpacity = nextSunOpacity;
      sunFlare.style.opacity = nextSunOpacity;
    }
    if (prevDom.flarePostRain !== isPostRain) {
      prevDom.flarePostRain = isPostRain;
      sunFlare.classList.toggle('is-post-rain', isPostRain);
    }
    const nextShift = fxState.sunParallax.toFixed(2);
    if (prevDom.flareShift !== nextShift) {
      prevDom.flareShift = nextShift;
      sunFlare.style.setProperty('--flare-shift', nextShift);
    }
  }
}

/**
 * Update weather visual effect intensities from scroll-effects.js.
 * Dirty-checked DOM writes prevent idle layout reflows and style churn.
 */
export function setWeatherFxState({
  rainIntensity = 0,
  rainDarkness = 0,
  sunIntensity = 0,
  sunWarmth = 0,
  sunParallax = 0
}) {
  const rInt = clamp01(rainIntensity);
  const rDark = clamp01(rainDarkness);
  const sInt = clamp01(sunIntensity);
  const sWarm = clamp01(sunWarmth);
  const sPar = clamp01(sunParallax);

  if (
    Math.abs(fxState.rainIntensity - rInt) < 0.002 &&
    Math.abs(fxState.rainDarkness - rDark) < 0.004 &&
    Math.abs(fxState.sunIntensity - sInt) < 0.002 &&
    Math.abs(fxState.sunWarmth - sWarm) < 0.004 &&
    Math.abs(fxState.sunParallax - sPar) < 0.008 &&
    fxState.initialized
  ) {
    return;
  }

  const prevRain = fxState.rainIntensity;
  fxState.rainIntensity = rInt;
  fxState.rainDarkness = rDark;
  fxState.sunIntensity = sInt;
  fxState.sunWarmth = sWarm;
  fxState.sunParallax = sPar;
  applyFxDomState(prevRain);
}

function stepLightning(dt, intensity) {
  if (intensity < 0.65) {
    boltPulses.length = 0;
    boltVal *= Math.max(0, 1 - dt * 8);
    return 0;
  }

  boltNextSec -= dt;
  if (boltNextSec <= 0) {
    boltNextSec = 5.4 + Math.random() * 5.8;
    const peak = 0.55 + Math.random() * 0.45;
    boltPulses = [{ t: 0, a: peak }];
    const extra = Math.random() < 0.72 ? 1 : 2;
    let tt = 0;
    for (let i = 0; i < extra; i++) {
      tt += 0.06 + Math.random() * 0.13;
      boltPulses.push({ t: tt, a: peak * (0.38 + Math.random() * 0.52) });
    }
    boltAge = 0;
    boltCenterX = 0.2 + Math.random() * 0.65;
  }

  if (boltPulses.length) {
    boltAge += dt;
    let sum = 0;
    for (let i = 0; i < boltPulses.length; i++) {
      const p = boltPulses[i];
      if (boltAge >= p.t) {
        sum += p.a * Math.exp(-(boltAge - p.t) / 0.09);
      }
    }
    boltVal = Math.min(1.0, sum);
    if (boltAge > 1.8) {
      boltPulses.length = 0;
      boltVal = 0;
    }
  } else {
    boltVal = 0;
  }
  return boltVal;
}

function renderBackgroundRain(dt, tSec) {
  if (!fxState.rainActive || !rainCtx || !rainCanvas) return;

  if (dirtyRainSize) {
    dirtyRainSize = false;
    rainCanvas.width = viewportW;
    rainCanvas.height = viewportH;
  }

  rainCtx.setTransform(1, 0, 0, 1, 0, 0);
  rainCtx.clearRect(0, 0, viewportW, viewportH);

  const intensity = fxState.rainIntensity;
  const darkness = fxState.rainDarkness;
  const maxDrops = isMobileViewport ? MOBILE_RAIN_DROPS : DESKTOP_RAIN_DROPS;
  const activeCount = Math.max(8, Math.round(maxDrops * Math.pow(intensity, 0.72)));

  // Distant storm sheet lightning flash behind rain & cards
  const flash = stepLightning(dt, intensity);
  if (flash > 0.015) {
    const cx = viewportW * boltCenterX;
    const cy = viewportH * 0.08;
    const rad = Math.max(viewportW, viewportH) * 0.65;
    const flashGrad = rainCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    flashGrad.addColorStop(0, `rgba(218, 236, 255, ${(flash * 0.13).toFixed(3)})`);
    flashGrad.addColorStop(0.5, `rgba(170, 208, 250, ${(flash * 0.06).toFixed(3)})`);
    flashGrad.addColorStop(1, 'rgba(170, 208, 250, 0)');
    rainCtx.fillStyle = flashGrad;
    rainCtx.fillRect(0, 0, viewportW, viewportH);
  }

  const gust = 1 + 0.18 * Math.sin(tSec * 0.55) + 0.09 * Math.sin(tSec * 1.25);
  const windSlope = (0.07 + 0.21 * intensity * intensity) * gust;
  const baseSpeed = lerp(520, 1340, intensity);
  const sprite = darkness >= 0.45 ? lightRainSprite : darkRainSprite;

  // Apply sheared slant once so drawImage stretches streaks smoothly along fall angle
  rainCtx.setTransform(1, 0, windSlope, 1, 0, 0);

  let currentAlphaGroup = -1;
  for (let i = 0; i < activeCount; i++) {
    const d = rainPool[i];
    const depth = d.depth;
    const depthSpeed = depth === 0 ? 0.68 : depth === 1 ? 1.0 : 1.32;
    d.y += baseSpeed * depthSpeed * (0.86 + d.seed * 0.28) * dt;

    if (d.y > viewportH + 40) {
      d.y = -(40 + Math.random() * 110);
      d.x = (Math.random() - 0.18) * (viewportW + 340);
    }

    if (currentAlphaGroup !== depth) {
      currentAlphaGroup = depth;
      const baseA = depth === 0 ? lerp(0.18, 0.30, intensity) : depth === 1 ? lerp(0.32, 0.50, intensity) : lerp(0.46, 0.72, intensity);
      rainCtx.globalAlpha = Math.min(0.82, baseA + flash * 0.18);
    }

    const w = depth === 0 ? 2.4 : depth === 1 ? 3.2 : (intensity > 0.7 ? 4.4 : 3.8);
    const h = (depth === 0 ? lerp(18, 34, intensity) : depth === 1 ? lerp(28, 56, intensity) : lerp(40, 82, intensity)) * (0.85 + d.seed * 0.3);
    rainCtx.drawImage(sprite, d.x - windSlope * d.y, d.y, w, h);
  }

  rainCtx.globalAlpha = 1;
  rainCtx.setTransform(1, 0, 0, 1, 0, 0);
}

function renderScreenGlassRain(dt) {
  if (!fxState.glassActive || !glassCtx || !glassCanvas) return;

  if (dirtyGlassSize) {
    dirtyGlassSize = false;
    glassCanvas.width = viewportW;
    glassCanvas.height = viewportH;
  }

  glassCtx.clearRect(0, 0, viewportW, viewportH);

  const intensity = fxState.rainIntensity;
  const isDark = fxState.rainDarkness >= 0.45;
  const targetCount = targetGlassCountFor(intensity);

  // If drying rapidly during clearing phase, fade beads/splashes cleanly and cull
  if (fxState.glassDrying) {
    for (let i = glassDrops.length - 1; i >= 0; i--) {
      glassDrops[i].alpha -= dt * 8.0;
      if (glassDrops[i].alpha <= 0.02) glassDrops.splice(i, 1);
    }
    for (let i = glassSplashes.length - 1; i >= 0; i--) {
      glassSplashes[i].age += dt * 3.0;
      if (glassSplashes[i].age >= glassSplashes[i].life) glassSplashes.splice(i, 1);
    }
    for (let i = glassTrails.length - 1; i >= 0; i--) {
      glassTrails[i].alpha -= dt * 8.0;
      if (glassTrails[i].alpha <= 0.02) glassTrails.splice(i, 1);
    }
    if (glassDrops.length === 0 && glassSplashes.length === 0 && glassTrails.length === 0) {
      fxState.glassDrying = false;
      fxState.glassActive = false;
      prevDom.glassDisplay = 'none';
      glassCanvas.style.display = 'none';
      return;
    }
  } else if (targetCount > 0) {
    // Spawn fresh screen impacts dynamically at a rate synced to rainIntensity
    const impactsPerSec = lerp(2.2, 10.5, intensity) * (isMobileViewport ? 0.6 : 1);
    impactAccum += impactsPerSec * dt;
    while (impactAccum >= 1) {
      impactAccum -= 1;
      if (glassDrops.length < targetCount) {
        spawnGlassImpact(intensity, false);
      } else if (glassDrops.length > 0) {
        // Recycle oldest stationary or offscreen drop when saturated so new splash hits keep arriving
        const victimIdx = Math.floor(Math.random() * glassDrops.length);
        glassDrops.splice(victimIdx, 1);
        spawnGlassImpact(intensity, false);
      }
    }

    // Periodic cascade breaks the largest clinging beads into heavy gravity rivulets
    cascadeTimer += dt;
    if (cascadeTimer > lerp(3.4, 1.5, intensity)) {
      cascadeTimer = 0;
      let maxIdx = -1;
      let maxR = 0;
      for (let i = 0; i < glassDrops.length; i++) {
        if (!glassDrops[i].running && glassDrops[i].r > maxR) {
          maxR = glassDrops[i].r;
          maxIdx = i;
        }
      }
      if (maxIdx >= 0) {
        glassDrops[maxIdx].running = true;
        glassDrops[maxIdx].vy = 28;
      }
    }
  }

  // Step droplets: grow, start sliding, leave wet micro-trails, coalesce with neighbors
  for (let i = glassDrops.length - 1; i >= 0; i--) {
    const d = glassDrops[i];
    d.age += dt;
    if (!d.running) {
      d.r += d.grow * dt;
      if (d.r >= d.rMax && targetCount > 0) {
        d.running = true;
        d.vy = 22;
      }
      continue;
    }

    d.vy = Math.min(d.vy + lerp(95, 195, intensity) * dt, lerp(160, 290, intensity));
    d.y += d.vy * dt;
    d.x += Math.sin(d.y * 0.045 + d.wobblePhase) * 14 * dt;

    d.trailAccum += d.vy * dt;
    if (d.trailAccum >= 11 && glassTrails.length < TRAIL_MAX) {
      d.trailAccum = 0;
      glassTrails.push({
        x: d.x + (Math.random() - 0.5) * 1.2,
        y: d.y - d.r * 0.9,
        r: Math.max(0.75, Math.min(1.5, d.r * 0.24)),
        alpha: 0.72
      });
    }

    // Pairwise coalescence (merging absorbed stationary droplets increases bead volume)
    for (let j = glassDrops.length - 1; j >= 0; j--) {
      if (i === j) continue;
      const other = glassDrops[j];
      if (other.running) continue;
      const dx = Math.abs(other.x - d.x);
      const dy = other.y - d.y;
      const hitDist = d.r + other.r + 2.5;
      if (dx < hitDist && dy > -d.r && dy < hitDist + d.vy * dt) {
        d.r = Math.min(8.5, Math.sqrt(d.r * d.r + other.r * other.r * 0.92));
        glassDrops.splice(j, 1);
        if (j < i) i--;
      }
    }

    if (d.y > viewportH + 18) {
      glassDrops.splice(i, 1);
    }
  }

  // Draw fading vertical micro-trails left by sliding drops
  if (glassTrails.length > 0) {
    glassCtx.beginPath();
    for (let i = glassTrails.length - 1; i >= 0; i--) {
      const tr = glassTrails[i];
      tr.alpha -= dt * 0.34;
      if (tr.alpha <= 0.04) {
        glassTrails.splice(i, 1);
        continue;
      }
      glassCtx.moveTo(tr.x + tr.r, tr.y);
      glassCtx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
    }
    glassCtx.fillStyle = isDark ? 'rgba(182, 222, 255, 0.38)' : 'rgba(255, 255, 255, 0.56)';
    glassCtx.fill();
  }

  // Draw glass beads via pre-baked 2x sprites
  for (let i = 0; i < glassDrops.length; i++) {
    const d = glassDrops[i];
    const sp = getGlassBeadSprite(d.r, isDark, d.running);
    const drawW = sp.width * 0.5;
    const drawH = sp.height * 0.5;
    // Brief elastic squash on fresh screen impact (first 80ms)
    let sx = 1;
    let sy = 1;
    if (d.age < 0.085 && !d.running) {
      const sq = 1 - d.age / 0.085;
      sx = 1 + sq * 0.28;
      sy = 1 - sq * 0.22;
    }
    if (d.alpha < 0.99) glassCtx.globalAlpha = Math.max(0, d.alpha);
    glassCtx.drawImage(
      sp,
      d.x - drawW * 0.5 * sx,
      d.y - drawH * 0.46 * sy,
      drawW * sx,
      drawH * sy
    );
    if (d.alpha < 0.99) glassCtx.globalAlpha = 1;
  }

  // Draw expanding screen impact splash rings & micro spray droplets
  for (let i = glassSplashes.length - 1; i >= 0; i--) {
    const sp = glassSplashes[i];
    sp.age += dt;
    const prog = sp.age / sp.life;
    if (prog >= 1) {
      glassSplashes.splice(i, 1);
      continue;
    }
    const rad = sp.r0 + prog * 15;
    const fade = Math.pow(1 - prog, 1.75);
    glassCtx.strokeStyle = isDark
      ? `rgba(196, 232, 255, ${(fade * 0.52).toFixed(3)})`
      : `rgba(52, 102, 158, ${(fade * 0.44).toFixed(3)})`;
    glassCtx.lineWidth = 1.1;
    glassCtx.beginPath();
    glassCtx.ellipse(sp.x, sp.y, rad, rad * 0.86, 0, 0, Math.PI * 2);
    glassCtx.stroke();

    // 3 radial spray ticks bursting off screen glass
    glassCtx.fillStyle = isDark
      ? `rgba(232, 246, 255, ${(fade * 0.65).toFixed(3)})`
      : `rgba(255, 255, 255, ${(fade * 0.72).toFixed(3)})`;
    for (let k = 0; k < 3; k++) {
      const a = sp.ang + k * 2.094;
      const dist = rad * 1.18;
      glassCtx.fillRect(sp.x + Math.cos(a) * dist - 0.8, sp.y + Math.sin(a) * dist - 0.8, 1.7, 1.7);
    }
  }
}

/**
 * Advance background rain + screen-glass raindrop impacts at ~35fps cap.
 */
export function tickWeatherFx(now) {
  const active = fxState.rainActive || fxState.glassActive;
  if (!active || fxState.reducedMotion) return;

  const dtMs = now - lastRenderMs;
  if (dtMs < FRAME_INTERVAL_MS) return;
  lastRenderMs = now;

  const dt = Math.min(0.05, Math.max(0.008, dtMs / 1000));
  simTimeSec += dt;

  renderBackgroundRain(dt, simTimeSec);
  renderScreenGlassRain(dt);
}
