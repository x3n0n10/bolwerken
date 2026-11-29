import { useEffect, useRef, useState } from 'react';
import { getDocument } from '../pdf.ts';

// Renders every page to a canvas at container width x devicePixelRatio.
// shortcut: no re-render on resize, upgrade if rotating a phone looks blurry.
export default function PdfView({ data }: { data: Blob }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let dead = false;
    const host = box.current!;
    const old = [...host.children]; // kept until the new first page is ready: no flicker or scroll jump
    if (!old.length) setState('loading');
    const task = data.arrayBuffer().then((buf) => getDocument({ data: new Uint8Array(buf) }));
    task.then(async (t) => {
      const doc = await t.promise;
      const dpr = window.devicePixelRatio || 1;
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        if (dead) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (host.clientWidth / base.width) * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.className = 'mb-3 w-full rounded border border-slate-200 bg-white shadow-sm';
        await page.render({ canvas, viewport }).promise;
        if (dead) return;
        if (n === 1) { old.forEach((c) => c.remove()); setState('ready'); }
        host.appendChild(canvas);
      }
    }).catch(() => { if (!dead) setState('error'); });
    return () => { dead = true; task.then((t) => t.destroy()).catch(() => {}); };
  }, [data]);
  return (
    <div>
      {state === 'loading' && <p role="status" className="py-8 text-center text-slate-600">Factuur laden…</p>}
      {state === 'error' && <p role="alert" className="text-red-700">De factuur kon niet worden getoond.</p>}
      <div ref={box} />
    </div>
  );
}
