/** Seed content for the site's canvases. Everything here is ordinary inkspace data. */
import type { Op } from '@inkspace/core'

/** The hero inkspace: a sketch of how inkspace fits into an app. */
export const heroOps: Op[] = [
  { op: 'create', shape: { id: '$app', type: 'node', x: 0, y: 40, w: 150, h: 110, text: 'Your app', props: { icon: 'browser', color: 'blue', fill: 'semi', font: 'hand', size: 'l' } } },
  { op: 'create', shape: { id: '$core', type: 'rect', x: 280, y: 40, w: 200, h: 110, text: '**@inkspace/core**\ncanvas + UI', props: { color: 'black', fill: 'none', font: 'hand', size: 'l', style: 'sketch' } } },
  { op: 'create', shape: { id: '$server', type: 'node', x: 610, y: 40, w: 170, h: 110, text: 'inkspace server', props: { icon: 'server', color: 'black', fill: 'semi', font: 'hand', size: 'l' } } },
  { op: 'create', shape: { id: '$db', type: 'node', x: 960, y: 40, w: 170, h: 110, text: 'SQLite or Postgres', props: { icon: 'database', color: 'green', fill: 'semi', font: 'hand', size: 'l' } } },
  { op: 'create', shape: { id: '$agent', type: 'node', x: 610, y: 300, w: 170, h: 110, text: 'AI agent', props: { icon: 'cpu', color: 'violet', fill: 'semi', font: 'hand', size: 'l' } } },
  { op: 'connect', from: '$app', to: '$core', label: 'mounts', props: { font: 'hand', size: 'l', style: 'sketch' } },
  { op: 'connect', from: '$core', to: '$server', label: 'live edits', props: { font: 'hand', size: 'l', style: 'sketch' } },
  { op: 'connect', from: '$server', to: '$db', label: 'SQL rows', props: { font: 'hand', size: 'l', style: 'sketch' } },
  { op: 'connect', from: '$agent', to: '$server', label: 'MCP or JSON ops', props: { font: 'hand', size: 'l', style: 'sketch', color: 'violet', dash: 'dashed' } },
  {
    op: 'create',
    shape: { id: '$sticky', type: 'sticky', x: 20, y: 250, w: 230, h: 200, text: 'Drag me around.\n\nDouble-click anything to write on it.', props: { color: 'yellow', font: 'hand', size: 'l' } },
  },
  {
    op: 'create',
    shape: {
      id: '$doc',
      type: 'doc',
      x: 940,
      y: 250,
      w: 280,
      h: 230,
      text: '## Launch notes\n\n- [x] Sketch the architecture\n- [ ] Ask Claude to fill the gaps\n- [ ] Present the frames\n\nDoc cards are **markdown**.\n\nPeer dependency: [coffee](https://www.codingcoffee.dev).',
    },
  },
  { op: 'comment', anchor: { kind: 'shape', shapeId: '$db', dx: 150, dy: 6 }, body: 'Postgres in production, SQLite on laptops?' },
]

/** What the agent demo sends: a small service map, laid out automatically. */
export const agentOps: Op[] = [
  { op: 'create', shape: { id: '$web', type: 'node', text: 'Web', props: { icon: 'browser', color: 'blue', fill: 'semi' } } },
  { op: 'create', shape: { id: '$api', type: 'node', text: 'API', props: { icon: 'api', color: 'black', fill: 'semi' } } },
  { op: 'create', shape: { id: '$queue', type: 'node', text: 'Jobs', props: { icon: 'queue', color: 'orange', fill: 'semi' } } },
  { op: 'create', shape: { id: '$db', type: 'node', text: 'Postgres', props: { icon: 'database', color: 'green', fill: 'semi' } } },
  { op: 'connect', from: '$web', to: '$api', label: 'HTTPS' },
  { op: 'connect', from: '$api', to: '$db', label: 'SQL' },
  { op: 'connect', from: '$api', to: '$queue' },
  { op: 'layout', ids: ['$web', '$api', '$queue', '$db'], algorithm: 'layered', direction: 'LR', rankGap: 150, nodeGap: 50 },
]
