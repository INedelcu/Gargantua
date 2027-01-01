// Builds docs/index.html from the manifest and rewrites the prev / contents / next navigation of every lesson page.
// Usage: node docs/tools/build.mjs (from anywhere)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAPTERS, INTRO, allLessons } from './manifest.mjs';

// The site is the folder above this script's.
const LEARN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function written(lesson) {
  return fs.existsSync(path.join(LEARN, lesson.file));
}

const CHEVRON = '<svg class="ch-chevron" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

function entryHtml(L) {
  const tags = L.tags.map(function tagHtml(t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('');
  const isWritten = written(L);
  const inner =
    '    <span class="num">' + L.id + '</span>\n' +
    '    <span class="body">\n' +
    '      <h3>' + esc(L.title) + '</h3>\n' +
    '      <p class="d">' + esc(L.desc) + '</p>\n' +
    '      <span class="tags">' + tags + (isWritten ? '' : '<span class="tag planned">planned</span>') + '</span>\n' +
    '    </span>\n';
  if (isWritten) {
    return '  <a class="entry" href="' + L.file + '">\n' + inner + '  </a>\n';
  }
  return '  <div class="entry soon">\n' + inner + '  </div>\n';
}

function introHtml() {
  return '<a class="start" href="' + INTRO.file + '">\n' +
    '  <img src="' + INTRO.image + '" width="480" height="270" alt="">\n' +
    '  <span class="body">\n' +
    '    <span class="k">Start here, no math</span>\n' +
    '    <h2>' + esc(INTRO.title) + '</h2>\n' +
    '    <p>' + esc(INTRO.desc) + '</p>\n' +
    '  </span>\n' +
    '</a>\n';
}

function chapterHtml(ch, lessons) {
  const mine = lessons.filter(function isMine(L) { return L.letter === ch.letter; });
  const n = mine.length;
  let s = '';
  s += '<section class="ch" id="ch-' + ch.letter + '">\n';
  s += '<h2 class="ch-h2"><button class="ch-head" type="button" aria-expanded="true" aria-controls="chb-' + ch.letter + '">\n';
  s += '  <span class="ch-badge">' + ch.letter + '</span>\n';
  s += '  <span class="ch-head-main"><span class="ch-title">' + esc(ch.title) + '</span><span class="ch-sub">' + esc(ch.sub) + '</span></span>\n';
  const range = n === 1 ? ch.letter + '1' : ch.letter + '1–' + ch.letter + n;
  s += '  <span class="ch-meta"><span class="ch-range">' + range + '</span><span class="ch-count">' + n + (n === 1 ? ' lesson' : ' lessons') + '</span></span>\n';
  s += '  ' + CHEVRON + '\n';
  s += '</button></h2>\n';
  s += '<div class="ch-wrap"><div class="ch-body" id="chb-' + ch.letter + '">\n';
  s += '<p class="ch-intro">' + esc(ch.sub) + '</p>\n';
  s += '<div class="toc">\n';
  let group = '';
  for (const L of mine) {
    if (L.group !== group) {
      group = L.group;
      s += '  <h3 class="group">' + esc(group) + '</h3>\n';
    }
    s += entryHtml(L);
  }
  s += '</div>\n</div></div>\n</section>\n\n';
  return s;
}

function buildIndex(lessons) {
  const doneCount = lessons.filter(written).length;
  let chapters = '';
  for (const ch of CHAPTERS) {
    chapters += chapterHtml(ch, lessons);
  }
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>try{if(localStorage.getItem('mc_theme')==='dark'){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Black Holes in HLSL — Tutorial Explainers</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css">
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js"></script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/contrib/auto-render.min.js"></script>
<link rel="stylesheet" href="assets/learn.css">
</head>
<body class="index">

<div class="wrap">

<h1>Black Holes in HLSL — Tutorial Explainers</h1>
<p class="sub">Interactive pages that build a Schwarzschild and a Kerr black hole renderer in Unity, starting from the math.</p>

<div class="hero"><img src="images/hero.jpg" width="1600" height="757" alt="A rendered black hole: a glowing accretion disk crosses in front of a dark shadow, and the far side of the disk is lensed into an arc above and below it. A small planet sits at the right edge of the disk."></div>

<p class="lead">Each page explains one idea, with the math typeset, the shader code annotated, and figures you can play with in the browser: 2D diagrams and 3D scenes drawn with WebGPU. Chapter A builds the math from scratch and chapter B the physics, so no general relativity is assumed. Chapters C to E build the renderer in Unity: first a non-rotating black hole, then a spinning one, then the spinning one shaded the way it would really look. Chapter F uses the same tools for something else, a wormhole.</p>

<div class="callout">
The whole series rests on one idea: light follows the straightest possible path through curved spacetime. Trace that path backward from the camera, one ray per pixel, and see what it reaches: the sky, the glowing gas around the hole, or nothing at all.
</div>

${introHtml()}
<div class="overview" id="overview"></div>

<div class="toolbar">
  <label class="search">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="M11 11l3.5 3.5"/></svg>
    <input id="q" type="search" placeholder="Filter lessons — try &ldquo;RK4&rdquo;, &ldquo;metric&rdquo;, &ldquo;Doppler&rdquo;&hellip;" autocomplete="off" spellcheck="false">
  </label>
  <button class="tb-btn" id="expandAll" type="button">Expand all</button>
  <button class="tb-btn" id="collapseAll" type="button">Collapse all</button>
  <span class="tb-count" id="count"></span>
</div>

<p class="empty" id="empty">No lessons match that filter.</p>

${chapters}<p class="foot">${doneCount} of ${lessons.length} lessons written so far. Entries with a dashed border are planned. Units: unless a page says otherwise, $G = c = 1$, so a mass is measured as a length ($M$) and the Schwarzschild radius is $r_s = 2M$.</p>

</div>

<script src="assets/learn.js"></script>
<script src="assets/contents.js"></script>
</body>
</html>
`;
  fs.writeFileSync(path.join(LEARN, 'index.html'), html);
  return doneCount;
}

function navLink(L, cls, rel) {
  const arrowL = '<span class="ico" aria-hidden="true">◄</span> ';
  const arrowR = ' <span class="ico" aria-hidden="true">►</span>';
  const label = (L.id ? L.id + ' — ' : '') + esc(L.title);
  const text = (cls === 'prev') ? arrowL + label : label + arrowR;
  return '  <a class="' + cls + '" href="' + L.file + '" rel="' + rel + '">' + text + '</a>\n';
}

function navHtml(lessons, i, where) {
  let s = '<nav class="pagenav pagenav-' + where + '" aria-label="Lesson navigation">\n';
  if (i > 0) {
    s += navLink(lessons[i - 1], 'prev', 'prev');
  }
  s += '  <a class="toc" href="index.html' + (lessons[i].letter ? '#ch-' + lessons[i].letter : '') + '">Table of contents</a>\n';
  if (i + 1 < lessons.length) {
    s += navLink(lessons[i + 1], 'next', 'next');
  }
  s += '</nav>';
  return s;
}

// lessons: only the written ones, so that the links skip a planned lesson.
function stampNav(lessons) {
  let n = 0;
  for (let i = 0; i < lessons.length; i++) {
    const L = lessons[i];
    const p = path.join(LEARN, L.file);
    let s = fs.readFileSync(p, 'utf8');
    const before = s;
    s = s.replace(/<nav class="pagenav pagenav-top"[\s\S]*?<\/nav>/, navHtml(lessons, i, 'top'));
    s = s.replace(/<nav class="pagenav pagenav-bottom"[\s\S]*?<\/nav>/, navHtml(lessons, i, 'bottom'));
    if (s !== before) {
      fs.writeFileSync(p, s);
      n++;
    }
  }
  return n;
}

const lessons = allLessons();
const done = buildIndex(lessons);
const stamped = stampNav([INTRO].concat(lessons).filter(written));
console.log('index.html: ' + done + ' of ' + lessons.length + ' lessons written; navigation updated in ' + stamped + ' pages');
