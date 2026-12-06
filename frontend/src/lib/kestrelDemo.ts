/**
 * Deterministic synthetic dataset for the Kestrel Field demo study (seed = 7).
 * Matches every KPI, chart series, well log, seismic inline, ES-MDA run,
 * solver step log, and infill development ranking in the PetroFlow AI specification.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface WellMeta {
  id: string;
  name: string;
  type: 'producer' | 'injector';
  x: number; // normalized 0..1 on grid
  y: number; // normalized 0..1 on grid
  eastingKm: number;
  northingKm: number;
  eurMmstb: number;
  eurErr: number;
  initialRate: number;
  waterCutPct: number;
  bhpPsi: number;
}

export const KESTREL_WELLS: WellMeta[] = [
  { id: 'P1', name: 'P1', type: 'producer', x: 0.44, y: 0.56, eastingKm: 2.15, northingKm: 1.62, eurMmstb: 14.2, eurErr: 1.8, initialRate: 11200, waterCutPct: 38, bhpPsi: 2380 },
  { id: 'P2', name: 'P2', type: 'producer', x: 0.62, y: 0.42, eastingKm: 2.82, northingKm: 2.14, eurMmstb: 11.8, eurErr: 1.7, initialRate: 9400, waterCutPct: 61, bhpPsi: 2290 },
  { id: 'P3', name: 'P3', type: 'producer', x: 0.50, y: 0.72, eastingKm: 2.52, northingKm: 1.04, eurMmstb: 9.1, eurErr: 2.1, initialRate: 7800, waterCutPct: 44, bhpPsi: 2410 },
  { id: 'P4', name: 'P4', type: 'producer', x: 0.48, y: 0.25, eastingKm: 2.28, northingKm: 2.68, eurMmstb: 6.4, eurErr: 1.4, initialRate: 6100, waterCutPct: 29, bhpPsi: 2510 },
  { id: 'I1', name: 'I1', type: 'injector', x: 0.21, y: 0.62, eastingKm: 1.05, northingKm: 1.42, eurMmstb: 0, eurErr: 0, initialRate: 14500, waterCutPct: 100, bhpPsi: 3820 },
  { id: 'I2', name: 'I2', type: 'injector', x: 0.74, y: 0.58, eastingKm: 3.64, northingKm: 1.36, eurMmstb: 0, eurErr: 0, initialRate: 13200, waterCutPct: 100, bhpPsi: 3910 },
  { id: 'I3', name: 'I3', type: 'injector', x: 0.72, y: 0.20, eastingKm: 3.08, northingKm: 2.98, eurMmstb: 0, eurErr: 0, initialRate: 12000, waterCutPct: 100, bhpPsi: 3740 },
];

export const KESTREL_ACTIVE_STUDIES = [
  { id: 'kestrel-demo', name: 'Waterflood redevelopment', field: 'Kestrel Field', status: 'Simulating', tone: 'done' as const, progress: 72 },
  { id: 'kestrel-infill', name: 'Infill well placement', field: 'Kestrel Field', status: 'Needs your input', tone: 'warn' as const, progress: 45 },
  { id: 'kestrel-hm', name: 'History match - Block C', field: 'Kestrel Field', status: 'Running 41/60', tone: 'run' as const, progress: 68 },
  { id: 'kestrel-co2', name: 'CO2 storage screening', field: 'Kestrel Field', status: 'Queued', tone: 'neutral' as const, progress: 5 },
  { id: 'kestrel-gl', name: 'Gas-lift optimisation', field: 'Kestrel Field', status: 'Completed', tone: 'done' as const, progress: 100 },
];

export const KESTREL_ACTIVITY_FEED = [
  { time: '06:12', text: 'Parsed 7 LAS logs and reconciled depth datum', tone: 'done' as const },
  { time: '06:40', text: 'Built corner-point grid 48x36x14 (24,192 cells)', tone: 'done' as const },
  { time: '07:05', text: 'Launched flow simulation: base case', tone: 'done' as const },
  { time: '07:31', text: 'Convergence warning near fault F2 - paused', tone: 'warn' as const },
  { time: '07:34', text: 'Waiting for your decision on fault transmissibility', tone: 'warn' as const },
];

export const KESTREL_READINESS = [
  { label: 'Wells & logs', pct: 92, tone: 'done' as const },
  { label: 'Seismic', pct: 88, tone: 'done' as const },
  { label: 'PVT / fluids', pct: 61, tone: 'warn' as const },
  { label: 'SCAL (rel. perm)', pct: 30, tone: 'fault' as const },
  { label: 'Production history', pct: 95, tone: 'done' as const },
];

export const KESTREL_INGESTED_FILES = [
  { badge: 'LAS', name: 'P1.las ... P7.las', meta: '7 wells | 2,310 m total', status: 'OK', tone: 'done' as const },
  { badge: 'SEGY', name: 'kestrel_full.segy', meta: '3.2 GB | PSDM | inline 100-512', status: 'OK', tone: 'done' as const },
  { badge: 'DATA', name: 'KESTREL.DATA', meta: 'Eclipse black-oil | 2 warnings', status: 'WARN', tone: 'warn' as const },
  { badge: 'PDF', name: 'PVT_report.pdf', meta: '3 tables extracted by OCR', status: 'CHECK', tone: 'warn' as const },
  { badge: 'CSV', name: 'prod_hist.csv', meta: '48 months | 7 wells | stb, Mscf, stb', status: 'OK', tone: 'done' as const },
  { badge: 'SCAL', name: 'SCAL / rel-perm', meta: 'not provided - using Corey defaults', status: 'ASSUMED', tone: 'neutral' as const },
];

export const KESTREL_QC_FINDINGS = [
  { title: 'Depth datum mismatch - 3 wells differ by 25 m (KB vs MSL)', badge: 'Needs review', tone: 'warn' as const },
  { title: 'P3: resistivity missing 2,000-2,050 m', badge: 'Needs review', tone: 'warn' as const },
  { title: 'Unit check: PHIE given as % in P5 - converted to v/v', badge: 'Auto-fixed', tone: 'done' as const },
  { title: 'Outlier: GR spike at 2,141 m (P2) clipped', badge: 'Auto-fixed', tone: 'done' as const },
  { title: 'Duplicate time stamps in prod_hist.csv - 2 rows merged', badge: 'Auto-fixed', tone: 'done' as const },
];

export const KESTREL_INTERP_PICKS = [
  { id: 'top', feature: 'Top Reservoir', method: '3D U-Net horizon tracker', picks: '412 x 640', confidence: 96, tone: 'done' as const, note: 'Tied to P1-P7 within +/-3 m' },
  { id: 'base', feature: 'Base Reservoir', method: 'Autotracker + well tops', picks: '412 x 640', confidence: 91, tone: 'done' as const, note: 'Weak amplitude SE corner - review' },
  { id: 'f1', feature: 'Fault F1', method: 'Fault probability cube', picks: '38 sticks', confidence: 88, tone: 'done' as const, note: 'Throw 55 m, strike NE-SW' },
  { id: 'f2', feature: 'Fault F2', method: 'Fault probability cube', picks: '22 sticks', confidence: 71, tone: 'warn' as const, note: 'Possible sub-seismic splay - asks user' },
  { id: 'owc', feature: 'OWC flat spot', method: 'Amplitude anomaly', picks: '-', confidence: 84, tone: 'warn' as const, note: 'Estimated OWC 2,250 m TVDSS' },
];

export const KESTREL_TOOL_REGISTRY = [
  { name: 'file_parser', desc: 'LAS / SEG-Y / Eclipse readers', status: 'ok' as const },
  { name: 'qc_units', desc: 'Rule engine + z-score outliers', status: 'ok' as const },
  { name: 'seismic_well_tie', desc: 'Ricker wavelet, cross-correlation', status: 'ok' as const },
  { name: 'grid_builder', desc: 'Pillar corner-point gridding', status: 'ok' as const },
  { name: 'geostat_props', desc: 'Seq. Gaussian simulation', status: 'ok' as const },
  { name: 'pvt_fit', desc: 'Peng-Robinson EOS / black-oil', status: 'ok' as const },
  { name: 'relperm', desc: 'Corey / LET curves', status: 'ok' as const },
  { name: 'flow_sim', desc: 'FV black-oil, Newton-Krylov', status: 'busy' as const },
  { name: 'history_match', desc: 'ES-MDA ensemble smoother', status: 'idle' as const },
  { name: 'economics', desc: 'DCF, price decks, CAPEX', status: 'idle' as const },
];

export const KESTREL_REASONING_TRACE = [
  { time: '07:31:02', kind: 'plan.update', text: "added step 'F2 sensitivity'" },
  { time: '07:31:04', kind: 'think', text: 'Newton fails at step 214, Sw>1 near F2' },
  { time: '07:31:05', kind: 'call', text: 'inspect_cells(i=31,j=18,k=6)' },
  { time: '07:31:06', kind: 'obs', text: 'TM(F2)=0.00 -> flash instability' },
  { time: '07:31:07', kind: 'think', text: 'seal factor 0.05 is typical for Kestrel' },
  { time: '07:31:08', kind: 'ask_user', text: 'fault transmissibility (3 options)' },
  { time: '07:31:08', kind: 'state', text: 'WAITING_FOR_USER' },
];

export const KESTREL_DEV_PLAN = [
  { rank: 1, well: 'C1', type: 'Producer', target: 'Dome crest, layers 2-5', initialRate: '4,200 stb/d', eur: 8.6, cost: 48, npvAdd: 62, risk: 'Low' as const, eKm: 1.95, nKm: 2.55 },
  { rank: 2, well: 'C2', type: 'Producer', target: 'East block, layers 3-6', initialRate: '3,500 stb/d', eur: 6.1, cost: 47, npvAdd: 38, risk: 'Mod' as const, eKm: 2.95, nKm: 0.92 },
  { rank: 3, well: 'I3', type: 'Injector', target: 'South flank', initialRate: '12,000 bwpd', eur: 0, cost: 32, npvAdd: 34, risk: 'Low' as const, eKm: 3.08, nKm: 2.98 },
  { rank: 4, well: 'C3', type: 'Producer', target: 'West flank', initialRate: '2,100 stb/d', eur: 3.4, cost: 45, npvAdd: 17, risk: 'High' as const, eKm: 1.42, nKm: 1.15 },
];

export function generateForecastSeries(scenario = 'Base waterflood v3', selectedWells: string[] = []) {
  const rand = mulberry32(7);
  const scenarioMult =
    scenario === 'Infill x2 + I3' ? 1.24 : scenario === 'Infill x3' ? 1.19 : scenario === 'Infill x2' ? 1.13 : 1.0;

  // Well scaling when filtering by subset of producers
  const prodWells = KESTREL_WELLS.filter((w) => w.type === 'producer');
  const activeProds =
    selectedWells.length === 0
      ? prodWells
      : prodWells.filter((w) => selectedWells.includes(w.id));
  const totalEur = prodWells.reduce((acc, w) => acc + w.eurMmstb, 0);
  const activeEur = activeProds.reduce((acc, w) => acc + w.eurMmstb, 0);
  const wellScale = activeProds.length === 0 ? 1 : activeEur / totalEur;

  const months: number[] = [];
  const historyPoints: [number, number][] = [];
  const p50: (number | null)[] = [];
  const p10: (number | null)[] = [];
  const p90: (number | null)[] = [];
  const cumOil: number[] = [];
  const waterCut: number[] = [];
  const gor: number[] = [];
  const pressure: number[] = [];

  let cum = 0;
  for (let m = 1; m <= 120; m++) {
    months.push(m);
    const baseRate = 38500 * Math.exp(-0.0175 * m) * wellScale;
    const rateForecast = m > 48 ? baseRate * (1 + (scenarioMult - 1) * Math.min(1, (m - 48) / 18)) : baseRate;
    const jitter = (rand() - 0.5) * 2600 * wellScale;
    if (m <= 48) {
      historyPoints.push([m, Math.max(2500, Math.round(baseRate + jitter))]);
      p50.push(m === 48 ? Math.round(baseRate) : null);
      p10.push(m === 48 ? Math.round(baseRate) : null);
      p90.push(m === 48 ? Math.round(baseRate) : null);
      cum += (baseRate * 30.4) / 1_000_000;
    } else {
      const spread = 0.08 + 0.16 * ((m - 48) / 72);
      p50.push(Math.round(rateForecast));
      p10.push(Math.round(rateForecast * (1 + spread)));
      p90.push(Math.round(rateForecast * (1 - spread)));
      cum += (rateForecast * 30.4) / 1_000_000;
    }
    cumOil.push(Number(cum.toFixed(2)));
    const wc = 88 / (1 + Math.exp(-0.072 * (m - 58))) + (rand() - 0.5) * 1.4;
    waterCut.push(Number(Math.max(1, Math.min(93, wc)).toFixed(1)));
    const gorVal = 610 + 4.1 * m + (rand() - 0.5) * 32;
    gor.push(Math.round(gorVal));
    const press = 2520 + 860 * Math.exp(-0.025 * m) + 75 * Math.sin(m / 11);
    pressure.push(Math.round(press));
  }

  const pvi: number[] = [];
  const rfBase: number[] = [];
  const rfNoInj: number[] = [];
  for (let i = 0; i <= 28; i++) {
    const x = Number((i * 0.05).toFixed(2));
    pvi.push(x);
    rfBase.push(Number((0.415 * (1 - Math.exp(-2.65 * x)) * (scenarioMult > 1 ? 1.07 : 1)).toFixed(3)));
    rfNoInj.push(Number((0.335 * (1 - Math.exp(-2.15 * x))).toFixed(3)));
  }

  return {
    months,
    historyPoints,
    p50,
    p10,
    p90,
    cumOil,
    waterCut,
    gor,
    pressure,
    pvi,
    rfBase,
    rfNoInj,
  };
}

export function generateWellLogData() {
  const rand = mulberry32(19);
  const depths: number[] = [];
  const gr: number[] = [];
  const rt: number[] = [];
  const phie: number[] = [];
  const synth: number[] = [];
  const facies: number[] = [];

  for (let d = 2000; d <= 2300; d += 3) {
    depths.push(d);
    const inSand1 = d >= 2035 && d <= 2115;
    const inSand2 = d >= 2165 && d <= 2235;
    const inSand3 = d >= 2255 && d <= 2285;
    const isSand = inSand1 || inSand2 || inSand3;
    const grVal = isSand ? 36 + rand() * 24 : 98 + rand() * 34;
    const rtVal = inSand1 ? 45 + rand() * 60 : inSand2 ? 25 + rand() * 45 : isSand ? 8 + rand() * 14 : 2.2 + rand() * 2.5;
    const phiVal = isSand ? 0.19 + rand() * 0.08 : 0.04 + rand() * 0.05;
    const wave = Math.sin((d - 2000) * 0.11) * Math.exp(-Math.pow((d - 2145) / 140, 2)) * 0.8 + (isSand ? 0.35 : -0.25) * Math.cos(d * 0.16);
    gr.push(Number(grVal.toFixed(1)));
    rt.push(Number(rtVal.toFixed(2)));
    phie.push(Number(phiVal.toFixed(3)));
    synth.push(Number(wave.toFixed(3)));
    facies.push(inSand1 || inSand2 ? 1 : inSand3 ? 2 : 0);
  }
  return { depths, gr, rt, phie, synth, facies };
}

export function generateSolverTelemetry(resumed: boolean) {
  const rand = mulberry32(42);
  const maxStep = resumed ? 268 : 214;
  const steps: number[] = [];
  const newtonIters: number[] = [];
  const dtDays: number[] = [];
  const massBalance: number[] = [];
  for (let s = 1; s <= maxStep; s++) {
    steps.push(s);
    const spike = s === 214 && !resumed ? 11 : s > 214 ? 3 + Math.floor(rand() * 3) : 2 + Math.floor(rand() * 4 + (s > 195 ? 2 : 0));
    newtonIters.push(spike);
    const dt = s === 214 && !resumed ? 0.01 : s > 214 ? 4.2 + rand() * 2.8 : Math.max(0.4, 5.5 - (s > 195 ? (s - 195) * 0.24 : 0) + (rand() - 0.5) * 1.6);
    dtDays.push(Number(dt.toFixed(2)));
    const mb = s === 214 && !resumed ? 1.8e-4 : Number((4e-7 + rand() * 6e-6).toExponential(2));
    massBalance.push(mb);
  }
  return { steps, newtonIters, dtDays, massBalance };
}

export function generateHistoryMatchData() {
  const rand = mulberry32(77);
  const months = Array.from({ length: 48 }, (_, i) => i + 1);
  const buildEnsemble = (base: number, decay: number, noise: number) => {
    const obs: [number, number][] = [];
    const lines: number[][] = Array.from({ length: 14 }, () => []);
    const mean: number[] = [];
    for (let i = 0; i < months.length; i++) {
      const m = months[i]!;
      const trueVal = base * Math.exp(-decay * m);
      obs.push([m, Math.round(trueVal + (rand() - 0.5) * noise)]);
      let sum = 0;
      for (let e = 0; e < 14; e++) {
        const spread = (e - 6.5) * 0.014;
        const v = Math.round(trueVal * (1 + spread + (rand() - 0.5) * 0.025));
        lines[e]!.push(v);
        sum += v;
      }
      mean.push(Math.round(sum / 14));
    }
    return { obs, lines, mean };
  };

  const wells = [
    { id: 'P1', title: 'P1 oil rate', ...buildEnsemble(36800, 0.017, 1900) },
    { id: 'P2', title: 'P2 water cut', ...buildEnsemble(36200, 0.0175, 2200) },
    { id: 'P3', title: 'P3 BHP', ...buildEnsemble(37200, 0.0172, 1800) },
    { id: 'Field', title: 'Field pressure', ...buildEnsemble(36500, 0.017, 1600) },
  ];

  const objIters = [0, 1, 2, 3, 4, 5, 6];
  const objPhi = [1820, 1040, 620, 412, 312, 268, 245];

  const crossPlot: [number, number][] = [];
  for (let i = 0; i < 48; i++) {
    const x = Number((2.2 + i * 0.36).toFixed(2));
    const y = Number((x + (rand() - 0.5) * 1.4).toFixed(2));
    crossPlot.push([x, y]);
  }

  const makeHist = (muPrior: number, sdPrior: number, muPost: number, sdPost: number, bins: number[]) => ({
    bins: bins.map((b) => String(b)),
    prior: bins.map((b) => Number((Math.exp(-0.5 * Math.pow((b - muPrior) / sdPrior, 2)) * 1.1).toFixed(2))),
    posterior: bins.map((b) => Number((Math.exp(-0.5 * Math.pow((b - muPost) / sdPost, 2)) * 2.4).toFixed(2))),
  });

  const posteriors = [
    { title: 'Perm multiplier Kx', ...makeHist(1.4, 0.65, 1.35, 0.19, [0.2, 0.5, 0.8, 1.0, 1.2, 1.35, 1.5, 1.7, 2.0, 2.4, 2.8]) },
    { title: 'Aquifer strength (x)', ...makeHist(1.0, 0.72, 0.85, 0.22, [-0.4, 0, 0.3, 0.6, 0.85, 1.1, 1.4, 1.8, 2.2, 2.6]) },
    { title: 'Fault F2 trans. mult.', ...makeHist(0.18, 0.11, 0.06, 0.032, [0.0, 0.03, 0.06, 0.09, 0.13, 0.18, 0.24, 0.30, 0.36]) },
    { title: 'Krw end-point', ...makeHist(0.42, 0.18, 0.31, 0.065, [0.05, 0.15, 0.22, 0.28, 0.31, 0.36, 0.44, 0.54, 0.66]) },
  ];

  const tornado = [
    { label: 'Oil price', low: -94, high: 86 },
    { label: 'Kx multiplier', low: -59, high: 51 },
    { label: 'Aquifer', low: -30, high: 34 },
    { label: 'Fault F2 TM', low: -24, high: 21 },
    { label: 'Krw end-point', low: -17, high: 17 },
    { label: 'CAPEX', low: -12, high: 13 },
    { label: 'Skin', low: -5, high: 5 },
  ];

  return { wells, objIters, objPhi, crossPlot, posteriors, tornado };
}
