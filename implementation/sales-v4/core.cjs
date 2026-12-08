'use strict';
function salesV4Core(){
  const productCodes=['campbox','site','comfort_booking','order_management','maps','acquiring','site_support'];
  const productStates=['unknown','not_offered','offered','connecting','connected','disconnected'];
  function isoDay(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v}
  function monthBounds(month){if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!isoDay(month+'-01'))throw Error('Invalid month');const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return {start:month+'-01',end:d.toISOString().slice(0,10)}}
  const cents=(v)=>Number.isSafeInteger(v)&&v>=0&&v<=99999999999999;
  function money(n){if(!cents(n))throw Error('Invalid amount (integer kopecks required)');return n}
  function rateAmount(turnover,bps){money(turnover);if(!Number.isInteger(bps)||bps<0||bps>10000)throw Error('Invalid rate');return money(Number((BigInt(turnover)*BigInt(bps)+5000n)/10000n))}
  function planMonth({month,contracts,terms,existing=[],version}){
    const {start,end}=monthBounds(month);if(typeof version!=='string'||!version.trim())throw Error('Missing register version');
    const seen=new Set(),byTerms=new Map(),used=new Set(existing.filter(r=>r.month===start&&r.product_type==='campbox').map(r=>r.contract_id)),rows=[],excluded=[];
    for(const t of terms){if(byTerms.has(t.contract_id))throw Error('Duplicate tariff '+t.contract_id);byTerms.set(t.contract_id,t)}
    for(const c of contracts){
      if(!c.id||!c.client_id||seen.has(c.id))throw Error('Invalid/duplicate contract');seen.add(c.id);
      const t=byTerms.get(c.id);const reject=reason=>excluded.push({contract_id:c.id,client_id:c.client_id,reason});
      if(used.has(c.id)){reject('existing_charge');continue}
      if(c.status!=='active'||c.client_active!==true){reject('inactive_or_historical_review');continue}
      if(!t||!isoDay(t.billing_start)){reject('missing_billing_start');continue}
      if(t.billing_start>=end){reject('not_started');continue}
      if(t.billing_start>start){reject('partial_month_review');continue}
      if(t.suspended===true){reject('suspended');continue}
      if(t.suspended!==false||!['fixed','percent_min'].includes(t.type)||!cents(t.minimum_cents)||!Number.isInteger(t.vat_bps)||t.vat_bps<0||t.vat_bps>10000){reject('incomplete_tariff');continue}
      if(t.type==='percent_min'&&(!Number.isInteger(t.rate_bps)||t.rate_bps<0||t.rate_bps>10000)){reject('incomplete_tariff');continue}
      const turnover=t.turnover_month===month&&cents(t.turnover_cents)?t.turnover_cents:null;
      const base=t.type==='fixed'||turnover===null?t.minimum_cents:Math.max(t.minimum_cents,rateAmount(turnover,t.rate_bps));
      const vat=rateAmount(base,t.vat_bps);
      rows.push({contract_id:c.id,client_id:c.client_id,month,version,base_cents:base,vat_bps:t.vat_bps,vat_cents:vat,total_cents:money(base+vat),basis:t.type==='fixed'?'fixed':turnover===null?'minimum_pending_turnover':base===t.minimum_cents?'minimum':'turnover'});
    }
    return {month,version,rows,excluded};
  }
  function previewCorrections(register,importRows){
    const errors=[],changes=[],original=new Map(register.rows.map(r=>[r.contract_id,r])),seen=new Set();
    if(original.size!==register.rows.length)throw Error('Duplicate register rows');
    for(const r of importRows){
      const o=original.get(r.contract_id);
      if(seen.has(r.contract_id)){errors.push('duplicate:'+r.contract_id);continue}seen.add(r.contract_id);
      if(!o||r.client_id!==o.client_id||r.month!==register.month||r.version!==register.version){errors.push('identity_or_version:'+r.contract_id);continue}
      if(!cents(r.base_cents)){errors.push('invalid_amount:'+r.contract_id);continue}
      if(r.base_cents===o.base_cents)continue;
      if(typeof r.reason!=='string'||!r.reason.trim()){errors.push('missing_reason:'+r.contract_id);continue}
      const vat=rateAmount(r.base_cents,o.vat_bps);
      changes.push({contract_id:r.contract_id,client_id:o.client_id,old_base_cents:o.base_cents,new_base_cents:r.base_cents,vat_cents:vat,total_cents:money(r.base_cents+vat),reason:r.reason.trim()});
    }
    for(const id of original.keys())if(!seen.has(id))errors.push('missing_row:'+id);
    return {ok:errors.length===0,errors,changes:errors.length?[]:changes};
  }
  function productMatrix(clients,contracts,products,overrides=[]){
    const contractMap=new Map(contracts.map(c=>[c.id,c]));
    const cells=new Map();
    for(const p of products){const c=contractMap.get(p.contract_id);if(!c||c.client_id!==p.client_id||c.status!=='active'||!productCodes.includes(p.product_type))continue;const key=p.client_id+'|'+p.product_type;if(p.active===true)cells.set(key,'connected');else if(!cells.has(key))cells.set(key,'disconnected')}
    const explicit=new Map();
    for(const o of overrides){if(!productCodes.includes(o.product_type)||!productStates.includes(o.status))throw Error('Invalid product status');const key=o.client_id+'|'+o.product_type;if(explicit.has(key))throw Error('Duplicate product status');explicit.set(key,o.status)}
    return clients.map(c=>({client_id:c.id,client_name:c.client_name,active:c.active,products:Object.fromEntries(productCodes.map(p=>{const key=c.id+'|'+p;return [p,explicit.get(key)||cells.get(key)||'unknown']}))}));
  }
  return {monthBounds,rateAmount,planMonth,previewCorrections,productMatrix,productCodes,productStates};
}
const api=salesV4Core();
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(typeof window!=='undefined')window.SalesV4Core=api;
