/**
 * The AI side panel. Results land on the canvas as ordinary, editable shapes;
 * the panel only holds the conversation and what changed.
 */
import type { AIAdapter } from '../ai/adapter'
import { AIAgent, type AgentEvent } from '../ai/agent'
import type { Editor } from '../editor/Editor'
import { renderMarkdown } from '../markdown/render'
import { h } from './dom'
import { ICONS } from './icons'
import type { NapkinUI, SidePanel } from './index'

export interface AIPanelOptions {
  adapter: AIAdapter
  /** Name shown for the assistant and on its shapes. Default 'Claude'. */
  name?: string
  docId?: string
  /** Prompt suggestions shown on an empty conversation. */
  suggestions?: string[]
}

const DEFAULT_SUGGESTIONS = [
  'Sketch a three-tier web architecture with a cache and a queue',
  'Turn the selection into a mind map',
  'Summarize what is on screen into a doc card',
  'Explain this diagram and flag anything missing',
]

export class AIPanel {
  readonly agent: AIAgent
  private log: HTMLElement
  private input: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private contextEl: HTMLElement
  private notice: HTMLElement
  private el: HTMLElement
  private abort: AbortController | null = null
  private offs: (() => void)[] = []
  private removeAction: () => void

  constructor(private editor: Editor, private ui: NapkinUI, private options: AIPanelOptions) {
    this.agent = new AIAgent(editor, options.adapter, { name: options.name, docId: options.docId })
    this.log = h('div', { class: 'napkin-ai-log', role: 'log', 'aria-live': 'polite' })
    this.input = h('textarea', { rows: 2, placeholder: 'Ask AI to draw, edit or explain…', 'aria-label': 'Message the AI' }) as HTMLTextAreaElement
    this.sendBtn = h('button', { class: 'napkin-btn napkin-ai-send', type: 'button', 'aria-label': 'Send', html: ICONS.send }) as HTMLButtonElement
    this.contextEl = h('div', { class: 'napkin-ai-context' })
    this.notice = h('div', { class: 'napkin-ai-notice', hidden: true })
    const newChat = h('button', { class: 'napkin-btn napkin-btn-sm', type: 'button', 'aria-label': 'New conversation', 'data-tip': 'New conversation', html: ICONS.plus, on: { click: () => this.reset() } })
    this.el = h('div', { class: 'napkin-ai' },
      h('div', { class: 'napkin-ai-bar' }, this.contextEl, newChat),
      this.notice,
      this.log,
      h('div', { class: 'napkin-ai-composer' }, this.input, this.sendBtn),
    )
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        void this.send()
      }
    })
    this.input.addEventListener('input', () => this.grow())
    this.sendBtn.onclick = () => (this.abort ? this.stop() : void this.send())
    this.offs.push(editor.on('selection-change', () => this.updateContext()))
    this.removeAction = ui.addAction({ id: 'ai', label: 'AI', icon: ICONS.sparkles, order: 20, onClick: () => this.toggle() })
    editor.shortcuts.push({
      id: 'ui.ai', label: 'Ask AI', group: 'View', keys: ['Mod', 'J'],
      match: (e) => (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'j',
      run: () => this.toggle(true),
    })
    this.renderEmpty()
    void this.checkStatus()
  }

  private panel(): SidePanel {
    return { id: 'ai', title: this.options.name ? `${this.options.name}` : 'AI', el: this.el }
  }

  toggle(open?: boolean) {
    if (open ?? this.ui.activePanel !== 'ai') {
      this.ui.openPanel(this.panel())
      this.updateContext()
      requestAnimationFrame(() => this.input.focus())
    } else this.ui.closePanel()
  }

  /** Ask from code (e.g. a context-menu action). */
  ask(prompt: string) {
    this.toggle(true)
    this.input.value = prompt
    void this.send()
  }

  private async checkStatus() {
    const s = await this.options.adapter.status?.()
    if (s && !s.enabled) {
      this.notice.hidden = false
      this.notice.textContent = s.message ?? 'AI is not available.'
      this.input.disabled = true
      this.sendBtn.disabled = true
    } else if (s?.message) {
      this.notice.hidden = false
      this.notice.textContent = s.message
    }
  }

  private updateContext() {
    if (this.ui.activePanel !== 'ai') return
    const n = this.editor.selectedIds.peek().length
    this.contextEl.textContent = n ? `Using ${n} selected ${n === 1 ? 'shape' : 'shapes'}` : 'Using the visible area'
  }

  private grow() {
    this.input.style.height = 'auto'
    this.input.style.height = `${Math.min(this.input.scrollHeight, 200)}px`
  }

  private renderEmpty() {
    const suggestions = this.options.suggestions ?? DEFAULT_SUGGESTIONS
    this.log.replaceChildren(
      h('div', { class: 'napkin-ai-empty' },
        h('div', { class: 'napkin-ai-glyph', html: ICONS.sparkles }),
        h('p', null, 'Results appear on the canvas as shapes you can edit. Select shapes first to focus the AI on them.'),
        h('div', { class: 'napkin-ai-suggestions' }, suggestions.map((s) => h('button', { class: 'napkin-ai-chip', type: 'button', on: { click: () => this.ask(s) } }, s))),
      ),
    )
  }

  reset() {
    this.stop()
    this.agent.reset()
    this.renderEmpty()
    this.input.focus()
  }

  stop() {
    this.abort?.abort()
  }

  private async send() {
    const prompt = this.input.value.trim()
    if (!prompt || this.abort) return
    this.input.value = ''
    this.grow()
    if (this.log.querySelector('.napkin-ai-empty')) this.log.replaceChildren()
    this.log.append(h('div', { class: 'napkin-ai-msg is-user' }, prompt))
    const reply = h('div', { class: 'napkin-ai-msg is-ai' })
    const steps = h('div', { class: 'napkin-ai-steps' })
    const text = h('div', { class: 'napkin-ai-text napkin-md' })
    const typing = h('div', { class: 'napkin-ai-typing', 'aria-label': 'Thinking' }, h('span'), h('span'), h('span'))
    reply.append(steps, text, typing)
    this.log.append(reply)
    this.scroll()
    let buffer = ''
    this.abort = new AbortController()
    this.sendBtn.innerHTML = ICONS.close
    this.sendBtn.setAttribute('aria-label', 'Stop')
    this.sendBtn.classList.add('is-stop')
    const onEvent = (e: AgentEvent) => {
      switch (e.type) {
        case 'text':
          buffer += e.text
          text.innerHTML = renderMarkdown(buffer)
          break
        case 'tool-start':
          // Text before a tool call is narration; start a fresh paragraph afterwards.
          if (buffer && !buffer.endsWith('\n\n')) buffer += '\n\n'
          steps.append(h('div', { class: 'napkin-ai-step is-running', 'data-tool': e.name }, toolLabel(e.name)))
          break
        case 'tool-result': {
          const step = [...steps.querySelectorAll<HTMLElement>(`.napkin-ai-step.is-running[data-tool="${e.name}"]`)][0]
          if (step) {
            step.classList.remove('is-running')
            step.classList.toggle('is-error', !e.ok)
            step.textContent = `${toolLabel(e.name, true)} · ${e.summary}`
          }
          break
        }
        case 'error':
          reply.append(h('div', { class: 'napkin-ai-error' }, e.error))
          break
        case 'done':
          if (e.changed.length) {
            reply.append(h('div', { class: 'napkin-ai-done' },
              h('span', null, `${e.changed.length} shape${e.changed.length === 1 ? '' : 's'} changed`),
              h('button', { class: 'napkin-btn napkin-btn-text', type: 'button', on: { click: () => this.editor.undo() } }, 'Undo'),
            ))
          }
          break
      }
      this.scroll()
    }
    try {
      await this.agent.run(prompt, onEvent, this.abort.signal)
    } finally {
      typing.remove()
      if (this.abort.signal.aborted) reply.append(h('div', { class: 'napkin-ai-error' }, 'Stopped.'))
      this.abort = null
      this.sendBtn.innerHTML = ICONS.send
      this.sendBtn.setAttribute('aria-label', 'Send')
      this.sendBtn.classList.remove('is-stop')
      this.scroll()
    }
  }

  private scroll() {
    this.log.scrollTop = this.log.scrollHeight
  }

  destroy() {
    this.stop()
    for (const off of this.offs) off()
    this.removeAction()
    const i = this.editor.shortcuts.findIndex((s) => s.id === 'ui.ai')
    if (i >= 0) this.editor.shortcuts.splice(i, 1)
  }
}

function toolLabel(name: string, done = false) {
  switch (name) {
    case 'apply_ops':
      return done ? 'Edited the canvas' : 'Editing the canvas…'
    case 'read_canvas':
      return done ? 'Looked at the canvas' : 'Looking at the canvas…'
    case 'import_mermaid':
      return done ? 'Drew a diagram' : 'Drawing a diagram…'
    default:
      return name
  }
}
