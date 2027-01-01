import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/caveat/500.css'
import '@fontsource/caveat/700.css'
import './style.css'
import './docs.css'
import './nav'
import { mountCopy } from './copy'

mountCopy()
// The canvas loads after the text, and only on pages that show one.
if (document.getElementById('hero-board')) void import('./hero').then(({ mountHero }) => mountHero())
