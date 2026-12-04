import type { ReactNode } from 'react';
import { Bol } from './Bol.tsx';

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block space-y-1"><span className="font-medium">{label}</span>{children}{hint && <span className="block text-sm text-muted"><Bol>{hint}</Bol></span>}</label>
);
