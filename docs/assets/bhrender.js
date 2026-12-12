// bhrender.js: a live WebGPU ray tracer for the chapter C lessons.
// One compute shader traces a light ray per pixel around a Schwarzschild black hole (rs = 1), with the stages of
// chapter C switched by parameters: straight rays, Stormer-Verlet, RK4 with adaptive steps, the early exit,
// a thin, a volumetric and a billowing accretion disk, a planet, HDR output, tone mapping and bloom.
// Everything it draws is procedural: the sky, the disk texture, the noise and the planet.
//
// Usage: var r = new BHRender(hostDiv, { aspect: 16 / 9, params: { ... }, camera: { ... } });
//        r.set({ diskMode: 2 });  r.onStats(fn);  r.animate(fn);

var BH = { state: 'init', device: null, format: null, waiting: [], pipes: null, diskTex: null, noiseTex: null, noiseMean: 0.5, dummy3d: null, instances: [] };

// Parameter block, in the order of the WGSL struct (64 floats).
var BH_FIELDS = [
  'camX', 'camY', 'camZ', 'fovTan',
  'rightX', 'rightY', 'rightZ', 'aspect',
  'upX', 'upY', 'upZ', 'time',
  'fwdX', 'fwdY', 'fwdZ', 'integrator',
  'resX', 'resY', 'view', 'maxSteps',
  'stepMin', 'stepMax', 'stepFar', 'escapeR',
  'verletStep', 'earlyExit', 'diskMode', 'staticCam',
  'diskIn', 'diskOut', 'halfIn', 'halfOut',
  'extinction', 'diskStepScale', 'diskStepMin', 'diskStepMax',
  'jitter', 'opaqueT', 'frameCutoff', 'emission',
  'falloff', 'texContrast', 'rotation', 'outerFade',
  'billowAmp', 'billowSharp', 'billowTilesAround', 'billowTileHeight',
  'planetX', 'planetY', 'planetZ', 'planetR',
  'planetOn', 'skyGrid', 'layerTwist', 'layerDrift',
  'billowDetail', 'billowMean', 'skyStars', 'horizonBall',
  'heatMax', 'captureTest', 'secondSpeed', 'farR',
  'markExhausted', 'exitRadius', 'spin', 'kerrSign'
];

function bhDefaults() {
  return {
    fovTan: Math.tan(Math.PI / 6), aspect: 16 / 9, time: 0,
    integrator: 2, view: 0, maxSteps: 500,
    stepMin: 0.02, stepMax: 0.5, stepFar: 3, escapeR: 50, farR: 15,
    verletStep: 0.1, earlyExit: 0, diskMode: 0, staticCam: 0,
    diskIn: 2, diskOut: 10, halfIn: 0.05, halfOut: 0.18,
    extinction: 100, diskStepScale: 0.1, diskStepMin: 0.008, diskStepMax: 0.02,
    jitter: 1, opaqueT: 1e-4, frameCutoff: 1e-4, emission: 8,
    falloff: 3, texContrast: 2, rotation: 0, outerFade: 0.25,
    billowAmp: 1.6, billowSharp: 4, billowTilesAround: 6, billowTileHeight: 1.7,
    planetX: 0, planetY: 0.308, planetZ: 8.88, planetR: 0.1,
    planetOn: 0, skyGrid: 0, layerTwist: 0, layerDrift: 0,
    billowDetail: 0.35, billowMean: 0.5, skyStars: 1, horizonBall: 0,
    heatMax: 200, captureTest: 1, secondSpeed: 0.85, markExhausted: 0, exitRadius: 0, spin: 0, kerrSign: 1,
    exposure: 1, tonemap: 3, bloom: 0, bloomThreshold: 1, showRing: 0
  };
}

// ------------------------------------------------------------------ WGSL

