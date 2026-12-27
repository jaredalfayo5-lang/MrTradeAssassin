import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { validateContiguousTickWindow } from "./tick-window-validation.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
const FAMILIES = new Set(["rise-fall","over-under","even-odd","matches-differs"]);
const LOOKBACK = 20, FEATURE_COUNT = 76, HORIZON = 1;
const MIN_TICKS = LOOKBACK + HORIZON + 2;
const rateLimits = new Map<string, number>();

type RecordValue = Record<string, unknown>;
type Family = "rise-fall" | "over-under" | "even-odd" | "matches-differs";
type Artifact = {
  family: Family; weights: number[] | number[][];
  normalization?: { mean: number[]; scale: number[] };
  temperature?: number; model_version?: string;
};
const json = (body: unknown, status = 200, origin = "") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" },
});
const clamp = (v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
const sigmoid=(v:number)=>1/(1+Math.exp(-clamp(v,-20,20)));
function softmax(values:number[]) {
  const max=Math.max(...values), exps=values.map(v=>Math.exp(clamp(v-max,-30,0))), total=exps.reduce((a,b)=>a+b,0)||1;
  return exps.map(v=>v/total);
}
function digit(quote:number,decimals:number) {
  const value=quote.toFixed(decimals);
  return Number(value[value.length-1]);
}
function buildFeatures(quotes:number[],decimals:number) {
  const window=quotes.slice(-(LOOKBACK+1));
  if(window.length!==LOOKBACK+1) throw new Error("insufficient_tick_window");
  const scale=Math.max(1e-12,window[window.length-1]);
  const returns=window.slice(1).map((v,i)=>clamp((v-window[i])/scale*10000,-8,8));
  const result=returns.slice(-12); while(result.length<12)result.unshift(0);
  const recent=returns.slice(-10),mean=recent.reduce((a,b)=>a+b,0)/Math.max(1,recent.length);
  const variance=recent.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,recent.length);
  const lagDigits=window.slice(-5).map(v=>digit(v,decimals)); while(lagDigits.length<5)lagDigits.unshift(0);
  const oneHot=lagDigits.flatMap(d=>Array.from({length:10},(_,i)=>d===i?1:0));
  const counts=Array(10).fill(0); for(const q of window)counts[digit(q,decimals)]++;
  const frequencies=counts.map(n=>n/window.length);
  const high=Math.max(...window),low=Math.min(...window),range=Math.max(1e-12,high-low);
  return [...result,mean,Math.sqrt(variance),(window[window.length-1]-low)/range,...oneHot,...frequencies,(window[window.length-1]-window[0])/scale*1000];
}
function b64url(bytes:Uint8Array) {
  let binary=""; for(const b of bytes)binary+=String.fromCharCode(b);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function signAttestation(payload:RecordValue) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(SERVICE_KEY),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const encoded=b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(encoded));
  return encoded+"."+b64url(new Uint8Array(sig));
}
function wsRequest(ws:WebSocket,request:RecordValue,reqId:number,expectedType:string,timeoutMs=7000):Promise<RecordValue> {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("deriv_market_data_timeout")),timeoutMs);
    const listener=(event:MessageEvent)=>{
      let msg:RecordValue; try{msg=JSON.parse(String(event.data));}catch{return;}
      if(Number(msg.req_id)!==reqId)return;
      if(msg.error){clearTimeout(timer);ws.removeEventListener("message",listener);reject(new Error("deriv_market_data_rejected"));return;}
      if(msg.msg_type===expectedType){clearTimeout(timer);ws.removeEventListener("message",listener);resolve(msg);}
    };
    ws.addEventListener("message",listener);
    ws.send(JSON.stringify({...request,req_id:reqId}));
  });
}
async function getMarketTicks(symbol:string):Promise<{quotes:number[];decimals:number;pipSize:number;latestEpoch:number}> {
  const ws=new WebSocket(DERIV_WS);
  try {
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("deriv_connection_timeout")),7000);
      ws.onopen=()=>{clearTimeout(timer);resolve();}; ws.onerror=()=>{clearTimeout(timer);reject(new Error("deriv_connection_failed"));};
    });
    const active=await wsRequest(ws,{active_symbols:"full"},11,"active_symbols");
    const markets=Array.isArray(active.active_symbols)?active.active_symbols as RecordValue[]:[];
    const selected=markets.find(item=>item.underlying_symbol===symbol);
    if(!selected)throw new Error("market_not_active");
    const pipSize=Number(selected.pip_size);
    if(!Number.isFinite(pipSize)||pipSize<=0)throw new Error("market_pip_size_unavailable");
    const decimals=Math.round(-Math.log10(pipSize));
    if(decimals<0||decimals>10||Math.abs(pipSize-10**-decimals)>pipSize*1e-8)throw new Error("invalid_market_precision");
    const history=await wsRequest(ws,{ticks_history:symbol,end:"latest",style:"ticks",count:MIN_TICKS},12,"history");
    const data=history.history as RecordValue|undefined;
    const prices=Array.isArray(data?.prices)?data!.prices.map(Number):[];
    const times=Array.isArray(data?.times)?data!.times.map(Number):[];
    if(prices.length<MIN_TICKS||prices.length!==times.length||prices.some(v=>!Number.isFinite(v)||v<=0)||
       times.some((v,i)=>!Number.isFinite(v)||(i>0&&v<=times[i-1])))throw new Error("insufficient_or_invalid_tick_history");
    const tickWindow=validateContiguousTickWindow(times,LOOKBACK+1);
    if(!tickWindow.valid)throw new Error("non_contiguous_inference_tick_window:"+tickWindow.reason);
    const latestEpoch=times[times.length-1];
    const tickAgeSeconds=Date.now()/1000-latestEpoch;
    if(tickAgeSeconds < -3 || tickAgeSeconds > 30)throw new Error("market_tick_data_stale");
    return {quotes:prices.slice(-MIN_TICKS),decimals,pipSize,latestEpoch};
  } finally { try{ws.close();}catch{/* noop */} }
}
async function loadValidatedModels():Promise<RecordValue[]> {
  const response=await fetch(SUPABASE_URL+"/rest/v1/rpc/get_validated_training_models",{
    method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json"},body:"{}",
    signal:AbortSignal.timeout(8000),
  });
  if(!response.ok)throw new Error("validated_model_registry_unavailable");
  const result=await response.json();
  if(Array.isArray(result))return result as RecordValue[];
  if(result&&typeof result==="object"&&Array.isArray((result as RecordValue).models))return (result as RecordValue).models as RecordValue[];
  throw new Error("invalid_model_registry_response");
}
function validateArtifact(model:RecordValue,family:Family,decimals:number,pipSize:number):Artifact|null {
  const parts=String(model.model_name??"").split(":");
  const artifact=model.artifact as Artifact|undefined, schema=model.feature_schema as RecordValue|undefined;
  const validation=model.validation_summary as RecordValue|undefined;
  if(parts.length!==2||parts[0]!==family||!parts[1]||!artifact||artifact.family!==family||
    validation?.passed!==true||schema?.features!==FEATURE_COUNT||schema?.feature_version!=="compact-v1"||
    schema?.horizon!==HORIZON||schema?.decimals!==decimals||
    !Number.isFinite(Number(schema?.pip_size))||Number(schema?.pip_size)<=0||
    Math.abs(Number(schema?.pip_size)-pipSize)>Math.max(1e-12,pipSize*1e-8))return null;
  const accuracy=Number(validation.meanAccuracy),brier=Number(validation.meanBrier);
  const maxBrier=family==="matches-differs"?2:1;
  if(!Number.isFinite(accuracy)||accuracy<0||accuracy>1||!Number.isFinite(brier)||brier<0||brier>maxBrier)return null;
  const norm=artifact.normalization;
  if(!norm||!Array.isArray(norm.mean)||!Array.isArray(norm.scale)||norm.mean.length!==FEATURE_COUNT||
    norm.scale.length!==FEATURE_COUNT||!norm.mean.every(Number.isFinite)||!norm.scale.every(v=>Number.isFinite(v)&&v>0))return null;
  if(family==="matches-differs"){
    if(!Array.isArray(artifact.weights)||artifact.weights.length!==10||
      !(artifact.weights as number[][]).every(row=>Array.isArray(row)&&row.length===FEATURE_COUNT+1&&row.every(Number.isFinite)))return null;
  }else if(!Array.isArray(artifact.weights)||artifact.weights.length!==FEATURE_COUNT+1||
    !(artifact.weights as number[]).every(Number.isFinite))return null;
  return {...artifact,validation_summary:validation,model_version:String(model.model_version??artifact.model_version??"") } as Artifact;
}
function infer(artifact:Artifact,family:Family,quotes:number[],decimals:number) {
  const raw=buildFeatures(quotes,decimals),norm=artifact.normalization!;
  if(raw.length!==FEATURE_COUNT)throw new Error("feature_schema_mismatch");
  const x=raw.map((v,i)=>clamp((v-norm.mean[i])/Math.max(1e-6,norm.scale[i]),-5,5));
  const temp=clamp(Number(artifact.temperature||1),0.5,3);
  let direction="",barrier:string|undefined,probability=0,contractCode="";
  if(family==="matches-differs"){
    const weights=artifact.weights as number[][];
    const probabilities=softmax(weights.map(row=>(row[0]+x.reduce((s,v,i)=>s+v*row[i+1],0))/temp));
    const predicted=probabilities.indexOf(Math.max(...probabilities));
    if(probabilities[predicted]>=0.18){direction="matches";contractCode="DIGITMATCH";barrier=String(predicted);probability=probabilities[predicted];}
    else{direction="differs";contractCode="DIGITDIFF";barrier=String(predicted);probability=1-probabilities[predicted];}
  }else{
    const weights=artifact.weights as number[];
    const p=sigmoid((weights[0]+x.reduce((s,v,i)=>s+v*weights[i+1],0))/temp);
    if(family==="rise-fall"){
      if(p>=0.62){direction="rise";contractCode="CALL";probability=p;}
      else if(p<=0.38){direction="fall";contractCode="PUT";probability=1-p;}
    }else if(family==="over-under"){
      if(p>=0.60){direction="over";contractCode="DIGITOVER";barrier="4";probability=p;}
      else if(p<=0.40){direction="under";contractCode="DIGITUNDER";barrier="5";probability=1-p;}
    }else{
      if(p>=0.60){direction="even";contractCode="DIGITEVEN";probability=p;}
      else if(p<=0.40){direction="odd";contractCode="DIGITODD";probability=1-p;}
    }
  }
  if(!direction)return null;
  return {direction,barrier:barrier??null,contractCode,probability,modelVersion:artifact.model_version??"",validationAccuracy:Number((artifact as any).validation_summary?.meanAccuracy),validationBrier:Number((artifact as any).validation_summary?.meanBrier)};
}

