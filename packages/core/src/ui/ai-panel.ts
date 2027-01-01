/**
 * The AI side panel. Results land on the canvas as ordinary, editable shapes;
 * the panel holds the conversation, attached files and what changed.
 * Conversations are saved (by default in this browser, per board) and can be
 * reopened from the conversation switcher.
 */
import type { AIAdapter, AIStatus } from '../ai/adapter'
import { AIAgent, type AgentEvent } from '../ai/agent'
import { ATTACHMENT_LIMITS, AttachmentError, attachmentBlocks, attachmentsSize, readAttachment, type AIAttachment } from '../ai/attachments'
import { conversationTitle, defaultConversationStore, type Conversation, type ConversationStore, type TranscriptEntry } from '../ai/history'
import type { Editor } from '../editor/Editor'
import { highlightBlocks } from '../markdown/code'
import { renderMarkdown } from '../markdown/render'
import { openCommand, type CommandItem } from './command'
import { h } from './dom'
import { ICONS } from './icons'
import type { InkspaceUI, SidePanel } from './index'

export interface AIPanelOptions {
  adapter: AIAdapter
  /** Name shown for the assistant and on its shapes. Default 'AI'. */
  name?: string
  docId?: string
  /** Prompt suggestions shown on an empty conversation. */
  suggestions?: string[]
  /** Where conversations are saved. Default: this browser (IndexedDB). `false` keeps none. */
  history?: ConversationStore | false
  /** Allow attaching files (images, PDFs, text). Default true. */
  attachments?: boolean
  /** Show the model and thinking-level pickers when the server offers a choice. Default true. */
  pickers?: boolean
  /** localStorage key prefix for the picks (default 'inkspace:ai'); false keeps them for the session only. */
  rememberPicks?: string | false
}

const DEFAULT_SUGGESTIONS = [
  'Sketch a three-tier web architecture with a cache and a queue',
  'Turn the selection into a mind map',
  'Summarize what is on screen into a doc card',
  'Explain this diagram and flag anything missing',
]

type AIEntry = Extract<TranscriptEntry, { role: 'ai' }>
type AIStep = AIEntry['steps'][number]
/** Saved reasoning per thought, so a reopened conversation shows the same timeline. */
const MAX_THOUGHT_CHARS = 4000

export class AIPanel {
  readonly agent: AIAgent
  private log: HTMLElement
  private input: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private attachBtn: HTMLButtonElement | null = null
  private fileInput: HTMLInputElement | null = null
  private filesEl: HTMLElement
  private contextEl: HTMLElement
  private notice: HTMLElement
  private switcher: HTMLButtonElement
  private switcherLabel: HTMLElement
  private dropHint: HTMLElement
  private el: HTMLElement
  private abort: AbortController | null = null
  /** Settles when the current run has finished and been saved. */
  private running: Promise<void> | null = null
  private offs: (() => void)[] = []
  private removeAction: () => void
  private pending: AIAttachment[] = []
  private store: ConversationStore | null
  private conversation: Conversation | null = null
  private enabled = true
  private optionsRow: HTMLElement
  private modelBtn: HTMLButtonElement
  private effortBtn: HTMLButtonElement
  private status: AIStatus | null = null

