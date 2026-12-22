// Kerr black hole helpers for the figures of part D. Geometric units (G = c = 1); every function takes the mass M,
// so the physics lessons can use M = 1 and the renderer lessons r_s = 1 (M = 0.5). a is the spin parameter J / M,
// in the same length unit, |a| <= M.

// ------------------------------------------------------------------ horizons, ergosphere, metric

function kerrHorizons(a, M) {
  var d = Math.sqrt(Math.max(0, M * M - a * a));
  return { plus: M + d, minus: M - d };
}

// Outer boundary of the ergosphere (g_tt = 0) at polar angle theta.
function kerrErgosphere(theta, a, M) {
  var c = Math.cos(theta);
  return M + Math.sqrt(Math.max(0, M * M - a * a * c * c));
}

// Boyer-Lindquist metric components and the frame-dragging angular velocity omega = -g_tphi / g_phiphi.
function kerrBL(r, theta, a, M) {
  var s = Math.sin(theta);
  var c = Math.cos(theta);
  var s2 = s * s;
  var Sigma = r * r + a * a * c * c;
  var Delta = r * r - 2 * M * r + a * a;
  var A = (r * r + a * a) * (r * r + a * a) - a * a * Delta * s2;
  return {
    Sigma: Sigma, Delta: Delta, A: A,
    gtt: -(1 - 2 * M * r / Sigma),
    gtph: -2 * M * a * r * s2 / Sigma,
    gphph: A * s2 / Sigma,
    grr: Sigma / Delta,
    gthth: Sigma,
    omega: 2 * M * a * r / A
  };
}

// Kerr-Schild coordinates (x, y, z) of the Boyer-Lindquist-like point (r, theta, phi): an oblate spheroidal map.
function kerrToCartesian(r, theta, phi, a) {
  var rho = Math.sqrt(r * r + a * a) * Math.sin(theta);
  return [rho * Math.cos(phi), rho * Math.sin(phi), r * Math.cos(theta)];
}

// ------------------------------------------------------------------ circular orbits in the equatorial plane

// Radii of the circular photon orbits: with the spin (prograde) and against it (retrograde), for a >= 0 or < 0.
function kerrPhotonCircular(a, M) {
  var x = Math.abs(a) / M;
  return {
    pro: 2 * M * (1 + Math.cos(2 / 3 * Math.acos(-x))),
    retro: 2 * M * (1 + Math.cos(2 / 3 * Math.acos(x)))
  };
}

// Innermost stable circular orbit (Bardeen, Press and Teukolsky 1972).
function kerrIsco(a, M, prograde) {
  var x = Math.min(1, Math.abs(a) / M);
  var z1 = 1 + Math.cbrt(1 - x * x) * (Math.cbrt(1 + x) + Math.cbrt(1 - x));
  var z2 = Math.sqrt(3 * x * x + z1 * z1);
  var root = Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return M * (3 + z2 + (prograde ? -root : root));
}

// Marginally bound circular orbit (energy 1).
function kerrMarginallyBound(a, M, prograde) {
  var x = Math.abs(a);
  var sgn = prograde ? 1 : -1;
  return 2 * M - sgn * x + 2 * Math.sqrt(M * (M - sgn * x));
}

// Energy and angular momentum per unit mass, and angular velocity d phi / dt, of a circular equatorial orbit.
function kerrCircularOrbit(r, a, M, prograde) {
  var s = prograde ? 1 : -1;
  var x = Math.abs(a);
  var sm = Math.sqrt(M);
  var r12 = Math.sqrt(r);
  var r32 = r * r12;
  var den = Math.sqrt(r32 - 3 * M * r12 + 2 * s * x * sm);
  var r34 = Math.pow(r, 0.75);
  return {
    E: (r32 - 2 * M * r12 + s * x * sm) / (r34 * den),
    L: s * sm * (r * r - 2 * s * x * Math.sqrt(M * r) + x * x) / (r34 * den),
    Omega: s * sm / (r32 + s * x * sm)
  };
}

// ------------------------------------------------------------------ Carter's constant, photon orbits, shadow

// Radial and polar potentials of a photon with E = 1, angular momentum L and Carter's constant Q.
function kerrR(r, a, M, L, Q) {
  var P = r * r + a * a - a * L;
  var Delta = r * r - 2 * M * r + a * a;
  return P * P - Delta * (Q + (L - a) * (L - a));
}

function kerrTheta(theta, a, L, Q) {
  var c = Math.cos(theta);
  var s = Math.sin(theta);
  return Q + a * a * c * c - L * L * c * c / (s * s);
}

