import { splitBol } from '../bol.ts';

// Colours the "bol" part of UI text in bol's brand blue (the invoice itself stays plain).
// One wrapping span: inside a flex parent (buttons) loose text runs become flex items and lose their edge spaces.
export const Bol = ({ children }: { children: string }) =>
  <span>{splitBol(children).map((p, i) => i % 2 ? <span key={i} className="text-bol">{p}</span> : p)}</span>;
