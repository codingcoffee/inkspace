import { Inkspace, useEditor, useValue } from '@inkspace/react'
import { createRoot } from 'react-dom/client'
import { demoOptions } from '../src/shared'

/** Built with useEditor/useValue: re-renders only when these signals change. */
function SelectionBadge() {
  const editor = useEditor()
  const selected = useValue(editor.selectedIds)
  const tool = useValue(editor.tool)
  return (
    <div className="demo-badge" data-framework="react">
      <span className="demo-badge-logo">React</span>
      <span>{selected.length ? `${selected.length} selected` : `Tool: ${tool}`}</span>
    </div>
  )
}

function App() {
  return (
    <Inkspace {...demoOptions('React')} onMount={(n) => void ((window as unknown as { inkspace: unknown }).inkspace = n)}>
      <SelectionBadge />
    </Inkspace>
  )
}

createRoot(document.getElementById('app')!).render(<App />)
