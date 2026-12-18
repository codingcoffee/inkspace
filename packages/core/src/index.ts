/**
 * @napkin/core: a framework-agnostic, AI-native infinite canvas.
 *
 *   import { createNapkin } from '@napkin/core'
 *   const napkin = createNapkin(document.getElementById('app')!, { ui: true })
 */
export * from './model'
export * from './signals'
export { Editor, injectStyles, randomUserColor } from './editor/Editor'
export type { Camera, EditorEvents, EditorOptions, NapkinUser, PresenceState } from './editor/Editor'
export type { PointerInfo } from './editor/input'
export { SHORTCUTS, formatKeys, platformKeys, matchShortcut, registerShortcut, type Shortcut } from './editor/shortcuts'
export { exportSvg, exportPng, type ExportOptions } from './editor/export'
export { NAPKIN_CSS } from './editor/styles.css'
export { BUILTIN_SHAPES, setMarkdown } from './shapes/builtin'
export { defineShape, type ShapeUtil, type RenderContext, type ExportContext, type ResizeInfo, type ResizeHandle } from './shapes/types'
export { THEMES, lightTheme, darkTheme, paperTheme, midnightTheme, themeToCss, type Theme } from './shapes/styles'
export { NODE_ICON_SVG, nodeIconSvg } from './shapes/icons'
export { freehandPath, geoPaths } from './shapes/paths'
export { renderMarkdown, renderInline, markdownToPlain, toggleTask, safeUrl, escapeHtml } from './markdown/render'
export { highlightMarkdown } from './markdown/highlight'
export { MarkdownEditor, type MarkdownEditorOptions } from './markdown/editor'
export { createTools, type Tool, type ToolId } from './tools'
export { Emitter } from './utils/emitter'
export { createNapkin, type NapkinOptions, type NapkinInstance } from './napkin'
export { NapkinUI, mountUI, DEFAULT_TOOLBAR, ICONS, type UIOptions, type SidePanel, type ToolbarItem, type MenuEntry } from './ui'
export { NAPKIN_UI_CSS } from './ui/styles.css'
export { h, Scope, popover, closePopover } from './ui/dom'
