import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const URL=Deno.env.get("SUPABASE_URL")??"",KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"",APP=Deno.env.get("DERIV_APP_ID")??"";
const ACCOUNTS="https://api.derivws.com/trading/v1/options/accounts",WS_URL="wss://api.derivws.com/trading/v1/options/ws/public";
const ORIGINS=new Set(["https://mrtradeassassin.vercel.app"]);
type R=Record<string,unknown>;
const json=(body:unknown,status=200,origin="")=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}});
function decode(s:string){const x=s.replace(/-/g,"+").replace(/_/g,"/");return Uint8Array.from(atob(x.padEnd(Math.ceil(x.length/4)*4,"=")),c=>c.charCodeAt(0));}
async function verify(token:unknown,accountKey:string,sessionId:string,symbol:string){
 if(typeof token!=="string"||token.length>4000)return null;const p=token.split(".");if(p.length!==2)return null;
 let body:R;try{body=JSON.parse(new TextDecoder().decode(decode(p[0]))) as R;}catch{return null;}
 const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(KEY),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 let ok=false;try{ok=await crypto.subtle.verify("HMAC",k,decode(p[1]),new TextEncoder().encode(p[0]));}catch{return null;}
 const now=Date.now(),issued=Number(body.issuedAt),expires=Number(body.expiresAt),tickAge=now/1000-Number(body.tickEpoch);
 if(!ok||body.source!=="technical-indicators"||body.version!=="technical-indicators-server-1.0.0"||body.accountKey!==accountKey||body.sessionId!==sessionId||body.symbol!==symbol||
   !["RISE","FALL"].includes(String(body.direction))||body.contractType!==(body.direction==="RISE"?"CALL":"PUT")||
   !Number.isFinite(Number(body.score))||Number(body.score)<0||Number(body.score)>100||
   !Number.isFinite(Number(body.entryPrice))||Number(body.entryPrice)<=0||!Number.isFinite(Number(body.tickEpoch))||
   !Number.isFinite(issued)||!Number.isFinite(expires)||issued>now+5000||now-issued>10000||expires<=now||expires-issued>10000)return null;
 return body;
}
async function accountKey(id:string){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const d=await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(id));return Array.from(new Uint8Array(d),b=>b.toString(16).padStart(2,"0")).join("");}
async function proposal(symbol:string,contract:string,stake:number,currency:string){
 const ws=new WebSocket(WS_URL);try{
  await new Promise<void>((resolve,reject)=>{const t=setTimeout(()=>reject(new Error("quote_connect_timeout")),6000);ws.onopen=()=>{clearTimeout(t);resolve();};ws.onerror=()=>{clearTimeout(t);reject(new Error("quote_connect_failed"));};});
  const id=crypto.getRandomValues(new Uint32Array(1))[0];const q=await new Promise<R>((resolve,reject)=>{const t=setTimeout(()=>reject(new Error("proposal_timeout")),7000);const listener=(e:MessageEvent)=>{let m:R;try{m=JSON.parse(String(e.data));}catch{return;}if(Number(m.req_id)!==id)return;clearTimeout(t);ws.removeEventListener("message",listener);if(m.error||m.msg_type!=="proposal")reject(new Error("proposal_rejected"));else resolve(m.proposal as R);};ws.addEventListener("message",listener);ws.send(JSON.stringify({req_id:id,proposal:1,amount:stake,basis:"stake",contract_type:contract,currency,duration:1,duration_unit:"t",underlying_symbol:symbol}));});
  return q;
 }finally{try{ws.close();}catch{/* noop */}}
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")??"",cors=ORIGINS.has(origin)?origin:"";
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":cors,"Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405,cors);
 if(!URL||!KEY)return json({error:"service_not_configured"},503,cors);
 const bearer=req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()??"";
 if(bearer.length<20||bearer.length>4096)return json({error:"deriv_auth_required"},401,cors);
 let b:R;try{const raw=await req.text();if(raw.length>5000)return json({error:"payload_too_large"},413,cors);b=JSON.parse(raw) as R;}catch{return json({error:"invalid_json"},400,cors);}
 const accountId=typeof b.accountId==="string"?b.accountId:"",sessionId=typeof b.sessionId==="string"?b.sessionId:"",symbol=typeof b.symbol==="string"?b.symbol:"",stake=Number(b.stake),currency=typeof b.currency==="string"?b.currency.toUpperCase():"",idem=typeof b.idempotencyKey==="string"?b.idempotencyKey:"";
 if(!accountId||accountId.length>64||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)||!["1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V","R_10","R_25","R_50","R_75","R_100"].includes(symbol)||
   !Number.isFinite(stake)||stake<=0||!/^[A-Z]{3,8}$/.test(currency)||!/^[A-Za-z0-9:_-]{16,128}$/.test(idem))return json({error:"invalid_indicator_proposal_request"},400,cors);
 try{
  const key=await accountKey(accountId),auth=await verify(b.authorization,key,sessionId,symbol);if(!auth)return json({error:"indicator_authorization_invalid_or_expired"},403,cors);
  const headers:Record<string,string>={Authorization:"Bearer "+bearer,Accept:"application/json"};if(APP)headers["Deriv-App-ID"]=APP;
  const ar=await fetch(ACCOUNTS,{headers,signal:AbortSignal.timeout(8000)});if(!ar.ok)return json({error:"deriv_account_verification_failed"},ar.status===401?401:502,cors);
  const ap=await ar.json() as R,accounts=Array.isArray(ap.data)?ap.data as R[]:[];
  const acc=accounts.find(x=>x.account_id===accountId&&x.account_type==="demo"&&x.status==="active");if(!acc)return json({error:"active_demo_account_required"},403,cors);
  if(String(acc.currency??"").toUpperCase()!==currency)return json({error:"demo_currency_mismatch"},403,cors);
  const qs=new URLSearchParams({select:"id,state,environment,heartbeat_at,stop_loss,target_profit,realized_pnl,max_stake,max_combined_exposure,open_exposure,currency",id:"eq."+sessionId,account_key:"eq."+key,limit:"1"});
  const sr=await fetch(URL+"/rest/v1/alpha_bot_sessions?"+qs,{headers:{apikey:KEY,Authorization:"Bearer "+KEY},signal:AbortSignal.timeout(7000)});
  if(!sr.ok)return json({error:"session_lookup_failed"},502,cors);const rows=await sr.json() as R[],s=rows[0],hb=Date.parse(String(s?.heartbeat_at??"")),now=Date.now();
  if(!s||s.environment!=="demo"||s.state!=="running"||s.currency!==currency||!Number.isFinite(hb)||now-hb>60000||hb>now+5000)return json({error:"active_demo_session_required"},403,cors);
  if(Number(s.realized_pnl)<=-Number(s.stop_loss)||Number(s.realized_pnl)>=Number(s.target_profit)||stake>Number(s.max_stake)||Number(s.open_exposure)+stake>Number(s.max_combined_exposure))return json({error:"session_risk_limit_reached"},409,cors);
  const contract=String(auth.contractType),p=await proposal(symbol,contract,stake,currency),ask=Number(p.ask_price),payout=Number(p.payout),pid=typeof p.id==="string"?p.id:"",expirySec=Number(p.date_expiry);
  const expiry=new Date(expirySec*1000).toISOString();
  if(!pid||!Number.isFinite(ask)||ask<=0||!Number.isFinite(payout)||payout<=ask||!Number.isFinite(expirySec)||expirySec*1000<=Date.now()||expirySec*1000-Date.now()>120000)return json({error:"invalid_live_indicator_proposal"},409,cors);
  const rpc=await fetch(URL+"/rest/v1/rpc/alpha_bot_reserve_indicator_purchase",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:JSON.stringify({
   p_account_key:key,p_session_id:sessionId,p_idempotency_key:idem,p_symbol:symbol,p_contract_code:contract,p_proposal_id:pid,
   p_stake:stake,p_buy_price:ask,p_payout:payout,p_currency:currency,p_proposal_expires_at:expiry,
   p_indicator_version:String(auth.version),p_indicator_score:Number(auth.score),p_indicator_entry_price:Number(auth.entryPrice),p_indicator_tick_epoch:Math.floor(Number(auth.tickEpoch))
  }),signal:AbortSignal.timeout(8000)});
  if(!rpc.ok)return json({error:"indicator_reservation_rejected"},409,cors);const reservation=await rpc.json() as R;
  if(typeof reservation.trade_id!=="string"||reservation.status!=="proposal_approved"||reservation.stake_reserved!==true||reservation.execution_authorized!==false)return json({error:"indicator_reservation_unverified"},409,cors);
  return json({environment:"demo",source:"technical-indicators",reservation,executionAuthorized:false,stakeReserved:true,quote:{symbol,contractType:contract,stake,askPrice:ask,payout,currency,proposalId:pid,quoteExpiresAt:expiry}},200,cors);
 }catch(error){return json({error:"indicator_proposal_failed",reason:error instanceof Error?error.message:"unknown"},502,cors);}
});
