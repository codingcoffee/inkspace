/** Stylesheet for the built-in UI. Scoped under `.inkspace`, themed with `--inkspace-*` variables. */
export const INKSPACE_UI_CSS = /* css */ `
.inkspace-ui { position: absolute; inset: 0; pointer-events: none; z-index: 10; font-size: 13px; line-height: 1.35; color: var(--inkspace-text); --side-w: 0px; }
.inkspace.has-side-panel .inkspace-ui { --side-w: 368px; }
.inkspace-ui > * { pointer-events: auto; }
.inkspace-ui [hidden] { display: none !important; }
.inkspace-region { position: absolute; display: flex; gap: 8px; pointer-events: none; }
.inkspace-region > * { pointer-events: auto; }
.inkspace-top-left { top: 12px; left: 12px; }
.inkspace-top-right { top: 12px; right: calc(12px + var(--side-w)); align-items: center; transition: right .2s ease; }
.inkspace-right { top: 64px; right: calc(12px + var(--side-w)); flex-direction: column; max-height: calc(100% - 140px); transition: right .2s ease; }
.inkspace-bottom { bottom: 12px; left: 50%; transform: translateX(calc(-50% - var(--side-w) / 2)); max-width: calc(100% - 24px - var(--side-w)); }
.inkspace-bottom > .inkspace-toolbar { max-width: 100%; min-width: 0; }
.inkspace-toolbar-tools { overflow-x: auto; scrollbar-width: none; }
.inkspace-toolbar-tools::-webkit-scrollbar { display: none; }
.inkspace.inkspace-compact .inkspace-bottom-right { bottom: 72px; }
.inkspace.inkspace-compact .inkspace-bottom-left { bottom: 72px; }
.inkspace.inkspace-narrow .inkspace-zoom-pct, .inkspace.inkspace-narrow .inkspace-zoom .inkspace-sep { display: none; }
.inkspace.inkspace-narrow .inkspace-style-panel { width: 196px; max-height: calc(100% - 220px); }
.inkspace.inkspace-narrow .inkspace-page-btn { max-width: 120px; }
.inkspace-bottom-left { bottom: 12px; left: 12px; }
.inkspace-bottom-right { bottom: 12px; right: calc(12px + var(--side-w)); transition: right .2s ease; }

.inkspace-panel {
  background: var(--inkspace-panel);
  border: 1px solid var(--inkspace-panel-border);
  box-shadow: var(--inkspace-panel-shadow);
  border-radius: 12px;
}

/* Buttons --------------------------------------------------------------- */
.inkspace-btn {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-width: 34px; height: 34px; padding: 0 7px;
  border-radius: 8px;
  color: var(--inkspace-text);
  cursor: pointer;
  transition: background-color .12s ease, color .12s ease, transform .08s ease;
  -webkit-tap-highlight-color: transparent;
}
.inkspace-btn svg { flex: none; display: block; }
.inkspace-btn:hover:not(:disabled) { background: var(--inkspace-hover); }
.inkspace-btn:active:not(:disabled) { transform: scale(.94); }
.inkspace-btn:focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: -2px; }
.inkspace-btn:disabled { opacity: .35; cursor: default; }
.inkspace-btn.is-active, .inkspace-btn.is-active:hover:not(:disabled) { background: var(--inkspace-accent); color: var(--inkspace-accent-text); }
.inkspace-btn-sm { min-width: 26px; height: 26px; padding: 0 4px; border-radius: 6px; }
.inkspace-btn-sm svg { width: 16px; height: 16px; }
.inkspace-btn-text { font-weight: 600; color: var(--inkspace-accent); }
.inkspace-sep { width: 1px; align-self: stretch; margin: 6px 2px; background: var(--inkspace-panel-border); flex: none; }
.inkspace-txt { font-size: 12px; font-weight: 600; letter-spacing: .01em; }

/* Tooltips -------------------------------------------------------------- */
.inkspace-tip {
  position: absolute; left: 0; top: 0; z-index: 35; max-width: 280px;
  padding: 4px 8px; border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: 12px; font-weight: 500; line-height: 1.3;
  color: var(--inkspace-panel); background: var(--inkspace-text);
  pointer-events: none; opacity: 0; transition: opacity .12s ease;
}
.inkspace-tip[hidden] { display: none; }
.inkspace-tip.is-shown { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .inkspace-tip { transition: none; } }

/* Toolbar --------------------------------------------------------------- */
.inkspace-toolbar { padding: 5px; display: flex; align-items: center; }
.inkspace-toolbar-tools { display: flex; align-items: center; gap: 2px; }
.inkspace-tool { width: 40px; height: 40px; border-radius: 9px; }
.inkspace-tool-shapes { width: auto; padding: 0 4px 0 9px; gap: 0; }
.inkspace-tool-caret { display: inline-flex; opacity: .55; margin-left: -1px; }
.inkspace-tool-caret svg { width: 14px; height: 14px; }
.inkspace-tool-lock { width: 34px; height: 34px; opacity: .6; }
.inkspace-tool-lock:hover, .inkspace-tool-lock.is-active { opacity: 1; }
.inkspace-shape-grid { display: grid; grid-template-columns: repeat(5, 40px); gap: 2px; padding: 4px; }

/* Menu bar, menus, popovers ------------------------------------------------ */
.inkspace-menu-bar { display: flex; align-items: center; padding: 4px; gap: 2px; }
.inkspace-page-btn { gap: 2px; padding: 0 6px 0 10px; font-weight: 600; max-width: 220px; }
.inkspace-page-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inkspace-page-btn svg { width: 16px; height: 16px; opacity: .6; }
.inkspace-popover, .inkspace-backdrop { font-size: 13px; line-height: 1.35; color: var(--inkspace-text); }
.inkspace-popover { position: absolute; top: 0; left: 0; z-index: 30; padding: 4px; animation: inkspace-pop .14s cubic-bezier(.2,.8,.3,1); pointer-events: auto; }
@keyframes inkspace-pop { from { opacity: 0; scale: .97; } to { opacity: 1; scale: 1; } }
.inkspace-menu { display: flex; flex-direction: column; min-width: 220px; }
.inkspace-menu-item {
  all: unset; box-sizing: border-box; position: relative;
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px 0 6px;
  border-radius: 7px; cursor: pointer; white-space: nowrap; color: var(--inkspace-text);
}
.inkspace-menu-item:hover:not(:disabled), .inkspace-menu-item:focus-visible { background: var(--inkspace-hover); }
.inkspace-menu-item:disabled { opacity: .4; cursor: default; }
.inkspace-menu-item.is-danger { color: var(--inkspace-red); }
.inkspace-menu-icon { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; opacity: .8; flex: none; }
.inkspace-menu-icon svg { width: 18px; height: 18px; }
.inkspace-menu-label { flex: 1; }
.inkspace-menu-item kbd { font: inherit; font-size: 12px; color: var(--inkspace-muted); margin-left: 16px; }
.inkspace-menu-chevron { display: inline-flex; opacity: .5; }
.inkspace-menu-chevron svg { width: 14px; height: 14px; }
.inkspace-menu-sep { height: 1px; margin: 4px 6px; background: var(--inkspace-panel-border); }
.inkspace-submenu { position: absolute; left: calc(100% + 2px); top: -5px; padding: 4px; min-width: 190px; z-index: 2; animation: inkspace-pop .12s ease; }
.inkspace-ctx-anchor { position: absolute; width: 0; height: 0; pointer-events: none; }
.inkspace-pages { display: flex; flex-direction: column; min-width: 240px; }
.inkspace-page-row { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 4px 0 6px; border-radius: 7px; cursor: pointer; }
.inkspace-page-row:hover, .inkspace-page-row:focus-visible { background: var(--inkspace-hover); outline: none; }
.inkspace-page-row .inkspace-btn { opacity: 0; }
.inkspace-page-row:hover .inkspace-btn, .inkspace-page-row:focus-within .inkspace-btn { opacity: .7; }
.inkspace-page-row.is-active { font-weight: 600; }
.inkspace-page-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Style panel ------------------------------------------------------------- */
.inkspace-style-panel { width: 232px; padding: 10px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; animation: inkspace-pop .14s ease; }
.inkspace-swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.inkspace-swatch {
  all: unset; box-sizing: border-box; position: relative; aspect-ratio: 1; border-radius: 8px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.inkspace-swatch::before { content: ''; width: 20px; height: 20px; border-radius: 50%; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); transition: transform .12s ease; }
.inkspace-swatch:hover { background: var(--inkspace-hover); }
.inkspace-swatch:hover::before { transform: scale(1.1); }
.inkspace-swatch.is-active { background: var(--inkspace-hover); box-shadow: inset 0 0 0 2px var(--inkspace-accent); }
.inkspace-swatch:focus-visible { outline: 2px solid var(--inkspace-accent); }
.inkspace-style-row { display: flex; align-items: center; gap: 8px; }
.inkspace-style-label { width: 44px; flex: none; font-size: 12px; color: var(--inkspace-muted); }
.inkspace-seg { display: flex; flex: 1; gap: 2px; padding: 2px; border-radius: 9px; background: var(--inkspace-hover); }
.inkspace-seg .inkspace-btn { flex: 1; min-width: 0; height: 30px; padding: 0; border-radius: 7px; }
.inkspace-seg .inkspace-btn.is-active { background: var(--inkspace-panel); color: var(--inkspace-text); box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 0 0 1px var(--inkspace-panel-border); }
.inkspace-select {
  flex: 1; min-width: 0; height: 30px; padding: 0 6px; border-radius: 8px; font: inherit; font-size: 12px;
  color: var(--inkspace-text); background: var(--inkspace-hover); border: 1px solid transparent; cursor: pointer;
}
.inkspace-select:focus-visible { outline: 2px solid var(--inkspace-accent); }
.inkspace-icon-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 2px; }
.inkspace-icon-grid .inkspace-btn { min-width: 0; height: 36px; padding: 0; }
.inkspace-style-actions { display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--inkspace-panel-border); margin: 2px -10px 0; padding: 8px 6px 0; }
.inkspace-actions { display: flex; flex-wrap: wrap; gap: 1px; }
.inkspace-actions .inkspace-btn { min-width: 0; width: 36px; height: 32px; padding: 0; }

/* Zoom, minimap ------------------------------------------------------------ */
.inkspace-zoom { display: flex; align-items: center; padding: 3px; gap: 1px; }
.inkspace-zoom .inkspace-btn { height: 32px; min-width: 32px; padding: 0 5px; }
.inkspace-zoom-pct { min-width: 54px !important; font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 600; }
.inkspace-minimap { padding: 4px; overflow: hidden; }
.inkspace-minimap canvas { display: block; border-radius: 8px; cursor: pointer; touch-action: none; }

/* Presence ---------------------------------------------------------------- */
.inkspace-presence { display: flex; align-items: center; padding-left: 8px; }
.inkspace-avatar {
  all: unset; box-sizing: border-box; position: relative;
  width: 30px; height: 30px; margin-left: -8px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; letter-spacing: .02em; color: #fff;
  background: var(--avatar, var(--inkspace-muted)); border: 2px solid var(--inkspace-background);
  cursor: pointer; transition: transform .12s ease;
}
.inkspace-avatar:hover { transform: translateY(-2px); z-index: 1; }
.inkspace-avatar.is-agent { border-radius: 9px; font-size: 14px; }
.inkspace-avatar.is-away { opacity: .5; }
.inkspace-avatar.is-more { background: var(--inkspace-hover); color: var(--inkspace-text); cursor: default; }
.inkspace-avatar.is-me { cursor: default; }
.inkspace-actions-bar { display: flex; align-items: center; gap: 4px; }
.inkspace-actions-bar:empty { display: none; }
.inkspace-actions-bar .inkspace-btn { background: var(--inkspace-panel); border: 1px solid var(--inkspace-panel-border); box-shadow: var(--inkspace-panel-shadow); height: 38px; min-width: 38px; border-radius: 10px; }
.inkspace-actions-bar .inkspace-btn:hover { background: var(--inkspace-hover); }
.inkspace-actions-bar .inkspace-btn.is-active { background: var(--inkspace-accent); color: var(--inkspace-accent-text); border-color: transparent; }

.inkspace-status { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--inkspace-muted); }
.inkspace-status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--inkspace-accent); }
.inkspace-status.is-offline::before { background: var(--inkspace-orange); animation: inkspace-pulse 1.4s ease-in-out infinite; }
@keyframes inkspace-pulse { 50% { opacity: .35; } }

/* Side sheet ----------------------------------------------------------- */
.inkspace-side {
  position: absolute; top: 12px; right: 12px; bottom: 12px; width: 352px;
  display: flex; flex-direction: column; overflow: hidden;
  animation: inkspace-side .2s cubic-bezier(.2,.8,.3,1);
  user-select: text; -webkit-user-select: text;
}
@keyframes inkspace-side { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }
.inkspace-side-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--inkspace-panel-border); }
.inkspace-side-head h2, .inkspace-dialog-head h2 { margin: 0; font-size: 14px; font-weight: 650; }
@media (max-width: 720px) {
  .inkspace.has-side-panel .inkspace-ui { --side-w: 0px; }
  .inkspace-side { left: 8px; right: 8px; top: auto; height: 62%; bottom: 8px; width: auto; }
  .inkspace-style-panel { width: 200px; }
}

/* Dialogs, toasts ---------------------------------------------------------- */
.inkspace-backdrop { position: absolute; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: rgba(10, 12, 20, .32); animation: inkspace-fade .15s ease; pointer-events: auto; }
@keyframes inkspace-fade { from { opacity: 0; } }
.inkspace-dialog { width: min(760px, calc(100% - 32px)); max-height: calc(100% - 64px); display: flex; flex-direction: column; overflow: hidden; outline: none; animation: inkspace-pop .18s cubic-bezier(.2,.8,.3,1); user-select: text; -webkit-user-select: text; }
.inkspace-dialog-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 10px 10px 20px; border-bottom: 1px solid var(--inkspace-panel-border); }
.inkspace-ask-dialog { width: min(400px, calc(100% - 32px)); }
.inkspace-ask-dialog h2 { margin: 0; font-size: 15px; font-weight: 650; }
.inkspace-ask { padding: 16px 20px; overflow-y: auto; }
.inkspace-ask p { margin: 0; overflow-wrap: anywhere; }
.inkspace-ask-message { font-size: 13.5px; line-height: 1.5; }
.inkspace-ask-input {
  all: unset; box-sizing: border-box; width: 100%; height: 38px; padding: 0 12px; border-radius: 8px;
  font-size: 13.5px; color: var(--inkspace-text); background: var(--inkspace-hover); border: 1px solid var(--inkspace-panel-border);
}
.inkspace-ask-input:focus { border-color: var(--inkspace-accent); }
.inkspace-ask-input[aria-invalid] { border-color: var(--inkspace-red); }
.inkspace-ask-input::placeholder { color: var(--inkspace-muted); }
.inkspace-ask-error { font-size: 12.5px; color: var(--inkspace-red); }
.inkspace-ask-error:not(:empty) { padding-top: 6px; }
.inkspace-ask-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
.inkspace-ask-btn { padding: 0 14px; font-weight: 600; border: 1px solid var(--inkspace-panel-border); }
.inkspace-ask-btn:focus-visible { outline-offset: 2px; }
.inkspace-ask-btn.is-primary, .inkspace-ask-btn.is-primary:hover:not(:disabled) { background: var(--inkspace-accent); color: var(--inkspace-accent-text); border-color: transparent; }
.inkspace-ask-btn.is-danger, .inkspace-ask-btn.is-danger:hover:not(:disabled) { background: var(--inkspace-red); color: #fff; border-color: transparent; }
.inkspace-help { overflow-y: auto; padding: 8px 20px 20px; columns: 2 280px; column-gap: 32px; }
.inkspace-help section { break-inside: avoid; padding-top: 12px; }
.inkspace-help h3 { margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--inkspace-muted); }
.inkspace-help dl { margin: 0; display: grid; grid-template-columns: 1fr auto; gap: 5px 16px; }
.inkspace-help dt { margin: 0; }
.inkspace-help dd { margin: 0; text-align: right; }
.inkspace-ui kbd, .inkspace-help kbd { font-family: inherit; font-size: 12px; padding: 1px 6px; border-radius: 5px; background: var(--inkspace-hover); border: 1px solid var(--inkspace-panel-border); white-space: nowrap; }
.inkspace-menu-item kbd { background: none; border: 0; padding: 0; }
.inkspace-toasts { position: absolute; top: 64px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; z-index: 50; }
.inkspace-toast { display: flex; align-items: center; gap: 12px; padding: 9px 10px 9px 14px; pointer-events: auto; animation: inkspace-pop .2s cubic-bezier(.2,.8,.3,1); }
.inkspace-toast.is-error { border-color: var(--inkspace-red); }
.inkspace-toast.is-leaving { opacity: 0; transform: translateY(-4px); transition: all .2s ease; }

/* Comments ---------------------------------------------------------------- */
.inkspace-ui > .inkspace-comments-layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.inkspace-pin {
  all: unset; box-sizing: border-box; position: absolute; left: 0; top: 0; pointer-events: auto; cursor: pointer;
  width: 30px; height: 30px; margin-top: -30px; padding: 2px;
  background: var(--inkspace-panel); border-radius: 15px 15px 15px 3px;
  box-shadow: 0 0 0 1px var(--inkspace-panel-border), 0 4px 12px -2px rgba(0,0,0,.25);
  transition: scale .12s ease, opacity .12s ease; transform-origin: 0 100%;
  will-change: translate, scale;
}
.inkspace-pin-face {
  display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;
  border-radius: 13px 13px 13px 2px; background: var(--pin, var(--inkspace-accent)); color: #fff;
  font-size: 10.5px; font-weight: 700; letter-spacing: .02em;
}
.inkspace-pin:hover { scale: 1.08; z-index: 2; }
.inkspace-pin:focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: 2px; }
.inkspace-pin.is-open { scale: 1.12; z-index: 3; box-shadow: 0 0 0 2px var(--inkspace-accent), 0 6px 16px -2px rgba(0,0,0,.3); }
.inkspace-pin.is-resolved .inkspace-pin-face { background: var(--inkspace-muted); }
.inkspace-pin.is-resolved { opacity: .7; }
.inkspace-pin.is-dragging { cursor: grabbing; scale: 1.15; transition: none; z-index: 4; }
.inkspace-pin.is-ghost { pointer-events: none; animation: inkspace-pin-in .18s cubic-bezier(.2,.8,.3,1.4); }
@keyframes inkspace-pin-in { from { scale: .4; opacity: 0; } }
.inkspace-pin[data-count]:not([data-count=""])::before {
  content: attr(data-count); position: absolute; top: -5px; right: -6px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box;
  border-radius: 8px; background: var(--inkspace-text); color: var(--inkspace-panel); font-size: 10px; font-weight: 700; line-height: 16px; text-align: center;
}
.inkspace-pin-cluster .inkspace-pin-face { background: var(--inkspace-text); color: var(--inkspace-panel); font-size: 12px; }
.inkspace-comment-region { position: absolute; left: 0; top: 0; border: 1.5px dashed var(--inkspace-accent); background: color-mix(in srgb, var(--inkspace-accent) 7%, transparent); border-radius: 4px; pointer-events: none; }
.inkspace-thread-pop { padding: 0; width: 320px; max-height: min(520px, calc(100% - 24px)); display: flex; flex-direction: column; overflow: hidden; user-select: text; -webkit-user-select: text; }
.inkspace-thread { display: flex; flex-direction: column; min-height: 0; max-height: inherit; }
.inkspace-thread-head { display: flex; align-items: center; gap: 2px; padding: 6px 6px 6px 14px; border-bottom: 1px solid var(--inkspace-panel-border); }
.inkspace-thread-title { flex: 1; font-weight: 650; font-size: 13px; }
.inkspace-messages { overflow-y: auto; padding: 4px 0; min-height: 0; }
.inkspace-message { padding: 8px 14px; }
.inkspace-message + .inkspace-message { border-top: 1px solid color-mix(in srgb, var(--inkspace-panel-border) 60%, transparent); }
.inkspace-message-meta { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.inkspace-message-meta strong { font-weight: 650; }
.inkspace-message-meta time { color: var(--inkspace-muted); font-size: 11.5px; }
.inkspace-message-avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--avatar, var(--inkspace-muted)); color: #fff; font-size: 9.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.inkspace-message-actions { margin-left: auto; display: flex; opacity: 0; transition: opacity .12s ease; }
.inkspace-message:hover .inkspace-message-actions, .inkspace-message:focus-within .inkspace-message-actions { opacity: .75; }
.inkspace-message-body { margin: 4px 0 0 30px; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.inkspace-message .inkspace-composer { margin: 6px 0 0 30px; padding: 0; border: 0; }
.inkspace-md > :first-child { margin-top: 0; }
.inkspace-md > :last-child { margin-bottom: 0; }
.inkspace-md p, .inkspace-md ul, .inkspace-md ol, .inkspace-md blockquote, .inkspace-md pre { margin: 0 0 .5em; }
.inkspace-md ul, .inkspace-md ol { padding-left: 1.3em; }
.inkspace-md code { font-family: var(--inkspace-font-mono); font-size: .9em; padding: .05em .3em; border-radius: 4px; background: var(--inkspace-code-bg); }
.inkspace-md pre { padding: 8px 10px; border-radius: 6px; color: var(--inkspace-hl-text); background: var(--inkspace-hl-bg); overflow-x: auto; }
.inkspace-md pre code { padding: 0; background: none; }
.inkspace-md blockquote { padding-left: 10px; border-left: 3px solid var(--inkspace-panel-border); color: var(--inkspace-muted); }
.inkspace-md a { color: var(--inkspace-accent); }
.inkspace-md h1, .inkspace-md h2, .inkspace-md h3 { font-size: 1em; margin: 0 0 .4em; }
.inkspace-mention { color: var(--inkspace-accent); font-weight: 600; background: color-mix(in srgb, var(--inkspace-accent) 12%, transparent); border-radius: 4px; padding: 0 2px; }
.inkspace-composer { display: flex; align-items: flex-end; gap: 6px; padding: 8px 8px 8px 12px; border-top: 1px solid var(--inkspace-panel-border); }
.inkspace-composer textarea {
  flex: 1; resize: none; min-height: 34px; max-height: 180px; padding: 7px 10px; border-radius: 8px; box-sizing: border-box;
  font: inherit; font-size: 13px; line-height: 1.45; color: var(--inkspace-text); background: var(--inkspace-hover);
  border: 1px solid transparent; outline: none;
}
.inkspace-composer textarea:focus { border-color: var(--inkspace-accent); background: var(--inkspace-panel); }
.inkspace-send { width: 34px; height: 34px; color: var(--inkspace-accent); }
.inkspace-btn[data-badge]:not([data-badge=""])::before {
  content: attr(data-badge); position: absolute; top: -5px; right: -5px; min-width: 17px; height: 17px; padding: 0 4px; box-sizing: border-box;
  border-radius: 9px; background: var(--inkspace-red); color: #fff; font-size: 10px; font-weight: 700; line-height: 17px; text-align: center;
  box-shadow: 0 0 0 2px var(--inkspace-background);
}
.inkspace-comments-panel { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.inkspace-comment-filter { margin: 10px 12px 4px; flex: none; }
.inkspace-comment-list { overflow-y: auto; padding: 4px 8px 12px; display: flex; flex-direction: column; gap: 2px; }
.inkspace-comment-item { all: unset; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 10px; border-radius: 9px; cursor: pointer; }
.inkspace-comment-item:hover, .inkspace-comment-item:focus-visible { background: var(--inkspace-hover); }
.inkspace-comment-item.is-resolved { opacity: .65; }
.inkspace-comment-snippet { margin-left: 30px; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.inkspace-comment-foot { margin-left: 30px; display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: var(--inkspace-muted); }
.inkspace-empty { margin: 24px 16px; color: var(--inkspace-muted); text-align: center; line-height: 1.5; }

/* AI panel ------------------------------------------------------------------ */
.inkspace-ai { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; }
.inkspace-ai-bar { display: flex; align-items: center; gap: 4px; padding: 8px 8px 6px 10px; }
.inkspace-ai-switcher {
  all: unset; box-sizing: border-box; flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px;
  border-radius: 8px; border: 1px solid var(--inkspace-panel-border); font-size: 12.5px; font-weight: 600; color: var(--inkspace-text); cursor: pointer;
}
.inkspace-ai-switcher:hover:not(:disabled), .inkspace-ai-switcher[aria-expanded="true"] { background: var(--inkspace-hover); }
.inkspace-ai-switcher:focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: 1px; }
.inkspace-ai-switcher:disabled { cursor: default; opacity: .7; }
.inkspace-ai-switcher-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inkspace-ai-switcher-icon, .inkspace-ai-switcher-chevron { display: flex; color: var(--inkspace-muted); }
.inkspace-ai-switcher svg { width: 16px; height: 16px; }
.inkspace-ai-context { font-size: 11.5px; color: var(--inkspace-muted); padding: 0 2px; }
.inkspace-ai-context::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--inkspace-violet); vertical-align: 1px; }
.inkspace-ai-notice { margin: 0 12px 8px; padding: 10px 12px; border-radius: 9px; font-size: 12.5px; line-height: 1.45; background: color-mix(in srgb, var(--inkspace-orange) 12%, transparent); color: var(--inkspace-text); }
.inkspace-ai-log { flex: 1; overflow-y: auto; padding: 4px 14px 12px; display: flex; flex-direction: column; gap: 12px; }
.inkspace-ai-empty { margin: auto 0; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; color: var(--inkspace-muted); line-height: 1.5; }
.inkspace-ai-empty p { margin: 0 8px; }
.inkspace-ai-glyph { width: 44px; height: 44px; border-radius: 14px; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, var(--inkspace-violet), var(--inkspace-blue)); }
.inkspace-ai-glyph svg { width: 24px; height: 24px; }
.inkspace-ai-suggestions { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.inkspace-ai-chip { all: unset; box-sizing: border-box; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--inkspace-panel-border); color: var(--inkspace-text); font-size: 12.5px; text-align: left; cursor: pointer; transition: background .12s ease, border-color .12s ease; }
.inkspace-ai-chip:hover, .inkspace-ai-chip:focus-visible { background: var(--inkspace-hover); border-color: color-mix(in srgb, var(--inkspace-violet) 50%, transparent); }
.inkspace-ai-msg { font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.inkspace-ai-msg.is-user { align-self: flex-end; max-width: 85%; padding: 8px 12px; border-radius: 14px 14px 4px 14px; background: var(--inkspace-accent); color: var(--inkspace-accent-text); }
.inkspace-ai-msg.is-user a { color: inherit; }
.inkspace-ai-msg.is-user code, .inkspace-ai-msg.is-user pre { color: inherit; background: color-mix(in srgb, var(--inkspace-accent-text) 16%, transparent); }
.inkspace-ai-msg.is-user blockquote { color: inherit; opacity: .85; border-left-color: color-mix(in srgb, var(--inkspace-accent-text) 45%, transparent); }
.inkspace-ai-msg.is-user table { border-color: color-mix(in srgb, var(--inkspace-accent-text) 35%, transparent); }
.inkspace-ai-msg.is-ai { display: flex; flex-direction: column; gap: 6px; }
.inkspace-ai-steps { display: flex; flex-direction: column; gap: 4px; }
.inkspace-ai-steps:empty { display: none; }
.inkspace-ai-step { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px 3px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; color: var(--inkspace-violet); background: color-mix(in srgb, var(--inkspace-violet) 12%, transparent); }
.inkspace-ai-step::before { content: '✓'; }
.inkspace-ai-step.is-running::before { content: ''; width: 9px; height: 9px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: inkspace-spin .7s linear infinite; }
.inkspace-ai-step.is-error { color: var(--inkspace-red); background: color-mix(in srgb, var(--inkspace-red) 10%, transparent); }
.inkspace-ai-step.is-error::before { content: '!'; }
/* A tool call with details: the chip opens a list of what it did, streamed while it runs. */
.inkspace-ai-tool { align-self: stretch; display: flex; flex-direction: column; }
.inkspace-ai-tool > summary { list-style: none; cursor: pointer; user-select: none; }
.inkspace-ai-tool > summary::-webkit-details-marker { display: none; }
.inkspace-ai-tool > summary::after { content: ''; width: 4px; height: 4px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 2px; }
.inkspace-ai-tool[open] > summary::after { transform: rotate(45deg); }
.inkspace-ai-step-lines {
  margin: 4px 0 2px 10px; padding: 2px 0 2px 10px; list-style: none; border-left: 2px solid color-mix(in srgb, var(--inkspace-violet) 30%, transparent);
  max-height: 10.5em; overflow-y: auto; font-size: 12px; line-height: 1.5; color: var(--inkspace-muted); overflow-wrap: anywhere;
}
.inkspace-ai-tool:has(> .is-running) .inkspace-ai-step-lines li:last-child { color: var(--inkspace-text); }
/* Finished replies fold their thoughts and tool calls into one line. */
.inkspace-ai-work { align-self: stretch; font-size: 12px; color: var(--inkspace-muted); }
.inkspace-ai-work > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; list-style: none; font-weight: 600; user-select: none; }
.inkspace-ai-work > summary::-webkit-details-marker { display: none; }
.inkspace-ai-work > summary::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 1px; }
.inkspace-ai-work[open] > summary::after { transform: rotate(45deg); }
.inkspace-ai-work-body { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; padding-left: 10px; border-left: 2px solid var(--inkspace-panel-border); }
@keyframes inkspace-spin { to { transform: rotate(360deg); } }
.inkspace-ai-text:empty { display: none; }
.inkspace-ai-thinking { align-self: stretch; font-size: 12px; color: var(--inkspace-muted); }
.inkspace-ai-thinking > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; list-style: none; font-weight: 600; user-select: none; }
.inkspace-ai-thinking > summary::-webkit-details-marker { display: none; }
.inkspace-ai-thinking > summary::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s ease; margin-left: 1px; }
.inkspace-ai-thinking[open] > summary::after { transform: rotate(45deg); }
.inkspace-ai-thinking.is-running > summary::before { content: ''; width: 9px; height: 9px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: inkspace-spin .7s linear infinite; }
.inkspace-ai-thinking-body {
  margin-top: 4px; padding: 6px 0 6px 10px; border-left: 2px solid var(--inkspace-panel-border);
  max-height: 8.5em; overflow-y: auto; white-space: pre-wrap; line-height: 1.45; overflow-wrap: anywhere;
}
.inkspace-ai-typing { display: flex; gap: 4px; padding: 4px 0; }
.inkspace-ai-typing span { width: 6px; height: 6px; border-radius: 50%; background: var(--inkspace-muted); animation: inkspace-bounce 1s ease-in-out infinite; }
.inkspace-ai-typing span:nth-child(2) { animation-delay: .15s; }
.inkspace-ai-typing span:nth-child(3) { animation-delay: .3s; }
@keyframes inkspace-bounce { 0%, 80%, 100% { opacity: .3; transform: none; } 40% { opacity: 1; transform: translateY(-3px); } }
.inkspace-ai-error { font-size: 12.5px; color: var(--inkspace-red); }
.inkspace-ai-done { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--inkspace-muted); }
.inkspace-ai-done .inkspace-btn { height: 24px; padding: 0 6px; }
.inkspace-ai-actions { display: flex; align-items: center; gap: 4px; margin-left: -4px; }
.inkspace-ai-actions:empty { display: none; }
.inkspace-ai-actions .inkspace-btn { height: 26px; color: var(--inkspace-muted); }
.inkspace-ai-actions .inkspace-btn:hover { color: var(--inkspace-text); }
.inkspace-ai-copy { width: 26px; padding: 0; }
.inkspace-ai-copy svg, .inkspace-ai-retry svg { width: 15px; height: 15px; }
.inkspace-ai-actions .inkspace-ai-retry { color: var(--inkspace-accent); }
.inkspace-ai-retry { display: inline-flex; align-items: center; gap: 5px; padding: 0 8px 0 6px; font-size: 12px; }
.inkspace-ai-composer { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px 12px; border-top: 1px solid var(--inkspace-panel-border); }
.inkspace-ai-composer-row { display: flex; align-items: flex-end; gap: 6px; }
.inkspace-ai-options { display: flex; flex-wrap: wrap; gap: 4px; }
.inkspace-ai-options[hidden], .inkspace-ai-pick[hidden] { display: none; }
.inkspace-ai-pick {
  all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%;
  height: 26px; padding: 0 6px 0 7px; border-radius: 7px; font-size: 12px; color: var(--inkspace-muted); cursor: pointer;
  transition: background .12s ease, color .12s ease;
}
.inkspace-ai-pick:hover, .inkspace-ai-pick[aria-expanded="true"] { background: var(--inkspace-hover); color: var(--inkspace-text); }
.inkspace-ai-pick:focus-visible { outline: 2px solid var(--inkspace-accent); outline-offset: -2px; }
.inkspace-ai-pick-icon, .inkspace-ai-pick-chevron { display: flex; flex: none; }
.inkspace-ai-pick-icon svg { width: 14px; height: 14px; }
.inkspace-ai-pick-chevron svg { width: 12px; height: 12px; }
.inkspace-ai-pick-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inkspace-ai-attach { width: 32px; height: 40px; flex: none; color: var(--inkspace-muted); }
.inkspace-ai-attach:hover:not(:disabled) { color: var(--inkspace-text); }
.inkspace-ai-files { display: flex; flex-wrap: wrap; gap: 6px; }
.inkspace-ai-files[hidden] { display: none; }
.inkspace-ai-files.is-sent { justify-content: flex-end; }
.inkspace-ai-file {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 30px; padding: 0 4px 0 4px; box-sizing: border-box;
  border-radius: 8px; border: 1px solid var(--inkspace-panel-border); background: var(--inkspace-panel); font-size: 12px;
}
.inkspace-ai-files.is-sent .inkspace-ai-file { padding-right: 9px; }
.inkspace-ai-file-thumb { width: 22px; height: 22px; border-radius: 5px; object-fit: cover; flex: none; }
.inkspace-ai-file-icon { display: flex; flex: none; width: 22px; height: 22px; align-items: center; justify-content: center; border-radius: 5px; color: var(--inkspace-violet); background: color-mix(in srgb, var(--inkspace-violet) 12%, transparent); }
.inkspace-ai-file-icon svg { width: 15px; height: 15px; }
.inkspace-ai-file-name { min-width: 0; max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inkspace-ai-file-size { color: var(--inkspace-muted); font-size: 11px; }
.inkspace-ai-file-remove { all: unset; display: flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 5px; color: var(--inkspace-muted); cursor: pointer; }
.inkspace-ai-file-remove:hover, .inkspace-ai-file-remove:focus-visible { color: var(--inkspace-text); background: var(--inkspace-hover); }
.inkspace-ai-file-remove svg { width: 13px; height: 13px; }
.inkspace-ai-user { align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 85%; }
.inkspace-ai-user .inkspace-ai-msg.is-user { max-width: none; }
.inkspace-ai-drop {
  position: absolute; inset: 6px; z-index: 2; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  border: 2px dashed var(--inkspace-violet); border-radius: 12px; font-size: 13px; font-weight: 600; color: var(--inkspace-violet);
  background: color-mix(in srgb, var(--inkspace-panel) 88%, transparent); pointer-events: none;
}
.inkspace-ai-drop[hidden] { display: none; }

/* Command list (search + grouped items) */
.inkspace-cmd { display: flex; flex-direction: column; width: 320px; max-width: calc(100vw - 32px); margin: -4px; }
.inkspace-cmd-search { display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--inkspace-panel-border); }
.inkspace-cmd-search-icon { display: flex; color: var(--inkspace-muted); }
.inkspace-cmd-search-icon svg { width: 16px; height: 16px; }
.inkspace-cmd-input { all: unset; flex: 1; height: 42px; font-size: 13px; color: var(--inkspace-text); }
.inkspace-cmd-input::placeholder { color: var(--inkspace-muted); }
.inkspace-cmd-list { max-height: min(360px, 50vh); overflow-y: auto; overscroll-behavior: contain; padding: 4px; scroll-padding: 4px; }
.inkspace-cmd-group + .inkspace-cmd-group { margin-top: 2px; padding-top: 2px; border-top: 1px solid var(--inkspace-panel-border); }
.inkspace-cmd-heading { padding: 7px 8px 4px; font-size: 11px; font-weight: 600; color: var(--inkspace-muted); }
.inkspace-cmd-item { position: relative; display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 8px; border-radius: 7px; cursor: pointer; user-select: none; }
.inkspace-cmd-item[aria-selected="true"] { background: var(--inkspace-hover); }
.inkspace-cmd-icon { display: flex; flex: none; color: var(--inkspace-muted); }
.inkspace-cmd-icon svg { width: 16px; height: 16px; }
.inkspace-cmd-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inkspace-cmd-label mark { background: none; color: inherit; font-weight: 700; }
.inkspace-cmd-item.is-current .inkspace-cmd-label { font-weight: 600; }
.inkspace-cmd-item.is-current .inkspace-cmd-icon { color: var(--inkspace-violet); }
.inkspace-cmd-hint { flex: none; font-size: 11.5px; color: var(--inkspace-muted); }
.inkspace-cmd-delete { all: unset; display: none; flex: none; width: 24px; height: 24px; align-items: center; justify-content: center; border-radius: 6px; color: var(--inkspace-muted); cursor: pointer; }
.inkspace-cmd-delete svg { width: 15px; height: 15px; }
.inkspace-cmd-item[aria-selected="true"] .inkspace-cmd-delete { display: flex; }
.inkspace-cmd-item[aria-selected="true"]:has(.inkspace-cmd-delete) .inkspace-cmd-hint { display: none; }
.inkspace-cmd-delete:hover { color: var(--inkspace-red); background: color-mix(in srgb, var(--inkspace-red) 12%, transparent); }
.inkspace-cmd-empty { padding: 22px 8px; text-align: center; font-size: 12.5px; color: var(--inkspace-muted); }
.inkspace-ai-composer textarea {
  flex: 1; resize: none; min-height: 40px; max-height: 200px; padding: 9px 12px; border-radius: 10px; box-sizing: border-box;
  font: inherit; font-size: 13px; line-height: 1.45; color: var(--inkspace-text); background: var(--inkspace-hover); border: 1px solid transparent; outline: none;
}
.inkspace-ai-composer textarea:focus { border-color: var(--inkspace-violet); background: var(--inkspace-panel); }
.inkspace-ai-send { width: 40px; height: 40px; border-radius: 10px; color: #fff; background: linear-gradient(135deg, var(--inkspace-violet), var(--inkspace-blue)); }
.inkspace-ai-send:hover:not(:disabled) { background: linear-gradient(135deg, var(--inkspace-violet), var(--inkspace-blue)); filter: brightness(1.08); }
.inkspace-ai-send.is-stop { background: var(--inkspace-text); color: var(--inkspace-panel); }

/* Presentation ---------------------------------------------------------------- */
.inkspace.is-presenting .inkspace-ui > :not(.inkspace-present-bar):not(.inkspace-toasts) { display: none !important; }
.inkspace.is-presenting .inkspace-overlay, .inkspace.is-presenting .inkspace-grid { opacity: 0; }
.inkspace.is-presenting .inkspace-frame-title { opacity: 0; }
.inkspace-present-bar {
  position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; padding: 4px;
  opacity: .25; transition: opacity .2s ease;
}
.inkspace-present-bar:hover, .inkspace-present-bar:focus-within { opacity: 1; }
.inkspace-present-label { min-width: 72px; padding: 0 8px; text-align: center; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }

/* Reduced motion --------------------------------------------------------- */
@media (prefers-reduced-motion: reduce) {
  .inkspace-ui *, .inkspace-ui *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; }
}
`

const injected = new WeakSet<Node>()

export function injectUIStyles(el: HTMLElement) {
  const root = el.getRootNode() as Document | ShadowRoot
  const target = root instanceof ShadowRoot ? root : document
  if (injected.has(target)) return
  injected.add(target)
  const style = document.createElement('style')
  style.dataset.inkspaceUi = ''
  style.textContent = INKSPACE_UI_CSS
  if (target instanceof ShadowRoot) target.append(style)
  else document.head.append(style)
}
