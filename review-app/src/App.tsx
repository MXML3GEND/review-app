import { WorkspaceDesktopApp } from './components/WorkspaceDesktopApp'
import { Toaster } from 'sonner'
import './App.css'

function App() {
  return (
    <>
      <WorkspaceDesktopApp />
      <Toaster position="bottom-right" richColors closeButton />
    </>
  )
}

export default App