var BH_TRACE_WGSL = [
  'struct Params {',
  '  camPos: vec3f, fovTan: f32,',
  '  camRight: vec3f, aspect: f32,',
  '  camUp: vec3f, time: f32,',
  '  camFwd: vec3f, integrator: f32,',
  '  res: vec2f, view: f32, maxSteps: f32,',
  '  stepMin: f32, stepMax: f32, stepFar: f32, escapeR: f32,',
  '  verletStep: f32, earlyExit: f32, diskMode: f32, staticCam: f32,',
  '  diskIn: f32, diskOut: f32, halfIn: f32, halfOut: f32,',
  '  extinction: f32, diskStepScale: f32, diskStepMin: f32, diskStepMax: f32,',
  '  jitter: f32, opaqueT: f32, frameCutoff: f32, emission: f32,',
  '  falloff: f32, texContrast: f32, rotation: f32, outerFade: f32,',
  '  billowAmp: f32, billowSharp: f32, billowTilesAround: f32, billowTileHeight: f32,',
  '  planetPos: vec3f, planetR: f32,',
  '  planetOn: f32, skyGrid: f32, layerTwist: f32, layerDrift: f32,',
  '  billowDetail: f32, billowMean: f32, skyStars: f32, horizonBall: f32,',
  '  heatMax: f32, captureTest: f32, secondSpeed: f32, farR: f32,',
  '  markExhausted: f32, exitRadius: f32, spin: f32, kerrSign: f32,',
  '};',
  '',
  '@group(0) @binding(0) var<uniform> P: Params;',
  '@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;',
  '@group(0) @binding(2) var<storage, read_write> stats: array<atomic<u32>, 12>;',
  '@group(0) @binding(3) var diskTex: texture_2d<f32>;',
  '@group(0) @binding(4) var noiseTex: texture_3d<f32>;',
  '@group(0) @binding(5) var samp: sampler;',
  '',
  'const PI = 3.14159265;',
  '',
  'fn hash13(p3in: vec3f) -> f32 {',
  '  var p3 = fract(p3in * 0.1031);',
  '  p3 += dot(p3, p3.zyx + 31.32);',
  '  return fract((p3.x + p3.y) * p3.z);',
  '}',
  '',
  'fn hash33(p3in: vec3f) -> vec3f {',
  '  var p3 = fract(p3in * vec3f(0.1031, 0.1030, 0.0973));',
  '  p3 += dot(p3, p3.yxz + 33.33);',
  '  return fract((p3.xxy + p3.yxx) * p3.zyx);',
  '}',
  '',
  'fn valueNoise3(p: vec3f) -> f32 {',
  '  let i = floor(p);',
  '  let f = fract(p);',
  '  let u = f * f * (3.0 - 2.0 * f);',
  '  let a = mix(mix(hash13(i), hash13(i + vec3f(1.0, 0.0, 0.0)), u.x), mix(hash13(i + vec3f(0.0, 1.0, 0.0)), hash13(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y);',
  '  let b = mix(mix(hash13(i + vec3f(0.0, 0.0, 1.0)), hash13(i + vec3f(1.0, 0.0, 1.0)), u.x), mix(hash13(i + vec3f(0.0, 1.0, 1.0)), hash13(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y);',
  '  return mix(a, b, u.z);',
  '}',
  '',
  'fn fbm3(pin: vec3f) -> f32 {',
  '  var p = pin;',
  '  var s = 0.0;',
  '  var a = 0.5;',
  '  for (var i = 0; i < 4; i++) {',
  '    s += a * valueNoise3(p);',
  '    p = p * 2.03 + vec3f(1.7, 9.2, 3.4);',
  '    a *= 0.5;',
  '  }',
  '  return s;',
  '}',
  '',
  // stars on a cube grid, plus a faint nebula and an optional latitude-longitude grid
  'fn stars(d: vec3f) -> vec3f {',
  '  let a = abs(d);',
  '  var uv: vec2f;',
  '  var face: f32;',
  '  if (a.x >= a.y && a.x >= a.z) {',
  '    uv = d.yz / a.x; face = select(1.0, 0.0, d.x > 0.0);',
  '  } else if (a.y >= a.z) {',
  '    uv = d.xz / a.y; face = select(3.0, 2.0, d.y > 0.0);',
  '  } else {',
  '    uv = d.xy / a.z; face = select(5.0, 4.0, d.z > 0.0);',
  '  }',
  '  let n = 150.0;',
  '  let g = uv * n;',
  '  let cell = floor(g);',
  '  var c = vec3f(0.0);',
  '  for (var j = -1; j <= 1; j++) {',
  '    for (var i = -1; i <= 1; i++) {',
  '      let cc = cell + vec2f(f32(i), f32(j));',
  '      let h = hash33(vec3f(cc, face * 17.0 + 3.0));',
  '      if (h.z < 0.16) {',
  '        let sp = cc + 0.2 + 0.6 * h.xy;',
  '        let dist = length(g - sp);',
  '        let bright = pow(fract(h.z * 13.7 + h.x), 7.0) * 9.0 + 0.15;',
  '        let tint = mix(vec3f(1.0, 0.78, 0.6), vec3f(0.7, 0.82, 1.0), fract(h.y * 7.3));',
  '        c += tint * bright * exp(-dist * dist / 0.05);',
  '      }',
  '    }',
  '  }',
  '  return c;',
  '}',
  '',
  'fn sky(d: vec3f) -> vec3f {',
  '  var c = vec3f(0.0);',
  '  if (P.skyStars > 0.5) {',
  '    let n1 = fbm3(d * 2.1 + vec3f(3.0, 1.0, 7.0));',
  '    let n2 = fbm3(d * 4.3 + vec3f(11.0, 5.0, 2.0));',
  '    let neb = smoothstep(0.45, 0.85, n1);',
  '    c += neb * mix(vec3f(0.10, 0.04, 0.09), vec3f(0.03, 0.06, 0.12), n2) * 1.6;',
  '    c += vec3f(0.006, 0.007, 0.010);',
  '    c += stars(d);',
  '  }',
  '  if (P.skyGrid > 0.5) {',
  '    let lat = asin(clamp(d.y, -1.0, 1.0)) * 180.0 / PI;',
  '    let lon = atan2(d.z, d.x) * 180.0 / PI;',
  '    let w = 0.22;',
  '    let dl = abs(fract(lat / 15.0 + 0.5) - 0.5) * 15.0;',
  '    let dn = abs(fract(lon / 15.0 + 0.5) - 0.5) * 15.0 * cos(lat * PI / 180.0);',
  '    let gl = 1.0 - smoothstep(0.0, w, dl);',
  '    let gn = 1.0 - smoothstep(0.0, w, dn);',
  '    let eq = 1.0 - smoothstep(0.0, w * 1.6, abs(lat));',
  '    c += vec3f(0.25, 0.5, 1.0) * gl * 0.9 + vec3f(0.3, 0.9, 0.45) * gn * 0.9 + vec3f(1.0, 0.85, 0.3) * eq;',
  '    let checker = (floor(lat / 15.0) + floor(lon / 15.0)) % 2.0;',
  '    c += vec3f(0.035) * abs(checker);',
  '  }',
  '  return c;',
  '}',
  '',
  'fn accel(p: vec3f, h2: f32) -> vec3f {',
  '  let r2 = dot(p, p);',
  '  return p * (-1.5 * h2 / (r2 * r2 * sqrt(r2)));',
  '}',
  '',
  'fn stepSize(p: vec3f, v: vec3f) -> f32 {',
  '  let r = length(p);',
  '  if (r > P.farR) {',
  '    return P.stepFar;',
  '  }',
  '  let b = length(cross(p, v));',
  '  var rEff = max(r, b);',
  '  if (P.diskMode > 0.5 && r < P.diskOut) {',
  '    rEff = min(rEff, 1.5 * r);',
  '  }',
  '  let t = clamp((rEff - 1.5) / (P.diskOut - 1.5), 0.0, 1.0);',
  '  return mix(P.stepMin, P.stepMax, t);',
  '}',
  '',
  'fn captureTest(p: vec3f, v: vec3f) -> bool {',
  '  let L = cross(p, v);',
  '  let h2 = dot(L, L);',
  '  let r2 = dot(p, p);',
  '  let r3 = r2 * sqrt(r2);',
  '  let below = 4.0 * h2 * r3 < 27.0 * (dot(v, v) * r3 - h2);',
  '  let inward = dot(p, v) < 0.0;',
  '  if (P.captureTest < 0.5 || r2 >= 2.25) {',
  '    return inward && below;',
  '  }',
  '  return inward || !below;',
  '}',
  '',
  'fn diskGradient(t: f32) -> vec4f {',
  '  let s = 1.0 - t * t * (3.0 - 2.0 * t);',
  '  return vec4f(3.5, 3.0 * exp(-2.0 * t), 2.8 * exp(-5.0 * t), (1.0 - exp(-50.0 * t)) * s);',
  '}',
  '',
  'fn diskBrightness(r: f32) -> f32 {',
  '  let x = min(P.diskIn / r, 36.0 / 49.0);',
  '  return pow(x * x * x * (1.0 - sqrt(x)) / 0.0566528, P.falloff);',
  '}',
  '',
  'fn outerFade(v: f32) -> f32 {',
  '  return 1.0 - smoothstep(P.outerFade, 1.0, v);',
  '}',
  '',
  'fn diskLuminance(u: f32, v: f32, height: f32) -> f32 {',
  '  let lu = u + P.layerTwist * height;',
  '  let lv = clamp(v + P.layerDrift * abs(height), 0.0, 1.0);',
  '  let a = textureSampleLevel(diskTex, samp, vec2f(P.rotation + lu, lv), 0.0).r;',
  '  let b = textureSampleLevel(diskTex, samp, vec2f(P.rotation * P.secondSpeed + lu, lv), 0.0).r;',
  '  return 0.5 * (a + b);',
  '}',
  '',
  'fn billowDensity(y: f32, u: f32, v: f32, half: f32) -> f32 {',
  '  let coord = vec3f(u * P.billowTilesAround, v * 3.0, y / P.billowTileHeight);',
  '  var billow = textureSampleLevel(noiseTex, samp, coord, 0.0).r;',
  '  if (P.billowDetail > 0.0) {',
  '    let detail = textureSampleLevel(noiseTex, samp, coord * 5.0 + vec3f(0.37, 0.61, 0.23), 0.0).r;',
  '    billow = mix(billow, detail, P.billowDetail);',
  '  }',
  '  let depth = 1.0 - abs(y) / half + P.billowAmp * (billow - P.billowMean);',
  '  return clamp(depth * P.billowSharp, 0.0, 1.0);',
  '}',
  '',
  'fn diskU(p: vec3f) -> f32 {',
  '  return 0.5 + atan2(p.z, p.x) / (2.0 * PI);',
  '}',
  '',
  'struct March { color: vec3f, T: f32, offset: f32, samples: u32, crossings: u32, firstHit: u32, planetHits: u32, };',
  '',
  'fn thinDisk(a: vec3f, b: vec3f, m: ptr<function, March>) {',
  '  if (a.y * b.y > 0.0 || a.y == b.y) {',
  '    return;',
  '  }',
  '  let t = a.y / (a.y - b.y);',
  '  let hit = mix(a, b, t);',
  '  let r = length(hit.xz);',
  '  if (r < P.diskIn || r > P.diskOut) {',
  '    return;',
  '  }',
  '  let v = (r - P.diskIn) / (P.diskOut - P.diskIn);',
  '  let grad = diskGradient(v);',
  '  let alpha = clamp(grad.a * outerFade(v), 0.0, 1.0);',
  '  let lum = pow(diskLuminance(diskU(hit), v, 0.0), P.texContrast);',
  '  let emission = grad.rgb * diskBrightness(r) * lum * P.emission;',
  '  (*m).color += emission * alpha * (*m).T;',
  '  (*m).T *= 1.0 - alpha;',
  '  (*m).samples += 1u;',
  '  if ((*m).firstHit == 0u && alpha > 0.01) {',
  '    (*m).firstHit = (*m).crossings + 1u;',
  '  }',
  '}',
  '',
  'fn slabHalf() -> f32 {',
  '  if (P.diskMode > 2.5) {',
  '    return P.halfOut * (1.0 + P.billowAmp * (1.0 - P.billowMean));',
  '  }',
  '  return P.halfOut;',
  '}',
  '',
  'fn volumeDisk(a: vec3f, b: vec3f, m: ptr<function, March>) {',
  '  let ra2 = dot(a.xz, a.xz);',
  '  let rb2 = dot(b.xz, b.xz);',
  '  let slab = slabHalf();',
  '  if (max(ra2, rb2) < P.diskIn * P.diskIn || min(ra2, rb2) > P.diskOut * P.diskOut) {',
  '    return;',
  '  }',
  '  if (abs(a.y) > slab && abs(b.y) > slab && a.y * b.y > 0.0) {',
  '    return;',
  '  }',
  '  let seg = b - a;',
  '  let len = length(seg);',
  '  let dir = seg / len;',
  '  var total = (*m).offset;',
  '  var sp = a + dir * total;',
  '  let maxH = slab / P.halfOut;',
  '  loop {',
  '    if (total >= len || (*m).T < P.opaqueT) {',
  '      break;',
  '    }',
  '    let r = length(sp.xz);',
  '    let v = (r - P.diskIn) / (P.diskOut - P.diskIn);',
  '    let half = mix(P.halfIn, P.halfOut, clamp(v, 0.0, 1.0));',
  '    let stepDisk = clamp(P.diskStepScale * half, P.diskStepMin, P.diskStepMax);',
  '    if (abs(sp.y) <= slab && v >= 0.0 && v <= 1.0) {',
  '      let height = sp.y / half;',
  '      if (abs(height) < maxH) {',
  '        (*m).samples += 1u;',
  '        let u = diskU(sp);',
  '        var density: f32;',
  '        if (P.diskMode > 2.5) {',
  '          density = billowDensity(sp.y, P.rotation + u, v, half);',
  '        } else {',
  '          density = clamp((1.0 - abs(height)) * P.billowSharp, 0.0, 1.0);',
  '        }',
  '        if (density > 0.0) {',
  '          let grad = diskGradient(v);',
  '          density *= grad.a * outerFade(v);',
  '          if (density > 0.0) {',
  '            let lum = pow(diskLuminance(u, v, height), P.texContrast);',
  '            let emission = grad.rgb * diskBrightness(r) * lum * P.emission;',
  '            let st = exp(-density * P.extinction * stepDisk);',
  '            if ((*m).firstHit == 0u && density > 0.01) {',
  '              let side = select(0u, 1u, sp.y * a.y < 0.0);',
  '              (*m).firstHit = (*m).crossings + 1u + side;',
  '            }',
  '            (*m).color += emission * (1.0 - st) * (*m).T;',
  '            (*m).T *= st;',
  '          }',
  '        }',
  '      }',
  '    }',
  '    sp += dir * stepDisk;',
  '    total += stepDisk;',
  '  }',
  '  (*m).offset = total - len;',
  '}',
  '',
  '// Fraction along the segment a -> b where it first enters the planet, or -1.',
  'fn planetHit(a: vec3f, b: vec3f) -> f32 {',
  '  let seg = b - a;',
  '  let len = length(seg);',
  '  let c = P.planetPos;',
  '  if (dot(b - c, b - c) > (P.planetR + len) * (P.planetR + len)) {',
  '    return -1.0;',
  '  }',
  '  let d = seg / len;',
  '  let o = a - c;',
  '  let bq = dot(o, d);',
  '  let cq = dot(o, o) - P.planetR * P.planetR;',
  '  let disc = bq * bq - cq;',
  '  if (disc < 0.0) {',
  '    return -1.0;',
  '  }',
  '  let t = -bq - sqrt(disc);',
  '  if (t < 0.0 || t > len) {',
  '    return -1.0;',
  '  }',
  '  return t / len;',
  '}',
  '',
  'fn planetShade(p: vec3f, m: ptr<function, March>) {',
  '  let c = P.planetPos;',
  '  let n = normalize(p - c);',
  '  let lat = asin(clamp(n.y, -1.0, 1.0));',
  '  let lon = atan2(n.z, n.x);',
  '  let q = vec3f(cos(lat) * cos(lon), sin(lat) * 3.0, cos(lat) * sin(lon)) * 2.5;',
  '  let w = fbm3(q + vec3f(0.0, fbm3(q * 2.0) * 2.0, 0.0));',
  '  var albedo = mix(vec3f(0.05, 0.16, 0.30), vec3f(0.20, 0.42, 0.55), smoothstep(0.35, 0.75, w));',
  '  albedo = mix(albedo, vec3f(0.85, 0.88, 0.9), smoothstep(0.82, 0.95, abs(n.y)));',
  '  let light = max(0.0, dot(n, -normalize(c)));',
  '  (*m).color += albedo * vec3f(1.0, 0.55, 0.25) * (light * 2.2 + 0.03) * (*m).T;',
  '  (*m).T = 0.0;',
  '  (*m).planetHits += 1u;',
  '}',
  '',
  '// Everything a straight segment of the ray meets: the planet (which cuts the disk march short), the disk, plane crossings.',
  'fn segment(prev: vec3f, pos: vec3f, m: ptr<function, March>) {',
  '  var segEnd = pos;',
  '  var tp = -1.0;',
  '  if (P.planetOn > 0.5) {',
  '    tp = planetHit(prev, pos);',
  '    if (tp >= 0.0) {',
  '      segEnd = mix(prev, pos, tp);',
  '    }',
  '  }',
  '  if (P.diskMode > 1.5) {',
  '    volumeDisk(prev, segEnd, m);',
  '  } else if (P.diskMode > 0.5) {',
  '    thinDisk(prev, segEnd, m);',
  '  }',
  '  if (tp >= 0.0) {',
  '    planetShade(segEnd, m);',
  '  }',
  '  if (prev.y * pos.y < 0.0) {',
  '    (*m).crossings += 1u;',
  '  }',
  '}',
  '',
  '// Kerr (lessons D9 and D10): Kerr-Schild coordinates with the spin axis along q.z (world y), r_s = 1 so M = 0.5.',
  '// Returns the Boyer-Lindquist r and D = sqrt((|q|^2 - a^2)^2 + 4 a^2 z^2).',
  'fn kerrRD(q: vec3f, a2: f32) -> vec2f {',
  '  let w = dot(q, q) - a2;',
  '  let D = sqrt(w * w + 4.0 * a2 * q.z * q.z);',
  '  return vec2f(sqrt(max(0.5 * (w + D), 0.0)), D);',
  '}',
  '',
  'struct KerrD { dq: vec3f, r: f32, dp: vec3f, f: f32, k: vec3f, pad: f32, };',
  '',
  '// Hamilton\'s equations for H = 1/2 (|p|^2 - 1 - f s^2), s = 1 + k.p, with f = 2 M r^3 / (r^4 + a^2 z^2).',
  'fn kerrDeriv(q: vec3f, p: vec3f, a: f32) -> KerrD {',
  '  var o: KerrD;',
  '  let a2 = a * a;',
  '  let rd = kerrRD(q, a2);',
  '  let r = rd.x;',
  '  let D = rd.y;',
  '  let r2 = r * r;',
  '  let invR = 1.0 / r;',
  '  let S = r2 + a2;',
  '  let invS = 1.0 / S;',
  '  let z2 = q.z * q.z;',
  '  let invN = 1.0 / (r2 * r2 + a2 * z2);',
  '  let f = r2 * r * invN;',
  '  let k = vec3f((r * q.x + a * q.y) * invS, (r * q.y - a * q.x) * invS, q.z * invR);',
  '  let s = 1.0 + dot(k, p);',
  '  o.dq = p - f * s * k;',
  '  let gradR = vec3f(q.x * r, q.y * r, q.z * S * invR) / D;',
  '  let fr = f * invR * (3.0 * a2 * z2 - r2 * r2) * invN;',
  '  let fz = -2.0 * a2 * q.z * f * invN;',
  '  let T = (r * q.x + a * q.y) * p.x + (r * q.y - a * q.x) * p.y;',
  '  let kpr = (q.x * p.x + q.y * p.y) * invS - 2.0 * r * T * invS * invS - q.z * p.z * invR * invR;',
  '  let kpq = vec3f((r * p.x - a * p.y) * invS, (a * p.x + r * p.y) * invS, p.z * invR);',
  '  o.dp = (0.5 * s * s * fr + f * s * kpr) * gradR + f * s * kpq;',
  '  o.dp.z += 0.5 * s * s * fz;',
  '  o.r = r;',
  '  o.f = f;',
  '  o.k = k;',
  '  return o;',
  '}',
  '',
  'fn kerrStepSize(r: f32, b: f32) -> f32 {',
  '  if (r > P.farR) {',
  '    return P.stepFar;',
  '  }',
  '  var rEff = max(r, b);',
  '  if (r < P.diskOut) {',
  '    rEff = min(rEff, 1.5 * r);',
  '  }',
  '  let t = clamp((rEff - 1.5) / (P.diskOut - 1.5), 0.0, 1.0);',
  '  return mix(P.stepMin, P.stepMax, t);',
  '}',
  '',
  'fn heat(tin: f32) -> vec3f {',
  '  let t = clamp(tin, 0.0, 1.0);',
  '  let c0 = vec3f(0.05, 0.03, 0.18);',
  '  let c1 = vec3f(0.35, 0.10, 0.55);',
  '  let c2 = vec3f(0.85, 0.25, 0.30);',
  '  let c3 = vec3f(0.98, 0.65, 0.15);',
  '  let c4 = vec3f(1.0, 1.0, 0.85);',
  '  if (t < 0.25) { return mix(c0, c1, t * 4.0); }',
  '  if (t < 0.5) { return mix(c1, c2, (t - 0.25) * 4.0); }',
  '  if (t < 0.75) { return mix(c2, c3, (t - 0.5) * 4.0); }',
  '  return mix(c3, c4, (t - 0.75) * 4.0);',
  '}',
  '',
  '@compute @workgroup_size(8, 8)',
  'fn main(@builtin(global_invocation_id) id: vec3u) {',
  '  let res = vec2u(P.res);',
  '  if (id.x >= res.x || id.y >= res.y) {',
  '    return;',
  '  }',
  '  let ndc = (vec2f(id.xy) + 0.5) / P.res * 2.0 - 1.0;',
  '  var dir = normalize(P.camFwd + P.camRight * (ndc.x * P.fovTan * P.aspect) - P.camUp * (ndc.y * P.fovTan));',
  '  var pos = P.camPos;',
  '  let rc = length(pos);',
  '  if (P.staticCam > 0.5 && rc > 1.0) {',
  '    let nr = pos / rc;',
  '    dir = dir + (sqrt(1.0 - 1.0 / rc) - 1.0) * dot(dir, nr) * nr;',
  '  }',
  '  var vel = dir;',
  '  var m: March;',
  '  m.color = vec3f(0.0);',
  '  m.T = 1.0;',
  '  m.samples = 0u;',
  '  m.crossings = 0u;',
  '  m.firstHit = 0u;',
  '  m.planetHits = 0u;',
  '  let ign = fract(52.9829189 * fract(0.06711056 * f32(id.x) + 0.00583715 * f32(id.y)));',
  '  m.offset = select(0.0, ign, P.jitter > 0.5) * P.diskStepMax;',
  '  var steps = 0u;',
  '  var outcome = 0u;',
  '  let L0 = cross(pos, vel);',
  '  let h2 = dot(L0, L0);',
  '  let captured = rc > 1.0 && captureTest(pos, vel);',
  '  let integ = u32(P.integrator + 0.5);',
  '  let maxSteps = u32(P.maxSteps);',
  '  if (rc <= 1.0) {',
  '    outcome = 1u;',
  '  } else if (integ == 0u) {',
  '    outcome = 2u;',
  '    if (P.horizonBall > 0.5) {',
  '      let bq = dot(pos, dir);',
  '      let disc = bq * bq - (rc * rc - 1.0);',
  '      if (disc >= 0.0 && -bq - sqrt(disc) > 0.0) {',
  '        outcome = 1u;',
  '      }',
  '    }',
  '  } else if (integ == 1u) {',
  '    let dt = P.verletStep;',
  '    var acc = accel(pos, h2);',
  '    for (var i = 0u; i < maxSteps; i++) {',
  '      let r2 = dot(pos, pos);',
  '      if (r2 < 1.0) { outcome = 1u; break; }',
  '      if (r2 > P.escapeR * P.escapeR) { outcome = 2u; break; }',
  '      let prev = pos;',
  '      pos = pos + vel * dt + 0.5 * acc * dt * dt;',
  '      let accNew = accel(pos, h2);',
  '      vel = vel + 0.5 * (acc + accNew) * dt;',
  '      acc = accNew;',
  '      steps += 1u;',
  '      if (P.diskMode > 0.5) {',
  '        thinDisk(prev, pos, &m);',
  '      }',
  '      if (prev.y * pos.y < 0.0) {',
  '        m.crossings += 1u;',
  '      }',
  '    }',
  '  } else if (integ == 2u) {',
  '    var exitR2 = -1.0;',
  '    if (P.earlyExit > 0.5 && captured) {',
  '      exitR2 = 1e30;',
  '      if (P.diskMode > 0.5) {',
  '        exitR2 = P.diskIn * P.diskIn;',
  '      }',
  '      if (P.planetOn > 0.5) {',
  '        let rp = max(length(P.planetPos) - P.planetR, 1.0);',
  '        exitR2 = min(exitR2, rp * rp);',
  '      }',
  '      if (P.exitRadius > 0.0) {',
  '        exitR2 = P.exitRadius * P.exitRadius;',
  '      }',
  '    }',
  '    for (var i = 0u; i < maxSteps; i++) {',
  '      let r2 = dot(pos, pos);',
  '      if (r2 < 1.0) { outcome = 1u; break; }',
  '      if (r2 < exitR2) { outcome = 4u; break; }',
  '      if (r2 > P.escapeR * P.escapeR) { outcome = 2u; break; }',
  '      let prev = pos;',
  '      let dt = stepSize(pos, vel);',
  '      let k1v = accel(pos, h2);',
  '      let p2 = pos + 0.5 * dt * vel;',
  '      let v2 = vel + 0.5 * dt * k1v;',
  '      let k2v = accel(p2, h2);',
  '      let p3 = pos + 0.5 * dt * v2;',
  '      let v3 = vel + 0.5 * dt * k2v;',
  '      let k3v = accel(p3, h2);',
  '      let p4 = pos + dt * v3;',
  '      let v4 = vel + dt * k3v;',
  '      let k4v = accel(p4, h2);',
  '      pos = pos + (dt / 6.0) * (vel + 2.0 * v2 + 2.0 * v3 + v4);',
  '      vel = vel + (dt / 6.0) * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);',
  '      steps += 1u;',
  '      segment(prev, pos, &m);',
  '      if (m.T < P.frameCutoff) { outcome = 3u; break; }',
  '    }',
  '  } else {',
  '    let M = 0.5;',
  '    let a = -P.kerrSign * clamp(P.spin, -0.999, 0.999) * M;',
  '    let rH = M + sqrt(M * M - a * a);',
  '    var q = pos.zxy;',
  '    let n = dir.zxy;',
  '    let c0 = kerrDeriv(q, n, a);',
  '    if (c0.r < rH || c0.f > 0.999) {',
  '      outcome = 1u;',
  '    } else {',
  '      let kn = dot(c0.k, n);',
  '      let speed = inverseSqrt(1.0 - c0.f * (1.0 - kn * kn));',
  '      let s0 = (1.0 + speed * kn) / (1.0 - c0.f);',
  '      var p = speed * n + c0.f * s0 * c0.k;',
  '      for (var i = 0u; i < maxSteps; i++) {',
  '        let d1 = kerrDeriv(q, p, a);',
  '        if (!(d1.r > rH)) { outcome = 1u; break; }',
  '        if (d1.r > P.escapeR) { outcome = 2u; vel = d1.dq.yzx; break; }',
  '        let prev = q.yzx;',
  '        let dt = kerrStepSize(d1.r, length(cross(q, p))) / length(d1.dq);',
  '        let d2 = kerrDeriv(q + 0.5 * dt * d1.dq, p + 0.5 * dt * d1.dp, a);',
  '        let d3 = kerrDeriv(q + 0.5 * dt * d2.dq, p + 0.5 * dt * d2.dp, a);',
  '        let d4 = kerrDeriv(q + dt * d3.dq, p + dt * d3.dp, a);',
  '        q = q + (dt / 6.0) * (d1.dq + 2.0 * d2.dq + 2.0 * d3.dq + d4.dq);',
  '        p = p + (dt / 6.0) * (d1.dp + 2.0 * d2.dp + 2.0 * d3.dp + d4.dp);',
  '        steps += 1u;',
  '        segment(prev, q.yzx, &m);',
  '        if (m.T < P.frameCutoff) { outcome = 3u; break; }',
  '      }',
  '      if (outcome == 0u) {',
  '        vel = kerrDeriv(q, p, a).dq.yzx;',
  '      }',
  '    }',
  '  }',
  '  if (outcome == 0u || outcome == 2u) {',
  '    m.color += sky(normalize(vel)) * m.T;',
  '  }',
  '  var outc = m.color;',
  '  if (outcome == 0u && P.markExhausted > 0.5) { outc = vec3f(1.0, 0.0, 1.0); }',
  '  let view = u32(P.view + 0.5);',
  '  if (view == 1u) {',
  '    outc = heat(f32(steps) / P.heatMax);',
  '    if (outcome == 0u) { outc = vec3f(1.0, 0.0, 1.0); }',
  '  } else if (view == 2u) {',
  '    outc = heat(f32(m.samples) / P.heatMax);',
  '  } else if (view == 3u) {',
  '    if (outcome == 0u) { outc = vec3f(1.0, 0.0, 1.0); }',
  '    else if (outcome == 1u) { outc = vec3f(0.08, 0.10, 0.35); }',
  '    else if (outcome == 4u) { outc = vec3f(0.10, 0.55, 0.55); }',
  '    else if (outcome == 3u) { outc = vec3f(0.85, 0.45, 0.10); }',
  '    else { outc = vec3f(0.12) + 0.3 * min(m.color, vec3f(1.0)); }',
  '  } else if (view == 4u) {',
  '    let lum = clamp(dot(m.color, vec3f(0.3, 0.5, 0.2)), 0.0, 1.0);',
  '    if (m.firstHit == 1u) { outc = vec3f(1.0, 0.55, 0.12); }',
  '    else if (m.firstHit == 2u) { outc = vec3f(0.1, 0.8, 0.8); }',
  '    else if (m.firstHit == 3u) { outc = vec3f(0.85, 0.3, 1.0); }',
  '    else if (m.firstHit >= 4u) { outc = vec3f(1.0, 1.0, 1.0); }',
  '    else { outc = vec3f(0.05) + 0.25 * vec3f(lum); }',
  '    if (m.firstHit > 0u) { outc = outc * (0.45 + 0.55 * sqrt(lum)); }',
  '  }',
  '  textureStore(outTex, vec2i(id.xy), vec4f(outc, 1.0));',
  '  atomicAdd(&stats[0], steps);',
  '  atomicAdd(&stats[1], m.samples);',
  '  if (captured) { atomicAdd(&stats[2], 1u); }',
  '  atomicAdd(&stats[3u + outcome], 1u);',
  '  atomicMax(&stats[8], steps);',
  '  atomicAdd(&stats[9], m.planetHits);',
  '}'
].join('\n');

