/**
 * Single-file bundle for <script> tags: registers <napkin-canvas> and exposes
 * the whole core API as `window.Napkin` (e.g. Napkin.createNapkin(el, opts)).
 */
import * as core from '@napkin/core'
import { defineNapkinElement, NapkinCanvasElement } from './index'

const api = { ...core, NapkinCanvasElement, defineNapkinElement, create: core.createNapkin }
;(globalThis as unknown as { Napkin: typeof api }).Napkin = api
