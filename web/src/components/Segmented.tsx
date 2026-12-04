// Pill-shaped choice between a few options. `track` styles the outer pill (its text colour is the unselected one),
// `thumb` the pill that slides behind the chosen button, `selected` the chosen button's text.
export function Segmented<T extends string>({ label, options, value, onChange, track, thumb, selected }:
  { label: string; options: [T, string][]; value: T; onChange: (v: T) => void; track: string; thumb: string; selected: string }) {
  const index = Math.max(0, options.findIndex(([v]) => v === value));
  return (
    <div role="group" aria-label={label} className={`relative flex rounded-full p-1 ${track}`}>
      <span aria-hidden className={`absolute inset-y-1 left-1 rounded-full transition-transform duration-300 ease-out motion-reduce:transition-none ${thumb}`}
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }} />
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`relative min-h-[44px] flex-1 rounded-full text-sm font-semibold transition-colors duration-300 motion-reduce:transition-none ${value === v ? selected : ''}`}>{text}</button>
      ))}
    </div>
  );
}
