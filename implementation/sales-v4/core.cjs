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
      if(t.suspended!==false||!['fixed','percent_min','percent_only'].includes(t.type)||!cents(t.minimum_cents)||!Number.isInteger(t.vat_bps)||t.vat_bps<0||t.vat_bps>10000){reject('incomplete_tariff');continue}
      if(t.type!=='fixed'&&(!Number.isInteger(t.rate_bps)||t.rate_bps<0||t.rate_bps>10000||t.type==='percent_only'&&t.minimum_cents!==0)){reject('incomplete_tariff');continue}
      const turnover=t.turnover_month===month&&cents(t.turnover_cents)?t.turnover_cents:null;
      const base=t.type==='percent_only'?(turnover===null?0:rateAmount(turnover,t.rate_bps)):t.type==='fixed'||turnover===null?t.minimum_cents:Math.max(t.minimum_cents,rateAmount(turnover,t.rate_bps));
      const vat=rateAmount(base,t.vat_bps);
      rows.push({contract_id:c.id,client_id:c.client_id,month,version,base_cents:base,vat_bps:t.vat_bps,vat_cents:vat,total_cents:money(base+vat),basis:t.type==='fixed'?'fixed':t.type==='percent_only'?(turnover===null?'percent_pending_turnover':'turnover'):turnover===null?'minimum_pending_turnover':base===t.minimum_cents?'minimum':'turnover'});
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
      if(r.base_cents===o.base_cents&&(o.basis!=='percent_pending_turnover'||!String(r.reason||'').trim()))continue;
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
  // Read-only management model; never allocate across contracts or products.
  function financeSnapshot({clients,contracts,charges,payments,openingBalances=[],asOf,period}){
    if(!isoDay(asOf))throw Error('Invalid report date');
    const {start,end}=monthBounds(period),cutoff=asOf<end?asOf:new Date(new Date(end+'T00:00:00Z').getTime()-86400000).toISOString().slice(0,10);
    if(cutoff<start)throw Error('Future reporting month');
    const fields=['charged','received','periodCharged','periodReceived','debt','overdue','noDue','unallocated','chargeCount','paymentCount','openingCount','openingAmount'];
    const zero=()=>Object.fromEntries(fields.map(k=>[k,0])),add=(a,b)=>{for(const k of fields)a[k]+=b[k];return a};
    const amount=v=>{if(v===null||v===''||!Number.isFinite(Number(v)))throw Error('Invalid financial amount');return money(Math.round(Number(v)*100))};
    const cm=new Map(contracts.map(c=>[c.id,c])),groups=new Map(),rows=new Map(clients.map(c=>[c.id,{...zero(),client_id:c.id,client_name:c.client_name,active:c.active,products:{},contracts:{},chargeRows:[],paymentRows:[],openingRows:[]}]));
    const total=zero(),products={},issues={unmatched:0};
    const group=(id,code)=>{const key=id+'|'+code;if(!groups.has(key))groups.set(key,{...zero(),contract_id:id,product_type:code,charges:[],payments:[],opening:null});return groups.get(key)};
    for(const c of charges){if(!isoDay(c.month)||c.month>cutoff)continue;if(!cm.has(c.contract_id)){issues.unmatched++;continue}const g=group(c.contract_id,c.product_type),v=amount(c.amount);g.charges.push({...c,cents:v});g.charged+=v;g.chargeCount++;if(c.month>=start)g.periodCharged+=v;}
    for(const p of payments){if(p.event_type!=='payment'||!['confirmed','paid'].includes(p.status)||!isoDay(p.payment_date)||p.payment_date>cutoff)continue;if(!cm.has(p.contract_id)||cm.get(p.contract_id).client_id!==p.client_id){issues.unmatched++;continue}const g=group(p.contract_id,p.product_type),v=amount(p.amount);g.payments.push({...p,cents:v});g.received+=v;g.paymentCount++;if(p.payment_date>=start)g.periodReceived+=v;}
    for(const o of openingBalances){if(!isoDay(o.as_of)||o.as_of>cutoff)continue;if(!cm.has(o.contract_id)){issues.unmatched++;continue}const g=group(o.contract_id,o.product_type);if(!g.opening||o.as_of>g.opening.as_of)g.opening={...o,cents:amount(o.amount)};}
    for(const g of groups.values()){
      const c=cm.get(g.contract_id),r=rows.get(c.client_id);if(!r){issues.unmatched++;continue}
      const op=g.opening,eligible=g.charges.filter(ch=>!op||ch.month>op.as_of);
      const first=eligible.reduce((m,x)=>!m||x.month<m?x.month:m,null);
      let available=g.payments.filter(p=>op?p.payment_date>op.as_of:first&&p.payment_date>=first).reduce((s,p)=>s+p.cents,0);
      const before=op?0:g.received-available;
      for(const ch of g.charges)if(op&&ch.month<=op.as_of){ch.remaining=null;ch.reconciled=true;}
      const alloc=eligible.sort((a,b)=>(a.due_date||a.month).localeCompare(b.due_date||b.month)||a.id.localeCompare(b.id));
      if(op){g.openingCount=1;g.openingAmount=op.cents;alloc.unshift(op);}
      for(const ch of alloc){const applied=Math.min(ch.cents,available);available-=applied;ch.remaining=ch.cents-applied;g.debt+=ch.remaining;if(!ch.due_date)g.noDue+=ch.remaining;else if(ch.due_date<cutoff)g.overdue+=ch.remaining;}
      g.unallocated=before+available;
      add(total,g);add(r,g);add(products[g.product_type]??=zero(),g);add(r.products[g.product_type]??=zero(),g);add(r.contracts[g.contract_id]??=zero(),g);r.chargeRows.push(...g.charges);r.paymentRows.push(...g.payments);if(op)r.openingRows.push(op);
    }
    return {period,cutoff,total,products,clients:[...rows.values()],issues};
  }
  return {monthBounds,rateAmount,planMonth,previewCorrections,productMatrix,productCodes,productStates,financeSnapshot};
}
const api=salesV4Core();
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(typeof window!=='undefined')window.SalesV4Core=api;
