// Data-style example visuals. All figures are illustrative samples, labelled as such on the page.
const row = { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' } as const;
const INK = '#0D1B3E', AMB = '#FFB020', BLU = '#1B3FA0', PALE = '#CBD6F4';
const Bar = ({ w, c, hatch }: { w: number; c?: string; hatch?: boolean }) => (<div style={{ height: 14, border: `1.5px solid ${INK}`, borderRadius: 3, background: '#fff', overflow: 'hidden' }}><div data-grow style={{ width: `${w}%`, height: '100%', background: hatch ? `repeating-linear-gradient(135deg,${PALE} 0 4px,#fff 4px 8px)` : c || AMB }} /></div>);
const Tag = ({ t, ok }: { t: string; ok?: boolean }) => <span style={{ padding: '2px 7px', border: `1.5px solid ${INK}`, borderRadius: 4, background: ok ? '#D9F2E3' : '#FBDAD7', fontWeight: 700, fontSize: 11, letterSpacing: '.06em' }}>{t}</span>;

export const VizGap = () => (<div style={{ display: 'grid', gap: 10 }} role="img" aria-label="Example: market value 1,240 dollars versus 968 accessible"><div style={row}><span>REFERENCE</span><b>$1,240</b></div><Bar w={100} hatch /><div style={row}><span>ACCESSIBLE</span><b>$968</b></div><Bar w={78} /><div style={{ ...row, borderTop: `1.5px dashed ${INK}`, paddingTop: 8 }}><span>GAP</span><b style={{ color: '#B3261E' }}>−$272</b></div></div>);
export const VizPay = () => (<div role="img" aria-label="Example: SOL swapped to USDC then sent, in one transaction" style={{ display: 'grid', gap: 10 }}>
  <div style={{ display: 'grid', gridTemplateColumns: '1fr 24px 1fr 24px 1fr', alignItems: 'center', gap: 4 }}>
    <div style={{ border: `1.5px solid ${INK}`, borderRadius: 4, padding: 8, textAlign: 'center', background: '#fff' }}>0.184 SOL</div><span>→</span>
    <div style={{ border: `1.5px solid ${INK}`, borderRadius: 4, padding: 8, textAlign: 'center', background: AMB, fontWeight: 700 }}>swap</div><span>→</span>
    <div style={{ border: `1.5px solid ${INK}`, borderRadius: 4, padding: 8, textAlign: 'center', background: '#fff' }}>25.00 USDC</div></div>
  <div style={{ ...row, color: '#5E6786' }}><span>ONE TRANSACTION</span><span>MIN OUT ≥ 25.00</span></div></div>);
export const VizPlan = () => (<div role="img" aria-label="Example bills with covered and short status" style={{ display: 'grid', gap: 9 }}>
  {[['Rent', 62, true], ['Data plan', 18, true], ['School fees', 100, false]].map(([n, w, ok]) => <div key={String(n)}><div style={row}><span>{String(n)}</span><Tag t={ok ? 'COVERED' : 'SHORT'} ok={!!ok} /></div><Bar w={Number(w)} c={ok ? BLU : '#B3261E'} /></div>)}</div>);
export const VizInvoice = () => (<div role="img" aria-label="Example invoice with QR code and verified status" style={{ display: 'grid', gridTemplateColumns: '1fr 84px', gap: 14, alignItems: 'center' }}>
  <div style={{ display: 'grid', gap: 6 }}><span style={{ color: '#5E6786' }}>REQUEST</span><b style={{ fontSize: 26, letterSpacing: '-.04em' }}>3.00 USDC</b><span><Tag t="VERIFIED" ok /></span></div>
  <svg viewBox="0 0 21 21" shapeRendering="crispEdges" style={{ width: 84, height: 84, border: `1.5px solid ${INK}`, padding: 4, background: '#fff', borderRadius: 4 }}>
    {[[0, 0], [14, 0], [0, 14]].map(([x, y]) => <g key={`${x}${y}`}><rect x={x} y={y} width="7" height="7" fill={INK} /><rect x={x + 1} y={y + 1} width="5" height="5" fill="#fff" /><rect x={x + 2} y={y + 2} width="3" height="3" fill={INK} /></g>)}
    {[[9, 1], [11, 3], [9, 5], [8, 8], [10, 9], [12, 8], [14, 10], [16, 9], [18, 11], [9, 11], [11, 13], [9, 15], [12, 16], [15, 14], [17, 16], [19, 14], [14, 18], [18, 19], [10, 19], [8, 17]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1.6" height="1.6" fill={INK} />)}</svg></div>);
export const VizEarn = () => (<svg viewBox="-8 0 296 110" preserveAspectRatio="none" role="img" aria-label="Example: deposit balance growing over time" style={{ width: "100%", height: 90 }}>
  {[0, 1, 2, 3].map(i => <line key={i} x1="0" x2="280" y1={20 + i * 26} y2={20 + i * 26} stroke="#DDD8CB" strokeDasharray="3 4" />)}
  <polyline points="0,92 50,86 100,76 150,64 200,46 280,22" fill="none" stroke={INK} strokeWidth="2.4" /><polygon points="0,92 50,86 100,76 150,64 200,46 280,22 280,98 0,98" fill={AMB} opacity=".35" />
  <circle cx="280" cy="22" r="5" fill={AMB} stroke={INK} strokeWidth="2" /></svg>);
export const VizActivity = () => (<div role="img" aria-label="Example status progression" style={{ display: 'grid', gap: 8 }}>
  {[['Submitted', true], ['Confirmed', true], ['Finalized', true]].map(([t], i) => <div key={String(t)} style={{ display: 'grid', gridTemplateColumns: '20px 1fr auto', gap: 10, alignItems: 'center' }}><span style={{ width: 16, height: 16, border: `1.5px solid ${INK}`, borderRadius: '50%', background: i === 2 ? AMB : '#fff' }} /><span>{String(t)}</span><span style={{ color: '#5E6786' }}>{['0s', '~1s', '~13s'][i]}</span></div>)}</div>);
