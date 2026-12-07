import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AppLoader } from './AppLoader.tsx'

// React's development build records every component render as a
// performance.measure entry, with a diff of the props that changed. With a
// whole graph as a prop that came to ~300 MB per loaded graph, and the
// browser keeps every entry until it's cleared: gigabytes after a few loads.
// DevTools' Performance panel records an entry when it's made, so clearing it
// straight away still leaves React's performance tracks there.
if (import.meta.env.DEV) {
  const measure = performance.measure.bind(performance)
  performance.measure = ((...args: Parameters<Performance['measure']>) => {
    const entry = measure(...args)
    performance.clearMeasures(entry.name)
    return entry
  }) as Performance['measure']
}

// The app boots through AppLoader so the worker/WASM runtime is ready before
// the main UI starts issuing layout requests.
const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Failed to find the root element')

createRoot(rootElement).render(
  <StrictMode>
    <AppLoader />
  </StrictMode>,
)
