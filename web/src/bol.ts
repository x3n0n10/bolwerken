// Splits text so every "bol" at the start of a word (bol, bol.com, Bolwerken) lands at an odd index.
export const splitBol = (text: string): string[] => text.split(/(\bbol)/i);
