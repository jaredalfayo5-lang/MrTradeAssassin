import React, { useEffect, useRef, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import { DBOT_TABS } from '@/constants/bot-contents';
import OnboardTourHandler from '../tutorials/dbot-tours/onboarding-tour';
import Announcements from './announcements';
import Cards from './cards';
import InfoPanel from './info-panel';
import './dashboard.scss';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { connectionStatus$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';


const TA_SYMBOLS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type TMarketSignal = { symbol:string; family:string; contract:string; score:number; sample:number; detail:string; prediction:number|null; purchase:string };
const SignalCenter = () => {
 const [feed,setFeed]=useState('CONNECTING'); const [tickCount,setTickCount]=useState(0);
 const [signals,setSignals]=useState<TMarketSignal[]>([]); const [selected,setSelected]=useState<TMarketSignal|null>(null);
 const [updated,setUpdated]=useState('Waiting for live ticks');
 const { client }=useStore();
 const [autoRunning,setAutoRunning]=useState(false);
 const [executionStatus,setExecutionStatus]=useState('DEMO ONLY · STOPPED');
 const [stake,setStake]=useState(1);
 const [trades,setTrades]=useState<Array<{id:string;symbol:string;contract:string;stake:number;status:string;profit?:number;time:string}>>([]);
 const executionLock=useRef(false);
 const activeContractId=useRef<string|null>(null);
 const lastSignalKey=useRef('');
 const lastExecutionAt=useRef(0);
 const tradeCount=useRef(0);
 const dailyNet=useRef(0);
 useEffect(()=>{
  const samples:Record<string,number[]>={};
  const prices:Record<string,number[]>={};
  let total=0;
  let active=false;
  let disposed=false;
  let messageSubscription:{unsubscribe:()=>void}|null=null;
  let statusSubscription:{unsubscribe:()=>void}|null=null;
  let connectedApi:any=null;
  const subscriptionIds=new Set<string>();
  const stopScan=()=>{
   active=false;
   messageSubscription?.unsubscribe();
   messageSubscription=null;
   if(connectedApi&&connectedApi.connection?.readyState===1){
    subscriptionIds.forEach(id=>connectedApi.send({forget:id}));
   }
   subscriptionIds.clear();
   connectedApi=null;
  };
  const scan=()=>{
   const results:TMarketSignal[]=[];
   TA_SYMBOLS.forEach(symbol=>{
    const priceSeries=prices[symbol]||[];
    if(priceSeries.length>=12){
     const recentPrices=priceSeries.slice(-20);
     const moves=recentPrices.slice(1).map((value,index)=>value-recentPrices[index]);
     const rises=moves.filter(value=>value>0).length;
     const falls=moves.filter(value=>value<0).length;
     const trendScore=Math.round(Math.max(rises,falls)/Math.max(1,moves.length)*100);
     if(trendScore>=60)results.push({symbol,family:'Rise / Fall',contract:rises>=falls?'RISE':'FALL',score:trendScore,sample:moves.length,detail:Math.max(rises,falls)+' of '+moves.length+' recent tick changes moved in this direction',prediction:null,purchase:rises>=falls?'CALL':'PUT'});
    }
    const ds=samples[symbol]||[];
    if(ds.length<20)return;
    const tail=ds.slice(-50);
    const even=tail.filter(d=>d%2===0).length;
    const odd=tail.length-even;
    const parity=Math.round(Math.max(even,odd)/tail.length*100);
    if(parity>=60)results.push({symbol,family:'Even / Odd',contract:even>=odd?'EVEN':'ODD',score:parity,sample:tail.length,detail:Math.max(even,odd)+' of '+tail.length+' recent last digits',prediction:null,purchase:even>=odd?'DIGITEVEN':'DIGITODD'});
    [4,5,6].forEach(barrier=>{
     const over=tail.filter(d=>d>barrier).length;
     const under=tail.filter(d=>d<barrier).length;
     const high=Math.max(over,under);
     const score=Math.round(high/tail.length*100);
     if(score>=65)results.push({symbol,family:'Over / Under',contract:(over>=under?'OVER ':'UNDER ')+barrier,score,sample:tail.length,detail:high+' of '+tail.length+' observations',prediction:barrier,purchase:over>=under?'DIGITOVER':'DIGITUNDER'});
    });
    const counts=Array.from({length:10},(_,d)=>tail.filter(x=>x===d).length);
    const most=counts.indexOf(Math.max(...counts));
    const least=counts.indexOf(Math.min(...counts));
    const match=Math.round(counts[most]/tail.length*100);
    const diff=Math.round((tail.length-counts[least])/tail.length*100);
    if(match>=18)results.push({symbol,family:'Matches / Differs',contract:'MATCH '+most,score:match,sample:tail.length,detail:counts[most]+' occurrences of digit '+most,prediction:most,purchase:'DIGITMATCH'});
    if(diff>=80)results.push({symbol,family:'Matches / Differs',contract:'DIFFERS '+least,score:diff,sample:tail.length,detail:(tail.length-counts[least])+' of '+tail.length+' observations differed from '+least,prediction:least,purchase:'DIGITDIFF'});
   });
   results.sort((a,b)=>b.score-a.score||b.sample-a.sample);
   setSignals(results.slice(0,8));
   setSelected(current=>current?results.find(x=>x.symbol===current.symbol&&x.contract===current.contract)||results[0]||null:results[0]||null);
   setTickCount(total);
   setUpdated(new Date().toLocaleTimeString());
  };
  const startScan=async()=>{
   if(disposed||active)return;
   const api:any=api_base.api;
   if(!api||api.connection?.readyState!==1){setFeed('WAITING FOR DERIV CONNECTION');return;}
   active=true;
   connectedApi=api;
   setFeed('SUBSCRIBING TO MARKETS');
   messageSubscription=api.onMessage().subscribe((message:any)=>{
    const data=message?.data||message;
    if(data?.error){setFeed('STREAM ERROR: '+(data.error.message||data.error.code||'Deriv rejected request'));return;}
    if(data?.msg_type==='proposal_open_contract'&&data.proposal_open_contract){const contract=data.proposal_open_contract;if(activeContractId.current&&String(contract.contract_id)===activeContractId.current&&contract.is_sold){const profit=Number(contract.profit||0);const finishedId=String(contract.contract_id);dailyNet.current+=profit;setTrades(previous=>previous.map(item=>item.id===finishedId?{...item,status:profit>=0?'WON':'LOST',profit}:item));activeContractId.current=null;setExecutionStatus(profit>=0?'TRADE WON · '+profit.toFixed(2):'TRADE LOST · '+profit.toFixed(2));}}
    if(data?.subscription?.id)subscriptionIds.add(data.subscription.id);
    if(data?.msg_type==='tick'&&data.tick){
     const q=Number(data.tick.quote);
     const symbol=data.tick.symbol;
     if(!Number.isFinite(q)||!TA_SYMBOLS.includes(symbol))return;
     const priceList=prices[symbol]||(prices[symbol]=[]);
     priceList.push(q);
     if(priceList.length>100)priceList.shift();
     const pip=Number(data.tick.pip_size??2);
     const digit=Number(q.toFixed(Math.max(0,Math.min(8,pip))).replace('.','').slice(-1));
     const arr=samples[symbol]||(samples[symbol]=[]);
     arr.push(digit);
     if(arr.length>100)arr.shift();
     total++;
     setFeed('LIVE SCANNING');
     scan();
    }
   });
   try{
    for(const symbol of TA_SYMBOLS){
     if(disposed||!active)break;
     const response=await api.send({ticks:symbol,subscribe:1});
     const subscriptionId=response?.subscription?.id||response?.data?.subscription?.id;
     if(subscriptionId)subscriptionIds.add(subscriptionId);
    }
    if(active&&total===0)setFeed('SUBSCRIBED — WAITING FOR FIRST TICKS');
   }catch(error:any){
    setFeed('SUBSCRIPTION ERROR');
    console.error('[Trade Assassin Signal Center] Subscription failed:',error);
   }
  };
  statusSubscription=connectionStatus$.subscribe((status:string)=>{
   if(status==='opened')startScan();
   else if(status==='closed'){
    stopScan();
    if(!disposed)setFeed('DERIV CONNECTION CLOSED');
   }
  });
  if(connectionStatus$.getValue()==='opened')startScan();
  return()=>{
   disposed=true;
   statusSubscription?.unsubscribe();
   stopScan();
  };
 },[]);
 useEffect(()=>{
  if(!autoRunning||!signals.length)return;
  const signal=signals[0];
  const key=[signal.symbol,signal.family,signal.contract].join('|');
  if(key===lastSignalKey.current||executionLock.current||activeContractId.current)return;
  if(Date.now()-lastExecutionAt.current<30000)return;
  const api:any=api_base.api;
  const clientStore:any=client;
  if(!clientStore?.is_virtual||!String(clientStore?.loginid||'').match(/^(VRTC|VRW|DEM|DOT)/)){
   setAutoRunning(false);setExecutionStatus('BLOCKED · DEMO ACCOUNT REQUIRED');return;
  }
  if(!api||api.connection?.readyState!==1){setExecutionStatus('WAITING FOR DERIV CONNECTION');return;}
  if(tradeCount.current>=5||dailyNet.current<=-5){
   setAutoRunning(false);setExecutionStatus(tradeCount.current>=5?'SESSION TRADE LIMIT REACHED':'SESSION LOSS LIMIT REACHED');return;
  }
  executionLock.current=true;
  lastExecutionAt.current=Date.now();
  setExecutionStatus('REQUESTING DEMO QUOTE · '+signal.symbol);
  (async()=>{
   try{
    const currency=clientStore.currency||'USD';
    const proposalRequest:any={proposal:1,amount:stake,basis:'stake',contract_type:signal.purchase,currency,duration:5,duration_unit:'t',underlying_symbol:signal.symbol};
    if(signal.prediction!==null)proposalRequest.barrier=signal.prediction;
    const proposalResponse:any=await api.send(proposalRequest);
    if(proposalResponse?.error||!proposalResponse?.proposal?.id)throw new Error(proposalResponse?.error?.message||'No valid proposal returned');
    const quote=proposalResponse.proposal;
    const buyResponse:any=await api.send({buy:quote.id,price:quote.ask_price});
    if(buyResponse?.error||!buyResponse?.buy?.contract_id)throw new Error(buyResponse?.error?.message||'Demo purchase was not confirmed');
    const contractId=String(buyResponse.buy.contract_id);
    activeContractId.current=contractId;
    lastSignalKey.current=key;
    tradeCount.current+=1;
    setTrades(previous=>[{id:contractId,symbol:signal.symbol,contract:signal.contract,stake,status:'OPEN',time:new Date().toLocaleTimeString()},...previous].slice(0,30));
    setExecutionStatus('DEMO TRADE OPEN · '+signal.symbol);
    await api.send({proposal_open_contract:1,contract_id:Number(contractId),subscribe:1});
   }catch(error:any){
    lastExecutionAt.current=Date.now();
    setExecutionStatus('TRADE REJECTED · '+(error?.message||'Unknown Deriv error'));
   }finally{executionLock.current=false;}
  })();
 },[autoRunning,signals,stake,client]);

 return <section className='ta-signal-center'>
  <div className='ta-signal-center__heading'><div><span className='ta-signal-center__eyebrow'>TRADE ASSASSIN INTELLIGENCE</span><h2>TRADE ASSASSIN SIGNAL CENTER</h2><p>Live digit-market scan across all 13 Volatility Indices.</p></div><span className='ta-signal-center__status'>{feed}</span></div>
  <div className='ta-signal-center__stats'><div><strong>13</strong><span>Markets</span></div><div><strong>{tickCount}</strong><span>Live ticks</span></div><div><strong>{signals.length}</strong><span>Current setups</span></div><div><strong>{updated}</strong><span>Last scan</span></div></div>
  <div className='ta-signal-center__body'><div className='ta-signal-center__list'><h3>Strongest observed setups</h3>{signals.length?signals.map((v,i)=><button key={v.symbol+v.family+v.contract} className={'ta-signal-center__signal '+(selected===v?'is-selected':'')} onClick={()=>setSelected(v)}><span className='ta-signal-center__rank'>#{i+1}</span><span className='ta-signal-center__signal-main'><strong>{v.symbol}</strong><small>{v.family} · {v.contract}</small></span><span className='ta-signal-center__score'>{v.score}%<small>sample frequency</small></span></button>):<p className='ta-signal-center__empty'>Collecting live samples. A setup appears after enough ticks arrive.</p>}</div>
   <div className='ta-signal-center__detail'><h3>Signal details</h3>{selected?<><strong className='ta-signal-center__contract'>{selected.contract}</strong><p>{selected.symbol} · {selected.family}</p><p>{selected.detail}</p><p className='ta-signal-center__note'>This is observed sample frequency, not a forecast probability or guaranteed edge. Verify the strategy and risk before trading.</p></>:<p className='ta-signal-center__empty'>No qualified setup yet.</p>}</div>
  </div>
  <div className='ta-signal-engine'>
   <div className='ta-signal-engine__heading'><div><h3>Independent Signal Trading Engine</h3><p>Trades execute here. The Blockly Bot Builder is not used.</p></div><span className='ta-signal-engine__demo'>DEMO ACCOUNT ONLY</span></div>
   <div className='ta-signal-engine__controls'>
    <label>Fixed stake ({client.currency||'USD'}) <input type='number' min='0.35' max='5' step='0.05' value={stake} onChange={event=>setStake(Math.max(0.35,Math.min(5,Number(event.target.value)||1)))}/></label>
    <div><strong>5 ticks</strong><small>Contract duration</small></div><div><strong>5 trades</strong><small>Session maximum</small></div><div><strong>5 {client.currency||'USD'}</strong><small>Session loss limit</small></div>
   </div>
   <div className='ta-signal-engine__actions'>
    <button type='button' disabled={autoRunning||!signals.length} onClick={()=>{if(!client.is_virtual){setExecutionStatus('BLOCKED · DEMO ACCOUNT REQUIRED');return;}setAutoRunning(true);setExecutionStatus('ARMED · WAITING FOR NEXT QUALIFIED SIGNAL');}}>START AUTO TRADING</button>
    <button type='button' disabled={!autoRunning} onClick={()=>{setAutoRunning(false);setExecutionStatus(activeContractId.current?'STOPPED · CURRENT TRADE WILL SETTLE':'STOPPED · NO NEW TRADES');}}>STOP NEW TRADES</button>
    <strong>{executionStatus}</strong>
   </div>
   <div className='ta-signal-engine__history'><h3>Executed trade results</h3>{trades.length?<div className='ta-signal-engine__table'><div className='ta-signal-engine__row ta-signal-engine__row--head'><span>Market / Signal</span><span>Stake</span><span>Status / P&L</span></div>{trades.map(trade=><div className='ta-signal-engine__row' key={trade.id}><span><b>{trade.symbol}</b><small>{trade.contract} · {trade.time}</small></span><span>{trade.stake.toFixed(2)} {client.currency||'USD'}</span><span><b>{trade.status}</b><small>{trade.profit===undefined?'Awaiting settlement':(trade.profit>=0?'+':'')+trade.profit.toFixed(2)+' '+(client.currency||'USD')}</small></span></div>)}</div>:<p>No trades executed in this session.</p>}</div>
  </div>
 </section>;
};

type TMobileIconGuide = {
    handleTabChange: (active_number: number) => void;
};

const DashboardComponent = observer(({ handleTabChange }: TMobileIconGuide) => {
    const { load_modal, dashboard, client } = useStore();
    const { dashboard_strategies } = load_modal;
    const { active_tab, active_tour } = dashboard;
    const has_dashboard_strategies = !!dashboard_strategies?.length;
    const { isDesktop, isTablet } = useDevice();

    return (
        <React.Fragment>
            <div
                className={classNames('tab__dashboard', {
                    'tab__dashboard--tour-active': active_tour,
                })}
            >
                <div className='tab__dashboard__content'>
                    <div className='ta-dashboard-upgrade'><SignalCenter/><nav className='ta-module-navigation'><h3>MODULE NAVIGATION</h3><div className='ta-module-navigation__grid'>{[['Bot Builder',DBOT_TABS.BOT_BUILDER],['Charts',DBOT_TABS.CHART],['Tutorials',DBOT_TABS.TUTORIAL],['Trade Assassin Free Bots',DBOT_TABS.FREE_BOTS],['Volatility Prophet',DBOT_TABS.VOLATILITY_PROPHET],['Pro Analysis Tool',DBOT_TABS.PRO_ANALYSIS]].map(([label,tab])=><button type='button' key={label} onClick={()=>handleTabChange(tab as number)}>{label}</button>)}</div></nav></div>
                    {client.is_logged_in && (
                        <Announcements is_mobile={!isDesktop} is_tablet={isTablet} handleTabChange={handleTabChange} />
                    )}
                    <div className='quick-panel'>
                        <div
                            className={classNames('tab__dashboard__header', {
                                'tab__dashboard__header--listed': isDesktop && has_dashboard_strategies,
                            })}
                        >
                            {!has_dashboard_strategies && (
                                <Text
                                    className='title'
                                    as='h2'
                                    color='prominent'
                                    size={isDesktop ? 'sm' : 's'}
                                    lineHeight='xxl'
                                    weight='bold'
                                >
                                    {localize('Load or build your bot')}
                                </Text>
                            )}
                            <Text
                                as='p'
                                color='prominent'
                                lineHeight='s'
                                size={isDesktop ? 's' : 'xxs'}
                                className={classNames('subtitle', { 'subtitle__has-list': has_dashboard_strategies })}
                            >
                                {localize(
                                    'Import a bot from your computer or Google Drive, build it from scratch, or start with a quick strategy.'
                                )}
                            </Text>
                        </div>
                        <Cards has_dashboard_strategies={has_dashboard_strategies} is_mobile={!isDesktop} />
                    </div>
                </div>
            </div>
            <InfoPanel />
            {active_tab === 0 && <OnboardTourHandler is_mobile={!isDesktop} />}
        </React.Fragment>
    );
});

export default DashboardComponent;
