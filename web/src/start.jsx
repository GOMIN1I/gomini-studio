import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './top.js';
import './styles.css';
import './gomini.css';
import './people.css';
import './studio.css';
import { startPanels } from './panels.js';
import { bootLook } from './look.js';

startPanels();
bootLook();
createRoot(document.getElementById('root')).render(<App />);
