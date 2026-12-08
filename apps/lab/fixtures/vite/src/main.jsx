import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
function App() {
  const [count, setCount] = useState(0)
  return <main><h1>Runtime Lab</h1><button id="counter" onClick={() => setCount(count + 1)}>Count {count}</button></main>
}
createRoot(document.getElementById('root')).render(<App />)
