import { createContext, useContext } from 'react';

/** Let content expose normally collapsed items while their layout is edited. */
export const AppearanceEditingContext = createContext(false);
export const useAppearanceEditing = () => useContext(AppearanceEditingContext);