var BH_BLOOM_WGSL = [
  'struct BP { dir: vec2f, threshold: f32, pad: f32, };',
  '@group(0) @binding(0) var src: texture_2d<f32>;',
  '@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;',
  '@group(0) @binding(2) var<uniform> B: BP;',
  '',
  '@compute @workgroup_size(8, 8)',
  'fn down(@builtin(global_invocation_id) id: vec3u) {',
  '  let dsz = textureDimensions(dst);',
  '  if (id.x >= dsz.x || id.y >= dsz.y) { return; }',
  '  let ssz = vec2i(textureDimensions(src));',
  '  var c = vec3f(0.0);',
  '  for (var j = 0; j < 4; j++) {',
  '    for (var i = 0; i < 4; i++) {',
  '      let q = min(vec2i(id.xy) * 4 + vec2i(i, j), ssz - 1);',
  '      c += max(textureLoad(src, q, 0).rgb - vec3f(B.threshold), vec3f(0.0));',
  '    }',
  '  }',
  '  textureStore(dst, vec2i(id.xy), vec4f(c / 16.0, 1.0));',
  '}',
  '',
  '@compute @workgroup_size(8, 8)',
  'fn blur(@builtin(global_invocation_id) id: vec3u) {',
  '  let sz = vec2i(textureDimensions(dst));',
  '  if (i32(id.x) >= sz.x || i32(id.y) >= sz.y) { return; }',
  '  var c = vec3f(0.0);',
  '  var wsum = 0.0;',
  '  let d = vec2i(B.dir);',
  '  for (var k = -14; k <= 14; k++) {',
  '    let w = exp(-f32(k * k) / 50.0);',
  '    let q = clamp(vec2i(id.xy) + d * k, vec2i(0), sz - 1);',
  '    c += textureLoad(src, q, 0).rgb * w;',
  '    wsum += w;',
  '  }',
  '  textureStore(dst, vec2i(id.xy), vec4f(c / wsum, 1.0));',
  '}'
].join('\n');

