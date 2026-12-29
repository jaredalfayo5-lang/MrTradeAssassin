import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { compareSequentialBaselines } from "./baseline-comparison.ts";
import { compareRiseFallBaselinesWithTies } from "./rise-fall-baseline.ts";
import { buildOneTickSampleIndices } from "./sample-alignment.ts";
import { evaluateWalkForwardGate } from "./validation-gate.ts";
import { buildCompactV1Features } from "./shared/compact-v1-features.ts";

const URL = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SYMBOLS = ["1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V","R_10","R_25","R_50","R_75","R_100"];
const LOOKBACK = 20;
const HORIZON = 1;
// Version every retraining candidate separately. A rejected challenger must never overwrite or deactivate a validated champion.
const VERSION = "walkforward-logistic-v17-inner-tuned-l2-epochs-one-tick";
const TRAINING_TICK_LIMIT = 3000;
const FEATURE_COUNT = 76;
// Keep validated artifacts out of the live registry until the matching frontend inference build is READY in production.
const RUNTIME_FEATURE_SCHEMA_READY = true;
// Independently verified against the READY production frontend deployment.
// The shared feature, calibration, artifact compatibility and inference files
// have identical Git blob SHAs in production commit 357b553 and this source.
const RUNTIME_FEATURE_SCHEMA_VERIFIED_AGAINST = "357b55338cbe83f21b3e05f4bbcd9900879b4859";
const RUNTIME_FEATURE_SCHEMA_VERIFIED_FEATURE_BLOB = "0bac3d0ffd172bb3a349eae67ac91356e9797ba6";

async function rpc(name: string, body: Record<string, unknown>) {
  const response = await fetch(URL + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(name + " failed (" + response.status + "): " + raw.slice(0, 300));
  return raw ? JSON.parse(raw) : null;
}
const DERIV_WS = "wss://api.derivws.com/trading/v1/options/ws/public";

async function fetchPipSizes(): Promise<Map<string, number>> {
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(DERIV_WS);
    let settled = false;
    const finish = (error?: Error, value?: Map<string, number>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { ws.close(); } catch {}
      if (error) reject(error);
      else resolve(value || new Map());
    };
    const timeout = setTimeout(() => finish(new Error("Deriv active-symbol metadata request timed out.")), 12000);
    ws.onopen = () => ws.send(JSON.stringify({ active_symbols: "full", req_id: 1 }));
    ws.onmessage = event => {
      let message: any;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (Number(message.req_id) !== 1) return;
      if (message.error) return finish(new Error(String(message.error.message || "Deriv metadata request failed.")));
      if (message.msg_type !== "active_symbols" || !Array.isArray(message.active_symbols)) return;
      const values = new Map<string, number>();
      for (const item of message.active_symbols) {
        const symbol = String(item.underlying_symbol || "");
        const pipSize = Number(item.pip_size);
        if (symbol && Number.isFinite(pipSize) && pipSize > 0) values.set(symbol, pipSize);
      }
      finish(undefined, values);
    };
    ws.onerror = () => finish(new Error("Could not connect to Deriv for authoritative pip-size metadata."));
    ws.onclose = () => { if (!settled) finish(new Error("Deriv closed the metadata connection before responding.")); };
  });
}

