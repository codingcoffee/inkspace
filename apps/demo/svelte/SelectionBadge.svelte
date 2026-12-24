<script lang="ts">
  import { fromSignal, getEditor } from '@inkspace/svelte'

  const editor = getEditor()
  const selected = fromSignal(editor.selectedIds)
  const tool = fromSignal(editor.tool)
  const label = $derived(selected.current.length ? `${selected.current.length} selected` : `Tool: ${tool.current}`)
</script>

<div class="demo-badge" data-framework="svelte">
  <span class="demo-badge-logo">Svelte</span>
  <span>{label}</span>
</div>