var BH_SHOW_WGSL = [
  'struct CP { exposure: f32, tonemap: f32, bloom: f32, view: f32, ringR: f32, aspect: f32, pad0: f32, pad1: f32, };',
  '@group(0) @binding(0) var hdr: texture_2d<f32>;',
  '@group(0) @binding(1) var bloomTex: texture_2d<f32>;',
  '@group(0) @binding(2) var samp: sampler;',
  '@group(0) @binding(3) var<uniform> C: CP;',
  '',
  'struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, };',
  '',
  '@vertex',
  'fn vs(@builtin(vertex_index) i: u32) -> VO {',
  '  var o: VO;',
  '  let x = f32((i << 1u) & 2u);',
  '  let y = f32(i & 2u);',
  '  o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);',
  '  o.uv = vec2f(x, y);',
  '  return o;',
  '}',
  '',
  'fn aces(x: vec3f) -> vec3f {',
  '  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));',
  '}',
  '',
  'fn hable(x: vec3f) -> vec3f {',
  '  let a = 0.15; let b = 0.50; let c = 0.10; let d = 0.20; let e = 0.02; let f = 0.30;',
  '  return ((x * (a * x + c * b) + d * e) / (x * (a * x + b) + d * f)) - e / f;',
  '}',
  '',
  'fn srgb(c: vec3f) -> vec3f {',
  '  let lo = c * 12.92;',
  '  let hi = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;',
  '  return select(hi, lo, c <= vec3f(0.0031308));',
  '}',
  '',
  '@fragment',
  'fn fs(i: VO) -> @location(0) vec4f {',
  '  var c = textureSampleLevel(hdr, samp, i.uv, 0.0).rgb;',
  '  if (C.view > 0.5) {',
  '    return vec4f(c, 1.0);',
  '  }',
  '  c = c * C.exposure;',
  '  if (C.bloom > 0.0) {',
  '    c += textureSampleLevel(bloomTex, samp, i.uv, 0.0).rgb * C.bloom * C.exposure;',
  '  }',
  '  let t = u32(C.tonemap + 0.5);',
  '  if (t == 1u) {',
  '    c = c / (1.0 + c);',
  '  } else if (t == 2u) {',
  '    c = aces(c * 0.6);',
  '  } else if (t == 3u) {',
  '    c = hable(c * 2.0) / hable(vec3f(11.2));',
  '  }',
  '  c = srgb(clamp(c, vec3f(0.0), vec3f(1.0)));',
  '  if (C.ringR > 0.0) {',
  '    let p = vec2f((i.uv.x * 2.0 - 1.0) * C.aspect, i.uv.y * 2.0 - 1.0);',
  '    let dr = abs(length(p) - C.ringR);',
  '    let px = fwidth(length(p));',
  '    let a = 1.0 - smoothstep(0.0, 1.5 * px, dr);',
  '    c = mix(c, vec3f(0.2, 1.0, 0.4), a * 0.9);',
  '  }',
  '  return vec4f(c, 1.0);',
  '}'
].join('\n');

