import {createContext, useContext} from 'react';

// Shell-level dialogs keep their normal target. Module dialogs live in a
// per-visit body layer, detached when React deactivates the page.
export const PageOverlays = createContext<HTMLElement | null>(null);
export const usePageOverlays = () => useContext(PageOverlays) ?? globalThis.document?.body;