// Constants xi = L / E and eta = Q / E^2 of the spherical photon orbit of radius r (a != 0).
function kerrSpherical(r, a, M) {
  var rm = r - M;
  return {
    xi: -(r * r * r - 3 * M * r * r + a * a * r + a * a * M) / (a * rm),
    eta: -r * r * r * (r * r * r - 6 * M * r * r + 9 * M * M * r - 4 * a * a * M) / (a * a * rm * rm)
  };
}

// beta^2 of the spherical photon orbit of radius r for a distant observer at inclination thetaO.
function kerrBeta2(r, a, M, thetaO) {
  var k = kerrSpherical(r, a, M);
  var cot = Math.cos(thetaO) / Math.sin(thetaO);
  return k.eta + a * a * Math.cos(thetaO) * Math.cos(thetaO) - k.xi * k.xi * cot * cot;
}

// The radii [r0, r1] of the spherical photon orbits that reach the inclination of the observer: from the polar orbit,
// which every observer sees, outward to the two places where beta^2 becomes 0. a must not be 0.
function kerrCurveRange(a, M, thetaO) {
  var ph = kerrPhotonCircular(a, M);
  var ends = [Math.min(ph.pro, ph.retro), Math.max(ph.pro, ph.retro)];
  var lo = ends[0];
  var hi = ends[1];
  var out = [];
  var i;
  var k;
  for (i = 0; i < 80; i++) {
    var m = 0.5 * (lo + hi);
    if (kerrSpherical(m, a, M).xi * a > 0) {
      lo = m;
    } else {
      hi = m;
    }
  }
  var polar = 0.5 * (lo + hi);
  for (k = 0; k < 2; k++) {
    var inside = polar;
    var outside = ends[k];
    for (i = 0; i < 60; i++) {
      var mid = 0.5 * (inside + outside);
      if (kerrBeta2(mid, a, M, thetaO) >= 0) {
        inside = mid;
      } else {
        outside = mid;
      }
    }
    out.push(inside);
  }
  return out;
}

// The critical curve (shadow edge) on the sky of a distant observer at inclination thetaO from the spin axis, in
// Bardeen's coordinates (alpha to the right, beta up, in units of length at the black hole). Returns a closed list
// of [alpha, beta]. The side where the hole's rotation comes toward the observer is alpha < 0 for a > 0.
function kerrCriticalCurve(a, M, thetaO, n) {
  var top = [];
  var bottom = [];
  var aa = Math.abs(a) < 1e-4 ? (a < 0 ? -1e-4 : 1e-4) : a;
  var range = kerrCurveRange(aa, M, thetaO);
  var i;
  for (i = 0; i <= n; i++) {
    var t = i / n;
    var r = range[0] + (range[1] - range[0]) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    var alpha = -kerrSpherical(r, aa, M).xi / Math.sin(thetaO);
    var beta = Math.sqrt(Math.max(0, kerrBeta2(r, aa, M, thetaO)));
    top.push([alpha, beta]);
    bottom.push([alpha, -beta]);
  }
  bottom.reverse();
  return top.concat(bottom);
}

// Impact parameters of the equatorial shadow edges (prograde and retrograde photon orbits), b = L / E.
function kerrEquatorialEdges(a, M) {
  var x = a / M;
  return {
    plus: -a + 6 * M * Math.cos(Math.acos(-x) / 3),
    minus: -a - 6 * M * Math.cos(Math.acos(x) / 3)
  };
}

// ------------------------------------------------------------------ the Kerr-Schild Hamiltonian ray tracer

// Boyer-Lindquist r at the Kerr-Schild point q = [x, y, z] (spin axis z), and D.
function kerrKSRadius(q, a) {
  var a2 = a * a;
  var w = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] - a2;
  var D = Math.sqrt(w * w + 4 * a2 * q[2] * q[2]);
  return { r: Math.sqrt(Math.max(0, 0.5 * (w + D))), D: D };
}

