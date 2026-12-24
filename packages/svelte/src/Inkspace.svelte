<!--
  The inkspace canvas for Svelte 5.
    <Inkspace options={{ sync: { url, docId } }} onmount={(n) => …} />
  Re-created when options.sync points at another document; theme and readOnly
  apply live. Children (snippet) can call getInkspace() / getEditor().
-->
<script lang="ts">
  import { createInkspace, type InkspaceInstance, type InkspaceOptions } from '@inkspace/core'
  import { onMount, untrack, type Snippet } from 'svelte'
  import { setInkspaceContext } from './context'

  interface Props {
    options?: InkspaceOptions
    onmount?: (instance: InkspaceInstance) => void
    class?: string
    style?: string
    children?: Snippet
  }
  let { options = {}, onmount, class: className = '', style = '', children }: Props = $props()

  let el: HTMLDivElement
  let instance = $state.raw<InkspaceInstance | null>(null)
  setInkspaceContext(() => instance)

  const docKey = $derived(`${options.sync?.url ?? ''}|${options.sync?.docId ?? ''}`)

  // Create on mount, and again only when the document changes.
  let createdFor: string | null = null
  $effect(() => {
    const key = docKey
    if (key === createdFor) return
    createdFor = key
    untrack(() => {
      instance?.destroy()
      instance = createInkspace(el, options)
      onmount?.(instance)
    })
  })

  onMount(() => () => {
    instance?.destroy()
    instance = null
  })

  // Only later changes of the theme prop: the initial one went into createInkspace, where a
  // theme the user picked (and that was remembered) takes precedence.
  let appliedTheme = untrack(() => options.theme)
  $effect(() => {
    const theme = options.theme
    if (!instance || theme === appliedTheme) return
    appliedTheme = theme
    if (theme) untrack(() => instance!.editor.setTheme(theme))
  })
  $effect(() => {
    if (instance && options.readOnly !== undefined) instance.editor.readOnly.set(options.readOnly)
  })
</script>

<div bind:this={el} class={className} style="position:relative;width:100%;height:100%;{style}">
  {#if instance && children}{@render children()}{/if}
</div>
