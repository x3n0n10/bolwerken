import { createContext, useContext } from 'react';

export type Config = { readOnly: boolean; demo: boolean; tz: string };
export const ConfigContext = createContext<Config>({ readOnly: false, demo: false, tz: '' });
export const useConfig = () => useContext(ConfigContext);
export const useTz = () => useConfig().tz;
