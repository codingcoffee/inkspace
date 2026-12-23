/**
 * Canvas stylesheet, shipped as a string so it can be injected into the
 * document or a shadow root without any bundler configuration.
 * Everything is scoped under `.napkin` and themed via `--napkin-*` variables.
 */
export const NAPKIN_CSS = /* css */ `
.napkin {
  --napkin-cursor-rotate: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M19 12a7 7 0 1 1-2.05-4.95' fill='none' stroke='white' stroke-width='4' stroke-linecap='round'/%3E%3Cpath d='M19 12a7 7 0 1 1-2.05-4.95' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'/%3E%3Cpath d='M17.5 3.5v4h-4' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") 12 12, grab;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  outline: none;
  background: var(--napkin-background);
  color: var(--napkin-text);
  font-family: var(--napkin-font-sans);
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  -webkit-user-select: none;
  contain: strict;
  isolation: isolate;
}
.napkin *, .napkin *::before, .napkin *::after { box-sizing: border-box; }
.napkin-canvas { position: absolute; inset: 0; touch-action: none; overflow: hidden; }
.napkin[data-tool="hand"] .napkin-canvas { cursor: grab; }
.napkin.is-grabbing .napkin-canvas, .napkin.is-grabbing .napkin-canvas * { cursor: grabbing !important; }
.napkin[data-tool="draw"] .napkin-canvas, .napkin[data-tool="highlighter"] .napkin-canvas,
.napkin[data-tool="rect"] .napkin-canvas, .napkin[data-tool="ellipse"] .napkin-canvas, .napkin[data-tool="diamond"] .napkin-canvas,
.napkin[data-tool="triangle"] .napkin-canvas, .napkin[data-tool="hexagon"] .napkin-canvas, .napkin[data-tool="cylinder"] .napkin-canvas,
.napkin[data-tool="arrow"] .napkin-canvas, .napkin[data-tool="line"] .napkin-canvas, .napkin[data-tool="frame"] .napkin-canvas,
.napkin[data-tool="sticky"] .napkin-canvas, .napkin[data-tool="doc"] .napkin-canvas, .napkin[data-tool="node"] .napkin-canvas { cursor: crosshair; }
.napkin[data-tool="text"] .napkin-canvas { cursor: text; }
.napkin[data-tool="eraser"] .napkin-canvas { cursor: cell; }
.napkin[data-tool="laser"] .napkin-canvas, .napkin[data-tool="comment"] .napkin-canvas { cursor: crosshair; }

.napkin-grid {
  position: absolute; inset: 0; pointer-events: none;
  background-image: radial-gradient(circle, var(--napkin-grid) 1px, transparent 1.2px);
}
.napkin-world {
  position: absolute; left: 0; top: 0; width: 0; height: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.napkin-shape {
  position: absolute; left: 0; top: 0;
  pointer-events: none;
}
.napkin.is-readonly .napkin-shape { pointer-events: none; }
.napkin-shape svg { position: absolute; left: 0; top: 0; overflow: visible; }

/* Labels and text ------------------------------------------------------- */
.napkin-label {
  position: absolute; inset: 0;
  display: flex; flex-direction: column;
  padding: 10px 14px;
  line-height: 1.32;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.napkin-label > * { pointer-events: auto; }
.napkin-label p, .napkin-label h1, .napkin-label h2, .napkin-label h3 { margin: 0; }
.napkin-label ul, .napkin-label ol { margin: 0; padding-left: 1.2em; text-align: left; }
.napkin-label.is-editing { pointer-events: auto; }

.napkin-text { position: absolute; left: 0; top: 0; width: 100%; line-height: 1.4; overflow-wrap: anywhere; }
.napkin-shape[data-autosize] .napkin-text { width: max-content; min-width: 100%; white-space: pre; }
.napkin-shape[data-autosize] .napkin-text .napkin-md-surface { white-space: pre; }

.napkin-sticky { position: absolute; inset: 0; --fold: 22px; }
/* The paper: lit from the top left, with the bottom-right corner cut away for the fold. */
.napkin-sticky-paper {
  position: absolute; inset: 0; border-radius: 2px;
  background:
    linear-gradient(168deg, rgba(255,255,255,.42), rgba(255,255,255,0) 38%),
    linear-gradient(to bottom, rgba(0,0,0,0) 70%, rgba(0,0,0,.035)),
    var(--sticky-bg);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--fold)), calc(100% - var(--fold)) 100%, 0 100%);
}
/* The folded corner: the back of the paper, shaded, casting a little shadow onto the front. */
.napkin-sticky-fold {
  position: absolute; right: 0; bottom: 0; width: var(--fold); height: var(--fold);
  background:
    linear-gradient(315deg, transparent 50%, rgba(0,0,0,.14) 50%, rgba(255,255,255,.28)),
    linear-gradient(315deg, transparent 50%, var(--sticky-bg) 50%);
  border-top-left-radius: 2px 2px;
  filter: drop-shadow(-1px -1px 1.5px rgba(0,0,0,.14));
}
/* Lifted edges: shadow along the bottom and left, fading out before the fold. */
.napkin-sticky-shadow {
  position: absolute; left: 3px; right: calc(var(--fold) + 4px); bottom: 1px; height: 40%;
  box-shadow: -1px 8px 12px -6px rgba(0,0,0,.32), 0 1px 2px rgba(0,0,0,.1);
  border-radius: 0 0 40% 6px / 0 0 10px 6px;
}
.napkin.is-dark .napkin-sticky-paper {
  background: linear-gradient(168deg, rgba(255,255,255,.09), rgba(255,255,255,0) 45%), var(--sticky-bg);
}
.napkin.is-dark .napkin-sticky-fold {
  background:
    linear-gradient(315deg, transparent 50%, rgba(0,0,0,.25) 50%, rgba(255,255,255,.08)),
    linear-gradient(315deg, transparent 50%, var(--sticky-bg) 50%);
}
.napkin.is-dark .napkin-sticky-shadow { box-shadow: -1px 10px 14px -6px rgba(0,0,0,.7), 0 1px 2px rgba(0,0,0,.4); }
/* Pushpin: a glossy head with a short shadow falling down-right. */
.napkin-sticky-pin {
  position: absolute; left: 50%; top: -5px; width: 15px; height: 15px; margin-left: -7.5px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, rgba(255,255,255,.75) 0 12%, rgba(255,255,255,0) 40%), var(--sticky-pin);
  box-shadow: inset -1.5px -2px 3px rgba(0,0,0,.28), 3px 4px 4px -1px rgba(0,0,0,.3);
}
.napkin.is-far .napkin-sticky-shadow, .napkin.is-far .napkin-sticky-pin { display: none; }
.napkin.is-far .napkin-sticky-fold { filter: none; }
.napkin-sticky-text { position: absolute; inset: 0; padding: 22px 18px 16px; line-height: 1.35; overflow: hidden; overflow-wrap: anywhere; color: var(--napkin-text); }

.napkin-doc {
  position: absolute; inset: 0;
  border-radius: 12px;
  background: var(--napkin-doc-fill);
  border: 1px solid var(--napkin-panel-border);
  box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 12px 32px -16px rgba(0,0,0,.18);
  overflow: hidden;
}
.napkin-doc::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--doc-accent); }
.napkin-doc-body {
  position: absolute; inset: 0; padding: 20px 26px 24px;
  font-size: 15px; line-height: 1.6; overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
          mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
}
.napkin-doc-body.is-editing { overflow: auto; -webkit-mask-image: none; mask-image: none; }
.napkin-doc-body.is-empty::before { content: 'Empty doc — double-click to write'; color: var(--napkin-muted); }
/* Far zoom: skip shadows. Tiny zoom: text would be ~1px tall, so docs show placeholder lines instead. */
.napkin.is-far .napkin-doc { box-shadow: none; }
.napkin.is-tiny .napkin-shape:not(.is-editing) :is(.napkin-prose:not(.napkin-doc-body), .napkin-doc-body > *, .napkin-label, .napkin-arrow-label) { visibility: hidden; }
.napkin.is-tiny .napkin-shape:not(.is-editing) .napkin-doc-body:not(.is-empty) {
  background: repeating-linear-gradient(to bottom, color-mix(in srgb, var(--napkin-text) 16%, transparent) 0 22px, transparent 22px 44px) content-box;
}
.napkin-shape.is-editing .napkin-doc { box-shadow: 0 0 0 1.5px var(--napkin-selection), 0 12px 32px -16px rgba(0,0,0,.25); }

.napkin-frame {
  position: absolute; inset: 0; border-radius: 8px;
  background: var(--napkin-frame-fill);
  border: 1px solid var(--frame-color, var(--napkin-panel-border));
}
.napkin-frame-title {
  position: absolute; left: 0; top: 0;
  color: var(--napkin-muted); font-weight: 500; white-space: nowrap;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis;
  transform-origin: 0 100%;
}
.napkin-frame-name-input {
  position: absolute; z-index: 20; font: 500 12.5px var(--napkin-font-sans);
  padding: 3px 6px; border-radius: 6px; border: 1px solid var(--napkin-selection);
  background: var(--napkin-panel); color: var(--napkin-text); outline: none; min-width: 160px;
}

.napkin-image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 4px; user-select: none; -webkit-user-drag: none; }

.napkin-node { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; }
.napkin-node-icon {
  display: flex; align-items: center; justify-content: center; flex: none;
  border-radius: 22%; border: 1.5px solid;
}
.napkin-node-icon svg { position: static; width: 55%; height: 55%; }
.napkin-node-icon.is-sketch { border-radius: 26% 20% 24% 18% / 20% 26% 18% 24%; border-width: 2px; }
.napkin-node-label { position: static; padding: 0; text-align: center; width: 160%; margin: 0 -30%; align-items: center; color: var(--napkin-text); }

.napkin-embed { position: absolute; inset: 0; border-radius: 8px; overflow: hidden; background: var(--napkin-panel); border: 1px solid var(--napkin-panel-border); }
.napkin-embed iframe { width: 100%; height: 100%; border: 0; display: block; }
.napkin-embed-shield { position: absolute; inset: 0; }
.napkin-shape.is-interactive .napkin-embed-shield { display: none; }
.napkin-shape.is-interactive { pointer-events: auto; }

.napkin-arrow-label {
  position: absolute; transform: translate(-50%, -50%);
  padding: 2px 6px; border-radius: 4px;
  /* Hosts with a transparent canvas can set --napkin-label-bg to keep labels legible. */
  background: var(--napkin-label-bg, var(--napkin-background));
  white-space: pre; text-align: center; line-height: 1.3;
  max-width: 320px;
}
.napkin-arrow-label.is-empty { display: none; }
.napkin-arrow-label p { margin: 0; }
.napkin-arrow-label.is-editing { min-width: 60px; white-space: normal; }

/* Prose (rendered markdown) -------------------------------------------- */
.napkin-prose { color: inherit; }
.napkin-prose > :first-child { margin-top: 0; }
.napkin-prose > :last-child { margin-bottom: 0; }
.napkin-prose p { margin: .35em 0; }
.napkin-prose h1 { font-size: 1.65em; line-height: 1.2; margin: .1em 0 .45em; letter-spacing: -.015em; font-weight: 700; }
.napkin-prose h2 { font-size: 1.3em; line-height: 1.25; margin: .9em 0 .35em; letter-spacing: -.01em; font-weight: 650; }
.napkin-prose h3 { font-size: 1.1em; margin: .8em 0 .3em; font-weight: 650; }
.napkin-prose h4, .napkin-prose h5, .napkin-prose h6 { font-size: 1em; margin: .7em 0 .25em; font-weight: 650; }
.napkin-prose ul, .napkin-prose ol { margin: .35em 0; padding-left: 1.35em; }
.napkin-prose li { margin: .12em 0; }
.napkin-prose li::marker { color: var(--napkin-muted); }
.napkin-prose ul.contains-task-list, .napkin-prose ol.contains-task-list { list-style: none; padding-left: .2em; }
.napkin-prose li.task-list-item input[type="checkbox"] { margin: 0 .45em 0 0; vertical-align: -.1em; width: .95em; height: .95em; accent-color: var(--napkin-accent); pointer-events: auto; cursor: pointer; }
.napkin-prose li.task-list-item.is-done { color: var(--napkin-muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--napkin-muted) 60%, transparent); }
.napkin-prose li > p { margin: .2em 0; }
.napkin-prose kbd { font-family: var(--napkin-font-mono); font-size: .82em; padding: .05em .4em; border: 1px solid var(--napkin-panel-border); border-bottom-width: 2px; border-radius: 5px; background: var(--napkin-code-bg); }
.napkin-prose details { margin: .4em 0; }
.napkin-prose summary { cursor: pointer; pointer-events: auto; font-weight: 600; }
.napkin-prose .markdown-alert { margin: .5em 0; padding: .15em 0 .15em .9em; border-left: 3px solid var(--alert); }
.napkin-prose .markdown-alert-title { color: var(--alert); font-weight: 650; margin: .2em 0; }
.napkin-prose .markdown-alert-note { --alert: var(--napkin-blue); }
.napkin-prose .markdown-alert-tip { --alert: var(--napkin-green); }
.napkin-prose .markdown-alert-important { --alert: var(--napkin-violet); }
.napkin-prose .markdown-alert-warning { --alert: var(--napkin-orange); }
.napkin-prose .markdown-alert-caution { --alert: var(--napkin-red); }
.napkin-prose .footnote-ref a { text-decoration: none; font-size: .8em; }
.napkin-prose .footnotes { margin-top: 1.2em; padding-top: .4em; border-top: 1px solid var(--napkin-panel-border); font-size: .88em; color: var(--napkin-muted); }
.napkin-prose .footnote-backref { text-decoration: none; }
.napkin-prose code { font-family: var(--napkin-font-mono); font-size: .88em; padding: .08em .32em; border-radius: 4px; background: var(--napkin-code-bg); }
.napkin-prose pre { margin: .6em 0; padding: .7em .85em; border-radius: 8px; background: var(--napkin-code-bg); overflow: hidden; font-size: .9em; line-height: 1.45; }
.napkin-prose pre code { padding: 0; background: none; font-size: 1em; }
.napkin-prose blockquote { margin: .5em 0; padding: .1em 0 .1em .9em; border-left: 3px solid var(--napkin-panel-border); color: var(--napkin-muted); }
.napkin-prose hr { border: 0; border-top: 1px solid var(--napkin-panel-border); margin: 1em 0; }
.napkin-prose a { color: var(--napkin-accent); text-decoration: underline; text-underline-offset: 2px; pointer-events: auto; }
.napkin-prose mark { background: color-mix(in srgb, var(--napkin-yellow) 35%, transparent); color: inherit; border-radius: 2px; padding: 0 .1em; }
.napkin-prose img { max-width: 100%; border-radius: 6px; vertical-align: middle; }
.napkin-prose p > img:only-child { display: block; margin: .5em 0; }
.napkin-prose table { border-collapse: collapse; margin: .6em 0; font-size: .92em; }
.napkin-prose th, .napkin-prose td { border: 1px solid var(--napkin-panel-border); padding: .25em .6em; }
.napkin-prose th { background: var(--napkin-code-bg); font-weight: 600; }

/* Markdown editor --------------------------------------------------------
   The highlight layer and the textarea must have identical metrics:
   same font, size, padding, wrapping. Highlighting never changes glyph
   widths (no bold weights or size changes) so the caret stays aligned. */
.napkin-md-editor { position: relative; width: 100%; min-height: 1.4em; pointer-events: auto; user-select: text; -webkit-user-select: text; }
.napkin-md-surface {
  margin: 0; padding: 0; border: 0;
  font: inherit; letter-spacing: inherit; line-height: inherit; text-align: inherit;
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: normal;
  tab-size: 2;
}
.napkin-md-highlight { position: relative; color: inherit; pointer-events: none; min-height: 1.4em; }
.napkin-md-mirror { position: absolute; inset: 0; visibility: hidden; pointer-events: none; }
.napkin-md-input {
  position: absolute; inset: 0; width: 100%; height: 100%;
  resize: none; overflow: hidden; outline: none; background: transparent;
  color: transparent; caret-color: var(--napkin-accent);
  -webkit-text-fill-color: transparent;
}
.napkin-md-input::selection { background: color-mix(in srgb, var(--napkin-accent) 28%, transparent); -webkit-text-fill-color: transparent; }
.napkin-md-input::placeholder { color: var(--napkin-muted); -webkit-text-fill-color: var(--napkin-muted); opacity: .8; }
.napkin-md-doc .napkin-md-surface { font-family: var(--napkin-font-mono); font-size: 13.5px; line-height: 1.65; }
.napkin-md-carets { position: absolute; inset: 0; pointer-events: none; }
.napkin-md-remote-caret { position: absolute; left: 0; top: 0; width: 2px; background: var(--caret-color); border-radius: 1px; }
.napkin-md-remote-caret::after {
  content: attr(data-name); position: absolute; left: -1px; bottom: 100%;
  font: 600 10px/1 var(--napkin-font-sans); color: #fff; background: var(--caret-color);
  padding: 2px 4px; border-radius: 3px 3px 3px 0; white-space: nowrap;
}
.md-mark { color: var(--napkin-muted); opacity: .75; }
.md-h { color: var(--napkin-text); -webkit-text-stroke: .045em currentColor; }
.md-h1 { color: var(--napkin-accent); }
.md-strong { -webkit-text-stroke: .045em currentColor; }
.md-em { color: color-mix(in srgb, var(--napkin-text) 70%, var(--napkin-violet)); }
.md-del { text-decoration: line-through; color: var(--napkin-muted); }
.md-hl { background: color-mix(in srgb, var(--napkin-yellow) 35%, transparent); }
.md-code, .md-code-block { color: var(--napkin-red); background: var(--napkin-code-bg); border-radius: 3px; }
.md-code-block { color: color-mix(in srgb, var(--napkin-text) 80%, var(--napkin-teal)); }
.md-link { color: var(--napkin-accent); }
.md-url { color: var(--napkin-muted); text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--napkin-muted) 50%, transparent); }
.md-quote { color: var(--napkin-muted); }
.md-task { color: var(--napkin-accent); }
.md-done-text { color: var(--napkin-muted); text-decoration: line-through; }

/* Live-preview editor: rendered markdown you can edit; markers show only on the caret's block. */
.napkin-md-live { position: relative; }
.napkin-live { outline: none; min-height: 1.6em; white-space: pre-wrap; overflow-wrap: anywhere; caret-color: var(--napkin-accent); cursor: text; pointer-events: auto; }
.napkin-live ::selection { background: color-mix(in srgb, var(--napkin-accent) 26%, transparent); }
.napkin-md-live.is-empty .napkin-live::before { content: attr(data-placeholder); position: absolute; color: var(--napkin-muted); pointer-events: none; }
.napkin-live .md-line { position: relative; min-height: 1.6em; }
.napkin-live .md-line:not(.is-active) .md-mark { display: none; }
.napkin-live .md-line.is-active .md-mark { color: var(--napkin-muted); opacity: .7; font-weight: 400; font-style: normal; text-decoration: none; background: none; }
.napkin-live .md-line:not(.is-active) .md-src { display: none; }
.napkin-live .md-line.is-active .md-src { color: var(--napkin-muted); font-size: .88em; }
.napkin-live .md-img { max-width: 100%; border-radius: 6px; display: block; margin: .4em 0; }
.napkin-live .ml-blank:not(.is-active) { min-height: 0; height: .4em; }
.napkin-live .ml-h { font-weight: 650; letter-spacing: -.01em; }
.napkin-live .ml-h1 { font-size: 1.65em; line-height: 1.2; font-weight: 700; letter-spacing: -.015em; margin-bottom: .15em; }
.napkin-live .ml-h2 { font-size: 1.3em; line-height: 1.25; padding-top: .5em; margin-bottom: .1em; }
.napkin-live .ml-h3 { font-size: 1.1em; padding-top: .4em; }
.napkin-live .ml-h4, .napkin-live .ml-h5, .napkin-live .ml-h6 { padding-top: .3em; }
.napkin-live .md-line:first-child { padding-top: 0; }
.napkin-live :is(.ml-ul, .ml-ol, .ml-task) { padding-left: calc((var(--indent, 0) + 1) * 1.35em); margin: .08em 0; }
.napkin-live .md-gutter { position: absolute; right: calc(100% - (var(--indent, 0) + 1) * 1.35em + .3em); white-space: pre; color: var(--napkin-muted); }
.napkin-live .ml-ul:not(.is-active) .md-gutter { color: transparent; }
.napkin-live .ml-ul:not(.is-active)::before { content: '•'; position: absolute; left: calc(var(--indent, 0) * 1.35em + .35em); color: var(--napkin-muted); }
.napkin-live .ml-ol .md-gutter { font-variant-numeric: tabular-nums; }
.napkin-live .ml-ol.is-active .md-gutter, .napkin-live .ml-ul.is-active .md-gutter, .napkin-live .ml-task.is-active .md-gutter { opacity: .75; }
.napkin-live .ml-task:not(.is-active) .md-gutter { display: none; }
.napkin-live .ml-task.is-active .md-check { display: none; }
.napkin-live .md-check { position: absolute; left: calc(var(--indent, 0) * 1.35em + .1em); top: .32em; width: .95em; height: .95em; border: 1.5px solid var(--napkin-muted); border-radius: 3px; cursor: pointer; user-select: none; }
.napkin-live .md-check.is-done { background: var(--napkin-accent); border-color: var(--napkin-accent); }
.napkin-live .md-check.is-done::after { content: ''; position: absolute; left: .26em; top: .06em; width: .22em; height: .48em; border: solid #fff; border-width: 0 2px 2px 0; transform: rotate(45deg); }
.napkin-live .ml-done .md-li-body { color: var(--napkin-muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--napkin-muted) 60%, transparent); }
.napkin-live .ml-quote { border-left: 3px solid var(--napkin-panel-border); padding-left: .9em; color: var(--napkin-muted); }
.napkin-live .ml-hr:not(.is-active) { color: transparent; }
.napkin-live .ml-hr:not(.is-active)::after { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 1px solid var(--napkin-panel-border); }
.napkin-live :is(.ml-code, .ml-fence) { font-family: var(--napkin-font-mono); font-size: .9em; line-height: 1.5; background: var(--napkin-code-bg); padding: 0 .85em; }
.napkin-live .ml-code-first, .napkin-live .ml-fence + .ml-code { padding-top: .55em; border-radius: 8px 8px 0 0; }
.napkin-live .ml-code-last { padding-bottom: .55em; border-radius: 0 0 8px 8px; }
.napkin-live .ml-code-first.ml-code-last { border-radius: 8px; }
.napkin-live .ml-fence:not(.is-active) { display: none; }
.napkin-live .ml-fence { color: var(--napkin-muted); }
.napkin-live .ml-table { display: none; }
.napkin-live .ml-setext:not(.is-active) { display: none; }
.napkin-live .ml-setext { color: var(--napkin-muted); font-family: var(--napkin-font-mono); font-size: .85em; }
.napkin-live .ml-icode { font-family: var(--napkin-font-mono); font-size: .9em; line-height: 1.5; background: var(--napkin-code-bg); padding: 0 .85em; }
.napkin-live .ml-icode.ml-code-first { padding-top: .55em; border-radius: 8px 8px 0 0; }
.napkin-live .ml-icode.ml-code-last { padding-bottom: .55em; border-radius: 0 0 8px 8px; }
.napkin-live .ml-icode.ml-code-first.ml-code-last { border-radius: 8px; }
.napkin-live :is(.ml-html, .ml-ref) { font-family: var(--napkin-font-mono); font-size: .85em; color: var(--napkin-muted); }
.napkin-live .md-fn-label, .napkin-live .md-html { color: var(--napkin-muted); font-family: var(--napkin-font-mono); font-size: .85em; }
.napkin-live .md-fnref { color: var(--napkin-accent); }
.napkin-live .ml-alert { border-left-color: var(--alert); color: inherit; }
.napkin-live .md-alert-title { color: var(--alert); font-weight: 650; }
.napkin-live .md-line.is-active .md-alert-title { display: none; }
.napkin-live .ml-alert-note { --alert: var(--napkin-blue); }
.napkin-live .ml-alert-tip { --alert: var(--napkin-green); }
.napkin-live .ml-alert-important { --alert: var(--napkin-violet); }
.napkin-live .ml-alert-warning { --alert: var(--napkin-orange); }
.napkin-live .ml-alert-caution { --alert: var(--napkin-red); }
/* A paragraph written over several lines reads as one, like the rendered doc, until the caret enters it. */
.napkin-live .ml-para:not(.is-active) { display: inline; }
.napkin-live .ml-para:not(.is-active):not(.ml-plast)::after { content: ' '; }
.napkin-live .ml-para.ml-hard:not(.is-active)::after { content: '\\A'; white-space: pre; }
.napkin-live .md-widget { position: relative; white-space: normal; overflow-wrap: normal; }
.napkin-live .md-widget table { margin: .4em 0; }
.napkin-live .md-table-widget { width: fit-content; max-width: 100%; }
.napkin-live .md-table-widget :is(th, td) { white-space: pre-wrap; min-width: 3em; cursor: text; }
.napkin-live .md-table-widget :is(th, td):not(.is-active) .md-mark { display: none; }
.napkin-live .md-table-widget :is(th, td).is-active .md-mark { color: var(--napkin-muted); opacity: .7; font-weight: 400; font-style: normal; text-decoration: none; background: none; }
.napkin-live .md-table-widget :is(th, td).is-active { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--napkin-accent) 55%, transparent); }
.napkin-live .md-table-widget .md-cell-missing { cursor: pointer; background: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--napkin-muted) 10%, transparent) 6px 7px); }
.napkin-live .md-table-tools { position: absolute; right: 0; top: .4em; transform: translateY(calc(-100% - 3px)); display: none; gap: 2px; padding: 2px; z-index: 2; background: var(--napkin-panel); border: 1px solid var(--napkin-panel-border); border-radius: 8px; box-shadow: var(--napkin-panel-shadow); font: 500 12px/1 var(--napkin-font-sans); user-select: none; }
.napkin-live .md-table-widget.is-current .md-table-tools { display: flex; }
.napkin-live .md-table-tools button { border: 0; background: none; color: var(--napkin-text); padding: 5px 8px; border-radius: 6px; cursor: pointer; font: inherit; white-space: nowrap; }
.napkin-live .md-table-tools button:hover { background: var(--napkin-hover); }
.napkin-doc-mode { position: absolute; right: 0; bottom: calc(100% + 8px); display: flex; gap: 2px; padding: 2px; pointer-events: auto; background: var(--napkin-panel); border: 1px solid var(--napkin-panel-border); border-radius: 9px; box-shadow: var(--napkin-panel-shadow); font: 500 12px/1 var(--napkin-font-sans); user-select: none; z-index: 5; }
.napkin-doc-mode button { border: 0; background: none; color: var(--napkin-muted); padding: 6px 10px; border-radius: 7px; cursor: pointer; font: inherit; }
.napkin-doc-mode button:hover { color: var(--napkin-text); background: var(--napkin-hover); }
.napkin-doc-mode button.is-on { color: var(--napkin-accent-text); background: var(--napkin-accent); }
.napkin-live .md-link { color: var(--napkin-accent); text-decoration: underline; text-underline-offset: 2px; }
.napkin-live .md-line.is-active .md-url { color: var(--napkin-muted); text-decoration: none; }

/* Overlay ------------------------------------------------------------- */
.napkin-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.napkin-overlay .napkin-selection { fill: none; stroke: var(--napkin-selection); stroke-width: 1.5; }
.napkin-overlay .napkin-selection.is-editing { stroke-opacity: .5; }
.napkin-overlay .napkin-selection.is-locked { stroke-dasharray: 4 3; }
.napkin-overlay .napkin-selection-shape { fill: none; stroke: var(--napkin-selection); stroke-width: 1; stroke-opacity: .55; }
.napkin-overlay .napkin-hover { fill: none; stroke: var(--napkin-selection); stroke-width: 1.5; stroke-opacity: .5; }
.napkin-overlay .napkin-handle { fill: var(--napkin-panel); stroke: var(--napkin-selection); stroke-width: 1.5; }
.napkin-overlay .napkin-handle-rotate { fill: var(--napkin-panel); }
.napkin-overlay .napkin-handle-arrow-mid { fill: var(--napkin-selection); stroke: var(--napkin-panel); }
.napkin-overlay .napkin-brush { fill: var(--napkin-selection-fill); stroke: var(--napkin-selection); stroke-width: 1; stroke-opacity: .6; }
.napkin-overlay .napkin-snap { stroke: var(--napkin-red); stroke-width: 1; stroke-dasharray: 3 3; }
.napkin-overlay .napkin-binding { fill: var(--napkin-selection-fill); stroke: var(--napkin-selection); stroke-width: 2; }
.napkin-overlay .napkin-erasing { fill: rgba(128,128,128,.18); stroke: var(--napkin-muted); stroke-width: 1; stroke-dasharray: 3 3; }
.napkin-overlay .napkin-remote-selection { fill: none; stroke: var(--peer); stroke-width: 1.5; stroke-opacity: .85; }
.napkin-overlay .napkin-remote-editing { fill: none; stroke: var(--peer); stroke-width: 2; stroke-dasharray: 5 4; }
.napkin-overlay .napkin-laser { fill: none; stroke: var(--peer, #ff3b47); stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; filter: drop-shadow(0 0 4px var(--peer, #ff3b47)); opacity: .9; }

.napkin-cursors { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.napkin-cursor { position: absolute; left: 0; top: 0; transition: transform 90ms linear; will-change: transform; }
.napkin-cursor svg { display: block; filter: drop-shadow(0 1px 1px rgba(0,0,0,.25)); }
.napkin-cursor path { fill: var(--peer); stroke: #fff; stroke-width: 1.25; stroke-linejoin: round; }
.napkin-cursor span {
  position: absolute; left: 14px; top: 16px; white-space: nowrap;
  font: 600 11px/1 var(--napkin-font-sans); color: #fff; background: var(--peer);
  padding: 4px 6px; border-radius: 4px 9px 9px 9px;
}
.napkin-cursor.is-agent span { background: linear-gradient(120deg, var(--peer), color-mix(in srgb, var(--peer) 55%, #7b4fe0)); }

@media (prefers-reduced-motion: reduce) { .napkin-cursor { transition: none; } }
`
