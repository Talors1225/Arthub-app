// ArtHub WebGL Unity URP 14 Post-Processing Pipeline
// Faithful implementation of Unity URP 14 (HDR FBO + multi-level Bloom pyramid +
// Vignette + Exposure + CAT02 LMS WhiteBalance + ARRI LogC Contrast + ColorFilter +
// SplitToning + LiftGammaGain + HSV Hue/Saturation + Neutral/ACES Tonemapping + IEC sRGB).

export const URP_DEFAULTS = Object.freeze({
  postExposure: 0,
  contrast: 0,           // -100 .. 100
  saturation: 0,         // -100 .. 100
  hueShift: 0,           // -180 .. 180
  colorFilter: [1, 1, 1],
  temperature: 0,        // -100 .. 100
  tint: 0,               // -100 .. 100
  tonemappingMode: 0,    // 0=None, 1=Neutral (Unity URP), 2=ACES
  bloomThreshold: 0.9,
  bloomIntensity: 0,
  bloomScatter: 0.7,
  bloomClamp: 65472,
  bloomMaxIterations: 4, // 1 .. 6
  bloomSkipIterations: 1,
  bloomDownscale: 0,
  bloomTint: [1, 1, 1],
  vignetteColor: [0, 0, 0],
  vignetteIntensity: 0,
  vignetteSmoothness: 0.2,
  vignetteRounded: false,
  vignetteCenter: [0.5, 0.5],
  splitShadows: [0.5, 0.5, 0.5],
  splitHighlights: [0.5, 0.5, 0.5],
  splitBalance: 0,       // -100 .. 100
  lift: [1, 1, 1, 0],
  gamma: [1, 1, 1, 0],
  gain: [1, 1, 1, 0],
  dofMode: 0,
  dofGaussianStart: 10,
  dofGaussianEnd: 30,
  dofGaussianMaxRadius: 1,
  dofFocusDistance: 10,
  dofAperture: 5.6,
  dofFocalLength: 50,
});

export const CURVE_SIZE = 128;
export const CURVE_NAMES = Object.freeze([
  'master', 'red', 'green', 'blue', 'hueVsHue', 'hueVsSat', 'satVsSat', 'lumVsSat',
]);

function hermiteCurve(keys, t) {
  if (!keys.length) return 0;
  if (keys.length === 1 || t <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (t >= last[0]) return last[1];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] < t) i++;
  const [t0, v0, , m0] = keys[i];
  const [t1, v1, m1] = keys[i + 1];
  const dt = t1 - t0;
  if (dt <= 0) return v1;
  const f = (t - t0) / dt;
  const f2 = f * f;
  const f3 = f2 * f;
  return (2 * f3 - 3 * f2 + 1) * v0
    + (f3 - 2 * f2 + f) * dt * m0
    + (-2 * f3 + 3 * f2) * v1
    + (f3 - f2) * dt * m1;
}

// Supports both L2D key format (m_Curve.k: [[t,v,in,out]]) and Unity JSON format (m_Curve.m_Curve: [{time,value,inSlope,outSlope}])
export function bakeCurve(val, n = CURVE_SIZE, defaultZero = 0) {
  const out = new Float32Array(n);
  if (val == null || typeof val === 'number' || Array.isArray(val)) {
    out.fill(defaultZero);
    return out;
  }
  const rawKeys = Array.isArray(val?.m_Curve?.k)
    ? val.m_Curve.k
    : (Array.isArray(val?.m_Curve?.m_Curve) ? val.m_Curve.m_Curve : []);
  const keys = rawKeys.map((k) => Array.isArray(k)
    ? [Number(k[0]) || 0, Number(k[1]) || 0, Number(k[2]) || 0, Number(k[3]) || 0]
    : [Number(k?.time) || 0, Number(k?.value) || 0, Number(k?.inSlope) || 0, Number(k?.outSlope) || 0]);
  const zero = Number.isFinite(Number(val?.m_ZeroValue)) ? Number(val.m_ZeroValue) : defaultZero;
  for (let i = 0; i < n; i++) {
    out[i] = keys.length ? hermiteCurve(keys, i / n) : zero;
  }
  return out;
}

function makeDefaultCurvesTable() {
  const identityKeys = [[0, 0, 1, 1], [1, 1, 1, 1]];
  const table = {};
  CURVE_NAMES.forEach((name, idx) => {
    table[name] = idx < 4
      ? bakeCurve({ m_Curve: { k: identityKeys }, m_ZeroValue: 0 }, CURVE_SIZE, 0)
      : bakeCurve({ m_Curve: { k: [] }, m_ZeroValue: 0.5 }, CURVE_SIZE, 0.5);
  });
  return table;
}

// L2D lw() DepthOfField screen-space blur approximation (ratio of canvas height)
export function computeDofScale(dof) {
  const mode = Math.round(Number(dof?.mode ?? dof?.dofMode) || 0);
  if (mode === 2) {
    const fl = (Number(dof?.focalLength ?? dof?.dofFocalLength) || 50) / 1000;
    const ap = Math.max(Number(dof?.aperture ?? dof?.dofAperture) || 5.6, 0.001);
    const n = (Number(dof?.focalLength ?? dof?.dofFocalLength) || 50) / ap;
    const r = Number(dof?.focusDistance ?? dof?.dofFocusDistance) || 10;
    return Math.min(1, Math.abs((n * fl) / Math.max(r - fl, 1e-4)) * (1 - r / 1000)) * 14 / 1080;
  }
  if (mode === 1) {
    const maxR = Number(dof?.gaussianMaxRadius ?? dof?.dofGaussianMaxRadius);
    return Math.min(2, Number.isFinite(maxR) ? maxR : 1) * 4 / 1080;
  }
  return 0;
}

const FILTER_DEFAULTS = Object.freeze({
  b: 100, c: 100, s: 100, hue: 0, blur: 0, bloom: 0, vignette: 0, gray: false,
});

const LUMA_REC709 = [0.2126729, 0.7151522, 0.0721750];

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function lerpVec(a, b, t) { return a.map((v, i) => lerp(v, b[i] ?? v, t)); }
function isObj(v) { return Boolean(v && typeof v === 'object' && !Array.isArray(v)); }

