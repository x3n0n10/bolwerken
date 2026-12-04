import type { ReactNode } from 'react';
import { Bol } from './Bol.tsx';

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block min-w-0 space-y-1"><span className="block font-medium">{label}</span>{children}{hint && <span className="block text-sm text-muted"><Bol>{hint}</Bol></span>}</label>
);
