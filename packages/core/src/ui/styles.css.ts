/** Stylesheet for the built-in UI. Scoped under `.napkin`, themed with `--napkin-*` variables. */
export const NAPKIN_UI_CSS = /* css */ `
.napkin-ui { position: absolute; inset: 0; pointer-events: none; z-index: 10; font-size: 13px; line-height: 1.35; color: var(--napkin-text); --side-w: 0px; }
.napkin.has-side-panel .napkin-ui { --side-w: 368px; }
.napkin-ui > * { pointer-events: auto; }
.napkin-ui [hidden] { display: none !important; }
.napkin-region { position: absolute; display: flex; gap: 8px; pointer-events: none; }
.napkin-region > * { pointer-events: auto; }
.napkin-top-left { top: 12px; left: 12px; }
.napkin-top-right { top: 12px; right: calc(12px + var(--side-w)); align-items: center; transition: right .2s ease; }
.napkin-right { top: 64px; right: calc(12px + var(--side-w)); flex-direction: column; max-height: calc(100% - 140px); transition: right .2s ease; }
.napkin-bottom { bottom: 12px; left: 50%; transform: translateX(calc(-50% - var(--side-w) / 2)); max-width: calc(100% - 24px - var(--side-w)); }
.napkin-bottom > .napkin-toolbar { max-width: 100%; min-width: 0; }
.napkin-toolbar-tools { overflow-x: auto; scrollbar-width: none; }
.napkin-toolbar-tools::-webkit-scrollbar { display: none; }
.napkin.napkin-compact .napkin-bottom-right { bottom: 72px; }
.napkin.napkin-compact .napkin-bottom-left { bottom: 72px; }
.napkin.napkin-narrow .napkin-zoom-pct, .napkin.napkin-narrow .napkin-zoom .napkin-sep { display: none; }
.napkin.napkin-narrow .napkin-style-panel { width: 196px; max-height: calc(100% - 220px); }
.napkin.napkin-narrow .napkin-page-btn { max-width: 120px; }
.napkin-bottom-left { bottom: 12px; left: 12px; }
.napkin-bottom-right { bottom: 12px; right: calc(12px + var(--side-w)); transition: right .2s ease; }

.napkin-panel {
  background: var(--napkin-panel);
  border: 1px solid var(--napkin-panel-border);
  box-shadow: var(--napkin-panel-shadow);
  border-radius: 12px;
}

/* Buttons --------------------------------------------------------------- */
.napkin-btn {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-width: 34px; height: 34px; padding: 0 7px;
  border-radius: 8px;
  color: var(--napkin-text);
  cursor: pointer;
  transition: background-color .12s ease, color .12s ease, transform .08s ease;
  -webkit-tap-highlight-color: transparent;
}
.napkin-btn svg { flex: none; display: block; }
.napkin-btn:hover:not(:disabled) { background: var(--napkin-hover); }
.napkin-btn:active:not(:disabled) { transform: scale(.94); }
.napkin-btn:focus-visible { outline: 2px solid var(--napkin-accent); outline-offset: -2px; }
.napkin-btn:disabled { opacity: .35; cursor: default; }
.napkin-btn.is-active, .napkin-btn.is-active:hover:not(:disabled) { background: var(--napkin-accent); color: var(--napkin-accent-text); }
.napkin-btn-sm { min-width: 26px; height: 26px; padding: 0 4px; border-radius: 6px; }
.napkin-btn-sm svg { width: 16px; height: 16px; }
.napkin-btn-text { font-weight: 600; color: var(--napkin-accent); }
.napkin-sep { width: 1px; align-self: stretch; margin: 6px 2px; background: var(--napkin-panel-border); flex: none; }
.napkin-txt { font-size: 12px; font-weight: 600; letter-spacing: .01em; }

/* Tooltips -------------------------------------------------------------- */
.napkin-tip {
  position: absolute; left: 0; top: 0; z-index: 35; max-width: 280px;
  padding: 4px 8px; border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: 12px; font-weight: 500; line-height: 1.3;
  color: var(--napkin-panel); background: var(--napkin-text);
  pointer-events: none; opacity: 0; transition: opacity .12s ease;
}
.napkin-tip[hidden] { display: none; }
.napkin-tip.is-shown { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .napkin-tip { transition: none; } }

/* Toolbar --------------------------------------------------------------- */
.napkin-toolbar { padding: 5px; display: flex; align-items: center; }
.napkin-toolbar-tools { display: flex; align-items: center; gap: 2px; }
.napkin-tool { width: 40px; height: 40px; border-radius: 9px; }
.napkin-tool-shapes { width: auto; padding: 0 4px 0 9px; gap: 0; }
.napkin-tool-caret { display: inline-flex; opacity: .55; margin-left: -1px; }
.napkin-tool-caret svg { width: 14px; height: 14px; }
.napkin-tool-lock { width: 34px; height: 34px; opacity: .6; }
.napkin-tool-lock:hover, .napkin-tool-lock.is-active { opacity: 1; }
.napkin-shape-grid { display: grid; grid-template-columns: repeat(5, 40px); gap: 2px; padding: 4px; }

/* Menu bar, menus, popovers ------------------------------------------------ */
.napkin-menu-bar { display: flex; align-items: center; padding: 4px; gap: 2px; }
.napkin-page-btn { gap: 2px; padding: 0 6px 0 10px; font-weight: 600; max-width: 220px; }
.napkin-page-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.napkin-page-btn svg { width: 16px; height: 16px; opacity: .6; }
.napkin-popover, .napkin-backdrop { font-size: 13px; line-height: 1.35; color: var(--napkin-text); }
.napkin-popover { position: absolute; top: 0; left: 0; z-index: 30; padding: 4px; animation: napkin-pop .14s cubic-bezier(.2,.8,.3,1); pointer-events: auto; }
@keyframes napkin-pop { from { opacity: 0; scale: .97; } to { opacity: 1; scale: 1; } }
.napkin-menu { display: flex; flex-direction: column; min-width: 220px; }
.napkin-menu-item {
  all: unset; box-sizing: border-box; position: relative;
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px 0 6px;
  border-radius: 7px; cursor: pointer; white-space: nowrap; color: var(--napkin-text);
}
.napkin-menu-item:hover:not(:disabled), .napkin-menu-item:focus-visible { background: var(--napkin-hover); }
.napkin-menu-item:disabled { opacity: .4; cursor: default; }
.napkin-menu-item.is-danger { color: var(--napkin-red); }
.napkin-menu-icon { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; opacity: .8; flex: none; }
.napkin-menu-icon svg { width: 18px; height: 18px; }
.napkin-menu-label { flex: 1; }
.napkin-menu-item kbd { font: inherit; font-size: 12px; color: var(--napkin-muted); margin-left: 16px; }
.napkin-menu-chevron { display: inline-flex; opacity: .5; }
.napkin-menu-chevron svg { width: 14px; height: 14px; }
.napkin-menu-sep { height: 1px; margin: 4px 6px; background: var(--napkin-panel-border); }
.napkin-submenu { position: absolute; left: calc(100% + 2px); top: -5px; padding: 4px; min-width: 190px; z-index: 2; animation: napkin-pop .12s ease; }
.napkin-ctx-anchor { position: absolute; width: 0; height: 0; pointer-events: none; }
.napkin-pages { display: flex; flex-direction: column; min-width: 240px; }
.napkin-page-row { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 4px 0 6px; border-radius: 7px; cursor: pointer; }
.napkin-page-row:hover, .napkin-page-row:focus-visible { background: var(--napkin-hover); outline: none; }
.napkin-page-row .napkin-btn { opacity: 0; }
.napkin-page-row:hover .napkin-btn, .napkin-page-row:focus-within .napkin-btn { opacity: .7; }
.napkin-page-row.is-active { font-weight: 600; }
.napkin-page-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Style panel ------------------------------------------------------------- */
.napkin-style-panel { width: 232px; padding: 10px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; animation: napkin-pop .14s ease; }
.napkin-swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.napkin-swatch {
  all: unset; box-sizing: border-box; position: relative; aspect-ratio: 1; border-radius: 8px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.napkin-swatch::before { content: ''; width: 20px; height: 20px; border-radius: 50%; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); transition: transform .12s ease; }
.napkin-swatch:hover { background: var(--napkin-hover); }
.napkin-swatch:hover::before { transform: scale(1.1); }
.napkin-swatch.is-active { background: var(--napkin-hover); box-shadow: inset 0 0 0 2px var(--napkin-accent); }
.napkin-swatch:focus-visible { outline: 2px solid var(--napkin-accent); }
.napkin-style-row { display: flex; align-items: center; gap: 8px; }
.napkin-style-label { width: 44px; flex: none; font-size: 12px; color: var(--napkin-muted); }
.napkin-seg { display: flex; flex: 1; gap: 2px; padding: 2px; border-radius: 9px; background: var(--napkin-hover); }
.napkin-seg .napkin-btn { flex: 1; min-width: 0; height: 30px; padding: 0; border-radius: 7px; }
.napkin-seg .napkin-btn.is-active { background: var(--napkin-panel); color: var(--napkin-text); box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 0 0 1px var(--napkin-panel-border); }
.napkin-select {
  flex: 1; min-width: 0; height: 30px; padding: 0 6px; border-radius: 8px; font: inherit; font-size: 12px;
  color: var(--napkin-text); background: var(--napkin-hover); border: 1px solid transparent; cursor: pointer;
}
.napkin-select:focus-visible { outline: 2px solid var(--napkin-accent); }
.napkin-icon-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 2px; }
.napkin-icon-grid .napkin-btn { min-width: 0; height: 36px; padding: 0; }
.napkin-style-actions { display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--napkin-panel-border); margin: 2px -10px 0; padding: 8px 6px 0; }
.napkin-actions { display: flex; flex-wrap: wrap; gap: 1px; }
.napkin-actions .napkin-btn { min-width: 0; width: 36px; height: 32px; padding: 0; }

/* Zoom, minimap ------------------------------------------------------------ */
.napkin-zoom { display: flex; align-items: center; padding: 3px; gap: 1px; }
.napkin-zoom .napkin-btn { height: 32px; min-width: 32px; padding: 0 5px; }
.napkin-zoom-pct { min-width: 54px !important; font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 600; }
.napkin-minimap { padding: 4px; overflow: hidden; }
.napkin-minimap canvas { display: block; border-radius: 8px; cursor: pointer; touch-action: none; }

/* Presence ---------------------------------------------------------------- */
.napkin-presence { display: flex; align-items: center; padding-left: 8px; }
.napkin-avatar {
  all: unset; box-sizing: border-box; position: relative;
  width: 30px; height: 30px; margin-left: -8px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; letter-spacing: .02em; color: #fff;
  background: var(--avatar, var(--napkin-muted)); border: 2px solid var(--napkin-background);
  cursor: pointer; transition: transform .12s ease;
}
.napkin-avatar:hover { transform: translateY(-2px); z-index: 1; }
.napkin-avatar.is-agent { border-radius: 9px; font-size: 14px; }
.napkin-avatar.is-away { opacity: .5; }
.napkin-avatar.is-more { background: var(--napkin-hover); color: var(--napkin-text); cursor: default; }
.napkin-avatar.is-me { cursor: default; }
.napkin-actions-bar { display: flex; align-items: center; gap: 4px; }
.napkin-actions-bar:empty { display: none; }
.napkin-actions-bar .napkin-btn { background: var(--napkin-panel); border: 1px solid var(--napkin-panel-border); box-shadow: var(--napkin-panel-shadow); height: 38px; min-width: 38px; border-radius: 10px; }
.napkin-actions-bar .napkin-btn:hover { background: var(--napkin-hover); }
.napkin-actions-bar .napkin-btn.is-active { background: var(--napkin-accent); color: var(--napkin-accent-text); border-color: transparent; }

.napkin-status { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--napkin-muted); }
.napkin-status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--napkin-accent); }
.napkin-status.is-offline::before { background: var(--napkin-orange); animation: napkin-pulse 1.4s ease-in-out infinite; }
@keyframes napkin-pulse { 50% { opacity: .35; } }

/* Side sheet ----------------------------------------------------------- */
.napkin-side {
  position: absolute; top: 12px; right: 12px; bottom: 12px; width: 352px;
  display: flex; flex-direction: column; overflow: hidden;
  animation: napkin-side .2s cubic-bezier(.2,.8,.3,1);
  user-select: text; -webkit-user-select: text;
}
@keyframes napkin-side { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }
.napkin-side-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--napkin-panel-border); }
.napkin-side-head h2, .napkin-dialog-head h2 { margin: 0; font-size: 14px; font-weight: 650; }
@media (max-width: 720px) {
  .napkin.has-side-panel .napkin-ui { --side-w: 0px; }
  .napkin-side { left: 8px; right: 8px; top: auto; height: 62%; bottom: 8px; width: auto; }
  .napkin-style-panel { width: 200px; }
}

/* Dialogs, toasts ---------------------------------------------------------- */
.napkin-backdrop { position: absolute; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: rgba(10, 12, 20, .32); animation: napkin-fade .15s ease; pointer-events: auto; }
@keyframes napkin-fade { from { opacity: 0; } }
.napkin-dialog { width: min(760px, calc(100% - 32px)); max-height: calc(100% - 64px); display: flex; flex-direction: column; overflow: hidden; outline: none; animation: napkin-pop .18s cubic-bezier(.2,.8,.3,1); user-select: text; -webkit-user-select: text; }
.napkin-dialog-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 10px 10px 20px; border-bottom: 1px solid var(--napkin-panel-border); }
.napkin-help { overflow-y: auto; padding: 8px 20px 20px; columns: 2 280px; column-gap: 32px; }
.napkin-help section { break-inside: avoid; padding-top: 12px; }
.napkin-help h3 { margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--napkin-muted); }
.napkin-help dl { margin: 0; display: grid; grid-template-columns: 1fr auto; gap: 5px 16px; }
.napkin-help dt { margin: 0; }
.napkin-help dd { margin: 0; text-align: right; }
.napkin-ui kbd, .napkin-help kbd { font-family: inherit; font-size: 12px; padding: 1px 6px; border-radius: 5px; background: var(--napkin-hover); border: 1px solid var(--napkin-panel-border); white-space: nowrap; }
.napkin-menu-item kbd { background: none; border: 0; padding: 0; }
.napkin-toasts { position: absolute; top: 64px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; z-index: 50; }
.napkin-toast { display: flex; align-items: center; gap: 12px; padding: 9px 10px 9px 14px; pointer-events: auto; animation: napkin-pop .2s cubic-bezier(.2,.8,.3,1); }
.napkin-toast.is-error { border-color: var(--napkin-red); }
.napkin-toast.is-leaving { opacity: 0; transform: translateY(-4px); transition: all .2s ease; }

/* Comments ---------------------------------------------------------------- */
.napkin-ui > .napkin-comments-layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.napkin-pin {
  all: unset; box-sizing: border-box; position: absolute; left: 0; top: 0; pointer-events: auto; cursor: pointer;
  width: 30px; height: 30px; margin-top: -30px; padding: 2px;
  background: var(--napkin-panel); border-radius: 15px 15px 15px 3px;
  box-shadow: 0 0 0 1px var(--napkin-panel-border), 0 4px 12px -2px rgba(0,0,0,.25);
  transition: scale .12s ease, opacity .12s ease; transform-origin: 0 100%;
  will-change: translate, scale;
}
.napkin-pin-face {
  display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;
  border-radius: 13px 13px 13px 2px; background: var(--pin, var(--napkin-accent)); color: #fff;
  font-size: 10.5px; font-weight: 700; letter-spacing: .02em;
}
.napkin-pin:hover { scale: 1.08; z-index: 2; }
.napkin-pin:focus-visible { outline: 2px solid var(--napkin-accent); outline-offset: 2px; }
.napkin-pin.is-open { scale: 1.12; z-index: 3; box-shadow: 0 0 0 2px var(--napkin-accent), 0 6px 16px -2px rgba(0,0,0,.3); }
.napkin-pin.is-resolved .napkin-pin-face { background: var(--napkin-muted); }
.napkin-pin.is-resolved { opacity: .7; }
.napkin-pin.is-dragging { cursor: grabbing; scale: 1.15; transition: none; z-index: 4; }
.napkin-pin.is-ghost { pointer-events: none; animation: napkin-pin-in .18s cubic-bezier(.2,.8,.3,1.4); }
@keyframes napkin-pin-in { from { scale: .4; opacity: 0; } }
.napkin-pin[data-count]:not([data-count=""])::before {
  content: attr(data-count); position: absolute; top: -5px; right: -6px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box;
  border-radius: 8px; background: var(--napkin-text); color: var(--napkin-panel); font-size: 10px; font-weight: 700; line-height: 16px; text-align: center;
}
.napkin-pin-cluster .napkin-pin-face { background: var(--napkin-text); color: var(--napkin-panel); font-size: 12px; }
.napkin-comment-region { position: absolute; left: 0; top: 0; border: 1.5px dashed var(--napkin-accent); background: color-mix(in srgb, var(--napkin-accent) 7%, transparent); border-radius: 4px; pointer-events: none; }
.napkin-thread-pop { padding: 0; width: 320px; max-height: min(520px, calc(100% - 24px)); display: flex; flex-direction: column; overflow: hidden; user-select: text; -webkit-user-select: text; }
.napkin-thread { display: flex; flex-direction: column; min-height: 0; max-height: inherit; }
.napkin-thread-head { display: flex; align-items: center; gap: 2px; padding: 6px 6px 6px 14px; border-bottom: 1px solid var(--napkin-panel-border); }
.napkin-thread-title { flex: 1; font-weight: 650; font-size: 13px; }
.napkin-messages { overflow-y: auto; padding: 4px 0; min-height: 0; }
.napkin-message { padding: 8px 14px; }
.napkin-message + .napkin-message { border-top: 1px solid color-mix(in srgb, var(--napkin-panel-border) 60%, transparent); }
.napkin-message-meta { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.napkin-message-meta strong { font-weight: 650; }
.napkin-message-meta time { color: var(--napkin-muted); font-size: 11.5px; }
.napkin-message-avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--avatar, var(--napkin-muted)); color: #fff; font-size: 9.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.napkin-message-actions { margin-left: auto; display: flex; opacity: 0; transition: opacity .12s ease; }
.napkin-message:hover .napkin-message-actions, .napkin-message:focus-within .napkin-message-actions { opacity: .75; }
.napkin-message-body { margin: 4px 0 0 30px; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.napkin-message .napkin-composer { margin: 6px 0 0 30px; padding: 0; border: 0; }
.napkin-md > :first-child { margin-top: 0; }
.napkin-md > :last-child { margin-bottom: 0; }
.napkin-md p, .napkin-md ul, .napkin-md ol, .napkin-md blockquote, .napkin-md pre { margin: 0 0 .5em; }
.napkin-md ul, .napkin-md ol { padding-left: 1.3em; }
.napkin-md code { font-family: var(--napkin-font-mono); font-size: .9em; padding: .05em .3em; border-radius: 4px; background: var(--napkin-code-bg); }
.napkin-md pre { padding: 8px 10px; border-radius: 6px; background: var(--napkin-code-bg); overflow-x: auto; }
.napkin-md pre code { padding: 0; background: none; }
.napkin-md blockquote { padding-left: 10px; border-left: 3px solid var(--napkin-panel-border); color: var(--napkin-muted); }
.napkin-md a { color: var(--napkin-accent); }
.napkin-md h1, .napkin-md h2, .napkin-md h3 { font-size: 1em; margin: 0 0 .4em; }
.napkin-mention { color: var(--napkin-accent); font-weight: 600; background: color-mix(in srgb, var(--napkin-accent) 12%, transparent); border-radius: 4px; padding: 0 2px; }
.napkin-composer { display: flex; align-items: flex-end; gap: 6px; padding: 8px 8px 8px 12px; border-top: 1px solid var(--napkin-panel-border); }
.napkin-composer textarea {
  flex: 1; resize: none; min-height: 34px; max-height: 180px; padding: 7px 10px; border-radius: 8px; box-sizing: border-box;
  font: inherit; font-size: 13px; line-height: 1.45; color: var(--napkin-text); background: var(--napkin-hover);
  border: 1px solid transparent; outline: none;
}
.napkin-composer textarea:focus { border-color: var(--napkin-accent); background: var(--napkin-panel); }
.napkin-send { width: 34px; height: 34px; color: var(--napkin-accent); }
.napkin-btn[data-badge]:not([data-badge=""])::before {
  content: attr(data-badge); position: absolute; top: -5px; right: -5px; min-width: 17px; height: 17px; padding: 0 4px; box-sizing: border-box;
  border-radius: 9px; background: var(--napkin-red); color: #fff; font-size: 10px; font-weight: 700; line-height: 17px; text-align: center;
  box-shadow: 0 0 0 2px var(--napkin-background);
}
.napkin-comments-panel { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.napkin-comment-filter { margin: 10px 12px 4px; flex: none; }
.napkin-comment-list { overflow-y: auto; padding: 4px 8px 12px; display: flex; flex-direction: column; gap: 2px; }
.napkin-comment-item { all: unset; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 10px; border-radius: 9px; cursor: pointer; }
.napkin-comment-item:hover, .napkin-comment-item:focus-visible { background: var(--napkin-hover); }
.napkin-comment-item.is-resolved { opacity: .65; }
.napkin-comment-snippet { margin-left: 30px; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.napkin-comment-foot { margin-left: 30px; display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: var(--napkin-muted); }
.napkin-empty { margin: 24px 16px; color: var(--napkin-muted); text-align: center; line-height: 1.5; }

/* AI panel ------------------------------------------------------------------ */
.napkin-ai { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; }
.napkin-ai-bar { display: flex; align-items: center; gap: 4px; padding: 8px 8px 6px 10px; }
.napkin-ai-switcher {
  all: unset; box-sizing: border-box; flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px;
  border-radius: 8px; border: 1px solid var(--napkin-panel-border); font-size: 12.5px; font-weight: 600; color: var(--napkin-text); cursor: pointer;
}
.napkin-ai-switcher:hover:not(:disabled), .napkin-ai-switcher[aria-expanded="true"] { background: var(--napkin-hover); }
.napkin-ai-switcher:focus-visible { outline: 2px solid var(--napkin-accent); outline-offset: 1px; }
.napkin-ai-switcher:disabled { cursor: default; opacity: .7; }
.napkin-ai-switcher-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.napkin-ai-switcher-icon, .napkin-ai-switcher-chevron { display: flex; color: var(--napkin-muted); }
.napkin-ai-switcher svg { width: 16px; height: 16px; }
.napkin-ai-context { font-size: 11.5px; color: var(--napkin-muted); padding: 0 2px; }
.napkin-ai-context::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--napkin-violet); vertical-align: 1px; }
.napkin-ai-notice { margin: 0 12px 8px; padding: 10px 12px; border-radius: 9px; font-size: 12.5px; line-height: 1.45; background: color-mix(in srgb, var(--napkin-orange) 12%, transparent); color: var(--napkin-text); }
.napkin-ai-log { flex: 1; overflow-y: auto; padding: 4px 14px 12px; display: flex; flex-direction: column; gap: 12px; }
.napkin-ai-empty { margin: auto 0; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; color: var(--napkin-muted); line-height: 1.5; }
.napkin-ai-empty p { margin: 0 8px; }
.napkin-ai-glyph { width: 44px; height: 44px; border-radius: 14px; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, var(--napkin-violet), var(--napkin-blue)); }
.napkin-ai-glyph svg { width: 24px; height: 24px; }
.napkin-ai-suggestions { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.napkin-ai-chip { all: unset; box-sizing: border-box; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--napkin-panel-border); color: var(--napkin-text); font-size: 12.5px; text-align: left; cursor: pointer; transition: background .12s ease, border-color .12s ease; }
.napkin-ai-chip:hover, .napkin-ai-chip:focus-visible { background: var(--napkin-hover); border-color: color-mix(in srgb, var(--napkin-violet) 50%, transparent); }
.napkin-ai-msg { font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.napkin-ai-msg.is-user { align-self: flex-end; max-width: 85%; padding: 8px 12px; border-radius: 14px 14px 4px 14px; background: var(--napkin-accent); color: var(--napkin-accent-text); }
.napkin-ai-msg.is-user a { color: inherit; }
.napkin-ai-msg.is-user code, .napkin-ai-msg.is-user pre { background: color-mix(in srgb, var(--napkin-accent-text) 16%, transparent); }
.napkin-ai-msg.is-user blockquote { color: inherit; opacity: .85; border-left-color: color-mix(in srgb, var(--napkin-accent-text) 45%, transparent); }
.napkin-ai-msg.is-user table { border-color: color-mix(in srgb, var(--napkin-accent-text) 35%, transparent); }
.napkin-ai-msg.is-ai { display: flex; flex-direction: column; gap: 6px; }
.napkin-ai-steps { display: flex; flex-direction: column; gap: 4px; }
.napkin-ai-steps:empty { display: none; }
.napkin-ai-step { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px 3px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; color: var(--napkin-violet); background: color-mix(in srgb, var(--napkin-violet) 12%, transparent); }
.napkin-ai-step::before { content: '✓'; }
.napkin-ai-step.is-running::before { content: ''; width: 9px; height: 9px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: napkin-spin .7s linear infinite; }
.napkin-ai-step.is-error { color: var(--napkin-red); background: color-mix(in srgb, var(--napkin-red) 10%, transparent); }
.napkin-ai-step.is-error::before { content: '!'; }
/* A tool call with details: the chip opens a list of what it did, streamed while it runs. */
.napkin-ai-tool { align-self: stretch; display: flex; flex-direction: column; }
.napkin-ai-tool > summary { list-style: none; cursor: pointer; user-select: none; }
.napkin-ai-tool > summary::-webkit-details-marker { display: none; }
.napkin-ai-tool > summary::after { content: ''; width: 4px; height: 4px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 2px; }
.napkin-ai-tool[open] > summary::after { transform: rotate(45deg); }
.napkin-ai-step-lines {
  margin: 4px 0 2px 10px; padding: 2px 0 2px 10px; list-style: none; border-left: 2px solid color-mix(in srgb, var(--napkin-violet) 30%, transparent);
  max-height: 10.5em; overflow-y: auto; font-size: 12px; line-height: 1.5; color: var(--napkin-muted); overflow-wrap: anywhere;
}
.napkin-ai-tool:has(> .is-running) .napkin-ai-step-lines li:last-child { color: var(--napkin-text); }
/* Finished replies fold their thoughts and tool calls into one line. */
.napkin-ai-work { align-self: stretch; font-size: 12px; color: var(--napkin-muted); }
.napkin-ai-work > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; list-style: none; font-weight: 600; user-select: none; }
.napkin-ai-work > summary::-webkit-details-marker { display: none; }
.napkin-ai-work > summary::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 1px; }
.napkin-ai-work[open] > summary::after { transform: rotate(45deg); }
.napkin-ai-work-body { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; padding-left: 10px; border-left: 2px solid var(--napkin-panel-border); }
@keyframes napkin-spin { to { transform: rotate(360deg); } }
.napkin-ai-text:empty { display: none; }
.napkin-ai-thinking { align-self: stretch; font-size: 12px; color: var(--napkin-muted); }
.napkin-ai-thinking > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; list-style: none; font-weight: 600; user-select: none; }
.napkin-ai-thinking > summary::-webkit-details-marker { display: none; }
.napkin-ai-thinking > summary::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 1px; }
.napkin-ai-thinking[open] > summary::after { transform: rotate(45deg); }
.napkin-ai-thinking.is-running > summary::before { content: ''; width: 9px; height: 9px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: napkin-spin .7s linear infinite; }
.napkin-ai-thinking-body {
  margin-top: 4px; padding: 6px 0 6px 10px; border-left: 2px solid var(--napkin-panel-border);
  max-height: 8.5em; overflow-y: auto; white-space: pre-wrap; line-height: 1.45; overflow-wrap: anywhere;
}
.napkin-ai-typing { display: flex; gap: 4px; padding: 4px 0; }
.napkin-ai-typing span { width: 6px; height: 6px; border-radius: 50%; background: var(--napkin-muted); animation: napkin-bounce 1s ease-in-out infinite; }
.napkin-ai-typing span:nth-child(2) { animation-delay: .15s; }
.napkin-ai-typing span:nth-child(3) { animation-delay: .3s; }
@keyframes napkin-bounce { 0%, 80%, 100% { opacity: .3; transform: none; } 40% { opacity: 1; transform: translateY(-3px); } }
.napkin-ai-error { font-size: 12.5px; color: var(--napkin-red); }
.napkin-ai-done { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--napkin-muted); }
.napkin-ai-done .napkin-btn { height: 24px; padding: 0 6px; }
.napkin-ai-actions { display: flex; align-items: center; gap: 4px; margin-left: -4px; }
.napkin-ai-actions:empty { display: none; }
.napkin-ai-actions .napkin-btn { height: 26px; color: var(--napkin-muted); }
.napkin-ai-actions .napkin-btn:hover { color: var(--napkin-text); }
.napkin-ai-copy { width: 26px; padding: 0; }
.napkin-ai-copy svg, .napkin-ai-retry svg { width: 15px; height: 15px; }
.napkin-ai-actions .napkin-ai-retry { color: var(--napkin-accent); }
.napkin-ai-retry { display: inline-flex; align-items: center; gap: 5px; padding: 0 8px 0 6px; font-size: 12px; }
.napkin-ai-composer { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px 12px; border-top: 1px solid var(--napkin-panel-border); }
.napkin-ai-composer-row { display: flex; align-items: flex-end; gap: 6px; }
.napkin-ai-options { display: flex; flex-wrap: wrap; gap: 4px; }
.napkin-ai-options[hidden], .napkin-ai-pick[hidden] { display: none; }
.napkin-ai-pick {
  all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%;
  height: 26px; padding: 0 6px 0 7px; border-radius: 7px; font-size: 12px; color: var(--napkin-muted); cursor: pointer;
  transition: background .12s ease, color .12s ease;
}
.napkin-ai-pick:hover, .napkin-ai-pick[aria-expanded="true"] { background: var(--napkin-hover); color: var(--napkin-text); }
.napkin-ai-pick:focus-visible { outline: 2px solid var(--napkin-accent); outline-offset: -2px; }
.napkin-ai-pick-icon, .napkin-ai-pick-chevron { display: flex; flex: none; }
.napkin-ai-pick-icon svg { width: 14px; height: 14px; }
.napkin-ai-pick-chevron svg { width: 12px; height: 12px; }
.napkin-ai-pick-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.napkin-ai-attach { width: 32px; height: 40px; flex: none; color: var(--napkin-muted); }
.napkin-ai-attach:hover:not(:disabled) { color: var(--napkin-text); }
.napkin-ai-files { display: flex; flex-wrap: wrap; gap: 6px; }
.napkin-ai-files[hidden] { display: none; }
.napkin-ai-files.is-sent { justify-content: flex-end; }
.napkin-ai-file {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 30px; padding: 0 4px 0 4px; box-sizing: border-box;
  border-radius: 8px; border: 1px solid var(--napkin-panel-border); background: var(--napkin-panel); font-size: 12px;
}
.napkin-ai-files.is-sent .napkin-ai-file { padding-right: 9px; }
.napkin-ai-file-thumb { width: 22px; height: 22px; border-radius: 5px; object-fit: cover; flex: none; }
.napkin-ai-file-icon { display: flex; flex: none; width: 22px; height: 22px; align-items: center; justify-content: center; border-radius: 5px; color: var(--napkin-violet); background: color-mix(in srgb, var(--napkin-violet) 12%, transparent); }
.napkin-ai-file-icon svg { width: 15px; height: 15px; }
.napkin-ai-file-name { min-width: 0; max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.napkin-ai-file-size { color: var(--napkin-muted); font-size: 11px; }
.napkin-ai-file-remove { all: unset; display: flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 5px; color: var(--napkin-muted); cursor: pointer; }
.napkin-ai-file-remove:hover, .napkin-ai-file-remove:focus-visible { color: var(--napkin-text); background: var(--napkin-hover); }
.napkin-ai-file-remove svg { width: 13px; height: 13px; }
.napkin-ai-user { align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 85%; }
.napkin-ai-user .napkin-ai-msg.is-user { max-width: none; }
.napkin-ai-drop {
  position: absolute; inset: 6px; z-index: 2; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  border: 2px dashed var(--napkin-violet); border-radius: 12px; font-size: 13px; font-weight: 600; color: var(--napkin-violet);
  background: color-mix(in srgb, var(--napkin-panel) 88%, transparent); pointer-events: none;
}
.napkin-ai-drop[hidden] { display: none; }

/* Command list (search + grouped items) */
.napkin-cmd { display: flex; flex-direction: column; width: 320px; max-width: calc(100vw - 32px); margin: -4px; }
.napkin-cmd-search { display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--napkin-panel-border); }
.napkin-cmd-search-icon { display: flex; color: var(--napkin-muted); }
.napkin-cmd-search-icon svg { width: 16px; height: 16px; }
.napkin-cmd-input { all: unset; flex: 1; height: 42px; font-size: 13px; color: var(--napkin-text); }
.napkin-cmd-input::placeholder { color: var(--napkin-muted); }
.napkin-cmd-list { max-height: min(360px, 50vh); overflow-y: auto; overscroll-behavior: contain; padding: 4px; scroll-padding: 4px; }
.napkin-cmd-group + .napkin-cmd-group { margin-top: 2px; padding-top: 2px; border-top: 1px solid var(--napkin-panel-border); }
.napkin-cmd-heading { padding: 7px 8px 4px; font-size: 11px; font-weight: 600; color: var(--napkin-muted); }
.napkin-cmd-item { position: relative; display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 8px; border-radius: 7px; cursor: pointer; user-select: none; }
.napkin-cmd-item[aria-selected="true"] { background: var(--napkin-hover); }
.napkin-cmd-icon { display: flex; flex: none; color: var(--napkin-muted); }
.napkin-cmd-icon svg { width: 16px; height: 16px; }
.napkin-cmd-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.napkin-cmd-label mark { background: none; color: inherit; font-weight: 700; }
.napkin-cmd-item.is-current .napkin-cmd-label { font-weight: 600; }
.napkin-cmd-item.is-current .napkin-cmd-icon { color: var(--napkin-violet); }
.napkin-cmd-hint { flex: none; font-size: 11.5px; color: var(--napkin-muted); }
.napkin-cmd-delete { all: unset; display: none; flex: none; width: 24px; height: 24px; align-items: center; justify-content: center; border-radius: 6px; color: var(--napkin-muted); cursor: pointer; }
.napkin-cmd-delete svg { width: 15px; height: 15px; }
.napkin-cmd-item[aria-selected="true"] .napkin-cmd-delete { display: flex; }
.napkin-cmd-item[aria-selected="true"]:has(.napkin-cmd-delete) .napkin-cmd-hint { display: none; }
.napkin-cmd-delete:hover { color: var(--napkin-red); background: color-mix(in srgb, var(--napkin-red) 12%, transparent); }
.napkin-cmd-empty { padding: 22px 8px; text-align: center; font-size: 12.5px; color: var(--napkin-muted); }
.napkin-ai-composer textarea {
  flex: 1; resize: none; min-height: 40px; max-height: 200px; padding: 9px 12px; border-radius: 10px; box-sizing: border-box;
  font: inherit; font-size: 13px; line-height: 1.45; color: var(--napkin-text); background: var(--napkin-hover); border: 1px solid transparent; outline: none;
}
.napkin-ai-composer textarea:focus { border-color: var(--napkin-violet); background: var(--napkin-panel); }
.napkin-ai-send { width: 40px; height: 40px; border-radius: 10px; color: #fff; background: linear-gradient(135deg, var(--napkin-violet), var(--napkin-blue)); }
.napkin-ai-send:hover:not(:disabled) { background: linear-gradient(135deg, var(--napkin-violet), var(--napkin-blue)); filter: brightness(1.08); }
.napkin-ai-send.is-stop { background: var(--napkin-text); color: var(--napkin-panel); }

/* Presentation ---------------------------------------------------------------- */
.napkin.is-presenting .napkin-ui > :not(.napkin-present-bar):not(.napkin-toasts) { display: none !important; }
.napkin.is-presenting .napkin-overlay, .napkin.is-presenting .napkin-grid { opacity: 0; }
.napkin.is-presenting .napkin-frame-title { opacity: 0; }
.napkin-present-bar {
  position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; padding: 4px;
  opacity: .25; transition: opacity .2s ease;
}
.napkin-present-bar:hover, .napkin-present-bar:focus-within { opacity: 1; }
.napkin-present-label { min-width: 72px; padding: 0 8px; text-align: center; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }

/* Read-only & reduced motion --------------------------------------------- */
.napkin.is-readonly .napkin-toolbar { display: none; }
@media (prefers-reduced-motion: reduce) {
  .napkin-ui *, .napkin-ui *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; }
}
`

const injected = new WeakSet<Node>()

export function injectUIStyles(el: HTMLElement) {
  const root = el.getRootNode() as Document | ShadowRoot
  const target = root instanceof ShadowRoot ? root : document
  if (injected.has(target)) return
  injected.add(target)
  const style = document.createElement('style')
  style.dataset.napkinUi = ''
  style.textContent = NAPKIN_UI_CSS
  if (target instanceof ShadowRoot) target.append(style)
  else document.head.append(style)
}
