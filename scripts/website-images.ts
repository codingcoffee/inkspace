#!/usr/bin/env bun
/**
 * Renders the landing page's images into website/public with headless Firefox
 * (scripts/browser.ts): the 1200×630 social preview (og-image.png) and the PNG
 * icons made from favicon.svg. Run it after changing the logo or the tagline:
 *
 *   bun scripts/website-images.ts
 */
import { resolve } from 'node:path'
import { Browser } from './browser'

const root = resolve(import.meta.dir, '..')
const pub = resolve(root, 'website/public')
const fonts = resolve(root, 'website/node_modules')

const OG = /* html */ `<!doctype html>
<meta charset="utf-8">
<style>
  @font-face { font-family: Bricolage; src: url(/fonts/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2); font-weight: 200 800; }
  @font-face { font-family: Caveat; src: url(/fonts/@fontsource/caveat/files/caveat-latin-700-normal.woff2); font-weight: 700; }
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body {
    position: relative; box-sizing: border-box; padding: 72px 80px;
    background: #f6f7f4 radial-gradient(#d6d8d1 1.2px, transparent 1.3px) 0 0 / 28px 28px;
    color: #2a2d33; font-family: Bricolage, sans-serif;
  }
  .mark { display: flex; align-items: center; gap: 18px; font-size: 44px; font-weight: 700; font-variation-settings: 'opsz' 48, 'wdth' 88; letter-spacing: -0.01em; }
  .mark img { width: 64px; height: 64px; }
  h1 { margin: 52px 0 0; max-width: 600px; font-size: 66px; line-height: 0.98; font-weight: 750; font-variation-settings: 'opsz' 96, 'wdth' 80; letter-spacing: -0.025em; }
  p { margin: 24px 0 0; max-width: 560px; font-size: 26px; line-height: 1.3; color: #61656e; }
  .url { position: absolute; left: 80px; bottom: 56px; font-size: 26px; font-weight: 600; color: #2340b0; }
  svg { position: absolute; right: 40px; top: 110px; }
  .hand { font-family: Caveat, cursive; font-weight: 700; }
</style>
<div class="mark"><img src="/favicon.svg" alt="">inkspace</div>
<h1>An infinite canvas you can embed anywhere</h1>
<p>Open source. React, Vue, Svelte or plain HTML. People and AI agents edit the same board.</p>
<div class="url">inkspace.fun</div>
<svg width="470" height="470" viewBox="0 0 470 470" fill="none" stroke-linecap="round" stroke-linejoin="round">
  <g transform="rotate(-3 120 110)">
    <rect x="30" y="30" width="190" height="170" rx="4" fill="#ffe45a"/>
    <text x="54" y="98" class="hand" font-size="38" fill="#2a2d33" stroke="none">ship the</text>
    <text x="54" y="144" class="hand" font-size="38" fill="#2a2d33" stroke="none">canvas</text>
  </g>
  <path d="M232 124c58-6 104 18 128 66" stroke="#2340b0" stroke-width="5"/>
  <path d="M345 176l16 16 6-22" stroke="#2340b0" stroke-width="5"/>
  <rect x="270" y="214" width="170" height="104" rx="14" stroke="#2340b0" stroke-width="5" fill="#fff"/>
  <text x="301" y="276" font-size="30" font-weight="650" fill="#2340b0" stroke="none" font-family="Bricolage">api</text>
  <ellipse cx="150" cy="360" rx="104" ry="58" stroke="#2a2d33" stroke-width="5" fill="#fff"/>
  <text x="104" y="372" font-size="30" font-weight="650" fill="#2a2d33" stroke="none" font-family="Bricolage">agent</text>
  <path d="M256 352c30-4 54-18 70-34" stroke="#2a2d33" stroke-width="5" stroke-dasharray="2 12"/>
</svg>`

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/og.html') return new Response(OG, { headers: { 'content-type': 'text/html' } })
    const file = path.startsWith('/fonts/') ? Bun.file(resolve(fonts, path.slice(7))) : Bun.file(resolve(pub, path.slice(1)))
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 })
  },
})

const browser = await Browser.launch()
try {
  const og = await browser.open(`http://127.0.0.1:${server.port}/og.html`, { width: 1200, height: 630 })
  await og.waitFor('document.fonts.ready.then(() => document.fonts.check("700 40px Bricolage"))')
  await og.screenshot(resolve(pub, 'og-image.png'))
  console.log('og-image.png')

  // Icons: draw favicon.svg onto a canvas at each size. apple-touch-icon is
  // on an opaque page-coloured background, since iOS doesn't do transparency.
  for (const [name, size, bleed] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['apple-touch-icon.png', 180, true]] as const) {
    const data = await og.eval<string>(`new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = ${size}
        const g = c.getContext('2d')
        if (${bleed}) { g.fillStyle = '#f6f7f4'; g.fillRect(0, 0, ${size}, ${size}); g.drawImage(img, 0, 0, ${size}, ${size}) }
        else g.drawImage(img, 0, 0, ${size}, ${size})
        resolve(c.toDataURL('image/png').split(',')[1])
      }
      img.onerror = reject
      img.src = '/favicon.svg'
    })`)
    await Bun.write(resolve(pub, name), Buffer.from(data, 'base64'))
    console.log(name)
  }
} finally {
  await browser.close()
  server.stop()
}
