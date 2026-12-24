/**
 * Built-in infrastructure icons for `node` shapes. 24×24 stroke icons drawn
 * for inkspace; render with stroke="currentColor" fill="none".
 */
import type { NodeIcon } from '../model/schema'

export const NODE_ICON_SVG: Record<NodeIcon, string> = {
  server: '<rect x="3.5" y="3.5" width="17" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="7" rx="1.5"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.75"/><path d="M4.5 5.5v13c0 1.5 3.4 2.75 7.5 2.75s7.5-1.25 7.5-2.75v-13"/><path d="M4.5 12c0 1.5 3.4 2.75 7.5 2.75s7.5-1.25 7.5-2.75"/>',
  queue: '<rect x="2.5" y="7" width="4.5" height="10" rx="1"/><rect x="9.75" y="7" width="4.5" height="10" rx="1"/><rect x="17" y="7" width="4.5" height="10" rx="1"/><path d="M1 4h22M1 20h22"/>',
  cloud: '<path d="M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z"/>',
  user: '<circle cx="12" cy="8" r="3.75"/><path d="M4.5 20.5c.9-3.6 3.9-5.75 7.5-5.75s6.6 2.15 7.5 5.75"/>',
  function: '<path d="M14.5 3.5c-2.5 0-3.25 1.5-3.75 4L9 17.5c-.5 2.5-1.25 3-3.5 3"/><path d="M7.5 9.5h8"/><path d="M15 13.5l4.5 5M19.5 13.5l-4.5 5"/>',
  bucket: '<path d="M4 6.5l1.75 13a1.5 1.5 0 0 0 1.5 1.25h9.5a1.5 1.5 0 0 0 1.5-1.25L20 6.5"/><ellipse cx="12" cy="6.5" rx="8" ry="2.75"/>',
  globe: '<circle cx="12" cy="12" r="8.75"/><path d="M3.25 12h17.5M12 3.25c2.4 2.4 3.5 5.4 3.5 8.75s-1.1 6.35-3.5 8.75c-2.4-2.4-3.5-5.4-3.5-8.75S9.6 5.65 12 3.25z"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5"/>',
  cache: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6l1-8z"/>',
  container: '<path d="M12 2.75l8.25 4.6v9.3L12 21.25l-8.25-4.6v-9.3L12 2.75z"/><path d="M3.75 7.35L12 12l8.25-4.65M12 12v9.25"/>',
  api: '<path d="M8 6.5L2.75 12 8 17.5M16 6.5l5.25 5.5L16 17.5M13.5 4.5l-3 15"/>',
  mobile: '<rect x="6.5" y="2.75" width="11" height="18.5" rx="2.25"/><path d="M11 18h2"/>',
  browser: '<rect x="2.75" y="4" width="18.5" height="16" rx="2"/><path d="M2.75 8.5h18.5M6 6.25h.01M8.5 6.25h.01"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5" rx=".5"/><path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.25"/><path d="M10.5 12.5l9-9M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  mail: '<rect x="2.75" y="5" width="18.5" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.25 15.25l5.5 5.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.75v2.5M12 18.75v2.5M2.75 12h2.5M18.75 12h2.5M5.45 5.45l1.77 1.77M16.78 16.78l1.77 1.77M5.45 18.55l1.77-1.77M16.78 7.22l1.77-1.77"/><circle cx="12" cy="12" r="6.25"/>',
  chart: '<path d="M3.5 3.5v17h17"/><path d="M7.5 15.5l4-4.5 3 2.5 5-6"/>',
}

export function nodeIconSvg(icon: string, size = 24, strokeWidth = 1.75): string {
  const body = NODE_ICON_SVG[icon as NodeIcon] ?? NODE_ICON_SVG.server
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
}
