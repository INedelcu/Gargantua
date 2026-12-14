/* Shared page script: math typesetting, light/dark theme, heading links, code theme.
   Loaded at the end of <body> without "defer", before the page's figure scripts. */

var LEARN_THEME_KEY = 'mc_theme';
var LEARN_PRISM_LIGHT = 'https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/themes/prism-coy.min.css';
var LEARN_PRISM_DARK = 'https://cdn.jsdelivr.net/npm/prism-themes@1.9.0/themes/prism-one-dark.min.css';
var LEARN_LINK_ICON = '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25Zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0Z"></path></svg>';
var LEARN_SUN = '<svg class="ic-sun" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.1"/><path d="M12 2.4v2.2M12 19.4v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.4 12h2.2M19.4 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/></svg>';
var LEARN_MOON = '<svg class="ic-moon" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20.2 14.6A8.2 8.2 0 0 1 9.4 3.8a.7.7 0 0 0-.94-.86A9 9 0 1 0 21.06 15.5a.7.7 0 0 0-.86-.9Z"/></svg>';

// Macros available in every formula on every page.
var LEARN_KATEX_MACROS = {
  '\\dd': '\\mathrm{d}',
  '\\vect': '\\mathbf{#1}',
  // KaTeX's \mathbf has no bold lowercase Greek, so \uvec\phi (a control word) uses \boldsymbol;
  // \uvec r stays upright bold.
  '\\uvec': function (ctx) {
    return /^\\[a-zA-Z]+$/.test(ctx.future().text) ? '\\hat{\\boldsymbol{#1}}' : '\\hat{\\mathbf{#1}}';
  },
  '\\pd': '\\frac{\\partial #1}{\\partial #2}',
  '\\tder': '\\frac{\\mathrm{d} #1}{\\mathrm{d} #2}'
};

var learnTheme = 'light';
var learnThemeListeners = [];

function learnRenderMath(root) {
  if (typeof renderMathInElement !== 'function') {
    return;
  }
  renderMathInElement(root || document.body, {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '$', right: '$', display: false },
      { left: '\\[', right: '\\]', display: true },
      { left: '\\(', right: '\\)', display: false }
    ],
    macros: LEARN_KATEX_MACROS,
    ignoredClasses: ['nomath'],
    throwOnError: false
  });
}

// Typesets one formula into an element (used by figure readouts).
function learnTex(el, tex, display) {
  if (typeof katex === 'undefined') {
    el.textContent = tex;
    return;
  }
  katex.render(tex, el, { displayMode: !!display, macros: LEARN_KATEX_MACROS, throwOnError: false });
}

function learnAddHeadingLinks() {
  var heads = document.querySelectorAll('.wrap h2[id]');
  var i;
  for (i = 0; i < heads.length; i++) {
    var h = heads[i];
    if (h.querySelector('.hlink')) {
      continue;
    }
    var a = document.createElement('a');
    a.className = 'hlink';
    a.href = '#' + h.id;
    a.title = 'Link to this section';
    a.innerHTML = LEARN_LINK_ICON;
    h.appendChild(a);
  }
}

function learnApplyTheme(t) {
  var root = document.documentElement;
  root.classList.add('theme-anim-off');
  if (t === 'dark') {
    root.setAttribute('data-theme', 'dark');
  } else {
    root.removeAttribute('data-theme');
  }
  var btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
  }
  var link = document.getElementById('prism-theme');
  if (link) {
    link.href = (t === 'dark') ? LEARN_PRISM_DARK : LEARN_PRISM_LIGHT;
  }
  void document.body.offsetWidth;
  requestAnimationFrame(learnThemeAnimOnFrame1);
  var i;
  for (i = 0; i < learnThemeListeners.length; i++) {
    learnThemeListeners[i](t);
  }
}

function learnThemeAnimOnFrame1() {
  requestAnimationFrame(learnThemeAnimOnFrame2);
}

function learnThemeAnimOnFrame2() {
  document.documentElement.classList.remove('theme-anim-off');
}

function learnOnThemeClick() {
  learnTheme = (learnTheme === 'dark') ? 'light' : 'dark';
  learnApplyTheme(learnTheme);
  try {
    localStorage.setItem(LEARN_THEME_KEY, learnTheme);
  } catch (e) {
    // storage can be unavailable (private mode); the switch still works for this page
  }
}

function learnOnStorage(e) {
  if (e.key === LEARN_THEME_KEY) {
    learnTheme = (e.newValue === 'dark') ? 'dark' : 'light';
    learnApplyTheme(learnTheme);
  }
}

// Figures call this to redraw when the theme changes (colors come from CSS variables).
function learnOnThemeChange(fn) {
  learnThemeListeners.push(fn);
}

function learnInitTheme() {
  var btn = document.getElementById('theme-toggle');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'theme-toggle';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Toggle dark / light theme');
    btn.title = 'Toggle dark / light theme';
    btn.innerHTML = LEARN_SUN + LEARN_MOON;
    document.body.insertBefore(btn, document.body.firstChild);
  }
  learnTheme = (document.documentElement.getAttribute('data-theme') === 'dark') ? 'dark' : 'light';
  btn.setAttribute('aria-pressed', learnTheme === 'dark' ? 'true' : 'false');
  btn.addEventListener('click', learnOnThemeClick);
  window.addEventListener('storage', learnOnStorage);
}

// learn.js is loaded at the end of <body>, before the figure scripts; KaTeX is loaded with "defer"
// and is ready at DOMContentLoaded. Figures start from learnWhenReady so their readouts can use learnTex.
var learnReadyQueue = [];
var learnIsReady = false;

function learnWhenReady(fn) {
  if (learnIsReady) {
    fn();
  } else {
    learnReadyQueue.push(fn);
  }
}

function learnOnDomReady() {
  learnRenderMath(document.body);
  learnIsReady = true;
  var i;
  for (i = 0; i < learnReadyQueue.length; i++) {
    learnReadyQueue[i]();
  }
  learnReadyQueue = [];
}

function learnInit() {
  learnInitTheme();
  learnAddHeadingLinks();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', learnOnDomReady);
  } else {
    learnOnDomReady();
  }
}

learnInit();
