/* ============================================================================
   S25 // SKYCRUMB — SCROLL REVEAL TIMELINE & BACK-NAVIGATION RESTORE
   ============================================================================ */

import { homeState, renderParams } from './state.js';
import { ensureFullCatalogLoaded } from './catalog-store.js';
import { setWeatherFxState } from './weather-fx.js';
import { mark3DActive } from './studio-engine.js';
import {
  SCROLL_STOPS,
  getStageScrollMax,
  updateStageVerticalSlide
} from './scroll-camera.js';
import {
  sec1EdEl,
  sec2BuildsEl,
  sec1SnapTo
} from './sec1-sec2-builds.js';
import { sec3BuilderEl } from './sec3-builder.js';
import { sec4SetupEl } from './sec4-ecosystem-booking.js';
import { sec5LookbookEl } from './sec5-lookbook.js';
import { sec6CaseGameEl } from './sec6-case-game.js';

// Split each section headline into non-breaking word containers + sequential character tokens
function prepareTokenReveal(el) {
  if (!el || el.dataset.tokensReady) return;
  const rawText = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!rawText) return;
  el.setAttribute('aria-label', rawText);
  const words = rawText.split(' ');
  const totalChars = Math.max(1, words.join('').length);
  let charIdx = 0;
  const html = words.map((word) => {
    const charsHtml = [...word].map((ch) => {
      const cs = ((charIdx / totalChars) * 0.72).toFixed(4);
      const cd = charIdx;
      charIdx++;
      return `<span class="s25-ch" aria-hidden="true" style="--cs:${cs};--cd:${cd}">${ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch}</span>`;
    }).join('');
    return `<span class="s25-word" aria-hidden="true">${charsHtml}</span>`;
  }).join(' ');
  el.innerHTML = html;
  el.dataset.tokensReady = '1';
}
document.querySelectorAll('.s25-ed-line > span, #sec1Title, .sec3-title, .sec4-title, .sec5-title, .sec6-title').forEach(prepareTokenReveal);

function prepareSubtextReveal(el) {
  if (!el || el.dataset.subTokensReady) return;
  const fragNodes = [...el.childNodes];
  const tokens = [];
  const newFrag = document.createDocumentFragment();
  fragNodes.forEach((node) => {
    if (node.nodeType === 3) {
      const parts = node.textContent.split(/(\s+)/);
      parts.forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          newFrag.appendChild(document.createTextNode(' '));
        } else {
          const span = document.createElement('span');
          span.className = 's25-sub-w';
          span.setAttribute('aria-hidden', 'true');
          span.textContent = part;
          tokens.push(span);
          newFrag.appendChild(span);
        }
      });
    } else if (node.nodeType === 1) {
      node.classList.add('s25-sub-w');
      tokens.push(node);
      newFrag.appendChild(node);
    }
  });
  const total = Math.max(1, tokens.length);
  tokens.forEach((tok, idx) => {
    tok.style.setProperty('--sw', ((idx / total) * 0.74).toFixed(4));
    tok.style.setProperty('--sd', String(idx));
  });
  el.setAttribute('aria-label', (el.textContent || '').replace(/\s+/g, ' ').trim());
  el.innerHTML = '';
  el.appendChild(newFrag);
  el.dataset.subTokensReady = '1';
}
document.querySelectorAll('.s25-ed-cols p, .sec1-sub, .sec3-sub, .sec4-sub, .sec5-sub, .sec6-sub').forEach(prepareSubtextReveal);

// Align Section 2 carousel to left margin and scrub Editorial + Builds + Builder smoothly with scroll
sec1SnapTo(homeState.sec1Spot);
homeState.sec1X = homeState.sec1TargetX;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const twoBeatTimers = new WeakMap();
/**
 * Separate Beat 1 (display headline) from Beat 2 (smaller description text)
 * across sections while preserving immediate reveal on deep jump/back-restore.
 */
