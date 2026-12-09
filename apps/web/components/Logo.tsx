export default function Logo({ size = 28 }: { size?: number }) {
  // A tally mark: four strokes crossed by a diagonal — the "count" metaphor.
  return (<svg width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false"><rect width="32" height="32" rx="9" fill="#13271C" />
    <g stroke="#9BE15D" strokeWidth="2.6" strokeLinecap="round"><path d="M8.5 8v16M13.5 8v16M18.5 8v16M23.5 8v16" /></g><path d="M5.5 22.5 26.5 9.5" stroke="#FBF9F4" strokeWidth="2.6" strokeLinecap="round" /></svg>);
}
