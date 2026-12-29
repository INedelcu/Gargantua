/* panels.js: static drawings of worked examples, on top of figures.js. A drawing is a row of panels, side by side.
   pnViews: panels that show a piece of the plane, all at one scale, so lengths can be compared by eye.
   pnBoxes: plain boxes in pixels, for graphs with fgAxes. Both set the height of the svg themselves. */

var PN_TITLE_H = 28;

// spans: the range of x in each panel. All panels show the heights y0 to y1.
function pnViews(svg, spans, y0, y1, gap) {
  var W = Math.max(200, svg.parentNode.clientWidth || 600);
  var total = 0;
  var i;
  for (i = 0; i < spans.length; i++) {
    total += spans[i][1] - spans[i][0];
  }
  var unit = (W - gap * (spans.length - 1)) / total;
  fgSetup(svg, W / (PN_TITLE_H + (y1 - y0) * unit));
  var views = [];
  var left = 0;
  for (i = 0; i < spans.length; i++) {
    views.push({
      unit: unit, ox: left - spans[i][0] * unit, oy: PN_TITLE_H + y1 * unit,
      x0: spans[i][0], x1: spans[i][1], y0: y0, y1: y1
    });
    left += (spans[i][1] - spans[i][0]) * unit + gap;
  }
  return views;
}

// shares: relative widths. h: height of the boxes. Leaves room for a title above and tick labels around each box.
function pnBoxes(svg, shares, h, gap) {
  var W = Math.max(200, svg.parentNode.clientWidth || 600);
  var total = 0;
  var i;
  for (i = 0; i < shares.length; i++) {
    total += shares[i];
  }
  fgSetup(svg, W / (PN_TITLE_H + h + 40));
  var boxes = [];
  var left = 0;
  for (i = 0; i < shares.length; i++) {
    var w = (W - gap * (shares.length - 1)) * shares[i] / total;
    boxes.push({ x: left + 40, y: PN_TITLE_H + 4, w: w - 52, h: h, left: left });
    left += w + gap;
  }
  return boxes;
}

function pnX(v, x) {
  return v.ox + x * v.unit;
}

function pnY(v, y) {
  return v.oy - y * v.unit;
}

function pnLine(svg, v, x1, y1, x2, y2, color, width, attrs) {
  return fgLine(svg, pnX(v, x1), pnY(v, y1), pnX(v, x2), pnY(v, y2), color, width, attrs);
}

function pnArrow(svg, v, x1, y1, x2, y2, color, width, head, opacity) {
  var g = fgArrow(svg, pnX(v, x1), pnY(v, y1), pnX(v, x2), pnY(v, y2), color, width, head);
  if (opacity) {
    g.setAttribute('opacity', opacity);
  }
  return g;
}

// Polyline through points of the plane; attrs as for fgPath.
function pnPath(svg, v, pts, attrs) {
  var out = [];
  var i;
  for (i = 0; i < pts.length; i++) {
    out.push([pnX(v, pts[i][0]), pnY(v, pts[i][1])]);
  }
  return fgPath(svg, out, attrs);
}

// A label at (x, y) of the panel, moved by (dx, dy) pixels.
function pnLabel(svg, v, x, y, dx, dy, str, color, size, anchor, weight) {
  return fgText(svg, pnX(v, x) + dx, pnY(v, y) + dy, str, { fill: color, size: size, anchor: anchor, weight: weight, halo: true });
}

function pnDot(svg, v, x, y, radius, color) {
  return fgCircle(svg, pnX(v, x), pnY(v, y), radius, { fill: color });
}

// The title of a panel (from pnViews) or of a box (from pnBoxes).
function pnTitle(svg, v, str, color) {
  fgText(svg, v.left === undefined ? pnX(v, v.x0) : v.left, 17, str, { fill: color, size: 14.5, weight: 700 });
}

// Squares with sides of 1, or of the given step.
function pnPaper(svg, v, step) {
  var s = step || 1;
  var i;
  for (i = Math.ceil(v.x0 / s - 1e-9); i * s <= v.x1 + 1e-9; i++) {
    pnLine(svg, v, i * s, v.y0, i * s, v.y1, 'var(--faint)', 1, { opacity: 0.5 });
  }
  for (i = Math.ceil(v.y0 / s - 1e-9); i * s <= v.y1 + 1e-9; i++) {
    pnLine(svg, v, v.x0, i * s, v.x1, i * s, 'var(--faint)', 1, { opacity: 0.5 });
  }
}

// Pixel points on a circle around the origin (or around c), from angle a0 to a1, for fgPath.
function pnArc(v, r, a0, a1, c) {
  var cx = c ? c[0] : 0;
  var cy = c ? c[1] : 0;
  var pts = [];
  var i;
  for (i = 0; i <= 60; i++) {
    var a = a0 + (a1 - a0) * i / 60;
    pts.push([pnX(v, cx + r * Math.cos(a)), pnY(v, cy + r * Math.sin(a))]);
  }
  return pts;
}