// IEC 61966-2-1 sRGB <-> Linear helpers
export function srgbToLinear(c) {
  const x = Math.max(0, Number(c) || 0);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c) {
  const x = Math.max(0, Number(c) || 0);
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

// L2D FS() three-piece sRGB->linear decode (preserves HDR threshold > 1 via x^2.2)
export function srgbToLinearHdr(c) {
  const x = Math.max(0, Number(c) || 0);
  if (x <= 0.04045) return x / 12.92;
  if (x < 1) return Math.pow((x + 0.055) / 1.055, 2.4);
  return Math.pow(x, 2.2);
}

// Unity URP ColorUtils.ColorBalanceToLMSCoeffs
export function colorBalanceToLMS(temperature = 0, tint = 0) {
  const t1 = (Number(temperature) || 0) / 65;
  const t2 = (Number(tint) || 0) / 65;
  const x = 0.31271 - t1 * (t1 < 0 ? 0.1 : 0.05);
  const standardIlluminantY = 2.87 * x - 3.0 * x * x - 0.27509507;
  const y = standardIlluminantY + t2 * 0.05;

  // White point D65 in CAT02 LMS space
  const w1 = [0.949237, 1.03542, 1.08728];
  const Y = 1.0;
  const safeY = Math.max(y, 1e-5);
  const X = (Y * x) / safeY;
  const Z = (Y * (1.0 - x - y)) / safeY;

  const l = 0.7328 * X + 0.4296 * Y - 0.1624 * Z;
  const m = -0.7036 * X + 1.6975 * Y + 0.0061 * Z;
  const s = 0.0030 * X + 0.0136 * Y + 0.9834 * Z;
  return [
    w1[0] / Math.max(l, 1e-5),
    w1[1] / Math.max(m, 1e-5),
    w1[2] / Math.max(s, 1e-5),
  ];
}

// Unity URP SetupBloom tint normalization: linearize sRGB tint and divide by Rec.709 luminance
export function normalizeBloomTint(tintSrgb = [1, 1, 1]) {
  const r = srgbToLinear(tintSrgb[0] ?? 1);
  const g = srgbToLinear(tintSrgb[1] ?? 1);
  const b = srgbToLinear(tintSrgb[2] ?? 1);
  const luma = r * LUMA_REC709[0] + g * LUMA_REC709[1] + b * LUMA_REC709[2];
  const inv = 1 / Math.max(luma, 1e-4);
  return [r * inv, g * inv, b * inv];
}

// Unity URP / L2D HC() ColorUtils.PrepareLiftGammaGain (with 0.2 / 0.8 rgb pre-scale)
export function normalizeLiftGammaGain(lift = [1, 1, 1, 0], gamma = [1, 1, 1, 0], gain = [1, 1, 1, 0]) {
  const lum = (v) => (v[0] * LUMA_REC709[0] + v[1] * LUMA_REC709[1] + v[2] * LUMA_REC709[2]);

  const l = [(Number(lift[0]) || 0) * 0.2, (Number(lift[1]) || 0) * 0.2, (Number(lift[2]) || 0) * 0.2, Number(lift[3]) || 0];
  const lLum = lum(l);
  const outLift = [l[0] - lLum + l[3], l[1] - lLum + l[3], l[2] - lLum + l[3]];

  const gm = [(Number(gamma[0]) || 0) * 0.8, (Number(gamma[1]) || 0) * 0.8, (Number(gamma[2]) || 0) * 0.8, Number(gamma[3]) || 0];
  const gLum = lum(gm);
  const outInvGamma = [
    1 / Math.max(gm[0] - gLum + 1 + gm[3], 0.01),
    1 / Math.max(gm[1] - gLum + 1 + gm[3], 0.01),
    1 / Math.max(gm[2] - gLum + 1 + gm[3], 0.01),
  ];

  const gn = [(Number(gain[0]) || 0) * 0.8, (Number(gain[1]) || 0) * 0.8, (Number(gain[2]) || 0) * 0.8, Number(gain[3]) || 0];
  const gnLum = lum(gn);
  const outGain = [gn[0] - gnLum + 1 + gn[3], gn[1] - gnLum + 1 + gn[3], gn[2] - gnLum + 1 + gn[3]];

  return { lift: outLift, invGamma: outInvGamma, gain: outGain };
}

function parseColor3(val, fallback = [1, 1, 1], isHdr = false) {
  if (Array.isArray(val) && val.length >= 3) {
    const r = Number(val[0]), g = Number(val[1]), b = Number(val[2]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const scale = (!isHdr && (r > 1.5 || g > 1.5 || b > 1.5)) ? 1 / 255 : 1;
      return [r * scale, g * scale, b * scale];
    }
  }
  if (isObj(val)) {
    const r = Number(val.r), g = Number(val.g), b = Number(val.b);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const scale = (!isHdr && (r > 1.5 || g > 1.5 || b > 1.5)) ? 1 / 255 : 1;
      return [r * scale, g * scale, b * scale];
    }
  }
  if (typeof val === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(val.trim());
    if (m) {
      const n = parseInt(m[1], 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }
  }
  return fallback.slice();
}

function parseVec2(val, fallback = [0.5, 0.5]) {
  if (Array.isArray(val) && val.length >= 2) {
    const x = Number(val[0]), y = Number(val[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  if (isObj(val)) {
    const x = Number(val.x), y = Number(val.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  return fallback.slice();
}

function parseVec4(val, fallback = [1, 1, 1, 0]) {
  if (Array.isArray(val) && val.length >= 4) {
    const x = Number(val[0]), y = Number(val[1]), z = Number(val[2]), w = Number(val[3]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Number.isFinite(w)) {
      return [x, y, z, w];
    }
  }
  if (isObj(val)) {
    const x = Number(val.x ?? val.r), y = Number(val.y ?? val.g), z = Number(val.z ?? val.b), w = Number(val.w ?? val.a);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Number.isFinite(w)) {
      return [x, y, z, w];
    }
  }
  return fallback.slice();
}

// Read Unity URP parameter pair `[override, value]` or plain value.
function readParam(bag, keys) {
  if (!isObj(bag)) return null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(bag, key)) continue;
    const raw = bag[key];
    if (Array.isArray(raw) && raw.length === 2 && (typeof raw[0] === 'boolean' || raw[0] === 0 || raw[0] === 1)) {
      if (!raw[0]) return null;
      return { override: true, value: raw[1] };
    }
    if (isObj(raw) && 'overrideState' in raw) {
      if (!raw.overrideState) return null;
      return { override: true, value: raw.value };
    }
    if (raw !== undefined && raw !== null) return { override: true, value: raw };
  }
  return null;
}

function normalizeVolumeList(urp) {
  if (!isObj(urp)) return [];
  const list = [];

  const pushComponentsVolume = (vol, index) => {
    if (!isObj(vol)) return;
    if (vol.enabled === false || vol.on === 0 || vol.on === false) return;
    const weight = clamp(Number.isFinite(Number(vol.weight)) ? Number(vol.weight) : 1, 0, 1);
    if (weight <= 0) return;
    const priority = Number.isFinite(Number(vol.priority)) ? Number(vol.priority) : 0;
    const comps = [];
    if (isObj(vol.components)) {
      for (const [type, comp] of Object.entries(vol.components)) {
        if (!isObj(comp)) continue;
        if (comp.active === false || comp.active === 0) continue;
        comps.push({ type: type.toLowerCase(), values: comp.values || comp.p || comp });
      }
    } else if (Array.isArray(vol.effects)) {
      for (const eff of vol.effects) {
        if (!isObj(eff)) continue;
        if (eff.active === false || eff.active === 0) continue;
        comps.push({ type: String(eff.type || eff.name || '').toLowerCase(), values: eff.p || eff.values || eff });
      }
    }
    if (comps.length) list.push({ priority, weight, index, comps });
  };

  if (Array.isArray(urp.volumes)) {
    urp.volumes.forEach((v, i) => pushComponentsVolume(v, i));
  } else if (Array.isArray(urp.nodes)) {
    let idx = 0;
    for (const node of urp.nodes) {
      if (!isObj(node) || !Array.isArray(node.c)) continue;
      for (const c of node.c) {
        if (isObj(c) && c.t === 'Volume') pushComponentsVolume(c, idx++);
      }
    }
  } else if (isObj(urp.components) || Array.isArray(urp.effects)) {
    pushComponentsVolume(urp, 0);
  }

  list.sort((a, b) => a.priority - b.priority || a.index - b.index);
  return list;
}

export function resolveUrpVolumes(urp) {
  const out = {
    postExposure: URP_DEFAULTS.postExposure,
    contrast: URP_DEFAULTS.contrast,
    saturation: URP_DEFAULTS.saturation,
    hueShift: URP_DEFAULTS.hueShift,
    colorFilter: URP_DEFAULTS.colorFilter.slice(),
    temperature: URP_DEFAULTS.temperature,
    tint: URP_DEFAULTS.tint,
    tonemappingMode: URP_DEFAULTS.tonemappingMode,
    bloomThreshold: URP_DEFAULTS.bloomThreshold,
    bloomIntensity: URP_DEFAULTS.bloomIntensity,
    bloomScatter: URP_DEFAULTS.bloomScatter,
    bloomClamp: URP_DEFAULTS.bloomClamp,
    bloomMaxIterations: URP_DEFAULTS.bloomMaxIterations,
    bloomSkipIterations: URP_DEFAULTS.bloomSkipIterations,
    bloomDownscale: URP_DEFAULTS.bloomDownscale,
    bloomTint: URP_DEFAULTS.bloomTint.slice(),
    vignetteColor: URP_DEFAULTS.vignetteColor.slice(),
    vignetteIntensity: URP_DEFAULTS.vignetteIntensity,
    vignetteSmoothness: URP_DEFAULTS.vignetteSmoothness,
    vignetteRounded: URP_DEFAULTS.vignetteRounded,
    vignetteCenter: URP_DEFAULTS.vignetteCenter.slice(),
    splitShadows: URP_DEFAULTS.splitShadows.slice(),
    splitHighlights: URP_DEFAULTS.splitHighlights.slice(),
    splitBalance: URP_DEFAULTS.splitBalance,
    lift: URP_DEFAULTS.lift.slice(),
    gamma: URP_DEFAULTS.gamma.slice(),
    gain: URP_DEFAULTS.gain.slice(),
    dofMode: URP_DEFAULTS.dofMode,
    dofGaussianStart: URP_DEFAULTS.dofGaussianStart,
    dofGaussianEnd: URP_DEFAULTS.dofGaussianEnd,
    dofGaussianMaxRadius: URP_DEFAULTS.dofGaussianMaxRadius,
    dofFocusDistance: URP_DEFAULTS.dofFocusDistance,
    dofAperture: URP_DEFAULTS.dofAperture,
    dofFocalLength: URP_DEFAULTS.dofFocalLength,
    useCurves: false,
    curves: null,
  };

  let curvesTable = null;

  const volumes = normalizeVolumeList(urp);
  if (!volumes.length) return out;

  for (const vol of volumes) {
    const w = vol.weight;
    for (const comp of vol.comps) {
      const t = comp.type;
      const v = comp.values;
      if (t.includes('coloradjust')) {
        const exp = readParam(v, ['postExposure', 'm_PostExposure']);
        if (exp) out.postExposure = lerp(out.postExposure, Number(exp.value) || 0, w);
        const con = readParam(v, ['contrast', 'm_Contrast']);
        if (con) out.contrast = lerp(out.contrast, clamp(Number(con.value) || 0, -100, 100), w);
        const sat = readParam(v, ['saturation', 'm_Saturation']);
        if (sat) out.saturation = lerp(out.saturation, clamp(Number(sat.value) || 0, -100, 100), w);
        const hue = readParam(v, ['hueShift', 'm_HueShift']);
        if (hue) out.hueShift = lerp(out.hueShift, clamp(Number(hue.value) || 0, -180, 180), w);
        const cf = readParam(v, ['colorFilter', 'm_ColorFilter']);
        if (cf) out.colorFilter = lerpVec(out.colorFilter, parseColor3(cf.value, [1, 1, 1], true), w);
      } else if (t.includes('whitebalance')) {
        const temp = readParam(v, ['temperature', 'm_Temperature']);
        if (temp) out.temperature = lerp(out.temperature, clamp(Number(temp.value) || 0, -100, 100), w);
        const tn = readParam(v, ['tint', 'm_Tint']);
        if (tn) out.tint = lerp(out.tint, clamp(Number(tn.value) || 0, -100, 100), w);
      } else if (t.includes('tonemapping')) {
        const mode = readParam(v, ['mode', 'm_Mode']);
        if (mode) {
          const mv = typeof mode.value === 'string'
            ? (/neutral/i.test(mode.value) ? 1 : /aces/i.test(mode.value) ? 2 : 0)
            : clamp(Math.round(Number(mode.value) || 0), 0, 2);
          if (w > 0) out.tonemappingMode = mv;
        }
      } else if (t.includes('bloom')) {
        const th = readParam(v, ['threshold', 'm_Threshold']);
        if (th) out.bloomThreshold = lerp(out.bloomThreshold, Math.max(0, Number(th.value) || 0), w);
        const inten = readParam(v, ['intensity', 'm_Intensity']);
        if (inten) out.bloomIntensity = lerp(out.bloomIntensity, Math.max(0, Number(inten.value) || 0), w);
        const scat = readParam(v, ['scatter', 'm_Scatter']);
        if (scat) out.bloomScatter = lerp(out.bloomScatter, clamp(Number(scat.value) || 0, 0, 1), w);
        const cl = readParam(v, ['clamp', 'm_Clamp']);
        if (cl) out.bloomClamp = lerp(out.bloomClamp, Math.max(0, Number(cl.value) || URP_DEFAULTS.bloomClamp), w);
        const mi = readParam(v, ['maxIterations', 'm_MaxIterations']);
        if (mi) {
          const targetIter = clamp(Math.round(Number(mi.value) || URP_DEFAULTS.bloomMaxIterations), 1, 6);
          out.bloomMaxIterations = clamp(Math.round(lerp(out.bloomMaxIterations, targetIter, w)), 1, 6);
        }
        const sk = readParam(v, ['skipIterations', 'm_SkipIterations']);
        if (sk) {
          const targetSkip = clamp(Math.round(Number(sk.value) || 0), 0, 6);
          out.bloomSkipIterations = clamp(Math.round(lerp(out.bloomSkipIterations ?? URP_DEFAULTS.bloomSkipIterations, targetSkip, w)), 0, 6);
        }
        const ds = readParam(v, ['downscale', 'm_Downscale']);
        if (ds) {
          const dv = typeof ds.value === 'string'
            ? (/quarter/i.test(ds.value) ? 1 : 0)
            : (Math.round(Number(ds.value) || 0) === 1 ? 1 : 0);
          if (w > 0) out.bloomDownscale = dv;
        }
        const bt = readParam(v, ['tint', 'm_Tint']);
        if (bt) out.bloomTint = lerpVec(out.bloomTint, parseColor3(bt.value, [1, 1, 1], false), w);
      } else if (t.includes('vignette')) {
        const vi = readParam(v, ['intensity', 'm_Intensity']);
        if (vi) out.vignetteIntensity = lerp(out.vignetteIntensity, clamp(Number(vi.value) || 0, 0, 1), w);
        const vs = readParam(v, ['smoothness', 'm_Smoothness']);
        if (vs) out.vignetteSmoothness = lerp(out.vignetteSmoothness, clamp(Number(vs.value) || 0.2, 0.01, 1), w);
        const vc = readParam(v, ['color', 'm_Color']);
        if (vc) out.vignetteColor = lerpVec(out.vignetteColor, parseColor3(vc.value, [0, 0, 0], false), w);
        const vr = readParam(v, ['rounded', 'm_Rounded']);
        if (vr && w > 0) out.vignetteRounded = Boolean(vr.value);
        const vctr = readParam(v, ['center', 'm_Center']);
        if (vctr) out.vignetteCenter = lerpVec(out.vignetteCenter, parseVec2(vctr.value, [0.5, 0.5]), w);
      } else if (t.includes('splittoning')) {
        const sh = readParam(v, ['shadows', 'm_Shadows']);
        if (sh) out.splitShadows = lerpVec(out.splitShadows, parseColor3(sh.value, [0.5, 0.5, 0.5], false), w);
        const hi = readParam(v, ['highlights', 'm_Highlights']);
        if (hi) out.splitHighlights = lerpVec(out.splitHighlights, parseColor3(hi.value, [0.5, 0.5, 0.5], false), w);
        const bal = readParam(v, ['balance', 'm_Balance']);
        if (bal) out.splitBalance = lerp(out.splitBalance, clamp(Number(bal.value) || 0, -100, 100), w);
      } else if (t.includes('liftgammagain')) {
        const lf = readParam(v, ['lift', 'm_Lift']);
        if (lf) out.lift = lerpVec(out.lift, parseVec4(lf.value, [1, 1, 1, 0]), w);
        const gm = readParam(v, ['gamma', 'm_Gamma']);
        if (gm) out.gamma = lerpVec(out.gamma, parseVec4(gm.value, [1, 1, 1, 0]), w);
        const gn = readParam(v, ['gain', 'm_Gain']);
        if (gn) out.gain = lerpVec(out.gain, parseVec4(gn.value, [1, 1, 1, 0]), w);
      } else if (t.includes('colorcurve')) {
        for (let ci = 0; ci < CURVE_NAMES.length; ci++) {
          const name = CURVE_NAMES[ci];
          const p = readParam(v, [name, 'm_' + name[0].toUpperCase() + name.slice(1)]);
          if (p && p.value != null) {
            if (!curvesTable) curvesTable = makeDefaultCurvesTable();
            curvesTable[name] = bakeCurve(p.value, CURVE_SIZE, ci < 4 ? 0 : 0.5);
            out.useCurves = true;
          }
        }
      } else if (t.includes('depthoffield')) {
        const dm = readParam(v, ['mode', 'm_Mode']);
        if (dm && w > 0) out.dofMode = clamp(Math.round(Number(dm.value) || 0), 0, 2);
        const df = readParam(v, ['focalLength', 'm_FocalLength']);
        if (df) out.dofFocalLength = lerp(out.dofFocalLength, Number(df.value) || 50, w);
        const da = readParam(v, ['aperture', 'm_Aperture']);
        if (da) out.dofAperture = lerp(out.dofAperture, Math.max(0.001, Number(da.value) || 5.6), w);
        const dd = readParam(v, ['focusDistance', 'm_FocusDistance']);
        if (dd) out.dofFocusDistance = lerp(out.dofFocusDistance, Number(dd.value) || 10, w);
        const dgs = readParam(v, ['gaussianStart', 'm_GaussianStart']);
        if (dgs) out.dofGaussianStart = lerp(out.dofGaussianStart, Number(dgs.value) || 10, w);
        const dge = readParam(v, ['gaussianEnd', 'm_GaussianEnd']);
        if (dge) out.dofGaussianEnd = lerp(out.dofGaussianEnd, Number(dge.value) || 30, w);
        const dgr = readParam(v, ['gaussianMaxRadius', 'm_GaussianMaxRadius']);
        if (dgr) out.dofGaussianMaxRadius = lerp(out.dofGaussianMaxRadius, Number(dgr.value) || 1, w);
      }
    }
  }
  if (out.useCurves && curvesTable) {
    const packed = new Float32Array(CURVE_SIZE * CURVE_NAMES.length);
    CURVE_NAMES.forEach((name, idx) => packed.set(curvesTable[name], idx * CURVE_SIZE));
    out.curves = packed;
  }
  return out;
}

function isVecClose(a, b, eps = 1e-3) {
  for (let i = 0; i < b.length; i++) {
    if (Math.abs((a[i] ?? 0) - b[i]) > eps) return false;
  }
  return true;
}

export function composePostParams(postState) {
  const f = (postState && postState.filter) || FILTER_DEFAULTS;
  const vis = (postState && postState.visual) || null;
  const hasUrp = Boolean(postState && postState.urp && postState.packEnabled);
  const base = hasUrp ? resolveUrpVolumes(postState.urp) : resolveUrpVolumes(null);

  // Avoid double-applying pack's approximate fallback CSS filter on top of exact URP values.
  const ref = (hasUrp && postState.packFilter) ? postState.packFilter : FILTER_DEFAULTS;

  const bRatio = clamp((Number(f.b) || 100) / Math.max(1, Number(ref.b) || 100), 0.25, 4);
  const cDelta = (Number(f.c) || 100) - (Number(ref.c) || 100);
  const sDelta = (Number(f.s) || 100) - (Number(ref.s) || 100);
  const hueDelta = (Number(f.hue) || 0) - (Number(ref.hue) || 0);
  const bloomDelta = Math.max(0, (Number(f.bloom) || 0) - (Number(ref.bloom) || 0));
  const vigDelta = Math.max(0, (Number(f.vignette) || 0) - (Number(ref.vignette) || 0));
  const blurPx = Math.max(0, Number(f.blur) || 0);
  const gray = Boolean(f.gray);

  const postExposure = base.postExposure + (Math.abs(bRatio - 1) > 1e-4 ? Math.log2(bRatio) * 2.2 : 0);
  const contrast = clamp(base.contrast + cDelta, -100, 100);
  const saturation = clamp(base.saturation + sDelta, -100, 100);
  const hueShift = clamp(base.hueShift + hueDelta, -180, 180);

  const bloomEnabled = vis?.bloom ? vis.bloom.enabled !== false : true;
  let bloomIntensity = base.bloomIntensity;
  let bloomThreshold = base.bloomThreshold;
  const bloomScatter = base.bloomScatter;
  if (!bloomEnabled) {
    bloomIntensity = 0;
  } else if (bloomDelta > 0) {
    bloomIntensity += (bloomDelta / 100) * 1.25;
    if (!hasUrp && vis?.bloom && Number.isFinite(Number(vis.bloom.threshold))) {
      bloomThreshold = clamp(Number(vis.bloom.threshold), 0, 1);
    }
  }

  const vignetteIntensity = clamp(base.vignetteIntensity + vigDelta / 100, 0, 1);
  const useSplitToning = (
    !isVecClose(base.splitShadows, URP_DEFAULTS.splitShadows) ||
    !isVecClose(base.splitHighlights, URP_DEFAULTS.splitHighlights) ||
    Math.abs(base.splitBalance) > 1e-2
  );
  const useLgg = (
    !isVecClose(base.lift, URP_DEFAULTS.lift) ||
    !isVecClose(base.gamma, URP_DEFAULTS.gamma) ||
    !isVecClose(base.gain, URP_DEFAULTS.gain)
  );

  const dofScale = computeDofScale(base);
  const active = Boolean(
    Math.abs(postExposure) > 1e-3 ||
    Math.abs(contrast) > 1e-2 ||
    Math.abs(saturation) > 1e-2 ||
    Math.abs(hueShift) > 1e-2 ||
    !isVecClose(base.colorFilter, URP_DEFAULTS.colorFilter) ||
    Math.abs(base.temperature) > 1e-2 ||
    Math.abs(base.tint) > 1e-2 ||
    base.tonemappingMode > 0 ||
    bloomIntensity > 1e-3 ||
    vignetteIntensity > 1e-3 ||
    useSplitToning ||
    useLgg ||
    base.useCurves ||
    dofScale > 0 ||
    blurPx > 1e-2 ||
    gray
  );

  return {
    active,
    postExposure,
    contrast,
    saturation,
    hueShift,
    colorFilter: base.colorFilter,
    temperature: base.temperature,
    tint: base.tint,
    tonemappingMode: base.tonemappingMode,
    bloomThreshold: srgbToLinearHdr(bloomThreshold),
    bloomIntensity,
    bloomScatter,
    bloomClamp: base.bloomClamp,
    bloomMaxIterations: base.bloomMaxIterations,
    bloomSkipIterations: base.bloomSkipIterations ?? URP_DEFAULTS.bloomSkipIterations,
    bloomDownscale: base.bloomDownscale ?? URP_DEFAULTS.bloomDownscale,
    bloomTint: base.bloomTint,
    vignetteColor: base.vignetteColor,
    vignetteIntensity,
    vignetteSmoothness: base.vignetteSmoothness,
    vignetteRounded: base.vignetteRounded,
    vignetteCenter: base.vignetteCenter,
    splitShadows: base.splitShadows,
    splitHighlights: base.splitHighlights,
    splitBalance: base.splitBalance,
    useSplitToning,
    lift: base.lift,
    gamma: base.gamma,
    gain: base.gain,
    useLgg,
    useCurves: Boolean(base.useCurves && base.curves),
    curves: base.curves || null,
    dofScale,
    blurPx,
    gray,
    hdrGrading: postState?.hdrGrading !== undefined ? Boolean(postState.hdrGrading) : undefined,
    ldrCamera: postState?.ldrCamera !== undefined ? Boolean(postState.ldrCamera) : undefined,
  };
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const GLSL_SRGB = `
vec3 srgbToLinear(vec3 c) {
  vec3 cc = max(c, vec3(0.0));
  vec3 lo = cc / 12.92;
  vec3 hi = pow(max((cc + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(hi, lo, step(cc, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  vec3 cc = max(c, vec3(0.0));
  vec3 lo = cc * 12.92;
  vec3 hi = 1.055 * pow(cc, vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, step(cc, vec3(0.0031308)));
}
`;

const BLOOM_PREFILTER_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform float uThreshold;
uniform float uBloomClamp;
uniform float uHdrScene;
uniform float uLdr;
${GLSL_SRGB}
void main() {
  vec4 s = texture2D(uTex, vUv);
  if (s.a <= 0.001) { gl_FragColor = vec4(0.0); return; }
  vec3 raw = s.rgb / s.a;
  vec3 lin = min(vec3(uBloomClamp), uHdrScene > 0.5 ? raw : srgbToLinear(raw));
  if (uLdr > 0.5) lin = min(lin, vec3(1.0));
  float br = max(lin.r, max(lin.g, lin.b));
  float knee = uThreshold * 0.5;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-4);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  vec3 col = lin * max(contrib, 0.0) * s.a;
  gl_FragColor = vec4(col, 1.0);
}
`;

// L2D qC horizontal 9-tap blur: uTexel = 1/srcWidth, taps at ±1..±4 dest pixels (2*src texel)
const BLUR_H9_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform float uTexelX;

void main() {
  float t = uTexelX * 2.0;
  vec4 sum = texture2D(uTex, vUv) * 0.22702703;
  sum += (texture2D(uTex, vUv + vec2(t, 0.0)) + texture2D(uTex, vUv - vec2(t, 0.0))) * 0.19459459;
  sum += (texture2D(uTex, vUv + vec2(t * 2.0, 0.0)) + texture2D(uTex, vUv - vec2(t * 2.0, 0.0))) * 0.12162162;
  sum += (texture2D(uTex, vUv + vec2(t * 3.0, 0.0)) + texture2D(uTex, vUv - vec2(t * 3.0, 0.0))) * 0.05405405;
  sum += (texture2D(uTex, vUv + vec2(t * 4.0, 0.0)) + texture2D(uTex, vUv - vec2(t * 4.0, 0.0))) * 0.01621622;
  gl_FragColor = sum;
}
`;

const BLUR_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;

void main() {
  vec4 sum = texture2D(uTex, vUv) * 0.227027;
  sum += texture2D(uTex, vUv + uDir * 1.384615) * 0.316216;
  sum += texture2D(uTex, vUv - uDir * 1.384615) * 0.316216;
  sum += texture2D(uTex, vUv + uDir * 3.230769) * 0.070270;
  sum += texture2D(uTex, vUv - uDir * 3.230769) * 0.070270;
  gl_FragColor = sum;
}
`;

const BLOOM_UPSAMPLE_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uHighTex;
uniform sampler2D uLowTex;
uniform float uScatter;

void main() {
  vec3 high = texture2D(uHighTex, vUv).rgb;
  vec3 low = texture2D(uLowTex, vUv).rgb;
  gl_FragColor = vec4(mix(high, low, uScatter), 1.0);
}
`;

const COMPOSITE_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uHdrScene;
uniform float uHdrGrading;
uniform float uLdr;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uHueShift;
uniform vec3 uColorFilter;
uniform vec3 uLmsCoeffs;
uniform int uTonemap;
uniform float uBloomIntensity;
uniform vec3 uBloomTint;
uniform vec3 uVigColor;
uniform float uVigIntensity;
uniform float uVigSmoothness;
uniform float uVigRounded;
uniform vec2 uVigCenter;
uniform float uUseSplitToning;
uniform vec3 uSplitShadows;
uniform vec3 uSplitHighlights;
uniform float uSplitBalance;
uniform float uUseLgg;
uniform vec3 uLift;
uniform vec3 uInvGamma;
uniform vec3 uGain;
uniform float uBlurPx;
uniform float uGray;

${GLSL_SRGB}

float luminance(vec3 c) {
  return dot(c, vec3(0.2126729, 0.7151522, 0.0721750));
}

// CAT02 LMS White Balance (explicit row dot products avoid column-major ambiguity)
vec3 applyWhiteBalance(vec3 c, vec3 coeffs) {
  float l = dot(vec3(3.90405e-1, 5.49941e-1, 8.92632e-3), c);
  float m = dot(vec3(7.08416e-2, 9.63172e-1, 1.35775e-3), c);
  float s = dot(vec3(2.31082e-2, 1.28021e-1, 9.36245e-1), c);
  vec3 lms = vec3(l, m, s) * coeffs;
  return vec3(
    dot(vec3( 2.85847e+0, -1.62879e+0, -2.48910e-2), lms),
    dot(vec3(-2.10182e-1,  1.15820e+0,  3.24281e-4), lms),
    dot(vec3(-4.18120e-2, -1.18169e-1,  1.06867e+0), lms)
  );
}

// ARRI LogC Contrast (Unity URP Color.hlsl)
const float LC_CUT = 0.011361;
const float LC_A = 5.555556;
const float LC_B = 0.047996;
const float LC_C = 0.244161;
const float LC_D = 0.386036;
const float LC_E = 5.301883;
const float LC_F = 0.092819;
const float LC_MIDGRAY = 0.4135884;
const float LC_INV_LN10 = 0.4342944819;

vec3 linearToLogC(vec3 x) {
  vec3 cx = max(x, vec3(0.0));
  vec3 lo = LC_E * cx + LC_F;
  vec3 hi = LC_C * (log(max(LC_A * cx + LC_B, vec3(1e-6))) * LC_INV_LN10) + LC_D;
  return mix(hi, lo, step(cx, vec3(LC_CUT)));
}

vec3 logCToLinear(vec3 x) {
  const float cutLog = LC_E * LC_CUT + LC_F;
  vec3 lo = (x - LC_F) / LC_E;
  vec3 hi = (pow(vec3(10.0), clamp((x - LC_D) / LC_C, vec3(-10.0), vec3(10.0))) - LC_B) / LC_A;
  return mix(hi, lo, step(x, vec3(cutLog)));
}

vec3 applyContrastLogC(vec3 c, float contrastPct) {
  float factor = 1.0 + contrastPct * 0.01;
  vec3 logC = linearToLogC(c);
  logC = (logC - LC_MIDGRAY) * factor + LC_MIDGRAY;
  return max(logCToLinear(logC), vec3(0.0));
}

vec3 softLight(vec3 a, vec3 b) {
  vec3 lo = 2.0 * a * b + a * a * (1.0 - 2.0 * b);
  vec3 hi = 2.0 * a * (1.0 - b) + sqrt(max(a, vec3(0.0))) * (2.0 * b - 1.0);
  return mix(hi, lo, step(b, vec3(0.5)));
}

vec3 applySplitToning(vec3 c, vec3 shadows, vec3 highlights, float balance) {
  vec3 col = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  float t = clamp(luminance(clamp(col, 0.0, 1.0)) + balance * 0.01, 0.0, 1.0);
  vec3 sh = mix(vec3(0.5), shadows, 1.0 - t);
  vec3 hi = mix(vec3(0.5), highlights, t);
  col = softLight(col, sh);
  col = softLight(col, hi);
  return pow(max(col, vec3(0.0)), vec3(2.2));
}

vec3 applyLiftGammaGain(vec3 c, vec3 lift, vec3 invGamma, vec3 gain) {
  vec3 v = c * gain + lift;
  return max(sign(v) * pow(max(abs(v), vec3(1e-6)), invGamma), vec3(0.0));
}

vec3 rgbToHsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-4;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsvToRgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 applyHueShift(vec3 c, float deg) {
  if (abs(deg) < 0.01) return c;
  vec3 hsv = rgbToHsv(max(c, vec3(0.0)));
  hsv.x = fract(hsv.x + deg / 360.0);
  return hsvToRgb(hsv);
}

// Unity URP NeutralTonemap (John Hable filmic curve)
vec3 neutralCurve(vec3 x, float a, float b, float c, float d, float e, float f) {
  return ((x * (a * x + c * b) + d * e) / (x * (a * x + b) + d * f)) - e / f;
}

vec3 neutralTonemap(vec3 x) {
  const float a = 0.2;
  const float b = 0.29;
  const float c = 0.24;
  const float d = 0.272;
  const float e = 0.02;
  const float f = 0.3;
  const float whiteLevel = 5.3;
  vec3 whiteScale = vec3(1.0) / neutralCurve(vec3(whiteLevel), a, b, c, d, e, f);
  vec3 xScaled = neutralCurve(max(x, vec3(0.0)) * whiteScale, a, b, c, d, e, f);
  return clamp(xScaled * whiteScale, 0.0, 1.0);
}

// Narkowicz ACES Filmic approximation
vec3 acesTonemap(vec3 x) {
  vec3 v = max(x, vec3(0.0)) * 0.6;
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((v * (a * v + b)) / (v * (c * v + d) + e), 0.0, 1.0);
}

vec4 sampleScene(vec2 uv) {
  if (uBlurPx <= 0.05) return texture2D(uScene, uv);
  vec2 px = uBlurPx / max(uResolution, vec2(1.0));
  vec4 acc = texture2D(uScene, uv) * 0.25;
  acc += texture2D(uScene, uv + vec2(px.x, 0.0)) * 0.125;
  acc += texture2D(uScene, uv - vec2(px.x, 0.0)) * 0.125;
  acc += texture2D(uScene, uv + vec2(0.0, px.y)) * 0.125;
  acc += texture2D(uScene, uv - vec2(0.0, px.y)) * 0.125;
  acc += texture2D(uScene, uv + px * 0.7) * 0.0625;
  acc += texture2D(uScene, uv - px * 0.7) * 0.0625;
  acc += texture2D(uScene, uv + vec2(px.x, -px.y) * 0.7) * 0.0625;
  acc += texture2D(uScene, uv + vec2(-px.x, px.y) * 0.7) * 0.0625;
  return acc;
}

vec3 applyGrade(vec3 c) {
  // WhiteBalance (CAT02 LMS)
  c = applyWhiteBalance(c, uLmsCoeffs);

  // Contrast (ARRI LogC)
  if (abs(uContrast) > 0.01) {
    c = applyContrastLogC(c, uContrast);
  }

  // ColorFilter (sRGB-decoded to linear before upload)
  c = max(c * uColorFilter, vec3(0.0));

  // SplitToning
  if (uUseSplitToning > 0.5) {
    c = applySplitToning(c, uSplitShadows, uSplitHighlights, uSplitBalance);
  }

  // LiftGammaGain
  if (uUseLgg > 0.5) {
    c = applyLiftGammaGain(c, uLift, uInvGamma, uGain);
  }

  // HSV HueShift + Rec.709 Saturation + Grayscale
  c = applyHueShift(c, uHueShift);
  float luma = luminance(c);
  float satFactor = max(0.0, 1.0 + uSaturation * 0.01);
  c = max(mix(vec3(luma), c, satFactor), vec3(0.0));
  if (uGray > 0.5) {
    c = vec3(luminance(c));
  }
  return max(c, vec3(0.0));
}

vec3 applyTonemap(vec3 c) {
  if (uTonemap == 1) return neutralTonemap(c);
  if (uTonemap == 2) return acesTonemap(c);
  return c;
}

void main() {
  vec4 s = sampleScene(vUv);
  float a = s.a;
  vec3 rgb = a > 0.001 ? clamp(s.rgb / a, 0.0, uHdrScene > 0.5 ? 65504.0 : 16.0) : vec3(0.0);

  vec3 c = uHdrScene > 0.5 ? rgb : srgbToLinear(rgb);
  if (uLdr > 0.5) c = min(c, vec3(1.0));

  // 1. Bloom (added before color grading in Unity URP UberPost)
  if (uBloomIntensity > 0.001) {
    c += texture2D(uBloom, vUv).rgb * uBloomIntensity * uBloomTint;
  }

  // 2. Vignette (linear space, before tonemapping)
  if (uVigIntensity > 0.001) {
    vec2 d = abs(vUv - uVigCenter) * (uVigIntensity * 3.0);
    if (uVigRounded > 0.5 && uResolution.y > 0.0) {
      d.x *= uResolution.x / uResolution.y;
    }
    float vfactor = pow(clamp(1.0 - dot(d, d), 0.0, 1.0), max(uVigSmoothness * 5.0, 0.05));
    c *= mix(srgbToLinear(uVigColor), vec3(1.0), vfactor);
  }

  // 3. PostExposure
  c *= exp2(uExposure);

  // 4. L2D hdrGrading / ldrCamera mode branch
  if (uHdrGrading > 0.5) {
    vec3 lc = clamp(linearToLogC(c), 0.0, 1.0);
    c = applyTonemap(applyGrade(logCToLinear(lc)));
  } else {
    c = clamp(applyTonemap(c), 0.0, 1.0);
    c = applyGrade(c);
  }

  vec3 outRgb = clamp(linearToSrgb(max(c, vec3(0.0))), 0.0, 1.0);
  gl_FragColor = vec4(outRgb * a, a);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('Shader compile failed: ' + log);
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('Program link failed: ' + log);
  }
  return prog;
}

const DOF_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform vec2 uDir;

// Screen-space uniform 15-tap Gaussian approximation (L2D bw shader).
// Convolves vec4 (premultiplied alpha) so transparent edges stay clean.
void main() {
  vec4 c = vec4(0.0);
  float ws = 0.0;
  for (int i = -7; i <= 7; i++) {
    float x = float(i) / 7.0;
    float w = exp(-x * x * 2.0);
    c += texture2D(uTex, vUv + uDir * uTexel * x) * w;
    ws += w;
  }
  gl_FragColor = c / ws;
}
`;

const VERT_ES3_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const COMPOSITE_CURVES_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uCurves;
uniform float uHdrScene;
uniform float uHdrGrading;
uniform float uLdr;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uHueShift;
uniform vec3 uColorFilter;
uniform vec3 uLmsCoeffs;
uniform int uTonemap;
uniform float uBloomIntensity;
uniform vec3 uBloomTint;
uniform vec3 uVigColor;
uniform float uVigIntensity;
uniform float uVigSmoothness;
uniform float uVigRounded;
uniform vec2 uVigCenter;
uniform float uUseSplitToning;
uniform vec3 uSplitShadows;
uniform vec3 uSplitHighlights;
uniform float uSplitBalance;
uniform float uUseLgg;
uniform vec3 uLift;
uniform vec3 uInvGamma;
uniform vec3 uGain;
uniform float uGray;

const vec3 LUMA_REC709 = vec3(0.2126729, 0.7151522, 0.0721750);
const float LOGC_CUT = 0.011361;
const float LOGC_A = 5.555556;
const float LOGC_B = 0.047996;
const float LOGC_C = 0.244161;
const float LOGC_D = 0.386036;
const float LOGC_E = 5.301883;
const float LOGC_F = 0.092819;
const float MIDGRAY_LOGC = 0.4135884;

vec3 srgbToLinear(vec3 c) {
  vec3 cc = max(c, vec3(0.0));
  vec3 lo = cc / 12.92;
  vec3 hi = pow(max((cc + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(hi, lo, step(cc, vec3(0.04045)));
}
vec3 linearToSrgb(vec3 c) {
  vec3 cc = max(c, vec3(0.0));
  vec3 lo = cc * 12.92;
  vec3 hi = 1.055 * pow(cc, vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, step(cc, vec3(0.0031308)));
}
float luminance(vec3 c) { return dot(c, LUMA_REC709); }
vec3 linearToLogC(vec3 x) {
  vec3 cx = max(x, vec3(0.0));
  vec3 lo = LOGC_E * cx + LOGC_F;
  vec3 hi = LOGC_C * log(max(LOGC_A * cx + LOGC_B, vec3(1e-6))) / log(10.0) + LOGC_D;
  return mix(lo, hi, step(vec3(LOGC_CUT), cx));
}
vec3 logCToLinear(vec3 x) {
  vec3 lo = (x - LOGC_F) / LOGC_E;
  vec3 hi = (pow(vec3(10.0), (x - LOGC_D) / LOGC_C) - LOGC_B) / LOGC_A;
  return mix(lo, hi, step(vec3(LOGC_E * LOGC_CUT + LOGC_F), x));
}
vec3 applyWhiteBalance(vec3 c, vec3 coeffs) {
  mat3 toLMS = mat3(
    0.390405, 0.0708416, 0.0231082,
    0.549941, 0.963172,  0.128021,
    0.00892632, 0.00135775, 0.936245
  );
  mat3 fromLMS = mat3(
    2.85847,  -0.210182, -0.0418120,
    -1.62879,  1.15820,  -0.118169,
    -0.0248910, 0.000324281, 1.06867
  );
  return fromLMS * ((toLMS * c) * coeffs);
}
vec3 softLight(vec3 a, vec3 b) {
  vec3 lo = 2.0 * a * b + a * a * (1.0 - 2.0 * b);
  vec3 hi = 2.0 * a * (1.0 - b) + sqrt(max(a, vec3(0.0))) * (2.0 * b - 1.0);
  return mix(hi, lo, step(b, vec3(0.5)));
}
vec3 applySplitToning(vec3 c, vec3 shadows, vec3 highlights, float balance) {
  vec3 col = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  float t = clamp(luminance(clamp(col, 0.0, 1.0)) + balance * 0.01, 0.0, 1.0);
  col = softLight(col, mix(vec3(0.5), shadows, 1.0 - t));
  col = softLight(col, mix(vec3(0.5), highlights, t));
  return pow(max(col, vec3(0.0)), vec3(2.2));
}
vec3 rgbToHsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-4;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
// Manual linear interpolation over 128x8 R32F curve texture (avoids 1/128 banding).
float evalCurve(int row, float u) {
  float x = clamp(u * 128.0 - 0.5, 0.0, 127.0);
  float x0 = floor(x);
  float a = texelFetch(uCurves, ivec2(int(x0), row), 0).r;
  float b = texelFetch(uCurves, ivec2(min(int(x0) + 1, 127), row), 0).r;
  return clamp(mix(a, b, x - x0), 0.0, 1.0);
}
vec3 neutralTonemap(vec3 x) {
  const float a = 0.2, b = 0.29, cc = 0.24, d = 0.272, e = 0.02, f = 0.3, w = 5.3;
  float ws = 1.0 / (((w * (a * w + cc * b) + d * e) / (w * (a * w + b) + d * f)) - e / f);
  x *= ws;
  x = ((x * (a * x + cc * b) + d * e) / (x * (a * x + b) + d * f)) - e / f;
  return max(x * ws, vec3(0.0));
}
vec3 acesTonemap(vec3 x) {
  x *= 0.6;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 applyTonemap(vec3 c) {
  if (uTonemap == 1) return neutralTonemap(c);
  if (uTonemap == 2) return acesTonemap(c);
  return c;
}
vec3 applyGrade(vec3 c) {
  c = applyWhiteBalance(c, uLmsCoeffs);
  if (abs(uContrast) > 0.01) {
    float cFac = 1.0 + uContrast * 0.01;
    c = max(logCToLinear((linearToLogC(c) - MIDGRAY_LOGC) * cFac + MIDGRAY_LOGC), vec3(0.0));
  }
  c = max(c * uColorFilter, vec3(0.0));
  if (uUseSplitToning > 0.5) c = applySplitToning(c, uSplitShadows, uSplitHighlights, uSplitBalance);
  if (uUseLgg > 0.5) {
    vec3 v = c * uGain + uLift;
    c = max(sign(v) * pow(max(abs(v), vec3(1e-6)), uInvGamma), vec3(0.0));
  }
  vec3 hsv = rgbToHsv(c);
  float satMult = evalCurve(5, hsv.x) * 2.0 * evalCurve(6, hsv.y) * 2.0 * evalCurve(7, luminance(c)) * 2.0;
  float h = hsv.x + (uHueShift / 360.0);
  h += evalCurve(4, h) - 0.5;
  hsv.x = h < 0.0 ? h + 1.0 : (h > 1.0 ? h - 1.0 : h);
  c = hsv2rgb(hsv);
  float l = luminance(c);
  float satFactor = max(0.0, 1.0 + uSaturation * 0.01) * satMult;
  c = max(mix(vec3(l), c, satFactor), vec3(0.0));
  if (uHdrGrading > 0.5) c = c / (max(c.r, max(c.g, c.b)) + 1.0);
  const float halfPx = (1.0 / 128.0) * 0.5;
  c += halfPx;
  c = vec3(evalCurve(0, c.r), evalCurve(0, c.g), evalCurve(0, c.b));
  c += halfPx;
  c = vec3(evalCurve(1, c.r), evalCurve(2, c.g), evalCurve(3, c.b));
  if (uHdrGrading > 0.5) c = c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4);
  if (uGray > 0.5) c = vec3(luminance(c));
  return max(c, vec3(0.0));
}
void main() {
  vec4 s = texture(uScene, vUv);
  float a = s.a;
  vec3 rgb = a > 0.001 ? clamp(s.rgb / a, 0.0, uHdrScene > 0.5 ? 65504.0 : 16.0) : vec3(0.0);
  vec3 c = uHdrScene > 0.5 ? rgb : srgbToLinear(rgb);
  if (uLdr > 0.5) c = min(c, vec3(1.0));
  if (uBloomIntensity > 0.001) c += texture(uBloom, vUv).rgb * uBloomIntensity * uBloomTint;
  if (uVigIntensity > 0.001) {
    vec2 d = abs(vUv - uVigCenter) * (uVigIntensity * 3.0);
    if (uVigRounded > 0.5 && uResolution.y > 0.0) d.x *= uResolution.x / uResolution.y;
    float vf = pow(clamp(1.0 - dot(d, d), 0.0, 1.0), max(uVigSmoothness * 5.0, 0.05));
    c *= mix(srgbToLinear(uVigColor), vec3(1.0), vf);
  }
  c *= exp2(uExposure);
  if (uHdrGrading > 0.5) {
    vec3 lc = clamp(linearToLogC(c), 0.0, 1.0);
    c = applyTonemap(applyGrade(logCToLinear(lc)));
  } else {
    c = clamp(applyTonemap(c), 0.0, 1.0);
    c = applyGrade(c);
  }
  vec3 outRgb = clamp(linearToSrgb(max(c, vec3(0.0))), 0.0, 1.0);
  fragColor = vec4(outRgb * a, a);
}
`;

const MAX_BLOOM_LEVELS = 6;

export class WebglPostProcessor {
  constructor(gl, options = {}) {
    this.gl = gl;
    this.ready = false;
    this.isHdr = false;
    this.linearScene = false;
    this.wantLinearScene = Boolean(options && options.linearScene);
    this.hdrGrading = options?.hdrGrading !== undefined ? Boolean(options.hdrGrading) : true;
    this.ldrCamera = Boolean(options && options.ldrCamera);
    this.width = 0;
    this.height = 0;
    this.mipW = [];
    this.mipH = [];
    this.activePass = false;
    try {
      this._init();
      const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      this.linearScene = Boolean(this.wantLinearScene && this.isHdr && isWebGL2);
      this.ready = true;
    } catch (err) {
      console.warn('[ArtHub WebGL Post] init skipped:', err);
      this.ready = false;
    }
  }

  _probeHdrFormat() {
    const gl = this.gl;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    let candidate = null;
    if (isWebGL2) {
      if (gl.getExtension('EXT_color_buffer_float')) {
        candidate = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      }
    } else {
      const extHalf = gl.getExtension('OES_texture_half_float');
      const extLin = gl.getExtension('OES_texture_half_float_linear');
      gl.getExtension('EXT_color_buffer_half_float');
      if (extHalf && extLin) {
        candidate = { internalFormat: gl.RGBA, format: gl.RGBA, type: extHalf.HALF_FLOAT_OES };
      }
    }

    if (candidate) {
      const fbo = gl.createFramebuffer();
      const tex = this._makeTexture();
      try {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, candidate.internalFormat, 4, 4, 0, candidate.format, candidate.type, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          this.isHdr = true;
          this.fboFormat = candidate;
          return;
        }
      } catch {
        // Fallback to RGBA8 below
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
      }
    }

    this.isHdr = false;
    this.fboFormat = { internalFormat: gl.RGBA, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
  }

  _init() {
    const gl = this.gl;
    this._probeHdrFormat();

    this.progPrefilter = linkProgram(gl, VERT_SRC, BLOOM_PREFILTER_FRAG);
    this.progBlur = linkProgram(gl, VERT_SRC, BLUR_FRAG);
    this.progBlurH9 = linkProgram(gl, VERT_SRC, BLUR_H9_FRAG);
    this.progUpsample = linkProgram(gl, VERT_SRC, BLOOM_UPSAMPLE_FRAG);
    this.progDof = linkProgram(gl, VERT_SRC, DOF_FRAG);
    this.progComposite = linkProgram(gl, VERT_SRC, COMPOSITE_FRAG);

    this.progCompositeCurves = null;
    this.curvesTex = null;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    if (isWebGL2) {
      try {
        this.progCompositeCurves = linkProgram(gl, VERT_ES3_SRC, COMPOSITE_CURVES_FRAG);
        this.curvesTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.curvesTex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, CURVE_SIZE, CURVE_NAMES.length);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
      } catch (err) {
        console.warn('[ArtHub WebGL Post] ColorCurves ES3 init skipped:', err);
        this.progCompositeCurves = null;
        if (this.curvesTex) { try { gl.deleteTexture(this.curvesTex); } catch {} this.curvesTex = null; }
      }
    }

    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.sceneFbo = gl.createFramebuffer();
    this.sceneTex = this._makeTexture();
    this.dofFbo = [gl.createFramebuffer(), gl.createFramebuffer()];
    this.dofTex = [this._makeTexture(), this._makeTexture()];

    this.mipDownFbo = [];
    this.mipDownTex = [];
    this.mipTempFbo = [];
    this.mipTempTex = [];
    this.mipUpFbo = [];
    this.mipUpTex = [];
    for (let i = 0; i < MAX_BLOOM_LEVELS; i++) {
      this.mipDownFbo.push(gl.createFramebuffer());
      this.mipDownTex.push(this._makeTexture());
      this.mipTempFbo.push(gl.createFramebuffer());
      this.mipTempTex.push(this._makeTexture());
      this.mipUpFbo.push(gl.createFramebuffer());
      this.mipUpTex.push(this._makeTexture());
    }
  }

  _makeTexture() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  _allocFbo(fbo, tex, tw, th, fmt) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt.internalFormat, tw, th, 0, fmt.format, fmt.type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }

  _ensureSize(w, h) {
    const gl = this.gl;
    if (w < 1 || h < 1) return false;
    if (this.width === w && this.height === h) return true;
    this.width = w;
    this.height = h;

    // Scene texture uses RGBA16F when linearScene is active (WebGL2 + EXT_color_buffer_float);
    // falls back to RGBA8 otherwise. Always keeps alpha channel (never R11F_G11F_B10F).
    const rgba8 = { internalFormat: gl.RGBA, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    const sceneFmt = this.linearScene ? this.fboFormat : rgba8;
    this._allocFbo(this.sceneFbo, this.sceneTex, w, h, sceneFmt);
    this._allocFbo(this.dofFbo[0], this.dofTex[0], w, h, sceneFmt);
    this._allocFbo(this.dofFbo[1], this.dofTex[1], w, h, sceneFmt);

    let mw = Math.max(2, Math.round(w / 2));
    let mh = Math.max(2, Math.round(h / 2));
    this.mipW = [];
    this.mipH = [];
    for (let i = 0; i < MAX_BLOOM_LEVELS; i++) {
      this.mipW.push(mw);
      this.mipH.push(mh);
      this._allocFbo(this.mipDownFbo[i], this.mipDownTex[i], mw, mh, this.fboFormat);
      this._allocFbo(this.mipTempFbo[i], this.mipTempTex[i], mw, mh, this.fboFormat);
      this._allocFbo(this.mipUpFbo[i], this.mipUpTex[i], mw, mh, this.fboFormat);
      mw = Math.max(2, Math.round(mw / 2));
      mh = Math.max(2, Math.round(mh / 2));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  begin(w, h, params, clearColor = null) {
    this.activePass = false;
    if (!this.ready || !params?.active) return false;
    if (!this._ensureSize(w, h)) return false;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    gl.viewport(0, 0, w, h);
    if (clearColor) {
      if (this.linearScene) {
        gl.clearColor(srgbToLinear(clearColor[0]), srgbToLinear(clearColor[1]), srgbToLinear(clearColor[2]), 1);
      } else {
        gl.clearColor(clearColor[0], clearColor[1], clearColor[2], 1);
      }
    } else gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.activePass = true;
    return true;
  }

  _drawQuad(prog) {
    const gl = this.gl;
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(loc);
  }

  _blurPass(srcTex, dstFbo, dw, dh, dirX, dirY) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
    gl.viewport(0, 0, dw, dh);
    gl.useProgram(this.progBlur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.uniform1i(gl.getUniformLocation(this.progBlur, 'uTex'), 0);
    gl.uniform2f(gl.getUniformLocation(this.progBlur, 'uDir'), dirX, dirY);
    this._drawQuad(this.progBlur);
  }

  end(params, w, h) {
    if (!this.activePass) return;
    this.activePass = false;
    const gl = this.gl;

    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
    const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
    if (prevBlend) gl.disable(gl.BLEND);
    if (prevScissor) gl.disable(gl.SCISSOR_TEST);
    if (prevDepth) gl.disable(gl.DEPTH_TEST);

    // Step 0: Optional DepthOfField screen-space uniform Gaussian blur (before Bloom)
    let activeSceneTex = this.sceneTex;
    const dofRadiusPx = (Number(params.dofScale) || 0) * h;
    if (dofRadiusPx > 0.5 && this.progDof) {
      const tx = 1.0 / Math.max(1, w);
      const ty = 1.0 / Math.max(1, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.dofFbo[0]);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.progDof);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
      gl.uniform1i(gl.getUniformLocation(this.progDof, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progDof, 'uTexel'), tx, ty);
      gl.uniform2f(gl.getUniformLocation(this.progDof, 'uDir'), dofRadiusPx, 0);
      this._drawQuad(this.progDof);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.dofFbo[1]);
      gl.viewport(0, 0, w, h);
      gl.bindTexture(gl.TEXTURE_2D, this.dofTex[0]);
      gl.uniform2f(gl.getUniformLocation(this.progDof, 'uDir'), 0, dofRadiusPx);
      this._drawQuad(this.progDof);
      activeSceneTex = this.dofTex[1];
    }

    let finalBloomTex = this.mipUpTex[0];
    if (params.bloomIntensity > 0.001) {
      const q = (params.bloomDownscale === 1) ? 2 : 1;
      const baseW = Math.max(1, w >> q);
      const baseH = Math.max(1, h >> q);
      const skip = clamp(Math.round(params.bloomSkipIterations ?? URP_DEFAULTS.bloomSkipIterations), 0, MAX_BLOOM_LEVELS);
      const maxIter = clamp(Math.round(params.bloomMaxIterations || 4), 1, MAX_BLOOM_LEVELS);
      const levels = clamp(Math.floor(Math.log2(Math.max(baseW, baseH)) - 1) - skip, 1, maxIter);
      const scatter = 0.05 + 0.9 * clamp(params.bloomScatter ?? 0.7, 0.0, 1.0);
      const bloomClamp = Math.max(0, Number(params.bloomClamp ?? URP_DEFAULTS.bloomClamp));

      // Step 1: Prefilter sceneTex -> mipDown[0] (L2D does not blur down[0])
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.mipDownFbo[0]);
      gl.viewport(0, 0, this.mipW[0], this.mipH[0]);
      gl.useProgram(this.progPrefilter);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, activeSceneTex);
      gl.uniform1i(gl.getUniformLocation(this.progPrefilter, 'uTex'), 0);
      gl.uniform1f(gl.getUniformLocation(this.progPrefilter, 'uThreshold'), params.bloomThreshold);
      gl.uniform1f(gl.getUniformLocation(this.progPrefilter, 'uBloomClamp'), bloomClamp);
      gl.uniform1f(gl.getUniformLocation(this.progPrefilter, 'uHdrScene'), this.linearScene ? 1.0 : 0.0);
      gl.uniform1f(gl.getUniformLocation(this.progPrefilter, 'uLdr'), (params.ldrCamera ?? this.ldrCamera) ? 1.0 : 0.0);
      this._drawQuad(this.progPrefilter);

      // Step 2: L2D Bloom pyramid downsample (H 9-tap -> V 5-tap)
      for (let i = 1; i < levels; i++) {
        const pw = this.mipW[i - 1], ph = this.mipH[i - 1];
        const cw = this.mipW[i], ch = this.mipH[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.mipTempFbo[i]);
        gl.viewport(0, 0, cw, ch);
        gl.useProgram(this.progBlurH9);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.mipDownTex[i - 1]);
        gl.uniform1i(gl.getUniformLocation(this.progBlurH9, 'uTex'), 0);
        gl.uniform1f(gl.getUniformLocation(this.progBlurH9, 'uTexelX'), 1.0 / pw);
        this._drawQuad(this.progBlurH9);

        this._blurPass(this.mipTempTex[i], this.mipDownFbo[i], cw, ch, 0, 1.0 / ph);
      }

      // Step 3: Progressive upsample back to level 0
      if (levels === 1) {
        finalBloomTex = this.mipDownTex[0];
      } else {
        let lowTex = this.mipDownTex[levels - 1];
        for (let i = levels - 2; i >= 0; i--) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.mipUpFbo[i]);
          gl.viewport(0, 0, this.mipW[i], this.mipH[i]);
          gl.useProgram(this.progUpsample);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.mipDownTex[i]);
          gl.uniform1i(gl.getUniformLocation(this.progUpsample, 'uHighTex'), 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, lowTex);
          gl.uniform1i(gl.getUniformLocation(this.progUpsample, 'uLowTex'), 1);
          gl.uniform1f(gl.getUniformLocation(this.progUpsample, 'uScatter'), scatter);
          this._drawQuad(this.progUpsample);
          lowTex = this.mipUpTex[i];
        }
        finalBloomTex = this.mipUpTex[0];
      }
    }

    // Step 4: Final composite pass to default framebuffer
    const useCurvesProg = Boolean(params.useCurves && params.curves && this.progCompositeCurves && this.curvesTex);
    const compProg = useCurvesProg ? this.progCompositeCurves : this.progComposite;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(compProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, activeSceneTex);
    gl.uniform1i(gl.getUniformLocation(compProg, 'uScene'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, finalBloomTex);
    gl.uniform1i(gl.getUniformLocation(compProg, 'uBloom'), 1);
    if (useCurvesProg) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.curvesTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CURVE_SIZE, CURVE_NAMES.length, gl.RED, gl.FLOAT, params.curves);
      gl.uniform1i(gl.getUniformLocation(compProg, 'uCurves'), 2);
    }
    gl.uniform1f(gl.getUniformLocation(compProg, 'uHdrScene'), this.linearScene ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(compProg, 'uHdrGrading'), (params.hdrGrading ?? this.hdrGrading) ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(compProg, 'uLdr'), (params.ldrCamera ?? this.ldrCamera) ? 1.0 : 0.0);

    const u = (name) => gl.getUniformLocation(compProg, name);
    const lmsCoeffs = colorBalanceToLMS(params.temperature, params.tint);
    const normBloomTint = normalizeBloomTint(params.bloomTint);
    const lgg = normalizeLiftGammaGain(params.lift, params.gamma, params.gain);

    gl.uniform2f(u('uResolution'), w, h);
    gl.uniform1f(u('uExposure'), params.postExposure);
    gl.uniform1f(u('uContrast'), params.contrast);
    gl.uniform1f(u('uSaturation'), params.saturation);
    gl.uniform1f(u('uHueShift'), params.hueShift);
    const colorFilterLinear = (params.colorFilter || [1, 1, 1]).map(srgbToLinear);
    gl.uniform3fv(u('uColorFilter'), colorFilterLinear);
    gl.uniform3fv(u('uLmsCoeffs'), lmsCoeffs);
    gl.uniform1i(u('uTonemap'), params.tonemappingMode);
    gl.uniform1f(u('uBloomIntensity'), params.bloomIntensity);
    gl.uniform3fv(u('uBloomTint'), normBloomTint);
    gl.uniform3fv(u('uVigColor'), params.vignetteColor);
    gl.uniform1f(u('uVigIntensity'), params.vignetteIntensity);
    gl.uniform1f(u('uVigSmoothness'), params.vignetteSmoothness);
    gl.uniform1f(u('uVigRounded'), params.vignetteRounded ? 1.0 : 0.0);
    gl.uniform2fv(u('uVigCenter'), params.vignetteCenter);
    gl.uniform1f(u('uUseSplitToning'), params.useSplitToning ? 1.0 : 0.0);
    gl.uniform3fv(u('uSplitShadows'), params.splitShadows);
    gl.uniform3fv(u('uSplitHighlights'), params.splitHighlights);
    gl.uniform1f(u('uSplitBalance'), params.splitBalance);
    gl.uniform1f(u('uUseLgg'), params.useLgg ? 1.0 : 0.0);
    gl.uniform3fv(u('uLift'), lgg.lift);
    gl.uniform3fv(u('uInvGamma'), lgg.invGamma);
    gl.uniform3fv(u('uGain'), lgg.gain);
    if (!useCurvesProg) gl.uniform1f(u('uBlurPx'), params.blurPx);
    gl.uniform1f(u('uGray'), params.gray ? 1.0 : 0.0);

    this._drawQuad(compProg);

    // Restore GL state for spine-webgl
    gl.activeTexture(gl.TEXTURE0);
    if (prevBlend) gl.enable(gl.BLEND);
    if (prevScissor) gl.enable(gl.SCISSOR_TEST);
    if (prevDepth) gl.enable(gl.DEPTH_TEST);
  }
}

if (typeof window !== 'undefined') {
  window.ArtHubWebglPost = {
    URP_DEFAULTS,
    resolveUrpVolumes,
    composePostParams,
    WebglPostProcessor,
    srgbToLinear,
    srgbToLinearHdr,
    linearToSrgb,
    colorBalanceToLMS,
    normalizeBloomTint,
    normalizeLiftGammaGain,
    bakeCurve,
    computeDofScale,
  };
}