function updateTwoBeatSection(el, headClass, subClass, enter, exit, subDelayMs, subImmediate) {
  if (!el) return;
  let store = twoBeatTimers.get(el);
  if (!store) {
    store = {};
    twoBeatTimers.set(el, store);
  }
  if (enter) {
    const wasHeadOn = el.classList.contains(headClass);
    if (!wasHeadOn) el.classList.add(headClass);
    if (subImmediate && !el.classList.contains(subClass)) {
      clearTimeout(store[subClass]);
      store[subClass] = 0;
      el.classList.add(subClass);
    } else if (!el.classList.contains(subClass) && !store[subClass]) {
      store[subClass] = setTimeout(() => {
        store[subClass] = 0;
        if (el.classList.contains(headClass)) el.classList.add(subClass);
      }, subDelayMs);
    }
  } else if (exit) {
    clearTimeout(store[subClass]);
    store[subClass] = 0;
    el.classList.remove(headClass, subClass);
  }
}

const scrimEl = document.getElementById('sec1CaseScrim');
const wCloudyEl = document.getElementById('sec2BgShift');
const wStormEl = document.getElementById('weatherLayerStorm');
const wNightEl = document.getElementById('weatherLayerNight');
const wDawnEl = document.getElementById('weatherLayerDawn');
const wMistEl = document.getElementById('weatherLayerMist');

const _prevFX = {
  scrim: '',
  scrimShow: null,
  wCloudy: '',
  wStorm: '',
  wNight: '',
  wDawn: '',
  wMist: '',
  showCloudy: null,
  showStorm: null,
  showNight: null,
  showDawn: null,
  showMist: null,
  transCloudy: null,
  transStorm: null,
  transNight: null,
  transDawn: null,
  transMist: null,
  phase: '',
  darkNav: null,
  layersOn: null,
  opaqueTop: null,
  sec2SkyOn: null
};

function syncWeatherLayer(el, show, opacityVal, opStr, showKey, opKey, transKey) {
  if (!el) return;
  if (_prevFX[showKey] !== show) {
    _prevFX[showKey] = show;
    el.style.display = show ? '' : 'none';
  }
  const trans = opacityVal > 0.001 && opacityVal < 0.999;
  if (_prevFX[transKey] !== trans) {
    _prevFX[transKey] = trans;
    el.classList.toggle('is-transitioning', trans);
  }
  if (show && _prevFX[opKey] !== opStr) {
    _prevFX[opKey] = opStr;
    el.style.opacity = opStr;
  } else if (!show) {
    _prevFX[opKey] = opStr;
  }
}

