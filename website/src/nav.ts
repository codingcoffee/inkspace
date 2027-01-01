/** The header's menus are <details>, which work without script; this closes them like menus. */
const open = () => document.querySelectorAll<HTMLDetailsElement>('.nav-drop[open]')

document.addEventListener('pointerdown', (e) => {
  for (const d of open()) if (!d.contains(e.target as Node)) d.open = false
}, { capture: true })
document.addEventListener('focusin', (e) => {
  for (const d of open()) if (!d.contains(e.target as Node)) d.open = false
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  for (const d of open()) {
    d.open = false
    d.querySelector('summary')!.focus()
  }
})

export {}
