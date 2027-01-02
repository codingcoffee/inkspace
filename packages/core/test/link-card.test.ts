import { expect, test } from 'bun:test'
import { iconautIcons, iconDomain } from '../src/editor/link-card'

test('sends the domain only', () => {
  expect(iconDomain('https://inkspace.fun/')).toBe('inkspace.fun')
  expect(iconDomain('http://user:secret@WWW.GitHub.com:8443/org/private?token=x#y')).toBe('github.com')
  expect(iconDomain('https://docs.example.co.uk/a')).toBe('docs.example.co.uk')
  expect(iconDomain('https://münchen.de/')).toBe('xn--mnchen-3ya.de')
})

test('never looks up names that are not public domains', () => {
  for (const url of [
    'http://localhost:8000/', 'http://wiki/page', 'http://192.168.1.4/', 'http://2130706433/', 'http://[::1]/',
    'https://jira.internal/x', 'https://printer.local', 'https://nas.home.arpa./', 'https://git.corp/',
    'mailto:ada@example.com', 'ftp://files.example.com/', '#heading', '/docs/', 'notes.md', '',
  ]) expect([url, iconDomain(url)]).toEqual([url, null])
})

test('asks for an icon that suits the theme', () => {
  const icon = iconautIcons()
  expect(icon('github.com', { dark: false })).toBe('https://www.iconaut.xyz/icon?domain=github.com&theme=light')
  expect(icon('github.com', { dark: true })).toBe('https://www.iconaut.xyz/icon?domain=github.com&theme=dark')
})

test('asks your own iconaut server', () => {
  for (const base of ['https://icons.example.com/iconaut', 'https://icons.example.com/iconaut/'])
    expect(iconautIcons(base)('github.com', { dark: true })).toBe('https://icons.example.com/iconaut/icon?domain=github.com&theme=dark')
})
