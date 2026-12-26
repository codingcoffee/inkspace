<script lang="ts">
  import { Inkspace } from '@inkspace/svelte'
  import type { InkspaceInstance } from '@inkspace/core'
  import SelectionBadge from './SelectionBadge.svelte'
  import { demoOptions } from '../src/shared'

  const options = demoOptions('Svelte')
  function onmount(n: InkspaceInstance) {
    ;(window as unknown as { inkspace: InkspaceInstance }).inkspace = n
  }
</script>

<Inkspace {options} {onmount}>
  <SelectionBadge />
</Inkspace>
