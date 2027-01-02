/**
 * Canvas stylesheet, shipped as a string so it can be injected into the
 * document or a shadow root without any bundler configuration.
 * Everything is scoped under `.inkspace` and themed via `--inkspace-*` variables.
 */
import { codeCss } from '../markdown/code'

export const INKSPACE_CSS = /* css */ `
.inkspace {
  --inkspace-cursor-rotate: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M19 12a7 7 0 1 1-2.05-4.95' fill='none' stroke='white' stroke-width='4' stroke-linecap='round'/%3E%3Cpath d='M19 12a7 7 0 1 1-2.05-4.95' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'/%3E%3Cpath d='M17.5 3.5v4h-4' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") 12 12, grab;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  outline: none;
  background: var(--inkspace-background);
  color: var(--inkspace-text);
  font-family: var(--inkspace-font-sans);
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  -webkit-user-select: none;
  contain: strict;
  isolation: isolate;
}
.inkspace *, .inkspace *::before, .inkspace *::after { box-sizing: border-box; }
.inkspace-canvas { position: absolute; inset: 0; touch-action: none; overflow: hidden; }
.inkspace[data-tool="hand"] .inkspace-canvas { cursor: grab; }
.inkspace.is-grabbing .inkspace-canvas, .inkspace.is-grabbing .inkspace-canvas * { cursor: grabbing !important; }
.inkspace[data-tool="draw"] .inkspace-canvas, .inkspace[data-tool="highlighter"] .inkspace-canvas,
.inkspace[data-tool="rect"] .inkspace-canvas, .inkspace[data-tool="ellipse"] .inkspace-canvas, .inkspace[data-tool="diamond"] .inkspace-canvas,
.inkspace[data-tool="triangle"] .inkspace-canvas, .inkspace[data-tool="hexagon"] .inkspace-canvas, .inkspace[data-tool="cylinder"] .inkspace-canvas,
.inkspace[data-tool="arrow"] .inkspace-canvas, .inkspace[data-tool="line"] .inkspace-canvas, .inkspace[data-tool="frame"] .inkspace-canvas,
.inkspace[data-tool="sticky"] .inkspace-canvas, .inkspace[data-tool="doc"] .inkspace-canvas, .inkspace[data-tool="node"] .inkspace-canvas { cursor: crosshair; }
.inkspace[data-tool="text"] .inkspace-canvas { cursor: text; }
.inkspace[data-tool="eraser"] .inkspace-canvas { cursor: cell; }
.inkspace[data-tool="laser"] .inkspace-canvas, .inkspace[data-tool="comment"] .inkspace-canvas { cursor: crosshair; }

.inkspace-grid {
  position: absolute; inset: 0; pointer-events: none;
  background-image: radial-gradient(circle, var(--inkspace-grid) 1px, transparent 1.2px);
}
.inkspace-world {
  position: absolute; left: 0; top: 0; width: 0; height: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.inkspace-shape {
  position: absolute; left: 0; top: 0;
  pointer-events: none;
}
.inkspace.is-readonly .inkspace-shape { pointer-events: none; }
.inkspace-shape svg { position: absolute; left: 0; top: 0; overflow: visible; }

/* Labels and text ------------------------------------------------------- */
.inkspace-label {
  position: absolute; inset: 0;
  display: flex; flex-direction: column;
  padding: 10px 14px;
  line-height: 1.32;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.inkspace-label > * { pointer-events: auto; }
.inkspace-label p, .inkspace-label h1, .inkspace-label h2, .inkspace-label h3 { margin: 0; }
.inkspace-label ul, .inkspace-label ol { margin: 0; padding-left: 1.2em; text-align: left; }
.inkspace-label.is-editing { pointer-events: auto; }

.inkspace-text { position: absolute; left: 0; top: 0; width: 100%; line-height: 1.4; overflow-wrap: anywhere; }
.inkspace-shape[data-autosize] .inkspace-text { width: max-content; min-width: 100%; white-space: pre; }
.inkspace-shape[data-autosize] .inkspace-text .inkspace-md-surface { white-space: pre; }

.inkspace-sticky { position: absolute; inset: 0; --fold: 22px; }
/* The paper: lit from the top left, with the bottom-right corner cut away for the fold. */
.inkspace-sticky-paper {
  position: absolute; inset: 0; border-radius: 2px;
  background:
    linear-gradient(168deg, rgba(255,255,255,.42), rgba(255,255,255,0) 38%),
    linear-gradient(to bottom, rgba(0,0,0,0) 70%, rgba(0,0,0,.035)),
    var(--sticky-bg);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--fold)), calc(100% - var(--fold)) 100%, 0 100%);
}
/* The folded corner: the back of the paper, shaded, casting a little shadow onto the front. */
.inkspace-sticky-fold {
  position: absolute; right: 0; bottom: 0; width: var(--fold); height: var(--fold);
  background:
    linear-gradient(315deg, transparent 50%, rgba(0,0,0,.14) 50%, rgba(255,255,255,.28)),
    linear-gradient(315deg, transparent 50%, var(--sticky-bg) 50%);
  border-top-left-radius: 2px 2px;
  filter: drop-shadow(-1px -1px 1.5px rgba(0,0,0,.14));
}
/* Lifted edges: shadow along the bottom and left, fading out before the fold. */
.inkspace-sticky-shadow {
  position: absolute; left: 3px; right: calc(var(--fold) + 4px); bottom: 1px; height: 40%;
  box-shadow: -1px 8px 12px -6px rgba(0,0,0,.32), 0 1px 2px rgba(0,0,0,.1);
  border-radius: 0 0 40% 6px / 0 0 10px 6px;
}
.inkspace.is-dark .inkspace-sticky-paper {
  background: linear-gradient(168deg, rgba(255,255,255,.09), rgba(255,255,255,0) 45%), var(--sticky-bg);
}
.inkspace.is-dark .inkspace-sticky-fold {
  background:
    linear-gradient(315deg, transparent 50%, rgba(0,0,0,.25) 50%, rgba(255,255,255,.08)),
    linear-gradient(315deg, transparent 50%, var(--sticky-bg) 50%);
}
.inkspace.is-dark .inkspace-sticky-shadow { box-shadow: -1px 10px 14px -6px rgba(0,0,0,.7), 0 1px 2px rgba(0,0,0,.4); }
/* Pushpin: a glossy head with a short shadow falling down-right. */
.inkspace-sticky-pin {
  position: absolute; left: 50%; top: -5px; width: 15px; height: 15px; margin-left: -7.5px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, rgba(255,255,255,.75) 0 12%, rgba(255,255,255,0) 40%), var(--sticky-pin);
  box-shadow: inset -1.5px -2px 3px rgba(0,0,0,.28), 3px 4px 4px -1px rgba(0,0,0,.3);
}
.inkspace.is-far .inkspace-sticky-shadow, .inkspace.is-far .inkspace-sticky-pin { display: none; }
.inkspace.is-far .inkspace-sticky-fold { filter: none; }
.inkspace-sticky-text { position: absolute; inset: 0; padding: 22px 18px 16px; line-height: 1.35; overflow: hidden; overflow-wrap: anywhere; color: var(--inkspace-text); }

.inkspace-doc {
  position: absolute; inset: 0;
  border-radius: 12px;
  background: var(--inkspace-doc-fill);
  border: 1px solid var(--inkspace-panel-border);
  box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 12px 32px -16px rgba(0,0,0,.18);
  overflow: hidden;
}
.inkspace-doc::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--doc-accent); }
.inkspace-doc-body {
  position: absolute; inset: 0; padding: 20px 26px 24px;
  font-size: 15px; line-height: 1.6; overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
          mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
}
.inkspace-doc-body.is-editing { overflow: auto; -webkit-mask-image: none; mask-image: none; }
.inkspace-doc-body.is-empty::before { content: 'Empty doc — double-click to write'; color: var(--inkspace-muted); }
/* Far zoom: skip shadows. Tiny zoom: text would be ~1px tall, so docs show placeholder lines instead. */
.inkspace.is-far .inkspace-doc { box-shadow: none; }
.inkspace.is-tiny .inkspace-shape:not(.is-editing) :is(.inkspace-prose:not(.inkspace-doc-body), .inkspace-doc-body > *, .inkspace-label, .inkspace-arrow-label) { visibility: hidden; }
.inkspace.is-tiny .inkspace-shape:not(.is-editing) .inkspace-doc-body:not(.is-empty) {
  background: repeating-linear-gradient(to bottom, color-mix(in srgb, var(--inkspace-text) 16%, transparent) 0 22px, transparent 22px 44px) content-box;
}
.inkspace-shape.is-editing .inkspace-doc { box-shadow: 0 0 0 1.5px var(--inkspace-selection), 0 12px 32px -16px rgba(0,0,0,.25); }

.inkspace-frame {
  position: absolute; inset: 0; border-radius: 8px;
  background: var(--inkspace-frame-fill);
  border: 1px solid var(--frame-color, var(--inkspace-panel-border));
}
.inkspace-frame-title {
  position: absolute; left: 0; top: 0;
  color: var(--inkspace-muted); font-weight: 500; white-space: nowrap;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis;
  transform-origin: 0 100%;
}
.inkspace-frame-name-input {
  position: absolute; z-index: 20; font: 500 12.5px var(--inkspace-font-sans);
  padding: 3px 6px; border-radius: 6px; border: 1px solid var(--inkspace-selection);
  background: var(--inkspace-panel); color: var(--inkspace-text); outline: none; min-width: 160px;
}

.inkspace-image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 4px; user-select: none; -webkit-user-drag: none; }

.inkspace-node { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; }
.inkspace-node-icon {
  display: flex; align-items: center; justify-content: center; flex: none;
  border-radius: 22%; border: 1.5px solid;
}
.inkspace-node-icon svg { position: static; width: 55%; height: 55%; }
.inkspace-node-icon.is-sketch { border-radius: 26% 20% 24% 18% / 20% 26% 18% 24%; border-width: 2px; }
.inkspace-node-label { position: static; padding: 0; text-align: center; width: 160%; margin: 0 -30%; align-items: center; color: var(--inkspace-text); }

.inkspace-embed { position: absolute; inset: 0; border-radius: 8px; overflow: hidden; background: var(--inkspace-panel); border: 1px solid var(--inkspace-panel-border); }
.inkspace-embed iframe { width: 100%; height: 100%; border: 0; display: block; }
.inkspace-embed-shield { position: absolute; inset: 0; }
.inkspace-shape.is-interactive .inkspace-embed-shield { display: none; }
.inkspace-shape.is-interactive { pointer-events: auto; }

.inkspace-arrow-label {
  position: absolute; transform: translate(-50%, -50%);
  padding: 2px 6px; border-radius: 4px;
  /* Hosts with a transparent canvas can set --inkspace-label-bg to keep labels legible. */
  background: var(--inkspace-label-bg, var(--inkspace-background));
  white-space: pre; text-align: center; line-height: 1.3;
  max-width: 320px;
}
.inkspace-arrow-label.is-empty { display: none; }
.inkspace-arrow-label p { margin: 0; }
.inkspace-arrow-label.is-editing { min-width: 60px; white-space: normal; }

/* Prose (rendered markdown) -------------------------------------------- */
.inkspace-prose { color: inherit; }
.inkspace-prose > :first-child { margin-top: 0; }
.inkspace-prose > :last-child { margin-bottom: 0; }
.inkspace-prose p { margin: .35em 0; }
.inkspace-prose h1 { font-size: 1.65em; line-height: 1.2; margin: .1em 0 .45em; letter-spacing: -.015em; font-weight: 700; }
.inkspace-prose h2 { font-size: 1.3em; line-height: 1.25; margin: .9em 0 .35em; letter-spacing: -.01em; font-weight: 650; }
.inkspace-prose h3 { font-size: 1.1em; margin: .8em 0 .3em; font-weight: 650; }
.inkspace-prose h4, .inkspace-prose h5, .inkspace-prose h6 { font-size: 1em; margin: .7em 0 .25em; font-weight: 650; }
.inkspace-prose ul, .inkspace-prose ol { margin: .35em 0; padding-left: 1.35em; }
.inkspace-prose li { margin: .12em 0; }
.inkspace-prose li::marker { color: var(--inkspace-muted); }
.inkspace-prose ul.contains-task-list, .inkspace-prose ol.contains-task-list { list-style: none; padding-left: .2em; }
.inkspace-prose li.task-list-item input[type="checkbox"] { margin: 0 .45em 0 0; vertical-align: -.1em; width: .95em; height: .95em; accent-color: var(--inkspace-accent); pointer-events: auto; cursor: pointer; }
.inkspace-prose li.task-list-item.is-done { color: var(--inkspace-muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--inkspace-muted) 60%, transparent); }
.inkspace-prose li > p { margin: .2em 0; }
.inkspace-prose kbd { font-family: var(--inkspace-font-mono); font-size: .82em; padding: .05em .4em; border: 1px solid var(--inkspace-panel-border); border-bottom-width: 2px; border-radius: 5px; background: var(--inkspace-code-bg); }
.inkspace-prose details { margin: .4em 0; }
.inkspace-prose summary { cursor: pointer; pointer-events: auto; font-weight: 600; }
.inkspace-prose .markdown-alert { margin: .5em 0; padding: .15em 0 .15em .9em; border-left: 3px solid var(--alert); }
.inkspace-prose .markdown-alert-title { color: var(--alert); font-weight: 650; margin: .2em 0; }
.inkspace-prose .markdown-alert-note { --alert: var(--inkspace-blue); }
.inkspace-prose .markdown-alert-tip { --alert: var(--inkspace-green); }
.inkspace-prose .markdown-alert-important { --alert: var(--inkspace-violet); }
.inkspace-prose .markdown-alert-warning { --alert: var(--inkspace-orange); }
.inkspace-prose .markdown-alert-caution { --alert: var(--inkspace-red); }
.inkspace-prose .footnote-ref a { text-decoration: none; font-size: .8em; }
.inkspace-prose .footnotes { margin-top: 1.2em; padding-top: .4em; border-top: 1px solid var(--inkspace-panel-border); font-size: .88em; color: var(--inkspace-muted); }
.inkspace-prose .footnote-backref { text-decoration: none; }
.inkspace-prose code { font-family: var(--inkspace-font-mono); font-size: .88em; padding: .08em .32em; border-radius: 4px; background: var(--inkspace-code-bg); }
.inkspace-prose pre { margin: .6em 0; padding: .7em .85em; border-radius: 8px; color: var(--inkspace-hl-text); background: var(--inkspace-hl-bg); overflow: hidden; font-size: .9em; line-height: 1.45; }
.inkspace-prose pre code { padding: 0; background: none; font-size: 1em; }
.inkspace-prose blockquote { margin: .5em 0; padding: .1em 0 .1em .9em; border-left: 3px solid var(--inkspace-panel-border); color: var(--inkspace-muted); }
.inkspace-prose hr { border: 0; border-top: 1px solid var(--inkspace-panel-border); margin: 1em 0; }
.inkspace-prose a { color: var(--inkspace-accent); text-decoration: underline; text-underline-offset: 2px; pointer-events: auto; }
/* Labels sit on any fill colour, so their links keep the label's own. */
:is(.inkspace-label, .inkspace-arrow-label) a { color: inherit; text-decoration: underline; text-underline-offset: 2px; pointer-events: auto; }
.inkspace-prose mark { background: color-mix(in srgb, var(--inkspace-yellow) 35%, transparent); color: inherit; border-radius: 2px; padding: 0 .1em; }
.inkspace-prose img { max-width: 100%; border-radius: 6px; vertical-align: middle; }
.inkspace-prose p > img:only-child { display: block; margin: .5em 0; }
.inkspace-prose table { border-collapse: collapse; margin: .6em 0; font-size: .92em; }
.inkspace-prose th, .inkspace-prose td { border: 1px solid var(--inkspace-panel-border); padding: .25em .6em; }
.inkspace-prose th { background: var(--inkspace-code-bg); font-weight: 600; }

/* Markdown editor --------------------------------------------------------
   The highlight layer and the textarea must have identical metrics:
   same font, size, padding, wrapping. Highlighting never changes glyph
   widths (no bold weights or size changes) so the caret stays aligned. */
.inkspace-md-editor { position: relative; width: 100%; min-height: 1.4em; pointer-events: auto; user-select: text; -webkit-user-select: text; }
.inkspace-md-surface {
  margin: 0; padding: 0; border: 0;
  font: inherit; letter-spacing: inherit; line-height: inherit; text-align: inherit;
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: normal;
  tab-size: 2;
}
.inkspace-md-highlight { position: relative; color: inherit; pointer-events: none; min-height: 1.4em; }
.inkspace-md-mirror { position: absolute; inset: 0; visibility: hidden; pointer-events: none; }
.inkspace-md-input {
  position: absolute; inset: 0; width: 100%; height: 100%;
  resize: none; overflow: hidden; outline: none; background: transparent;
  color: transparent; caret-color: var(--inkspace-accent);
  -webkit-text-fill-color: transparent;
}
.inkspace-md-input::selection { background: color-mix(in srgb, var(--inkspace-accent) 28%, transparent); -webkit-text-fill-color: transparent; }
.inkspace-md-input::placeholder { color: var(--inkspace-muted); -webkit-text-fill-color: var(--inkspace-muted); opacity: .8; }
.inkspace-md-doc .inkspace-md-surface { font-family: var(--inkspace-font-mono); font-size: 13.5px; line-height: 1.65; }
.inkspace-md-carets { position: absolute; inset: 0; pointer-events: none; }
.inkspace-md-remote-caret { position: absolute; left: 0; top: 0; width: 2px; background: var(--caret-color); border-radius: 1px; }
.inkspace-md-remote-caret::after {
  content: attr(data-name); position: absolute; left: -1px; bottom: 100%;
  font: 600 10px/1 var(--inkspace-font-sans); color: #fff; background: var(--caret-color);
  padding: 2px 4px; border-radius: 3px 3px 3px 0; white-space: nowrap;
}
.md-mark { color: var(--inkspace-muted); opacity: .75; }
.md-h { color: var(--inkspace-text); -webkit-text-stroke: .045em currentColor; }
.md-h1 { color: var(--inkspace-accent); }
.md-strong { -webkit-text-stroke: .045em currentColor; }
.md-em { color: color-mix(in srgb, var(--inkspace-text) 70%, var(--inkspace-violet)); }
.md-del { text-decoration: line-through; color: var(--inkspace-muted); }
.md-hl { background: color-mix(in srgb, var(--inkspace-yellow) 35%, transparent); }
.md-code, .md-code-block { color: var(--inkspace-red); background: var(--inkspace-code-bg); border-radius: 3px; }
.md-code-block { color: color-mix(in srgb, var(--inkspace-text) 80%, var(--inkspace-teal)); }
.md-link { color: var(--inkspace-accent); }
.md-url { color: var(--inkspace-muted); text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--inkspace-muted) 50%, transparent); }
.md-quote { color: var(--inkspace-muted); }
.md-task { color: var(--inkspace-accent); }
.md-done-text { color: var(--inkspace-muted); text-decoration: line-through; }

/* Live-preview editor: rendered markdown you can edit; markers show only on the caret's block. */
.inkspace-md-live { position: relative; }
.inkspace-live { outline: none; min-height: 1.6em; white-space: pre-wrap; overflow-wrap: anywhere; caret-color: var(--inkspace-accent); cursor: text; pointer-events: auto; }
.inkspace-live ::selection { background: color-mix(in srgb, var(--inkspace-accent) 26%, transparent); }
.inkspace-md-live.is-empty .inkspace-live::before { content: attr(data-placeholder); position: absolute; color: var(--inkspace-muted); pointer-events: none; }
.inkspace-live .md-line { position: relative; min-height: 1.6em; }
.inkspace-live .md-line:not(.is-active) .md-mark { display: none; }
.inkspace-live .md-line.is-active .md-mark { color: var(--inkspace-muted); opacity: .7; font-weight: 400; font-style: normal; text-decoration: none; background: none; }
.inkspace-live .md-line:not(.is-active) .md-src { display: none; }
.inkspace-live .md-line.is-active .md-src { color: var(--inkspace-muted); font-size: .88em; }
.inkspace-live .md-img { max-width: 100%; border-radius: 6px; display: block; margin: .4em 0; }
.inkspace-live .ml-blank:not(.is-active) { min-height: 0; height: .4em; }
.inkspace-live .ml-h { font-weight: 650; letter-spacing: -.01em; }
.inkspace-live .ml-h1 { font-size: 1.65em; line-height: 1.2; font-weight: 700; letter-spacing: -.015em; margin-bottom: .15em; }
.inkspace-live .ml-h2 { font-size: 1.3em; line-height: 1.25; padding-top: .5em; margin-bottom: .1em; }
.inkspace-live .ml-h3 { font-size: 1.1em; padding-top: .4em; }
.inkspace-live .ml-h4, .inkspace-live .ml-h5, .inkspace-live .ml-h6 { padding-top: .3em; }
.inkspace-live .md-line:first-child { padding-top: 0; }
.inkspace-live :is(.ml-ul, .ml-ol, .ml-task) { padding-left: calc((var(--indent, 0) + 1) * 1.35em); margin: .08em 0; }
.inkspace-live .md-gutter { position: absolute; right: calc(100% - (var(--indent, 0) + 1) * 1.35em + .3em); white-space: pre; color: var(--inkspace-muted); }
.inkspace-live .ml-ul:not(.is-active) .md-gutter { color: transparent; }
.inkspace-live .ml-ul:not(.is-active)::before { content: '•'; position: absolute; left: calc(var(--indent, 0) * 1.35em + .35em); color: var(--inkspace-muted); }
.inkspace-live .ml-ol .md-gutter { font-variant-numeric: tabular-nums; }
.inkspace-live .ml-ol.is-active .md-gutter, .inkspace-live .ml-ul.is-active .md-gutter, .inkspace-live .ml-task.is-active .md-gutter { opacity: .75; }
.inkspace-live .ml-task:not(.is-active) .md-gutter { display: none; }
.inkspace-live .ml-task.is-active .md-check { display: none; }
.inkspace-live .md-check { position: absolute; left: calc(var(--indent, 0) * 1.35em + .1em); top: .32em; width: .95em; height: .95em; border: 1.5px solid var(--inkspace-muted); border-radius: 3px; cursor: pointer; user-select: none; }
.inkspace-live .md-check.is-done { background: var(--inkspace-accent); border-color: var(--inkspace-accent); }
.inkspace-live .md-check.is-done::after { content: ''; position: absolute; left: .26em; top: .06em; width: .22em; height: .48em; border: solid #fff; border-width: 0 2px 2px 0; transform: rotate(45deg); }
.inkspace-live .ml-done .md-li-body { color: var(--inkspace-muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--inkspace-muted) 60%, transparent); }
.inkspace-live .ml-quote { border-left: 3px solid var(--inkspace-panel-border); padding-left: .9em; color: var(--inkspace-muted); }
.inkspace-live .ml-hr:not(.is-active) { color: transparent; }
.inkspace-live .ml-hr:not(.is-active)::after { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 1px solid var(--inkspace-panel-border); }
.inkspace-live :is(.ml-code, .ml-fence) { font-family: var(--inkspace-font-mono); font-size: .9em; line-height: 1.5; color: var(--inkspace-hl-text); caret-color: var(--inkspace-hl-text); background: var(--inkspace-hl-bg); padding: 0 .85em; }
.inkspace-live .ml-code-first, .inkspace-live .ml-fence + .ml-code { padding-top: .55em; border-radius: 8px 8px 0 0; }
.inkspace-live .ml-code-last { padding-bottom: .55em; border-radius: 0 0 8px 8px; }
.inkspace-live .ml-code-first.ml-code-last { border-radius: 8px; }
.inkspace-live .ml-fence:not(.is-active) { display: none; }
.inkspace-live .ml-fence { color: var(--inkspace-hl-comment); }
/* With the fences showing, they are the block's rounded ends. */
.inkspace-live .ml-code.is-active { border-radius: 0; }
.inkspace-live .ml-fence.is-active { border-radius: 8px 8px 0 0; }
.inkspace-live :is(.ml-code, .ml-fence).is-active + .ml-fence.is-active, .inkspace-live .ml-code.is-active:last-child { border-radius: 0 0 8px 8px; }
.inkspace-live .ml-table { display: none; }
.inkspace-live .ml-setext:not(.is-active) { display: none; }
.inkspace-live .ml-setext { color: var(--inkspace-muted); font-family: var(--inkspace-font-mono); font-size: .85em; }
.inkspace-live .ml-icode { font-family: var(--inkspace-font-mono); font-size: .9em; line-height: 1.5; color: var(--inkspace-hl-text); caret-color: var(--inkspace-hl-text); background: var(--inkspace-hl-bg); padding: 0 .85em; }
.inkspace-live .ml-icode.ml-code-first { padding-top: .55em; border-radius: 8px 8px 0 0; }
.inkspace-live .ml-icode.ml-code-last { padding-bottom: .55em; border-radius: 0 0 8px 8px; }
.inkspace-live .ml-icode.ml-code-first.ml-code-last { border-radius: 8px; }
.inkspace-live :is(.ml-html, .ml-ref) { font-family: var(--inkspace-font-mono); font-size: .85em; color: var(--inkspace-muted); }
.inkspace-live .md-fn-label, .inkspace-live .md-html { color: var(--inkspace-muted); font-family: var(--inkspace-font-mono); font-size: .85em; }
.inkspace-live .md-fnref { color: var(--inkspace-accent); }
.inkspace-live .ml-alert { border-left-color: var(--alert); color: inherit; }
.inkspace-live .md-alert-title { color: var(--alert); font-weight: 650; }
.inkspace-live .md-line.is-active .md-alert-title { display: none; }
.inkspace-live .ml-alert-note { --alert: var(--inkspace-blue); }
.inkspace-live .ml-alert-tip { --alert: var(--inkspace-green); }
.inkspace-live .ml-alert-important { --alert: var(--inkspace-violet); }
.inkspace-live .ml-alert-warning { --alert: var(--inkspace-orange); }
.inkspace-live .ml-alert-caution { --alert: var(--inkspace-red); }
/* A paragraph written over several lines reads as one, like the rendered doc, until the caret enters it. */
.inkspace-live .ml-para:not(.is-active) { display: inline; }
.inkspace-live .ml-para:not(.is-active):not(.ml-plast)::after { content: ' '; }
.inkspace-live .ml-para.ml-hard:not(.is-active)::after { content: '\\A'; white-space: pre; }
.inkspace-live .md-widget { position: relative; white-space: normal; overflow-wrap: normal; }
.inkspace-live .md-widget table { margin: .4em 0; }
.inkspace-live .md-table-widget { width: fit-content; max-width: 100%; }
.inkspace-live .md-table-widget :is(th, td) { white-space: pre-wrap; min-width: 3em; cursor: text; }
.inkspace-live .md-table-widget :is(th, td):not(.is-active) .md-mark { display: none; }
.inkspace-live .md-table-widget :is(th, td).is-active .md-mark { color: var(--inkspace-muted); opacity: .7; font-weight: 400; font-style: normal; text-decoration: none; background: none; }
.inkspace-live .md-table-widget :is(th, td).is-active { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--inkspace-accent) 55%, transparent); }
.inkspace-live .md-table-widget .md-cell-missing { cursor: pointer; background: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--inkspace-muted) 10%, transparent) 6px 7px); }
.inkspace-live .md-table-tools { position: absolute; left: 0; top: .4em; transform: translateY(calc(-100% - 3px)); display: none; gap: 2px; padding: 2px; z-index: 2; background: var(--inkspace-panel); border: 1px solid var(--inkspace-panel-border); border-radius: 8px; box-shadow: var(--inkspace-panel-shadow); font: 500 12px/1 var(--inkspace-font-sans); user-select: none; }
.inkspace-live .md-table-widget.is-current .md-table-tools { display: flex; }
.inkspace-live .md-table-tools button { border: 0; background: none; color: var(--inkspace-text); padding: 5px 8px; border-radius: 6px; cursor: pointer; font: inherit; white-space: nowrap; }
.inkspace-live .md-table-tools button:hover { background: var(--inkspace-hover); }
.inkspace-doc-bar { position: absolute; left: 0; top: 0; z-index: 11; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px 0; width: max-content; max-width: calc(100% - 16px); box-sizing: border-box; padding: 3px; background: var(--inkspace-panel); border: 1px solid var(--inkspace-panel-border); border-radius: 10px; box-shadow: var(--inkspace-panel-shadow); font: 500 12px/1 var(--inkspace-font-sans); user-select: none; -webkit-user-select: none; cursor: default; }
.inkspace-doc-bar.is-away { visibility: hidden; }
.inkspace-doc-group { display: flex; gap: 1px; }
.inkspace-doc-group:not(:last-child) { padding-right: 4px; margin-right: 4px; border-right: 1px solid var(--inkspace-panel-border); }
.inkspace-doc-bar button { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; height: 28px; padding: 0 4px; border: 0; border-radius: 7px; background: none; color: var(--inkspace-text); cursor: pointer; font: inherit; font-size: 13px; }
.inkspace-doc-bar button:hover { background: var(--inkspace-hover); }
.inkspace-doc-bar button:focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: -2px; }
.inkspace-doc-bar button.is-on { color: var(--inkspace-accent-text); background: var(--inkspace-accent); }
.inkspace-doc-bar button:disabled { background: none; color: var(--inkspace-text); opacity: .35; cursor: default; }
.inkspace-doc-bar button b { font-weight: 750; }
.inkspace-doc-bar button i { font-family: var(--inkspace-font-serif); font-size: 15px; }
.inkspace-doc-bar button mark { padding: 2px 4px; border-radius: 3px; color: inherit; background: color-mix(in srgb, var(--inkspace-yellow) 45%, transparent); }
.inkspace-doc-bar button.is-on mark { background: none; }
.inkspace-doc-mode button { padding: 0 9px; font-size: 12px; }
.inkspace-doc-mode button:not(.is-on, :hover) { color: var(--inkspace-muted); }
.inkspace-live .md-link { color: var(--inkspace-accent); text-decoration: underline; text-underline-offset: 2px; }
.inkspace-live .md-line.is-active .md-url { color: var(--inkspace-muted); text-decoration: none; }

/* Link card: where a link goes, on hover (link-card.ts) ------------------ */
.inkspace-link-card {
  position: absolute; left: 0; top: 0; z-index: 12;
  display: flex; align-items: center; gap: 8px; max-width: min(340px, calc(100% - 16px)); height: 34px; padding: 0 5px 0 12px;
  background: var(--inkspace-panel); border: 1px solid var(--inkspace-panel-border); border-radius: 17px; box-shadow: var(--inkspace-panel-shadow);
  font: 13px/1 var(--inkspace-font-sans); color: var(--inkspace-text);
}
.inkspace-link-card[hidden], .inkspace-link-card img[hidden] { display: none; }
.inkspace-link-card img { flex: none; width: 16px; height: 16px; border-radius: 4px; object-fit: contain; }
.inkspace-link-card a { min-width: 0; line-height: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.inkspace-link-card a:hover { color: var(--inkspace-accent); }
.inkspace-link-card button { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 12px; background: none; color: var(--inkspace-muted); cursor: pointer; }
.inkspace-link-card button:hover { background: var(--inkspace-hover); color: var(--inkspace-text); }
.inkspace-link-card button svg { width: 15px; height: 15px; }
.inkspace-link-card :is(a, button):focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: 1px; border-radius: 6px; }

/* Overlay ------------------------------------------------------------- */
.inkspace-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.inkspace-overlay .inkspace-selection { fill: none; stroke: var(--inkspace-selection); stroke-width: 1.5; }
.inkspace-overlay .inkspace-selection.is-editing { stroke-opacity: .5; }
.inkspace-overlay .inkspace-selection.is-locked { stroke-dasharray: 4 3; }
.inkspace-overlay .inkspace-selection-shape { fill: none; stroke: var(--inkspace-selection); stroke-width: 1; stroke-opacity: .55; }
.inkspace-overlay .inkspace-hover { fill: none; stroke: var(--inkspace-selection); stroke-width: 1.5; stroke-opacity: .5; }
.inkspace-overlay .inkspace-handle { fill: var(--inkspace-panel); stroke: var(--inkspace-selection); stroke-width: 1.5; }
.inkspace-overlay .inkspace-handle-rotate { fill: var(--inkspace-panel); }
.inkspace-overlay .inkspace-handle-arrow-mid { fill: var(--inkspace-selection); stroke: var(--inkspace-panel); }
.inkspace-overlay .inkspace-brush { fill: var(--inkspace-selection-fill); stroke: var(--inkspace-selection); stroke-width: 1; stroke-opacity: .6; }
.inkspace-overlay .inkspace-snap { stroke: var(--inkspace-red); stroke-width: 1; stroke-dasharray: 3 3; }
.inkspace-overlay .inkspace-binding { fill: var(--inkspace-selection-fill); stroke: var(--inkspace-selection); stroke-width: 2; }
.inkspace-overlay .inkspace-erasing { fill: rgba(128,128,128,.18); stroke: var(--inkspace-muted); stroke-width: 1; stroke-dasharray: 3 3; }
.inkspace-overlay .inkspace-remote-selection { fill: none; stroke: var(--peer); stroke-width: 1.5; stroke-opacity: .85; }
.inkspace-overlay .inkspace-remote-editing { fill: none; stroke: var(--peer); stroke-width: 2; stroke-dasharray: 5 4; }
.inkspace-overlay .inkspace-laser { fill: none; stroke: var(--peer, #ff3b47); stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; filter: drop-shadow(0 0 4px var(--peer, #ff3b47)); opacity: .9; }

.inkspace-cursors { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.inkspace-cursor { position: absolute; left: 0; top: 0; transition: transform 90ms linear; will-change: transform; }
.inkspace-cursor svg { display: block; filter: drop-shadow(0 1px 1px rgba(0,0,0,.25)); }
.inkspace-cursor path { fill: var(--peer); stroke: #fff; stroke-width: 1.25; stroke-linejoin: round; }
.inkspace-cursor span {
  position: absolute; left: 14px; top: 16px; white-space: nowrap;
  font: 600 11px/1 var(--inkspace-font-sans); color: #fff; background: var(--peer);
  padding: 4px 6px; border-radius: 4px 9px 9px 9px;
}
.inkspace-cursor.is-agent span { background: linear-gradient(120deg, var(--peer), color-mix(in srgb, var(--peer) 55%, #7b4fe0)); }

/* Syntax highlighting in code blocks */
${codeCss('.inkspace')}

@media (prefers-reduced-motion: reduce) { .inkspace-cursor { transition: none; } }
`