function bhCross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function bhNorm(a) {
  var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

// ------------------------------------------------------------------ procedural textures (generated once)

function bhHash(x, y, z, s) {
  var h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

// Disk luminance: 1024 x 256, u around the disk (wraps), v across it. Streaks along the orbit, values 0.46 to 1.
function bhMakeDiskTexture() {
  var W = 1024;
  var H = 256;
  var data = new Uint8Array(W * H * 4);
  var lattice = [];
  var o;
  for (o = 0; o < 6; o++) {
    lattice.push({ fu: 6 << o, fv: 20 << o, a: Math.pow(0.55, o) });
  }
  var x;
  var y;
  for (y = 0; y < H; y++) {
    for (x = 0; x < W; x++) {
      var s = 0;
      var norm = 0;
      for (o = 0; o < lattice.length; o++) {
        var L = lattice[o];
        var gu = x / W * L.fu;
        var gv = y / H * L.fv;
        var iu = Math.floor(gu);
        var iv = Math.floor(gv);
        var fu = gu - iu;
        var fv = gv - iv;
        fu = fu * fu * (3 - 2 * fu);
        fv = fv * fv * (3 - 2 * fv);
        var u0 = iu % L.fu;
        var u1 = (iu + 1) % L.fu;
        var a = bhHash(u0, iv, o, 7);
        var b = bhHash(u1, iv, o, 7);
        var c = bhHash(u0, iv + 1, o, 7);
        var d = bhHash(u1, iv + 1, o, 7);
        s += L.a * ((a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv);
        norm += L.a;
      }
      s /= norm;
      var lum = 0.46 + 0.54 * Math.min(1, Math.max(0, (s - 0.25) / 0.5));
      var k = (y * W + x) * 4;
      var byte = Math.round(lum * 255);
      data[k] = byte;
      data[k + 1] = byte;
      data[k + 2] = byte;
      data[k + 3] = 255;
    }
  }
  return { W: W, H: H, data: data };
}

// Tileable 3D noise (lesson C7): Perlin-Worley eroded by a Worley FBM, 64^3, normalized to [0, 1].
function bhWorleyPoints(cells, seed) {
  var pts = new Float32Array(cells * cells * cells * 3);
  var i;
  var j;
  var k;
  for (k = 0; k < cells; k++) {
    for (j = 0; j < cells; j++) {
      for (i = 0; i < cells; i++) {
        var n = ((k * cells + j) * cells + i) * 3;
        pts[n] = i + bhHash(i, j, k, seed);
        pts[n + 1] = j + bhHash(i, j, k, seed + 1);
        pts[n + 2] = k + bhHash(i, j, k, seed + 2);
      }
    }
  }
  return pts;
}

function bhWorley(px, py, pz, cells, pts) {
  var cx = Math.floor(px);
  var cy = Math.floor(py);
  var cz = Math.floor(pz);
  var best = 1e9;
  var dx;
  var dy;
  var dz;
  for (dz = -1; dz <= 1; dz++) {
    for (dy = -1; dy <= 1; dy++) {
      for (dx = -1; dx <= 1; dx++) {
        var ix = cx + dx;
        var iy = cy + dy;
        var iz = cz + dz;
        var wx = ((ix % cells) + cells) % cells;
        var wy = ((iy % cells) + cells) % cells;
        var wz = ((iz % cells) + cells) % cells;
        var n = ((wz * cells + wy) * cells + wx) * 3;
        var qx = pts[n] + (ix - wx) - px;
        var qy = pts[n + 1] + (iy - wy) - py;
        var qz = pts[n + 2] + (iz - wz) - pz;
        var d2 = qx * qx + qy * qy + qz * qz;
        if (d2 < best) {
          best = d2;
        }
      }
    }
  }
  return 1 - Math.min(1, Math.sqrt(best));
}

function bhGrad(ix, iy, iz, seed) {
  var h = Math.floor(bhHash(ix, iy, iz, seed) * 12);
  var g = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  return g[h];
}

function bhPerlin(px, py, pz, cells, seed) {
  var ix = Math.floor(px);
  var iy = Math.floor(py);
  var iz = Math.floor(pz);
  var fx = px - ix;
  var fy = py - iy;
  var fz = pz - iz;
  var ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  var uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  var uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  var v = [];
  var c;
  for (c = 0; c < 8; c++) {
    var ox = c & 1;
    var oy = (c >> 1) & 1;
    var oz = (c >> 2) & 1;
    var g = bhGrad((ix + ox) % cells, (iy + oy) % cells, (iz + oz) % cells, seed);
    v.push(g[0] * (fx - ox) + g[1] * (fy - oy) + g[2] * (fz - oz));
  }
  var x00 = v[0] + ux * (v[1] - v[0]);
  var x10 = v[2] + ux * (v[3] - v[2]);
  var x01 = v[4] + ux * (v[5] - v[4]);
  var x11 = v[6] + ux * (v[7] - v[6]);
  var y0 = x00 + uy * (x10 - x00);
  var y1 = x01 + uy * (x11 - x01);
  return y0 + uz * (y1 - y0);
}

function bhNormalize(a) {
  var lo = Infinity;
  var hi = -Infinity;
  var i;
  for (i = 0; i < a.length; i++) {
    lo = Math.min(lo, a[i]);
    hi = Math.max(hi, a[i]);
  }
  var s = hi > lo ? 1 / (hi - lo) : 0;
  for (i = 0; i < a.length; i++) {
    a[i] = (a[i] - lo) * s;
  }
}

function bhMakeNoise(N) {
  var count = N * N * N;
  var perlin = new Float32Array(count);
  var w4 = new Float32Array(count);
  var w8 = new Float32Array(count);
  var w16 = new Float32Array(count);
  var worleySets = [];
  var bases = [4, 8, 16];
  var b;
  var o;
  for (b = 0; b < 3; b++) {
    var set = [];
    for (o = 0; o < 3; o++) {
      var cells = Math.min(bases[b] << o, N / 2);
      set.push({ cells: cells, pts: bhWorleyPoints(cells, 100 + b * 10 + o * 3) });
    }
    worleySets.push(set);
  }
  var x;
  var y;
  var z;
  for (z = 0; z < N; z++) {
    for (y = 0; y < N; y++) {
      for (x = 0; x < N; x++) {
        var i = (z * N + y) * N + x;
        var p = 0;
        var amp = 1;
        var tot = 0;
        for (o = 0; o < 4; o++) {
          var pc = 4 << o;
          p += amp * bhPerlin((x + 0.5) / N * pc, (y + 0.5) / N * pc, (z + 0.5) / N * pc, pc, 900 + o);
          tot += amp;
          amp *= 0.5;
        }
        perlin[i] = p / tot;
        var outs = [0, 0, 0];
        for (b = 0; b < 3; b++) {
          var wsum = 0;
          var wa = [0.625, 0.25, 0.125];
          for (o = 0; o < 3; o++) {
            var S = worleySets[b][o];
            wsum += wa[o] * bhWorley((x + 0.5) / N * S.cells, (y + 0.5) / N * S.cells, (z + 0.5) / N * S.cells, S.cells, S.pts);
          }
          outs[b] = wsum;
        }
        w4[i] = outs[0];
        w8[i] = outs[1];
        w16[i] = outs[2];
      }
    }
  }
  bhNormalize(perlin);
  bhNormalize(w4);
  bhNormalize(w8);
  bhNormalize(w16);
  var billow = new Float32Array(count);
  var pwAll = new Float32Array(count);
  for (x = 0; x < count; x++) {
    var pw = w4[x] + perlin[x] * (1 - w4[x]);
    var fbm = w4[x] * 0.625 + w8[x] * 0.25 + w16[x] * 0.125;
    pwAll[x] = pw;
    billow[x] = Math.min(1, Math.max(0, (pw - (fbm - 1)) / (2 - fbm)));
  }
  bhNormalize(billow);
  var bytes = new Uint8Array(count * 4);
  var mean = 0;
  for (x = 0; x < count; x++) {
    var v = Math.round(billow[x] * 255);
    bytes[x * 4] = v;
    bytes[x * 4 + 1] = v;
    bytes[x * 4 + 2] = v;
    bytes[x * 4 + 3] = 255;
    mean += v / 255;
  }
  return { N: N, data: bytes, mean: mean / count, raw: { perlin: perlin, worley: w4, perlinWorley: pwAll, billow: billow } };
}

// ------------------------------------------------------------------ device and pipelines

function bhStart() {
  if (BH.state !== 'init') {
    return;
  }
  BH.state = 'pending';
  if (!navigator.gpu) {
    bhFail();
    return;
  }
  navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).then(bhOnAdapter, bhFail);
}

function bhOnAdapter(adapter) {
  if (!adapter) {
    bhFail();
    return;
  }
  adapter.requestDevice().then(bhOnDevice, bhFail);
}

function bhFail() {
  BH.state = 'none';
  var i;
  for (i = 0; i < BH.instances.length; i++) {
    BH.instances[i].showNoGpu();
  }
}

function bhOnDevice(device) {
  BH.device = device;
  BH.format = navigator.gpu.getPreferredCanvasFormat();
  device.addEventListener('uncapturederror', bhOnError);
  var trace = device.createShaderModule({ code: BH_TRACE_WGSL });
  var bloom = device.createShaderModule({ code: BH_BLOOM_WGSL });
  var show = device.createShaderModule({ code: BH_SHOW_WGSL });
  BH.pipes = {
    trace: device.createComputePipeline({ layout: 'auto', compute: { module: trace, entryPoint: 'main' } }),
    down: device.createComputePipeline({ layout: 'auto', compute: { module: bloom, entryPoint: 'down' } }),
    blur: device.createComputePipeline({ layout: 'auto', compute: { module: bloom, entryPoint: 'blur' } }),
    show: device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: show, entryPoint: 'vs' },
      fragment: { module: show, entryPoint: 'fs', targets: [{ format: BH.format }] },
      primitive: { topology: 'triangle-list' }
    })
  };
  BH.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  BH.clampSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  var disk = bhMakeDiskTexture();
  BH.diskTex = device.createTexture({ size: [disk.W, disk.H], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: BH.diskTex }, disk.data, { bytesPerRow: disk.W * 4 }, [disk.W, disk.H]);
  BH.dummy3d = device.createTexture({ size: [1, 1, 1], dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: BH.dummy3d }, new Uint8Array([128, 128, 128, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
  BH.state = 'gpu';
  var i;
  for (i = 0; i < BH.instances.length; i++) {
    BH.instances[i].initGpu();
  }
}

function bhOnError(e) {
  if (window.console) {
    console.error('bhrender WebGPU error: ' + (e.error && e.error.message));
  }
}

// The 3D noise, generated once per page (also without WebGPU, for figures that draw slices of it).
function bhNoiseData() {
  if (!BH.noiseData) {
    var t0 = performance.now();
    BH.noiseData = bhMakeNoise(64);
    BH.noiseMs = performance.now() - t0;
    BH.noiseMean = BH.noiseData.mean;
    BH.noiseRaw = BH.noiseData.raw;
  }
  return BH.noiseData;
}

// Uploads the 3D noise once.
function bhEnsureNoise() {
  if (BH.noiseTex || !BH.device) {
    return;
  }
  var n = bhNoiseData();
  BH.noiseTex = BH.device.createTexture({ size: [n.N, n.N, n.N], dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  BH.device.queue.writeTexture({ texture: BH.noiseTex }, n.data, { bytesPerRow: n.N * 4, rowsPerImage: n.N }, [n.N, n.N, n.N]);
}

// ------------------------------------------------------------------ an instance

function BHRender(host, opts) {
  this.host = host;
  this.opts = opts || {};
  this.p = bhDefaults();
  this.setParams(this.opts.params || {});
  var cam = this.opts.camera || {};
  this.cam0 = {
    yaw: cam.yaw !== undefined ? cam.yaw : 0.012,
    pitch: cam.pitch !== undefined ? cam.pitch : 0.0368,
    dist: cam.dist !== undefined ? cam.dist : 10.98,
    fov: cam.fov !== undefined ? cam.fov : 60,
    target: cam.target || [0, 0, 0],
    minDist: cam.minDist || 1.3,
    maxDist: cam.maxDist || 45
  };
  this.cam = { yaw: this.cam0.yaw, pitch: this.cam0.pitch, dist: this.cam0.dist, fov: this.cam0.fov, target: this.cam0.target.slice() };
  this.aspect = this.opts.aspect || 16 / 9;
  this.maxWidth = this.opts.maxWidth || 1400;
  this.scale = this.opts.scale || 1;
  this.onScreen = false;
  this.pending = false;
  this.statsFns = [];
  this.mapping = false;
  this.animFn = null;
  this.gpu = null;
  this.drag = null;
  host.classList.add('fig3d');
  this.canvas = document.createElement('canvas');
  host.appendChild(this.canvas);
  if (this.opts.key !== false) {
    var key = document.createElement('div');
    key.className = 'fig3d-key';
    key.innerHTML = this.opts.key || '<b>drag</b> to orbit · <b>scroll</b> to zoom · <b>double-click</b> to reset';
    host.appendChild(key);
  }
  this.bindEvents();
  this.resize();
  var self = this;
  this.onResizeBound = function bhOnResize() {
    self.resize();
  };
  if (typeof ResizeObserver !== 'undefined') {
    this.ro = new ResizeObserver(this.onResizeBound);
    this.ro.observe(host);
  }
  this.onIntersectBound = function bhOnIntersect(entries) {
    var i;
    for (i = 0; i < entries.length; i++) {
      self.onScreen = entries[i].isIntersecting;
    }
    if (self.onScreen) {
      self.requestDraw();
    }
  };
  if (typeof IntersectionObserver !== 'undefined') {
    this.io = new IntersectionObserver(this.onIntersectBound, { rootMargin: '150px' });
    this.io.observe(host);
  } else {
    this.onScreen = true;
  }
  this.frameBound = function bhFrameBound(t) {
    self.frame(t);
  };
  BH.instances.push(this);
  if (BH.state === 'gpu') {
    this.initGpu();
  } else if (BH.state === 'none') {
    this.showNoGpu();
  } else {
    bhStart();
  }
}

BHRender.prototype.setParams = function bhSetParams(obj) {
  var k;
  for (k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      this.p[k] = obj[k];
    }
  }
};

BHRender.prototype.set = function bhSet(obj) {
  this.setParams(obj);
  this.requestDraw();
};

BHRender.prototype.showNoGpu = function bhShowNoGpu() {
  if (this.noGpuShown) {
    return;
  }
  this.noGpuShown = true;
  var note = document.createElement('div');
  note.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:20px;color:var(--muted);font-size:14px';
  note.textContent = 'This live render needs a browser with WebGPU (a recent Chrome, Edge or Safari).';
  this.host.appendChild(note);
};

BHRender.prototype.bindEvents = function bhBindEvents() {
  var self = this;
  function down(e) {
    self.drag = { x: e.clientX, y: e.clientY, yaw: self.cam.yaw, pitch: self.cam.pitch };
    self.canvas.setPointerCapture(e.pointerId);
  }
  function move(e) {
    if (!self.drag) {
      return;
    }
    var dx = e.clientX - self.drag.x;
    var dy = e.clientY - self.drag.y;
    self.cam.yaw = self.drag.yaw - dx * 0.006;
    self.cam.pitch = Math.max(-1.55, Math.min(1.55, self.drag.pitch + dy * 0.006));
    self.requestDraw();
    if (self.onCamera) {
      self.onCamera(self.cam);
    }
  }
  function up() {
    self.drag = null;
  }
  function wheel(e) {
    e.preventDefault();
    self.cam.dist = Math.max(self.cam0.minDist, Math.min(self.cam0.maxDist, self.cam.dist * Math.exp(e.deltaY * 0.0012)));
    self.requestDraw();
    if (self.onCamera) {
      self.onCamera(self.cam);
    }
  }
  function dbl() {
    self.resetCamera();
  }
  this.canvas.addEventListener('pointerdown', down);
  this.canvas.addEventListener('pointermove', move);
  this.canvas.addEventListener('pointerup', up);
  this.canvas.addEventListener('pointercancel', up);
  this.canvas.addEventListener('wheel', wheel, { passive: false });
  this.canvas.addEventListener('dblclick', dbl);
};

BHRender.prototype.resetCamera = function bhResetCamera() {
  this.cam.yaw = this.cam0.yaw;
  this.cam.pitch = this.cam0.pitch;
  this.cam.dist = this.cam0.dist;
  this.cam.fov = this.cam0.fov;
  this.requestDraw();
  if (this.onCamera) {
    this.onCamera(this.cam);
  }
};

BHRender.prototype.setCamera = function bhSetCamera(c) {
  var k;
  for (k in c) {
    if (Object.prototype.hasOwnProperty.call(c, k)) {
      this.cam[k] = c[k];
    }
  }
  this.requestDraw();
};

BHRender.prototype.resize = function bhResize() {
  var w = this.host.clientWidth || 600;
  var h = Math.round(w / this.aspect);
  this.host.style.height = h + 'px';
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = Math.min(Math.round(w * dpr * this.scale), this.maxWidth);
  var H = Math.round(W / this.aspect);
  if (W !== this.W || H !== this.H) {
    this.W = W;
    this.H = H;
    this.canvas.width = W;
    this.canvas.height = H;
    if (this.gpu) {
      this.makeTargets();
    }
  }
  this.requestDraw();
};

BHRender.prototype.initGpu = function bhInitGpu() {
  if (this.gpu) {
    return;
  }
  var device = BH.device;
  if (this.opts.noise) {
    bhEnsureNoise();
    if (!(this.opts.params && this.opts.params.billowMean !== undefined)) {
      this.p.billowMean = BH.noiseMean;
    }
  }
  var ctx = this.canvas.getContext('webgpu');
  ctx.configure({ device: device, format: BH.format, alphaMode: 'opaque' });
  this.gpu = {
    ctx: ctx,
    ubuf: device.createBuffer({ size: 272, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    cbuf: device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bdown: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bh: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bv: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    sbuf: device.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }),
    rbuf: device.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  };
  device.queue.writeBuffer(this.gpu.bh, 0, new Float32Array([1, 0, 0, 0]));
  device.queue.writeBuffer(this.gpu.bv, 0, new Float32Array([0, 1, 0, 0]));
  this.makeTargets();
  this.requestDraw();
};

BHRender.prototype.makeTargets = function bhMakeTargets() {
  var device = BH.device;
  var g = this.gpu;
  if (g.hdr) {
    g.hdr.destroy();
    g.b1.destroy();
    g.b2.destroy();
  }
  g.hdr = device.createTexture({ size: [this.W, this.H], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  var bw = Math.max(1, Math.ceil(this.W / 4));
  var bhh = Math.max(1, Math.ceil(this.H / 4));
  g.b1 = device.createTexture({ size: [bw, bhh], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  g.b2 = device.createTexture({ size: [bw, bhh], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  g.bw = bw;
  g.bhh = bhh;
  var noise = BH.noiseTex || BH.dummy3d;
  g.traceBG = device.createBindGroup({
    layout: BH.pipes.trace.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: g.ubuf } },
      { binding: 1, resource: g.hdr.createView() },
      { binding: 2, resource: { buffer: g.sbuf } },
      { binding: 3, resource: BH.diskTex.createView() },
      { binding: 4, resource: noise.createView() },
      { binding: 5, resource: BH.sampler }
    ]
  });
  g.downBG = device.createBindGroup({
    layout: BH.pipes.down.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: g.hdr.createView() },
      { binding: 1, resource: g.b1.createView() },
      { binding: 2, resource: { buffer: g.bdown } }
    ]
  });
  g.blurHBG = device.createBindGroup({
    layout: BH.pipes.blur.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: g.b1.createView() },
      { binding: 1, resource: g.b2.createView() },
      { binding: 2, resource: { buffer: g.bh } }
    ]
  });
  g.blurVBG = device.createBindGroup({
    layout: BH.pipes.blur.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: g.b2.createView() },
      { binding: 1, resource: g.b1.createView() },
      { binding: 2, resource: { buffer: g.bv } }
    ]
  });
  g.showBG = device.createBindGroup({
    layout: BH.pipes.show.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: g.hdr.createView() },
      { binding: 1, resource: g.b1.createView() },
      { binding: 2, resource: BH.clampSampler },
      { binding: 3, resource: { buffer: g.cbuf } }
    ]
  });
};

