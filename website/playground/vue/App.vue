<script setup lang="ts">
import { Inkspace } from '@inkspace/vue'
import type { InkspaceInstance } from '@inkspace/core'
import SelectionBadge from './SelectionBadge.vue'
import { demoOptions } from '../src/shared'

const options = demoOptions('Vue')
function onMount(n: InkspaceInstance) {
  ;(window as unknown as { inkspace: InkspaceInstance }).inkspace = n
}
</script>

<template>
  <Inkspace :options="options" @mount="onMount">
    <SelectionBadge />
  </Inkspace>
</template>