function decimalsFromPipSize(pipSize: number): number | null {
  if (!Number.isFinite(pipSize) || pipSize <= 0) return null;
  const decimals = Math.round(-Math.log10(pipSize));
  if (decimals < 0 || decimals > 10) return null;
  const expected = 10 ** -decimals;
  return Math.abs(pipSize - expected) <= expected * 1e-8 ? decimals : null;
}
function digit(q: number, decimals: number) { const s = q.toFixed(decimals); return Number(s[s.length - 1]); }
function feature(q: number[], i: number, decimals: number) {
  return buildCompactV1Features(q.slice(i - LOOKBACK, i + 1), decimals);
}
function makeSamples(q: number[], family: string, decimals: number, featureRows: Map<number, number[]>, sampleIndices: number[]) {
  const out: {x:number[],y:number,index:number}[]=[];
  for(const i of sampleIndices){
    const d=digit(q[i+1], decimals);
    let y=0;
    if(family==="rise-fall") { if(q[i+HORIZON]===q[i]) continue; y=q[i+HORIZON]>q[i]?1:0; }
    else if(family==="over-under") y=d>4?1:0;
    else if(family==="even-odd") y=d%2===0?1:0;
    else y=d;
    const x=featureRows.get(i);
    if(x) out.push({x,y,index:i});
  }
  return out;
}
const sigmoid=(z:number)=>1/(1+Math.exp(-Math.max(-20,Math.min(20,z))));
type Scaler={mean:number[];scale:number[]};
function fitScaler(samples:{x:number[],y:number}[]):Scaler{
  const dim=samples[0]?.x.length||0,mean=Array(dim).fill(0),variance=Array(dim).fill(0);
  for(const sample of samples)for(let j=0;j<dim;j++)mean[j]+=sample.x[j]/samples.length;
  for(const sample of samples)for(let j=0;j<dim;j++)variance[j]+=(sample.x[j]-mean[j])**2/samples.length;
  return {mean,scale:variance.map(v=>Math.max(1e-6,Math.sqrt(v)))};
}
function applyScaler(samples:{x:number[],y:number}[],scaler:Scaler){
  return samples.map(sample=>({y:sample.y,x:sample.x.map((v,j)=>Math.max(-5,Math.min(5,(v-scaler.mean[j])/scaler.scale[j])))}));
}
function softmax(a:number[]) { const m=Math.max(...a),e=a.map(v=>Math.exp(Math.max(-30,Math.min(0,v-m)))),s=e.reduce((x,y)=>x+y,0)||1;return e.map(v=>v/s); }
function fitBinary(samples:{x:number[],y:number}[],epochs=8,l2=0.002) {
  const w=Array(samples[0].x.length+1).fill(0),rate=0.035;
  for(let ep=0;ep<epochs;ep++){
    const g=Array(w.length).fill(0);
    for(const s of samples){const p=sigmoid(w[0]+s.x.reduce((a,v,i)=>a+v*w[i+1],0)),e=p-s.y;g[0]+=e;for(let j=0;j<s.x.length;j++)g[j+1]+=e*s.x[j];}
    for(let j=0;j<w.length;j++)w[j]-=rate/samples.length*(g[j]+(j?l2*w[j]*samples.length:0));
  }
  return w;
}
function fitMulti(samples:{x:number[],y:number}[],classes=10,epochs=6,l2=0.002) {
  const dim=samples[0].x.length,w=Array.from({length:classes},()=>Array(dim+1).fill(0)),rate=0.025;
  for(let ep=0;ep<epochs;ep++){
    const g=w.map(row=>Array(row.length).fill(0));
    for(const s of samples){const p=softmax(w.map(row=>row[0]+s.x.reduce((a,v,i)=>a+v*row[i+1],0)));for(let c=0;c<classes;c++){const e=p[c]-(s.y===c?1:0);g[c][0]+=e;for(let j=0;j<dim;j++)g[c][j+1]+=e*s.x[j];}}
    for(let c=0;c<classes;c++)for(let j=0;j<w[c].length;j++)w[c][j]-=rate/samples.length*(g[c][j]+(j?l2*w[c][j]*samples.length:0));
  }
  return w;
}
function probBinary(w:number[],x:number[],temperature=1){return sigmoid((w[0]+x.reduce((a,v,i)=>a+v*w[i+1],0))/temperature);}
type TrainingConfig = { epochs: number; l2: number };
const TRAINING_CONFIGS: TrainingConfig[] = [
  { epochs: 4, l2: 0.0005 },
  { epochs: 8, l2: 0.002 },
  { epochs: 12, l2: 0.01 },
  { epochs: 16, l2: 0.05 },
];
function fitConfigured(samples:{x:number[],y:number}[],family:string,config:TrainingConfig) {
  return family==="matches-differs"
    ? fitMulti(samples,10,config.epochs,config.l2)
    : fitBinary(samples,config.epochs,config.l2);
}
function meanNegativeLogLoss(samples:{x:number[],y:number}[],model:number[]|number[][],family:string) {
  if(!samples.length) return Infinity;
  let loss=0;
  for(const sample of samples) {
    if(family==="matches-differs") {
      const probabilities=probMulti(model as number[][],sample.x);
      loss-=Math.log(Math.max(1e-12,probabilities[sample.y]));
    } else {
      const probability=probBinary(model as number[],sample.x);
      loss-=Math.log(Math.max(1e-12,sample.y?probability:1-probability));
    }
  }
  return loss/samples.length;
}
function selectTrainingConfig(
  fitSamples:{x:number[],y:number}[],
  selectionSamples:{x:number[],y:number}[],
  family:string,
):TrainingConfig {
  if(fitSamples.length<150||selectionSamples.length<80) throw new Error("insufficient_inner_training_partition");
  const selectionScaler=fitScaler(fitSamples);
  const normalizedFit=applyScaler(fitSamples,selectionScaler);
  const normalizedSelection=applyScaler(selectionSamples,selectionScaler);
  let best=TRAINING_CONFIGS[0],bestLoss=Infinity;
  for(const config of TRAINING_CONFIGS) {
    const candidate=fitConfigured(normalizedFit,family,config);
    const loss=meanNegativeLogLoss(normalizedSelection,candidate,family);
    if(Number.isFinite(loss)&&loss<bestLoss) { bestLoss=loss; best=config; }
  }
  return best;
}
function probMulti(w:number[][],x:number[],temperature=1){return softmax(w.map(row=>(row[0]+x.reduce((a,v,i)=>a+v*row[i+1],0))/temperature));}
function calibrationTemperature(samples:{x:number[],y:number}[],model:number[]|number[][],family:string){
  // The release gate explicitly requires a material Brier-score improvement.
  // Select temperature on the dedicated calibration partition by Brier score,
  // not log loss; the untouched chronological test fold still decides approval.
  const candidates=Array.from({length:51},(_,i)=>0.5+i*0.05);
  let best=1,bestBrier=Infinity;
  for(const temperature of candidates){
    let brier=0;
    for(const sample of samples){
      if(family==="matches-differs"){
        const probabilities=probMulti(model as number[][],sample.x,temperature);
        for(let c=0;c<10;c++){
          const target=sample.y===c?1:0;
          brier+=(probabilities[c]-target)**2/10;
        }
      }else{
        const probability=probBinary(model as number[],sample.x,temperature);
        brier+=(probability-sample.y)**2;
      }
    }
    const meanBrier=brier/Math.max(1,samples.length);
    if(Number.isFinite(meanBrier)&&meanBrier<bestBrier){
      bestBrier=meanBrier;
      best=temperature;
    }
  }
  return best;
}
function evaluate(samples:{x:number[],y:number}[],model:number[]|number[][],family:string,baselineRates:number[],temperature=1){
  const multi=family==="matches-differs",n=samples.length;
  let correct=0,brier=0,loss=0,baselineLoss=0;
  const base=baselineRates;
  for(const s of samples){
    if(multi){
      const p=probMulti(model as number[][],s.x,temperature),guess=p.indexOf(Math.max(...p));
      if(guess===s.y)correct++;
      for(let c=0;c<10;c++){const y=s.y===c?1:0;brier+=(p[c]-y)**2/10;}
      loss-=Math.log(Math.max(1e-12,p[s.y])); baselineLoss-=Math.log(Math.max(1e-12,base[s.y]));
    }else{
      const p=probBinary(model as number[],s.x,temperature),guess=p>=0.5?1:0;
      if(guess===s.y)correct++;
      brier+=(p-s.y)**2;
      loss-=Math.log(Math.max(1e-12,s.y?p:1-p)); baselineLoss-=Math.log(Math.max(1e-12,s.y?base[1]:base[0]));
    }
  }
  let baselineCorrect=0,baseBrier=0;
  const majority=base.indexOf(Math.max(...base));
  for(const s of samples){
    if(multi){
      if(majority===s.y)baselineCorrect++;
      for(let c=0;c<10;c++){const y=s.y===c?1:0;baseBrier+=(base[c]-y)**2/10;}
    }else{
      const bp=base[1];if((bp>=0.5?1:0)===s.y)baselineCorrect++;
      baseBrier+=(bp-s.y)**2;
    }
  }
  return {accuracy:correct/n,baselineAccuracy:baselineCorrect/n,brier:brier/n,baselineBrier:baseBrier/n,logLoss:loss/n,baselineLogLoss:baselineLoss/n,correct,n,prevalence:base};
}
function walkForward(samples:{x:number[],y:number,index:number}[],family:string,epochs:number[],quotes:number[],maximumGapSeconds:number,baselineStartIndex:number){
  const multi=family==="matches-differs",folds:any[]=[];
  for(const cut of [0.55,0.65,0.75]){
    const end=Math.floor(samples.length*cut),testEnd=Math.min(samples.length,Math.floor(samples.length*(cut+0.1)));
    const train=samples.slice(0,Math.max(0,end-HORIZON));
    const test=samples.slice(end,testEnd);
    if(train.length<300||test.length<100)continue;
    const fitEnd=Math.floor(train.length*0.70);
    const selectionEnd=Math.floor(train.length*0.85);
    const fitSamples=train.slice(0,fitEnd);
    const selectionSamples=train.slice(fitEnd,selectionEnd);
    const calibrationSamples=train.slice(selectionEnd);
    if(fitSamples.length<150||selectionSamples.length<80||calibrationSamples.length<80)continue;
    const selectedConfig=selectTrainingConfig(fitSamples,selectionSamples,family);
    // Refit on fit + selection only after hyperparameters are selected. The
    // final calibration and walk-forward test partitions remain untouched.
    const coreSamples=train.slice(0,selectionEnd);
    const scaler=fitScaler(coreSamples);
    const normalizedCore=applyScaler(coreSamples,scaler);
    const normalizedCalibration=applyScaler(calibrationSamples,scaler);
    const normalizedTest=applyScaler(test,scaler);
    const model=fitConfigured(normalizedCore,family,selectedConfig);
    const temperature=calibrationTemperature(normalizedCalibration,model,family);
    const baselineCounts=Array(multi?10:2).fill(0);for(const sample of train)baselineCounts[sample.y]++;
    const baselineRates=baselineCounts.map(v=>v/train.length);
    const metrics=evaluate(normalizedTest,model,family,baselineRates,temperature);
    const challengerBaselines=family==="rise-fall"
      ? compareRiseFallBaselinesWithTies(epochs,quotes,baselineStartIndex,test.map(sample=>sample.index),maximumGapSeconds,200)
      : compareSequentialBaselines(
          samples.slice(0,end).map(sample=>sample.y),
          test.map(sample=>sample.y),
          multi?10:2,
          200,
          samples.slice(0,end).map(sample=>sample.index),
          test.map(sample=>sample.index),
        );
    const strongestBaselineAccuracy=Math.max(metrics.baselineAccuracy,challengerBaselines.rollingFrequency.accuracy,challengerBaselines.markovTransition.accuracy);
    const strongestBaselineBrier=Math.min(metrics.baselineBrier,challengerBaselines.rollingFrequency.brier,challengerBaselines.markovTransition.brier);
    const strongestBaselineLogLoss=Math.min(metrics.baselineLogLoss,challengerBaselines.rollingFrequency.logLoss,challengerBaselines.markovTransition.logLoss);
    folds.push({...metrics,challengerBaselines,strongestBaselineAccuracy,strongestBaselineBrier,strongestBaselineLogLoss,trainCount:train.length,temperature,selectedTrainingConfig:selectedConfig});
  }
  const avg=(k:string)=>folds.reduce((s,f)=>s+f[k],0)/Math.max(1,folds.length);
  const gate=evaluateWalkForwardGate(folds.map(f=>({
    brier:f.brier,strongestBaselineBrier:f.strongestBaselineBrier,
    logLoss:f.logLoss,strongestBaselineLogLoss:f.strongestBaselineLogLoss,
    accuracy:f.accuracy,strongestBaselineAccuracy:f.strongestBaselineAccuracy,
  })),3);
  return {passed:gate.passed,folds,meanAccuracy:gate.meanAccuracy,meanBaselineAccuracy:avg("baselineAccuracy"),meanStrongestBaselineAccuracy:gate.meanStrongestBaselineAccuracy,meanBrier:avg("brier"),meanBaselineBrier:avg("baselineBrier"),meanLogLoss:avg("logLoss"),meanBaselineLogLoss:avg("baselineLogLoss"),meanStrongestBaselineBrier:avg("strongestBaselineBrier"),meanStrongestBaselineLogLoss:avg("strongestBaselineLogLoss"),baseline_comparison:family==="rise-fall"?"constant_prevalence_vs_tie_aware_rolling_frequency_vs_three_state_markov_transition":"constant_prevalence_vs_rolling_frequency_vs_markov_transition",brierImprovedFolds:gate.brierImprovedFolds,logLossImprovedFolds:gate.logLossImprovedFolds,accuracyImproved:gate.accuracyImproved,reason:gate.reason};
}
Deno.serve(async(req:Request)=>{
  if(req.method!=="POST")return Response.json({error:"method_not_allowed"},{status:405});
  const token=req.headers.get("authorization")?.replace(/^Bearer\s+/i,"")||"";
  if(!token||!(await rpc("authorize_training_collector",{p_token:token})))return Response.json({error:"unauthorized"},{status:401});
  const results:any[]=[];
  const body=await req.json().catch(()=>({}));
  const selected=Array.isArray(body.symbols)?SYMBOLS.filter(s=>body.symbols.includes(s)):SYMBOLS;
  const allowedFamilies=["rise-fall","over-under","even-odd","matches-differs"];
  if (Array.isArray(body.families) && body.families.some((family:any)=>!allowedFamilies.includes(family))) {
    return Response.json({error:"invalid_contract_family"},{status:400});
  }
  const selectedFamilies=Array.isArray(body.families)?allowedFamilies.filter(family=>body.families.includes(family)):allowedFamilies;
  if (selectedFamilies.length===0) return Response.json({error:"no_valid_contract_families"},{status:400});
  try{
    const pipSizes = await fetchPipSizes();
    for(const symbol of selected){
      const raw=await rpc("fetch_training_ticks",{p_symbol:symbol,p_limit:TRAINING_TICK_LIMIT});
      const rows=Array.isArray(raw)?raw:[];
      // fetch_training_ticks returns ascending epochs. Keep epoch/quote pairs
      // together so invalid rows cannot silently shift one-tick target alignment.
      const tickRows=rows.map((row:any)=>({epoch:Number(row.epoch),quote:Number(row.quote)}))
        .filter((row:any)=>Number.isSafeInteger(row.epoch)&&row.epoch>0&&Number.isFinite(row.quote)&&row.quote>0);
      const epochs=tickRows.map((row:any)=>row.epoch);
      const quotes=tickRows.map((row:any)=>row.quote);
      const pipSize = pipSizes.get(symbol);
      const decimals = pipSize === undefined ? null : decimalsFromPipSize(pipSize);
      const symbolResult:any={symbol,ticks:quotes.length,pip_size:pipSize ?? null,decimals,models:[]};
      if(decimals === null){symbolResult.status="missing_or_unsupported_precision_metadata";results.push(symbolResult);continue;}
      if(quotes.length<1500){symbolResult.status="insufficient_history";results.push(symbolResult);continue;}
      // Exclude any feature/target window crossing a collector outage. The
      // helper infers each market's normal tick cadence from its epoch series.
      const alignment = buildOneTickSampleIndices(epochs, LOOKBACK, HORIZON);
      const sampleIndices = alignment.indices;
      const featureRows = new Map<number, number[]>();
      for(const i of sampleIndices) featureRows.set(i,feature(quotes,i,decimals));
      for(const family of selectedFamilies){
        const samples=makeSamples(quotes,family,decimals,featureRows,sampleIndices);
        if(samples.length<700){symbolResult.models.push({family,status:"insufficient_samples",samples:samples.length});continue;}
        const validation=walkForward(samples,family,epochs,quotes,alignment.maximumGapSeconds,sampleIndices[0]);
        const finalTrain=samples.slice(0,Math.max(1,samples.length-HORIZON));
        const fitEnd=Math.floor(finalTrain.length*0.70);
        const selectionEnd=Math.floor(finalTrain.length*0.85);
        const fitSamples=finalTrain.slice(0,fitEnd);
        const selectionSamples=finalTrain.slice(fitEnd,selectionEnd);
        const calibrationSamples=finalTrain.slice(selectionEnd);
        const selectedConfig=selectTrainingConfig(fitSamples,selectionSamples,family);
        const artifactTrain=finalTrain.slice(0,selectionEnd);
        const normalization=fitScaler(artifactTrain);
        const normalizedArtifactTrain=applyScaler(artifactTrain,normalization);
        const normalizedCalibration=applyScaler(calibrationSamples,normalization);
        const artifact=fitConfigured(normalizedArtifactTrain,family,selectedConfig);
        const temperature=calibrationTemperature(normalizedCalibration,artifact,family);
        const metrics=validation.folds.length?{
          accuracy:validation.meanAccuracy,baselineAccuracy:validation.meanBaselineAccuracy,
          brier:validation.meanBrier,baselineBrier:validation.meanBaselineBrier,
          logLoss:validation.meanLogLoss
        }:{};
        const modelName=family+":"+symbol;
        await rpc("record_training_evaluation",{
          p_model_name:modelName,p_model_version:VERSION,p_symbol:symbol,p_contract_type:family,
          p_target:family==="rise-fall"?"one_tick_direction":family==="over-under"?"next_digit_over_4":family==="even-odd"?"next_digit_parity":"next_digit_0_to_9",
          p_sample_count:samples.length,p_correct_count:Math.round((validation.meanAccuracy||0)*(validation.folds.reduce((n:number,f:any)=>n+f.n,0))),
          p_accuracy:validation.meanAccuracy||0,p_baseline_accuracy:validation.meanBaselineAccuracy||0,
          p_brier_score:validation.meanBrier||1,p_log_loss:validation.meanLogLoss||20,
          p_metadata:{passed:validation.passed,reason:validation.reason,folds:validation.folds,validation_method:"purged_chronological_walk_forward_with_online_baselines",sample_alignment:"contiguous_one_tick_targets_without_collection_gaps",expected_tick_interval_seconds:alignment.expectedIntervalSeconds,maximum_contiguous_gap_seconds:alignment.maximumGapSeconds,skipped_gap_windows:alignment.skippedGapWindows,baseline_method:family==="rise-fall"?"constant_prevalence_vs_tie_aware_rolling_frequency_vs_three_state_markov_transition":"constant_prevalence_vs_rolling_frequency_vs_markov_transition",rise_fall_tie_handling:family==="rise-fall"?"ties_update_markov_state_but_are_excluded_from_binary_scoring":"not_applicable",rolling_frequency_window:200,feature_count:FEATURE_COUNT,feature_version:"compact-v1",training_config_selection:"inner_chronological_holdout",training_config_candidates:TRAINING_CONFIGS,selected_final_training_config:selectedConfig,training_tick_count:quotes.length,validation_start_epoch:rows.length?Number(rows[0].epoch):null,validation_end_epoch:rows.length?Number(rows[rows.length-1].epoch):null,validation_end:new Date().toISOString(),sample_count:samples.length}
        });
        let registered=false;
        if(validation.passed && RUNTIME_FEATURE_SCHEMA_READY){
          await rpc("register_validated_training_model",{
            p_model_name:modelName,p_model_version:VERSION,
            p_artifact:{family,weights:artifact,normalization,temperature,classes:family==="matches-differs"?10:2,trained_samples:fitSamples.length,calibration_samples:calibrationSamples.length,trained_at:new Date().toISOString()},
            p_feature_schema:{lookback:LOOKBACK,horizon:HORIZON,features:FEATURE_COUNT,feature_version:"compact-v1",labels:family,decimals,pip_size:pipSize},
            p_validation_summary:validation
          });
          registered=true;
        } else if(!validation.passed){
          await rpc("reject_training_model",{
            p_model_name:modelName,p_model_version:VERSION,
            p_validation_summary:validation
          });
        }
        symbolResult.models.push({family,samples:samples.length,status:registered?"validated":validation.passed?"validated_pending_runtime_deploy":"rejected",...metrics,reason:validation.passed&&!RUNTIME_FEATURE_SCHEMA_READY?"runtime_feature_schema_not_deployed":validation.reason});
      }
      results.push(symbolResult);
    }
    return Response.json({status:"completed",model_version:VERSION,symbols:results.length,families:selectedFamilies,validated_models:results.reduce((n,s)=>n+s.models.filter((m:any)=>m.status==="validated").length,0),results});
  }catch(error){
    return Response.json({error:"training_failed",message:String(error).slice(0,500),partial_results:results},{status:502});
  }
});
