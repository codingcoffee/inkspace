<script setup lang="ts">
import { Napkin } from '@napkin/vue'
import type { NapkinInstance } from '@napkin/core'
import SelectionBadge from './SelectionBadge.vue'
import { demoOptions } from '../src/shared'

const options = demoOptions('Vue')
function onMount(n: NapkinInstance) {
  ;(window as unknown as { napkin: NapkinInstance }).napkin = n
}
</script>

<template>
  <Napkin :options="options" @mount="onMount">
    <SelectionBadge />
  </Napkin>
</template>