  constructor(private editor: Editor, private ui: InkspaceUI, private options: AIPanelOptions) {
    this.agent = new AIAgent(editor, options.adapter, { name: options.name, docId: options.docId })
    this.store = options.history === false ? null : (options.history ?? defaultConversationStore())
    this.log = h('div', { class: 'inkspace-ai-log', role: 'log', 'aria-live': 'polite' })
    this.input = h('textarea', { rows: 2, placeholder: 'Ask AI to draw, edit or explain…', 'aria-label': 'Message the AI' }) as HTMLTextAreaElement
    this.sendBtn = h('button', { class: 'inkspace-btn inkspace-ai-send', type: 'button', 'aria-label': 'Send', html: ICONS.send }) as HTMLButtonElement
    this.contextEl = h('div', { class: 'inkspace-ai-context' })
    this.notice = h('div', { class: 'inkspace-ai-notice', hidden: true })
    this.filesEl = h('div', { class: 'inkspace-ai-files', hidden: true })
    this.dropHint = h('div', { class: 'inkspace-ai-drop', hidden: true }, h('span', { html: ICONS.paperclip }), 'Drop files to attach')

    this.switcherLabel = h('span', { class: 'inkspace-ai-switcher-label' }, 'New conversation')
    this.switcher = h('button', {
      class: 'inkspace-ai-switcher', type: 'button', 'aria-haspopup': 'listbox', 'aria-label': 'Conversations',
      on: { click: () => this.openSwitcher() },
    }, h('span', { class: 'inkspace-ai-switcher-icon', html: ICONS.history }), this.switcherLabel, h('span', { class: 'inkspace-ai-switcher-chevron', html: ICONS.chevronDown })) as HTMLButtonElement
    if (!this.store) this.switcher.disabled = true
    const newChat = h('button', { class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': 'New conversation', 'data-tip': 'New conversation', html: ICONS.plus, on: { click: () => this.reset() } })

    const composerRow = h('div', { class: 'inkspace-ai-composer-row' })
    if (options.attachments !== false) {
      this.fileInput = h('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement
      this.fileInput.addEventListener('change', () => {
        void this.addFiles([...(this.fileInput!.files ?? [])])
        this.fileInput!.value = ''
      })
      this.attachBtn = h('button', {
        class: 'inkspace-btn inkspace-ai-attach', type: 'button', 'aria-label': 'Attach files', 'data-tip': 'Attach images, PDFs or text files', html: ICONS.paperclip,
        on: { click: () => this.fileInput!.click() },
      }) as HTMLButtonElement
      composerRow.append(this.attachBtn, this.fileInput)
    }
    composerRow.append(this.input, this.sendBtn)

    // Model and thinking pickers (shown once the server says there is a choice).
    this.modelBtn = h('button', {
      class: 'inkspace-ai-pick', type: 'button', 'aria-haspopup': 'listbox', 'data-tip': 'Model',
      on: { click: () => this.openModelPicker() },
    }) as HTMLButtonElement
    this.effortBtn = h('button', {
      class: 'inkspace-ai-pick', type: 'button', 'aria-haspopup': 'listbox', 'data-tip': 'How much the model thinks before answering',
      on: { click: () => this.openEffortPicker() },
    }) as HTMLButtonElement
    this.optionsRow = h('div', { class: 'inkspace-ai-options', hidden: true }, this.modelBtn, this.effortBtn)

    this.el = h('div', { class: 'inkspace-ai' },
      h('div', { class: 'inkspace-ai-bar' }, this.switcher, newChat),
      this.notice,
      this.log,
      h('div', { class: 'inkspace-ai-composer' }, this.contextEl, this.filesEl, composerRow, this.optionsRow),
      this.dropHint,
    )
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        void this.send()
      }
    })
    this.input.addEventListener('input', () => this.grow())
    if (options.attachments !== false) this.listenForFiles()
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

  private get docKey() {
    return this.options.docId ?? 'local'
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
    this.status = s ?? null
    if (s?.enabled) this.setupPickers(s)
    if (s && !s.enabled) {
      this.enabled = false
      this.notice.hidden = false
      this.notice.textContent = s.message ?? 'AI is not available.'
      this.input.disabled = true
      this.sendBtn.disabled = true
      if (this.attachBtn) this.attachBtn.disabled = true
    } else if (s?.message) {
      this.notice.hidden = false
      this.notice.textContent = s.message
    }
  }

  // ---------------------------------------------------------------------------
  // Model and thinking pickers
  // ---------------------------------------------------------------------------

  private pickKey(name: 'model' | 'effort') {
    const prefix = this.options.rememberPicks ?? 'inkspace:ai'
    return prefix === false ? null : `${prefix}-${name}`
  }

  private loadPick(name: 'model' | 'effort'): string | undefined {
    const key = this.pickKey(name)
    try {
      return (key && localStorage.getItem(key)) || undefined
    } catch {
      return undefined
    }
  }

  private savePick(name: 'model' | 'effort', value: string | undefined) {
    const key = this.pickKey(name)
    if (!key) return
    try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
    } catch {
      // Storage unavailable (private mode, sandboxed iframe): keep the pick for this session only.
    }
  }