// Hamilton's equations for H = 1/2 (|p|^2 - 1 - f s^2), s = 1 + k.p, the same as the shader (lesson D10).
function kerrKSDeriv(q, p, a, M) {
  var a2 = a * a;
  var rd = kerrKSRadius(q, a);
  var r = rd.r;
  var D = rd.D;
  var r2 = r * r;
  var invR = 1 / r;
  var S = r2 + a2;
  var invS = 1 / S;
  var z2 = q[2] * q[2];
  var invN = 1 / (r2 * r2 + a2 * z2);
  var f = 2 * M * r2 * r * invN;
  var k = [(r * q[0] + a * q[1]) * invS, (r * q[1] - a * q[0]) * invS, q[2] * invR];
  var s = 1 + k[0] * p[0] + k[1] * p[1] + k[2] * p[2];
  var dq = [p[0] - f * s * k[0], p[1] - f * s * k[1], p[2] - f * s * k[2]];
  var gx = q[0] * r / D;
  var gy = q[1] * r / D;
  var gz = q[2] * S * invR / D;
  var fr = f * invR * (3 * a2 * z2 - r2 * r2) * invN;
  var fz = -2 * a2 * q[2] * f * invN;
  var T = (r * q[0] + a * q[1]) * p[0] + (r * q[1] - a * q[0]) * p[1];
  var kpr = (q[0] * p[0] + q[1] * p[1]) * invS - 2 * r * T * invS * invS - q[2] * p[2] * invR * invR;
  var c = 0.5 * s * s * fr + f * s * kpr;
  var dp = [
    c * gx + f * s * (r * p[0] - a * p[1]) * invS,
    c * gy + f * s * (a * p[0] + r * p[1]) * invS,
    c * gz + f * s * p[2] * invR + 0.5 * s * s * fz
  ];
  return { dq: dq, dp: dp, r: r, f: f, k: k, s: s };
}

// The value of the Hamiltonian (0 along a photon path).
function kerrKSHamiltonian(q, p, a, M) {
  var d = kerrKSDeriv(q, p, a, M);
  return 0.5 * (p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - 1 - d.f * d.s * d.s);
}

// Initial momentum for a photon leaving q with coordinate velocity along the unit vector n, or null inside the
// ergosphere (lesson D10).
function kerrKSStart(q, n, a, M) {
  var d = kerrKSDeriv(q, n, a, M);
  if (d.f > 0.999) {
    return null;
  }
  var kn = d.k[0] * n[0] + d.k[1] * n[1] + d.k[2] * n[2];
  var speed = 1 / Math.sqrt(1 - d.f * (1 - kn * kn));
  var s = (1 + speed * kn) / (1 - d.f);
  return [speed * n[0] + d.f * s * d.k[0], speed * n[1] + d.f * s * d.k[1], speed * n[2] + d.f * s * d.k[2]];
}

// The shader's step rule scaled to r_s = 2M: world-unit step from the radius r and b = |q x p|.
function kerrDefaultStep(r, b, M) {
  var rs = 2 * M;
  if (r > 15 * rs) {
    return 3 * rs;
  }
  var rEff = Math.max(r, b);
  if (r < 10 * rs) {
    rEff = Math.min(rEff, 1.5 * r);
  }
  var t = Math.min(1, Math.max(0, (rEff - 1.5 * rs) / (8.5 * rs)));
  return rs * (0.02 + 0.48 * t);
}