BHRender.prototype.cameraBasis = function bhCameraBasis() {
  var c = this.cam;
  var cp = Math.cos(c.pitch);
  var pos = [c.target[0] + c.dist * cp * Math.sin(c.yaw), c.target[1] + c.dist * Math.sin(c.pitch), c.target[2] + c.dist * cp * Math.cos(c.yaw)];
  var f = bhNorm([c.target[0] - pos[0], c.target[1] - pos[1], c.target[2] - pos[2]]);
  var right = bhNorm(bhCross(f, [0, 1, 0]));
  var up = bhCross(right, f);
  return { pos: pos, fwd: f, right: right, up: up };
};

BHRender.prototype.requestDraw = function bhRequestDraw() {
  if (this.pending || !this.gpu || !this.onScreen) {
    return;
  }
  this.pending = true;
  requestAnimationFrame(this.frameBound);
};

BHRender.prototype.animate = function bhAnimate(fn) {
  this.animFn = fn;
  this.requestDraw();
};

BHRender.prototype.frame = function bhFrame(t) {
  this.pending = false;
  if (!this.gpu || !this.onScreen) {
    return;
  }
  var keep = false;
  if (this.animFn) {
    keep = this.animFn(t / 1000) !== false;
    if (!keep) {
      this.animFn = null;
    }
  }
  this.render();
  if (keep) {
    this.requestDraw();
  }
};