export function updateScrollScrubbedSections() {
  const vh = window.innerHeight || 900;
  const stageMax = getStageScrollMax();
  const o = Math.max(0, (window.scrollY - stageMax) / vh);

  // Batch all layout reads BEFORE any DOM / style writes (zero forced reflow)
  const r2Top = sec2BuildsEl ? sec2BuildsEl.getBoundingClientRect().top : 1e9;
  const r3Top = sec3BuilderEl ? sec3BuilderEl.getBoundingClientRect().top : 1e9;
  const r4Top = sec4SetupEl ? sec4SetupEl.getBoundingClientRect().top : 1e9;
  const r5Top = sec5LookbookEl ? sec5LookbookEl.getBoundingClientRect().top : 1e9;
  const r6Top = sec6CaseGameEl ? sec6CaseGameEl.getBoundingClientRect().top : 1e9;

  const scrimIn = clamp01((o - 0.14) / 0.24);
  const scrimOut = clamp01((0.92 - o) / 0.30);
  const scrimVal = scrimIn * scrimOut;
  const scrimStr = scrimVal.toFixed(3);
  const scrimShow = scrimVal > 0.002;
  if (scrimEl && _prevFX.scrimShow !== scrimShow) {
    _prevFX.scrimShow = scrimShow;
    scrimEl.style.display = scrimShow ? '' : 'none';
  }
  if (_prevFX.scrim !== scrimStr) {
    _prevFX.scrim = scrimStr;
    if (scrimEl && scrimShow) scrimEl.style.opacity = scrimStr;
    document.body.style.setProperty('--s1-scrim', scrimStr);
  }

  if (sec1EdEl) {
    if (o >= 0.08) sec1EdEl.classList.add('s1-p1-on');
    else if (o <= 0.03) sec1EdEl.classList.remove('s1-p1-on');
    updateTwoBeatSection(
      sec1EdEl,
      's1-p2-on',
      's1-sub-on',
      o >= 0.54,
      o <= 0.51,
      680,
      o >= 1.35 && !sec1EdEl.classList.contains('s1-p2-on')
    );
  }

  let wCloudy = 0;
  if (sec2BuildsEl) {
    updateTwoBeatSection(
      sec2BuildsEl,
      'revealed',
      'sub-revealed',
      r2Top <= vh * 0.90,
      r2Top > vh * 1.04,
      660,
      r2Top <= vh * 0.12 && !sec2BuildsEl.classList.contains('revealed')
    );
    wCloudy = clamp01((vh * 0.92 - r2Top) / (vh * 0.56));
  }

  let wStorm = 0;
  if (sec3BuilderEl) {
    wStorm = clamp01((vh * 0.90 - r3Top) / (vh * 0.62));
    if (r3Top <= vh * 1.15) ensureFullCatalogLoaded();
    updateTwoBeatSection(
      sec3BuilderEl,
      'revealed',
      'sub-revealed',
      r3Top <= vh * 0.90,
      r3Top > vh * 1.04,
      660,
      r3Top <= vh * 0.12 && !sec3BuilderEl.classList.contains('revealed')
    );
  }

  let wNight = 0;
  if (sec4SetupEl) {
    wNight = clamp01((vh * 0.90 - r4Top) / (vh * 0.62));
    if (r4Top <= vh * 1.35) ensureFullCatalogLoaded();
    updateTwoBeatSection(
      sec4SetupEl,
      'revealed',
      'sub-revealed',
      r4Top <= vh * 0.90,
      r4Top > vh * 1.04,
      660,
      r4Top <= vh * 0.12 && !sec4SetupEl.classList.contains('revealed')
    );
  }

  let wDawn = 0;
  if (sec5LookbookEl) {
    wDawn = clamp01((vh * 0.90 - r5Top) / (vh * 0.62));
    if (r5Top <= vh * 1.45) ensureFullCatalogLoaded();
    updateTwoBeatSection(
      sec5LookbookEl,
      'revealed',
      'sub-revealed',
      r5Top <= vh * 0.90,
      r5Top > vh * 1.04,
      660,
      r5Top <= vh * 0.12 && !sec5LookbookEl.classList.contains('revealed')
    );
  }

  let wMist = 0;
  if (sec6CaseGameEl) {
    wMist = clamp01((vh * 0.90 - r6Top) / (vh * 0.62));
    if (r6Top <= vh * 1.45) ensureFullCatalogLoaded();
    updateTwoBeatSection(
      sec6CaseGameEl,
      'revealed',
      'sub-revealed',
      r6Top <= vh * 0.90,
      r6Top > vh * 1.04,
      660,
      r6Top <= vh * 0.12 && !sec6CaseGameEl.classList.contains('revealed')
    );
  }

  const wCloudyStr = wCloudy.toFixed(3);
  const wStormStr = wStorm.toFixed(3);
  const wNightStr = wNight.toFixed(3);
  const wDawnStr = wDawn.toFixed(3);
  const wMistStr = wMist.toFixed(3);

  const showMist = wMist > 0.001;
  const showDawn = wDawn > 0.001 && wMist < 0.999;
  const showNight = wNight > 0.001 && wDawn < 0.999 && wMist < 0.999;
  const showStorm = wStorm > 0.001 && wNight < 0.999 && wDawn < 0.999 && wMist < 0.999;
  const showCloudy = wCloudy > 0.001 && wStorm < 0.999 && wNight < 0.999 && wDawn < 0.999 && wMist < 0.999;

  if (_prevFX.wCloudy !== wCloudyStr) {
    document.body.style.setProperty('--s2-bg', wCloudyStr);
    document.body.style.setProperty('--w-cloudy', wCloudyStr);
  }
  if (_prevFX.wStorm !== wStormStr) document.body.style.setProperty('--w-storm', wStormStr);
  if (_prevFX.wNight !== wNightStr) document.body.style.setProperty('--w-night', wNightStr);
  if (_prevFX.wDawn !== wDawnStr) document.body.style.setProperty('--w-dawn', wDawnStr);
  if (_prevFX.wMist !== wMistStr) document.body.style.setProperty('--w-mist', wMistStr);

  syncWeatherLayer(wCloudyEl, showCloudy, wCloudy, wCloudyStr, 'showCloudy', 'wCloudy', 'transCloudy');
  syncWeatherLayer(wStormEl, showStorm, wStorm, wStormStr, 'showStorm', 'wStorm', 'transStorm');
  syncWeatherLayer(wNightEl, showNight, wNight, wNightStr, 'showNight', 'wNight', 'transNight');
  syncWeatherLayer(wDawnEl, showDawn, wDawn, wDawnStr, 'showDawn', 'wDawn', 'transDawn');
  syncWeatherLayer(wMistEl, showMist, wMist, wMistStr, 'showMist', 'wMist', 'transMist');

  const sec2SkyOn = wCloudy >= 0.35;
  if (_prevFX.sec2SkyOn !== sec2SkyOn) {
    _prevFX.sec2SkyOn = sec2SkyOn;
    document.body.classList.toggle('sec2-sky-on', sec2SkyOn);
  }

  const phase = wMist >= 0.5
    ? 'mist'
    : (wDawn >= 0.5 ? 'dawn' : (wNight >= 0.5 ? 'night' : (wStorm >= 0.5 ? 'storm' : (sec2SkyOn ? 'cloudy' : 'clear'))));
  if (_prevFX.phase !== phase) {
    _prevFX.phase = phase;
    document.body.dataset.weatherPhase = phase;
  }

  const darkNav = wStorm >= 0.45 && wMist < 0.45;
  if (_prevFX.darkNav !== darkNav) {
    _prevFX.darkNav = darkNav;
    document.body.classList.toggle('weather-dark-nav', darkNav);
  }

  const layersOn = showCloudy || showStorm || showNight || showDawn || showMist;
  if (_prevFX.layersOn !== layersOn) {
    _prevFX.layersOn = layersOn;
    document.body.classList.toggle('weather-layers-on', layersOn);
  }

  const opaqueTop = wCloudy >= 0.999 || wStorm >= 0.999 || wNight >= 0.999 || wDawn >= 0.999 || wMist >= 0.999;
  if (_prevFX.opaqueTop !== opaqueTop) {
    _prevFX.opaqueTop = opaqueTop;
    document.body.classList.toggle('weather-opaque-top', opaqueTop);
  }

  // Sync falling rain & crepuscular sunbeam intensities across Clear -> Mist stages
  const dawnRainFade = 1 - clamp01(wDawn / 0.72);
  let rainIntensity = 0;
  rainIntensity = rainIntensity * (1 - wCloudy) + 0.24 * wCloudy;
  rainIntensity = rainIntensity * (1 - wStorm) + 0.68 * wStorm;
  rainIntensity = rainIntensity * (1 - wNight) + 1.0 * wNight;
  rainIntensity *= dawnRainFade;
  rainIntensity *= (1 - wMist);

  let rainDarkness = 0;
  rainDarkness = rainDarkness * (1 - wStorm) + 0.82 * wStorm;
  rainDarkness = rainDarkness * (1 - wNight) + 1.0 * wNight;
  rainDarkness = rainDarkness * (1 - wDawn) + 0.45 * wDawn;
  rainDarkness *= (1 - wMist);

  let sunIntensity = 0;
  sunIntensity = sunIntensity * (1 - wDawn) + 0.88 * wDawn;
  sunIntensity = sunIntensity * (1 - wMist) + 1.0 * wMist;

  let sunWarmth = 0;
  sunWarmth = sunWarmth * (1 - wDawn) + 0.25 * wDawn;
  sunWarmth = sunWarmth * (1 - wMist) + 1.0 * wMist;

  const sunParallax = clamp01(wDawn * 0.55 + wMist * 0.45);

  setWeatherFxState({ rainIntensity, rainDarkness, sunIntensity, sunWarmth, sunParallax });
}
updateScrollScrubbedSections();

