import type { NapkinOptions } from '@napkin/core'

/** Options shared by every framework demo: same room, a random user, the dev server. */
export function demoOptions(framework: string): NapkinOptions {
  const params = new URLSearchParams(location.search)
  return {
    theme: params.get('theme') ?? 'system',
    user: { name: params.get('name') ?? `${framework} user` },
  }
}