BHRender.prototype.render = function bhRender() {
  var device = BH.device;
  var g = this.gpu;
  var p = this.p;
  var B = this.cameraBasis();
  p.camX = B.pos[0];
  p.camY = B.pos[1];
  p.camZ = B.pos[2];
  p.rightX = B.right[0];
  p.rightY = B.right[1];
  p.rightZ = B.right[2];
  p.upX = B.up[0];
  p.upY = B.up[1];
  p.upZ = B.up[2];
  p.fwdX = B.fwd[0];
  p.fwdY = B.fwd[1];
  p.fwdZ = B.fwd[2];
  p.fovTan = Math.tan(this.cam.fov * Math.PI / 360);
  p.aspect = this.W / this.H;
  p.resX = this.W;
  p.resY = this.H;
  var u = new Float32Array(68);
  var i;
  for (i = 0; i < BH_FIELDS.length; i++) {
    u[i] = p[BH_FIELDS[i]] || 0;
  }
  device.queue.writeBuffer(g.ubuf, 0, u);
  var ring = p.showRing > 0 ? Math.tan(p.showRing) / p.fovTan : 0;
  device.queue.writeBuffer(g.cbuf, 0, new Float32Array([p.exposure, p.tonemap, p.bloom, p.view, ring, p.aspect, 0, 0]));
  device.queue.writeBuffer(g.bdown, 0, new Float32Array([0, 0, p.bloomThreshold, 0]));
  var wantStats = this.statsFns.length > 0 && !this.mapping;
  if (wantStats) {
    device.queue.writeBuffer(g.sbuf, 0, new Uint32Array(12));
  }
  var enc = device.createCommandEncoder();
  var pass = enc.beginComputePass();
  pass.setPipeline(BH.pipes.trace);
  pass.setBindGroup(0, g.traceBG);
  pass.dispatchWorkgroups(Math.ceil(this.W / 8), Math.ceil(this.H / 8));
  if (p.bloom > 0 && p.view === 0) {
    pass.setPipeline(BH.pipes.down);
    pass.setBindGroup(0, g.downBG);
    pass.dispatchWorkgroups(Math.ceil(g.bw / 8), Math.ceil(g.bhh / 8));
    pass.setPipeline(BH.pipes.blur);
    pass.setBindGroup(0, g.blurHBG);
    pass.dispatchWorkgroups(Math.ceil(g.bw / 8), Math.ceil(g.bhh / 8));
    pass.setBindGroup(0, g.blurVBG);
    pass.dispatchWorkgroups(Math.ceil(g.bw / 8), Math.ceil(g.bhh / 8));
  }
  pass.end();
  var rp = enc.beginRenderPass({
    colorAttachments: [{ view: g.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }]
  });
  rp.setPipeline(BH.pipes.show);
  rp.setBindGroup(0, g.showBG);
  rp.draw(3);
  rp.end();
  if (wantStats) {
    enc.copyBufferToBuffer(g.sbuf, 0, g.rbuf, 0, 48);
  }
  device.queue.submit([enc.finish()]);
  if (wantStats) {
    this.readStats();
  }
};

