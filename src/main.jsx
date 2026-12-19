import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './styles.css';
import './demoApi.js'; // must load before App: installs the scripted demo bridge outside Electron
import App from './App.jsx';

createRoot(document.getElementById('root')).render(<App />);
