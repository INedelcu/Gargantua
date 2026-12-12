// natural.js: shared helpers for the part E lessons (a physically shaded Kerr black hole).
// Scene presets for bhrender.js, a hidden renderer that copies frames into 2D canvases, a split comparison,
// and the formulas of lessons E2 to E9 for gas on circular orbits. Physics helpers take the mass M
// (M = 1 in the physics lessons, M = 0.5 in the renderer, where r_s = 1) and a signed spin a: the gas always turns
// in the +phi direction, so it is prograde for a > 0 and retrograde for a < 0.

var NAT_SCENE = {
  integrator: 3, maxSteps: 4000, earlyExit: 1, exitRadius: 2, diskMode: 3, escapeR: 50, tonemap: 3, bloom: 0.6,
  opaqueT: 1e-4, frameCutoff: 1e-4, view: 0, kerrSign: 1, markExhausted: 0, skyGrid: 0, skyStars: 1,
  shiftMode: 0, shiftAmount: 1, beamPow: 0, colorMix: 0, diskIn: 2, plunge: 0, observer: 0, boost: 0, skyBeam: 0
};

// Cameras: the default view of part C, edge-on, from above, close to the shadow.
var NAT_CAMS = [
  { yaw: 0.012, pitch: 0.0368, dist: 10.98, fov: 60 },
  { yaw: 0.0, pitch: 0.012, dist: 15, fov: 45 },
  { yaw: 0.3, pitch: 1.047, dist: 14, fov: 55 },
  { yaw: 0.2, pitch: 0.03, dist: 4.2, fov: 60 }
];

// The physical look used across part E: redshift with orbital motion, blackbody color at the Novikov-Thorne
// temperature, no gas inside the innermost stable orbit.
var NAT_PHYSICAL = { shiftMode: 2, colorMix: 1, diskIn: 0.6, tPeak: 5000, tempSlope: 1, emission: 4, beamPow: 0 };

function natMerge() {
  var out = {};
  var i;
  var k;
  for (i = 0; i < arguments.length; i++) {
    var o = arguments[i];
    if (!o) {
      continue;
    }
    for (k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k)) {
        out[k] = o[k];
      }
    }
  }
  return out;
}

function natCinematic(spin, over) {
  return natMerge(NAT_SCENE, { spin: spin }, over);
}

function natPhysical(spin, over) {
  return natMerge(NAT_SCENE, NAT_PHYSICAL, { spin: spin }, over);
}

function natRow(label, value) {
  return '<div class="row"><span>' + label + '</span><b>' + value + '</b></div>';
}

function natSetCam(r, cam) {
  var k;
  for (k in cam) {
    if (Object.prototype.hasOwnProperty.call(cam, k)) {
      r.cam[k] = cam[k];
    }
  }
}

// Renders with the given parameters and camera (works off screen) and copies the frame into the canvas dst.
function natGrab(r, params, cam, dst) {
  r.setParams(params);
  natSetCam(r, cam);
  r.render();
  dst.getContext('2d').drawImage(r.canvas, 0, 0, dst.width, dst.height);
}

// Calls fn once the renderer has its GPU, or writes a note into failEl if the browser has no WebGPU.
function natWhenGpu(r, fn, failEl) {
  function poll() {
    if (r.gpu) {
      fn();
      return;
    }
    if (BH.state === 'none') {
      if (failEl) {
        failEl.innerHTML = natRow('WebGPU', 'not available in this browser: the live renders cannot be shown');
      }
      return;
    }
    setTimeout(poll, 100);
  }
  poll();
}

// A split comparison in a canvas: image A on the left of a draggable divider, B on the right.
function NatSplit(canvas, labelA, labelB) {
  this.cv = canvas;
  this.a = document.createElement('canvas');
  this.b = document.createElement('canvas');
  this.split = 0.5;
  this.labelA = labelA;
  this.labelB = labelB;
  this.ready = false;
  var self = this;
  function move(e) {
    if (e.type === 'pointermove' && e.buttons === 0) {
      return;
    }
    var rect = self.cv.getBoundingClientRect();
    self.split = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (self.ready) {
      self.composite();
    }
  }
  canvas.addEventListener('pointerdown', move);
  canvas.addEventListener('pointermove', move);
}

