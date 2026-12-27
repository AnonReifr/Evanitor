import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import '@/lib/motion'
import { chatOpen, queryClient, useEditor, useUi } from '@/lib/state'
import { Moving } from '@/components/Morph'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import '@/styles/index.css'

/** Une erreur d'affichage montre un message et un bouton, jamais un écran vide. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack)
  }
  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="glass-3 grid h-full place-items-center p-8">
        <div className="max-w-lg">
          <h1 className="text-2xl">This screen hit an error</h1>
          <p className="mt-2 text-muted-foreground">Your work is saved. Reload the interface to carry on.</p>
          <pre className="glass-read mt-4 max-h-48 overflow-auto rounded-[18px] p-3 font-mono text-xs whitespace-pre-wrap">{this.state.error.message}</pre>
          <Button className="mt-4" onClick={() => void useEditor.getState().flush().finally(() => location.reload())}>Reload the interface →</Button>
        </div>
      </div>
    )
  }
}

/** Les messages passent au-dessus de la barre du bas, ou de la case d'écriture d'une conversation. */
function Messages(): ReactNode {
  const bottom = useUi((s) => (chatOpen(s.view) ? 124 : 92))
  // Hors de #root : « Undo » reste devant un panneau ouvert.
  return createPortal(<Toaster position="bottom-center" offset={{ bottom }} mobileOffset={{ bottom }} visibleToasts={5} expand />, document.body)
}

// Le contour de focus n'apparaît que pour qui se déplace au clavier.
const byKeys = (on: boolean): void => void document.documentElement.classList.toggle('keys', on)
window.addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key.startsWith('Arrow')) byKeys(true) }, true)
window.addEventListener('pointerdown', () => byKeys(false), true)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <Moving><App /></Moving>
          {/* Au centre, au-dessus des barres : le bouton Publish, en bas à droite, reste toujours libre. */}
          <Messages />
        </TooltipProvider>
      </QueryClientProvider>
    </Boundary>
  </StrictMode>
)