const HOME_SCROLL_STORAGE_KEY = 's25_home_scroll_y';
const persistHomeScrollY = (yVal) => {
  try { sessionStorage.setItem(HOME_SCROLL_STORAGE_KEY, String(Math.max(0, Math.round(yVal)))); } catch {}
};
const syncStateFromScrollY = () => {
  const yNow = window.scrollY;
  const foldP = updateStageVerticalSlide(yNow);
  if (foldP !== null) {
    homeState.isTweeningScroll = false;
    homeState.targetScrollProgress = foldP;
    homeState.scrollProgress = foldP;
    homeState.currentStopIdx = SCROLL_STOPS.length - 1;
  } else {
    const rawP = Math.max(0, Math.min(1, yNow / getStageScrollMax()));
    homeState.isTweeningScroll = false;
    homeState.targetScrollProgress = rawP;
    homeState.scrollProgress = rawP;
    let bestIdx = 0;
    let bestDiff = 999;
    SCROLL_STOPS.forEach((sp, i) => {
      const diff = Math.abs(homeState.targetScrollProgress - sp);
      if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
    });
    homeState.currentStopIdx = bestIdx;
  }
  window._backCamSnapPending = true;
  mark3DActive();
  homeState.force3DRedraw = true;
};

window.addEventListener('scroll', () => {
  if (homeState.homeScrollRestoring) return;
  clearTimeout(homeState.homeScrollSaveTimer);
  homeState.homeScrollSaveTimer = setTimeout(() => persistHomeScrollY(window.scrollY), 100);
}, { passive: true });
window.addEventListener('pagehide', () => {
  if (!homeState.homeScrollRestoring) persistHomeScrollY(window.scrollY);
});

