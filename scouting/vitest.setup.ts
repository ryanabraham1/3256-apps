import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';

// Node 25+ ships its own `localStorage`/`sessionStorage` globals, which shadow
// jsdom's and have no working methods unless Node is given --localstorage-file.
// Point the globals back at jsdom's storage so tests behave the same on every
// Node version (CI runs Node 22, which has no built-in storage).
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom) {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, {
      value: dom.window[key],
      configurable: true,
      writable: true,
    });
  }
}
