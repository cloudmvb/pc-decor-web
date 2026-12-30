/* ============================================================================
   S25 // SKYCRUMB — SHARED SUBPAGE WEATHER & LENS OPTICS CONTROLLER
   Reuses weather-fx.js across shop.html, product.html, cart.html, login.html &
   account.html with preset overrides, passive scroll sync & 0% idle CPU culling.
   ============================================================================ */

import { setWeatherFxState, tickWeatherFx } from '../home/weather-fx.js';

const PRESET_STORAGE_KEY = 's25_weather_override';
const PRESETS = [
  { id: 'auto', label: 'Tự động' },
  { id: 'sunlit', label: 'Nắng sớm' },
  { id: 'drizzle', label: 'Mưa nhẹ' },
  { id: 'storm', label: 'Mưa giông' },
  { id: 'off', label: 'Tắt' }
];

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;

const prevState = {
  phase: '',
  darkNav: null,
  layersOn: null,
  cloudyShow: null, cloudyOp: '',
  stormShow: null, stormOp: '',
  nightShow: null, nightOp: '',
  dawnShow: null, dawnOp: '',
  mistShow: null, mistOp: ''
};

let domReady = false;
let backdropEl = null;
let cloudyEl = null;
let stormEl = null;
let nightEl = null;
let dawnEl = null;
let mistEl = null;
let glassEl = null;
let toggleBtn = null;

let activePreset = 'auto';
let rafId = 0;
let needLoop = false;
let currentRain = 0;
let scrollTickPending = false;
const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;

function readSavedPreset() {
  try {
    const val = sessionStorage.getItem(PRESET_STORAGE_KEY);
    if (PRESETS.some((p) => p.id === val)) return val;
  } catch {}
  return 'auto';
}

function savePreset(id) {
  try {
    sessionStorage.setItem(PRESET_STORAGE_KEY, id);
  } catch {}
}

function syncToggleUi() {
  if (!toggleBtn) return;
  const meta = PRESETS.find((p) => p.id === activePreset) || PRESETS[0];
  toggleBtn.dataset.preset = activePreset;
  toggleBtn.textContent = `Hiệu ứng: ${meta.label}`;
  toggleBtn.setAttribute('aria-label', `Chế độ thời tiết: ${meta.label}. Bấm để chuyển.`);
}

function injectWeatherLayers() {
  if (domReady) return;
  domReady = true;

  backdropEl = document.getElementById('weatherSkyBackdrop');
  if (!backdropEl) {
    backdropEl = document.createElement('div');
    backdropEl.className = 'weather-sky-backdrop';
    backdropEl.id = 'weatherSkyBackdrop';
    backdropEl.setAttribute('aria-hidden', 'true');
    backdropEl.innerHTML = `
      <div class="weather-layer weather-cloudy" id="sec2BgShift"></div>
      <div class="weather-layer weather-storm" id="weatherLayerStorm"></div>
      <div class="weather-layer weather-night" id="weatherLayerNight"></div>
      <div class="weather-layer weather-dawn" id="weatherLayerDawn"></div>
      <div class="weather-layer weather-mist" id="weatherLayerMist"></div>
      <canvas class="weather-rain-canvas" id="weatherRainCanvas" aria-hidden="true"></canvas>
      <div class="weather-sun-overlay" id="weatherSunOverlay" aria-hidden="true">
        <div class="sun-leak"></div>
        <div class="sun-core"></div>
        <div class="sun-rays"></div>
        <div class="sun-rays-secondary"></div>
      </div>
    `;
    document.body.prepend(backdropEl);
  }

  let flareEl = document.getElementById('weatherSunFlare');
  if (!flareEl) {
    flareEl = document.createElement('div');
    flareEl.className = 'weather-sun-flare';
    flareEl.id = 'weatherSunFlare';
    flareEl.setAttribute('aria-hidden', 'true');
    flareEl.innerHTML = `
      <div class="flare-streak"></div>
      <div class="flare-star"></div>
      <div class="flare-halo"></div>
      <div class="flare-ghost flare-ghost-1"></div>
      <div class="flare-ghost flare-ghost-2"></div>
      <div class="flare-ghost flare-ghost-3"></div>
      <div class="flare-motes"></div>
    `;
    document.body.insertBefore(flareEl, backdropEl.nextSibling);
  }

  glassEl = document.getElementById('weatherGlassCanvas');
  if (!glassEl) {
    glassEl = document.createElement('canvas');
    glassEl.className = 'weather-glass-canvas';
    glassEl.id = 'weatherGlassCanvas';
    glassEl.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(glassEl, flareEl.nextSibling);
  }

  toggleBtn = document.getElementById('s25WeatherToggle');
  if (!toggleBtn) {
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 's25-weather-toggle';
    toggleBtn.id = 's25WeatherToggle';
    toggleBtn.title = 'Đổi hiệu ứng thời tiết (Tự động / Nắng sớm / Mưa nhẹ / Mưa giông / Tắt)';
    toggleBtn.addEventListener('click', () => {
      const idx = PRESETS.findIndex((p) => p.id === activePreset);
      const next = PRESETS[(idx + 1) % PRESETS.length];
      activePreset = next.id;
      savePreset(activePreset);
      syncToggleUi();
      syncSubpageWeather();
    });
    document.body.appendChild(toggleBtn);
  }

  cloudyEl = document.getElementById('sec2BgShift');
  stormEl = document.getElementById('weatherLayerStorm');
  nightEl = document.getElementById('weatherLayerNight');
  dawnEl = document.getElementById('weatherLayerDawn');
  mistEl = document.getElementById('weatherLayerMist');
  syncToggleUi();
}

