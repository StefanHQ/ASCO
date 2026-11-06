import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'dockview/dist/styles/dockview.css';
import './theme.css';
import { App } from './App';
import { engine } from './engine';
import { useEditor } from './store';

useEditor.getState().loadScene(0);
engine.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
