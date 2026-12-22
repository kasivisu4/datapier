import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './index.css';
import { App } from './ui/App';
import { SignInReturn } from './ui/SignInReturn';
import { isSignInReturn } from './app/cloud';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isSignInReturn() ? <SignInReturn /> : <App />}
  </StrictMode>,
);
