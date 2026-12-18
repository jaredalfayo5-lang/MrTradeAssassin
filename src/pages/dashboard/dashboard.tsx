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
import { getSuperAIPrediction, updateSuperAIMarketData, type AIBotId } from '@/services/super-ai-engine';


const TA_SYMBOLS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type TMarketSignal = { symbol:string; family:string; contract:string; score:number; sample:number; detail:string; prediction:number|null; purchase:string };
const SignalCenter = ({ onLoaded }: { onLoaded: () => void }) => {
 const [feed,setFeed]=useState('CONNECTING'); const [tickCount,setTickCount]=useState(0);
 const [signals,setSignals]=useState<TMarketSignal[]>([]); const [selected,setSelected]=useState<TMarketSignal|null>(null);
 const [updated,setUpdated]=useState('Waiting for live ticks');
 const { quick_strategy }=useStore();
 const [loadStatus,setLoadStatus]=useState('Select a validated signal to load its settings into Bot Builder.');
 const [loadingSignal,setLoadingSignal]=useState(false);
 const lastAnalysisAt=useRef(0);
 const pipSizes=useRef<Record<string,number>>({});
 const loadSignalIntoBotBuilder=async(signal:TMarketSignal)=>{
  if(loadingSignal)return;
  setLoadingSignal(true);
  setLoadStatus('Preparing native DBot settings…');
  try{
   const tradetype=signal.purchase==='CALL'||signal.purchase==='PUT'?'risefall':signal.purchase==='DIGITOVER'||signal.purchase==='DIGITUNDER'?'overunder':signal.purchase==='DIGITMATCH'||signal.purchase==='DIGITDIFF'?'matchesdiffers':'evenodd';
   quick_strategy.setSelectedStrategy('MARTINGALE');
   await quick_strategy.onSubmit({...quick_strategy.form_data,symbol:signal.symbol,tradetype,type:signal.purchase,durationtype:'t',duration:'5',stake:'1',last_digit_prediction:signal.prediction===null?1:signal.prediction,action:'EDIT'});
   setLoadStatus(`Loaded ${signal.contract} on ${signal.symbol} into DBot Builder. Review the bot settings before pressing Run.`);
  }catch(error:any){setLoadStatus(`Could not load this signal: ${error?.message||'DBot Builder is not ready.'}`);}
  finally{setLoadingSignal(false);}
 };
 useEffect(()=>{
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
   const now=Date.now();if(now-lastAnalysisAt.current<1000)return;lastAnalysisAt.current=now;
   const results:TMarketSignal[]=[];
   const families:[AIBotId,string][]=[['rise-fall','Rise / Fall'],['over-under','Over / Under'],['even-odd','Even / Odd'],['matches-differs','Matches / Differs']];
   TA_SYMBOLS.forEach(symbol=>{const quotes=prices[symbol]||[];if(quotes.length<2050)return;families.forEach(([botId,family])=>{
    updateSuperAIMarketData(symbol,quotes,pipSizes.current[symbol]??2);
     const prediction=getSuperAIPrediction(symbol,botId);if(!prediction||prediction.score<60)return;
    const contract=prediction.type==='CALL'?'RISE':prediction.type==='PUT'?'FALL':prediction.type==='DIGITOVER'?'OVER '+prediction.barrier:prediction.type==='DIGITUNDER'?'UNDER '+prediction.barrier:prediction.type==='DIGITEVEN'?'EVEN':prediction.type==='DIGITODD'?'ODD':prediction.type==='DIGITMATCH'?'MATCH '+prediction.barrier:'DIFFERS '+prediction.barrier;
    results.push({symbol,family,contract,score:prediction.score,sample:quotes.length,detail:prediction.detail,prediction:prediction.barrier===undefined?null:Number(prediction.barrier),purchase:prediction.type});
   });});
   results.sort((a,b)=>b.score-a.score||b.sample-a.sample);setSignals(results.slice(0,8));
   setSelected(current=>current?results.find(x=>x.symbol===current.symbol&&x.contract===current.contract)||results[0]||null:results[0]||null);
   setTickCount(total);setUpdated(new Date().toLocaleTimeString());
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
    if(data?.subscription?.id)subscriptionIds.add(data.subscription.id);
    if(data?.msg_type==='tick'&&data.tick){
     const q=Number(data.tick.quote);
     const symbol=data.tick.symbol;
     if(!Number.isFinite(q)||!TA_SYMBOLS.includes(symbol))return;
     const priceList=prices[symbol]||(prices[symbol]=[]);
     priceList.push(q);
     if(priceList.length>5000)priceList.shift();
      const pip=Number(data.tick.pip_size??2);
      pipSizes.current[symbol]=Math.max(0,Math.min(10,pip));
      updateSuperAIMarketData(symbol,priceList,pipSizes.current[symbol]);
     total++;
     setFeed('LIVE SCANNING');
     scan();
    }
   });
   try{
    const warmupResults=await Promise.all(TA_SYMBOLS.map(async symbol=>{
     try{
      const response=await api.send({ticks_history:symbol,count:5000,end:'latest',style:'ticks',subscribe:1});
      const history=response?.history||response?.data?.history;
      const historical=Array.isArray(history?.prices)?history.prices.map(Number).filter(Number.isFinite):[];
      const subscriptionId=response?.subscription?.id||response?.data?.subscription?.id;
      if(subscriptionId)subscriptionIds.add(String(subscriptionId));
      const live=prices[symbol]||[];
      const merged=[...historical,...live].slice(-5000);
      prices[symbol]=merged;
      const pip=Number(response?.pip_size??response?.data?.pip_size??2);
      pipSizes.current[symbol]=Math.max(0,Math.min(10,pip));
      if(merged.length)updateSuperAIMarketData(symbol,merged,pipSizes.current[symbol]);
      return {symbol,count:merged.length};
     }catch(error){console.warn('[Trade Assassin Signal Center] History warmup failed for '+symbol,error);return {symbol,count:0};}
    }));
    if(disposed||!active)return;
    const ready=warmupResults.filter(item=>item.count>=2050).length;
    setFeed(ready?'LIVE SCANNING · HISTORICAL DATA READY':'LIVE SCANNING · COLLECTING HISTORY');
    scan();
    if(total===0&&ready===0)setFeed('SUBSCRIBED — COLLECTING LIVE TICKS');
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


 return <section className='ta-signal-center'>
  <div className='ta-signal-center__heading'><div><span className='ta-signal-center__eyebrow'>TRADE ASSASSIN INTELLIGENCE</span><h2>TRADE ASSASSIN SIGNAL CENTER</h2><p>Live 13-market scan powered by the shared supervised AI prediction model. Signals require out-of-sample validation.</p></div><span className='ta-signal-center__status'>{feed}</span></div>
  <div className='ta-signal-center__stats'><div><strong>13</strong><span>Markets</span></div><div><strong>{tickCount}</strong><span>Live ticks</span></div><div><strong>{signals.length}</strong><span>Current setups</span></div><div><strong>{updated}</strong><span>Last scan</span></div></div>
  <div className='ta-signal-center__body'><div className='ta-signal-center__list'><h3>Highest-ranked strategy setups</h3>{signals.length?signals.map((v,i)=><button key={v.symbol+v.family+v.contract} className={'ta-signal-center__signal '+(selected===v?'is-selected':'')} onClick={()=>setSelected(v)}><span className='ta-signal-center__rank'>#{i+1}</span><span className='ta-signal-center__signal-main'><strong>{v.symbol}</strong><small>{v.family} · {v.contract}</small></span><span className='ta-signal-center__score'>{v.score}%<small>evidence score</small></span></button>):<p className='ta-signal-center__empty'>Collecting live samples. The shared AI model requires at least 2,050 ticks per market before it can validate a signal.</p>}</div>
   <div className='ta-signal-center__detail'><h3>Signal details</h3>{selected?<><strong className='ta-signal-center__contract'>{selected.contract}</strong><p>{selected.symbol} · {selected.family}</p><p>{selected.detail}</p><p className='ta-signal-center__note'>AI confidence is a model score, not a guaranteed probability of winning. Review the loaded contract and settings before running the bot.</p></>:<p className='ta-signal-center__empty'>No qualified setup yet.</p>}</div>
  </div>
  <div className='ta-signal-engine'>
   <div className='ta-signal-engine__heading'><div><h3>Load Signal Into DBot Builder</h3><p>This module finds and validates signals only. It cannot place trades.</p></div><span className='ta-signal-engine__demo'>SIGNAL ONLY · MANUAL REVIEW</span></div>
   <div className='ta-signal-engine__actions'><button type='button' disabled={!selected||loadingSignal} onClick={()=>selected&&void loadSignalIntoBotBuilder(selected)}>{loadingSignal?'LOADING BOT SETTINGS…':'LOAD BOT SETTINGS'}</button><strong role='status'>{loadStatus}</strong></div>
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
                    <div className='ta-dashboard-upgrade'><SignalCenter onLoaded={() => handleTabChange(DBOT_TABS.BOT_BUILDER)}/><nav className='ta-module-navigation'><h3>MODULE NAVIGATION</h3><div className='ta-module-navigation__grid'>{[['Bot Builder',DBOT_TABS.BOT_BUILDER],['Charts',DBOT_TABS.CHART],['Tutorials',DBOT_TABS.TUTORIAL],['Trade Assassin Free Bots',DBOT_TABS.FREE_BOTS],['Volatility Prophet',DBOT_TABS.VOLATILITY_PROPHET],['Pro Analysis Tool',DBOT_TABS.PRO_ANALYSIS]].map(([label,tab])=><button type='button' key={label} onClick={()=>handleTabChange(tab as number)}>{label}</button>)}</div></nav></div>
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