const hasExplicitHash = Boolean(window.location.hash && window.location.hash.length > 1);
const hasDeepViewParam = renderParams.has('sec') || renderParams.has('p') || renderParams.has('drawer') || renderParams.has('hover') || hasExplicitHash;
const jumpToSec1Now = (done) => {
  const vh = window.innerHeight || 900;
  const stageMax = getStageScrollMax();
  const sec1Top = sec1EdEl ? Math.round(sec1EdEl.getBoundingClientRect().top + window.scrollY) : (stageMax + vh);
  const targetY = window.innerWidth > 900
    ? Math.max(sec1Top, stageMax + Math.round(vh * 1.15))
    : sec1Top;
  window.scrollTo(0, targetY);
  syncStateFromScrollY();
  if (sec1EdEl) {
    sec1EdEl.classList.add('revealed', 's1-p1-on', 's1-p2-on', 's1-sub-on');
  }
  updateScrollScrubbedSections();
  if (done) {
    homeState.homeScrollRestoring = false;
    persistHomeScrollY(window.scrollY);
  }
};

if (!hasDeepViewParam) {
  const resetHomeScrollTop = () => {
    window.scrollTo(0, 0);
    homeState.targetScrollProgress = 0;
    homeState.scrollProgress = 0;
    homeState.currentStopIdx = 0;
    updateStageVerticalSlide(0);
    persistHomeScrollY(0);
  };
  let initialSavedBackY = 0;
  try { initialSavedBackY = Number(sessionStorage.getItem(HOME_SCROLL_STORAGE_KEY) || '0') || 0; } catch {}
  const restoreHomeBackScroll = (done) => {
    const restoreY = Math.max(window.scrollY, initialSavedBackY);
    if (restoreY > 0) window.scrollTo(0, restoreY);
    if (done) {
      homeState.homeScrollRestoring = false;
      persistHomeScrollY(window.scrollY);
    }
    syncStateFromScrollY();
  };

  if (window.__S25_JUMP_SEC1) {
    jumpToSec1Now(false);
    requestAnimationFrame(() => jumpToSec1Now(false));
    window.addEventListener('load', () => {
      jumpToSec1Now(false);
      setTimeout(() => jumpToSec1Now(true), 40);
    });
  } else if (window.__S25_IS_BACK_NAV) {
    restoreHomeBackScroll(false);
    window.addEventListener('load', () => {
      restoreHomeBackScroll(false);
      setTimeout(() => restoreHomeBackScroll(true), 40);
    });
  } else {
    try { sessionStorage.removeItem(HOME_SCROLL_STORAGE_KEY); } catch {}
    window.addEventListener('load', () => {
      if (window.__S25_IS_BACK_NAV || window.__S25_JUMP_SEC1) return;
      resetHomeScrollTop();
      setTimeout(resetHomeScrollTop, 40);
    });
  }

  window.addEventListener('pageshow', (e) => {
    let fromSub = false;
    try {
      if (sessionStorage.getItem('s25_last_subpage')) {
        fromSub = true;
        sessionStorage.removeItem('s25_last_subpage');
      }
    } catch {}
    if (e.persisted && fromSub) {
      document.documentElement.classList.add('s25-skip-cover');
      homeState.coverDismissed = true;
      const coverEl = document.getElementById('s25Cover');
      if (coverEl) coverEl.style.display = 'none';
      jumpToSec1Now(true);
      return;
    }
    // When returning via browser Back (bfcache OR cold back_forward), preserve prior milestone!
    if (e.persisted) {
      homeState.homeScrollRestoring = false;
      syncStateFromScrollY();
    }
  });
}