  private setupPickers(s: AIStatus) {
    if (this.options.pickers === false) return
    const models = s.models ?? []
    const efforts = s.efforts ?? []
    // Restore earlier picks that this server still offers.
    const model = this.loadPick('model')
    this.agent.model = model && models.includes(model) && model !== s.model ? model : undefined
    const effort = this.loadPick('effort')
    this.agent.effort = effort && efforts.includes(effort) ? effort : undefined
    this.modelBtn.hidden = models.length < 2
    this.effortBtn.hidden = !efforts.length
    this.optionsRow.hidden = this.modelBtn.hidden && this.effortBtn.hidden
    this.renderPickers()
  }

  private renderPickers() {
    const model = this.agent.model ?? this.status?.model ?? 'Default model'
    this.modelBtn.replaceChildren(h('span', { class: 'inkspace-ai-pick-icon', html: ICONS.sparkles }), h('span', { class: 'inkspace-ai-pick-label' }, model), h('span', { class: 'inkspace-ai-pick-chevron', html: ICONS.chevronDown }))
    this.modelBtn.setAttribute('aria-label', `Model: ${model}`)
    const effort = this.agent.effort ? effortLabel(this.agent.effort) : this.status?.effort ? `Default (${effortLabel(this.status.effort)})` : 'Default'
    this.effortBtn.replaceChildren(h('span', { class: 'inkspace-ai-pick-icon', html: ICONS.brain }), h('span', { class: 'inkspace-ai-pick-label' }, `Thinking: ${effort}`), h('span', { class: 'inkspace-ai-pick-chevron', html: ICONS.chevronDown }))
    this.effortBtn.setAttribute('aria-label', `Thinking: ${effort}`)
  }

  private openModelPicker() {
    const s = this.status
    if (!s?.models?.length) return
    const current = this.agent.model ?? s.model
    this.modelBtn.setAttribute('aria-expanded', 'true')
    openCommand(this.editor.root, this.modelBtn, {
      placement: 'top',
      placeholder: 'Search models…',
      empty: 'No models match.',
      label: 'Models',
      onClose: () => this.modelBtn.setAttribute('aria-expanded', 'false'),
      items: s.models.map((m) => ({
        id: m,
        label: m,
        hint: m === s.model ? 'default' : undefined,
        current: m === current,
        onSelect: () => {
          this.agent.model = m === s.model ? undefined : m
          this.savePick('model', this.agent.model)
          this.renderPickers()
        },
      })),
    })
  }

