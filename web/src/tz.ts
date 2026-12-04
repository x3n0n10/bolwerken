import { createContext, useContext } from 'react';
import type { PlatformId } from '../../server/src/orders.ts';

export type Config = { readOnly: boolean; demo: boolean; tz: string; platforms: { id: PlatformId; uploads: boolean }[] };
export const ConfigContext = createContext<Config>({ readOnly: false, demo: false, tz: '', platforms: [] });
export const useConfig = () => useContext(ConfigContext);
export const useTz = () => useConfig().tz;
