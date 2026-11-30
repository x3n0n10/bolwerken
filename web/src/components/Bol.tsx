import { splitBol } from '../bol.ts';

// Colours the "bol" part of UI text in bol's brand blue (the invoice itself stays plain).
export const Bol = ({ children }: { children: string }) =>
  <>{splitBol(children).map((p, i) => i % 2 ? <span key={i} className="text-bol">{p}</span> : p)}</>;
