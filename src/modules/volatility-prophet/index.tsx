import { useEffect, useMemo, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { PatternAnalyzer } from './utils/patternAnalyzer';
import { MARKETS, type Market, type Tick, type Prediction } from './types/deriv';
import type { AdaptiveReport } from './utils/adaptiveEngine';
import { buildRadarState, type MarketScore, type MarketRadarEntry } from './utils/radarEngine';
import { ManipulationTracker } from './utils/manipulationTracker';
import { analyzeHybridMarket } from '@/services/hybrid-prediction-engine';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';

const PANEL = 'border border-solid border-[var(--general-section-1)] rounded-xl p-4';
const symbols = MARKETS;
const decimalsFor = (pip: number) => Number.isInteger(pip) && pip >= 0 && pip <= 8 ? pip : Math.max(0, Math.min(8, Math.round(Math.log10(1 / pip))));
const lastDigit = (quote: number, decimals: number) => {
 const fixed = quote.toFixed(decimals);
 const digit = Number(fixed.replace('.', '').slice(-1));
 return Number.isFinite(digit) ? digit : 0;
};

const VolatilityProphet = () => {
 const { connectionStatus } = useApiBase();
 const [selected, setSelected] = useState<Market>(symbols[0]);
 const [connected, setConnected] = useState(false);
 const [ticks, setTicks] = useState<Tick[]>([]);
 const [predictions, setPredictions] = useState<Prediction[]>([]);
 const [report, setReport] = useState<AdaptiveReport | null>(null);
 const [marketStatus, setMarketStatus] = useState<Record<string, number>>({});
 const [radarEntries, setRadarEntries] = useState<MarketRadarEntry[]>([]);
 const radarHistory = useRef(new Map<string, Array<{ type: string; confidence: number }>>());
 const [historyReady, setHistoryReady] = useState(false);
 const analyzers = useRef(new Map<string, PatternAnalyzer>());
 const tickBuffers = useRef(new Map<string, Tick[]>());
 const selectedRef = useRef(selected.symbol);
 useEffect(() => { selectedRef.current = selected.symbol; const instance = analyzers.current.get(selected.symbol); const cached = tickBuffers.current.get(selected.symbol) || []; setTicks(cached.slice(-120)); if (instance) { setPredictions(instance.analyzePredictions()); setReport(instance.getAdaptiveReport()); } }, [selected.symbol]);
 const manipulation = useMemo(() => new ManipulationTracker(), [selected.symbol]);
 const manipulationReport = useMemo(() => manipulation.analyze(ticks.map(t => t.lastDigit)), [manipulation, ticks]);

 useEffect(() => {
  if (connectionStatus !== CONNECTION_STATUS.OPENED || !api_base.api) {
   setConnected(false);
   setHistoryReady(false);
   return;
  }
  const api = api_base.api;
  let active = true;
  setConnected(true);
  setHistoryReady(false);
  const subscription = api.onMessage?.()?.subscribe(({ data }: any) => {
   if (!active || data?.msg_type !== 'tick' || !data.tick?.symbol) return;
   const symbol = String(data.tick.symbol);
   const market = symbols.find(item => item.symbol === symbol);
   if (!market) return;
   const quote = Number(data.tick.quote);
   if (!Number.isFinite(quote)) return;
   const pip = Number(data.tick.pip_size) || 0.01;
   const tick: Tick = { epoch: Number(data.tick.epoch) || Math.floor(Date.now()/1000), quote, lastDigit: lastDigit(quote, decimalsFor(pip)), symbol, pipSize: pip };
   const instance = analyzers.current.get(symbol) || new PatternAnalyzer();
   analyzers.current.set(symbol, instance);
   instance.addTick(tick);
   setMarketStatus(current => ({...current, [symbol]: (current[symbol] || 0) + 1}));
   const cache = tickBuffers.current.get(symbol) || []; cache.push(tick); if (cache.length > 240) cache.shift(); tickBuffers.current.set(symbol, cache);
   if (symbol === selectedRef.current) {
    setTicks(current => [...current.slice(-119), tick]);
    setPredictions(instance.analyzePredictions());
    setReport(instance.getAdaptiveReport());
   }
  });
  const ids: string[] = [];
  Promise.all(symbols.map(async market => {
   try {
    const response: any = await doUntilDone(() => api.send({ ticks_history: market.symbol, count: 240, end: 'latest', style: 'ticks', subscribe: 1 }), [], api_base);
    const id = response?.subscription?.id || response?.data?.subscription?.id;
    if (!active) { if (id) { try { api.send({ forget: String(id) }); } catch (error) { console.warn('[Volatility Prophet] Late subscription cleanup:', error); } } return; }
    const prices = response?.history?.prices || response?.data?.history?.prices || [];
    const times = response?.history?.times || response?.data?.history?.times || [];
    const pip = Number(response?.pip_size || response?.data?.pip_size) || 0.01;
    // Merge history with ticks that may have arrived while the history request
    // was in flight. Replacing the live analyzer here would silently discard
    // those newer observations and make the dashboard appear stale.
    const historyTicks: Tick[] = prices.map((price: number, index: number) => ({
     epoch: Number(times[index]) || 0,
     quote: Number(price),
     lastDigit: lastDigit(Number(price), decimalsFor(pip)),
     symbol: market.symbol,
     pipSize: pip,
    })).filter((tick: Tick) => Number.isFinite(tick.quote) && tick.epoch > 0);
    const liveTicks = tickBuffers.current.get(market.symbol) || [];
    // Epochs have one-second precision on Deriv; several legitimate ticks can
    // share an epoch. Merge the two sources as multisets keyed by epoch+quote,
    // retaining the greater occurrence count so overlap is removed without
    // collapsing distinct same-second observations.
    const tickKey = (tick: Tick) => `${tick.epoch}:${tick.quote}`;
    const historyCounts = new Map<string, number>();
    historyTicks.forEach(tick => {
     const key = tickKey(tick);
     historyCounts.set(key, (historyCounts.get(key) || 0) + 1);
    });
    const liveCounts = new Map<string, number>();
    const mergedTicks = [...historyTicks];
    liveTicks.forEach(tick => {
     const key = tickKey(tick);
     const count = (liveCounts.get(key) || 0) + 1;
     liveCounts.set(key, count);
     if (count > (historyCounts.get(key) || 0)) mergedTicks.push(tick);
    });
    mergedTicks.sort((a, b) => a.epoch - b.epoch);
    const retainedTicks = mergedTicks.slice(-240);
    const instance = new PatternAnalyzer();
    retainedTicks.forEach(tick => instance.addTick(tick));
    analyzers.current.set(market.symbol, instance);
    if (id) ids.push(String(id));
    tickBuffers.current.set(market.symbol, retainedTicks);
    if (market.symbol === selectedRef.current) {
     setTicks(retainedTicks.slice(-120));
     setPredictions(instance.analyzePredictions());
     setReport(instance.getAdaptiveReport());
    }
   } catch (error) { console.warn('[Volatility Prophet] History subscription failed:', market.symbol, error); }
  })).finally(() => { if (active) setHistoryReady(true); });
  return () => {
   active = false;
   subscription?.unsubscribe?.();
   ids.forEach(id => { try { api.send({ forget: id }); } catch (error) { console.warn('[Volatility Prophet] Subscription cleanup:', error); } });
   analyzers.current.clear(); tickBuffers.current.clear();
  };
 }, [connectionStatus]);

 useEffect(() => {
  if (connectionStatus !== CONNECTION_STATUS.OPENED) {
   setRadarEntries([]);
   radarHistory.current.clear();
   return;
  }
  const interval = window.setInterval(() => {
   const scores: MarketScore[] = symbols.map(market => {
    const analyzer = analyzers.current.get(market.symbol) || new PatternAnalyzer();
    const buffer = analyzer.getBuffer();
    const predictions = analyzer.analyzePredictions();
    const bestPrediction = predictions[0] || null;
    const history = radarHistory.current.get(market.symbol) || [];
    history.push({ type: bestPrediction?.type || 'NONE', confidence: bestPrediction?.confidence || 0 });
    while (history.length > 10) history.shift();
    radarHistory.current.set(market.symbol, history);
    let sameTypeStreak = 0;
    const lastType = history[history.length - 1]?.type;
    if (lastType && lastType !== 'NONE') {
     for (let index = history.length - 1; index >= 0; index--) {
      if (history[index].type === lastType) sameTypeStreak++;
      else break;
     }
    }
    const confidenceWindow = history.slice(history.length - sameTypeStreak).map(item => item.confidence);
    const average = confidenceWindow.length ? confidenceWindow.reduce((sum, value) => sum + value, 0) / confidenceWindow.length : 0;
    const deviation = confidenceWindow.length > 1
     ? Math.sqrt(confidenceWindow.reduce((sum, value) => sum + (value - average) ** 2, 0) / confidenceWindow.length)
     : 0;
    const meanX = (confidenceWindow.length - 1) / 2;
    const slopeNumerator = confidenceWindow.reduce((sum, value, index) => sum + (index - meanX) * (value - average), 0);
    const slopeDenominator = confidenceWindow.reduce((sum, _, index) => sum + (index - meanX) ** 2, 0);
    const confidenceSlope = slopeDenominator ? slopeNumerator / slopeDenominator : 0;
    const lastConfidence = confidenceWindow[confidenceWindow.length - 1] || 0;
    const stability = {
     sameTypeStreak,
     confidenceStdDev: deviation,
     confidenceSlope,
     avgConfidence: average,
     samples: confidenceWindow.length,
     isStableRising: sameTypeStreak >= 5 && confidenceWindow.length >= 6 &&
      deviation <= 3.5 && confidenceSlope >= 0.2 &&
      lastConfidence >= Math.max(...confidenceWindow) &&
      lastConfidence >= average + 0.5,
    };
    const adaptive = analyzer.getAdaptiveReport();
    const manipulation = new ManipulationTracker().analyze(buffer);
    const ticks = tickBuffers.current.get(market.symbol) || [];
    return {
     market,
     bestConfidence: bestPrediction?.confidence || 0,
     bestPrediction,
     digitsCollected: buffer.length,
     stability,
     quotes: ticks.slice(-120).map(tick => tick.quote),
     lastTickAt: ticks.length ? ticks[ticks.length - 1].epoch * 1000 : 0,
     isClean: manipulation.level === 'normal',
     adaptive,
    };
   });
   setRadarEntries(buildRadarState(scores).entries);
  }, 1000);
  return () => window.clearInterval(interval);
 }, [connectionStatus]);

 const frequency = useMemo(() => {
  const map = new Map<number,number>();
  for(let digit=0;digit<10;digit++) map.set(digit, ticks.filter(t=>t.lastDigit===digit).length);
  return map;
 }, [ticks]);
 const maxFrequency = Math.max(1,...Array.from(frequency.values()));
 const totalTicks = Object.values(marketStatus).reduce((sum,n)=>sum+n,0);
 const strongest = predictions.slice().sort((a,b)=>b.confidence-a.confidence)[0];
 const hybridAnalysis = useMemo(() => analyzeHybridMarket(selected.symbol, ticks.map(t => t.quote)), [selected.symbol, ticks]);
 const speakRecommendation = () => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !strongest) return;
  const contract = strongest.type === 'OVER' || strongest.type === 'UNDER' ? `${strongest.type} ${strongest.digit ?? 5}` : strongest.type;
  const utterance = new SpeechSynthesisUtterance(`${selected.name}. ${contract}.`);
  const voices = window.speechSynthesis.getVoices().filter(voice => voice.lang.toLowerCase().startsWith('en'));
  const female = voices.find(voice => /female|samantha|victoria|karen|moira|tessa|fiona|serena|zira|hazel|susan|allison|ava|joanna|kendra|salli|nicole|amy|emma|libby|sonia|aria|jenny/i.test(voice.name));
  if (female) utterance.voice = female;
  utterance.lang = 'en-US';
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
 };

 return <div className='volatility-prophet-module' style={{padding:'20px',color:'var(--text-general)',background:'var(--general-main-1)',minHeight:'70vh'}}>
  <div className={PANEL} style={{background:'var(--general-section-1)',marginBottom:16}}>
   <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',justifyContent:'space-between'}}>
    <div><div style={{display:'flex',alignItems:'center',gap:10}}><span aria-hidden='true' style={{fontSize:26}}>〰</span><h2 style={{fontSize:24,fontWeight:700}}>Volatility Prophet Analysis</h2></div><p style={{opacity:.75,marginTop:5}}>Adaptive digit intelligence · live Deriv market analysis · pattern and regime monitoring</p></div>
    <div style={{display:'flex',alignItems:'center',gap:8}}><span style={{width:9,height:9,borderRadius:20,background:connected?'#16a34a':'#dc2626'}}/><strong>{connected?'DERIV CONNECTED':'WAITING FOR DERIV'}</strong></div>
   </div>
  </div>
  <div className={PANEL} style={{marginBottom:16}}>
   <label htmlFor='vp-market' style={{display:'block',fontWeight:600,marginBottom:8}}>Analysis market</label>
   <select id='vp-market' value={selected.symbol} onChange={e=>setSelected(symbols.find(m=>m.symbol===e.target.value)||symbols[0])} style={{background:'var(--general-section-1)',color:'var(--text-general)',border:'1px solid var(--general-section-2)',padding:'10px 12px',borderRadius:8,minWidth:260,maxWidth:'100%'}}>
    {symbols.map(m=><option key={m.symbol} value={m.symbol}>{m.name}</option>)}
   </select>
   <span style={{marginLeft:12,opacity:.7}}>{historyReady?'History loaded':'Loading market history'} · {totalTicks.toLocaleString()} live ticks received across markets</span>
  </div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:12,marginBottom:16}}>
   <div className={PANEL}><span aria-hidden='true' style={{fontSize:20}}>◉</span><div style={{fontSize:13,opacity:.7,marginTop:8}}>Live ticks</div><strong style={{fontSize:25}}>{ticks.length}</strong></div>
   <div className={PANEL}><span aria-hidden='true' style={{fontSize:20}}>⌁</span><div style={{fontSize:13,opacity:.7,marginTop:8}}>Adaptive regime</div><strong style={{fontSize:20,textTransform:'capitalize'}}>{report?.regime||'Warming up'}</strong></div>
   <div className={PANEL}><span aria-hidden='true' style={{fontSize:20}}>▥</span><div style={{fontSize:13,opacity:.7,marginTop:8}}>Entropy</div><strong style={{fontSize:25}}>{report?report.entropy.toFixed(3):'—'}</strong></div>
   <div className={PANEL}><span aria-hidden='true' style={{fontSize:20}}>◈</span><div style={{fontSize:13,opacity:.7,marginTop:8}}>Adaptive confidence</div><strong style={{fontSize:25}}>{report?report.adaptiveConfidence.toFixed(0)+'%':'—'}</strong></div>
  </div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))',gap:16}}>
   <section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:14}}>Digit frequency heatmap</h3><div style={{display:'grid',gridTemplateColumns:'repeat(5,minmax(0,1fr))',gap:8}}>{Array.from({length:10},(_,d)=>{const count=frequency.get(d)||0;return <div key={d} style={{textAlign:'center',padding:'14px 4px',borderRadius:8,background:'var(--general-section-1)',border:'1px solid var(--general-section-2)'}}><strong style={{fontSize:20}}>{d}</strong><div style={{fontSize:12,marginTop:5}}>{count}</div><div style={{height:4,borderRadius:4,background:'#16a34a',width:(count/maxFrequency*100)+'%',margin:'7px auto 0'}}/></div>})}</div><p style={{fontSize:12,opacity:.65,marginTop:10}}>Observed counts only; deviations are not proof of a future edge.</p></section>
   <section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:12}}>Recent tick stream</h3><div style={{display:'flex',flexWrap:'wrap',gap:6}}>{ticks.slice(-40).reverse().map((tick,i)=><span key={tick.epoch+'-'+i} style={{padding:'7px 9px',borderRadius:7,background:'var(--general-section-1)',fontWeight:700}}>{tick.lastDigit}</span>)}</div><p style={{fontSize:12,opacity:.65,marginTop:12}}>Latest quote: {(ticks.length ? ticks[ticks.length - 1].quote : 'Waiting for ticks')}</p></section>
   <section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:12}}>Adaptive regime report</h3>{report?<><div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:12}}><b>{report.stance.toUpperCase()}</b><span>Stress {report.distributionStress.toFixed(1)}</span><span>Drift {report.driftIndex.toFixed(1)}</span></div><p>Window: {report.windowSize} ticks · Age: {report.regimeAgeSec}s · Chi-square: {report.chiSquare.toFixed(2)}</p><ul style={{paddingLeft:18,marginTop:10}}>{report.notes.slice(0,5).map((note,i)=><li key={i} style={{marginBottom:5}}>{note}</li>)}</ul></>:<p>Collecting a sufficient sample for adaptive analysis.</p>}</section>
   <section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:12}}>Market integrity / manipulation watch</h3><div style={{fontSize:20,fontWeight:700,textTransform:'uppercase'}}>{manipulationReport?.level || 'warming'}</div><p style={{marginTop:8}}>Anomaly score: {manipulationReport?.score?.toFixed?.(1) ?? '—'} · {manipulationReport?.signals?.length ?? 0} observations</p><ul style={{paddingLeft:18,marginTop:10}}>{(manipulationReport?.signals || []).slice(0,4).map((signal:any,i:number)=><li key={i} style={{marginBottom:5}}>{signal.description || signal.message || String(signal)}</li>)}</ul><p style={{fontSize:12,opacity:.65,marginTop:8}}>Anomaly detection is diagnostic and does not establish market manipulation.</p></section>
   <section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:12}}>Hybrid Engine context</h3><div style={{fontSize:20,fontWeight:700}}>{hybridAnalysis.status}</div><p style={{marginTop:8}}>Direction: {hybridAnalysis.direction} · Adaptive volatility: {hybridAnalysis.adaptive.regime} · Advisory score: {hybridAnalysis.advisoryScore}</p><p style={{fontSize:12,opacity:.7,marginTop:8}}>This is the shared Hybrid Prediction Engine analysis layer. No model approval or execution permission is inferred from this display.</p><ul style={{paddingLeft:18,marginTop:8}}>{hybridAnalysis.reasons.slice(0,3).map((reason,i)=><li key={i}>{reason}</li>)}</ul></section><section className={PANEL}><h3 style={{fontSize:18,fontWeight:700,marginBottom:12}}>Pattern analysis</h3>{strongest?<><div style={{fontSize:22,fontWeight:700}}>{strongest.type}</div><div style={{marginTop:6}}>Model estimate: {strongest.confidence.toFixed(1)}%</div><p style={{opacity:.7,marginTop:8}}>{strongest.strategy}</p><p style={{fontSize:12,marginTop:10}}>Exploratory analysis only. This is not a Hybrid Engine-approved signal and cannot authorize automated purchases.</p></>:<p>Waiting for enough live observations to calculate patterns.</p>}{predictions.slice(0,5).map((p,i)=><div key={p.type+i} style={{display:'flex',justifyContent:'space-between',padding:'8px 0',borderTop:'1px solid var(--general-section-2)'}}><span>{p.type} · {p.timeframe}</span><b>{p.confidence.toFixed(1)}%</b></div>)}{strongest && <button type='button' onClick={speakRecommendation} style={{marginTop:12,padding:'9px 12px',borderRadius:8,background:'#b7f34b',color:'#10170b',fontWeight:700}}>Speak recommendation (English)</button>}</section>
  </div>
  <section className={PANEL} style={{marginTop:16}}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:12}}>
    <div><h3 style={{fontSize:18,fontWeight:700}}>13-market opportunity radar</h3><p style={{fontSize:12,opacity:.7,marginTop:4}}>Live comparative ranking from the shared Deriv feed · research-only</p></div>
    <strong>{radarEntries.length ? 'SCANNING ALL MARKETS' : 'COLLECTING MARKET DATA'}</strong>
   </div>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:10}}>
    {radarEntries.map(entry => <button type='button' key={entry.symbol} onClick={() => setSelected(symbols.find(m => m.symbol === entry.symbol) || symbols[0])} style={{textAlign:'left',padding:12,borderRadius:9,border:'1px solid var(--general-section-2)',background:entry.symbol === selected.symbol ? 'var(--general-section-2)' : 'var(--general-section-1)',color:'var(--text-general)'}}>
     <div style={{display:'flex',justifyContent:'space-between',gap:8}}><b>#{entry.rank} {entry.name}</b><b>{entry.strength}/100</b></div>
     <div style={{fontSize:12,opacity:.75,marginTop:6}}>{entry.signalType || 'No pattern estimate'} · {entry.direction} · {entry.trend}</div>
     <div style={{display:'flex',justifyContent:'space-between',gap:8,fontSize:12,marginTop:8}}><span>{entry.digits} observations</span><span>{entry.rsi === null ? 'RSI warming' : 'RSI '+entry.rsi.toFixed(1)}</span></div>
     <div style={{height:5,background:'var(--general-section-2)',borderRadius:9,overflow:'hidden',marginTop:9}}><div style={{height:'100%',width:entry.strength+'%',background:'#9bdc28'}}/></div>
    </button>)}
   </div>
   <p style={{fontSize:12,opacity:.65,marginTop:10}}>Radar strength is a comparative research score, not a win probability or Hybrid Engine approval. No entry here authorizes a trade.</p>
  </section>
  <div className={PANEL} style={{marginTop:16,display:'flex',gap:10,alignItems:'flex-start'}}><span aria-hidden='true' style={{fontSize:20}}>⚠</span><p style={{fontSize:13,opacity:.8}}>Volatility Prophet provides statistical analysis, not guaranteed forecasts. All observations are routed as research evidence only; validated automated signals remain under the Hybrid Prediction Engine's existing approval rules.</p></div>
 </div>;
};
export default VolatilityProphet;
