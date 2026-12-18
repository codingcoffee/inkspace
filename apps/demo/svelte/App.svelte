<script lang="ts">
  import { Napkin } from '@napkin/svelte'
  import type { NapkinInstance } from '@napkin/core'
  import SelectionBadge from './SelectionBadge.svelte'
  import { demoOptions } from '../src/shared'

  const options = demoOptions('Svelte')
  function onmount(n: NapkinInstance) {
    ;(window as unknown as { napkin: NapkinInstance }).napkin = n
  }
</script>

<Napkin {options} {onmount}>
  <SelectionBadge />
</Napkin>
