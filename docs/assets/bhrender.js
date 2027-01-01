// bhrender.js: a live WebGPU ray tracer for the chapter C lessons.
// One compute shader traces a light ray per pixel around a Schwarzschild black hole (rs = 1), with the stages of
// chapter C switched by parameters: straight rays, Stormer-Verlet, RK4 with adaptive steps, the early exit,
// a thin, a volumetric and a billowing accretion disk, a planet, HDR output, tone mapping and bloom.
// Integrator 4 (lesson C12) traces the same paths as RK4 (2) in each ray's orbital plane: u = 1/r against the angle phi.
// Everything it draws is procedural: the sky, the disk texture, the noise and the planet.
//
// Part E adds, for the Kerr integrator (3): the redshift factor g of the gas (shiftMode 1 gravitational only, 2 with
// the orbital motion), Doppler beaming of the cinematic colors (g^beamPow), blackbody colors from the Novikov-Thorne
// temperature (colorMix; shiftBright 0 shifts their color but keeps the unshifted brightness), the inner edge at the innermost stable orbit with optional plunging gas, a map of g
// (view 5), and cameras carried by a static, zero-angular-momentum or orbiting observer, optionally boosted.
//
// Lessons C14 and C15: noiseKind picks the noise that shifts the first disk sample (0 formula, 1 white, 2 the blue noise
// tile of bluenoise.js, which the page must load first), diskFilter blurs the disk texture by the pixel's footprint
// (1 mip level from its longest side, 2 the samples spread along it; integrator 4 only), view 6 draws that footprint,
// average: n traces n frames and shows their mean, running: 1 adds one frame per render (memory: smallest weight),
// gain and mid stretch the contrast of the final picture.
//
// Lesson C17: noiseFilter filters the 3D noise of the clouds by the pixel's size (integrator 4 only): 1 the average of
// the noise, 2 also a softer surface from the spread stored next to it, 3 the same with samples spread in the pixel.
//
// Lesson C18: noiseMap lays the noise on the disk in another way (1 rings that grow with the radius, 2 the floor plan
// with tiles of noiseTile, 3 rings with twice the tiles at twice the radius), noiseStairs climbs through the cube of
// noise by so many tiles per turn, and noiseStretch makes the puffs longer along the orbit (maps 1 and 3).
//
// Usage: var r = new BHRender(hostDiv, { aspect: 16 / 9, params: { ... }, camera: { ... } });
//        r.set({ diskMode: 2 });  r.onStats(fn);  r.animate(fn);

var BH = { state: 'init', device: null, format: null, waiting: [], pipes: null, diskTex: null, noiseTex: null, noiseMean: 0.5, dummy3d: null, blueTex: null, instances: [] };

