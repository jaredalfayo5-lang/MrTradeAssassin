import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { api_base } from '@/external/bot-skeleton';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { useApiBase } from '@/hooks/useApiBase';
import './manual-trader.scss';

type Market = { symbol: string; display_name: string };
type Quote = { id: string; ask_price: number; payout?: number; spot?: number; longcode?: string };
type Position = { contract_id: number; contract_type?: string; underlying?: string; buy_price?: number; bid_price?: number; profit?: number; currency?: string; is_sold?: number | boolean; is_valid_to_sell?: number | boolean; longcode?: string };
type Activity = { id: string; title: string; detail: string; time: number; kind: string };
const CONTRACTS = [{value:'CALL',label:'Rise'},{value:'PUT',label:'Fall'},{value:'DIGITOVER',label:'Digits · Over'},{value:'DIGITUNDER',label:'Digits · Under'},{value:'DIGITMATCH',label:'Digits · Matches'},{value:'DIGITDIFF',label:'Digits · Differs'},{value:'HIGHER',label:'Higher'},{value:'LOWER',label:'Lower'},{value:'ONETOUCH',label:'Touch'},{value:'NOTOUCH',label:'No Touch'}];
const UNITS = [{value:'t',label:'Ticks'},{value:'s',label:'Seconds'},{value:'m',label:'Minutes'},{value:'h',label:'Hours'},{value:'d',label:'Days'}];
const n = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;

