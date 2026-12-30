import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_APP_ID = Deno.env.get("DERIV_APP_ID") ?? "";
const ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
const PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
const SYMBOLS = new Set(["1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V","R_10","R_25","R_50","R_75","R_100"]);
const VERSION = "technical-indicators-server-1.0.0";
type R = Record<string, unknown>;
const json = (body: unknown, status = 200, origin = "") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type":"application/json", "Cache-Control":"no-store",
    "Access-Control-Allow-Origin":origin, "Access-Control-Allow-Headers":"authorization, content-type",
    "Access-Control-Allow-Methods":"POST, OPTIONS", "Vary":"Origin" },
});
const mean = (v:number[]) => v.reduce((a,b)=>a+b,0)/v.length;
function ema(v:number[],p:number) { const k=2/(p+1); return v.slice(1).reduce((a,x)=>a+k*(x-a),v[0]); }
function rsi(v:number[]) {
  let gains=0,losses=0;
  for(let i=v.length-14;i<v.length;i++){const d=v[i]-v[i-1];if(d>0)gains+=d;else losses-=d;}
  if(losses===0)return gains===0?50:100;
  const rs=gains/losses; return 100-100/(1+rs);
}
function analyze(quotes:number[]) {
  if(quotes.length<60||quotes.some(x=>!Number.isFinite(x)||x<=0))return null;
  const e9=ema(quotes.slice(-90),9),e21=ema(quotes.slice(-120),21),e50=ema(quotes.slice(-180),50);
  const fast=ema(quotes.slice(-90),12),slow=ema(quotes.slice(-120),26),line=fast-slow;
  const history=quotes.slice(-35).map((_,i,a)=>{
    const end=quotes.length-a.length+i+1, w=quotes.slice(Math.max(0,end-26),end);
    return ema(w,12)-ema(w,26);
  });
  const macd=line-ema(history,9), middle=mean(quotes.slice(-20)), momentum=rsi(quotes), last=quotes.at(-1)!;
  const bullish=e9>e21&&e21>e50&&macd>0&&last>middle&&momentum>=50&&momentum<=72;
  const bearish=e9<e21&&e21<e50&&macd<0&&last<middle&&momentum<=50&&momentum>=28;
  if(!bullish&&!bearish)return null;
  const moves=quotes.slice(-15).slice(1).map((x,i)=>x-quotes.slice(-15)[i]);
  const total=moves.reduce((s,x)=>s+Math.abs(x),0);
  const efficiency=total===0?0:Math.min(100,Math.abs(moves.reduce((s,x)=>s+x,0))/total*100);
  return { direction:bullish?"RISE":"FALL", contractType:bullish?"CALL":"PUT",
    score:Math.min(100,83+(efficiency>=60?5:0)), entryPrice:last,
    evidence:{ema9:e9,ema21:e21,ema50:e50,rsi14:momentum,macdHistogram:macd,
      bollingerMiddle:middle,trendEfficiency14:efficiency} };
}
function b64(bytes:Uint8Array){let s="";for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
async function sign(payload:R) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(SERVICE_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const body=b64(new TextEncoder().encode(JSON.stringify(payload)));
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(body));
  return body+"."+b64(new Uint8Array(sig));
}
async function accountKey(id:string) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(SERVICE_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(id));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
async function wsCall(ws:WebSocket,request:R,id:number,type:string):Promise<R>{
  return await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("deriv_timeout")),7000);
    const listener=(event:MessageEvent)=>{let m:R;try{m=JSON.parse(String(event.data));}catch{return;}
      if(Number(m.req_id)!==id)return;clearTimeout(timer);ws.removeEventListener("message",listener);
      if(m.error||m.msg_type!==type)reject(new Error("deriv_"+type+"_rejected"));else resolve(m);};
    ws.addEventListener("message",listener);ws.send(JSON.stringify({...request,req_id:id}));
  });
}
async function ticks(symbol:string) {
  const ws=new WebSocket(PUBLIC_WS);
  try {
    await new Promise<void>((resolve,reject)=>{const t=setTimeout(()=>reject(new Error("ws_connect_timeout")),6000);
      ws.onopen=()=>{clearTimeout(t);resolve();};ws.onerror=()=>{clearTimeout(t);reject(new Error("ws_connect_failed"));};});
    const active=await wsCall(ws,{active_symbols:"full"},301,"active_symbols");
    const markets=Array.isArray(active.active_symbols)?active.active_symbols as R[]:[];
    if(!markets.some(x=>x.underlying_symbol===symbol))throw new Error("market_not_active");
    const history=await wsCall(ws,{ticks_history:symbol,end:"latest",style:"ticks",count:180},302,"history");
    const h=history.history as R|undefined, prices=Array.isArray(h?.prices)?h!.prices.map(Number):[];
    const times=Array.isArray(h?.times)?h!.times.map(Number):[];
    if(prices.length<60||prices.length!==times.length||prices.some(x=>!Number.isFinite(x)||x<=0)||
      times.some((x,i)=>!Number.isFinite(x)||(i>0&&x<=times[i-1])))throw new Error("invalid_tick_window");
    const age=Date.now()/1000-times.at(-1)!;
    if(age < -3||age>15)throw new Error("stale_market_data");
    return {quotes:prices,tickEpoch:times.at(-1)!};
  } finally {try{ws.close();}catch{/* noop */}}
}
Deno.serve(async(req:Request)=>{
  const origin=req.headers.get("origin")??"",cors=ALLOWED_ORIGINS.has(origin)?origin:"";
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":cors,
    "Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}});
  if(req.method!=="POST")return json({error:"method_not_allowed"},405,cors);
  if(!SUPABASE_URL||!SERVICE_KEY)return json({error:"indicator_service_not_configured"},503,cors);
  const token=req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()??"";
  if(token.length<20||token.length>4096)return json({error:"deriv_auth_required"},401,cors);
  let body:R;try{const raw=await req.text();if(raw.length>2000)return json({error:"payload_too_large"},413,cors);
    const parsed=JSON.parse(raw);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error();
    body=parsed as R;}catch{return json({error:"invalid_json"},400,cors);}
  const accountId=typeof body.accountId==="string"?body.accountId:"";
  const sessionId=typeof body.sessionId==="string"?body.sessionId:"";
  const symbol=typeof body.symbol==="string"?body.symbol:"";
  if(!accountId||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)||!SYMBOLS.has(symbol))return json({error:"invalid_indicator_request"},400,cors);
  try {
    const headers:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json"};
    if(DERIV_APP_ID)headers["Deriv-App-ID"]=DERIV_APP_ID;
    const a=await fetch(ACCOUNTS_URL,{headers,signal:AbortSignal.timeout(8000)});
    if(!a.ok)return json({error:"deriv_account_verification_failed"},a.status===401?401:502,cors);
    const ap=await a.json() as R,accounts=Array.isArray(ap.data)?ap.data as R[]:[];
    if(!accounts.some(x=>x.account_id===accountId&&x.account_type==="demo"&&x.status==="active"))
      return json({error:"active_demo_account_required"},403,cors);
    const key=await accountKey(accountId);
    const q=new URLSearchParams({select:"id,state,environment,heartbeat_at,stop_loss,target_profit,realized_pnl",
      id:"eq."+sessionId,account_key:"eq."+key,limit:"1"});
    const sr=await fetch(SUPABASE_URL+"/rest/v1/alpha_bot_sessions?"+q,{headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY},signal:AbortSignal.timeout(7000)});
    if(!sr.ok)return json({error:"session_lookup_failed"},502,cors);
    const sessions=await sr.json() as R[],s=sessions[0],now=Date.now(),heartbeat=Date.parse(String(s?.heartbeat_at??""));
    if(!s||s.state!=="running"||s.environment!=="demo"||!Number.isFinite(heartbeat)||now-heartbeat>60000||heartbeat>now+5000)
      return json({error:"active_demo_session_required"},403,cors);
    if(Number(s.realized_pnl)<=-Number(s.stop_loss)||Number(s.realized_pnl)>=Number(s.target_profit))
      return json({error:"session_risk_boundary_reached"},409,cors);
    const market=await ticks(symbol),signal=analyze(market.quotes);
    if(!signal)return json({error:"no_aligned_indicator_signal"},200,cors);
    const issuedAt=Date.now(),expiresAt=issuedAt+10000;
    const payload={source:"technical-indicators",version:VERSION,accountKey:key,sessionId,symbol,
      direction:signal.direction,contractType:signal.contractType,score:signal.score,
      entryPrice:signal.entryPrice,tickEpoch:market.tickEpoch,issuedAt,expiresAt};
    const authorization=await sign(payload);
    return json({authorized:true,environment:"demo",source:"technical-indicators",version:VERSION,
      direction:signal.direction,contractType:signal.contractType,score:signal.score,
      entryPrice:signal.entryPrice,tickEpoch:market.tickEpoch,issuedAt,expiresAt,authorization,
      note:"Heuristic indicator score is not a calibrated probability. This token authorizes indicator review only; it does not reserve stake or authorize a purchase."},200,cors);
  } catch(error) {
    const reason = error instanceof Error ? error.message : "";
    const known = new Set(["deriv_timeout","deriv_history_rejected","deriv_active_symbols_rejected",
      "ws_connect_timeout","ws_connect_failed","market_not_active","invalid_tick_window",
      "stale_market_data"]);
    const safeReason = known.has(reason) ? reason : "indicator_validation_failed";
    const status = safeReason === "indicator_validation_failed" ? 502 : 409;
    return json({error:safeReason},status,cors);
  }
});
