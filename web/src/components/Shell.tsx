import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { syncThemeColor } from '../appearance.ts';
import { metaFor, TABS, type Tab } from '../nav.ts';

const icon = (d: ReactNode) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const ICONS: Record<Tab, ReactNode> = {
  start: icon(<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />),
  historie: icon(<><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h5" /></>),
  instellingen: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>),
};

export function BackLink({ className = '' }: { className?: string }) {
  const hit = metaFor(useLocation().pathname);
  if (!hit?.meta.parent) return null;
  return (
    <Link to={hit.meta.parent.to(hit.params)} viewTransition className={`inline-flex min-h-[44px] items-center gap-1 text-tint ${className}`}>
      <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden="true"><path d="M10 2 2 10l8 8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {hit.meta.parent.label}
    </Link>
  );
}

const OverHero = createContext<(v: boolean) => void>(() => {});

// Reports to Shell whether it is under the 64px top bar, so the bar restyles once it scrolls away.
export function Hero({ children }: { children: ReactNode }) {
  const set = useContext(OverHero);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => set(e.isIntersecting), { rootMargin: '-64px 0px 0px 0px' });
    io.observe(ref.current!);
    return () => { io.disconnect(); set(true); };
  }, [set]);
  return (
    <div ref={ref} className="hero">
      <div className="page pb-14 pt-[calc(env(safe-area-inset-top)+24px)] md:pt-24">{children}</div>
    </div>
  );
}

type Box = { x: number; w: number; moved: boolean };

// The pill behind the current tab, measured so it can slide between tabs of any width.
function useThumb(key: unknown) {
  const ref = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const a = ref.current?.querySelector<HTMLElement>('[aria-current]');
      // no slide on first appearance or a resize, only when the tab changes
      setBox((b) => (!a ? null : b && b.x === a.offsetLeft && b.w === a.offsetWidth ? b : { x: a.offsetLeft, w: a.offsetWidth, moved: !!b && b.x !== a.offsetLeft }));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [key]);
  return [ref, box] as const;
}

const Thumb = ({ box, className }: { box: Box | null; className: string }) => box && (
  <span aria-hidden className={`absolute left-0 rounded-full ${box.moved ? 'transition-[transform,width] duration-300 ease-out motion-reduce:transition-none' : ''} ${className}`}
    style={{ width: box.w, transform: `translateX(${box.x}px)` }} />
);

export function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const meta = metaFor(pathname)?.meta;
  const hero = !!meta?.hero;
  const current = (t: (typeof TABS)[number]) => t.tab !== meta?.tab ? undefined : pathname === t.to ? 'page' : 'true';
  const level = meta?.level ?? 0;
  // Bar is see-through white only while the hero is under it.
  const [overHero, setOverHero] = useState(true);
  const clear = hero && overHero;
  const [topRef, topBox] = useThumb(meta?.tab);
  const [barRef, barBox] = useThumb(meta?.tab);

  useEffect(() => syncThemeColor(hero), [hero]);

  return (
    <OverHero.Provider value={setOverHero}>
      <header className={`glass [view-transition-name:topbar] top-0 z-30 hidden h-16 items-center justify-between border-x-0 border-t-0 pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] md:flex ${hero ? 'fixed inset-x-0' : 'sticky'} ${clear ? 'border-white/15 bg-white/10 text-white' : ''}`}>
        <Link to="/" viewTransition aria-label="Bolwerken, naar Start" className="flex min-h-[44px] min-w-[44px] items-center"><img src="/icon.svg" width="32" height="32" alt="" /></Link>
        <nav ref={topRef} className={`relative flex gap-0.5 rounded-full border p-[3px] ${clear ? 'border-white/20 bg-white/10' : 'bg-card/70'}`}>
          <Thumb box={topBox} className={`inset-y-[3px] ${clear ? 'bg-white/95' : 'bg-tint'}`} />
          {TABS.map((t) => {
            const on = t.tab === meta?.tab;
            return <Link key={t.tab} to={t.to} viewTransition aria-current={current(t)} className={`relative flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold transition-colors duration-300 ${on ? (clear ? 'text-hero-1' : 'text-on-tint') : 'opacity-85'}`}>{t.label}</Link>;
          })}
        </nav>
      </header>
      {level > 0 && (
        <div className="glass sticky top-0 [view-transition-name:navbar] z-30 border-x-0 border-t-0 px-2.5 pt-[env(safe-area-inset-top)] md:hidden"><BackLink /></div>
      )}
      {/* Safe-area top only where no bar above main already covers it. */}
      <main className={`${hero ? '' : 'page'} ${meta?.wide ? 'md:max-w-[900px]' : ''} pb-[calc(var(--tabbar-space)+12px)] md:pb-6 ${hero ? 'pt-0' : level === 0 ? 'pt-[calc(env(safe-area-inset-top)+1.5rem)] md:pt-6' : 'pt-6'}`}>
        {level > 0 && <BackLink className="hidden md:inline-flex" />}
        {children}
      </main>
      <nav ref={barRef} className="glass tabbar fixed [view-transition-name:tabbar] bottom-[calc(env(safe-area-inset-bottom)+10px)] left-[14px] right-[14px] z-40 flex rounded-full p-1.5 md:hidden">
        <Thumb box={barBox} className="inset-y-1.5 bg-tint/10" />
        {TABS.map((t) => {
          const on = t.tab === meta?.tab;
          return (
            <Link key={t.tab} to={t.to} viewTransition aria-current={current(t)} className={`relative grid min-h-[44px] flex-1 justify-items-center gap-px rounded-full py-1.5 text-[10.5px] font-semibold ${on ? 'text-tint' : 'opacity-75'}`}>
              {ICONS[t.tab]}{t.label}
            </Link>
          );
        })}
      </nav>
    </OverHero.Provider>
  );
}
