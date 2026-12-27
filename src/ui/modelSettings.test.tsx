import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('https://kasivisu4.github.io/datapier/'));
const { useApp } = await import('../app/store');
const { Settings } = await import('./Settings');

/** Rendered on a server, a store shows the state it started with. */
const draw = (state: object) => { Object.assign(useApp.getInitialState(), { settingsOpen: true, ...state }); return renderToStaticMarkup(<Settings />); };

describe('Model settings that can\'t reach the server', () => {
  it('say how to allow it in Chrome, beside the command that starts it', () => {
    const html = draw({ llmStatus: 'offline', llmError: 'Failed to fetch' });
    expect(html).toContain('lms server start --cors');
    expect(html).toContain('data-loopback-hint');
  });
  it('don\'t once it is reached, or when it answered', () => {
    expect(draw({ llmStatus: 'ok', llmError: '' })).not.toContain('data-loopback-hint');
    expect(draw({ llmStatus: 'offline', llmError: 'The server answered 401.' })).not.toContain('data-loopback-hint');
  });
});