NatSplit.prototype.render = function natSplitRender(r, paramsA, paramsB, cam) {
  this.a.width = this.cv.width;
  this.a.height = this.cv.height;
  this.b.width = this.cv.width;
  this.b.height = this.cv.height;
  natGrab(r, paramsA, cam, this.a);
  natGrab(r, paramsB, cam, this.b);
  this.ready = true;
  this.composite();
};

NatSplit.prototype.composite = function natSplitComposite() {
  var ctx = this.cv.getContext('2d');
  var W = this.cv.width;
  var H = this.cv.height;
  var xs = Math.round(W * this.split);
  ctx.drawImage(this.b, 0, 0);
  ctx.drawImage(this.a, 0, 0, xs, H, 0, 0, xs, H);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(xs - 1, 0, 2, H);
  ctx.font = '26px system-ui, sans-serif';
  natLabel(ctx, this.labelA, 18, 40, 'left');
  natLabel(ctx, this.labelB, W - 18, 40, 'right');
};

// White text on a dark backdrop, readable on any render.
function natLabel(ctx, text, x, y, align) {
  if (!text) {
    return;
  }
  ctx.textAlign = align;
  var w = ctx.measureText(text).width;
  var x0 = align === 'right' ? x - w - 10 : x - 10;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x0, y - 28, w + 20, 38);
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.fillText(text, x, y);
  ctx.textAlign = 'left';
}

// ------------------------------------------------------------------ physics of the gas (lessons E2 to E9)

// Circular equatorial orbit at r of gas turning in +phi around spin a: energy, angular momentum, Omega = dphi/dt,
// u^t = dt/dtau. Returns null below the photon orbit, where no circular orbit exists.
function natCircular(r, a, M) {
  var sm = Math.sqrt(M);
  var r12 = Math.sqrt(r);
  var r32 = r * r12;
  var q = r32 - 3 * M * r12 + 2 * a * sm;
  if (!(q > 0)) {
    return null;
  }
  var den = Math.sqrt(q);
  var r34 = Math.pow(r, 0.75);
  return {
    E: (r32 - 2 * M * r12 + a * sm) / (r34 * den),
    L: sm * (r * r - 2 * a * Math.sqrt(M * r) + a * a) / (r34 * den),
    Omega: sm / (r32 + a * sm),
    ut: (r32 + a * sm) / (r34 * den)
  };
}

// The ISCO of gas turning in +phi (prograde for a >= 0).
function natIsco(a, M) {
  return bhIsco(a, M);
}

// Speed of the orbiting gas measured by the zero-angular-momentum observer at r (in units of c).
function natZamoSpeed(r, a, M) {
  var o = natCircular(r, a, M);
  if (!o) {
    return null;
  }
  var Delta = r * r - 2 * M * r + a * a;
  var A = (r * r + a * a) * (r * r + a * a) - a * a * Delta;
  var omega = 2 * M * a * r / A;
  var varpi = Math.sqrt(A) / r;
  var alpha = r * Math.sqrt(Delta / A);
  return (o.Omega - omega) * varpi / alpha;
}

// Angular momentum (E = 1) of the photon at its radial turning point at r in the equatorial plane: the edges of a
// ring's image for a distant camera in the plane. sign +1: moving with the gas (+phi), -1: against it. Inside the
// circular photon orbit of that direction no turning-point photon escapes, and the most extreme escaping photon is
// the critical one, on the photon orbit itself.
function natTurningLambda(r, a, M, sign) {
  var rph = 2 * M * (1 + Math.cos(2 / 3 * Math.acos(Math.max(-1, Math.min(1, -sign * a / M)))));
  r = Math.max(r, rph);
  var sd = Math.sqrt(r * r - 2 * M * r + a * a);
  if (sign > 0) {
    return (r * r + a * a + a * sd) / (sd + a);
  }
  return (r * r + a * a - a * sd) / (a - sd);
}