function syncLayer(el, show, opStr, showKey, opKey) {
  if (!el) return;
  if (prevState[showKey] !== show) {
    prevState[showKey] = show;
    el.style.display = show ? 'block' : 'none';
  }
  if (show && prevState[opKey] !== opStr) {
    prevState[opKey] = opStr;
    el.style.opacity = opStr;
  }
}

function stopRaf() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function stepRaf(now) {
  rafId = 0;
  if (document.hidden || prefersReducedMotion) return;

  tickWeatherFx(now);

  const glassStillActive = glassEl && glassEl.style.display !== 'none';
  needLoop = currentRain > 0.005 || Boolean(glassStillActive);
  if (needLoop) {
    rafId = requestAnimationFrame(stepRaf);
  }
}

function ensureRaf() {
  if (prefersReducedMotion || document.hidden) {
    stopRaf();
    return;
  }
  const glassVisible = glassEl && glassEl.style.display !== 'none';
  needLoop = currentRain > 0.005 || Boolean(glassVisible);
  if (needLoop && !rafId) {
    rafId = requestAnimationFrame(stepRaf);
  } else if (!needLoop) {
    stopRaf();
  }
}

function computeTargetState() {
  const scrollMax = Math.max(1, (document.documentElement.scrollHeight || 1) - (window.innerHeight || 800));
  const p = clamp01(window.scrollY / scrollMax);

  if (activePreset === 'off') {
    return {
      phase: 'clear',
      darkNav: false,
      wCloudy: 0, wStorm: 0, wNight: 0, wDawn: 0, wMist: 0,
      rainIntensity: 0, rainDarkness: 0, sunIntensity: 0, sunWarmth: 0, sunParallax: 0
    };
  }

  if (activePreset === 'sunlit') {
    return {
      phase: 'mist',
      darkNav: false,
      wCloudy: 0, wStorm: 0, wNight: 0, wDawn: 0, wMist: 1,
      rainIntensity: 0, rainDarkness: 0, sunIntensity: 0.90, sunWarmth: 1, sunParallax: clamp01(p * 0.85)
    };
  }

  if (activePreset === 'drizzle') {
    return {
      phase: 'cloudy',
      darkNav: false,
      wCloudy: 1, wStorm: 0, wNight: 0, wDawn: 0, wMist: 0,
      rainIntensity: 0.28, rainDarkness: 0.05, sunIntensity: 0, sunWarmth: 0, sunParallax: 0
    };
  }

  if (activePreset === 'storm') {
    return {
      phase: 'night',
      darkNav: true,
      wCloudy: 0, wStorm: 0, wNight: 1, wDawn: 0, wMist: 0,
      rainIntensity: 0.92, rainDarkness: 1.0, sunIntensity: 0, sunWarmth: 0, sunParallax: 0
    };
  }

  // Automatic mode per subpage role
  const mode = document.body.dataset.weatherMode || 'sunlit';

  if (mode === 'shop-scroll') {
    const inCloudy = clamp01((p - 0.18) / 0.10);
    const inMist = clamp01((p - 0.66) / 0.12);
    const wCloudy = inCloudy * (1 - inMist);
    const wMist = inMist;
    const phase = inMist >= 0.5 ? 'mist' : (inCloudy >= 0.5 ? 'cloudy' : 'clear');
    const rainIntensity = lerp(0, 0.26, inCloudy) * (1 - inMist);
    const rainDarkness = 0.08 * inCloudy * (1 - inMist);
    const sunIntensity = lerp(0.20 * (1 - inCloudy), 0.92, inMist);
    return {
      phase,
      darkNav: false,
      wCloudy, wStorm: 0, wNight: 0, wDawn: 0, wMist,
      rainIntensity, rainDarkness, sunIntensity, sunWarmth: 1.0, sunParallax: p
    };
  }

  if (mode === 'dawn') {
    return {
      phase: 'mist',
      darkNav: false,
      wCloudy: 0, wStorm: 0, wNight: 0, wDawn: 1, wMist: 0.78,
      rainIntensity: 0, rainDarkness: 0, sunIntensity: 0.92, sunWarmth: 0.85, sunParallax: p
    };
  }

  if (mode === 'rainy-night') {
    return {
      phase: 'night',
      darkNav: true,
      wCloudy: 0, wStorm: 0, wNight: 1, wDawn: 0, wMist: 0,
      rainIntensity: 0.78, rainDarkness: 0.96, sunIntensity: 0, sunWarmth: 0, sunParallax: 0
    };
  }

  // Default 'sunlit' (product.html, account.html)
  return {
    phase: 'mist',
    darkNav: false,
    wCloudy: 0, wStorm: 0, wNight: 0, wDawn: 0, wMist: 1,
    rainIntensity: 0, rainDarkness: 0, sunIntensity: 0.88, sunWarmth: 1.0, sunParallax: p
  };
}