BHRender.prototype.onStats = function bhOnStats(fn) {
  this.statsFns.push(fn);
  this.requestDraw();
};

BHRender.prototype.readStats = function bhReadStats() {
  var self = this;
  var g = this.gpu;
  this.mapping = true;
  var pixels = this.W * this.H;
  function done() {
    var a = new Uint32Array(g.rbuf.getMappedRange().slice(0));
    g.rbuf.unmap();
    self.mapping = false;
    var s = {
      pixels: pixels, W: self.W, H: self.H,
      steps: a[0] / pixels, diskSamples: a[1] / pixels, captured: a[2] / pixels,
      exhausted: a[3] / pixels, horizon: a[4] / pixels, escaped: a[5] / pixels, opaque: a[6] / pixels, early: a[7] / pixels, maxSteps: a[8], planet: a[9] / pixels
    };
    var i;
    for (i = 0; i < self.statsFns.length; i++) {
      self.statsFns[i](s);
    }
  }
  function failed() {
    self.mapping = false;
  }
  g.rbuf.mapAsync(GPUMapMode.READ).then(done, failed);
};

// Times n renders of the current view on the GPU (ms per frame, from submit to completion).
BHRender.prototype.timeIt = function bhTimeIt(n, fn) {
  if (!this.gpu) {
    return;
  }
  var self = this;
  var t0 = performance.now();
  var i;
  for (i = 0; i < n; i++) {
    this.render();
  }
  function finished() {
    fn((performance.now() - t0) / n, self.W, self.H);
  }
  BH.device.queue.onSubmittedWorkDone().then(finished);
};
