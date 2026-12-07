import {createRoot} from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/400-italic.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/source-serif-4/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/400-italic.css';
import '@fontsource/ibm-plex-mono/600.css';
import 'katex/dist/katex.min.css';
import App from './App.tsx';
import './index.css';

if (typeof document !== 'undefined' && document.fonts?.load) {
  void Promise.allSettled([
    document.fonts.load('400 1em KaTeX_Main'),
    document.fonts.load('italic 400 1em KaTeX_Math'),
    document.fonts.load('400 1em KaTeX_Size1'),
    document.fonts.load('400 1em KaTeX_AMS'),
  ]);
}

createRoot(document.getElementById('root')!).render(<App />);