// Redshift factor g = E_camera / E_gas for a camera at rest far away and gas on a circular orbit at r, for a photon
// with angular momentum lambda (E = 1).
function natShift(r, a, M, lambda) {
  var o = natCircular(r, a, M);
  if (!o) {
    return null;
  }
  return 1 / (o.ut * (1 - o.Omega * lambda));
}

// Redshift of light from gas at rest at r in the equatorial plane (only outside the ergosphere).
function natStaticShift(r, M) {
  var x = 1 - 2 * M / r;
  return x > 0 ? Math.sqrt(x) : null;
}

// Special relativistic Doppler factor for a source moving at beta, photon leaving at angle theta from the motion,
// measured in the observer's frame.
function natDoppler(beta, theta) {
  var gamma = 1 / Math.sqrt(1 - beta * beta);
  return 1 / (gamma * (1 - beta * Math.cos(theta)));
}

// sRGB display color (0..255) of a linear sRGB triple, with the brightest channel scaled to 1 if 'normalize'.
function natDisplayColor(rgb, normalize) {
  var c = rgb.slice();
  var m = Math.max(c[0], c[1], c[2], 1e-12);
  var i;
  for (i = 0; i < 3; i++) {
    var v = normalize ? c[i] / m : c[i];
    v = Math.max(0, Math.min(1, v));
    v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    c[i] = Math.round(v * 255);
  }
  return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
}

// Display color of a blackbody at T (chromaticity only).
function natBlackbodyCss(T) {
  return natDisplayColor(bhXYZToRGB(bhBlackbodyXYZ(T)), true);
}

// The diverging map of g used by the renderer's map view (bhrender.js shiftColor): white at g = 1, blue above,
// red below, saturating at g = 2^range and 2^-range. Display colors, 0..1.
function natShiftRgb(g, range) {
  var t = Math.max(-1, Math.min(1, Math.log(Math.max(g, 1e-6)) / Math.LN2 / (range || 1)));
  var w = [0.96, 0.95, 0.93];
  var c1;
  var c2;
  if (t >= 0) {
    c1 = [0.42, 0.66, 1.0];
    c2 = [0.12, 0.25, 0.85];
  } else {
    c1 = [1.0, 0.62, 0.38];
    c2 = [0.78, 0.12, 0.08];
    t = -t;
  }
  var u1 = Math.min(1, t * 2);
  var u2 = Math.max(0, Math.min(1, t * 2 - 1));
  var out = [];
  var i;
  for (i = 0; i < 3; i++) {
    var m = w[i] + (c1[i] - w[i]) * u1;
    out.push(m + (c2[i] - m) * u2);
  }
  return out;
}

function natShiftCss(g, range) {
  var c = natShiftRgb(g, range);
  return 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')';
}

// A crosshair with a tooltip for a plot in an .svgfig container. After each redraw of the svg, call
// hover.attach(svg, plotBox, fn): fn(xSvg) returns the tooltip's html (or null) for the pointer's x.
function NatHover(container) {
  this.box = container;
  this.tip = document.createElement('div');
  this.tip.className = 'tip';
  container.appendChild(this.tip);
  this.svg = null;
  this.layer = null;
  this.plot = null;
  this.fn = null;
  var self = this;
  function move(e) {
    self.move(e);
  }
  function leave() {
    self.hide();
  }
  container.addEventListener('pointermove', move);
  container.addEventListener('pointerleave', leave);
}

NatHover.prototype.attach = function natHoverAttach(svg, plot, fn) {
  this.svg = svg;
  this.plot = plot;
  this.fn = fn;
  this.layer = fgEl('g', { 'pointer-events': 'none' }, svg);
  this.hide();
};

NatHover.prototype.hide = function natHoverHide() {
  this.tip.style.display = 'none';
  if (this.layer) {
    while (this.layer.firstChild) {
      this.layer.removeChild(this.layer.firstChild);
    }
  }
};