Deno.serve(async(req:Request)=>{
  const origin=req.headers.get("origin")??"",corsOrigin=ALLOWED_ORIGINS.has(origin)?origin:"";
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":corsOrigin,"Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}});
  if(req.method!=="POST")return json({error:"method_not_allowed"},405,corsOrigin);
  if(!SUPABASE_URL||!SERVICE_KEY)return json({error:"inference_not_configured"},503,corsOrigin);
  const token=req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()??"";
  if(token.length<20||token.length>4096)return json({error:"deriv_auth_required"},401,corsOrigin);
  let body:RecordValue;
  try{const raw=await req.text();if(raw.length>2000)return json({error:"payload_too_large"},413,corsOrigin);
    const parsed:unknown=JSON.parse(raw);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return json({error:"invalid_json_object"},400,corsOrigin);body=parsed as RecordValue;
  }catch{return json({error:"invalid_json"},400,corsOrigin);}
  const accountId=typeof body.accountId==="string"?body.accountId.trim():"";
  const symbol=typeof body.symbol==="string"?body.symbol:"";
  const family=body.family as Family;
  const sessionId=typeof body.sessionId==="string"?body.sessionId:"";
  if(!accountId||accountId.length>64||!/^[A-Z0-9_]{2,32}$/.test(symbol)||!FAMILIES.has(family)||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId))
    return json({error:"invalid_inference_request"},400,corsOrigin);
  try{
    const accountResponse=await fetch("https://api.derivws.com/trading/v1/options/accounts",{
      headers:{Authorization:"Bearer "+token,Accept:"application/json"},signal:AbortSignal.timeout(8000)});
    if(!accountResponse.ok)return json({error:"deriv_auth_invalid"},401,corsOrigin);
    const accountPayload=await accountResponse.json() as RecordValue;
    const accounts=Array.isArray(accountPayload.data)?accountPayload.data as RecordValue[]:[];
    const account=accounts.find(a=>a.account_id===accountId&&a.account_type==="demo"&&a.status==="active");
    if(!account)return json({error:"active_demo_account_required"},403,corsOrigin);
    const keyMaterial=await crypto.subtle.importKey("raw",new TextEncoder().encode(SERVICE_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const digest=await crypto.subtle.sign("HMAC",keyMaterial,new TextEncoder().encode(accountId));
    const accountKey=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    const sessionParams=new URLSearchParams({select:"id,state,environment,heartbeat_at",id:`eq.${sessionId}`,account_key:`eq.${accountKey}`,limit:"1"});
    const sessionResponse=await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_sessions?${sessionParams}`,{
      headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY},signal:AbortSignal.timeout(7000)});
    if(!sessionResponse.ok)return json({error:"session_verification_unavailable"},502,corsOrigin);
    const sessions=await sessionResponse.json() as RecordValue[];
    const session=sessions[0];
    const heartbeat=Date.parse(String(session?.heartbeat_at??""));
    if(!session||session.environment!=="demo"||session.state!=="running"||
       !Number.isFinite(heartbeat)||Date.now()-heartbeat>60_000||heartbeat>Date.now()+5000)
      return json({error:"active_demo_session_required"},409,corsOrigin);
    const rateKey=accountKey+":"+sessionId+":"+symbol+":"+family,now=Date.now(),last=rateLimits.get(rateKey)??0;
    if(now-last<900)return json({error:"inference_rate_limited"},429,corsOrigin);
    if(rateLimits.size>3000)rateLimits.clear();rateLimits.set(rateKey,now);
    const [market,registry]=await Promise.all([getMarketTicks(symbol),loadValidatedModels()]);
    const model=registry.find(item=>String(item.model_name??"").split(":")[1]===symbol&&String(item.model_name??"").split(":")[0]===family);
    if(!model)return json({error:"no_approved_model_for_market_contract"},409,corsOrigin);
    const artifact=validateArtifact(model,family,market.decimals,market.pipSize);
    if(!artifact)return json({error:"model_failed_runtime_validation"},409,corsOrigin);
    const prediction=infer(artifact,family,market.quotes,market.decimals);
    if(!prediction)return json({status:"hold",reason:"no_contract_specific_probability_threshold_met",executionAuthorized:false},200,corsOrigin);
    const issuedAt=Date.now();
    const attestation=await signAttestation({v:1,accountKey,sessionId,symbol,family,...prediction,issuedAt,marketEpoch:market.latestEpoch});
    return json({status:"candidate",candidate:{
      sessionId,symbol,family,...prediction,
      // The browser contract is named contractType; the attestation retains
      // contractCode because the proposal gate verifies that signed field.
      contractType:prediction.contractCode,
      marketEpoch:market.latestEpoch,issuedAt,attestation,
    },executionAuthorized:false,source:"server_validated_registry_and_deriv_ticks"},200,corsOrigin);
  }catch(error){
    const reason=error instanceof Error?error.message:"inference_failed";
    return json({error:"inference_failed",reason},502,corsOrigin);
  }
});
