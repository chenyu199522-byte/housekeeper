import { createContext } from 'react';

// The user's clock preference changes presentation only. All saved times are local HH:mm.
export const ClockFormat = createContext(false);