NatHover.prototype.move = function natHoverMove(e) {
  if (!this.svg || !this.fn) {
    return;
  }
  var pt = fgSvgPoint(this.svg, e);
  var b = this.plot;
  if (pt.x < b.x || pt.x > b.x + b.w || pt.y < b.y - 10 || pt.y > b.y + b.h + 10) {
    this.hide();
    return;
  }
  var html = this.fn(pt.x);
  if (!html) {
    this.hide();
    return;
  }
  while (this.layer.firstChild) {
    this.layer.removeChild(this.layer.firstChild);
  }
  fgLine(this.layer, pt.x, b.y, pt.x, b.y + b.h, 'var(--muted)', 1, { dash: '3 3' });
  this.tip.innerHTML = html;
  this.tip.style.display = 'block';
  var br = this.box.getBoundingClientRect();
  var x = e.clientX - br.left + 14;
  var y = e.clientY - br.top - 40;
  var tw = this.tip.offsetWidth;
  if (x + tw > br.width - 4) {
    x = e.clientX - br.left - tw - 14;
  }
  this.tip.style.left = Math.max(2, x) + 'px';
  this.tip.style.top = Math.max(2, y) + 'px';
};

// Derivatives along the plunge from the ISCO, in proper time tau: gas that keeps the energy E and angular momentum L
// of the ISCO, in the equatorial plane (Sigma = r^2). Returns [dr, dphiKS] per unit tau; dphiKS is the Kerr-Schild
// angle (phi + integral of a dr / Delta), which stays finite at the horizon.
function natPlungeDeriv(r, a, M, E, L) {
  var r2 = r * r;
  var Delta = r2 - 2 * M * r + a * a;
  var P = E * (r2 + a * a) - a * L;
  var K = r2 + (L - a * E) * (L - a * E);
  var R = Math.max(0, P * P - Delta * K);
  var sR = Math.sqrt(R);
  return [-sR / r2, (a * K / (P + sR) - (a * E - L)) / r2];
}

// Integrates the plunge of gas from radius rStart (just inside the ISCO) to the horizon with RK4 in proper time.
// Returns points { r, phiKS, phiBL, tau } (phiBL is null where it is not followed any more, close to the horizon).
function natPlunge(a, M, rStart) {
  var isco = natIsco(a, M);
  var o = natCircular(isco, a, M);
  var E = o.E;
  var L = o.L;
  var rp = M + Math.sqrt(Math.max(0, M * M - a * a));
  var r = rStart;
  var phi = 0;
  var phiBL = 0;
  var tau = 0;
  var pts = [{ r: r, phiKS: 0, phiBL: 0, tau: 0 }];
  var guard = 0;
  while (r > rp * 1.0005 && guard < 200000) {
    guard++;
    var d1 = natPlungeDeriv(r, a, M, E, L);
    var dt = Math.min(0.004 * (r - rp * 0.999) / Math.max(1e-12, -d1[0]), 0.01 / Math.max(1e-12, Math.abs(d1[1])), 2);
    var d2 = natPlungeDeriv(r + 0.5 * dt * d1[0], a, M, E, L);
    var d3 = natPlungeDeriv(r + 0.5 * dt * d2[0], a, M, E, L);
    var d4 = natPlungeDeriv(r + dt * d3[0], a, M, E, L);
    var dr = dt * (d1[0] + 2 * d2[0] + 2 * d3[0] + d4[0]) / 6;
    var dph = dt * (d1[1] + 2 * d2[1] + 2 * d3[1] + d4[1]) / 6;
    var rm = r + 0.5 * dr;
    var Dm = rm * rm - 2 * M * rm + a * a;
    r += dr;
    phi += dph;
    tau += dt;
    if (phiBL !== null && r > rp * 1.001) {
      phiBL += dph - a * dr / Dm;
    } else {
      phiBL = null;
    }
    pts.push({ r: r, phiKS: phi, phiBL: phiBL, tau: tau });
  }
  return { pts: pts, E: E, L: L, isco: isco, rp: rp };
}