  private openEffortPicker() {
    const s = this.status
    if (!s?.efforts?.length) return
    this.effortBtn.setAttribute('aria-expanded', 'true')
    const pick = (value: string | undefined) => () => {
      this.agent.effort = value
      this.savePick('effort', value)
      this.renderPickers()
    }
    openCommand(this.editor.root, this.effortBtn, {
      placement: 'top',
      placeholder: 'Thinking level…',
      label: 'Thinking level',
      onClose: () => this.effortBtn.setAttribute('aria-expanded', 'false'),
      items: [
        { id: 'default', label: 'Default', hint: s.effort ? effortLabel(s.effort) : 'provider default', current: !this.agent.effort, onSelect: pick(undefined) },
        ...s.efforts.map((e) => ({ id: e, label: effortLabel(e), hint: EFFORT_HINTS[e], current: e === this.agent.effort, onSelect: pick(e) })),
      ],
    })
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

  // ---------------------------------------------------------------------------
  // Attachments
  // ---------------------------------------------------------------------------

  private listenForFiles() {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    this.el.addEventListener('dragenter', (e) => {
      if (!hasFiles(e) || !this.enabled) return
      e.preventDefault()
      depth++
      this.dropHint.hidden = false
    })
    this.el.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = this.enabled ? 'copy' : 'none'
    })
    this.el.addEventListener('dragleave', () => {
      if (--depth <= 0) {
        depth = 0
        this.dropHint.hidden = true
      }
    })
    this.el.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      depth = 0
      this.dropHint.hidden = true
      if (this.enabled) void this.addFiles([...e.dataTransfer!.files])
    })
    // Pasting files (e.g. a screenshot) into the message box attaches them.
    this.input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (!files.length) return
      e.preventDefault()
      void this.addFiles(files)
    })
  }

  /** Attach files to the next message. Returns the ones that couldn't be attached, with reasons. */
  async addFiles(files: File[]): Promise<string[]> {
    const problems: string[] = []
    for (const file of files) {
      if (this.pending.length >= ATTACHMENT_LIMITS.maxFiles) {
        problems.push(`Up to ${ATTACHMENT_LIMITS.maxFiles} files per message.`)
        break
      }
      try {
        const a = await readAttachment(file)
        if (attachmentsSize([...this.pending, a]) > ATTACHMENT_LIMITS.totalMaxBytes) {
          problems.push(`${file.name}: the attachments would be too large together (up to ${Math.round(ATTACHMENT_LIMITS.totalMaxBytes / 1_000_000)} MB per message).`)
          continue
        }
        this.pending.push(a)
      } catch (err) {
        problems.push(err instanceof AttachmentError ? err.message : `Couldn't read ${file.name}.`)
      }
    }
    this.renderPending()
    for (const p of problems) this.ui.toast(p, { kind: 'error' })
    this.input.focus()
    return problems
  }

  private renderPending() {
    this.filesEl.hidden = !this.pending.length
    this.filesEl.replaceChildren(
      ...this.pending.map((a) =>
        fileChip(a, () => {
          this.pending = this.pending.filter((x) => x !== a)
          this.renderPending()
          this.input.focus()
        }),
      ),
    )
  }

  // ---------------------------------------------------------------------------
  // Conversations
  // ---------------------------------------------------------------------------

  private renderEmpty() {
    const suggestions = this.options.suggestions ?? DEFAULT_SUGGESTIONS
    this.log.replaceChildren(
      h('div', { class: 'inkspace-ai-empty' },
        h('div', { class: 'inkspace-ai-glyph', html: ICONS.sparkles }),
        h('p', null, 'Results appear on the canvas as shapes you can edit. Select shapes first to focus the AI on them, or attach files to work from.'),
        h('div', { class: 'inkspace-ai-suggestions' }, suggestions.map((s) => h('button', { class: 'inkspace-ai-chip', type: 'button', on: { click: () => this.ask(s) } }, s))),
      ),
    )
  }

  /** Stop any run and wait until it has been saved, so it can't land in the next conversation. */
  private async settle() {
    this.stop()
    await this.running
  }

  /** Start a new conversation (the current one stays in the history). */
  reset() {
    void this.settle().then(() => this.clear())
  }

  private clear() {
    this.agent.reset()
    this.conversation = null
    this.switcherLabel.textContent = 'New conversation'
    this.pending = []
    this.renderPending()
    this.renderEmpty()
    this.input.focus()
  }

  /** Reopen a saved conversation and continue it. */
  async open(id: string) {
    if (!this.store) return
    await this.settle()
    const c = await this.store.get(id)
    if (!c) {
      this.ui.toast('That conversation is no longer available.', { kind: 'error' })
      return
    }
    this.conversation = c
    this.agent.messages = structuredClone(c.messages)
    this.switcherLabel.textContent = c.title
    this.log.replaceChildren(...c.transcript.map((e) => (e.role === 'user' ? userBubble(e) : aiReply(e, (text) => this.copy(text)).el)))
    if (!c.transcript.length) this.renderEmpty()
    this.scroll()
    this.input.focus()
  }

  private openSwitcher() {
    if (!this.store) return
    const store = this.store
    const root = this.editor.root
    this.switcher.setAttribute('aria-expanded', 'true')
    openCommand(root, this.switcher, {
      onClose: () => this.switcher.setAttribute('aria-expanded', 'false'),
      placeholder: 'Search conversations…',
      empty: 'No conversations found.',
      label: 'Conversations',
      items: async () => {
        const list = await store.list(this.docKey)
        const items: CommandItem[] = [
          { id: 'new', label: 'New conversation', icon: ICONS.plus, group: 'Actions', onSelect: () => this.reset() },
        ]
        for (const c of list) {
          items.push({
            id: c.id,
            label: c.title,
            hint: shortTime(c.updatedAt),
            group: dayGroup(c.updatedAt),
            icon: ICONS.chat,
            current: c.id === this.conversation?.id,
            onSelect: () => void this.open(c.id),
            deleteLabel: 'Delete conversation',
            onDelete: async () => {
              await store.delete(c.id)
              if (c.id === this.conversation?.id) this.reset()
            },
          })
        }
        return items
      },
    })
  }

  /** The current conversation; a new one gets its title from its first message. */
  private ensureConversation(firstPrompt: string, files: AIAttachment[]): Conversation {
    if (this.conversation) return this.conversation
    const now = Date.now()
    this.conversation = {
      id: `conv_${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      docId: this.docKey,
      title: conversationTitle(firstPrompt, files),
      createdAt: now,
      updatedAt: now,
      messages: [],
      transcript: [],
    }
    this.switcherLabel.textContent = this.conversation.title
    return this.conversation
  }

  private async save(c: Conversation, entries: TranscriptEntry[]) {
    const now = Date.now()
    c.transcript.push(...entries)
    c.messages = this.agent.messages
    c.updatedAt = now
    if (!this.store) return
    try {
      await this.store.put(structuredClone(c))
    } catch (err) {
      console.warn('[inkspace] could not save the AI conversation', err)
    }
  }

  stop() {
    this.abort?.abort()
  }

  private async send() {
    const prompt = this.input.value.trim()
    const files = this.pending
    if ((!prompt && !files.length) || this.abort || this.running || !this.enabled) return
    this.input.value = ''
    this.pending = []
    this.renderPending()
    this.grow()
    await this.submit(prompt, files)
  }

  /**
   * Retry the last exchange after it failed: drop it from the log and the saved
   * transcript, then send the same prompt and files again. The agent already
   * removed the failed user turn from its history.
   */
  private async retry(failed: { prompt: string; files: AIAttachment[]; nodes: HTMLElement[]; entries: TranscriptEntry[] }) {
    if (this.abort || this.running || !this.enabled) return
    for (const n of failed.nodes) n.remove()
    const c = this.conversation
    if (c) c.transcript = c.transcript.filter((e) => !failed.entries.includes(e))
    await this.submit(failed.prompt, failed.files)
  }

  private async submit(prompt: string, files: AIAttachment[]) {
    let finished!: () => void
    this.running = new Promise<void>((resolve) => (finished = resolve))
    const conversation = this.ensureConversation(prompt, files)
    if (this.log.querySelector('.inkspace-ai-empty')) this.log.replaceChildren()
    // Only the latest failure can be retried.
    for (const b of this.log.querySelectorAll('.inkspace-ai-retry')) b.remove()
    const userEntry: TranscriptEntry = { role: 'user', text: prompt, ...(files.length ? { files: files.map((f) => ({ name: f.name, kind: f.kind, ...(f.thumb ? { thumb: f.thumb } : {}) })) } : {}) }
    const userEl = userBubble(userEntry)
    this.log.append(userEl)
    const entry: AIEntry = { role: 'ai', text: '', steps: [] }
    const reply = aiReply(entry, (text) => this.copy(text))
    const typing = h('div', { class: 'inkspace-ai-typing', 'aria-label': 'Thinking' }, h('span'), h('span'), h('span'))
    reply.el.append(typing)
    this.log.append(reply.el)
    this.scroll()
    const abort = (this.abort = new AbortController())
    this.sendBtn.innerHTML = ICONS.close
    this.sendBtn.setAttribute('aria-label', 'Stop')
    this.sendBtn.classList.add('is-stop')
    const started = Date.now()
    // Tool steps on screen (by index in entry.steps), and calls still running (call id -> index).
    const stepEls = new Map<number, HTMLElement>()
    const running = new Map<string, number>()
    const setStep = (index: number, step: AIStep, live: boolean) => {
      const old = stepEls.get(index)
      entry.steps[index] = step
      const el = stepEl(step, live, old)
      if (old) old.replaceWith(el)
      else reply.steps.append(el)
      stepEls.set(index, el)
    }
    // Live reasoning: a collapsible block that streams while the model thinks,
    // then folds into "Thought for Ns" once it starts answering or acting.
    let thinking: { el: HTMLDetailsElement; label: HTMLElement; body: HTMLElement; started: number; index: number } | null = null
    const endThinking = () => {
      if (!thinking) return
      const secs = Math.max(1, Math.round((Date.now() - thinking.started) / 1000))
      thinking.el.classList.remove('is-running')
      thinking.label.textContent = `Thought for ${secs}s`
      thinking.el.open = false
      entry.steps[thinking.index] = { label: `Thought for ${secs}s`, ok: true, thought: (thinking.body.textContent ?? '').slice(-MAX_THOUGHT_CHARS) }
      thinking = null
    }
    const onEvent = (e: AgentEvent) => {
      if (e.type !== 'thinking') endThinking()
      switch (e.type) {
        case 'thinking': {
          if (!thinking) {
            const label = h('span', null, 'Thinking…')
            const body = h('div', { class: 'inkspace-ai-thinking-body' })
            const el = h('details', { class: 'inkspace-ai-thinking is-running', open: '' }, h('summary', null, label), body) as HTMLDetailsElement
            reply.steps.append(el)
            const index = entry.steps.push({ label: 'Thinking', ok: true, thought: '' }) - 1
            thinking = { el, label, body, started: Date.now(), index }
          }
          const body = thinking.body
          const stick = body.scrollTop + body.clientHeight >= body.scrollHeight - 4
          body.textContent += e.text
          if (stick) body.scrollTop = body.scrollHeight
          break
        }
        case 'text':
          entry.text += e.text
          reply.text.innerHTML = renderMarkdown(entry.text, { breaks: true })
          highlightBlocks(reply.text)
          break
        case 'tool-start': {
          // Text before a tool call is narration; start a fresh paragraph afterwards.
          if (entry.text && !entry.text.endsWith('\n\n')) entry.text += '\n\n'
          const index = entry.steps.push({ label: toolLabel(e.name), ok: true }) - 1
          running.set(e.id, index)
          setStep(index, entry.steps[index]!, true)
          break
        }
        case 'tool-progress': {
          const index = running.get(e.id)
          if (index !== undefined) setStep(index, { ...entry.steps[index]!, lines: e.lines }, true)
          break
        }
        case 'tool-result': {
          const index = running.get(e.id)
          if (index === undefined) break
          running.delete(e.id)
          const lines = entry.steps[index]!.lines
          setStep(index, { label: e.summary ? `${toolLabel(e.name, true)} · ${e.summary}` : toolLabel(e.name, true), ok: e.ok, ...(lines ? { lines } : {}) }, false)
          break
        }
        case 'error':
          entry.error = entry.error ? `${entry.error}\n${e.error}` : e.error
          reply.el.append(h('div', { class: 'inkspace-ai-error' }, e.error))
          break
        case 'done':
          if (e.changed.length) {
            entry.changed = e.changed.length
            reply.el.append(doneEl(e.changed.length, () => this.editor.undo()))
          }
          break
      }
      this.scroll()
    }
    try {
      await this.agent.run(prompt, onEvent, abort.signal, files.flatMap(attachmentBlocks))
    } finally {
      typing.remove()
      endThinking()
      // Calls that never got a result (stopped, or cut off): drop them.
      const unfinished = new Set(running.values())
      for (const i of unfinished) stepEls.get(i)?.remove()
      entry.steps = entry.steps.filter((_s, i) => !unfinished.has(i))
      // Fold the work into one line, like a thought: the answer stays in view.
      entry.worked = Math.max(1, Math.round((Date.now() - started) / 1000))
      foldWork(reply.steps, entry)
      if (abort.signal.aborted) {
        entry.error = entry.error ? `${entry.error}\nStopped.` : 'Stopped.'
        reply.el.append(h('div', { class: 'inkspace-ai-error' }, 'Stopped.'))
      }
      if (this.abort === abort) {
        this.abort = null
        this.sendBtn.innerHTML = ICONS.send
        this.sendBtn.setAttribute('aria-label', 'Send')
        this.sendBtn.classList.remove('is-stop')
      }
      reply.refresh()
      if (entry.error && conversation === this.conversation) {
        reply.actions.append(h('button', {
          class: 'inkspace-btn inkspace-btn-text inkspace-ai-retry', type: 'button', html: `${ICONS.retry}<span>Retry</span>`,
          on: { click: () => this.retry({ prompt, files, nodes: [userEl, reply.el], entries: [userEntry, entry] }) },
        }))
      }
      this.scroll()
      await this.save(conversation, [userEntry, entry])
      this.running = null
      finished()
    }
  }

  private async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      this.ui.toast('Copied')
    } catch {
      this.ui.toast('Could not copy to the clipboard.', { kind: 'error' })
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

// -----------------------------------------------------------------------------
// Rendering helpers
// -----------------------------------------------------------------------------

function fileChip(a: { name: string; kind: string; thumb?: string; size?: number }, onRemove?: () => void) {
  const icon = a.thumb
    ? h('img', { class: 'inkspace-ai-file-thumb', src: a.thumb, alt: '' })
    : h('span', { class: 'inkspace-ai-file-icon', html: a.kind === 'pdf' ? ICONS.filePdf : ICONS.file })
  const chip = h('div', { class: 'inkspace-ai-file', title: a.name }, icon, h('span', { class: 'inkspace-ai-file-name' }, a.name))
  if (a.size !== undefined) chip.append(h('span', { class: 'inkspace-ai-file-size' }, formatSize(a.size)))
  if (onRemove) chip.append(h('button', { class: 'inkspace-ai-file-remove', type: 'button', 'aria-label': `Remove ${a.name}`, html: ICONS.close, on: { click: onRemove } }))
  return chip
}

function userBubble(e: Extract<TranscriptEntry, { role: 'user' }>) {
  return h('div', { class: 'inkspace-ai-user' },
    e.files?.length ? h('div', { class: 'inkspace-ai-files is-sent' }, e.files.map((f) => fileChip(f))) : null,
    e.text ? h('div', { class: 'inkspace-ai-msg is-user inkspace-md', html: renderMarkdown(e.text, { breaks: true }) }) : null,
  )
}

/**
 * One step of the AI's work. A tool call with details is a disclosure: open
 * while it runs (lines stream in), closed once done. `prev` keeps a person's
 * own open/closed choice and scroll position across live re-renders.
 */
function stepEl(s: AIStep, running = false, prev?: HTMLElement): HTMLElement {
  if (s.thought !== undefined) {
    return h('details', { class: 'inkspace-ai-thinking' }, h('summary', null, h('span', null, s.label)), h('div', { class: 'inkspace-ai-thinking-body' }, s.thought))
  }
  const cls = `inkspace-ai-step${running ? ' is-running' : ''}${!running && !s.ok ? ' is-error' : ''}`
  if (!s.lines?.length) return h('div', { class: cls }, s.label)
  const list = h('ol', { class: 'inkspace-ai-step-lines' }, s.lines.map((l) => h('li', null, l)))
  const wasOpen = prev instanceof HTMLDetailsElement ? prev.open : running
  const el = h('details', { class: 'inkspace-ai-tool' }, h('summary', { class: cls }, s.label), list) as HTMLDetailsElement
  el.open = running ? wasOpen : false
  if (running) queueMicrotask(() => (list.scrollTop = list.scrollHeight))
  return el
}

function workLabel(e: AIEntry) {
  const tools = e.steps.filter((s) => s.thought === undefined).length
  const time = e.worked ? `Worked for ${formatDuration(e.worked)}` : 'Worked'
  return tools ? `${time} · ${tools} step${tools === 1 ? '' : 's'}` : time
}

/** Wrap a reply's steps in one collapsed "Worked for Ns" disclosure (only when it used tools). */
function foldWork(steps: HTMLElement, e: AIEntry) {
  if (!e.steps.some((s) => s.thought === undefined) || !steps.children.length) return
  const body = h('div', { class: 'inkspace-ai-work-body' }, ...steps.children)
  steps.replaceChildren(h('details', { class: 'inkspace-ai-work' }, h('summary', null, h('span', null, workLabel(e))), body))
}

function formatDuration(secs: number) {
  if (secs < 60) return `${secs}s`
  const m = Math.floor(secs / 60)
  return secs % 60 ? `${m}m ${secs % 60}s` : `${m}m`
}

function doneEl(n: number, onUndo?: () => void) {
  return h('div', { class: 'inkspace-ai-done' },
    h('span', null, `${n} shape${n === 1 ? '' : 's'} changed`),
    onUndo ? h('button', { class: 'inkspace-btn inkspace-btn-text', type: 'button', on: { click: onUndo } }, 'Undo') : null,
  )
}

/**
 * An assistant reply; a restored one (no live undo) shows its outcome without
 * the Undo button. The action row (copy, retry) sits at the bottom; call
 * `refresh()` once the reply is complete to show it.
 */
function aiReply(e: AIEntry, onCopy: (text: string) => void) {
  const steps = h('div', { class: 'inkspace-ai-steps' }, e.steps.map((s) => stepEl(s)))
  foldWork(steps, e)
  const text = h('div', { class: 'inkspace-ai-text inkspace-md', html: e.text ? renderMarkdown(e.text, { breaks: true }) : '' })
  highlightBlocks(text)
  const el = h('div', { class: 'inkspace-ai-msg is-ai' }, steps, text)
  if (e.error) for (const line of e.error.split('\n')) el.append(h('div', { class: 'inkspace-ai-error' }, line))
  if (e.changed) el.append(doneEl(e.changed))
  const copy = h('button', {
    class: 'inkspace-btn inkspace-btn-sm inkspace-ai-copy', type: 'button', 'aria-label': 'Copy reply', title: 'Copy as Markdown', html: ICONS.copy,
    on: { click: () => onCopy(e.text.trim()) },
  })
  const actions = h('div', { class: 'inkspace-ai-actions' })
  const refresh = () => {
    if (e.text.trim()) actions.prepend(copy)
    else copy.remove()
    el.append(actions)
  }
  if (e.text.trim() || e.error) refresh()
  return { el, steps, text, actions, refresh }
}

function toolLabel(name: string, done = false) {
  switch (name) {
    case 'apply_ops':
      return done ? 'Edited the canvas' : 'Editing the canvas…'
    case 'read_canvas':
      return done ? 'Looked at the canvas' : 'Looking at the canvas…'
    case 'import_mermaid':
      return done ? 'Drew a diagram' : 'Drawing a diagram…'
    case 'write_doc':
      return done ? 'Opened a doc' : 'Opening a doc…'
    case 'write_doc:text':
      return done ? 'Wrote the doc' : 'Writing the doc…'
    default:
      return name
  }
}

const EFFORT_LABELS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const EFFORT_HINTS: Record<string, string> = { low: 'fastest', medium: 'balanced', high: 'more careful', xhigh: 'hard problems', max: 'slowest, most thorough' }

function effortLabel(e: string) {
  return EFFORT_LABELS[e] ?? e
}

function formatSize(n: number) {
  if (n < 1000) return `${n} B`
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`
  return `${(n / 1_000_000).toFixed(1)} MB`
}

function dayGroup(t: number): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = day(new Date())
  const d = day(new Date(t))
  const diff = Math.round((today - d) / 86_400_000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return 'Previous 7 days'
  if (diff < 30) return 'Previous 30 days'
  return 'Older'
}

function shortTime(t: number): string {
  const d = new Date(t)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (now.getTime() - t < 7 * 86_400_000) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}