const ManualTrader = () => {
    const { connectionStatus, isAuthorized, authData } = useApiBase();
    const [markets,setMarkets] = useState<Market[]>([]);
    const [symbol,setSymbol] = useState('1HZ100V');
    const [contractType,setContractType] = useState('CALL');
    const [duration,setDuration] = useState(5);
    const [durationUnit,setDurationUnit] = useState('t');
    const [amount,setAmount] = useState('1');
    
    const [barrier,setBarrier] = useState('3');
    const [quote,setQuote] = useState<Quote|null>(null);
    const [quoteBusy,setQuoteBusy] = useState(false);
    const [buyBusy,setBuyBusy] = useState(false);
    const [sellBusy,setSellBusy] = useState<number|null>(null);
    const [positions,setPositions] = useState<Position[]>([]);
    const [price,setPrice] = useState<number|null>(null);
    const [ticks,setTicks] = useState<number[]>([]);
    const [activity,setActivity] = useState<Activity[]>([]);
    const [error,setError] = useState('');
    const [status,setStatus] = useState('Connect your Deriv account to load markets.');
    const tickId = useRef<string|null>(null);
    const connected = connectionStatus === CONNECTION_STATUS.OPENED && !!api_base.api && isAuthorized;
    const currency = authData?.currency || 'USD';
    const market = markets.find(item => item.symbol === symbol);
    const digitContract = contractType.indexOf('DIGIT') === 0;
    const contractLabel = CONTRACTS.find(item => item.value === contractType)?.label || contractType;
    const addActivity = useCallback((title:string,detail:string,kind='info') => setActivity(old => [{id:String(Date.now()),title,detail,kind,time:Date.now()},...old].slice(0,25)),[]);

    const loadMarkets = useCallback(async () => {
        if (!api_base.api || !connected) return;
        try {
            const r:any = await doUntilDone(() => api_base.api!.send({active_symbols:'brief'}),[],api_base);
            if (r?.error) throw new Error(r.error.message);
            const list:Market[] = (r?.active_symbols || []).map((x:any)=>({symbol:String(x.underlying_symbol || x.symbol || ''),display_name:String(x.underlying_symbol_name || x.display_name || x.symbol || '')})).filter((x:Market)=>x.symbol);
            list.sort((a,b)=>a.symbol==='1HZ100V'?-1:b.symbol==='1HZ100V'?1:a.display_name.localeCompare(b.display_name));
            setMarkets(list);
            if (list.length) setSymbol(current => list.some(x=>x.symbol===current) ? current : list[0].symbol);
            setStatus('Loaded '+list.length+' active markets.');
        } catch(e) { setError(e instanceof Error?e.message:'Unable to load markets.'); }
    },[connected]);

    const loadPositions = useCallback(async () => {
        if (!api_base.api || !connected) return;
        try {
            const r:any = await doUntilDone(() => api_base.api!.send({portfolio:1}),[],api_base);
            if (r?.error) throw new Error(r.error.message);
            setPositions((r?.portfolio?.contracts || []).map((x:any)=>({...x,contract_id:Number(x.contract_id),underlying:x.underlying || x.symbol})));
        } catch(e) { setError(e instanceof Error?e.message:'Unable to load positions.'); }
    },[connected]);

    useEffect(()=>{ if(connected){void loadMarkets();void loadPositions();} else {setQuote(null);setStatus('Waiting for the shared Deriv account connection.');} },[connected,loadMarkets,loadPositions]);

    useEffect(()=>{
        if(!connected || !api_base.api || !symbol) return;
        const api=api_base.api;
        let active=true;
        if(tickId.current){api.send({forget:tickId.current});tickId.current=null;}
        setTicks([]);setPrice(null);
        const sub=api.onMessage().subscribe((message:any)=>{
            const data=message?.data || message;
            if(data?.msg_type==='tick' && data?.tick?.symbol===symbol){
                const p=n(data.tick.quote);
                if(p>0){setPrice(p);setTicks(old=>[...old.slice(-59),p]);}
            }
            if(data?.msg_type==='proposal_open_contract' && data?.proposal_open_contract){
                const c=data.proposal_open_contract;
                setPositions(old=>old.map(p=>p.contract_id===Number(c.contract_id)?{...p,...c}:p).filter(p=>!p.is_sold));
            }
        });
        const start=async()=>{
            try{
                const h:any=await doUntilDone(()=>api.send({ticks_history:symbol,count:60,end:'latest',style:'ticks'}),[],api_base);
                if(!active)return;
                if(h?.error)throw new Error(h.error.message);
                const history=(h?.history?.prices || []).map(n).filter((x:number)=>x>0);
                setTicks(history.slice(-60));if(history.length)setPrice(history[history.length-1]);
                const s:any=await doUntilDone(()=>api.send({ticks:symbol,subscribe:1}),[],api_base);
                if(!active){if(s?.subscription?.id)api.send({forget:s.subscription.id});return;}
                tickId.current=s?.subscription?.id || null;
            }catch(e){if(active)setError((e as any)?.error?.message || (e as any)?.message || 'Live tick feed failed.');}
        };
        void start();
        return ()=>{active=false;sub.unsubscribe();if(tickId.current){api.send({forget:tickId.current});tickId.current=null;}};
    },[connected,symbol]);

    const getQuote = useCallback(async()=>{
        if(!connected || !api_base.api){setError('Connect and authorize your Deriv account first.');return;}
        const value=Number(amount);
        if(!Number.isFinite(value)||value<=0||!Number.isInteger(duration)||duration<1){setError('Enter a valid amount and whole-number duration.');return;}
        setQuoteBusy(true);setQuote(null);setError('');
        try{
            const req:any={proposal:1,amount:value,basis:'stake',contract_type:contractType,currency,duration,duration_unit:durationUnit,underlying_symbol:symbol};
            if(digitContract || ['HIGHER','LOWER','ONETOUCH','NOTOUCH'].includes(contractType)){if(!barrier.trim()||!Number.isFinite(Number(barrier)))throw new Error('Enter a valid barrier.');req.barrier=barrier.trim();}
            const r:any=await doUntilDone(()=>api_base.api!.send(req),[],api_base);
            if(r?.error)throw new Error(r.error.message);
            if(!r?.proposal?.id)throw new Error('No proposal returned. This contract may not be available for this market.');
            if(!Number.isFinite(Number(r.proposal.ask_price)) || Number(r.proposal.ask_price)<=0)throw new Error('Deriv returned an invalid purchase price.');
            setQuote({id:String(r.proposal.id),ask_price:n(r.proposal.ask_price),payout:n(r.proposal.payout),spot:n(r.proposal.spot),longcode:r.proposal.longcode});
            setStatus('Quote received. Review the contract details before buying.');
        }catch(e){setError((e as any)?.error?.message || (e as any)?.message || (e as any)?.error?.code || 'Quote request failed.');}
        finally{setQuoteBusy(false);}
    },[connected,amount,duration,contractType,currency,durationUnit,symbol,digitContract,barrier]);

    const buy = useCallback(async()=>{
        if(!quote||!api_base.api||!connected||buyBusy)return;
        if(!quote.id || !Number.isFinite(quote.ask_price) || quote.ask_price<=0){setError('The quote is no longer valid. Request a fresh quote before buying.');return;}
        if(!window.confirm('Confirm manual purchase?\n'+(market?.display_name||symbol)+' · '+contractLabel+'\nCost: '+quote.ask_price.toFixed(2)+' '+currency+'\nDuration: '+duration+' '+durationUnit+'\n\nThis sends an order to the selected Deriv account.'))return;
        setBuyBusy(true);setError('');
        try{
            const r:any=await doUntilDone(()=>api_base.api!.send({buy:quote.id,price:quote.ask_price}),[],api_base);
            if(r?.error)throw Object.assign(new Error(r.error.message || r.error.code || 'Deriv rejected the purchase.'),{error:r.error});
            if(!r?.buy?.contract_id)throw new Error('Deriv did not confirm the purchase. The response did not contain a contract ID.');
            addActivity('Contract purchased','#'+r.buy.contract_id+' · '+contractLabel+' · '+n(r.buy.buy_price).toFixed(2)+' '+currency,'buy');
            setQuote(null);setStatus('Purchase confirmed · contract #'+r.buy.contract_id+'.');await loadPositions();
        }catch(e){const m=(e as any)?.error?.message || (e as any)?.message || (e as any)?.error?.code || 'Purchase failed.';setError(m);addActivity('Purchase rejected',m,'error');}
        finally{setBuyBusy(false);}
    },[quote,connected,buyBusy,market,symbol,contractLabel,currency,duration,durationUnit,addActivity,loadPositions]);

    const sell = useCallback(async(p:Position)=>{
        if(!api_base.api||!connected||!p.is_valid_to_sell||sellBusy!==null)return;
        if(!window.confirm('Sell contract #'+p.contract_id+' at the current available market price?'))return;
        setSellBusy(p.contract_id);setError('');
        try{
            const r:any=await doUntilDone(()=>api_base.api!.send({sell:p.contract_id,price:0}),[],api_base);
            if(r?.error)throw new Error(r.error.message);
            addActivity('Position closed','Contract #'+p.contract_id+' · sold for '+n(r?.sell?.sold_for).toFixed(2)+' '+currency,'sell');await loadPositions();
        }catch(e){const m=(e as any)?.error?.message || (e as any)?.message || (e as any)?.error?.code || 'Sell request failed.';setError(m);addActivity('Close rejected',m,'error');}
        finally{setSellBusy(null);}
    },[connected,sellBusy,currency,addActivity,loadPositions]);

    const points=useMemo(()=>{if(ticks.length<2)return '';const lo=Math.min(...ticks),hi=Math.max(...ticks),range=hi-lo||1;return ticks.map((v,i)=>(i/(ticks.length-1)*100)+','+(92-(v-lo)/range*84)).join(' ');},[ticks]);

    return <main className='manual-trader'>
        <header className='manual-trader__header'><div><span className='manual-trader__eyebrow'>TRADE ASSASSIN · EXECUTION WORKSPACE</span><h1>Manual Trader</h1><p>Choose a market, configure a contract, review its live quote and place each trade yourself.</p></div><span className={'manual-trader__connection '+(connected?'is-connected':'')}>{connected?'DERIV ACCOUNT CONNECTED':'ACCOUNT NOT CONNECTED'}</span></header>
        <section className='manual-trader__account'>
            <div><span>Account</span><strong>{authData?.loginid||'Not authorized'}</strong></div><div><span>Balance</span><strong>{authData?.balance!==undefined?n(authData.balance).toFixed(2)+' '+currency:'—'}</strong></div><div><span>Market</span><strong>{market?.display_name||symbol}</strong></div><div><span>Live price</span><strong>{price!==null?price.toFixed(5):'—'}</strong></div>
        </section>
        <div className='manual-trader__grid'>
            <aside className='manual-trader__card manual-trader__recent'>
                <div className='manual-trader__section-head'><div><h2>Recent positions</h2><p>Connected account</p></div></div>
                {positions.length ? <div className='manual-trader__recent-list'>{positions.slice(0,8).map(p=><article key={p.contract_id}><strong>{p.contract_type||'Contract'}</strong><span>{p.underlying||'Market'} · #{p.contract_id}</span><b className={n(p.profit)>=0?'positive':'negative'}>{n(p.profit)>=0?'+':''}{n(p.profit).toFixed(2)} {p.currency||currency}</b></article>)}</div> : <div className='manual-trader__recent-empty'>No open positions</div>}
                <button className='manual-trader__recent-refresh' type='button' onClick={()=>void loadPositions()} disabled={!connected}>Refresh positions</button>
            </aside>
            <section className='manual-trader__card'><div className='manual-trader__section-head'><div><h2>Live market</h2><p>Shared Deriv tick feed · {symbol}</p></div><button type='button' onClick={()=>void loadMarkets()} disabled={!connected}>Refresh markets</button></div>
                <label className='manual-trader__field'><span>Market</span><select value={symbol} onChange={e=>{setSymbol(e.target.value);setQuote(null);}} disabled={!connected}>{markets.map(x=><option key={x.symbol} value={x.symbol}>{x.display_name} · {x.symbol}</option>)}</select></label>
                <div className='manual-trader__chart'>{points?<svg viewBox='0 0 100 100' preserveAspectRatio='none' aria-label='Recent tick price chart'><polyline points={points} fill='none' stroke='currentColor' strokeWidth='1.5' vectorEffect='non-scaling-stroke'/></svg>:<span>Waiting for tick history…</span>}<strong>{price!==null?price.toFixed(5):'—'}</strong></div><div className='manual-trader__chart-foot'><span>{ticks.length} recent ticks</span><span>{connected?'Live feed':'Feed offline'}</span></div>
            </section>
            <section className='manual-trader__card'><div className='manual-trader__section-head'><div><h2>Order ticket</h2><p>Manual order · no auto execution</p></div><b className='manual-trader__tag'>MANUAL</b></div>
                <div className='manual-trader__form-grid'>
                    <label className='manual-trader__field wide'><span>Contract type</span><select value={contractType} onChange={e=>{setContractType(e.target.value);setQuote(null);}}>{CONTRACTS.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
                    <label className='manual-trader__field'><span>Amount</span><input type='number' inputMode='decimal' min='0.35' step='0.01' value={amount} onChange={e=>{setAmount(e.target.value);setQuote(null);}}/></label>
                    
                    <label className='manual-trader__field'><span>Duration</span><input type='number' min='1' step='1' value={duration} onChange={e=>{setDuration(Number(e.target.value));setQuote(null);}}/></label>
                    <label className='manual-trader__field'><span>Duration unit</span><select value={durationUnit} onChange={e=>{setDurationUnit(e.target.value);setQuote(null);}}>{UNITS.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
                    {(digitContract||['HIGHER','LOWER','ONETOUCH','NOTOUCH'].includes(contractType))&&<label className='manual-trader__field wide'><span>{digitContract?'Predicted last digit / barrier':'Barrier'}</span><input value={barrier} onChange={e=>{setBarrier(e.target.value);setQuote(null);}} inputMode='decimal'/></label>}
                </div>
                <button className='manual-trader__primary' type='button' onClick={()=>void getQuote()} disabled={!connected||quoteBusy}>{quoteBusy?'Getting quote…':'Get live contract quote'}</button>
                {quote&&<div className='manual-trader__quote'><div><span>Purchase price</span><strong>{quote.ask_price.toFixed(2)} {currency}</strong></div><div><span>Potential payout</span><strong>{quote.payout?quote.payout.toFixed(2)+' '+currency:'—'}</strong></div>{quote.spot && quote.spot>0&&<div><span>Spot reference</span><strong>{quote.spot}</strong></div>}{quote.longcode&&<p>{quote.longcode}</p>}<button type='button' onClick={()=>void buy()} disabled={buyBusy||!connected}>{buyBusy?'Submitting…':'BUY '+contractLabel.toUpperCase()}</button></div>}
                <p className='manual-trader__note'>A quote is not an order. Review the terms and confirm each purchase. Prices can move or become unavailable.</p>
            </section>
        </div>
        {error&&<div className='manual-trader__error' role='alert'>{error}<button type='button' onClick={()=>setError('')}>Dismiss</button></div>}
        <section className='manual-trader__card manual-trader__section'><div className='manual-trader__section-head'><div><h2>Open positions</h2><p>Positions from the connected Deriv account</p></div><button type='button' onClick={()=>void loadPositions()} disabled={!connected}>Refresh positions</button></div>
            {positions.length?<div className='manual-trader__positions'>{positions.map(p=><article key={p.contract_id}><div><strong>{p.contract_type||'Contract'} · {p.underlying||'Market'}</strong><small>#{p.contract_id} · {p.longcode||'Open contract'}</small></div><div><small>Buy price</small><strong>{n(p.buy_price).toFixed(2)} {p.currency||currency}</strong></div><div><small>Current P/L</small><strong className={n(p.profit)>=0?'positive':'negative'}>{n(p.profit)>=0?'+':''}{n(p.profit).toFixed(2)} {p.currency||currency}</strong></div><button type='button' disabled={!p.is_valid_to_sell||sellBusy!==null} onClick={()=>void sell(p)}>{sellBusy===p.contract_id?'Closing…':p.is_valid_to_sell?'Sell at market':'Sell unavailable'}</button></article>)}</div>:<div className='manual-trader__empty'>No open positions found for this account.</div>}
        </section>
        <section className='manual-trader__card manual-trader__section'><div className='manual-trader__section-head'><div><h2>Session activity</h2><p>Orders and actions performed in this session</p></div></div>{activity.length?activity.map(x=><div className='manual-trader__activity' key={x.id}><div><strong>{x.title}</strong><small>{x.detail}</small></div><time>{new Date(x.time).toLocaleTimeString()}</time></div>):<div className='manual-trader__empty'>No manual orders or actions recorded in this session.</div>}</section>
        <footer className='manual-trader__note'><strong>Execution safety:</strong> This module uses the existing authenticated Deriv session. It does not run strategies or trade automatically. Real-account orders remain subject to Deriv permissions and platform safeguards. Trading involves risk.</footer>
        <p className='manual-trader__status' role='status'>{status}</p>
    </main>;
};
export default ManualTrader;
