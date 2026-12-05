import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'dockview/dist/styles/dockview.css';
import './theme.css';
import './store'; // wires the engine to the project
import { App } from './App';
import { engine } from './engine';
import { blockNativeContextMenu } from './ContextMenu';

engine.start();
blockNativeContextMenu();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
