/**
 * Single-file bundle for <script> tags: registers <inkspace-canvas> and exposes
 * the whole core API as `window.Inkspace` (e.g. Inkspace.createInkspace(el, opts)).
 */
import * as core from '@inkspace/core'
import { defineInkspaceElement, InkspaceCanvasElement } from './index'

const api = { ...core, InkspaceCanvasElement, defineInkspaceElement, create: core.createInkspace }
;(globalThis as unknown as { Inkspace: typeof api }).Inkspace = api
