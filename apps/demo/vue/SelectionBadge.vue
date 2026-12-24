<script setup lang="ts">
import { computed } from 'vue'
import { useEditor, useValue } from '@inkspace/vue'

const editor = useEditor()
const selected = useValue(editor.selectedIds)
const tool = useValue(editor.tool)
const label = computed(() => (selected.value.length ? `${selected.value.length} selected` : `Tool: ${tool.value}`))
</script>

<template>
  <div class="demo-badge" data-framework="vue">
    <span class="demo-badge-logo">Vue</span>
    <span>{{ label }}</span>
  </div>
</template>