export function syncSubpageWeather() {
  if (!document.body?.classList.contains('s25-weather-subpage')) return;
  injectWeatherLayers();

  const st = computeTargetState();
  currentRain = st.rainIntensity;

  const showMist = st.wMist > 0.001;
  const showDawn = st.wDawn > 0.001 && st.wMist < 0.999;
  const showNight = st.wNight > 0.001 && st.wDawn < 0.999 && st.wMist < 0.999;
  const showStorm = st.wStorm > 0.001 && st.wNight < 0.999 && st.wDawn < 0.999 && st.wMist < 0.999;
  const showCloudy = st.wCloudy > 0.001 && st.wStorm < 0.999 && st.wNight < 0.999 && st.wDawn < 0.999 && st.wMist < 0.999;

  syncLayer(cloudyEl, showCloudy, st.wCloudy.toFixed(3), 'cloudyShow', 'cloudyOp');
  syncLayer(stormEl, showStorm, st.wStorm.toFixed(3), 'stormShow', 'stormOp');
  syncLayer(nightEl, showNight, st.wNight.toFixed(3), 'nightShow', 'nightOp');
  syncLayer(dawnEl, showDawn, st.wDawn.toFixed(3), 'dawnShow', 'dawnOp');
  syncLayer(mistEl, showMist, st.wMist.toFixed(3), 'mistShow', 'mistOp');

  if (prevState.phase !== st.phase) {
    prevState.phase = st.phase;
    document.body.dataset.weatherPhase = st.phase;
  }
  if (prevState.darkNav !== st.darkNav) {
    prevState.darkNav = st.darkNav;
    document.body.classList.toggle('weather-dark-nav', st.darkNav);
  }
  const layersOn = showCloudy || showStorm || showNight || showDawn || showMist || st.sunIntensity > 0.005 || st.rainIntensity > 0.005;
  if (prevState.layersOn !== layersOn) {
    prevState.layersOn = layersOn;
    document.body.classList.toggle('weather-layers-on', layersOn);
  }

  setWeatherFxState({
    rainIntensity: st.rainIntensity,
    rainDarkness: st.rainDarkness,
    sunIntensity: st.sunIntensity,
    sunWarmth: st.sunWarmth,
    sunParallax: st.sunParallax
  });

  ensureRaf();
}

function scheduleScrollSync() {
  if (scrollTickPending) return;
  scrollTickPending = true;
  requestAnimationFrame(() => {
    scrollTickPending = false;
    syncSubpageWeather();
  });
}

function initSubpageWeather() {
  if (!document.body?.classList.contains('s25-weather-subpage')) return;
  activePreset = readSavedPreset();
  syncSubpageWeather();
  window.addEventListener('scroll', scheduleScrollSync, { passive: true });
  window.addEventListener('resize', scheduleScrollSync, { passive: true });
  window.addEventListener('s25:sync', scheduleScrollSync);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopRaf();
    else ensureRaf();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSubpageWeather, { once: true });
} else {
  initSubpageWeather();
}