window.openSec1 = () => window.scrollToSection && window.scrollToSection('sec1Editorial');
const secParam = renderParams.get('sec');
const hashTargetId = (!secParam && hasExplicitHash) ? window.location.hash.slice(1) : '';
if (secParam === '1' || secParam === '2' || secParam === '3' || secParam === '4' || secParam === '5' || secParam === '6' || hashTargetId) {
  const alignSecTarget = () => {
    const targetEl = hashTargetId
      ? document.getElementById(hashTargetId)
      : (secParam === '6'
        ? sec6CaseGameEl
        : (secParam === '5' ? sec5LookbookEl : (secParam === '4' ? sec4SetupEl : (secParam === '3' ? sec3BuilderEl : (secParam === '2' ? sec2BuildsEl : sec1EdEl)))));
    if (!targetEl) return;
    targetEl.scrollIntoView({ behavior: 'auto', block: 'start' });
    updateStageVerticalSlide(window.scrollY);
    if (sec1EdEl) sec1EdEl.classList.add('revealed', 's1-p1-on', 's1-p2-on', 's1-sub-on');
    const secLevel = hashTargetId === 'sec6CaseGame' ? 6
      : hashTargetId === 'sec5Lookbook' ? 5
      : hashTargetId === 'sec4Setup' ? 4
      : hashTargetId === 'sec3Builder' ? 3
      : hashTargetId === 'sec2Builds' ? 2
      : Number(secParam || 1);
    if (sec2BuildsEl && secLevel >= 2) sec2BuildsEl.classList.add('revealed', 'sub-revealed');
    if (sec3BuilderEl && secLevel >= 3) sec3BuilderEl.classList.add('revealed', 'sub-revealed');
    if (sec4SetupEl && secLevel >= 4) sec4SetupEl.classList.add('revealed', 'sub-revealed');
    if (sec5LookbookEl && secLevel >= 5) sec5LookbookEl.classList.add('revealed', 'sub-revealed');
    if (sec6CaseGameEl && secLevel >= 6) sec6CaseGameEl.classList.add('revealed', 'sub-revealed');
    updateScrollScrubbedSections();
  };
  requestAnimationFrame(alignSecTarget);
  if (secParam === '3' || secParam === '4' || secParam === '5' || secParam === '6' || ['sec3Builder', 'sec4Setup', 'sec5Lookbook', 'sec6CaseGame'].includes(hashTargetId)) {
    ensureFullCatalogLoaded().then(() => requestAnimationFrame(alignSecTarget));
  }
}

