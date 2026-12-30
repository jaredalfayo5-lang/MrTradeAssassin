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
import { appendSuperAITick, getSuperAIMarketData, getHybridSignalDecision, loadValidatedSuperAIModels, MIN_LIVE_TICKS, updateSuperAIMarketData, type AIBotId } from '@/services/super-ai-engine';
import { useApiBase } from '@/hooks/useApiBase';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { api_base } from '@/external/bot-skeleton';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { derivPipSizeToDecimals } from '@/utils/deriv-price-precision';

const CommandCenter = React.lazy(() => import('./command-center'));
const BacktestingLab = React.lazy(() => import('./backtesting-lab'));
const AcademyCommunity = React.lazy(() => import('./academy-community'));
const PremiumOnboarding = React.lazy(() => import('./premium-onboarding'));


const TA_SYMBOLS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type TMarketSignal = { symbol:string; family:string; contract:string; score:number; sample:number; detail:string; prediction:number|null; purchase:string; qualified:boolean };
const SignalCenter = ({ onLoaded }: { onLoaded: () => void }) => {
 const { connectionStatus }=useApiBase();
 const [feed,setFeed]=useState('CONNECTING'); const [tickCount,setTickCount]=useState(0);
 const [signals,setSignals]=useState<TMarketSignal[]>([]); const [selected,setSelected]=useState<TMarketSignal|null>(null);
 const [updated,setUpdated]=useState('Waiting for live ticks');
 const { quick_strategy }=useStore();
 const [loadStatus,setLoadStatus]=useState('Select a validated signal to load its settings into Bot Builder.');
 const [loadingSignal,setLoadingSignal]=useState(false);
 const loadSignalIntoBotBuilder=async(signal:TMarketSignal)=>{
  if(loadingSignal)return;
  if(!signal.qualified){setLoadStatus('WATCH ONLY candidates cannot be loaded into DBot Builder or authorize trades. Wait for an approved Hybrid Engine signal.');return;}
  setLoadingSignal(true);
  setLoadStatus('Preparing native DBot settings…');
  try{
   const tradetype=signal.purchase==='CALL'||signal.purchase==='PUT'?'risefall':signal.purchase==='DIGITOVER'||signal.purchase==='DIGITUNDER'?'overunder':signal.purchase==='DIGITMATCH'||signal.purchase==='DIGITDIFF'?'matchesdiffers':'evenodd';
   quick_strategy.setSelectedStrategy('MARTINGALE');
   await quick_strategy.onSubmit({...quick_strategy.form_data,symbol:signal.symbol,tradetype,type:signal.purchase,durationtype:'t',duration:'1',stake:'1',last_digit_prediction:signal.prediction===null?1:signal.prediction,action:'EDIT'});
   setLoadStatus(`Loaded validated signal ${signal.contract} on ${signal.symbol} into DBot Builder. Review settings before pressing Run.`);
  }catch(error:any){setLoadStatus(`Could not load this signal: ${error?.message||'DBot Builder is not ready.'}`);}
  finally{setLoadingSignal(false);}
 };
 useEffect(()=>{
  if(connectionStatus!==CONNECTION_STATUS.OPENED)return;
  const api=api_base.api;
  if(!api)return;
  let active=true;
  const ids:string[]=[];
  const windows:Record<string,number[]>={};
  const subscription=api.onMessage?.()?.subscribe(({data}:any)=>{
   if(!active||data?.msg_type!=='tick'||!data.tick?.symbol)return;
   const symbol=String(data.tick.symbol);
   if(!TA_SYMBOLS.includes(symbol))return;
   const quote=Number(data.tick.quote);
   if(!Number.isFinite(quote))return;
   const values=windows[symbol]||(windows[symbol]=[]);
   values.push(quote);
   if(values.length>5000)values.splice(0,values.length-5000);
   appendSuperAITick(symbol,quote,getSuperAIMarketData(symbol)?.decimals);
  });
  setFeed('WARMING 13 DERIV MARKETS');
  void loadValidatedSuperAIModels().catch(error=>console.warn('[Signal Center] Approved model registry unavailable:',error));
  void Promise.all(TA_SYMBOLS.map(async symbol=>{
   try{
    const response:any=await doUntilDone(()=>api.send({ticks_history:symbol,count:1000,end:'latest',style:'ticks',subscribe:1}),[],api_base);
    if(!active)return;
    const prices=Array.isArray(response?.history?.prices)?response.history.prices.map(Number).filter(Number.isFinite):[];
    windows[symbol]=prices.slice(-5000);
    updateSuperAIMarketData(symbol,windows[symbol],response?.pip_size != null ? derivPipSizeToDecimals(response.pip_size) : getSuperAIMarketData(symbol)?.decimals ?? 2);
    const id=response?.subscription?.id||response?.data?.subscription?.id;
    if(id)ids.push(String(id));
   }catch(error){console.warn('[Signal Center] Market warm-up failed for '+symbol,error);}
  })).then(()=>{if(active)setFeed('CENTRAL SUPER AI LIVE');});
  return()=>{
   active=false;
   subscription?.unsubscribe?.();
   ids.forEach(id=>{try{void api.forget(id);}catch(error){console.warn('[Signal Center] Subscription cleanup failed',error);}});
  };
 },[connectionStatus]);

 useEffect(()=>{
  const scan=()=>{
   const results:TMarketSignal[]=[];
   let totalSamples=0;
   let liveMarkets=0;
   const families:[AIBotId,string][]=[['rise-fall','Rise / Fall'],['over-under','Over / Under'],['even-odd','Even / Odd'],['matches-differs','Matches / Differs']];
   TA_SYMBOLS.forEach(symbol=>{
    const market=getSuperAIMarketData(symbol);
    if(!market||Date.now()-market.updatedAt>15000)return;
    liveMarkets++;
    totalSamples+=market.quotes.length;
    if(market.quotes.length<MIN_LIVE_TICKS)return;
    families.forEach(([botId,family])=>{
     const decision=getHybridSignalDecision(symbol,botId);
     const prediction=decision.prediction||(botId==='rise-fall'?decision.advisory:null);
     if(!prediction||prediction.score<60)return;
     const qualified=decision.status==='SIGNAL'&&!!decision.prediction;
     const contract=prediction.type==='CALL'?'RISE':prediction.type==='PUT'?'FALL':prediction.type==='DIGITOVER'?'OVER '+prediction.barrier:prediction.type==='DIGITUNDER'?'UNDER '+prediction.barrier:prediction.type==='DIGITEVEN'?'EVEN':prediction.type==='DIGITODD'?'ODD':prediction.type==='DIGITMATCH'?'MATCH '+prediction.barrier:'DIFFERS '+prediction.barrier;
     results.push({symbol,family,contract,score:prediction.score,sample:market.quotes.length,detail:prediction.detail,prediction:prediction.barrier===undefined?null:Number(prediction.barrier),purchase:prediction.type,qualified});
    });
   });
   results.sort((a,b)=>Number(b.qualified)-Number(a.qualified)||b.score-a.score||b.sample-a.sample);
   setSignals(results.slice(0,8));
   setSelected(current=>current?results.find(x=>x.symbol===current.symbol&&x.contract===current.contract)||results[0]||null:results[0]||null);
   setTickCount(totalSamples);
   setFeed(liveMarkets?'CENTRAL SUPER AI LIVE':'WAITING FOR CENTRAL MARKET FEED');
   setUpdated(liveMarkets?new Date().toLocaleTimeString():'Waiting for live data');
  };
  scan();
  const timer=window.setInterval(scan,1000);
  return()=>window.clearInterval(timer);
 },[]);


 return <section className='ta-signal-center'>
  <div className='ta-signal-center__heading'><div><span className='ta-signal-center__eyebrow'>TRADE ASSASSIN INTELLIGENCE</span><h2>TRADE ASSASSIN SIGNAL CENTER</h2><p>Live 13-market scan powered by the Hybrid Prediction Engine. Validated signals are separated from technical WATCH-only candidates.</p></div><span className='ta-signal-center__status'>{feed}</span></div>
  <div className='ta-signal-center__stats'><div><strong>13</strong><span>Markets</span></div><div><strong>{tickCount}</strong><span>Live ticks</span></div><div><strong>{signals.length}</strong><span>Current setups</span></div><div><strong>{updated}</strong><span>Last scan</span></div></div>
  <div className='ta-signal-center__body'><div className='ta-signal-center__list'><h3>Highest-ranked strategy setups</h3>{signals.length?signals.map((v,i)=><button key={v.symbol+v.family+v.contract} className={'ta-signal-center__signal '+(selected===v?'is-selected':'')} onClick={()=>setSelected(v)}><span className='ta-signal-center__rank'>#{i+1}</span><span className='ta-signal-center__signal-main'><strong>{v.symbol}</strong><small>{v.qualified?'VALIDATED SIGNAL':'WATCH ONLY'} · {v.family} · {v.contract}</small></span><span className='ta-signal-center__score'>{v.score}%<small>evidence score</small></span></button>):<p className='ta-signal-center__empty'>Collecting fresh market data. The Hybrid Engine will show technical WATCH candidates while waiting for an approved model.</p>}</div>
   <div className='ta-signal-center__detail'><h3>Signal details</h3>{selected?<><strong className='ta-signal-center__contract'>{selected.contract}</strong><p>{selected.symbol} · {selected.family}</p><p>{selected.detail}</p><p className='ta-signal-center__note'>{selected.qualified?'This is a validated model signal, not a guaranteed probability of winning. Review the loaded contract and settings before running the bot.':'WATCH ONLY: technical analysis without approved model authority. It cannot be loaded into DBot Builder or authorize automated execution.'}</p></>:<p className='ta-signal-center__empty'>No qualified setup yet.</p>}</div>
  </div>
  <div className='ta-signal-engine'>
   <div className='ta-signal-engine__heading'><div><h3>Load Signal Into DBot Builder</h3><p>This module finds and validates signals only. It cannot place trades.</p></div><span className='ta-signal-engine__demo'>SIGNAL ONLY · MANUAL REVIEW</span></div>
   <div className='ta-signal-engine__actions'><button type='button' disabled={!selected||!selected.qualified||loadingSignal} onClick={()=>selected&&void loadSignalIntoBotBuilder(selected)}>{loadingSignal?'LOADING BOT SETTINGS…':selected&&!selected.qualified?'WATCH ONLY · NOT LOADABLE':'LOAD APPROVED SIGNAL SETTINGS'}</button><strong role='status'>{loadStatus}</strong></div>
  </div>
 </section>;
};

type TMobileIconGuide = {
    handleTabChange: (active_number: number) => void;
};

// Keep below-the-fold dashboard modules out of the initial render and defer
// their code chunks until the user approaches them. Browsers without
// IntersectionObserver retain the normal eager-render fallback.
const DeferredDashboardModule = ({ children }: { children: React.ReactNode }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const node = containerRef.current;
        if (!node) return;
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
            return;
        }
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                setVisible(true);
                observer.disconnect();
            }
        }, { rootMargin: '600px 0px' });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    return (
        <div ref={containerRef} style={{ minHeight: visible ? undefined : 180 }}>
            {visible ? (
                <React.Suspense fallback={<div role='status' aria-live='polite' className='ta-module-loading'>Loading module…</div>}>
                    {children}
                </React.Suspense>
            ) : (
                <div className='ta-module-loading' aria-hidden='true' />
            )}
        </div>
    );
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
                    <div className='ta-dashboard-upgrade'><DeferredDashboardModule><PremiumOnboarding isLoggedIn={client.is_logged_in} isDemoAccount={!!client.is_virtual} onNavigate={handleTabChange} /></DeferredDashboardModule><DeferredDashboardModule><CommandCenter onOpenAlphaBot={() => handleTabChange(DBOT_TABS.ALPHA_BOT)} /></DeferredDashboardModule><DeferredDashboardModule><BacktestingLab /></DeferredDashboardModule><DeferredDashboardModule><AcademyCommunity /></DeferredDashboardModule><SignalCenter onLoaded={() => handleTabChange(DBOT_TABS.BOT_BUILDER)}/><nav className='ta-module-navigation'><h3>MODULE NAVIGATION</h3><div className='ta-module-navigation__grid'>{[['Bot Builder',DBOT_TABS.BOT_BUILDER],['Charts',DBOT_TABS.CHART],['Tutorials',DBOT_TABS.TUTORIAL],['Trade Assassin Free Bots',DBOT_TABS.FREE_BOTS],['AI Market Scanner',DBOT_TABS.MARKET_SCANNER],['Digit Intelligence',DBOT_TABS.TRADE_ASSASSIN_DIGIT_INTELLIGENCE],['Alpha Bot',DBOT_TABS.ALPHA_BOT]].map(([label,tab])=><button type='button' key={label} onClick={()=>handleTabChange(tab as number)}>{label}</button>)}</div></nav></div>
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
