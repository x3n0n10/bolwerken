// Pill-shaped choice between a few options. `track` styles the outer pill (its text colour is the unselected one), `selected` the chosen button.
export function Segmented<T extends string>({ label, options, value, onChange, track, selected }:
  { label: string; options: [T, string][]; value: T; onChange: (v: T) => void; track: string; selected: string }) {
  return (
    <div role="group" aria-label={label} className={`flex rounded-full p-1 ${track}`}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`min-h-[44px] flex-1 rounded-full text-sm font-semibold ${value === v ? selected : ''}`}>{text}</button>
      ))}
    </div>
  );
}
