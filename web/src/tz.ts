import { createContext, useContext } from 'react';

export const TzContext = createContext('');
export const useTz = () => useContext(TzContext);