// Parameter block, in the order of the WGSL struct (112 floats).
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
  'markExhausted', 'exitRadius', 'spin', 'kerrSign',
  'shiftMode', 'shiftAmount', 'beamPow', 'colorMix',
  'tPeak', 'bbNorm', 'isco', 'plunge',
  'plungeTemp', 'iscoE', 'iscoL', 'gRange',
  'skyBeam', 'camMode', 'tempSlope', 'shiftBright',
  'iscoEdge', 'gasMotion', 'noiseKind', 'diskFilter',
  'e0t', 'e0x', 'e0y', 'e0z',
  'e1t', 'e1x', 'e1y', 'e1z',
  'e2t', 'e2x', 'e2y', 'e2z',
  'e3t', 'e3x', 'e3y', 'e3z',
  'subX', 'subY', 'noiseAdd', 'noiseFilter',
  'noiseMap', 'noiseStairs', 'noiseTile', 'noiseStretch'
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
    shiftMode: 0, shiftAmount: 1, beamPow: 0, colorMix: 0, tPeak: 5000, plunge: 0, plungeTemp: 0.4, gRange: 1, skyBeam: 0, tempSlope: 1, shiftBright: 1, iscoEdge: 0, gasMotion: 0,
    observer: 0, boost: 0,
    noiseKind: 0, diskFilter: 0, noiseFilter: 0, noiseMap: 0, noiseStairs: 0, noiseTile: 8 / 3, noiseStretch: 1, average: 1, running: 0, memory: 0, subpixel: 1, animateNoise: 1, gain: 0, mid: 0.5,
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
  '  shiftMode: f32, shiftAmount: f32, beamPow: f32, colorMix: f32,',
  '  tPeak: f32, bbNorm: f32, isco: f32, plunge: f32,',
  '  plungeTemp: f32, iscoE: f32, iscoL: f32, gRange: f32,',
  '  skyBeam: f32, camMode: f32, tempSlope: f32, shiftBright: f32,',
  '  iscoEdge: f32, gasMotion: f32, noiseKind: f32, diskFilter: f32,',
  '  e0: vec4f, e1: vec4f, e2: vec4f, e3: vec4f,',
  '  subPixel: vec2f, noiseAdd: f32, noiseFilter: f32,',
  '  noiseMap: f32, noiseStairs: f32, noiseTile: f32, noiseStretch: f32,',
  '};',
  '',
  '@group(0) @binding(0) var<uniform> P: Params;',
  '@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;',
  '@group(0) @binding(2) var<storage, read_write> stats: array<atomic<u32>, 12>;',
  '@group(0) @binding(3) var diskTex: texture_2d<f32>;',
  '@group(0) @binding(4) var noiseTex: texture_3d<f32>;',
  '@group(0) @binding(5) var samp: sampler;',
  // 0..511: linear sRGB of a blackbody (w: luminance), log10 T from 2.8 to 7; 512..767: Novikov-Thorne flux / peak (x)
  '@group(0) @binding(6) var<storage, read> tab: array<vec4f>;',
  '@group(0) @binding(7) var blueTex: texture_2d<f32>;',
  '',
  'const PI = 3.14159265;',
  'const NOISE_MEAN = 0.6248;',   // of bhMakeNoise(64)
  '',
  // per-pixel photon constants for the redshift of the gas (part E), set before the march
  'var<private> gKerr: f32 = 0.0;',
  'var<private> gA: f32 = 0.0;',
  'var<private> gL: f32 = 0.0;',
  'var<private> gQ: f32 = 0.0;',
  'var<private> gEcam: f32 = 1.0;',
  'var<private> gPathScale: f32 = 1.0;',
  'var<private> gRadSign: f32 = -1.0;',
  'var<private> gLast: f32 = 1.0;',
  'var<private> gMin: f32 = 1e9;',
  'var<private> gMax: f32 = -1.0;',
  // integrator 4: false when the ray's orbital plane passes farther than the planet's radius from its center
  'var<private> gPlanetNear: bool = true;',
  // lesson C14: the two sides of the pixel's footprint at the current segment (across and inside the orbital plane), and
  // the texture shift and mip level they lead to for the current disk sample
  'var<private> gSide: vec3f = vec3f(0.0);',
  'var<private> gPlane: vec3f = vec3f(0.0);',
  'var<private> gTap: f32 = 0.0;',
  'var<private> gTapUv: vec2f = vec2f(0.0);',
  'var<private> gLod: f32 = 0.0;',
  'var<private> gTexels: f32 = 0.0;',
  // lesson C17: the width of the pixel at the current disk sample, in texels of the coarse noise, and two numbers from 0
  // to 1 that choose a place inside of the pixel
  'var<private> gNoiseTexels: f32 = 0.0;',
  'var<private> gTapN: vec2f = vec2f(0.0);',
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
  '  let rEff = min(max(r, b), 1.5 * r);',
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
  '  let a = textureSampleLevel(diskTex, samp, vec2f(P.rotation + lu, lv) + gTapUv, gLod).r;',
  '  let b = textureSampleLevel(diskTex, samp, vec2f(P.rotation * P.secondSpeed + lu, lv) - gTapUv, gLod).r;',
  '  return 0.5 * (a + b);',
  '}',
  '',
  // the corner max(0, x), averaged over a bell of values around x
  'fn softCorner(x: f32, s: f32) -> f32 {',
  '  return max(x, 0.0) + s * log(1.0 + exp(-abs(x) / s));',
  '}',
  '',
  // Lesson C17. noiseFilter 1: the average of the noise over the pixel. 2: also a softer surface, from the spread that
  // the average has lost (green). 3: the same for half a pixel, at a point that moves inside of the pixel.
  // filteredNoise gives the average and twice the spread.
  'fn filteredNoise(coord: vec3f) -> vec2f {',
  '  let level = log2(max(gNoiseTexels, 1e-3));',
  '  let fineLevel = level + 2.3219;',
  '  let big = textureSampleLevel(noiseTex, samp, coord, max(level, 0.0)).rg;',
  '  let fine = textureSampleLevel(noiseTex, samp, coord * 5.0 + vec3f(0.37, 0.61, 0.23), max(fineLevel, 0.0)).rg;',
  '  let a = (1.0 - P.billowDetail) * big.g * exp2(min(level, 0.0));',
  '  let b = P.billowDetail * fine.g * exp2(min(fineLevel, 0.0));',
  '  return vec2f(mix(big.r, fine.r, P.billowDetail), sqrt(a * a + b * b));',
  '}',
  '',
  'fn softRamp(noise: vec2f, depth0: f32) -> f32 {',
  '  let depth = depth0 + P.billowAmp * (noise.x - P.billowMean);',
  '  if (P.noiseFilter < 1.5) {',
  '    return clamp(depth * P.billowSharp, 0.0, 1.0);',
  '  }',
  '  let s = max(0.55 * P.billowAmp * 0.5 * noise.y, 1e-4);',
  '  return clamp(P.billowSharp * (softCorner(depth, s) - softCorner(depth - 1.0 / P.billowSharp, s)), 0.0, 1.0);',
  '}',
  '',
  // the edge of a tile of the noise on the disk, on average over its sides
  'fn noiseTileSize(r: f32) -> f32 {',
  '  if (P.noiseMap < 0.5) {',
  '    return 2.56;',
  '  }',
  '  if (P.noiseMap < 1.5) {',
  '    return 2.0 * PI * r / P.billowTilesAround / sqrt(P.noiseStretch);',
  '  }',
  '  if (P.noiseMap < 2.5) {',
  '    return P.noiseTile;',
  '  }',
  '  return 2.0 * PI * P.diskIn / P.billowTilesAround / sqrt(P.noiseStretch);',
  '}',
  '',
  // the density at sp, or at a point close to it inside of the same pixel
  'fn billowAt(sp: vec3f, u: f32, v: f32, half: f32) -> f32 {',
  '  if (P.noiseFilter < 0.5) {',
  '    return billowDensity(sp.y, P.rotation + u, v, half);',
  '  }',
  '  gNoiseTexels = sqrt(length(gSide) * length(gPlane)) * f32(textureDimensions(noiseTex).x) / noiseTileSize(length(sp.xz));',
  '  if (P.noiseFilter < 2.5) {',
  '    return billowDensity(sp.y, P.rotation + u, v, half);',
  '  }',
  '  gNoiseTexels *= 0.5;',
  '  gTapN = fract(gTapN + vec2f(0.7548777, 0.5698403));',
  '  let q = sp + 0.866 * ((gTapN.x - 0.5) * gSide + (gTapN.y - 0.5) * gPlane);',
  '  let vq = (length(q.xz) - P.diskIn) / (P.diskOut - P.diskIn);',
  '  return billowDensity(q.y, P.rotation + diskU(q), vq, mix(P.halfIn, P.halfOut, clamp(vq, 0.0, 1.0)));',
  '}',
  '',
  // Lesson C18: the place in the noise. noiseMap 0: angle and radius, as in C7. 1: with the logarithm of the radius.
  // 2: the floor plan of the disk, without an angle. noiseStairs: another slice of the noise along the way, so many
  // tiles per turn. noiseStretch: the length of a puff along the orbit over its width (maps 1 and 3).
  'fn noisePlace(y: f32, u: f32, v: f32) -> vec3f {',
  '  let r = P.diskIn + v * (P.diskOut - P.diskIn);',
  '  let up = y / P.billowTileHeight;',
  '  if (P.noiseMap > 1.5) {',
  '    let q = r / P.noiseTile * vec2f(cos(2.0 * PI * u), sin(2.0 * PI * u));',
  '    return vec3f(q, up + P.noiseStairs * (0.2451 * q.x + 0.4302 * q.y));',
  '  }',
  '  let wide = P.noiseStretch * P.billowTilesAround * log(r / P.diskIn) / (2.0 * PI);',
  '  let across = select(v * 3.0, wide, P.noiseMap > 0.5);',
  '  return vec3f(u * P.billowTilesAround, across, up + P.noiseStairs * u + 0.43 * across * sign(P.noiseStairs));',
  '}',
  '',
  'fn cloudNoise(coord: vec3f) -> vec2f {',
  '  if (P.noiseFilter > 0.5) {',
  '    return filteredNoise(coord);',
  '  }',
  '  var billow = textureSampleLevel(noiseTex, samp, coord, 0.0).r;',
  '  if (P.billowDetail > 0.0) {',
  '    let detail = textureSampleLevel(noiseTex, samp, coord * 5.0 + vec3f(0.37, 0.61, 0.23), 0.0).r;',
  '    billow = mix(billow, detail, P.billowDetail);',
  '  }',
  '  return vec2f(billow, 0.0);',
  '}',
  '',
  // noiseMap 3: with twice the radius, twice the count of tiles around the disk. Two of these rings are mixed, and the
  // division by the root of the squares gives the mix the spread of one of them.
  'fn ringNoise(y: f32, u: f32, r: f32) -> vec2f {',
  '  let ring = log2(max(r / P.diskIn, 1.0));',
  '  let k = floor(ring);',
  '  let f = ring - k;',
  '  let around = u * P.billowTilesAround * exp2(k);',
  '  let across = P.noiseStretch * r * P.billowTilesAround / (2.0 * PI * P.diskIn);',
  '  let up = y / P.billowTileHeight + P.noiseStairs * u + 0.43 * across;',
  '  let a = cloudNoise(vec3f(around, across, up + 0.43 * k));',
  '  let b = cloudNoise(vec3f(2.0 * around, across, up + 0.43 * k + 0.43));',
  '  let root = sqrt((1.0 - f) * (1.0 - f) + f * f);',
  '  let noise = mix(a.x, b.x, f);',
  '  return vec2f(NOISE_MEAN + (noise - NOISE_MEAN) / root, length(vec2f((1.0 - f) * a.y, f * b.y)) / root);',
  '}',
  '',
  'fn billowDensity(y: f32, u: f32, v: f32, half: f32) -> f32 {',
  '  if (P.noiseMap > 2.5) {',
  '    return softRamp(ringNoise(y, u, P.diskIn + v * (P.diskOut - P.diskIn)), 1.0 - abs(y) / half);',
  '  }',
  '  var coord = vec3f(u * P.billowTilesAround, v * 3.0, y / P.billowTileHeight);',
  '  if (P.noiseMap + P.noiseStairs > 0.0) {',
  '    coord = noisePlace(y, u, v);',
  '  }',
  '  if (P.noiseFilter > 0.5) {',
  '    return softRamp(filteredNoise(coord), 1.0 - abs(y) / half);',
  '  }',
  '  let billow = cloudNoise(coord).x;',
  '  let depth = 1.0 - abs(y) / half + P.billowAmp * (billow - P.billowMean);',
  '  return clamp(depth * P.billowSharp, 0.0, 1.0);',
  '}',
  '',
  'fn diskU(p: vec3f) -> f32 {',
  '  return 0.5 + atan2(p.z, p.x) / (2.0 * PI);',
  '}',
  '',
  // ---- part E: redshift, blackbody color, Novikov-Thorne temperature
  'fn blackbody4(T: f32) -> vec4f {',
  '  if (T <= 631.0) {',
  '    return vec4f(0.0);',
  '  }',
  '  let x = (log2(T) * 0.30103 - 2.8) / 4.2 * 511.0;',
  '  if (x >= 511.0) {',
  '    return tab[511] * (T / 1e7);',
  '  }',
  '  let i = u32(x);',
  '  return mix(tab[i], tab[i + 1u], x - f32(i));',
  '}',
  '',
  'fn blackbody(T: f32) -> vec3f {',
  '  return blackbody4(T).rgb;',
  '}',
  '',
  // temperature as a fraction of the peak, from the flux table (log-spaced from the ISCO to the outer edge)
  'fn ntTemp(r: f32) -> f32 {',
  '  let u = log(r / P.isco) / log(P.diskOut / P.isco);',
  '  if (u <= 0.0) {',
  '    return 0.0;',
  '  }',
  '  let x = min(u, 1.0) * 255.0;',
  '  let i = min(u32(x), 254u);',
  '  let F = mix(tab[512u + i].x, tab[513u + i].x, x - f32(i));',
  '  return sqrt(sqrt(max(F, 0.0)));',
  '}',
  '',
  // gas inside the ISCO falls in with the energy and angular momentum of the ISCO orbit (equatorial geodesic)
  // r^2 E_gas = (Pg Pp - s sqrt(Rg Rp)) / Delta - (aE - L)(a - L_photon), with s the traced photon's radial direction
  // (the traced gas moves outward). Both terms of the fraction grow as 1 / Delta near the horizon; for s = +1 they
  // nearly cancel, so that case multiplies through by (Pg Pp + sqrt(Rg Rp)). Rg and Rp are clamped at 0 the same way
  // in both forms, so a sample a straight segment puts slightly outside the photon's allowed radii stays consistent.
  'fn plungeShift(r: f32, a: f32) -> f32 {',
  '  let M = 0.5;',
  '  let E = P.iscoE;',
  '  let L = P.iscoL;',
  '  let r2 = r * r;',
  '  let Dl = r2 - 2.0 * M * r + a * a;',
  '  if (Dl <= 1e-4) {',
  '    return 0.0;',
  '  }',
  '  let Pg = E * (r2 + a * a) - a * L;',
  '  let Kg = r2 + (L - a * E) * (L - a * E);',
  '  let Pp = r2 + a * a - a * gL;',
  '  let Kp = gQ + (gL - a) * (gL - a);',
  '  let Rg = max(Pg * Pg - Dl * Kg, 0.0);',
  '  let Rp = max(Pp * Pp - Dl * Kp, 0.0);',
  '  let root = sqrt(Rg * Rp);',
  '  var radial = (Pg * Pp + root) / Dl;',
  '  if (gRadSign > 0.0) {',
  '    radial = (Pg * Pg * Pp * Pp - Rg * Rp) / (Dl * max(Pg * Pp + root, 1e-12));',
  '  }',
  '  let Eg = (radial - (a * E - L) * (a - gL)) / r2;',
  '  if (Eg <= 0.0) {',
  '    return 0.0;',
  '  }',
  '  return gEcam / Eg;',
  '}',
  '',
  // g = E_camera / E_gas for gas at pos: at rest (shiftMode 1) or on circular orbits (2), in the traced (time-reversed)
  // spacetime, where the gas orbits backward: Omega = -sqrt(M) / (r^1.5 - a sqrt(M)) with the traced spin a.
  // rOrbit > 0: the point moves rigidly with the orbit at that radius (a tidally locked planet); else its own radius's orbit
  'fn gasShift(pos: vec3f, rOrbit: f32) -> f32 {',
  '  if (P.shiftMode < 0.5 || gKerr < 0.5) {',
  '    return 1.0;',
  '  }',
  '  let M = 0.5;',
  '  let a = gA;',
  '  let q = pos.zxy;',
  '  let r = kerrRD(q, a * a).x;',
  '  let ct = clamp(q.z / r, -1.0, 1.0);',
  '  let s2 = 1.0 - ct * ct;',
  '  let r2 = r * r;',
  '  let Sg = r2 + a * a * ct * ct;',
  '  let gtt = -(1.0 - 2.0 * M * r / Sg);',
  '  if (P.shiftMode < 1.5) {',
  '    if (gtt >= 0.0) {',
  '      return 0.0;',
  '    }',
  '    return gEcam * sqrt(-gtt);',
  '  }',
  '  if (P.plunge > 0.0 && r < P.isco) {',
  '    return plungeShift(r, a);',
  '  }',
  '  let gtp = -2.0 * M * a * r * s2 / Sg;',
  '  let gpp = (r2 + a * a + 2.0 * M * a * a * r * s2 / Sg) * s2;',
  '  let sm = sqrt(M);',
  '  var ro = r;',
  '  if (rOrbit > 0.0) {',
  '    ro = rOrbit;',
  '  }',
  '  let Om = -sm / (ro * sqrt(ro) - a * sm);',
  '  let den = -(gtt + 2.0 * gtp * Om + gpp * Om * Om);',
  '  if (den <= 0.0) {',
  '    return 0.0;',
  '  }',
  '  return gEcam * sqrt(den) / (1.0 - Om * gL);',
  '}',
  '',
  // diverging map of g for view 5: red below 1, white at 1, blue above (display colors)
  'fn shiftColor(g: f32) -> vec3f {',
  '  let t = clamp(log2(max(g, 1e-6)) / P.gRange, -1.0, 1.0);',
  '  let w = vec3f(0.96, 0.95, 0.93);',
  '  if (t >= 0.0) {',
  '    return mix(mix(w, vec3f(0.42, 0.66, 1.0), clamp(t * 2.0, 0.0, 1.0)), vec3f(0.12, 0.25, 0.85), clamp(t * 2.0 - 1.0, 0.0, 1.0));',
  '  }',
  '  return mix(mix(w, vec3f(1.0, 0.62, 0.38), clamp(-t * 2.0, 0.0, 1.0)), vec3f(0.78, 0.12, 0.08), clamp(-t * 2.0 - 1.0, 0.0, 1.0));',
  '}',
  '',
  // gas density factor inside the ISCO: none for the physical disk (or with iscoEdge) unless plunging gas is switched on
  'fn innerFactor(sp: vec3f, r: f32) -> f32 {',
  '  if ((P.colorMix <= 0.0 && P.iscoEdge < 0.5) || blRadius(sp, r) >= P.isco) {',
  '    return 1.0;',
  '  }',
  '  return P.plunge;',
  '}',
  '',
  // Boyer-Lindquist radius of a disk sample for the physical disk (r is the cylindrical world radius, which is
  // sqrt(r_BL^2 + a^2) in the equatorial plane of a spinning hole)
  'fn blRadius(sp: vec3f, r: f32) -> f32 {',
  '  if (gKerr < 0.5) {',
  '    return r;',
  '  }',
  '  return kerrRD(sp.zxy, gA * gA).x;',
  '}',
  '',
  // light from the gas at sp, as the camera sees it: part C colors (times g^beamPow), a blackbody at g T, or the g map
  'fn gasLight(sp: vec3f, r: f32, v: f32, u: f32, height: f32, grad: vec4f) -> vec3f {',
  '  let lum = pow(diskLuminance(u, v, height), P.texContrast);',
  '  let view5 = u32(P.view + 0.5) == 5u;',
  '  if (P.shiftMode < 0.5 && P.colorMix <= 0.0 && !view5) {',
  '    return grad.rgb * diskBrightness(r) * lum * P.emission;',
  '  }',
  '  let g = pow(max(gasShift(sp, 0.0), 1e-6), P.shiftAmount);',
  '  gLast = g;',
  '  if (view5) {',
  '    return shiftColor(g);',
  '  }',
  '  var c = vec3f(0.0);',
  '  if (P.colorMix < 1.0) {',
  '    c = grad.rgb * diskBrightness(r) * lum * P.emission * pow(g, P.beamPow);',
  '  }',
  '  if (P.colorMix > 0.0) {',
  '    let rb = blRadius(sp, r);',
  '    var T = pow(ntTemp(rb), P.tempSlope) * P.tPeak;',
  '    if (rb < P.isco) {',
  '      T = P.plungeTemp * P.tPeak;',
  '    }',
  '    var bb = blackbody(g * T);',
  // shiftBright < 1 keeps the luminance of the unshifted blackbody: the color changes, the brightness does not
  '    if (P.shiftBright < 1.0) {',
  '      let y1 = blackbody4(g * T).w;',
  '      bb *= mix(blackbody4(T).w / max(y1, 1e-30), 1.0, P.shiftBright);',
  '    }',
  '    c = mix(c, bb * P.bbNorm * lum * P.emission, P.colorMix);',
  '  }',
  '  return c;',
  '}',
  '',
  'fn noteShift(weight: f32) {',
  '  if (weight > 0.02) {',
  '    gMin = min(gMin, gLast);',
  '    gMax = max(gMax, gLast);',
  '  }',
  '}',
  '',
  'struct March { color: vec3f, T: f32, offset: f32, samples: u32, crossings: u32, firstHit: u32, planetHits: u32, };',
  '',
  // lesson C14: slide the footprint along the ray onto the plane y = const, and measure it in texels of the disk texture
  'fn footprintOnDisk(sp: vec3f, r: f32, dir: vec3f, weight: f32) {',
  '  gLod = 0.0;',
  '  gTapUv = vec2f(0.0);',
  '  if (P.diskFilter < 0.5 && P.view < 5.5) {',
  '    return;',
  '  }',
  '  let slope = select(min(dir.y, -0.02), max(dir.y, 0.02), dir.y >= 0.0);',
  '  let a = gSide - dir * (gSide.y / slope);',
  '  let b = gPlane - dir * (gPlane.y / slope);',
  '  let er = sp.xz / r;',
  '  let ep = vec2f(-er.y, er.x);',
  '  let toUv = vec2f(1.0 / (2.0 * PI * r), 1.0 / (P.diskOut - P.diskIn));',
  '  let auv = vec2f(dot(a.xz, ep), dot(a.xz, er)) * toUv;',
  '  let buv = vec2f(dot(b.xz, ep), dot(b.xz, er)) * toUv;',
  '  let size = vec2f(textureDimensions(diskTex));',
  '  let at = auv * size;',
  '  let bt = buv * size;',
  '  let la = length(at);',
  '  let lb = length(bt);',
  '  let longest = max(max(la, lb), 1e-6);',
  '  let shortest = abs(at.x * bt.y - at.y * bt.x) / longest;',
  '  if (gTexels == 0.0 && weight > 0.02) {',
  '    gTexels = longest;',
  '  }',
  '  if (P.diskFilter < 0.5) {',
  '    return;',
  '  }',
  '  if (P.diskFilter < 1.5) {',
  '    gLod = log2(max(1.0, longest));',
  '    return;',
  '  }',
  '  gTap = fract(gTap + 0.61803399);',
  '  gLod = log2(max(1.0, max(shortest, 0.5 * longest)));',
  '  gTapUv = select(buv, auv, la > lb) * min(1.0, 128.0 / longest) * 0.25 * gTap;',
  '}',
  '',
  '// The number from 0 to 1 that shifts the first disk sample of this pixel (lesson C15).',
  'fn pixelNoise(id: vec2u) -> f32 {',
  '  var n = 0.0;',
  '  if (P.noiseKind < 0.5) {',
  '    n = fract(52.9829189 * fract(0.06711056 * f32(id.x) + 0.00583715 * f32(id.y)));',
  '  } else if (P.noiseKind < 1.5) {',
  '    n = hash13(vec3f(vec2f(id), 7.0));',
  '  } else {',
  '    n = textureLoad(blueTex, id % textureDimensions(blueTex), 0).r;',
  '  }',
  '  return fract(n + P.noiseAdd);',
  '}',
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
  '  let alpha = clamp(grad.a * outerFade(v) * innerFactor(hit, r), 0.0, 1.0);',
  '  footprintOnDisk(hit, r, normalize(b - a), alpha * (*m).T);',
  '  let emission = gasLight(hit, r, v, diskU(hit), 0.0, grad);',
  '  noteShift(alpha * (*m).T);',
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
  // Lesson E11: the length that the moving gas sees for each unit of length on the map, E_gas dlambda / |dx|.
  'fn gasPath(sp: vec3f) -> f32 {',
  '  if (P.gasMotion < 0.5 || gKerr < 0.5) {',
  '    return 1.0;',
  '  }',
  '  return gPathScale * gEcam / max(gasShift(sp, 0.0), 1e-4);',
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
  '          density = billowAt(sp, u, v, half);',
  '        } else {',
  '          density = clamp((1.0 - abs(height)) * P.billowSharp, 0.0, 1.0);',
  '        }',
  '        if (density > 0.0) {',
  '          let grad = diskGradient(v);',
  '          density *= grad.a * outerFade(v) * innerFactor(sp, r);',
  '          if (density > 0.0) {',
  '            footprintOnDisk(sp, r, dir, density);',
  '            let emission = gasLight(sp, r, v, u, height, grad);',
  '            let st = exp(-density * P.extinction * stepDisk * gasPath(sp));',
  '            noteShift((1.0 - st) * (*m).T);',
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
  '  var lit = albedo * vec3f(1.0, 0.55, 0.25) * (light * 2.2 + 0.03);',
  '  if (P.shiftMode > 0.5 || u32(P.view + 0.5) == 5u) {',
  '    let g = pow(max(gasShift(p, kerrRD(c.zxy, gA * gA).x), 1e-6), P.shiftAmount);',
  '    gLast = g;',
  '    noteShift((*m).T);',
  '    if (u32(P.view + 0.5) == 5u) {',
  '      lit = shiftColor(g);',
  '    } else {',
  '      lit *= pow(g, mix(P.beamPow, 4.0, P.colorMix));',
  '    }',
  '  }',
  '  (*m).color += lit * (*m).T;',
  '  (*m).T = 0.0;',
  '  (*m).planetHits += 1u;',
  '}',
  '',
  '// Everything a straight segment of the ray meets: the planet (which cuts the disk march short), the disk, plane crossings.',
  'fn segment(prev: vec3f, pos: vec3f, m: ptr<function, March>) {',
  '  var segEnd = pos;',
  '  var tp = -1.0;',
  '  if (P.planetOn > 0.5 && gPlanetNear) {',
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
  // Carter's constant of the photon (E = 1) at the Kerr-Schild state (q, p), lesson D13
  'fn photonQ(q: vec3f, p: vec3f, a: f32, r: f32) -> f32 {',
  '  let c = q.z / r;',
  '  let s2 = max(1e-8, 1.0 - c * c);',
  '  let s = sqrt(s2);',
  '  let pth = (c / s) * (q.x * p.x + q.y * p.y) - r * s * p.z;',
  '  let L = q.x * p.y - q.y * p.x;',
  '  return pth * pth + c * c * (L * L / s2 - a * a);',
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
  '// Squared radius below which a captured ray stops (lesson C4): the smallest radius anything visible can be at.',
  'fn earlyExitR2(captured: bool) -> f32 {',
  '  var exitR2 = -1.0;',
  '  if (P.earlyExit > 0.5 && captured) {',
  '    exitR2 = 1e30;',
  '    if (P.diskMode > 0.5) {',
  '      exitR2 = P.diskIn * P.diskIn;',
  '    }',
  '    if (P.planetOn > 0.5) {',
  '      let rp = max(length(P.planetPos) - P.planetR, 1.0);',
  '      exitR2 = min(exitR2, rp * rp);',
  '    }',
  '    if (P.exitRadius > 0.0) {',
  '      exitR2 = P.exitRadius * P.exitRadius;',
  '    }',
  '  }',
  '  return exitR2;',
  '}',
  '',
  '// stepSize for integrator 4: the same rule from the radius r and h = |pos x vel|.',
  'fn stepSizeInPlane(r: f32, h: f32) -> f32 {',
  '  if (r > P.farR) {',
  '    return P.stepFar;',
  '  }',
  '  let rEff = min(max(r, h), 1.5 * r);',
  '  let t = clamp((rEff - 1.5) / (P.diskOut - 1.5), 0.0, 1.0);',
  '  return mix(P.stepMin, P.stepMax, t);',
  '}',
  '',
  '// The orbit equation u\'\' = 1.5 u^2 - u (lesson B8, rs = 1).',
  'fn binetAccel(u: f32) -> f32 {',
  '  return u * (1.5 * u - 1.0);',
  '}',
  '',
  '// Direction of motion at angle phi (cs = cos, sin) for u = 1/r and w = du/dphi.',
  'fn inPlaneDir(ex: vec3f, ey: vec3f, cs: vec2f, u: f32, w: f32) -> vec3f {',
  '  let radial = cs.x * ex + cs.y * ey;',
  '  let tangential = -cs.y * ex + cs.x * ey;',
  '  return normalize(u * tangential - w * radial);',
  '}',
  '',
  '@compute @workgroup_size(8, 8)',
  'fn main(@builtin(global_invocation_id) id: vec3u) {',
  '  let res = vec2u(P.res);',
  '  if (id.x >= res.x || id.y >= res.y) {',
  '    return;',
  '  }',
  '  let ndc = (vec2f(id.xy) + 0.5 + P.subPixel) / P.res * 2.0 - 1.0;',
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
  '  gTap = pixelNoise(id.xy);',
  '  gTapN = vec2f(gTap, fract(gTap * 7.0 + 0.3));',
  '  m.offset = select(0.0, gTap, P.jitter > 0.5) * P.diskStepMax;',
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
  '    let exitR2 = earlyExitR2(captured);',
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
  '  } else if (integ == 4u) {',
  '    let exitR2 = earlyExitR2(captured);',
  '    let ex = pos / rc;',
  '    var h = sqrt(h2);',
  '    var nrm = L0;',
  // a ray aimed straight at or away from the hole has no plane of its own: any plane containing it
  '    if (h < 1e-6) {',
  '      nrm = cross(ex, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(ex.y) < 0.9));',
  '      h = 1e-6;',
  '    }',
  '    nrm = normalize(nrm);',
  '    let ey = cross(nrm, ex);',
  '    gPlanetNear = abs(dot(P.planetPos, nrm)) < P.planetR;',
  '    var u = 1.0 / rc;',
  '    var w = -dot(ex, vel) / h;',
  '    var phi = 0.0;',
  '    var cs = vec2f(1.0, 0.0);',
  // lesson C14: how u and w change when the ray turns a little inside its plane, per radian
  '    let sinA = max(h / rc, 1e-4);',
  '    let pixelAngle = 2.0 * P.fovTan / P.res.y;',
  '    let track = P.diskFilter > 0.5 || P.noiseFilter > 0.5 || P.view > 5.5;',
  '    var du = 0.0;',
  '    var dw = 1.0 / (rc * sinA * sinA);',
  '    for (var i = 0u; i < maxSteps; i++) {',
  '      if (u > 1.0) { outcome = 1u; break; }',
  '      if (u * u * exitR2 > 1.0) { outcome = 4u; break; }',
  '      if (u * P.escapeR < 1.0) { outcome = 2u; break; }',
  '      let prev = pos;',
  '      let dphi = stepSizeInPlane(1.0 / u, h) * h * u * u;',
  '      let k1u = w;',
  '      let k1w = binetAccel(u);',
  '      let k2u = w + 0.5 * dphi * k1w;',
  '      let k2w = binetAccel(u + 0.5 * dphi * k1u);',
  '      let k3u = w + 0.5 * dphi * k2w;',
  '      let k3w = binetAccel(u + 0.5 * dphi * k2u);',
  '      let k4u = w + dphi * k3w;',
  '      let k4w = binetAccel(u + dphi * k3u);',
  '      if (track) {',
  '        let half = 0.5 * dphi;',
  '        let a1 = dw;',
  '        let b1 = (3.0 * u - 1.0) * du;',
  '        let a2 = dw + half * b1;',
  '        let b2 = (3.0 * (u + half * k1u) - 1.0) * (du + half * a1);',
  '        let a3 = dw + half * b2;',
  '        let b3 = (3.0 * (u + half * k2u) - 1.0) * (du + half * a2);',
  '        let a4 = dw + dphi * b3;',
  '        let b4 = (3.0 * (u + dphi * k3u) - 1.0) * (du + dphi * a3);',
  '        du = du + (dphi / 6.0) * (a1 + 2.0 * a2 + 2.0 * a3 + a4);',
  '        dw = dw + (dphi / 6.0) * (b1 + 2.0 * b2 + 2.0 * b3 + b4);',
  '      }',
  '      u = u + (dphi / 6.0) * (k1u + 2.0 * k2u + 2.0 * k3u + k4u);',
  '      w = w + (dphi / 6.0) * (k1w + 2.0 * k2w + 2.0 * k3w + k4w);',
  '      phi = phi + dphi;',
  '      cs = vec2f(cos(phi), sin(phi));',
  '      pos = (cs.x * ex + cs.y * ey) / max(u, 0.5 / P.escapeR);',
  '      steps += 1u;',
  '      if (track) {',
  '        gSide = nrm * (abs(cs.y) / (u * sinA) * pixelAngle);',
  '        gPlane = cross(nrm, inPlaneDir(ex, ey, cs, u, w)) * (abs(du) / (u * sqrt(u * u + w * w)) * pixelAngle);',
  '      }',
  '      segment(prev, pos, &m);',
  '      if (m.T < P.frameCutoff) { outcome = 3u; break; }',
  '    }',
  '    vel = inPlaneDir(ex, ey, cs, u, w);',
  '  } else {',
  '    let M = 0.5;',
  '    let a = -P.kerrSign * clamp(P.spin, -0.999, 0.999) * M;',
  '    let rH = M + sqrt(M * M - a * a);',
  '    var q = pos.zxy;',
  '    let n = dir.zxy;',
  '    let c0 = kerrDeriv(q, n, a);',
  '    var p = vec3f(0.0);',
  '    var startOk = c0.r >= rH;',
  '    if (P.camMode > 0.5) {',
  // camera carried by an observer: photon 4-momentum u + n_i e_i in the traced Kerr-Schild chart, index lowered
  '      let cd = normalize(vec3f(ndc.x * P.fovTan * P.aspect, -ndc.y * P.fovTan, 1.0));',
  '      let pu = P.e0 + cd.x * P.e1 + cd.y * P.e2 + cd.z * P.e3;',
  '      let kp = pu.x + dot(c0.k, pu.yzw);',
  '      let cn = pu.x - c0.f * kp;',
  '      if (cn <= 0.0) {',
  '        startOk = false;',
  '      } else {',
  '        p = (pu.yzw + c0.f * kp * c0.k) / cn;',
  '        gEcam = 1.0 / cn;',
  '      }',
  '    } else if (c0.f > 0.999) {',
  '      startOk = false;',
  '    } else {',
  '      let kn = dot(c0.k, n);',
  '      let speed = inverseSqrt(1.0 - c0.f * (1.0 - kn * kn));',
  '      let s0 = (1.0 + speed * kn) / (1.0 - c0.f);',
  '      p = speed * n + c0.f * s0 * c0.k;',
  '      gEcam = inverseSqrt(1.0 - c0.f);',
  '    }',
  '    if (!startOk) {',
  '      outcome = 1u;',
  '    } else {',
  '      gKerr = 1.0;',
  '      gA = a;',
  '      gL = q.x * p.y - q.y * p.x;',
  '      gQ = photonQ(q, p, a, c0.r);',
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
  '        if (P.plunge > 0.0) {',
  '          gRadSign = select(-1.0, 1.0, kerrRD(q, a * a).x > d1.r);',
  '        }',
  '        gPathScale = dt / max(length(q.yzx - prev), 1e-9);',
  '        segment(prev, q.yzx, &m);',
  '        if (m.T < P.frameCutoff) { outcome = 3u; break; }',
  '      }',
  '      if (outcome == 0u) {',
  '        vel = kerrDeriv(q, p, a).dq.yzx;',
  '      }',
  '    }',
  '  }',
  '  let view = u32(P.view + 0.5);',
  '  if (outcome == 0u || outcome == 2u) {',
  '    if (view == 5u) {',
  '      m.color += shiftColor(gEcam) * 0.5 * m.T;',
  '    } else {',
  '      m.color += sky(normalize(vel)) * pow(gEcam, P.skyBeam) * m.T;',
  '    }',
  '  }',
  '  var outc = m.color;',
  '  if (outcome == 0u && P.markExhausted > 0.5) { outc = vec3f(1.0, 0.0, 1.0); }',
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
  '  } else if (view == 6u) {',
  '    outc = vec3f(0.02);',
  '    if (gTexels > 0.0) { outc = heat(log2(max(gTexels, 1.0)) / 7.0); }',
  '  }',
  '  textureStore(outTex, vec2i(id.xy), vec4f(outc, 1.0));',
  '  atomicAdd(&stats[0], steps);',
  '  atomicAdd(&stats[1], m.samples);',
  '  if (captured) { atomicAdd(&stats[2], 1u); }',
  '  atomicAdd(&stats[3u + outcome], 1u);',
  '  atomicMax(&stats[8], steps);',
  '  atomicAdd(&stats[9], m.planetHits);',
  '  if (gMax >= 0.0) {',
  '    atomicMin(&stats[10], u32(clamp(gMin, 0.0, 400.0) * 10000.0));',
  '    atomicMax(&stats[11], u32(clamp(gMax, 0.0, 400.0) * 10000.0));',
  '  }',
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
  'struct CP { exposure: f32, tonemap: f32, bloom: f32, view: f32, ringR: f32, aspect: f32, gain: f32, mid: f32, };',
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
  '  if (C.gain > 0.0) {',
  '    c = clamp((c - vec3f(C.mid)) * C.gain + 0.5, vec3f(0.0), vec3f(1.0));',
  '  }',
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

