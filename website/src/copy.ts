/** Buttons with data-copy copy that text when clicked. */
export function mountCopy() {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    const state = btn.querySelector('.copy-state')!
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy!)
        state.textContent = 'Copied'
      } catch {
        state.textContent = 'Select and copy'
      }
      setTimeout(() => (state.textContent = 'Copy'), 1600)
    })
  }
}