function kerrAdd(a, b, s) {
  return [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
}

// One classical RK4 step of the affine parameter dl.
function kerrKSRK4(q, p, a, M, dl, d1) {
  var d2 = kerrKSDeriv(kerrAdd(q, d1.dq, 0.5 * dl), kerrAdd(p, d1.dp, 0.5 * dl), a, M);
  var d3 = kerrKSDeriv(kerrAdd(q, d2.dq, 0.5 * dl), kerrAdd(p, d2.dp, 0.5 * dl), a, M);
  var d4 = kerrKSDeriv(kerrAdd(q, d3.dq, dl), kerrAdd(p, d3.dp, dl), a, M);
  var h = dl / 6;
  return {
    q: [q[0] + h * (d1.dq[0] + 2 * d2.dq[0] + 2 * d3.dq[0] + d4.dq[0]), q[1] + h * (d1.dq[1] + 2 * d2.dq[1] + 2 * d3.dq[1] + d4.dq[1]), q[2] + h * (d1.dq[2] + 2 * d2.dq[2] + 2 * d3.dq[2] + d4.dq[2])],
    p: [p[0] + h * (d1.dp[0] + 2 * d2.dp[0] + 2 * d3.dp[0] + d4.dp[0]), p[1] + h * (d1.dp[1] + 2 * d2.dp[1] + 2 * d3.dp[1] + d4.dp[1]), p[2] + h * (d1.dp[2] + 2 * d2.dp[2] + 2 * d3.dp[2] + d4.dp[2])]
  };
}

// Traces a photon from (q, p). opts: maxSteps (4000), escapeR (100 M), stepScale (1), visit(q, p, r) per step
// (return true to stop). Returns { outcome: 'horizon' | 'escape' | 'exhausted' | 'stopped', steps, q, p, dir }.
function kerrKSTrace(q, p, a, M, opts) {
  var o = opts || {};
  var maxSteps = o.maxSteps || 4000;
  var escapeR = o.escapeR || 100 * M;
  var scale = o.stepScale || 1;
  var rH = kerrHorizons(a, M).plus;
  var i;
  var d = kerrKSDeriv(q, p, a, M);
  for (i = 0; i < maxSteps; i++) {
    if (!(d.r > rH)) {
      return { outcome: 'horizon', steps: i, q: q, p: p, dir: d.dq };
    }
    if (d.r > escapeR) {
      return { outcome: 'escape', steps: i, q: q, p: p, dir: d.dq };
    }
    var b = Math.sqrt(Math.pow(q[1] * p[2] - q[2] * p[1], 2) + Math.pow(q[2] * p[0] - q[0] * p[2], 2) + Math.pow(q[0] * p[1] - q[1] * p[0], 2));
    var len = Math.sqrt(d.dq[0] * d.dq[0] + d.dq[1] * d.dq[1] + d.dq[2] * d.dq[2]);
    var dl = scale * kerrDefaultStep(d.r, b, M) / len;
    var nx = kerrKSRK4(q, p, a, M, dl, d);
    q = nx.q;
    p = nx.p;
    d = kerrKSDeriv(q, p, a, M);
    if (o.visit && o.visit(q, p, d.r) === true) {
      return { outcome: 'stopped', steps: i + 1, q: q, p: p, dir: d.dq };
    }
  }
  return { outcome: 'exhausted', steps: maxSteps, q: q, p: p, dir: d.dq };
}

// Angular momentum about the spin axis (conserved): p_phi = x p_y - y p_x.
function kerrKSLz(q, p) {
  return q[0] * p[1] - q[1] * p[0];
}

// Carter's constant of a photon with E = 1 at the Kerr-Schild state (q, p): p_theta = cot(theta) (x p_x + y p_y) - r sin(theta) p_z.
function kerrKSCarter(q, p, a) {
  var r = kerrKSRadius(q, a).r;
  var c = q[2] / r;
  var s2 = Math.max(1e-12, 1 - c * c);
  var s = Math.sqrt(s2);
  var pth = (c / s) * (q[0] * p[0] + q[1] * p[1]) - r * s * p[2];
  var L = kerrKSLz(q, p);
  return pth * pth + c * c * (L * L / s2 - a * a);
}

// Is a photon at radius rCam with constants (L, Q), heading inward, captured? It is when R(r) > 0 all the way
// from the camera down to the horizon (no radial turning point).
function kerrCapturedByConstants(rCam, a, M, L, Q, inward) {
  if (!inward) {
    return false;
  }
  var rH = kerrHorizons(a, M).plus;
  var n = 4000;
  var i;
  for (i = 0; i <= n; i++) {
    var r = rH + (rCam - rH) * i / n;
    if (kerrR(r, a, M, L, Q) < 0) {
      return false;
    }
  }
  return true;
}

// ------------------------------------------------------------------ geodesics in Boyer-Lindquist coordinates, Mino time

// Derivatives of (r, vr, theta, vtheta, phi) for a photon with E = 1 in Mino time: r'' = R'(r) / 2, theta'' = Theta'(theta) / 2.
function kerrMinoDeriv(y, a, M, L, Q) {
  var r = y[0];
  var th = y[2];
  var P = r * r + a * a - a * L;
  var Delta = r * r - 2 * M * r + a * a;
  var dR = 4 * r * P - (2 * r - 2 * M) * (Q + (L - a) * (L - a));
  var s = Math.sin(th);
  var c = Math.cos(th);
  var dTh = -2 * a * a * c * s + 2 * L * L * c / (s * s * s);
  var dphi = -(a - L / (s * s)) + a * P / Delta;
  return [y[1], 0.5 * dR, y[3], 0.5 * dTh, dphi];
}

function kerrMinoStep(y, a, M, L, Q, h) {
  var k1 = kerrMinoDeriv(y, a, M, L, Q);
  var y2 = [];
  var y3 = [];
  var y4 = [];
  var i;
  for (i = 0; i < 5; i++) {
    y2.push(y[i] + 0.5 * h * k1[i]);
  }
  var k2 = kerrMinoDeriv(y2, a, M, L, Q);
  for (i = 0; i < 5; i++) {
    y3.push(y[i] + 0.5 * h * k2[i]);
  }
  var k3 = kerrMinoDeriv(y3, a, M, L, Q);
  for (i = 0; i < 5; i++) {
    y4.push(y[i] + h * k3[i]);
  }
  var k4 = kerrMinoDeriv(y4, a, M, L, Q);
  var out = [];
  for (i = 0; i < 5; i++) {
    out.push(y[i] + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  }
  return out;
}