// Adds one traced frame to the average; the blend constant is its weight.
var BH_ACC_WGSL = [
  '@group(0) @binding(0) var src: texture_2d<f32>;',
  '',
  '@vertex',
  'fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {',
  '  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);',
  '}',
  '',
  '@fragment',
  'fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {',
  '  return textureLoad(src, vec2i(p.xy), 0);',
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

// ------------------------------------------------------------------ part E: tables, orbits and observers

// CIE 1931 color matching functions, multi-lobe Gaussian fit (Wyman, Sloan and Shirley 2013); wavelength in nm.
function bhCmfLobe(x, mu, s1, s2) {
  var t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

function bhCmf(l) {
  return [
    1.056 * bhCmfLobe(l, 599.8, 37.9, 31.0) + 0.362 * bhCmfLobe(l, 442.0, 16.0, 26.7) - 0.065 * bhCmfLobe(l, 501.1, 20.4, 26.2),
    0.821 * bhCmfLobe(l, 568.8, 46.9, 40.5) + 0.286 * bhCmfLobe(l, 530.9, 16.3, 31.1),
    1.217 * bhCmfLobe(l, 437.0, 11.8, 36.0) + 0.681 * bhCmfLobe(l, 459.0, 26.0, 13.8)
  ];
}

// Planck's law per unit wavelength, without the constant 2 h c^2 (wavelength in nm, T in K).
function bhPlanck(lnm, T) {
  var l = lnm * 1e-9;
  var x = 0.0143877735 / (l * T);
  if (x > 700) {
    return 0;
  }
  return 1 / (l * l * l * l * l * (Math.exp(x) - 1));
}

// CIE XYZ of a blackbody at T, integrated from 360 to 830 nm, in units where Y(6500 K) = 1.
function bhBlackbodyXYZ(T) {
  var X = 0;
  var Y = 0;
  var Z = 0;
  var l;
  for (l = 360; l <= 830; l += 5) {
    var b = bhPlanck(l, T);
    var c = bhCmf(l);
    X += b * c[0];
    Y += b * c[1];
    Z += b * c[2];
  }
  if (!BH.bbRef) {
    BH.bbRef = 1;
    BH.bbRef = bhBlackbodyXYZ(6500)[1];
  }
  return [X / BH.bbRef, Y / BH.bbRef, Z / BH.bbRef];
}

// Linear sRGB (D65) from CIE XYZ.
function bhXYZToRGB(c) {
  return [
    3.2406 * c[0] - 1.5372 * c[1] - 0.4986 * c[2],
    -0.9689 * c[0] + 1.8758 * c[1] + 0.0415 * c[2],
    0.0557 * c[0] - 0.2040 * c[1] + 1.0570 * c[2]
  ];
}

// 512 entries of (linear sRGB clamped at 0, luminance Y), log10 T from 2.8 to 7.
function bhBlackbodyTable() {
  if (BH.bbTable) {
    return BH.bbTable;
  }
  var t = new Float32Array(512 * 4);
  var i;
  for (i = 0; i < 512; i++) {
    var T = Math.pow(10, 2.8 + 4.2 * i / 511);
    var xyz = bhBlackbodyXYZ(T);
    var rgb = bhXYZToRGB(xyz);
    t[i * 4] = Math.max(0, rgb[0]);
    t[i * 4 + 1] = Math.max(0, rgb[1]);
    t[i * 4 + 2] = Math.max(0, rgb[2]);
    t[i * 4 + 3] = xyz[1];
  }
  BH.bbTable = t;
  return t;
}

// Luminance of a blackbody at T on the table's scale (Y(6500 K) = 1).
function bhBlackbodyY(T) {
  var t = bhBlackbodyTable();
  var x = (Math.log(T) / Math.LN10 - 2.8) / 4.2 * 511;
  if (x <= 0) {
    return t[3];
  }
  if (x >= 511) {
    return t[511 * 4 + 3] * T / 1e7;
  }
  var i = Math.floor(x);
  var f = x - i;
  return t[i * 4 + 3] * (1 - f) + t[(i + 1) * 4 + 3] * f;
}

// Innermost stable circular orbit of gas turning in the +phi direction around a hole of signed spin a (prograde if
// a >= 0), and that orbit's energy E, angular momentum |L| and angular velocity Omega per unit mass.
function bhIsco(a, M) {
  var x = Math.min(1, Math.abs(a) / M);
  var z1 = 1 + Math.cbrt(1 - x * x) * (Math.cbrt(1 + x) + Math.cbrt(1 - x));
  var z2 = Math.sqrt(3 * x * x + z1 * z1);
  var root = Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return M * (3 + z2 + (a >= 0 ? -root : root));
}

function bhCircular(r, a, M) {
  var sm = Math.sqrt(M);
  var r12 = Math.sqrt(r);
  var r32 = r * r12;
  var den = Math.sqrt(r32 - 3 * M * r12 + 2 * a * sm);
  var r34 = Math.pow(r, 0.75);
  return {
    E: (r32 - 2 * M * r12 + a * sm) / (r34 * den),
    L: sm * (r * r - 2 * a * Math.sqrt(M * r) + a * a) / (r34 * den),
    Omega: sm / (r32 + a * sm)
  };
}

// The ISCO of the renderer's hole (r_s = 1) for a spin slider value, in r_s.
function bhIscoRs(spin) {
  return bhIsco(Math.max(-0.999, Math.min(0.999, spin)) * 0.5, 0.5);
}

// Novikov-Thorne flux (Page and Thorne 1974) relative to its peak, on 256 radii log-spaced from the ISCO to rOut,
// for gas turning in the +phi direction around spin a (M = 0.5 in the renderer).
function bhFluxTable(a, M, rOut) {
  var rIn = bhIsco(a, M);
  var n = 4096;
  var lr = Math.log(rOut / rIn);
  var rr = new Float64Array(n + 1);
  var F = new Float64Array(n + 1);
  var i;
  var integral = 0;
  var prevW = 0;
  var prevR = rIn;
  var dr = 1e-5 * M;
  for (i = 0; i <= n; i++) {
    var r = rIn * Math.exp(lr * i / n);
    rr[i] = r;
    var o = bhCircular(r, a, M);
    var op = bhCircular(r + dr, a, M);
    var om = bhCircular(Math.max(r - dr, rIn * (1 + 1e-9)), a, M);
    var dL = (op.L - om.L) / (r + dr - Math.max(r - dr, rIn * (1 + 1e-9)));
    var dO = (op.Omega - om.Omega) / (r + dr - Math.max(r - dr, rIn * (1 + 1e-9)));
    var em = o.E - o.Omega * o.L;
    var w = em * dL;
    if (i > 0) {
      integral += 0.5 * (w + prevW) * (r - prevR);
    }
    prevW = w;
    prevR = r;
    F[i] = Math.max(0, -dO / (em * em * r) * integral);
  }
  var peak = 0;
  for (i = 0; i <= n; i++) {
    peak = Math.max(peak, F[i]);
  }
  var out = new Float32Array(256);
  for (i = 0; i < 256; i++) {
    var x = i / 255 * n;
    var j = Math.min(n - 1, Math.floor(x));
    var f = x - j;
    out[i] = (F[j] * (1 - f) + F[j + 1] * f) / peak;
  }
  return { rIn: rIn, flux: out, peakR: rr[0] };
}

// Kerr-Schild metric pieces at the chart point q (spin axis q.z): f and the covariant null vector k = (1, kx, ky, kz).
function bhKS(q, a, M) {
  var a2 = a * a;
  var w = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] - a2;
  var D = Math.sqrt(w * w + 4 * a2 * q[2] * q[2]);
  var r = Math.sqrt(Math.max(0, 0.5 * (w + D)));
  var S = r * r + a2;
  var f = 2 * M * r * r * r / (r * r * r * r + a2 * q[2] * q[2]);
  return { r: r, f: f, k: [1, (r * q[0] + a * q[1]) / S, (r * q[1] - a * q[0]) / S, q[2] / r] };
}

// Scalar product of two 4-vectors (t, x, y, z) with g = eta + f k k.
function bhDot4(m, u, v) {
  var ku = m.k[0] * u[0] + m.k[1] * u[1] + m.k[2] * u[2] + m.k[3] * u[3];
  var kv = m.k[0] * v[0] + m.k[1] * v[1] + m.k[2] * v[2] + m.k[3] * v[3];
  return -u[0] * v[0] + u[1] * v[1] + u[2] * v[2] + u[3] * v[3] + m.f * ku * kv;
}

function bhAdd4(u, v, s) {
  return [u[0] + s * v[0], u[1] + s * v[1], u[2] + s * v[2], u[3] + s * v[3]];
}

function bhScale4(u, s) {
  return [u[0] * s, u[1] * s, u[2] * s, u[3] * s];
}

// Orthonormal frame (u, right, up, forward) of the camera in the traced Kerr-Schild chart (spin aTr), for observer
// 1 static, 2 zero angular momentum, 3 orbiting with the gas, then boosted along forward by beta (the traced camera
// moves backward, lesson E8). Returns null if the observer cannot exist there. Also the observer's speed relative to
// the zero-angular-momentum observer.
function bhObserverFrame(B, observer, beta, aTr, M) {
  var q = [B.pos[2], B.pos[0], B.pos[1]];
  var m = bhKS(q, aTr, M);
  var dt = [1, 0, 0, 0];
  var dphi = [0, -q[1], q[0], 0];
  var gtt = bhDot4(m, dt, dt);
  var gtp = bhDot4(m, dt, dphi);
  var gpp = bhDot4(m, dphi, dphi);
  var omega = gpp > 1e-12 ? -gtp / gpp : 0;
  var rate = omega;
  if (observer === 1) {
    rate = 0;
  } else if (observer === 3) {
    var sm = Math.sqrt(M);
    rate = -sm / (m.r * Math.sqrt(m.r) - aTr * sm);
  }
  var u = [1, rate * dphi[1], rate * dphi[2], 0];
  var uu = gtt + 2 * rate * gtp + rate * rate * gpp;
  if (!(uu < -1e-9)) {
    return null;
  }
  u = bhScale4(u, 1 / Math.sqrt(-uu));
  var zamoU = [1, omega * dphi[1], omega * dphi[2], 0];
  zamoU = bhScale4(zamoU, 1 / Math.sqrt(-(gtt + 2 * omega * gtp + omega * omega * gpp)));
  var speed = Math.sqrt(Math.max(0, 1 - 1 / Math.pow(bhDot4(m, u, zamoU), 2)));
  function spatial(v) {
    return [0, v[2], v[0], v[1]];
  }
  function project(v, basis) {
    var w = v;
    var i;
    for (i = 0; i < basis.length; i++) {
      var e = basis[i];
      var c = bhDot4(m, w, e) / bhDot4(m, e, e);
      w = bhAdd4(w, e, -c);
    }
    return bhScale4(w, 1 / Math.sqrt(bhDot4(m, w, w)));
  }
  var e3 = project(spatial(B.fwd), [u]);
  if (beta) {
    var g = 1 / Math.sqrt(1 - beta * beta);
    var u2 = bhScale4(bhAdd4(u, e3, -beta), g);
    e3 = bhScale4(bhAdd4(e3, u, -beta), g);
    u = u2;
  }
  var e2 = project(spatial(B.up), [u, e3]);
  var e1 = project(spatial(B.right), [u, e3, e2]);
  return { u: u, e1: e1, e2: e2, e3: e3, r: m.r, f: m.f, speed: speed };
}

function bhHash(x, y, z, s) {
  var h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

// Size of the disk texture and how much each finer layer of streaks adds. A page can set other values before it creates
// its first picture (lesson C14 needs streaks as fine as those of a real 2048 x 1024 texture).
var BH_DISK = { W: 1024, H: 256, layers: 6, gain: 0.55 };

// One layer of streaks: random values on a grid of fu x (fv + 1) points, and its weight a.
function bhStreakLayer(fu, fv, layer, a) {
  var values = new Float64Array(fu * (fv + 1));
  var i;
  var j;
  for (j = 0; j <= fv; j++) {
    for (i = 0; i < fu; i++) {
      values[j * fu + i] = bhHash(i, j, layer, 7);
    }
  }
  return { fu: fu, fv: fv, a: a, values: values };
}

// Disk luminance, u around the disk (wraps), v across it. Streaks along the orbit, values 0.46 to 1.
function bhMakeDiskTexture() {
  var W = BH_DISK.W;
  var H = BH_DISK.H;
  var data = new Uint8Array(W * H * 4);
  var lattice = [];
  var o;
  for (o = 0; o < BH_DISK.layers; o++) {
    lattice.push(bhStreakLayer(6 << o, 20 << o, o, Math.pow(BH_DISK.gain, o)));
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
        var a = L.values[iv * L.fu + u0];
        var b = L.values[iv * L.fu + u1];
        var c = L.values[(iv + 1) * L.fu + u0];
        var d = L.values[(iv + 1) * L.fu + u1];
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

// The next mip level of an RGBA image: the mean of each 2 x 2 block.
function bhHalveImage(img) {
  var W = Math.max(1, img.W >> 1);
  var H = Math.max(1, img.H >> 1);
  var data = new Uint8Array(W * H * 4);
  var x;
  var y;
  var c;
  for (y = 0; y < H; y++) {
    for (x = 0; x < W; x++) {
      var x0 = Math.min(2 * x, img.W - 1);
      var x1 = Math.min(2 * x + 1, img.W - 1);
      var y0 = Math.min(2 * y, img.H - 1) * img.W;
      var y1 = Math.min(2 * y + 1, img.H - 1) * img.W;
      for (c = 0; c < 4; c++) {
        data[(y * W + x) * 4 + c] = Math.round((img.data[(y0 + x0) * 4 + c] + img.data[(y0 + x1) * 4 + c] + img.data[(y1 + x0) * 4 + c] + img.data[(y1 + x1) * 4 + c]) / 4);
      }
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
  return { N: N, data: bytes, levels: bhNoiseLevels(bytes, N), mean: mean / count, raw: { perlin: perlin, worley: w4, perlinWorley: pwAll, billow: billow } };
}

// The smaller copies of the noise (lesson C17). Red: the average of 2 x 2 x 2 texels of the copy before. Green: the
// standard deviation of all texels of the full size that one texel stands for, so how much detail the average has lost.
function bhNoiseLevels(bytes, N) {
  var count = N * N * N;
  var mean = new Float32Array(count);
  var square = new Float32Array(count);
  var i;
  for (i = 0; i < count; i++) {
    mean[i] = bytes[i * 4] / 255;
    square[i] = mean[i] * mean[i];
    bytes[i * 4 + 1] = 0;
  }
  var levels = [{ N: N, data: bytes }];
  var n = N;
  while (n > 1) {
    mean = bhHalveVolume(mean, n);
    square = bhHalveVolume(square, n);
    n /= 2;
    var d = new Uint8Array(n * n * n * 4);
    for (i = 0; i < n * n * n; i++) {
      d[i * 4] = Math.round(mean[i] * 255);
      d[i * 4 + 1] = Math.round(Math.sqrt(Math.max(0, square[i] - mean[i] * mean[i])) * 510);
      d[i * 4 + 3] = 255;
    }
    levels.push({ N: n, data: d });
  }
  var h = N / 2;
  for (i = 0; i < count; i++) {
    var x = i % N;
    var y = Math.floor(i / N) % N;
    var z = Math.floor(i / (N * N));
    bytes[i * 4 + 1] = Math.round(levels[1].data[(((z >> 1) * h + (y >> 1)) * h + (x >> 1)) * 4 + 1] / 2);
  }
  return levels;
}

function bhHalveVolume(a, n) {
  var h = n / 2;
  var out = new Float32Array(h * h * h);
  var x;
  var y;
  var z;
  var c;
  for (z = 0; z < h; z++) {
    for (y = 0; y < h; y++) {
      for (x = 0; x < h; x++) {
        var sum = 0;
        for (c = 0; c < 8; c++) {
          sum += a[((2 * z + (c >> 2)) * n + 2 * y + ((c >> 1) & 1)) * n + 2 * x + (c & 1)];
        }
        out[(z * h + y) * h + x] = sum / 8;
      }
    }
  }
  return out;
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
  var acc = device.createShaderModule({ code: BH_ACC_WGSL });
  var mean = { srcFactor: 'constant', dstFactor: 'one-minus-constant', operation: 'add' };
  BH.pipes = {
    trace: device.createComputePipeline({ layout: 'auto', compute: { module: trace, entryPoint: 'main' } }),
    down: device.createComputePipeline({ layout: 'auto', compute: { module: bloom, entryPoint: 'down' } }),
    blur: device.createComputePipeline({ layout: 'auto', compute: { module: bloom, entryPoint: 'blur' } }),
    acc: device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: acc, entryPoint: 'vs' },
      fragment: { module: acc, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: { color: mean, alpha: mean } }] },
      primitive: { topology: 'triangle-list' }
    }),
    show: device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: show, entryPoint: 'vs' },
      fragment: { module: show, entryPoint: 'fs', targets: [{ format: BH.format }] },
      primitive: { topology: 'triangle-list' }
    })
  };
  BH.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  BH.clampSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  var disk = bhMakeDiskTexture();
  var levels = 1 + Math.floor(Math.log(Math.max(disk.W, disk.H)) / Math.LN2 + 1e-6);
  var level;
  BH.diskTex = device.createTexture({ size: [disk.W, disk.H], mipLevelCount: levels, format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  for (level = 0; level < levels; level++) {
    device.queue.writeTexture({ texture: BH.diskTex, mipLevel: level }, disk.data, { bytesPerRow: disk.W * 4 }, [disk.W, disk.H]);
    disk = bhHalveImage(disk);
  }
  var blue = typeof BLUE_NOISE === 'undefined' ? { size: 1, bytes: new Uint8Array([128]) } : { size: BLUE_NOISE.size, bytes: blueNoiseBytes() };
  BH.blueTex = device.createTexture({ size: [blue.size, blue.size], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: BH.blueTex }, blue.bytes, { bytesPerRow: blue.size }, [blue.size, blue.size]);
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
  BH.noiseTex = BH.device.createTexture({ size: [n.N, n.N, n.N], mipLevelCount: n.levels.length, dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  var i;
  for (i = 0; i < n.levels.length; i++) {
    var s = n.levels[i].N;
    BH.device.queue.writeTexture({ texture: BH.noiseTex, mipLevel: i }, n.levels[i].data, { bytesPerRow: s * 4, rowsPerImage: s }, [s, s, s]);
  }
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
  this.runCount = 0;
  this.meanKey = '';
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
    ubuf: device.createBuffer({ size: 448, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    cbuf: device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bdown: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bh: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    bv: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    sbuf: device.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }),
    tbuf: device.createBuffer({ size: 768 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    rbuf: device.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  };
  device.queue.writeBuffer(this.gpu.tbuf, 0, bhBlackbodyTable());
  this.fluxKey = '';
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
    g.mean.destroy();
    g.b1.destroy();
    g.b2.destroy();
  }
  g.hdr = device.createTexture({ size: [this.W, this.H], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  g.mean = device.createTexture({ size: [this.W, this.H], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  this.runCount = 0;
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
      { binding: 5, resource: BH.sampler },
      { binding: 6, resource: { buffer: g.tbuf } },
      { binding: 7, resource: BH.blueTex.createView() }
    ]
  });
  g.accBG = device.createBindGroup({ layout: BH.pipes.acc.getBindGroupLayout(0), entries: [{ binding: 0, resource: g.hdr.createView() }] });
  g.downBG = bhDownGroup(g, g.hdr);
  g.downMeanBG = bhDownGroup(g, g.mean);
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
  g.showBG = bhShowGroup(g, g.hdr);
  g.showMeanBG = bhShowGroup(g, g.mean);
};

// Bind groups that read the traced picture, or the mean of several.
function bhDownGroup(g, picture) {
  return BH.device.createBindGroup({
    layout: BH.pipes.down.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: picture.createView() },
      { binding: 1, resource: g.b1.createView() },
      { binding: 2, resource: { buffer: g.bdown } }
    ]
  });
}

function bhShowGroup(g, picture) {
  return BH.device.createBindGroup({
    layout: BH.pipes.show.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: picture.createView() },
      { binding: 1, resource: g.b1.createView() },
      { binding: 2, resource: BH.clampSampler },
      { binding: 3, resource: { buffer: g.cbuf } }
    ]
  });
}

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
  this.updateE(B);
  var count = Math.max(1, Math.round(p.average));
  var useMean = p.view === 0 && (count > 1 || p.running > 0);
  p.subX = 0;
  p.subY = 0;
  p.noiseAdd = 0;
  if (useMean) {
    this.traceMean(count);
  } else {
    this.writeUniforms();
  }
  var ring = p.showRing > 0 ? Math.tan(p.showRing) / p.fovTan : 0;
  device.queue.writeBuffer(g.cbuf, 0, new Float32Array([p.exposure, p.tonemap, p.bloom, p.view, ring, p.aspect, p.gain, p.mid]));
  device.queue.writeBuffer(g.bdown, 0, new Float32Array([0, 0, p.bloomThreshold, 0]));
  var wantStats = this.statsFns.length > 0 && !this.mapping;
  if (wantStats) {
    var zero = new Uint32Array(12);
    zero[10] = 0xffffffff;
    device.queue.writeBuffer(g.sbuf, 0, zero);
  }
  var enc = device.createCommandEncoder();
  var pass = enc.beginComputePass();
  if (!useMean) {
    pass.setPipeline(BH.pipes.trace);
    pass.setBindGroup(0, g.traceBG);
    pass.dispatchWorkgroups(Math.ceil(this.W / 8), Math.ceil(this.H / 8));
  }
  if (p.bloom > 0 && p.view === 0) {
    pass.setPipeline(BH.pipes.down);
    pass.setBindGroup(0, useMean ? g.downMeanBG : g.downBG);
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
  rp.setBindGroup(0, useMean ? g.showMeanBG : g.showBG);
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

BHRender.prototype.writeUniforms = function bhWriteUniforms() {
  var u = new Float32Array(BH_FIELDS.length);
  var i;
  for (i = 0; i < BH_FIELDS.length; i++) {
    u[i] = this.p[BH_FIELDS[i]] || 0;
  }
  BH.device.queue.writeBuffer(this.gpu.ubuf, 0, u);
};

// Traces frames with other points in the pixel (subpixel) and other noise (animateNoise) and averages them: all of them
// again for average > 1, one more per call for running. A moved camera starts the running average again.
BHRender.prototype.traceMean = function bhTraceMean(count) {
  var p = this.p;
  var g = this.gpu;
  var key = [p.camX, p.camY, p.camZ, p.fovTan].join('/');
  if (!p.running || (key !== this.meanKey && !p.memory)) {
    this.runCount = 0;
  }
  this.meanKey = key;
  var i;
  for (i = 0; i < count; i++) {
    var n = this.runCount;
    if (p.subpixel) {
      p.subX = (0.5 + n * 0.7548777) % 1 - 0.5;
      p.subY = (0.5 + n * 0.5698403) % 1 - 0.5;
    }
    if (p.animateNoise) {
      p.noiseAdd = (n * 0.61803399) % 1;
    }
    this.writeUniforms();
    var enc = BH.device.createCommandEncoder();
    var pass = enc.beginComputePass();
    pass.setPipeline(BH.pipes.trace);
    pass.setBindGroup(0, g.traceBG);
    pass.dispatchWorkgroups(Math.ceil(this.W / 8), Math.ceil(this.H / 8));
    pass.end();
    var weight = n === 0 ? 1 : Math.max(1 / (n + 1), p.running ? p.memory : 0);
    var rp = enc.beginRenderPass({ colorAttachments: [{ view: g.mean.createView(), loadOp: 'load', storeOp: 'store' }] });
    rp.setPipeline(BH.pipes.acc);
    rp.setBindGroup(0, g.accBG);
    rp.setBlendConstant({ r: weight, g: weight, b: weight, a: weight });
    rp.draw(3);
    rp.end();
    BH.device.queue.submit([enc.finish()]);
    this.runCount = n + 1;
  }
};

// Part E parameters derived from the others: ISCO, its orbit, the flux table, the blackbody scale, the camera frame.
BHRender.prototype.updateE = function bhUpdateE(B) {
  var p = this.p;
  var M = 0.5;
  var spin = Math.max(-0.999, Math.min(0.999, p.spin));
  var aPhys = (p.integrator === 3 ? spin : 0) * M;
  p.isco = bhIsco(aPhys, M);
  var o = bhCircular(p.isco, aPhys, M);
  p.iscoE = o.E;
  p.iscoL = -Math.abs(o.L);
  p.bbNorm = 1 / bhBlackbodyY(p.tPeak);
  if (p.colorMix > 0) {
    var key = aPhys.toFixed(5) + '/' + p.diskOut;
    if (key !== this.fluxKey) {
      this.fluxKey = key;
      var t = bhFluxTable(aPhys, M, p.diskOut);
      var d = new Float32Array(256 * 4);
      var i;
      for (i = 0; i < 256; i++) {
        d[i * 4] = t.flux[i];
      }
      BH.device.queue.writeBuffer(this.gpu.tbuf, 512 * 16, d);
    }
  }
  p.camMode = 0;
  this.frameInfo = null;
  if (p.observer > 0 && p.integrator === 3) {
    var fr = bhObserverFrame(B, p.observer, p.boost || 0, -p.kerrSign * spin * M, M);
    this.frameInfo = fr;
    if (fr) {
      p.camMode = 1;
      var names = ['e0', 'e1', 'e2', 'e3'];
      var vecs = [fr.u, fr.e1, fr.e2, fr.e3];
      var comps = ['t', 'x', 'y', 'z'];
      var i2;
      var j;
      for (i2 = 0; i2 < 4; i2++) {
        for (j = 0; j < 4; j++) {
          p[names[i2] + comps[j]] = vecs[i2][j];
        }
      }
    }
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
      exhausted: a[3] / pixels, horizon: a[4] / pixels, escaped: a[5] / pixels, opaque: a[6] / pixels, early: a[7] / pixels, maxSteps: a[8], planet: a[9] / pixels,
      gMin: a[10] === 0xffffffff ? null : a[10] / 10000, gMax: a[10] === 0xffffffff ? null : a[11] / 10000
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
