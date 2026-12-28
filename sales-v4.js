(function(){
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
  // Separate sales indicators. These counts never enter CampBox contracting or payroll.
  function directionFacts(direction,year,asOf,websiteSales=[],standaloneSales=[]){
    const out=Array(12).fill(0),seen=new Set();
    if(!['site','comfort_booking'].includes(direction)||!Number.isInteger(year)||!isoDay(asOf))return out;
    const source=direction==='site'?websiteSales:standaloneSales;
    for(const row of source){
      if(!row?.id||seen.has(row.id))continue;
      const date=direction==='site'?row.signed_on:row.connected_on;
      const count=direction==='site'?row.site_count:1;
      if(direction==='site'&&row.status!=='signed'||direction==='comfort_booking'&&row.product_type!=='comfort_booking'||!Number.isInteger(count)||count<1||count>100000||!isoDay(date)||date>asOf||date.slice(0,4)!==String(year))continue;
      seen.add(row.id);out[Number(date.slice(5,7))-1]+=count;
    }
    return out;
  }
  function directionPlanModel(direction,year,asOf,plans=[],websiteSales=[],standaloneSales=[]){
    const goal=m=>plans.find(p=>p.direction===direction&&p.year===year&&p.month_no===m)?.value??null;
    const facts=directionFacts(direction,year,asOf,websiteSales,standaloneSales);
    return {annual:goal(0),goals:facts.map((_,i)=>goal(i+1)),facts,total:facts.reduce((sum,n)=>sum+n,0)};
  }
  return {monthBounds,rateAmount,planMonth,previewCorrections,productMatrix,productCodes,productStates,financeSnapshot,directionFacts,directionPlanModel};
}
const api=salesV4Core();
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(typeof window!=='undefined')window.SalesV4Core=api;

'use strict';
function createRegisterExcel(core,XLSX){
 const headers=['ID договора','ID лагеря','Период','Версия реестра','Лагерь','Основание','Начисление без НДС, ₽','НДС, ₽','Итого, ₽','Причина корректировки'];
 const sheetName='Начисления', exclusionName='Исключения';
 function workbook(register,names={}){
   const rows=register.rows.map(r=>[r.contract_id,r.client_id,r.month,r.version,String(names[r.client_id]||''),r.basis,r.base_cents/100,r.vat_cents/100,r.total_cents/100,'']);
   const wb=XLSX.utils.book_new();
   const sheet=XLSX.utils.aoa_to_sheet([headers,...rows]);
   sheet['!cols']=[{wch:38},{wch:38},{wch:12},{wch:25},{wch:36},{wch:28},{wch:24},{wch:16},{wch:16},{wch:42}];
   XLSX.utils.book_append_sheet(wb,sheet,sheetName);
   XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['ID договора','ID лагеря','Лагерь','Причина'],...register.excluded.map(r=>[r.contract_id,r.client_id,String(names[r.client_id]||''),r.reason])]),exclusionName);
   return wb;
 }
 function parseMoney(v){
   if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;
   const n=Math.round(v*100);
   return Number.isSafeInteger(n)&&n<=99999999999999&&Math.abs(v-n/100)<0.0000001?n:null;
 }
 function preview(register,wb){
   const sheet=wb.Sheets[sheetName];
   if(!sheet)return {ok:false,errors:['missing_sheet'],changes:[]};
   const range=XLSX.utils.decode_range(sheet['!ref']||'A1');
   if(range.e.r>10000||range.e.c>20)return {ok:false,errors:['sheet_too_large'],changes:[]};
   const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null,blankrows:true});
   if(!rows.length||headers.some((h,i)=>rows[0][i]!==h))return {ok:false,errors:['invalid_headers'],changes:[]};
   const errors=[],parsed=[];
   for(let i=1;i<rows.length;i++){
     const r=rows[i];if(r.every(v=>v===null||v===''))continue;
     for(const col of [0,1,2,3,6,9]){const cell=sheet[XLSX.utils.encode_cell({r:i,c:col})];if(cell?.f)errors.push('formula_not_allowed:'+String(i+1))}
     parsed.push({contract_id:r[0],client_id:r[1],month:r[2],version:r[3],base_cents:parseMoney(r[6]),reason:r[9]});
   }
   if(errors.length)return {ok:false,errors,changes:[]};
   return core.previewCorrections(register,parsed);
 }
 function read(register,buffer){if(!buffer||buffer.byteLength>10*1024*1024)throw Error('Invalid or oversized workbook');return preview(register,XLSX.read(buffer,{type:'array',cellFormula:true,cellDates:false}));}
 return {workbook,preview,read,headers};
}
if(typeof module!=='undefined'&&module.exports)module.exports=createRegisterExcel;
if(typeof window!=='undefined')window.createSalesV4RegisterExcel=createRegisterExcel;

(function salesV4Panel(core, makeExcel) {
  'use strict';
  const labels={campbox:'CampBox',site:'Сайт',comfort_booking:'Комфорт Букинг',order_management:'МУЗ',maps:'ДР / карты',acquiring:'Эквайринг',site_support:'Поддержка сайта'};
  const states={unknown:'Не проверено',not_offered:'Не предложен',offered:'Предложен',connecting:'Подключается',connected:'Подключён',disconnected:'Отключён'};
  const reasons={existing_charge:'Уже начислено',inactive_or_historical_review:'Неактивен / история',missing_signed_date:'Нет даты договора',not_started:'Период не начался',missing_billing_start:'Нет условий начисления',partial_month_review:'Неполный месяц',suspended:'Приостановлен',pause_review:'Пауза в договоре',multiple_active_contracts_review:'Несколько активных договоров'};
  const el=(tag,txt,cls)=>{const a=document.createElement(tag);if(txt!==undefined)a.textContent=txt;if(cls)a.className=cls;return a;};
  const field=(parent,label,input)=>{const w=el('label',label);input.setAttribute('aria-label',label);w.append(input);parent.append(w);return input;};
  const input=(type,value='')=>{const a=el('input');a.type=type;a.value=value??'';return a;};
  const select=(options,value)=>{const a=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;a.append(o)}if(value!=null)a.value=value;return a;};
  const button=(txt,fn)=>{const b=el('button',txt,'btn');b.type='button';b.onclick=fn;return b;};
  const month=()=>{const d=new Date();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);};
  const rub=c=>(c/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
  function validUrl(s){if(!s.trim())return null;const u=new URL(s.trim());if(u.protocol!=='https:'||u.username||u.password||u.href.length>2048)throw Error('Разрешены только HTTPS-ссылки без логина и пароля');return u.href}
  async function all(table,columns,order='id',secondOrder=null){
    const rows=[];for(let i=0;i<100000;i+=500){let q=sb.from(table).select(columns).order(order);if(secondOrder)q=q.order(secondOrder);const {data,error}=await q.range(i,i+499);if(error)throw error;rows.push(...data);if(data.length<500)return rows}throw Error('Лимит выборки превышен');
  }
  async function request(q){const {data,error}=await q;if(error)throw error;return data}
  let epoch=0,directionSaving=false,managementSaving=false;
  function authorized(){return typeof isManager==='function'&&isManager()&&currentProfile?.active===true&&!!currentUser?.id;}
  const routes={'v4-results':'result-plan','v4-overview':'overview','v4-clients':'clients','v4-products':'products','v4-audit':'audit',finance:'register'};
  function mount(route){
    if(route==='v4-results'&&!(typeof salesBusinessAllowed==='function'&&salesBusinessAllowed()))return;
    const host=document.getElementById('v13-'+route);if(!host||!authorized()||!routes[route])return;
    if(host.querySelector('#salesV4Panel'))return;
    const owner=currentUser.id,token=++epoch;
    const active=()=>token===epoch&&authorized()&&currentUser.id===owner&&section.isConnected&&(route!=='v4-results'||(typeof salesBusinessAllowed==='function'&&salesBusinessAllowed()));
    const section=el('section',undefined,'card pad');section.id='salesV4Panel';section.dataset.design='5';
    const titles={'v4-results':['Управление результатом','Действующие данные · анализ без изменения расчётов'],'v4-overview':['Коммерческая сводка','Ключевые показатели и отклонения'], 'v4-clients':['Клиентская база','Карточка клиента, договоры и CRM'], 'v4-products':['Продуктовая матрица','Подключения и потенциал допродаж'], 'v4-audit':['История изменений','Последние изменения и версии реестров'],finance:['Финансы','Счета, фактические поступления и задолженность — отдельно']};
    const heading=el('h2',titles[route][0]);const note=el('p',titles[route][1],'sales-v4-muted');const status=el('p');status.setAttribute('role','status');status.className='sales-v5-status';
    const actions=el('div',undefined,'sales-v4-actions');const content=el('div');content.className='sales-v5-content';const top=el('div',undefined,'sales-v5-heading');top.append(heading,note);section.append(top,actions,status,content);host.prepend(section);
    let data=null,register=null,closed=null,selectedMonth=month(),view=routes[route],clientId='',contractId='';
    const cockpitTabs=[['overview','Сводка'],['annual','План-факт'],['money','Финансы'],['clientmoney','Клиенты и долги'],['debt','Должники'],['coverage','Продукты']];
    let planningYear=null,planningMonth=null,invoiceMonth=selectedMonth,debtEntry='';
    let directionViewUpdate=null,managementViewUpdate=null;
    const managementPlanUpdates=new Map(),directionPlanUpdates=new Map();
    const managementKey=r=>r.year+':'+r.month_no,directionKey=r=>r.direction+':'+r.year+':'+r.month_no;
    function mergePlanRows(rows,updates,key){const map=new Map(rows.map(r=>[key(r),r]));for(const r of updates.values())map.set(key(r),r);return [...map.values()]}
    // Update only the relevant plan block synchronously, preserving viewport and table scroll.
    function keepPlanPosition(host,draw){
      const x=window.scrollX,y=window.scrollY,focus=document.activeElement,focusLabel=host.contains(focus)?focus?.getAttribute('aria-label'):null;
      const selector='.sales-v4-scroll,.sales-v5-tabs';const positions=[...host.querySelectorAll(selector)].map(e=>[e.scrollLeft,e.scrollTop]);
      const ancestors=[];for(let p=host.parentElement;p;p=p.parentElement)ancestors.push([p,p.scrollLeft,p.scrollTop]);
      draw();if(!host.isConnected)return;
      [...host.querySelectorAll(selector)].forEach((e,i)=>{if(positions[i]){e.scrollLeft=positions[i][0];e.scrollTop=positions[i][1]}});
      if(focusLabel){[...host.querySelectorAll('[aria-label]')].find(e=>e.getAttribute('aria-label')===focusLabel)?.focus({preventScroll:true})}
      for(const [p,left,top] of ancestors){if(p.isConnected){p.scrollLeft=left;p.scrollTop=top}}
      if(window.scrollX!==x||window.scrollY!==y)window.scrollTo({left:x,top:y,behavior:'instant'});
    }
    if(route==='v4-overview'){actions.classList.add('sales-v4-cockpit-actions');content.id='salesV4CockpitContent';}
    const showError=e=>{if(active())status.textContent='Ошибка: '+(e?.message||String(e))};
    const run=fn=>async()=>{if(!active())return;try{status.textContent='Загрузка…';await fn();if(active())status.textContent='Готово'}catch(e){showError(e)}};
    async function refresh(){
      const refreshVersion=route==='v4-results'?++resultRefreshVersion:0;
      if(route==='v4-results'){financePending=null;content.replaceChildren(el('p','Обновление данных…'));}financeData=null;invalidateDirectionData();managementPlanUpdates.clear();if(route==='v4-results')resultLoads={};
      const [clients,contracts,products,terms,crm,overrides]=await Promise.all([
        all('salary_clients','id,client_name,active,contract_number'),all('salary_contracts','id,client_id,contract_number,status,signed_date,credited_date'),
        all('salary_client_products','id,contract_id,client_id,product_type,active'),
        all('sales_v4_billing_terms','*','contract_id','effective_month'),all('sales_v4_client_crm','*','client_id'),
        all('sales_v4_product_status','*','client_id','product_type')
      ]);
      if(!active()||(route==='v4-results'&&refreshVersion!==resultRefreshVersion))return;data={clients,contracts,products,terms,crm,overrides};render();
    }
    function tabs(){
      actions.replaceChildren();
      const list=route==='v4-results'?resultTabs:route==='v4-overview'?cockpitTabs:route==='finance'?[['register','Реестры начислений'],['minimum','Минимальные начисления'],['terms','Тарифы'],['debt','Дебиторская задолженность'],['opening','Начальные остатки'],['receipts','Поступления'],['bulkreceipts','Массовый учёт оплат'],['ledger','История начислений'],['receiptstats','Аналитика поступлений']]:[];
      const nav=['v4-overview','finance','v4-results'].includes(route)?el('div',undefined,'sales-v4-cockpit-tabs sales-v5-tabs'):actions;
      if(nav!==actions){nav.setAttribute('role','group');nav.setAttribute('aria-label',route==='finance'?'Разделы финансов':'Разделы пульта руководителя');actions.append(nav)}
      for(const [id,title] of list){
        const b=button(title,()=>{view=id;render();if(route==='v4-overview')actions.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})});b.setAttribute('aria-pressed',String(view===id));nav.append(b);
      }
      const tools=el('div',undefined,'sales-v5-toolbar');const reload=button('Обновить',run(refresh));reload.classList.add('sales-v4-cockpit-refresh');tools.append(reload);if(route==='v4-overview'){const access=button('Управление доступами',()=>{if(authorized()&&typeof openAccess==='function')openAccess()});tools.append(access)}actions.append(tools)
    }
    function render(){if(!active())return;directionViewUpdate=null;managementViewUpdate=null;section.dataset.view=view;tabs();content.replaceChildren();if(route==='finance'){const legacy={receipts:'payments',ledger:'charges',receiptstats:'summary'}[view];host.toggleAttribute('data-v4-billing-only',!legacy);if(legacy){window.salesFinanceSelectTab?.(legacy);content.append(el('p','Обычные договоры: отдельные продажи МУЗ и Comfort Booking отражаются в объединённой дебиторке и в реестре самостоятельных продуктов.','sales-v4-muted'),button('Самостоятельные продукты',()=>{window.v13Go('salary');window.salaryOpenStandalone?.()}));return;}}if(!data){const loading=el('div',undefined,'sales-v5-skeleton');loading.setAttribute('aria-label','Загрузка данных');for(let i=0;i<4;i++)loading.append(el('div'));content.append(loading,el('p','Если данные не загрузились, нажмите «Обновить».','sales-v4-muted'));return}if(route==='v4-results')renderResults();else if(view==='overview')renderOverview();else if(view==='annual')renderAnnualPlan();else if(view==='money')renderFinanceDashboard(true,'summary');else if(view==='clientmoney')renderFinanceDashboard(true,'clients');else if(view==='coverage')renderCoverage();else if(view==='register')renderProductReport();else if(view==='bulkreceipts')renderBulkReceipts();else if(view==='minimum')renderRegister();else if(view==='terms')renderTerms();else if(view==='debt')renderDebt();else if(view==='opening')renderOpeningBalances();else if(view==='clients')renderClients();else if(view==='audit')renderAudit();else renderProducts();}
    function table(headers,rows){const wrap=el('div',undefined,'sales-v4-scroll');wrap.tabIndex=0;wrap.setAttribute('aria-label','Таблица: '+headers.slice(0,3).join(', '));const t=el('table');const head=el('thead'),hr=el('tr'),body=el('tbody');const numeric=h=>/сумма|начислен|получено|поступило|остаток|просрочено|задолженность|без ндс|^ндс$|итого|^факт$|^цель$|выполнение|отклонение|накопительно|подключено|не предложен|в работе|не проверено/i.test(h)&&!/карточка|статус|период|срок|дата/i.test(h);let order=-1,dir=1;const cells=[];function value(td){const s=td.textContent.trim();if(/^[+−-]?[\d\s\u00a0\u202f]+(?:[,.]\d+)?\s*(?:₽|%)?$/.test(s))return Number(s.replace(/[\s\u00a0\u202f₽%]/g,'').replace(',','.').replace('−','-'));return s}for(const [i,h] of headers.entries()){const th=el('th');th.scope='col';if(numeric(h))th.classList.add('sales-v5-num');if(!h||/карточка|действия|редактирование/i.test(h)){th.textContent=h}else{const b=button(h,()=>{dir=order===i?-dir:1;order=i;for(const c of cells)c.removeAttribute('aria-sort');th.setAttribute('aria-sort',dir===1?'ascending':'descending');const items=[...body.rows];items.sort((a,b)=>{const x=value(a.cells[i]),y=value(b.cells[i]);return dir*(typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'ru',{numeric:true}))});body.append(...items)});b.className='sales-v5-sort';b.setAttribute('aria-label','Сортировать: '+h);th.append(b)}cells.push(th);hr.append(th)}head.append(hr);t.append(head);for(const row of rows){const tr=el('tr');for(const [i,x] of row.entries()){const td=el('td');if(numeric(headers[i]||''))td.classList.add('sales-v5-num');if(x instanceof Node)td.append(x);else td.textContent=x??'';tr.append(td)}body.append(tr)}t.append(body);wrap.append(t);if(/лагерь|клиент/i.test(headers[0]))wrap.classList.add('sales-v5-sticky-name');if(!rows.length){const empty=el('p','Нет записей','sales-v5-empty');wrap.append(empty)}return wrap;}
    const name=id=>data.clients.find(x=>x.id===id)?.client_name||'Неизвестный лагерь';
    const todayMsk=()=>new Date(Date.now()+3*3600000).toISOString().slice(0,10);
    let financeData=null,financePending=null,financePeriod=todayMsk().slice(0,7);
    function loadFinance(){
      if(financeData)return Promise.resolve(financeData);
      if(route==='v4-results'&&!financePending){
        const gen=resultRefreshVersion;const pending=Promise.all([all('sales_finance_charges','id,contract_id,month,product_type,amount,due_date,note'),all('salary_payments','id,contract_id,client_id,payment_date,product_type,amount,status,event_type,comment'),all('sales_v4_opening_balances','id,contract_id,product_type,as_of,amount,due_date,note'),window.StandaloneProducts.load(sb)]).then(([charges,payments,openingBalances,standalone])=>{if(!active()||gen!==resultRefreshVersion)throw Error('Данные устарели');return financeData={charges,payments,openingBalances,standalone}}).finally(()=>{if(financePending===pending)financePending=null});financePending=pending;
      }
      if(!financePending)financePending=Promise.all([all('sales_finance_charges','id,contract_id,month,product_type,amount,due_date,note'),all('salary_payments','id,contract_id,client_id,payment_date,product_type,amount,status,event_type,comment'),all('sales_v4_opening_balances','id,contract_id,product_type,as_of,amount,due_date,note'),window.StandaloneProducts.load(sb)]).then(([charges,payments,openingBalances,standalone])=>financeData={charges,payments,openingBalances,standalone}).finally(()=>financePending=null);
      return financePending;
    }
    function financeDataModel(){const x=window.StandaloneProducts.financeModel(data.clients,data.contracts,financeData?.standalone?.sales||[],financeData?.standalone?.entries||[]);return {...x,charges:[...(financeData?.charges||[]),...x.charges],payments:[...(financeData?.payments||[]),...x.payments],openingBalances:financeData?.openingBalances||[]}}
    function snapshot(period=financePeriod){return core.financeSnapshot({...financeDataModel(),asOf:todayMsk(),period})}
    function metricGrid(items){
      const grid=el('div',undefined,'sales-v4-fin-kpis');for(const [title,value,detail,kind,action] of items){const a=action?button('',action):el('div');a.className='sales-v4-fin-kpi'+(action?' btn sales-v4-card-link':'');if(kind)a.dataset.kind=kind;a.append(el('span',title),el('strong',value));if(detail)a.append(el('small',detail));grid.append(a)}return grid;
    }
    function progressMetric(title,actual,target){const b=el('div',undefined,'sales-v5-progress');const top=el('div',undefined,'sales-v5-progress-head');top.append(el('span',title),el('strong',target>0?Math.round(actual/target*100)+'%':'—'));const bar=el('div',undefined,'sales-v5-track');bar.setAttribute('role','progressbar');bar.setAttribute('aria-label',title);bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-valuenow',String(target>0?Math.min(100,Math.round(actual/target*100)):0));const fill=el('div');fill.style.width=(target>0?Math.min(100,actual/target*100):0)+'%';bar.append(fill);b.append(top,bar,el('small',target>0?actual+' из '+target+' · осталось '+Math.max(0,target-actual):'Факт: '+actual+' · цель не задана'));return b;}
    function receiptTrend(s){const box=el('div',undefined,'sales-v5-trend');const buckets=[];const [y,m]=s.period.split('-').map(Number);for(let i=5;i>=0;i--){const d=new Date(Date.UTC(y,m-1-i,1));buckets.push({month:d.toISOString().slice(0,7),label:new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'UTC'}).format(d).replace('.',''),value:0})}for(const c of s.clients)for(const p of c.paymentRows){const v=buckets.find(b=>b.month===p.payment_date.slice(0,7));if(v)v.value+=p.cents}const max=Math.max(1,...buckets.map(b=>b.value));box.append(el('span','Поступления · последние 6 месяцев','sales-v5-trend-title'));const bars=el('div',undefined,'sales-v5-trend-bars');bars.setAttribute('role','img');bars.setAttribute('aria-label',buckets.map(b=>b.month+': '+rub(b.value)).join('; '));for(const b of buckets){const item=el('div',undefined,'sales-v5-trend-item');item.title=b.month+' · '+rub(b.value);const track=el('div',undefined,'sales-v5-trend-track');const fill=el('div');fill.style.height=(b.value>0?Math.max(4,b.value/max*100):0)+'%';track.append(fill);item.append(track,el('small',b.label));bars.append(item)}box.append(bars);return box;}
    function financeNotice(){return el('p','Расчёт по внесённым данным, не бухгалтерская сверка. Если есть сверенный остаток на конец месяца, он заменяет расчётную задолженность до этой даты; последующие оплаты гасят его, затем новые начисления. Без остатка действует прежнее распределение FIFO. Начальные остатки не входят в оборот. НДС — в том виде, в котором суммы внесены в базу. Отсутствие начислений не подтверждает отсутствие долга.','sales-v4-fin-notice')}
    function showClientFinance(id,trigger){
      if(!active()||!financeData)return;const snap=snapshot(),r=snap.clients.find(x=>x.client_id===id);if(!r||content.querySelector('.sales-v4-client-dialog'))return;
      const dialog=el('dialog',undefined,'sales-v4-client-dialog sales-v5-drawer');dialog.setAttribute('aria-labelledby','salesV4ClientFinanceTitle');
      const head=el('div',undefined,'sales-v4-dialog-head');const title=el('h3',r.client_name);title.id='salesV4ClientFinanceTitle';const close=button('×',()=>dialog.close());close.className='sales-v4-dialog-close';close.setAttribute('aria-label','Закрыть');head.append(title,close);dialog.append(head,el('p','Финансовая карточка · '+snap.period+' · на '+snap.cutoff,'sales-v4-muted'));
      dialog.append(metricGrid([['Принёс за всё время',rub(r.received),'Подтверждённые поступления','positive'],['Поступило за месяц',rub(r.periodReceived),'Все продукты','positive'],['Начислено всего',rub(r.charged),r.chargeCount+' записей'],['Расчётный остаток',rub(r.debt),r.openingCount?'С учётом начального остатка':r.chargeCount?'По внесённым начислениям':'Нет зарегистрированных начислений'],['Просрочено',rub(r.overdue),'По указанным срокам','danger'],['Не распределено',rub(r.unallocated),'Ранние / без подходящих начислений']]));
      dialog.append(financeNotice(),el('h3','Деньги по продуктам'),table(['Продукт','За месяц','Получено всего','Начислено всего','Остаток','Просрочено','Не распределено'],Object.entries(r.products).map(([p,v])=>[labels[p]||p,rub(v.periodReceived),rub(v.received),rub(v.charged),rub(v.debt),rub(v.overdue),rub(v.unallocated)])));
      dialog.append(el('h3','Договоры'),table(['Договор','Статус','Получено','Начислено','Остаток','Просрочено'],financeDataModel().contracts.filter(c=>c.client_id===id).map(c=>{const v=r.contracts[c.id];return [c.contract_number||'Без номера',c.status,rub(v?.received||0),rub(v?.charged||0),rub(v?.debt||0),rub(v?.overdue||0)]})));
      const monthly=new Map();for(const p of r.paymentRows){const m=p.payment_date.slice(0,7);const v=monthly.get(m)||{received:0,charged:0};v.received+=p.cents;monthly.set(m,v)}for(const c of r.chargeRows){const m=c.month.slice(0,7);const v=monthly.get(m)||{received:0,charged:0};v.charged+=c.cents;monthly.set(m,v)}
      dialog.append(el('h3','Динамика по месяцам'),table(['Месяц','Получено','Начислено'],[...monthly].sort((a,b)=>b[0].localeCompare(a[0])).map(([m,v])=>[m,rub(v.received),rub(v.charged)])));
      const contractNo=id=>financeDataModel().contracts.find(c=>c.id===id)?.contract_number||'—';
      dialog.append(el('h3','История поступлений'),table(['Дата','Договор','Продукт','Сумма','Комментарий'],r.paymentRows.slice().sort((a,b)=>b.payment_date.localeCompare(a.payment_date)).map(p=>[p.payment_date,contractNo(p.contract_id),labels[p.product_type]||p.product_type,rub(p.cents),p.comment||'—'])),el('h3','История начислений'),table(['Месяц','Договор','Продукт','Начислено','Остаток','Срок','Комментарий'],r.chargeRows.slice().sort((a,b)=>b.month.localeCompare(a.month)).map(c=>[c.month,contractNo(c.contract_id),labels[c.product_type]||c.product_type,rub(c.cents),c.reconciled?'Учтено в сверке':rub(c.remaining),c.due_date||'—',c.note||'—'])));
      if(r.openingRows.length)dialog.append(el('h3','Начальные остатки'),table(['Дата сверки','Договор','Продукт','Введено','Осталось','Срок','Основание'],r.openingRows.map(o=>[o.as_of,contractNo(o.contract_id),labels[o.product_type]||o.product_type,rub(o.cents),rub(o.remaining),o.due_date||'—',o.note])));
      dialog.addEventListener('close',()=>{dialog.remove();if(active()&&trigger?.isConnected)trigger.focus({preventScroll:true})});content.append(dialog);dialog.showModal();close.focus();
    }
    function renderFinanceDashboard(summaryOnly=false,display='both',initialMode=null){
      const host=el('div',undefined,'sales-v4-financial-dashboard');content.append(host);host.append(el('h3','Финансовая картина'),el('p','Загрузка финансовых данных…'));
      (async()=>{try{await loadFinance();if(!active()||!host.isConnected)return;
        host.replaceChildren();
        const controls=el('div',undefined,'sales-v4-actions');const period=field(controls,'Месяц отчёта',input('month',financePeriod));period.max=todayMsk().slice(0,7);
        const search=input('search');search.placeholder='Поиск по лагерю';field(controls,'Лагерь',search);
        const mode=field(controls,'Показать',select([['all','Все клиенты'],['debt','С задолженностью'],['overdue','С просрочкой'],['received','С поступлениями'],['missing','Без начислений']],initialMode||(summaryOnly?'all':'debt')));
        const sort=field(controls,'Сортировка',select([['received','По поступлениям за всё время'],['periodReceived','По поступлениям за месяц'],['debt','По задолженности'],['overdue','По просрочке'],['name','По названию']],initialMode==='debt'||initialMode==='overdue'?'debt':summaryOnly?'received':'debt'));
        const dataArea=el('div'),listing=el('div');if(display==='summary'){search.closest('label').hidden=true;mode.closest('label').hidden=true;sort.closest('label').hidden=true;}host.append(el('h3',display==='clients'?'Финансы по клиентам':'Финансовая картина'),controls);if(display!=='clients'||initialMode==='debt')host.append(dataArea);if(display!=='summary')host.append(listing);host.append(financeNotice());
        function drawRows(s){
          const rows=s.clients.filter(r=>r.client_name.toLocaleLowerCase('ru').includes(search.value.toLocaleLowerCase('ru'))&&(mode.value==='all'||mode.value==='debt'&&r.debt>0||mode.value==='overdue'&&r.overdue>0||mode.value==='received'&&r.received>0||mode.value==='missing'&&!r.chargeCount)).sort((a,b)=>sort.value==='name'?a.client_name.localeCompare(b.client_name,'ru'):b[sort.value]-a[sort.value]||a.client_name.localeCompare(b.client_name,'ru'));
          const debtMode=['debt','overdue'].includes(mode.value);listing.replaceChildren(el('h3',(debtMode?'Должники':'Финансы по клиентам')+' · '+rows.length),table(debtMode?['Лагерь','Задолженность','Просрочено','Срок старейшего неоплаченного','Начислено всего','Получено всего','Карточка']:['Лагерь','Получено за месяц','Получено всего','Начислено всего','Расчётный остаток','Просрочено','Карточка'],rows.map(r=>{const b=button('Карточка',()=>showClientFinance(r.client_id,b));b.classList.add('sales-v4-card-link');const n=button(r.client_name,()=>showClientFinance(r.client_id,n));const oldest=[...r.chargeRows,...r.openingRows].filter(c=>c.remaining>0&&c.due_date).map(c=>c.due_date).sort()[0]||'—';return debtMode?[n,rub(r.debt),rub(r.overdue),oldest,rub(r.charged),rub(r.received),b]:[n,rub(r.periodReceived),rub(r.received),rub(r.charged),(r.chargeCount||r.openingCount)?rub(r.debt):'Нет начислений',(r.chargeCount||r.openingCount)?rub(r.overdue):'—',b]})));if(!rows.length)listing.append(el('p','Нет клиентов по выбранному фильтру. Отсутствие начислений не подтверждает отсутствие задолженности.','sales-v4-muted'));
        }
        let s;
        function draw(){if(!period.value||period.value>todayMsk().slice(0,7))return;financePeriod=period.value;s=snapshot();const t=s.total;dataArea.replaceChildren(el('p','Данные на '+s.cutoff+' · '+t.paymentCount+' поступлений · '+t.chargeCount+' начислений'),metricGrid([
          ['Получено за месяц',rub(t.periodReceived),'Все продукты','positive'],['Получено за всё время',rub(t.received),'Все подтверждённые поступления','positive'],['Начислено за месяц',rub(t.periodCharged),'Зарегистрированные начисления'],['Начислено всего',rub(t.charged),'Зарегистрированные начисления'],['Расчётная дебиторка',rub(t.debt),s.clients.filter(r=>r.debt>0).length+' клиентов · открыть список',undefined,()=>{view='debt';render()}],['Просрочка',rub(t.overdue),s.clients.filter(r=>r.overdue>0).length+' клиентов · открыть список','danger',()=>{debtEntry='overdue';view='debt';render()}],['Без срока оплаты',rub(t.noDue),'Часть расчётной задолженности'],['Не распределено',rub(t.unallocated),'Требуется сверка']]),el('h3','Поступления по продуктам'),table(['Продукт','За месяц','За всё время','Начислено всего','Остаток'],Object.entries(s.products).sort((a,b)=>b[1].received-a[1].received).map(([p,v])=>[labels[p]||p,rub(v.periodReceived),rub(v.received),rub(v.charged),rub(v.debt)])));
          if(initialMode==='debt')dataArea.replaceChildren(metricGrid([['Расчётная дебиторка',rub(t.debt),s.clients.filter(r=>r.debt>0).length+' должников',t.debt>0?'danger':undefined],['Просрочка',rub(t.overdue),s.clients.filter(r=>r.overdue>0).length+' с просрочкой','danger'],['Без срока оплаты',rub(t.noDue),'Часть задолженности']]),el('p','Расчёт на '+s.cutoff+'; требуется сверка периодов счетов и оплат.','sales-v4-muted'));if(s.issues.unmatched)dataArea.append(el('p','Требуют сверки записи без корректной связи с договором/клиентом: '+s.issues.unmatched));if(display!=='summary')drawRows(s);
        }
        period.onchange=draw;search.oninput=mode.onchange=sort.onchange=()=>{if(s&&display!=='summary')drawRows(s)};draw();
      }catch(e){if(host.isConnected)host.replaceChildren(el('p','Не удалось загрузить финансовую картину: '+e.message),button('Повторить',()=>{financeData=null;host.remove();renderFinanceDashboard(summaryOnly,display,initialMode)}))}})();
    }
    let directionData=null,directionPending=null,directionGen=0,planningDirection='site';
    const directionSpecs={site:{title:'Продажа сайтов',unit:'сайтов',fact:'Подписанный договор на сайт · количество сайтов'},comfort_booking:{title:'Comfort Booking',unit:'подключений',fact:'Фактические самостоятельные подключения по дате подключения'}};
    async function readDirectionPlans(){
      const rows=[];for(let i=0;i<100000;i+=500){const part=await request(sb.from('sales_v4_direction_plans').select('direction,year,month_no,value,updated_at').order('direction').order('year').order('month_no').range(i,i+499));rows.push(...part);if(part.length<500)return rows}throw Error('Лимит выборки планов превышен');
    }
    // A slow request from a previous refresh may not replace newer data.
    function invalidateDirectionData(){directionGen++;directionData=null;directionPending=null;directionPlanUpdates.clear()}
    function announceDirectionChange(message,planRow=null){
      if(!authorized()||currentUser.id!==owner)return;
      document.getElementById('salesV4Panel')?.salesV4DirectionsChanged?.(message,planRow);
    }
    function loadDirectionData(){
      if(directionData)return Promise.resolve(directionData);
      if(directionPending)return directionPending;
      const gen=directionGen;
      const pending=Promise.all([
        readDirectionPlans(),
        all('sales_v4_website_sales','id,client_id,client_name,seller_id,contract_number,signed_on,site_count,status,change_reason,revision'),
        all('salary_product_sales','id,product_type,connected_on'),
        all('profiles','id,full_name,role,active')
      ]).then(([plans,sites,standalone,members])=>{if(!active()||gen!==directionGen)throw Error('Данные обновлены, повторите действие');const merged=mergePlanRows(plans,directionPlanUpdates,directionKey);directionPlanUpdates.clear();return directionData={plans:merged,sites,standalone,members}})
      .finally(()=>{if(directionPending===pending)directionPending=null});
      directionPending=pending;return pending;
    }
    const directionFmt=n=>n==null?'Не задан':String(n);
    const directionPct=(fact,goal)=>goal>0?Math.round(fact/goal*100)+'%':'—';
    function directionProgress(title,actual,target){
      return target===0?metricGrid([[title,'0 · факт '+actual,'План задан: 0']]):progressMetric(title,actual,target)
    }
    function renderDirectionOverview(host,year,monthNo){
      host.append(el('p','Загрузка отдельных планов…','sales-v4-muted'));
      let seq=0;
      function draw(d){
        host.replaceChildren(el('h3','Новые направления'));
        for(const [code,spec] of Object.entries(directionSpecs)){
          const m=core.directionPlanModel(code,year,todayMsk(),d.plans,d.sites,d.standalone);
          host.append(directionProgress(spec.title+' · год',m.total,m.annual),directionProgress(spec.title+' · месяц',m.facts[monthNo-1],m.goals[monthNo-1]));
        }
      }
      directionViewUpdate=async()=>{const token=++seq;try{const d=await loadDirectionData();if(!active()||!host.isConnected||token!==seq)return;keepPlanPosition(host,()=>draw(d))}catch(e){if(active()&&host.isConnected&&token===seq)status.textContent='Не удалось обновить отдельные планы: '+e.message}};directionViewUpdate();
    }
    function renderDirectionPlanning(host,year,monthNo,months){
      host.className='sales-v4-direction-plan';
      host.append(el('h3','Отдельные планы продаж'),el('p','Загрузка…'));
      let seq=0,displayed=false;
      directionViewUpdate=async row=>{if(displayed&&row&&(row.year!==year||row.direction!==planningDirection))return;const token=++seq;try{
        const d=await loadDirectionData();if(!active()||!host.isConnected||token!==seq)return;keepPlanPosition(host,()=>draw(d));displayed=true;
      }catch(e){if(!active()||!host.isConnected||token!==seq)return;if(displayed)status.textContent='Не удалось обновить: '+e.message;else host.replaceChildren(el('h3','Отдельные планы продаж'),el('p','Не удалось загрузить: '+e.message),button('Повторить',()=>{invalidateDirectionData();directionViewUpdate?.()}))}};directionViewUpdate();
      function draw(d){
        if(!active()||!host.isConnected)return;host.replaceChildren();
        const code=planningDirection,spec=directionSpecs[code];
        const m=core.directionPlanModel(code,year,todayMsk(),d.plans,d.sites,d.standalone);
        const title=el('h3','Отдельные планы продаж');const nav=el('div',undefined,'sales-v5-tabs');
        nav.setAttribute('role','group');nav.setAttribute('aria-label','Направления продаж');
        for(const [id,conf] of Object.entries(directionSpecs)){
          const tab=button(conf.title,()=>{if(directionSaving)return;planningDirection=id;draw(d);host.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})});tab.setAttribute('aria-pressed',String(id===code));nav.append(tab)
        }
        host.append(title,el('p','Планы независимы от лагерей, месячной зарплаты и контракторства.','sales-v4-muted'),nav,el('h3',spec.title+' · '+year));
        const countLabel=spec.unit;
        const annual=m.annual,monthly=m.goals[monthNo-1],fact=m.facts[monthNo-1];
        host.append(metricGrid([['Годовой план · '+spec.title,directionFmt(annual),countLabel],['Факт за год · '+spec.title,String(m.total),spec.fact,'positive'],['План месяца · '+spec.title,directionFmt(monthly),months[monthNo-1]],['Факт за месяц · '+spec.title,String(fact),months[monthNo-1],'positive']]),directionProgress('Год · '+spec.title,m.total,annual),directionProgress(months[monthNo-1]+' · '+spec.title,fact,monthly));
        const form=el('form',undefined,'sales-v4-actions'),annualInput=field(form,'Годовой план · '+spec.title,input('number',annual??''));annualInput.min='0';annualInput.max='100000';annualInput.step='1';annualInput.required=true;
        const annualSave=el('button','Сохранить годовой план · '+spec.title,'btn primary');annualSave.type='submit';const annualError=el('p',undefined,'sales-v4-dialog-error');annualError.setAttribute('role','alert');form.append(annualSave);host.append(form,annualError);
        form.onsubmit=async e=>{e.preventDefault();const n=Number(annualInput.value);if(annualInput.value===''||!Number.isInteger(n)||n<0||n>100000)return;if(annual!==null&&annual!==n&&!window.confirm('Изменить годовой план '+spec.title+' с '+annual+' на '+n+'?'))return;await savePlan(code,year,0,n,annualSave,annualError,null)};
        let cum=0;
        host.append(el('h3','Помесячный план-факт · '+spec.title),table(['Месяц','План','Факт','Выполнение','Осталось','Факт накопительно'],months.map((name,i)=>{
          const goal=m.goals[i],f=m.facts[i];cum+=f;
          const edit=button(goal==null?'Задать план':String(goal),()=>editPlan(code,i+1,goal));edit.classList.add('sales-v4-card-link');edit.setAttribute('aria-label','План '+spec.title+' · '+name);
          return [name,edit,String(f),directionPct(f,goal),goal==null?'—':String(Math.max(0,goal-f)),String(cum)]
        })),el('p',spec.fact+'. Ноль — заданный план; «Не задан» — отсутствующая цель. Платежи, выручка и запуск сайта не меняют счётчик подписанных продаж.','sales-v4-fin-notice'));
        if(code==='site')renderWebsiteRegistry(d);
      }
      function buildDialog(titleText){
        if(host.querySelector('dialog'))return null;
        const dialog=el('dialog',undefined,'sales-v4-product-dialog');dialog.setAttribute('aria-label',titleText);
        const form=el('form'),fields=el('div',undefined,'sales-v4-dialog-fields'),error=el('p',undefined,'sales-v4-dialog-error');error.setAttribute('role','alert');
        const controls=el('div',undefined,'sales-v4-dialog-footer');
        const cancel=button('Отмена',()=>{if(!directionSaving)dialog.close()}),save=el('button','Сохранить','btn primary');save.type='submit';
        controls.append(cancel,save);form.append(fields,error,controls);dialog.append(el('h3',titleText),form);host.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.addEventListener('cancel',e=>{if(directionSaving)e.preventDefault()});
        return {dialog,form,fields,error,cancel,save};
      }
      function editPlan(code,m,v){
        const spec=directionSpecs[code],w=buildDialog('План '+spec.title+' · '+months[m-1]+' '+year);if(!w)return;
        const val=field(w.fields,'План месяца · '+spec.title,input('number',v??''));val.min='0';val.max='100000';val.step='1';val.required=true;
        w.save.textContent='Сохранить план месяца';w.form.onsubmit=e=>{e.preventDefault();const n=Number(val.value);if(val.value!==''&&Number.isInteger(n)&&n>=0&&n<=100000)savePlan(code,year,m,n,w.save,w.error,w)};
        w.dialog.showModal();val.focus();
      }
      async function savePlan(code,y,m,n,btn,error,w){
        if(!active()||!host.isConnected)return;if(directionSaving){status.textContent='Дождись завершения сохранения';return}directionSaving=true;btn.disabled=true;if(w)w.cancel.disabled=true;error.textContent='';
        try{
          const row={direction:code,year:y,month_no:m,value:n,updated_by:currentUser.id,updated_at:new Date().toISOString()};
          await request(sb.from('sales_v4_direction_plans').upsert(row,{onConflict:'direction,year,month_no'}));
          if(w?.dialog.isConnected)w.dialog.close();announceDirectionChange('Отдельный план сохранён',row);
        }catch(e){if(error.isConnected)error.textContent='Не удалось сохранить план: '+e.message}
        finally{directionSaving=false;btn.disabled=false;if(w)w.cancel.disabled=false}
      }
      function renderWebsiteRegistry(d){
        const wrap=el('section');wrap.append(el('h3','Реестр подписанных договоров на сайты'),el('p','Факт = количество сайтов по подписанным договорам. Реестр самостоятельный: не создаёт лагерь, начисление или оплату.','sales-v4-muted'));
        wrap.append(button('Зафиксировать продажу сайта',()=>editWebsite(d,null)));
        const ym=year+'-'+String(monthNo).padStart(2,'0');
        const rows=d.sites.filter(r=>r.signed_on?.slice(0,7)===ym).sort((a,b)=>b.signed_on.localeCompare(a.signed_on)||String(a.contract_number).localeCompare(String(b.contract_number)));
        wrap.append(el('h3','Договоры · '+months[monthNo-1]+' '+year),table(['Заказчик','Менеджер','№ договора','Дата подписания','Сайтов','Статус','Действия'],rows.map(r=>{
          const actions=el('div',undefined,'sales-v4-actions');
          const correct=button('Исправить',()=>editWebsite(d,r));correct.setAttribute('aria-label','Исправить договор '+r.contract_number);
          const toggle=button(r.status==='signed'?'Отменить продажу':'Восстановить продажу',()=>toggleWebsite(r));toggle.setAttribute('aria-label',(r.status==='signed'?'Отменить':'Восстановить')+' договор '+r.contract_number);
          actions.append(correct,toggle);
          return [r.client_name,d.members.find(p=>p.id===r.seller_id)?.full_name||'Сотрудник недоступен',r.contract_number,r.signed_on,String(r.site_count),r.status==='signed'?'Подписан':'Отменён',actions]
        })));host.append(wrap)
      }
      function editWebsite(d,old){
        if(directionSaving)return;const w=buildDialog(old?'Исправить продажу сайта':'Зафиксировать продажу сайта');if(!w)return;
        const clients=[...data.clients].sort((a,b)=>String(a.client_name).localeCompare(String(b.client_name),'ru'));
        const client=field(w.fields,'Клиент из базы (необязательно)',select([['','Новый / вне реестра'],...clients.map(c=>[c.id,c.client_name])],old?.client_id||''));
        const cname=field(w.fields,'Заказчик',input('text',old?.client_name||''));cname.required=true;cname.maxLength=250;
        const syncClient=()=>{const linked=clients.find(c=>c.id===client.value);if(linked)cname.value=linked.client_name;cname.readOnly=!!linked};client.onchange=syncClient;if(client.value)syncClient();
        const roster=d.members.filter(p=>p.active===true&&['manager','employee'].includes(p.role));
        if(old?.seller_id&&!roster.some(p=>p.id===old.seller_id)){const former=d.members.find(p=>p.id===old.seller_id);roster.push({id:old.seller_id,full_name:(former?.full_name||'Недоступный сотрудник')+' (неактивен)'})}
        roster.sort((a,b)=>String(a.full_name||'').localeCompare(String(b.full_name||''),'ru'));
        const seller=field(w.fields,'Менеджер',select([['','Выберите менеджера'],...roster.map(p=>[p.id,p.full_name||'Сотрудник'])],old?.seller_id||''));seller.required=true;
        const contract=field(w.fields,'Номер договора на сайт',input('text',old?.contract_number||''));contract.required=true;contract.maxLength=150;
        const signed=field(w.fields,'Дата подписания договора',input('date',old?.signed_on||todayMsk()));signed.required=true;signed.max=todayMsk();
        const count=field(w.fields,'Количество сайтов по договору',input('number',old?.site_count??1));count.min='1';count.max='100000';count.step='1';count.required=true;
        const reason=old?field(w.fields,'Причина исправления',input('text','')):null;if(reason){reason.required=true;reason.maxLength=500}
        w.save.textContent=old?'Сохранить исправление':'Зафиксировать подписание';
        w.form.onsubmit=e=>{e.preventDefault();const n=Number(count.value);if(!cname.value.trim()||!contract.value.trim()||!seller.value||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(signed.value)||signed.value>todayMsk()||!Number.isInteger(n)||n<1||n>100000||(old&&!reason.value.trim())){w.error.textContent='Заполни корректно обязательные поля.';return}
          const row={client_id:client.value||null,client_name:cname.value.trim(),seller_id:seller.value,contract_number:contract.value.trim(),signed_on:signed.value,site_count:n};
          if(old)row.change_reason=reason.value.trim();
          saveWebsite(old,row,w)
        };
        w.dialog.showModal();(client.value?contract:cname).focus()
      }
      function toggleWebsite(row){
        if(directionSaving)return;const cancel=row.status==='signed',w=buildDialog(cancel?'Отменить подписанную продажу':'Восстановить подписанную продажу');if(!w)return;
        w.fields.append(el('p',(cancel?'Отмена исключит':'Восстановление вернёт')+' '+row.site_count+' сайтов в факт месяца по дате '+row.signed_on+'. Запись в истории сохранится.'));
        const reason=field(w.fields,'Причина изменения',input('text',''));reason.required=true;reason.maxLength=500;
        w.save.textContent=cancel?'Подтвердить отмену':'Подтвердить восстановление';
        w.form.onsubmit=e=>{e.preventDefault();if(!reason.value.trim())return;saveWebsite(row,{status:cancel?'cancelled':'signed',change_reason:reason.value.trim()},w)};
        w.dialog.showModal();reason.focus()
      }
      async function saveWebsite(old,row,w){
        if(!active()||!host.isConnected)return;if(directionSaving){status.textContent='Дождись завершения сохранения';return}directionSaving=true;w.save.disabled=w.cancel.disabled=true;w.error.textContent='';let stale=false;
        try{
          const result=old?await request(sb.from('sales_v4_website_sales').update(row).eq('id',old.id).eq('revision',old.revision).select('id,revision')):await request(sb.from('sales_v4_website_sales').insert(row).select('id,revision'));
          if(!Array.isArray(result)||result.length!==1){w.error.textContent='Запись не сохранена: версия изменилась или результат неизвестен. Закрой форму и обнови данные перед повтором.';invalidateDirectionData();stale=true;return}
          if(w.dialog.isConnected)w.dialog.close();announceDirectionChange('Данные продажи сохранены');
        }catch(e){if(w.error.isConnected){stale=!/^23[0-9]{3}$|^22[0-9]{3}$|^P0001$/.test(String(e?.code||''));if(stale)invalidateDirectionData();w.error.textContent=stale?'Результат сохранения не подтверждён: '+e.message+'. Закрой форму и обнови данные перед повтором.':'Не удалось сохранить: '+e.message}}
        finally{directionSaving=false;w.save.disabled=stale;w.cancel.disabled=false}
      }
    }
    function renderAnnualPlan(){
      const host=el('section',undefined,'sales-v4-annual');content.append(host);
      const campHost=el('div');let directionHost=el('section');host.append(campHost,directionHost);
      campHost.append(el('h3','Годовой план и ежемесячные цели'),el('p','Загрузка плана…'));
      const current=todayMsk(),cy=Number(current.slice(0,4));let year=planningYear??cy,monthNo=planningMonth??Number(current.slice(5,7)),plans=[],operational=[];
      const months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
      const fmt=n=>n==null?'Не задан':String(n);
      const pct=(f,p)=>p>0?Math.round(f/p*100)+'%':'—';
      const stored=(y,m)=>plans.find(p=>p.year===y&&p.month_no===m);
      const reference=(y,m)=>operational.find(p=>p.month===y+'-'+String(m).padStart(2,'0')+'-01')?.target_plan;
      function goal(y,m){return stored(y,m)?.value??reference(y,m)??null}
      function facts(y){const counts=Array(12).fill(0);for(const c of data.contracts){const date=c.credited_date||c.signed_date||'';if(c.status==='terminated'||date.slice(0,4)!==String(y)||date>current)continue;const m=Number(date.slice(5,7));if(m>=1&&m<=12)counts[m-1]++;}return counts}
      function drawCamp(){
        if(!active()||!host.isConnected)return;
        campHost.replaceChildren();
        const head=el('div',undefined,'sales-v4-dialog-head sales-v5-plan-heading');head.append(el('h3','Годовой план и ежемесячные цели'));
        const picker=select(Array.from({length:6},(_,i)=>[String(cy+2-i),String(cy+2-i)]),String(year));picker.setAttribute('aria-label','Год плана');picker.onchange=()=>{year=Number(picker.value);planningYear=year;draw()};picker.classList.add('sales-v5-period-picker');const jump=button('Планы сайтов и Comfort Booking',()=>host.querySelector('.sales-v4-direction-plan')?.scrollIntoView({block:'start'}));jump.classList.add('sales-v5-quiet-link');head.append(picker,jump);campHost.append(head);
        const actual=facts(year),total=actual.reduce((s,n)=>s+n,0),annual=stored(year,0)?.value??null,goals=months.map((_,i)=>goal(year,i+1)),goalSum=goals.reduce((s,n)=>s+(n??0),0);
        const configured=goals.filter(n=>n!==null).length,remaining=annual===null?null:Math.max(0,annual-total);
        const currentMonth=Number(current.slice(5,7));const elapsed=year<cy?12:year>cy?0:currentMonth-1;
        const passedFact=actual.slice(0,elapsed).reduce((s,n)=>s+n,0),passedGoals=goals.slice(0,elapsed),passedComplete=passedGoals.every(n=>n!==null);
        const leftMonths=year<cy?0:year>cy?12:13-currentMonth;
        campHost.append(metricGrid([['План на год',fmt(annual),'Фиксированный ориентир'],['Факт за год',String(total),'Зачтённые договорные записи','positive'],['Выполнение плана',pct(total,annual),'Факт / годовой план'],['Осталось до плана',fmt(remaining),leftMonths&&remaining!==null?'Нужно в среднем '+Math.ceil(remaining/leftMonths)+' в месяц':''],['Сумма целей',String(goalSum),configured+' из 12 месяцев'],['Факт закрытых месяцев',String(passedFact),passedComplete&&elapsed?'Цели: '+passedGoals.reduce((s,n)=>s+n,0):'Не все цели заданы']]));
        if(annual!==null&&annual>0){const bar=el('div',undefined,'sales-v4-annual-progress');bar.setAttribute('role','progressbar');bar.setAttribute('aria-valuenow',String(Math.min(100,Math.round(total/annual*100))));bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-label','Выполнение годового плана');const fill=el('div');fill.style.width=Math.min(100,total/annual*100)+'%';bar.append(fill);campHost.append(bar)}
        const form=el('form',undefined,'sales-v4-actions');const plan=field(form,'Годовой план, лагерей',input('number',annual??''));plan.min='1';plan.max='100000';plan.step='1';plan.required=true;
        const save=el('button',annual===null?'Зафиксировать план':'Сохранить годовой план','btn primary');save.type='submit';form.append(save);campHost.append(form);
        form.onsubmit=async e=>{e.preventDefault();const n=Number(plan.value),y=year;if(!Number.isInteger(n)||n<1||n>100000)return;if(annual!==null&&n!==annual&&!window.confirm('Изменить зафиксированный годовой план с '+annual+' на '+n+'?'))return;await persist(y,0,n,save)};
        const monthly=el('section',undefined,'sales-v5-month-plan');const monthHead=el('div',undefined,'sales-v4-dialog-head sales-v5-plan-heading');monthHead.append(el('h3','План-факт за месяц'));const monthPicker=select(months.map((m,i)=>[String(i+1),m]),String(monthNo));monthPicker.setAttribute('aria-label','Месяц план-факта');monthPicker.classList.add('sales-v5-period-picker');monthPicker.onchange=()=>{monthNo=Number(monthPicker.value);planningMonth=monthNo;draw()};monthHead.append(monthPicker);monthly.append(monthHead);
        const mg=stored(year,monthNo)?.value??null,mp=reference(year,monthNo)??null,mf=actual[monthNo-1];monthly.append(metricGrid([['Цель месяца',fmt(mg),'Управленческая цель'],['План месяца',fmt(mp),'Из раздела «Месяц»'],['Факт за месяц',String(mf),months[monthNo-1]+' '+year,'positive'],['Выполнение плана',pct(mf,mp),mp===null?'План не задан':'Осталось '+Math.max(0,mp-mf)],['Выполнение цели',pct(mf,mg),'Факт / цель'],['Осталось до цели',fmt(mg===null?null:Math.max(0,mg-mf)),mg!==null&&mf>=mg?'Цель достигнута':'Лагерей']]),progressMetric('Выполнение месячной цели',mf,mg));
        const editMonth=button(mg===null?'Задать цель месяца':'Изменить цель месяца',()=>editGoal(year,monthNo,mg??mp));editMonth.classList.add('sales-v5-quiet-link');monthly.append(editMonth);campHost.append(monthly);
        let cum=0;const rows=months.map((m,i)=>{const no=i+1,v=goals[i],f=actual[i];cum+=f;const edit=button(stored(year,no)?String(v):v===null?'Задать цель':String(v)+' · ориентир',()=>editGoal(year,no,v));edit.classList.add('sales-v4-card-link');edit.setAttribute('aria-label','Цель '+m);return [m,edit,String(f),pct(f,v),v===null?'—':String(f-v>0?'+'+(f-v):f-v),String(cum)]});
        campHost.append(el('h3','Помесячный план-факт'),table(['Месяц','Цель','Факт','Выполнение','Отклонение от цели','Факт накопительно'],rows),el('p','План месяца в сводке — действующий показатель раздела «Месяц», цель — отдельное управленческое значение. Цели в этой таблице независимы от фиксированного годового плана и зарплатного расчёта. «Ориентир» — текущая цель из старого месячного плана; нажми, чтобы задать отдельную управленческую цель. Факт соответствует действующей доске: по дате зачёта, при её отсутствии — по дате подписания, без расторгнутых договоров. Исторический факт ограничен полнотой реестра.','sales-v4-fin-notice'));
        }
      function draw(){drawCamp();const next=el('section');directionHost.replaceWith(next);directionHost=next;renderDirectionPlanning(directionHost,year,monthNo,months)}
      managementViewUpdate=null;
      const applyManagementRow=row=>{if(!active()||!host.isConnected)return;plans=mergePlanRows(plans,new Map([[managementKey(row),row]]),managementKey);if(row.year===year)keepPlanPosition(host,drawCamp)};
      async function persist(y,m,n,btn,error,dialog){
        if(!active()||managementSaving)return;managementSaving=true;btn.disabled=true;
        try{const row={year:y,month_no:m,value:n,updated_by:currentUser.id,updated_at:new Date().toISOString()};await request(sb.from('sales_v4_management_plans').upsert(row,{onConflict:'year,month_no'}));if(dialog?.isConnected)dialog.close();if(authorized()&&currentUser.id===owner)document.getElementById('salesV4Panel')?.salesV4ManagementChanged?.(row)}
        catch(e){if(error?.isConnected)error.textContent='Ошибка сохранения: '+e.message;else showError(e)}
        finally{managementSaving=false;btn.disabled=false}
      }
      function editGoal(y,m,v){
        if(host.querySelector('dialog'))return;const dialog=el('dialog',undefined,'sales-v4-product-dialog');dialog.setAttribute('aria-labelledby','salesV4GoalTitle');
        const title=el('h3',months[m-1]+' '+y);title.id='salesV4GoalTitle';
        const form=el('form');const fields=el('div',undefined,'sales-v4-dialog-fields');const val=field(fields,'Цель месяца, лагерей',input('number',v??''));val.min='0';val.max='100000';val.step='1';val.required=true;
        const err=el('p',undefined,'sales-v4-dialog-error');err.setAttribute('role','alert');const footer=el('div',undefined,'sales-v4-dialog-footer');const cancel=button('Отмена',()=>{if(!managementSaving)dialog.close()});const save=el('button','Сохранить цель','btn primary');save.type='submit';footer.append(cancel,save);form.append(fields,err,footer);dialog.append(title,form);host.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.addEventListener('cancel',e=>{if(managementSaving)e.preventDefault()});form.onsubmit=e=>{e.preventDefault();const n=Number(val.value);if(val.value!==''&&Number.isInteger(n)&&n>=0&&n<=100000)persist(y,m,n,save,err,dialog)};dialog.showModal();val.focus();
      }
      (async()=>{try{[plans,operational]=await Promise.all([all('sales_v4_management_plans','year,month_no,value,updated_at','year','month_no'),all('month_settings','month,target_plan','month')]);plans=mergePlanRows(plans,managementPlanUpdates,managementKey);managementPlanUpdates.clear();managementViewUpdate=applyManagementRow;draw()}catch(e){if(host.isConnected)host.replaceChildren(el('h3','Годовой план и ежемесячные цели'),el('p','Не удалось загрузить план: '+e.message));}})();
    }
    // Read-only management view: actual registries and explicit unavailable data.
    const resultTabs=[['result-plan','Прогноз плана'],['result-funnel','Воронка сделок'],['result-handoff','Договор → запуск'],['result-money','Деньги 7/30'],['result-growth','Рост по базе']];
    let resultPeriod='',resultLoads={},resultRefreshVersion=0;
    function resultLoad(key,fn){
      const cache=resultLoads;if(!cache[key])cache[key]=Promise.resolve().then(fn).catch(e=>{delete cache[key];throw e});
      return resultLoads[key];
    }
    function renderResults(){
      const host=el('section',undefined,'sales-v4-cockpit-block');content.append(host);
      const note=(t)=>host.append(el('p',t,'sales-v4-muted'));
      const cards=(items)=>host.append(metricGrid(items));
      const link=(title,route)=>host.append(button(title,()=>window.v13Go(route)));
      const good=()=>active()&&host.isConnected;
      const fail=()=>{if(good()){host.replaceChildren(el('p','Нет доступных данных: загрузка не завершена. Нажмите «Обновить».','sales-v4-muted'));}};
      const today=todayMsk(), current=today.slice(0,7);
      const choose=typeof selectedMonth==='string'&&/^\d{4}-\d{2}$/.test(selectedMonth)?selectedMonth:current;
      if(!resultPeriod)resultPeriod=choose;
      if(view==='result-plan'){
        const controls=el('div',undefined,'sales-v4-actions');const period=field(controls,'Месяц плана',input('month',resultPeriod));period.onchange=()=>{if(!/^\d{4}-\d{2}$/.test(period.value))return;resultPeriod=period.value;render()};
        host.append(controls);note('План и подтверждённый факт раздельно по направлениям. Обещания и прогнозы по конкретным сделкам пока не ведутся в доске.');
        const body=el('div');host.append(body,button('Открыть планы и корректировать в действующем разделе',()=>{window.v13Go('v4-overview');document.getElementById('salesV4Panel')?.querySelectorAll('button').forEach(b=>{if(b.textContent==='План-факт')b.click()})}));
        body.append(el('p','Загрузка планов…'));
        const periodValue=resultPeriod,year=Number(periodValue.slice(0,4)),monthNo=Number(periodValue.slice(5,7));
        const draws=Promise.all([resultLoad('plans',()=>Promise.all([all('sales_v4_management_plans','year,month_no,value','year','month_no'),all('month_settings','month,target_plan','month')])),loadDirectionData()]);
        draws.then(([[plans,operational],d])=>{
          if(!good())return;
          const count=data.contracts.filter(c=>c.status!=='terminated'&&!!(c.credited_date||c.signed_date)&&(c.credited_date||c.signed_date)<=today&&(c.credited_date||c.signed_date).slice(0,7)===periodValue).length;
          const cb=plans.find(p=>p.year===year&&p.month_no===monthNo)?.value??operational.find(p=>p.month===periodValue+'-01')?.target_plan??null;
          const rows=[['CampBox',cb,count,'Договоры по дате зачёта']];
          for(const [code,label] of [['site','Сайты'],['comfort_booking','Comfort Booking']]){
            const m=core.directionPlanModel(code,year,today,d.plans,d.sites,d.standalone);
            rows.push([label,m.goals[monthNo-1],m.facts[monthNo-1],code==='site'?'Подписанные сайты, шт.':'Подключения продукта']);
          }
          body.replaceChildren(table(['Направление','План','Факт','Осталось до плана','Источник'],rows.map(([label,plan,fact,basis])=>[label,plan==null?'Не задан':String(plan),String(fact),plan==null?'—':String(Math.max(plan-fact,0)),basis])));
        }).catch(fail);
      }else if(view==='result-funnel'){
        note('Когортная воронка сделок недоступна: в доске отсутствуют стабильный идентификатор сделки, история отдельных этапов и источник лида. Активности менеджеров не являются конверсией сделок.');
        cards([['Когортная конверсия','Нет данных','Нужна история этапов CRM'],['Атрибуция лида','Нет данных','Не ведётся источник сделки'],['Обязательства по сделкам','Нет данных','Не равны следующему контакту']]);
        link('Действующая воронка активностей','funnel');link('Договоры и следующий шаг','contracts');
      }else if(view==='result-handoff'){
        const controls=el('div',undefined,'sales-v4-actions');const period=field(controls,'Месяц подписания',input('month',resultPeriod));period.onchange=()=>{if(!/^\d{4}-\d{2}$/.test(period.value))return;resultPeriod=period.value;render()};
        host.append(controls);note('Подтверждённая передача и оплата — отдельные признаки. Запуск CampBox по договору не фиксируется в доступном источнике. Предоплата возможна до запуска.');
        host.append(el('p','Загрузка подтверждений…'));
        const query=resultLoad('handoff',async()=>{
          const events=await all('sales_training_handoff_events','id,sales_user_id,contract_key,salary_contract_id,source_revision');
          const latest=new Map();for(const e of events){const key=e.sales_user_id+'|'+e.contract_key;const old=latest.get(key);if(!old||Number(old.source_revision)<Number(e.source_revision))latest.set(key,e)}
          const ids=[...latest.values()].map(e=>e.id);const ack=[];
          for(let i=0;i<ids.length;i+=100){const part=await request(sb.from('csm_training_handoff_acks').select('event_id').in('event_id',ids.slice(i,i+100)));ack.push(...(part||[]))}
          return {latest:[...latest.values()],ack:new Set(ack.map(x=>x.event_id))};
        });
        Promise.all([query,loadFinance()]).then(([h])=>{
          if(!good())return;const period=resultPeriod;
          const contracts=data.contracts.filter(c=>c.status!=='terminated'&&c.signed_date&&c.signed_date<=today&&c.signed_date.slice(0,7)===period);
          const paid=new Set(financeData.payments.filter(x=>x.event_type==='payment'&&['confirmed','paid'].includes(x.status)&&Number(x.amount)>0&&x.payment_date&&x.payment_date<=today).filter(x=>contracts.some(c=>c.id===x.contract_id&&c.client_id===x.client_id)).map(x=>x.contract_id));
          const transferred=new Set(h.latest.filter(x=>h.ack.has(x.id)&&contracts.some(c=>c.id===x.salary_contract_id)).map(x=>x.salary_contract_id));
          host.replaceChildren(controls,el('p','Подписано в '+period+'; статусы оплаты и передачи на '+today+'.','sales-v4-muted'));
          cards([['Подписано',String(contracts.length),'Реестр договоров'],['КСМ подтвердил',String(transferred.size),'Подтверждение последней передачи'],['Запуск','Нет данных','Нет единой даты запуска'],['Первая оплата',String(paid.size),'Договоры с подтверждённой оплатой']]);link('Договоры и передача','contracts');
        }).catch(fail);
      }else if(view==='result-money'){
        note('Сроки оплаты по расчётной задолженности на '+today+'. Горизонт 30 дней уже включает 7 дней; это не обещания клиентов.');
        host.append(el('p','Загрузка финансов…'));loadFinance().then(()=>{
          if(!good())return;const s=snapshot(current);const cutoff=s.cutoff;
          const horizon=n=>{const d=new Date(cutoff+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
          const rows=s.clients.flatMap(c=>[...c.chargeRows,...c.openingRows]).filter(r=>Number.isSafeInteger(r.remaining)&&r.remaining>0&&!r.reconciled);
          const within=n=>rows.filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.due_date||'')&&r.due_date>=cutoff&&r.due_date<=horizon(n)).reduce((a,r)=>a+r.remaining,0);
          host.replaceChildren(el('p','Расчёт на '+cutoff+' · согласно данным финансов. 30 дней включает 7 дней; ожидаемые деньги не равны полученным.','sales-v4-muted'));
          cards([['Получено за месяц',rub(s.total.periodReceived),'Подтверждённые платежи'],['Просрочка',rub(s.total.overdue),'Дата оплаты ранее '+cutoff],['К оплате за 7 дней',rub(within(7)),'Сегодня — '+horizon(7)],['К оплате за 30 дней',rub(within(30)),'Сегодня — '+horizon(30)],['Без срока',rub(s.total.noDue),'Нужно уточнить дату'],['Обещано','Нет данных','Обещания оплат не ведутся']]);host.append(financeNotice());link('Дебиторская задолженность и сверка','finance');
        }).catch(fail);
      }else if(view==='result-growth'){
        note('Фактические статусы активной клиентской базы. Не предложено — возможная точка роста, а не подтверждённый интерес; не проверено — не равно отсутствию продукта.');
        const matrix=core.productMatrix(data.clients,data.contracts,data.products,data.overrides).filter(c=>c.active);
        cards([['Активные клиенты',String(matrix.length),'Из клиентской базы'],['MRR сопровождения','Нет данных','Нет подтверждённой регулярной выручки по подписке']]);
        host.append(table(['Продукт','Подключён','Не предложен','В работе','Не проверен','Отключён'],core.productCodes.filter(p=>p!=='acquiring').map(p=>[labels[p],...['connected','not_offered','working','unknown','disconnected'].map(st=>String(matrix.filter(c=>st==='working'?['offered','connecting'].includes(c.products[p]):c.products[p]===st).length))])));
        link('Открыть продуктовую матрицу','v4-products');
      }
    }

    function renderOverview(){
      const now=todayMsk(),year=Number(now.slice(0,4)),month=now.slice(0,7);
      const activeContracts=data.contracts.filter(c=>c.status==='active'&&data.clients.some(x=>x.id===c.client_id&&x.active));
      const effective=c=>data.terms.filter(t=>t.contract_id===c.id&&t.effective_month<=month+'-01').sort((a,b)=>b.effective_month.localeCompare(a.effective_month))[0];
      const model=core.productMatrix(data.clients,data.contracts,data.products,data.overrides).filter(c=>c.active);
      const credited=data.contracts.filter(c=>c.status!=='terminated'&&(c.credited_date||c.signed_date||'')<=now);
      const actual=credited.filter(c=>(c.credited_date||c.signed_date||'').slice(0,4)===String(year)).length,monthActual=credited.filter(c=>(c.credited_date||c.signed_date||'').slice(0,7)===month).length;
      const go=id=>{view=id;render();actions.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})};
      const blocks=el('div',undefined,'sales-v4-cockpit-grid');content.append(blocks);
      function block(title,desc,action,label){const b=el('section',undefined,'sales-v4-cockpit-block');const h=el('div',undefined,'sales-v4-cockpit-head');const link=button(label||'Подробнее',action);link.classList.add('sales-v5-quiet-link');h.append(el('h3',title),link);b.append(h,el('p',desc,'sales-v4-muted'));blocks.append(b);return b}
      const annual=block('План-факт '+year,'Годовой ориентир и текущий месяц',()=>go('annual'),'Открыть план');
      const annualData=el('div');annual.append(annualData);
      const directionOverviewData=el('div');annual.append(directionOverviewData);renderDirectionOverview(directionOverviewData,year,Number(month.slice(5)));
      const money=block('Финансы','Поступления и расчётная задолженность',()=>go('money'),'Открыть финансы');
      const moneyData=el('div');money.append(moneyData);
      const clients=block('Клиентский контроль','Договоры, тарифы и CRM',()=>window.v13Go('v4-clients'),'Клиентская база');
      clients.append(metricGrid([['Активные лагеря',String(new Set(activeContracts.map(c=>c.client_id)).size),''],['Без тарифа',String(activeContracts.filter(c=>!effective(c)).length),'Договоров'],['Без номера договора',String(activeContracts.filter(c=>!c.contract_number?.trim()).length),'Договоров'],['Без ссылок CRM',String(model.filter(c=>{const x=data.crm.find(t=>t.client_id===c.client_id);return !x?.bitrix_campbox||!x?.bitrix_travelline}).length),'Лагерей']]));
      clients.append(button('Финансовые карточки',()=>go('clientmoney')));
      const products=block('Продуктовый охват','Подключения среди активных клиентов',()=>go('coverage'),'Подробнее');
      const independent=el('div');products.append(independent);standaloneProductArea(independent);
      const statuses=model.flatMap(c=>core.productCodes.filter(p=>p!=='acquiring').map(p=>c.products[p]));products.append(metricGrid([['Подключено',String(statuses.filter(s=>s==='connected').length),'Продуктовых позиций'],['В работе',String(statuses.filter(s=>['offered','connecting'].includes(s)).length),'Предложения и подключения'],['Не предложено',String(statuses.filter(s=>s==='not_offered').length),'Потенциал допродаж'],['Не проверено',String(statuses.filter(s=>s==='unknown').length),'Требуют проверки']]));
      annualData.append(metricGrid([['Факт за год',String(actual),'По реестру'],['Факт за месяц',String(monthActual),month]]));
      moneyData.append(el('p','Загрузка финансов…'));
      (async()=>{try{let [plans,operational]=await Promise.all([all('sales_v4_management_plans','year,month_no,value','year','month_no'),all('month_settings','month,target_plan','month')]);if(!active()||!annualData.isConnected)return;plans=mergePlanRows(plans,managementPlanUpdates,managementKey);managementPlanUpdates.clear();const draw=()=>{const plan=plans.find(p=>p.year===year&&p.month_no===0)?.value,goal=plans.find(p=>p.year===year&&p.month_no===Number(month.slice(5)))?.value??operational.find(p=>p.month===month+'-01')?.target_plan;annualData.replaceChildren(progressMetric('Выполнение годового плана',actual,plan),progressMetric('Цель месяца',monthActual,goal))};managementViewUpdate=row=>{plans=mergePlanRows(plans,new Map([[managementKey(row),row]]),managementKey);if(row.year===year)keepPlanPosition(annualData,draw)};draw();
      }catch(e){if(annualData.isConnected)annualData.append(el('p','Не удалось загрузить план: '+e.message))}})();
      (async()=>{try{await loadFinance();if(!active()||!moneyData.isConnected)return;const s=snapshot(month),t=s.total;moneyData.replaceChildren(metricGrid([['Получено за месяц',rub(t.periodReceived),'Все продукты','positive'],['Получено всего',rub(t.received),'Все продукты','positive'],['Расчётная дебиторка',rub(t.debt),s.clients.filter(r=>r.debt>0).length+' должников · открыть',undefined,()=>{financePeriod=month;go('debt')}],['Просрочка',rub(t.overdue),s.clients.filter(r=>r.overdue>0).length+' с просрочкой','danger',()=>{financePeriod=month;debtEntry='overdue';go('debt')}]]),receiptTrend(s),button('Все должники · '+s.clients.filter(r=>r.debt>0).length,()=>{financePeriod=month;go('debt')}),el('p','Расчётные остатки требуют бухгалтерской сверки.','sales-v4-muted'))}catch(e){if(moneyData.isConnected)moneyData.textContent='Не удалось загрузить финансы: '+e.message}})();
    }
    function standaloneProductArea(host){
      host.append(el('h3','Самостоятельные продажи · без зачёта в план лагерей'),button('Открыть продажи МУЗ и Comfort Booking',()=>{window.v13Go('salary');window.salaryOpenStandalone?.()}));
      const summary=el('div');host.append(summary,el('p','Счета и оплаты учитываются в финансовой сводке и дебиторке.','sales-v4-muted'));
      (async()=>{try{await loadFinance();if(!active()||!host.isConnected)return;const m=todayMsk().slice(0,7),sales=financeData.standalone.sales.filter(x=>x.connected_on.slice(0,7)===m);summary.replaceChildren(metricGrid([['МУЗ · продажи за месяц',String(sales.filter(x=>x.product_type==='order_management').length),m],['Comfort Booking · продажи за месяц',String(sales.filter(x=>x.product_type==='comfort_booking').length),m]]))}catch(e){if(host.isConnected)summary.textContent='Не удалось загрузить самостоятельные продажи: '+e.message}})();
    }
    function renderCoverage(){
      const model=core.productMatrix(data.clients,data.contracts,data.products,data.overrides).filter(c=>c.active);
      content.append(el('h3','Продуктовый охват'),table(['Продукт','Подключено','Не предложен','В работе','Не проверено'],core.productCodes.filter(p=>p!=='acquiring').map(p=>[labels[p],model.filter(c=>c.products[p]==='connected').length,model.filter(c=>c.products[p]==='not_offered').length,model.filter(c=>['offered','connecting'].includes(c.products[p])).length,model.filter(c=>c.products[p]==='unknown').length])),button('Открыть продуктовую матрицу',()=>window.v13Go('v4-products')));
    }
    // Read-only views of the same snapshot. An actual receipt is not an invoice allocation.
    function renderDebt(){
      const nav=el('div',undefined,'sales-v5-tabs');
      nav.setAttribute('role','group');nav.setAttribute('aria-label','Разделы дебиторской задолженности');
      const detail=el('div'),summary=el('div');summary.hidden=true;
      const views=[['debt','Должники'],['settled','Погашено'],['payments','Фактические оплаты'],['charges','Все начисления'],['summary','Сводка по лагерям']];
      let tab='debt', debtFilterDefault=debtEntry==='overdue'?'overdue':'all';debtEntry='';
      let switchTab=()=>{};
      const buttons=new Map(views.map(([key,title])=>{const btn=button(title,()=>switchTab(key));btn.setAttribute('aria-pressed',String(key===tab));nav.append(btn);return [key,btn]}));
      content.append(el('h3','Дебиторская задолженность'),nav,detail,summary);
      detail.append(el('p','Загрузка финансовых данных…'));
      (async()=>{try{
        await loadFinance();if(!active()||!detail.isConnected)return;
        detail.replaceChildren();
        const controls=el('div',undefined,'sales-v4-actions');
        const period=field(controls,'Месяц отчёта',input('month',financePeriod));period.max=todayMsk().slice(0,7);
        const search=field(controls,'Лагерь / договор',input('search'));search.placeholder='Название или номер договора';
        const product=field(controls,'Продукт',select([['all','Все продукты'],...Object.entries(labels)],'all'));
        const range=field(controls,'Периоды',select([['month','Только выбранный месяц'],['all','Вся история до даты отчёта']],'month'));
        const risk=field(controls,'Срок оплаты',select([['all','Все с долгом'],['overdue','Только просрочено'],['upcoming','Срок не наступил'],['noDue','Срок не указан']],debtFilterDefault));
        const context=el('div'),kpis=el('div'),output=el('div');
        const defaults={settled:'month',payments:'month',charges:'month'}, ranges={...defaults};
        let pair=null,returnTab='debt';
        const clear=button('Сбросить фильтры',()=>{pair=null;search.value='';product.value='all';risk.value='all';Object.assign(ranges,defaults);range.value=defaults[tab]||'month';draw()});
        controls.append(clear);detail.append(controls,context,kpis,output,financeNotice());
        const contracts=new Map(financeDataModel().contracts.map(c=>[c.id,c]));
        const no=id=>contracts.get(id)?.contract_number||'Без номера';
        const statusOf=c=>c.reconciled?'Учтено в сверке':c.remaining===0?(c.cents>0?'Погашено (расчёт)':'Нулевое начисление'):c.remaining===c.cents?'Не оплачено':'Частично оплачено';
        switchTab=(next)=>{
          if(tab!=='summary'&&tab!=='debt'&&!(tab==='payments'&&pair))ranges[tab]=range.value;
          if(next!=='payments')pair=null;
          tab=next;
          for(const [key,btn] of buttons)btn.setAttribute('aria-pressed',String(key===tab));
          detail.hidden=tab==='summary';summary.hidden=tab!=='summary';
          if(tab==='summary'){
            summary.replaceChildren();const count=content.children.length;renderFinanceDashboard(true,'clients');summary.append(...Array.from(content.children).slice(count));return;
          }
          summary.replaceChildren();period.value=financePeriod;range.value=ranges[tab]||'month';range.closest('label').hidden=tab==='debt';risk.closest('label').hidden=tab!=='debt';draw();
        };
        const openPayments=(c)=>{
          returnTab=tab;pair={contract:c.contract_id,product:c.product_type,client:c.client.client_name};
          switchTab('payments');range.value='all';draw();
        };
        function draw(){
          if(!active()||!detail.isConnected||tab==='summary'||!period.value||period.value>todayMsk().slice(0,7))return;
          financePeriod=period.value;const s=snapshot(),m=s.period,needle=search.value.trim().toLocaleLowerCase('ru');
          const match=(r,c)=>pair?c.contract_id===pair.contract&&c.product_type===pair.product:(product.value==='all'||c.product_type===product.value)&&(!needle||(r.client_name+' '+no(c.contract_id)).toLocaleLowerCase('ru').includes(needle));
          const allCharges=[],allPayments=[],last=new Map();
          for(const r of s.clients){
            for(const p of r.paymentRows){const key=p.contract_id+'|'+p.product_type,prev=last.get(key);if(!prev||prev.payment_date<p.payment_date)last.set(key,p);if(match(r,p))allPayments.push({...p,client:r});}
            for(const c of r.chargeRows)if(match(r,c))allCharges.push({...c,client:r,kind:'charge',when:c.month});
            for(const c of r.openingRows)if(match(r,c))allCharges.push({...c,client:r,kind:'opening',when:c.as_of});
          }
          const byPeriod=c=>range.value==='all'||c.when.slice(0,7)===m;
          const clientButton=r=>{const b=button(r.client_name,()=>showClientFinance(r.client_id,b));b.classList.add('sales-v4-card-link');return b};
          const sum=(arr,key)=>arr.reduce((v,c)=>v+(c[key]||0),0),clientsIn=arr=>new Set(arr.map(x=>x.client.client_id)).size;
          const late=c=>c.remaining>0&&!!c.due_date&&c.due_date<s.cutoff;
          const monthOf=c=>c.kind==='opening'?c.when+' (сверка)':c.when.slice(0,7);
          const productOf=c=>labels[c.product_type]||c.product_type;
          const alpha=(a,b)=>a.client.client_name.localeCompare(b.client.client_name,'ru')||b.when.localeCompare(a.when)||a.product_type.localeCompare(b.product_type);
          context.replaceChildren(el('p','Расчёт на '+s.cutoff,'sales-v4-muted'));
          if(pair){const row=el('div',undefined,'sales-v4-actions');row.append(el('span',pair.client+' · договор '+no(pair.contract)+' · '+(labels[pair.product]||pair.product)),button('Назад к списку',()=>switchTab(returnTab)));context.append(row)}
          if(s.issues.unmatched)context.append(el('p','Требуют сверки записи без связи с договором / клиентом: '+s.issues.unmatched,'sales-v4-muted'));
          if(tab==='debt'){
            const debts=allCharges.filter(c=>c.remaining>0);
            const rows=debts.filter(c=>risk.value==='all'||risk.value==='overdue'&&late(c)||risk.value==='upcoming'&&!!c.due_date&&!late(c)||risk.value==='noDue'&&!c.due_date)
              .sort((a,b)=>Number(late(b))-Number(late(a))||(a.due_date||'9999').localeCompare(b.due_date||'9999')||b.remaining-a.remaining||alpha(a,b));
            kpis.replaceChildren(metricGrid([['Клиенты с долгом',String(clientsIn(rows)),rows.length+' позиций'],['Осталось оплатить',rub(sum(rows,'remaining')),'За все периоды до даты отчёта','danger'],['Из них просрочено',rub(sum(rows.filter(late),'remaining')),'Срок оплаты прошёл','danger']]));
            output.replaceChildren(el('h3',risk.value==='overdue'?'Кого пинговать: только просроченные':'Должники: за что и сколько осталось'),el('p','Просроченные позиции идут первыми. По строкам без срока сначала уточните дату оплаты. «Оплачено» по строке рассчитано по договору и продукту, а не связано с конкретным счётом.','sales-v4-muted'));
            if(!rows.length){output.append(el('p','Нет долгов по выбранным фильтрам.'));return;}
            output.append(table(['Лагерь','Договор','Период','За что','Срок оплаты','Статус','Начислено / остаток сверки','Погашено (расчёт)','Задолженность','Последняя оплата по договору и продукту','Комментарий','Действия'],rows.map(c=>{
              const p=last.get(c.contract_id+'|'+c.product_type);
              return [clientButton(c.client),no(c.contract_id),monthOf(c),productOf(c),c.due_date||'Не указан',late(c)?'Просрочено · '+statusOf(c):statusOf(c),rub(c.cents),rub(c.cents-c.remaining),rub(c.remaining),p?p.payment_date+' · '+rub(p.cents):'—',c.note||'—',button('Оплаты',()=>openPayments(c))];
            })));return;
          }
          if(tab==='payments'){
            const rows=allPayments.filter(p=>range.value==='all'||p.payment_date.slice(0,7)===m).sort((a,b)=>b.payment_date.localeCompare(a.payment_date)||a.client.client_name.localeCompare(b.client.client_name,'ru'));
            kpis.replaceChildren(metricGrid([['Фактически поступило',rub(sum(rows,'cents')),rows.length+' оплат','positive'],['Оплатили лагерей',String(clientsIn(rows)),'В выбранных строках']]));
            output.replaceChildren(el('h3','Кто заплатил · '+rows.length),el('p','Фактические даты оплат. Оплата может быть частичной: текущий остаток виден во вкладке «Должники».','sales-v4-muted'));
            if(!rows.length){output.append(el('p','Нет подтверждённых оплат по выбранным фильтрам.'));return;}
            output.append(table(['Лагерь','Договор','Дата оплаты','За что','Сумма','Комментарий'],rows.map(p=>[clientButton(p.client),no(p.contract_id),p.payment_date,productOf(p),rub(p.cents),p.comment||'—'])));return;
          }
          const rows=allCharges.filter(c=>byPeriod(c)&&(tab!=='settled'||!c.reconciled&&c.cents>0&&c.remaining===0)).sort(alpha);
          const charges=rows.filter(c=>c.kind==='charge'),openings=rows.filter(c=>c.kind==='opening'),allocated=rows.filter(c=>!c.reconciled).reduce((v,c)=>v+c.cents-c.remaining,0);
          kpis.replaceChildren(metricGrid(tab==='settled'?[['Погашено (расчёт)',rub(allocated),rows.length+' закрытых позиций','positive']]:[['Начислено',rub(sum(charges,'cents')),'Записи реестра'],['Начальные остатки',rub(sum(openings,'cents')),'Не новые начисления'],['Погашено (расчёт)',rub(allocated),'По договору и продукту','positive'],['Осталось',rub(sum(rows,'remaining')),'По выбранным строкам','danger']]));
          output.replaceChildren(el('h3',(tab==='settled'?'Полностью погашенные позиции':'Начисления и начальные остатки')+' · '+rows.length),el('p',tab==='settled'?'Месяц здесь относится к начислению, а не к дате платежа. Дата и сумма платежа — во вкладке «Фактические оплаты».':'«Начислено» — запись в реестре, не подтверждение отправки счёта. Строки до сверки не имеют отдельного расчётного остатка.','sales-v4-muted'));
          if(!rows.length){output.append(el('p','Нет позиций по выбранным фильтрам.'));return;}
          output.append(table(['Лагерь','Договор','Период','За что','Начислено / остаток сверки','Погашено (расчёт)','Задолженность','Статус','Срок оплаты','Комментарий','Действия'],rows.map(c=>[clientButton(c.client),no(c.contract_id),monthOf(c),productOf(c),rub(c.cents),c.reconciled?'—':rub(c.cents-c.remaining),c.reconciled?'—':rub(c.remaining),statusOf(c),c.due_date||'—',c.note||'—',button('Оплаты',()=>openPayments(c))])));
        }
        period.onchange=range.onchange=risk.onchange=draw;product.onchange=search.oninput=()=>{pair=null;draw()};switchTab('debt');
      }catch(e){if(detail.isConnected)detail.replaceChildren(el('p','Не удалось загрузить детализацию: '+e.message),button('Повторить',()=>{financeData=null;render()}))}})();
    }
    function renderOpeningBalances(){
      const host=el('section',undefined,'sales-v4-wide-report');content.append(host);
      const headers=['ID договора','ID лагеря','Лагерь','Номер договора','Продукт','Дата сверки','Остаток долга, ₽','Срок оплаты','Основание сверки'];
      let pending=null,preview=null;
      host.append(el('h3','Ввод начальных остатков дебиторки'),el('p','Внесите остаток по акту сверки на последний день прошедшего месяца, включая все начисления и оплаты до этой даты. Это не новое начисление и не дополнительная выручка. Только один итоговый остаток на договор и продукт; 0 означает долг погашен. Переплаты и смешанные сроки оплаты требуют отдельной сверки.','sales-v4-fin-notice'));
      const actions=el('div',undefined,'sales-v4-actions'),results=el('div'),history=el('div');host.append(actions,results,history);
      const textCell=(sheet,r,c,v)=>{sheet[XLSX.utils.encode_cell({r,c})]={t:'s',v:String(v??''),z:'@'}};
      const dt=field(actions,'Дата сверки (конец месяца)',input('date',new Date(Date.UTC(Number(todayMsk().slice(0,4)),Number(todayMsk().slice(5,7))-1,0)).toISOString().slice(0,10)));
      dt.max=todayMsk();
      function parseDate(v,optional=false){
        if(optional&&(v==null||String(v).trim()===''))return null;
        if(typeof v==='number'){const d=XLSX.SSF.parse_date_code(v);if(!d)throw Error('Неверная дата');v=[d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-')}
        let s=String(v??'').trim();const m=s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);if(m)s=[m[3],m[2].padStart(2,'0'),m[1].padStart(2,'0')].join('-');
        if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Неверная дата');return s;
      }
      function exportFile(){
        const day=parseDate(dt.value);if(day>=todayMsk()||new Date(Date.parse(day)+86400000).getUTCDate()!==1)throw Error('Выберите последний день прошедшего месяца');
        const rows=[];
        for(const c of data.contracts.slice().sort((a,b)=>name(a.client_id).localeCompare(name(b.client_id),'ru'))){
          const cl=data.clients.find(x=>x.id===c.client_id);if(!cl||c.signed_date&&c.signed_date>day)continue;
          for(const p of core.productCodes)rows.push([c.id,c.client_id,cl.client_name,c.contract_number||'',p,day,null,null,null]);
        }
        const wb=XLSX.utils.book_new(),sh=XLSX.utils.aoa_to_sheet([headers,...rows]);
        rows.forEach((r,i)=>{for(const col of [0,1,2,3,4,5,7,8])textCell(sh,i+1,col,r[col])});
        sh['!cols']=[{wch:38},{wch:38},{wch:42},{wch:23},{wch:23},{wch:17},{wch:20},{wch:17},{wch:50}];
        sh['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:headers.length-1}})};
        XLSX.utils.book_append_sheet(wb,sh,'Начальные остатки');
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Инструкция'],['Дата сверки — конец прошедшего месяца. В сумму входят все долги с учётом всех оплат до этой даты.'],['Заполняйте только итоговый остаток по договору и продукту в той же денежной базе, что используется для его начислений и оплат.'],['Пустая сумма — не менять; 0 — подтвердить отсутствие долга.'],['Укажите срок оплаты, если он известен, и обязательное основание (акт сверки / подтверждённый реестр).'],['Если сроки разные, агрегированный срок не отражает разбивку просрочки; используйте точные старые начисления для такой детализации.'],['Новые оплаты после даты сверки гасят остаток. Старые оплаты не вычитаются повторно.'],['Старые начисления и поступления остаются в истории и обороте.'],['Не меняйте ID договора, ID лагеря, название, номер и код продукта.'],['Не используйте формулы. Один остаток на договор и продукт.'],['Сначала предпросмотр, затем подтверждение.'],...core.productCodes.map(p=>[p,labels[p]])]),'Инструкция');
        XLSX.writeFile(wb,'CampBox_Начальные_остатки_'+day+'.xlsx');
      }
      function parse(wb){
        const sh=wb.Sheets['Начальные остатки'];if(!sh)throw Error('Нет листа Начальные остатки');
        const range=XLSX.utils.decode_range(sh['!ref']||'A1');if(range.e.r>10000||range.e.c>20)throw Error('Слишком большой лист');
        const lines=XLSX.utils.sheet_to_json(sh,{header:1,raw:true,defval:null,blankrows:true});if(!lines.length||headers.some((h,i)=>lines[0][i]!==h))throw Error('Скачайте актуальный шаблон остатков');
        const rows=[],errors=[];const blank=v=>v==null||String(v).trim()==='';
        for(let i=1;i<lines.length;i++){const a=lines[i];if(a.slice(6,9).every(blank))continue;
          try{
            for(let col=0;col<9;col++)if(sh[XLSX.utils.encode_cell({r:i,c:col})]?.f)throw Error('Формулы не допускаются');
            const cents=Math.round(Number(a[6])*100);if(typeof a[6]!=='number'||!Number.isSafeInteger(cents)||cents<0||cents>99999999999999||Math.abs(a[6]-cents/100)>1e-7)throw Error('Остаток должен быть числом от нуля');
            rows.push({row:i+1,contract_id:String(a[0]??''),client_id:String(a[1]??''),client_name:String(a[2]??''),contract_number:String(a[3]??''),product_type:String(a[4]??''),as_of:parseDate(a[5]),cents,due_date:parseDate(a[7],true),note:String(a[8]??'').trim()});
          }catch(e){errors.push({row:i+1,client_name:String(a[2]??''),product_type:String(a[4]??''),status:'blocked',reason:e.message})}
        }
        if(rows.length>2000)throw Error('Не более 2000 заполненных строк');return {rows,errors};
      }
      const download=button('Скачать шаблон остатков',()=>{try{exportFile()}catch(e){showError(e)}});const file=field(actions,'Загрузить остатки Excel',input('file'));file.accept='.xlsx';actions.append(download);
      async function drawHistory(){await loadFinance();if(!active()||!host.isConnected)return;const s=snapshot(todayMsk().slice(0,7));const rows=s.clients.flatMap(c=>c.openingRows.map(o=>[c.client_name,labels[o.product_type],o.as_of,rub(o.cents),rub(o.remaining),o.due_date||'—',o.note]));history.replaceChildren(el('h3','Действующие сверенные остатки · '+rows.length),table(['Лагерь','Продукт','Дата сверки','Введено','Осталось','Срок','Основание'],rows));}
      function display(doc,errors,rows){
        results.replaceChildren();const bad=[...errors,...doc.rows.filter(r=>r.status==='blocked')],good=doc.rows.filter(r=>r.status==='ready');
        results.append(el('h3','Проверка: '+good.length+' к записи · '+bad.length+' пропущено'),el('p','Итого вводимых сверенных остатков: '+rub(doc.total_cents||0)+' (не прибавляется к прежней дебиторке)'));
        if(bad.length)results.append(table(['Строка','Лагерь','Продукт','Причина'],bad.map(r=>[String(r.row),r.client_name,labels[r.product_type]||r.product_type,r.reason])));
        if(!good.length)return;
        const apply=button('Подтвердить начальные остатки',run(async()=>{
          if(pending!==rows||preview!==doc)throw Error('Проверка устарела');
          if(!window.confirm('Сохранить '+good.length+' сверенных остатков? Они заменят расчётный долг на дату сверки. '+bad.length+' проблемных строк не будут записаны.'))return;
          apply.disabled=true;file.disabled=true;
          try{const saved=await request(sb.rpc('sales_v4_import_opening_balances',{p_rows:rows,p_commit:true,p_version:doc.version}));if(!active()||!host.isConnected)return;pending=null;preview=null;financeData=null;results.replaceChildren(el('h3','Сохранено остатков: '+saved.saved),el('p','Пропущено: '+bad.length));if(bad.length)results.append(table(['Строка','Лагерь','Причина'],bad.map(r=>[String(r.row),r.client_name,r.reason])));await drawHistory();}finally{apply.disabled=false;file.disabled=false}
        }));results.append(apply,table(['Строка','Лагерь','Продукт','Дата сверки','Было (сверка)','Новый остаток','Начислено до даты','Получено до даты','Срок'],good.map(r=>[String(r.row),r.client_name,labels[r.product_type],r.as_of,r.old_cents==null?'Нет сверки':rub(r.old_cents),rub(r.cents),rub(Math.round(Number(r.covered_charges)*100)),rub(Math.round(Number(r.covered_payments)*100)),r.due_date||'—'])));
      }
      file.onchange=run(async()=>{const f=file.files?.[0];if(!f)return;pending=null;preview=null;results.replaceChildren();if(f.size>10*1024*1024)throw Error('Файл больше 10 МБ');const {rows,errors}=parse(XLSX.read(await f.arrayBuffer(),{type:'array',cellFormula:true}));if(!rows.length){display({rows:[],total_cents:0},errors,rows);if(!errors.length)results.append(el('p','Нет заполненных остатков'));return}const doc=await request(sb.rpc('sales_v4_import_opening_balances',{p_rows:rows,p_commit:false}));if(!active()||!host.isConnected||file.files?.[0]!==f)return;pending=rows;preview=doc;display(doc,errors,rows);});
      drawHistory().catch(showError);
    }
    function renderBulkReceipts(){
      const host=el('section',undefined,'sales-v4-wide-report');content.append(host);
      const products=['campbox','order_management','comfort_booking','maps','site','site_support'];
      const headers=['ID договора','ID лагеря','Лагерь','Номер договора','Продукт','Формат суммы','Дата оплаты','Сумма, ₽','Номер оплаты','ID платежа / банк','Комментарий'];
      let pending=null,preview=null;
      host.append(el('h3','Массовый учёт фактических оплат'),el('p','Скачайте шаблон → заполните дату и сумму только фактических оплат → загрузите → проверьте → подтвердите. Один платёж на строку. Не переносите дату в месяц начисления. Не заполняйте будущие оплаты. Запись влияет на финансы, дебиторку и мотивацию.','sales-v4-fin-notice'));
      const actions=el('div',undefined,'sales-v4-actions'),results=el('div');host.append(actions,results);
      const basis=p=>p==='campbox'?'С НДС':p==='site'||p==='site_support'?'Без НДС (текущие правила ЗП)':'Сумма учёта по текущим правилам ЗП';
      const textCell=(sheet,r,c,v)=>{sheet[XLSX.utils.encode_cell({r,c})]={t:'s',v:String(v??''),z:'@'}};
      function exportFile(){
        const rows=[];
        for(const c of data.contracts.filter(c=>c.status==='active'||c.status==='paused').sort((a,b)=>name(a.client_id).localeCompare(name(b.client_id),'ru'))){
          const cl=data.clients.find(x=>x.id===c.client_id);if(!cl)continue;
          for(const p of products)rows.push([c.id,c.client_id,cl.client_name,c.contract_number||'',p,basis(p),null,null,null,null,null]);
        }
        const wb=XLSX.utils.book_new(),sh=XLSX.utils.aoa_to_sheet([headers,...rows]);
        rows.forEach((r,i)=>{for(const col of [0,1,2,3,4,5,6,9,10])textCell(sh,i+1,col,r[col])});
        sh['!cols']=[{wch:38},{wch:38},{wch:42},{wch:23},{wch:23},{wch:39},{wch:17},{wch:18},{wch:16},{wch:30},{wch:45}];
        sh['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:headers.length-1}})};
        XLSX.utils.book_append_sheet(wb,sh,'Поступления');
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Инструкция'],['Заполняйте только дату фактической оплаты и сумму. Пустые строки не импортируются.'],['Одна строка = один платёж. Для нескольких оплат скопируйте строку договора и продукта.'],['ID, название, номер договора и код продукта не меняйте.'],['Дата: ДД.ММ.ГГГГ или ГГГГ-ММ-ДД. Сумма положительная, без формул.'],['CampBox: сумма с НДС. Сайт и сопровождение: сумма без НДС по действующим правилам зарплаты. Остальные — действующая учётная сумма.'],['Для сайта / сопровождения укажите порядковый номер оплаты: первый счёт = 1.'],['ID платежа из банка желателен, особенно если в один день было несколько одинаковых сумм.'],['Сначала проверка, затем явное подтверждение. Проблемные строки не записываются.'],['Новые направления только при подтверждённом подключении и однозначном договоре.'],['Архивные договоры, запуск сайта и возвраты требуют отдельного учёта.'],...products.map(p=>[p,labels[p]])]),'Инструкция');
        XLSX.writeFile(wb,'CampBox_Шаблон_поступлений.xlsx');
      }
      function parseDate(v){
        if(typeof v==='number'){const d=XLSX.SSF.parse_date_code(v);if(!d)throw Error('Неверная дата');v=[d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-')}
        let s=String(v??'').trim();const m=s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);if(m)s=[m[3],m[2].padStart(2,'0'),m[1].padStart(2,'0')].join('-');
        if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Неверная дата');
        return s;
      }
      function parse(wb){
        const sh=wb.Sheets['Поступления'];if(!sh)throw Error('Нет листа Поступления');
        const range=XLSX.utils.decode_range(sh['!ref']||'A1');if(range.e.r>10000||range.e.c>20)throw Error('Слишком большой лист');
        const lines=XLSX.utils.sheet_to_json(sh,{header:1,raw:true,defval:null,blankrows:true});if(!lines.length||headers.some((h,i)=>lines[0][i]!==h))throw Error('Скачайте актуальный шаблон поступлений');
        const rows=[],errors=[];const blank=v=>v==null||String(v).trim()==='';
        for(let i=1;i<lines.length;i++){const a=lines[i];if(a.slice(6,11).every(blank))continue;
          try{
            for(let col=0;col<11;col++)if(sh[XLSX.utils.encode_cell({r:i,c:col})]?.f)throw Error('Формулы не допускаются');
            const cents=Math.round(Number(a[7])*100);if(typeof a[7]!=='number'||!Number.isSafeInteger(cents)||cents<=0||cents>99999999999999||Math.abs(a[7]-cents/100)>1e-7)throw Error('Сумма должна быть числом больше нуля');
            const num=blank(a[8])?null:Number(a[8]);if(num!==null&&(!Number.isSafeInteger(num)||num<=0||num>1000000))throw Error('Некорректный номер оплаты');
            rows.push({row:i+1,contract_id:String(a[0]??''),client_id:String(a[1]??''),client_name:String(a[2]??''),contract_number:String(a[3]??''),product_type:String(a[4]??''),payment_date:parseDate(a[6]),cents,payment_number:num,external_ref:blank(a[9])?null:String(a[9]),comment:blank(a[10])?'':String(a[10])});
          }catch(e){errors.push({row:i+1,client_name:String(a[2]??''),product_type:String(a[4]??''),status:'blocked',reason:e.message})}
        }
        if(rows.length>2000)throw Error('Не более 2000 заполненных строк');
        return {rows,errors};
      }
      const download=button('Скачать шаблон Excel',()=>{try{exportFile()}catch(e){showError(e)}});const file=field(actions,'Загрузить заполненный Excel',input('file'));file.accept='.xlsx';actions.prepend(download);
      function display(doc,errors,rows){
        results.replaceChildren();const bad=[...errors,...doc.rows.filter(r=>r.status==='blocked')],good=doc.rows.filter(r=>r.status==='ready');
        results.append(el('h3','Проверка: '+good.length+' к записи · '+bad.length+' пропущено'),el('p','Сумма к записи: '+rub(doc.total_cents||0)+' · в действующем формате учёта'));
        if(bad.length)results.append(el('p','Проблемные строки не будут записаны. Исправьте их в отдельной загрузке.','sales-v4-fin-notice'),table(['Строка','Лагерь','Продукт','Причина'],bad.map(r=>[String(r.row),r.client_name,labels[r.product_type]||r.product_type,r.reason])));
        if(!good.length)return;
        const bar=el('div',undefined,'sales-v4-actions');const apply=button('Подтвердить поступления',run(async()=>{
          if(pending!==rows||preview!==doc)throw Error('Проверка устарела');
          if(!window.confirm('Записать '+good.length+' фактических оплат на '+rub(doc.total_cents)+'? '+bad.length+' проблемных строк будут пропущены. Поступления влияют на мотивацию.'))return;
          apply.disabled=true;file.disabled=true;
          try{const saved=await request(sb.rpc('sales_v4_bulk_receipts',{p_rows:rows,p_commit:true,p_version:doc.version}));if(!active()||!host.isConnected)return;pending=null;preview=null;financeData=null;results.replaceChildren(el('h3','Сохранено поступлений: '+saved.saved),el('p','Сумма: '+rub(saved.total_cents)+' · пропущено: '+bad.length));if(bad.length)results.append(table(['Строка','Лагерь','Причина'],bad.map(r=>[String(r.row),r.client_name,r.reason])));old?.();}finally{apply.disabled=false;file.disabled=false}
        }));bar.append(apply);results.append(bar,table(['Строка','Лагерь','Продукт','Дата оплаты','Сумма','Особенности'],good.map(r=>[String(r.row),r.client_name,labels[r.product_type],r.payment_date,rub(r.cents),r.new_product?'Будет привязано подтверждённое направление':r.first_payment_date?'Дата первой оплаты сохранится':'Будет установлена дата первой оплаты'])));
      }
      file.onchange=run(async()=>{const f=file.files?.[0];if(!f)return;pending=null;preview=null;results.replaceChildren();if(f.size>10*1024*1024)throw Error('Файл больше 10 МБ');const {rows,errors}=parse(XLSX.read(await f.arrayBuffer(),{type:'array',cellFormula:true}));if(!rows.length){display({rows:[],total_cents:0},errors,rows);if(!errors.length)results.append(el('p','Нет заполненных оплат'));return}const doc=await request(sb.rpc('sales_v4_bulk_receipts',{p_rows:rows,p_commit:false}));if(!active()||!host.isConnected||file.files?.[0]!==f)return;pending=rows;preview=doc;display(doc,errors,rows);});
    }
    function renderProductReport(){
      const host=el('section',undefined,'sales-v4-wide-report');content.append(host);
      const products=core.productCodes;
      const headers=['ID договора','ID лагеря','Период','Версия','Лагерь','Номер договора',...products.map(p=>labels[p]+' · сумма с НДС, ₽'),'Комментарий'];
      let doc=null,pending=null;
      const controls=el('div',undefined,'sales-v4-actions');const period=field(controls,'Расчётный месяц (за какой месяц выставляем счёт)',input('month',invoiceMonth));period.max=todayMsk().slice(0,7);
      const body=el('div');host.append(el('h3','Реестр для выставления счетов'),controls,el('p','Начисления только за выбранный расчётный месяц, без фактических оплат и остатков прошлых периодов. Все активные лагеря с CampBox, включая лагеря без договора. Номер договора можно заполнить или исправить в Excel; суммы без активного договора не сохраняются. Суммы с НДС. Существующие начисления этого месяца подставляются; известный минимум — предварительная сумма. Пусто = без изменений; 0 = нулевая сумма. Поступления фиксируются отдельно. Перед загрузкой проверьте, за какой месяц выставлены счета.','sales-v4-fin-notice'),body);
      const open=button('Открыть реестр',run(load));controls.append(open);
      period.onchange=()=>{invoiceMonth=period.value;doc=null;pending=null;body.replaceChildren(el('p','Загрузка выбранного периода…'));load().catch(showError)};
      async function load(){const m=period.value;if(!m||m>todayMsk().slice(0,7))return;const r=await request(sb.rpc('sales_v4_product_report',{p_month:m+'-01'}));if(active()&&host.isConnected&&period.value===m){doc=r;pending=null;draw()}}
      const cell=(r,p)=>r.existing?.[p]?.cents??(p==='campbox'?r.suggested_campbox_cents:null);
      function exportFile(){
        const wb=XLSX.utils.book_new();
        const rows=doc.rows.map(r=>[r.contract_id,r.client_id,doc.month,doc.version,r.client_name,r.contract_number,...products.map(p=>{const n=cell(r,p);return n==null?null:n/100}),r.hint]);
        const sheet=XLSX.utils.aoa_to_sheet([headers,...rows]);for(let i=1;i<=rows.length;i++){const addr=XLSX.utils.encode_cell({r:i,c:5});sheet[addr]={t:'s',v:String(rows[i-1][5]||''),z:'@'};}sheet['!cols']=[{wch:38},{wch:38},{wch:12},{wch:34},{wch:42},{wch:22},...products.map(()=>({wch:24})),{wch:75}];
        sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:headers.length-1}})};
        XLSX.utils.book_append_sheet(wb,sheet,'Начисления');
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Как заполнить реестр'],['Внесите итоговую сумму счёта в рублях с НДС по каждому продукту.'],['Пусто = не менять начисление; 0 = ноль.'],['Не меняйте ID, период, версию и заголовки; не удаляйте строки.'],['Номер договора: текст, до 120 символов. Пусто = не менять номер.'],['Строки без активного договора: можно сохранить номер в карточке клиента, но не начисления.'],['Формулы в суммах и номерах не допускаются.'],['Сначала загрузите для проверки, затем подтвердите запись.']]),'Инструкция');
        XLSX.writeFile(wb,'CampBox_Все_продукты_'+doc.month+'.xlsx');
      }
      function parse(wb,snap){
        const sh=wb.Sheets['Начисления'];if(!sh)throw Error('Нет листа Начисления');
        const range=XLSX.utils.decode_range(sh['!ref']||'A1');if(range.e.r>10000||range.e.c>25)throw Error('Слишком большой лист');
        const rows=XLSX.utils.sheet_to_json(sh,{header:1,raw:true,defval:null,blankrows:true});
        if(!rows.length||headers.some((h,i)=>rows[0][i]!==h))throw Error('Заголовки изменены. Скачайте новый шаблон');
        const originals=new Map(snap.rows.map(r=>[r.contract_id,r])),seen=new Set(),changes=[];
        for(let i=1;i<rows.length;i++){const a=rows[i];if(a.every(v=>v==null||v===''))continue;const r=originals.get(a[0]);
          if(!r||seen.has(a[0])||a[1]!==r.client_id||a[2]!==snap.month||a[3]!==snap.version)throw Error('Неверная строка или устаревшая версия: '+(i+1));seen.add(a[0]);
          const numberCell=sh[XLSX.utils.encode_cell({r:i,c:5})],rawNumber=a[5];if(numberCell?.f)throw Error('Формула в номере договора: строка '+(i+1));if(rawNumber!=null&&rawNumber!==''){if(typeof rawNumber!=='string'&&!(typeof rawNumber==='number'&&Number.isSafeInteger(rawNumber)&&rawNumber>=0))throw Error('Номер договора должен быть текстом: строка '+(i+1));const n=String(rawNumber).trim();if(n.length>120||/[\x00-\x1f\x7f]/.test(n))throw Error('Неверный номер договора: строка '+(i+1));if(n&&n!==String(r.contract_number||''))changes.push({contract_id:r.contract_id,client_id:r.client_id,product_type:'contract_number',new_number:n,old_number:r.contract_number||''});}
          for(let j=0;j<products.length;j++){const p=products[j],v=a[6+j],c=sh[XLSX.utils.encode_cell({r:i,c:6+j})];if(c?.f)throw Error('Формула в строке '+(i+1)+' · '+labels[p]);if(v===null||v==='')continue;
            const cents=Math.round(Number(v)*100);if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isSafeInteger(cents)||cents>99999999999999||Math.abs(v-cents/100)>1e-7)throw Error('Некорректная сумма: строка '+(i+1)+' · '+labels[p]);
            const old=r.existing?.[p]?.cents??null;if(old===cents||old===null&&cents===0)continue;
            if(r.missing_contract)throw Error(r.client_name+': сначала оформите активный договор; суммы не сохранены. Номер можно загрузить отдельно.');
            changes.push({contract_id:r.contract_id,client_id:r.client_id,product_type:p,new_cents:cents,old_cents:old});
          }
        }
        if(seen.size!==originals.size)throw Error('Не удаляйте строки из реестра');
        return changes;
      }
      function draw(){
        body.replaceChildren();if(!doc)return;
        body.append(el('h3','Расчётный период: '+doc.month+' · '+doc.rows.length+' строк · '+new Set(doc.rows.map(r=>r.client_id)).size+' лагерей'),el('p',doc.closed?'Месяц закрыт: доступна только выгрузка.':'Фактические суммы можно загрузить и подтвердить.'));
        const actions=el('div',undefined,'sales-v4-actions');actions.append(button('Скачать Excel по всем продуктам',()=>{try{exportFile()}catch(e){showError(e)}}));
        const file=field(actions,'Загрузить корректировки',input('file'));file.accept='.xlsx';file.disabled=doc.closed;const preview=el('div');body.append(actions,preview);
        file.onchange=run(async()=>{const f=file.files?.[0],snap=doc;if(!f)return;if(f.size>10*1024*1024)throw Error('Файл больше 10 МБ');pending=null;preview.replaceChildren();const changes=parse(XLSX.read(await f.arrayBuffer(),{type:'array',cellFormula:true}),snap);if(!active()||!preview.isConnected||doc!==snap)return;pending=changes;
          preview.append(el('h3','Предпросмотр: '+changes.length+' изменений'),table(['Лагерь','Продукт','Было','Будет'],changes.map(x=>[name(x.client_id),x.product_type==='contract_number'?'Номер договора':labels[x.product_type],x.product_type==='contract_number'?x.old_number||'Не указан':x.old_cents===null?'Нет начисления':rub(x.old_cents),x.product_type==='contract_number'?x.new_number:rub(x.new_cents)])));
          if(!changes.length)return;const bar=el('div',undefined,'sales-v4-actions');const due=field(bar,'Срок оплаты новых начислений',input('date'));const amounts=changes.filter(x=>x.product_type!=='contract_number').length;due.closest('label').hidden=!amounts;const apply=button('Подтвердить и загрузить в финансы',run(async()=>{if(doc!==snap||pending!==changes)throw Error('Реестр изменился');if(amounts&&!due.value)throw Error('Укажите срок оплаты');if(!window.confirm('Записать '+amounts+' изменений начислений за '+snap.month+' и '+(changes.length-amounts)+' номеров договоров? Оплаты, даты подписания и зарплата не изменятся.'))return;apply.disabled=true;try{const result=await request(sb.rpc('sales_v4_apply_product_report',{p_month:snap.month+'-01',p_version:snap.version,p_changes:changes,p_due_date:amounts?due.value:null}));if(active()&&host.isConnected){doc=result.report;pending=null;financeData=null;for(const r of doc.rows){if(r.missing_contract){const cl=data.clients.find(c=>c.id===r.client_id);if(cl)cl.contract_number=r.contract_number}else{const ct=data.contracts.find(c=>c.id===r.contract_id);if(ct)ct.contract_number=r.contract_number}}draw();body.prepend(el('p','Сохранено начислений: '+result.count),el('p','Сохранено номеров договоров: '+(result.number_count||0)));old?.()}}finally{apply.disabled=false}}));bar.append(apply);preview.append(bar);
        });
        body.append(table(['Лагерь','Договор',...products.map(p=>labels[p]),'Комментарий'],doc.rows.map(r=>[r.client_name,r.contract_number||'—',...products.map(p=>cell(r,p)==null?'—':rub(cell(r,p))),r.hint])));
      }
      load().catch(showError);
    }
    function renderRegister(){
      const row=el('div',undefined,'sales-v4-actions');const p=field(row,'Месяц',input('month',selectedMonth));p.onchange=()=>{selectedMonth=p.value;register=null;closed=null;render()};
      row.append(button('Открыть / сформировать черновик',run(async()=>{const target=selectedMonth;const r=await request(sb.rpc('sales_v4_generate_register',{p_month:target+'-01'}));const locked=await request(sb.from('sales_v4_closed_months').select('*').eq('month',target+'-01').maybeSingle());if(active()&&selectedMonth===target){register=r;closed=locked;render()}})));content.append(row);
      if(register&&!closed){row.append(button('Пересобрать черновик',run(async()=>{if(!window.confirm('Пересобрать реестр по текущим условиям? Ранее загруженные корректировки сохранятся в истории, но не перенесутся в новую версию.'))return;const target=selectedMonth;const r=await request(sb.rpc('sales_v4_generate_register',{p_month:target+'-01',p_refresh:true}));if(active()&&selectedMonth===target){register=r;render()}})))}
      if(!register){content.append(el('p','Реестр формируется за завершённый месяц. Неясные условия и паузы попадают в исключения.'));return}
      content.append(el('h3',`${register.rows.length} договоров · ${rub(register.rows.reduce((s,r)=>s+r.total_cents,0))} с НДС`));
      const names=Object.fromEntries(data.clients.map(c=>[c.id,c.client_name]));
      const pending=register.rows.filter(r=>r.basis==='percent_pending_turnover').length;if(pending)content.append(el('p','Только процент: '+pending+' строк требуют фактической суммы комиссии. В Excel внесите сумму без НДС и причину; при нулевом обороте оставьте 0 и укажите причину. До сверки утверждение заблокировано.','sales-v4-fin-notice'));
      const controls=el('div',undefined,'sales-v4-actions');
      controls.append(button('Скачать Excel',()=>{try{if(!active())return;XLSX.writeFile(makeExcel(core,XLSX).workbook(register,names),`CampBox_Начисления_${register.month}.xlsx`)}catch(e){showError(e)}}));
      const file=input('file');file.accept='.xlsx';field(controls,'Загрузить корректировки (проверка)',file);
      file.disabled=!!closed;const preview=el('div');file.onchange=run(async()=>{const f=file.files?.[0];if(!f)return;const snap=register;if(f.size>10*1024*1024)throw Error('Файл больше 10 МБ');const result=makeExcel(core,XLSX).read(snap,await f.arrayBuffer());if(!active()||register!==snap||!preview.isConnected)return;preview.replaceChildren();if(!result.ok){preview.append(el('p','Импорт отклонён: '+result.errors.join(', ')));return}
        preview.append(el('h3','Проверка пройдена: '+result.changes.length+' корректировок'),table(['Лагерь','Было без НДС','Стало без НДС','Итого с НДС','Причина'],result.changes.map(r=>[name(r.client_id),rub(r.old_base_cents),rub(r.new_base_cents),rub(r.total_cents),r.reason])),el('p','Предпросмотр. Корректировки можно сохранить новой версией черновика без изменения финансового реестра.'));if(result.changes.length&&!closed)preview.append(button('Сохранить новую версию черновика',run(async()=>{if(register!==snap)throw Error('Реестр изменился; выгрузите заново');const saved=await request(sb.rpc('sales_v4_apply_corrections',{p_month:snap.month+'-01',p_version:snap.version,p_changes:result.changes}));if(active()&&register===snap){register=saved;render()}})));});
      if(closed){content.append(el('p','Месяц закрыт · начисления защищены от изменения.'));}else{const approval=el('div',undefined,'sales-v4-actions');const due=field(approval,'Срок оплаты',input('date'));const ack=field(approval,'Проверены исключения, обороты, НДС и суммы',input('checkbox'));approval.append(button('Утвердить и закрыть месяц',run(async()=>{if(pending)throw Error('Сначала подтвердите фактическую комиссию для всех процентных тарифов');if(!due.value||!ack.checked)throw Error('Укажите срок оплаты и подтвердите сверку');const snap=register;if(!window.confirm('Записать начисления с НДС и закрыть месяц?'))return;const lock=await request(sb.rpc('sales_v4_approve_register',{p_month:snap.month+'-01',p_version:snap.version,p_due_date:due.value,p_ack:true}));if(active()&&register===snap){closed=lock;render();old?.();}})));content.append(approval)}
      content.append(controls,preview,table(['Лагерь','Основание','Без НДС','НДС','Итого'],register.rows.map(r=>[name(r.client_id),r.basis==='fixed'?'Фикс.':r.basis==='corrected'?'Скорректировано':r.basis==='percent_pending_turnover'?'Процент · требуется сверка':'Минимум / сверка',rub(r.base_cents),rub(r.vat_cents),rub(r.total_cents)])),el('h3','Исключения: '+register.excluded.length),table(['Лагерь','Причина'],register.excluded.map(r=>[name(r.client_id),reasons[r.reason]||r.reason])));
    }
    function renderTerms(){
      const list=data.contracts.filter(c=>c.status==='active').sort((a,b)=>name(a.client_id).localeCompare(name(b.client_id),'ru'));
      if(!list.some(c=>c.id===contractId))contractId=list[0]?.id||'';
      const box=el('div',undefined,'sales-v4-fields');const picker=field(box,'Договор',select(list.map(c=>[c.id,`${name(c.client_id)} · ${c.contract_number||'без номера'} · ${c.signed_date||'без даты'}`]),contractId));
      picker.onchange=()=>{contractId=picker.value;render()};
      if(!contractId){content.append(el('p','Нет активных договоров'));return}
      const term=data.terms.filter(t=>t.contract_id===contractId).sort((a,b)=>b.effective_month.localeCompare(a.effective_month))[0];
      const eff=field(box,'Действует с месяца',input('month',term?.effective_month?.slice(0,7)||new Date().toISOString().slice(0,7)));
      const start=field(box,'Дата начала начислений',input('date',term?.billing_start||''));
      const type=field(box,'Тариф',select([['percent_min','Процент + минимум'],['percent_only','Только процент (без минимума)'],['fixed','Фиксированный']],term?.type||'percent_min'));
      const minimum=field(box,'Минимум / фикс., ₽',input('number',term?term.minimum_cents/100:''));minimum.min='0';minimum.step='0.01';
      const rate=field(box,'Комиссия, %',input('number',term?term.rate_bps/100:''));rate.min='0';rate.max='100';rate.step='0.01';
      const vat=field(box,'НДС сверху, %',input('number',term?term.vat_bps/100:''));vat.min='0';vat.max='100';vat.step='0.01';
      const syncTariff=()=>{minimum.disabled=type.value==='percent_only';minimum.closest('label').hidden=type.value==='percent_only';rate.disabled=type.value==='fixed';rate.closest('label').hidden=type.value==='fixed';};type.onchange=syncTariff;syncTariff();
      const suspend=field(box,'Приостановить',input('checkbox'));suspend.checked=term?.suspended===true;
      const note=field(box,'Комментарий',input('text',term?.note||''));
      content.append(box,button('Сохранить условия',run(async()=>{const id=contractId;if(!eff.value||!start.value||(type.value!=='percent_only'&&minimum.value==='')||vat.value===''||(type.value!=='fixed'&&rate.value===''))throw Error('Заполните дату, тариф и НДС');const toInt=x=>{const v=Number(x.value)*100;if(!Number.isFinite(v)||v<0||Math.abs(v-Math.round(v))>1e-6)throw Error('Некорректное число');return Math.round(v)};
        await request(sb.from('sales_v4_billing_terms').upsert({contract_id:id,effective_month:eff.value+'-01',billing_start:start.value,type:type.value,minimum_cents:type.value==='percent_only'?0:toInt(minimum),rate_bps:type.value==='fixed'?0:toInt(rate),vat_bps:toInt(vat),suspended:suspend.checked,note:note.value,updated_at:new Date().toISOString()},{onConflict:'contract_id,effective_month'}));await refresh()})));
      const missing=list.filter(c=>!data.terms.some(t=>t.contract_id===c.id));
      content.append(el('h3','Без условий начисления: '+missing.length),table(['Лагерь','Договор'],missing.map(c=>[button(name(c.client_id),()=>{contractId=c.id;render()}),c.contract_number||'—'])));
    }
    function renderClients(){
      const search=input('search');search.placeholder='Название лагеря';const filter=select([['all','Все клиенты'],['active','Активные'],['inactive','Неактивные'],['missing','Без ссылок CRM']]);
      const opts=el('div',undefined,'sales-v4-actions');field(opts,'Поиск',search);field(opts,'Статус',filter);content.append(opts);
      const listing=el('div'),detail=el('div',undefined,'sales-v4-detail');content.append(listing,detail);
      const model=core.productMatrix(data.clients,data.contracts,data.products,data.overrides);
      const link=(title,raw)=>{if(!raw)return '—';try{const a=el('a',title);a.href=validUrl(raw);a.target='_blank';a.rel='noopener noreferrer';return a}catch{return '—'}};
      const draw=()=>{const rows=model.filter(c=>c.client_name.toLocaleLowerCase('ru').includes(search.value.toLocaleLowerCase('ru'))&&(filter.value==='all'||filter.value==='active'&&c.active||filter.value==='inactive'&&!c.active||filter.value==='missing'&&(!data.crm.find(x=>x.client_id===c.client_id)?.bitrix_campbox||!data.crm.find(x=>x.client_id===c.client_id)?.bitrix_travelline))).sort((a,b)=>a.client_name.localeCompare(b.client_name,'ru'));
        listing.replaceChildren(el('p',rows.length+' клиентов'),table(['Лагерь','Статус','Договоры','Продукты','Битрикс CampBox','Битрикс TravelLine','Финансы'],rows.map(c=>{const m=data.crm.find(x=>x.client_id===c.client_id)||{};return [button(c.client_name,()=>{clientId=c.client_id;drawDetail();detail.scrollIntoView({block:'nearest'})}),c.active?'Активен':'Неактивен',String(data.contracts.filter(x=>x.client_id===c.client_id).length),core.productCodes.filter(p=>p!=='acquiring'&&c.products[p]==='connected').length+' подключено',link('Открыть',m.bitrix_campbox),link('Открыть',m.bitrix_travelline),button('Финансы',run(async()=>{await loadFinance();if(active())showClientFinance(c.client_id)}))]})));};
      const drawDetail=()=>{detail.replaceChildren();const c=model.find(x=>x.client_id===clientId);if(!c)return;detail.append(el('h3',c.client_name),el('p',c.active?'Активный клиент':'Неактивный клиент'));const meta=data.crm.find(x=>x.client_id===clientId)||{};const box=el('div',undefined,'sales-v4-fields');
        const cb=field(box,'Битрикс CampBox',input('url',meta.bitrix_campbox||''));const tl=field(box,'Битрикс TravelLine',input('url',meta.bitrix_travelline||''));detail.append(box);
        for(const [title,raw] of [['Открыть CampBox',meta.bitrix_campbox],['Открыть TravelLine',meta.bitrix_travelline]])if(raw){const a=link(title,raw);if(a instanceof Node)detail.append(a)}
        const id=c.client_id;detail.append(button('Сохранить ссылки',run(async()=>{await request(sb.from('sales_v4_client_crm').upsert({client_id:id,bitrix_campbox:validUrl(cb.value),bitrix_travelline:validUrl(tl.value),updated_at:new Date().toISOString()}));await refresh()})));
        const fin=button('Финансовая карточка',run(async()=>{await loadFinance();if(active()&&detail.isConnected)showClientFinance(id,fin)}));fin.classList.add('sales-v4-card-link');detail.append(fin);
        if(!data.contracts.some(x=>x.client_id===id&&x.status==='active')){const cl=data.clients.find(x=>x.id===id);detail.append(el('p','Нет активного договора. Номер в карточке клиента: '+(cl?.contract_number||'не указан'),'sales-v4-fin-notice'));}detail.append(el('h3','Договоры и условия'),table(['Договор','Подписан','Статус','Начало начислений','Минимум / фикс.'],data.contracts.filter(x=>x.client_id===id).map(x=>{const t=data.terms.filter(t=>t.contract_id===x.id&&t.effective_month<=new Date().toISOString().slice(0,7)+'-01').sort((a,b)=>b.effective_month.localeCompare(a.effective_month))[0];return [x.contract_number||'Без номера',x.signed_date||'—',x.status,t?.billing_start||'Не задано',t?rub(t.minimum_cents):'—']})));
        detail.append(el('h3','Подключённые продукты'),el('p',core.productCodes.filter(p=>p!=='acquiring'&&c.products[p]==='connected').map(p=>labels[p]).join(' · ')||'Нет подтверждённых подключений'),button('Перейти к продуктам',()=>window.v13Go('v4-products')),button('Перейти к тарифам',()=>window.salesV4OpenFinance('terms')));
      };
      search.oninput=draw;filter.onchange=draw;draw();drawDetail();
    }
    function renderProducts(){
      const standaloneArea=el('section');content.append(standaloneArea);standaloneProductArea(standaloneArea);
      const search=input('search');search.placeholder='Поиск лагеря';const product=select([['all','Все продукты'],...Object.entries(labels).map(([p,l])=>[p,p==='acquiring'?'Эквайринг · сервис':l])]);const filter=select([['all','Все статусы'],...Object.entries(states)]);
      const opts=el('div',undefined,'sales-v4-actions');field(opts,'Поиск',search);field(opts,'Продукт',product);field(opts,'Статус',filter);content.append(opts);
      const cards=el('div',undefined,'sales-v4-fields');content.insertBefore(cards,opts);
      const matrix=el('div');content.append(matrix);
      const model=()=>core.productMatrix(data.clients,data.contracts,data.products,data.overrides);
      let opened=null;
      function draw(){
        const previous=matrix.querySelector('.sales-v4-scroll');const top=previous?.scrollTop||0,left=previous?.scrollLeft||0;
        const clients=model(),chosen=product.value,cols=chosen==='all'?core.productCodes:[chosen],activeClients=clients.filter(c=>c.active);
        cards.replaceChildren();
        for(const p of core.productCodes){const a=el('div',undefined,'sales-v4-metric');const n=p==='acquiring'?activeClients.filter(c=>c.products.comfort_booking==='connected'||provider(c)).length:activeClients.filter(c=>c.products[p]==='connected').length;a.append(el('span',p==='acquiring'?'Эквайринг · известен сервис':labels[p]),el('strong',n+' / '+activeClients.length),button('Показать',()=>{product.value=p;draw()}));cards.append(a);}filter.disabled=chosen==='acquiring';
        const rows=clients.filter(c=>c.client_name.toLocaleLowerCase('ru').includes(search.value.toLocaleLowerCase('ru'))&&(chosen==='acquiring'||filter.value==='all'||cols.some(p=>p!=='acquiring'&&c.products[p]===filter.value))).sort((a,b)=>a.client_name.localeCompare(b.client_name,'ru'));
        matrix.replaceChildren(el('p',rows.length+' клиентов · нажмите на статус или название эквайринга для редактирования'),table(['Лагерь',...cols.map(p=>labels[p])],rows.map(c=>[c.client_name,...cols.map(p=>{
          if(p==='acquiring'){const cb=c.products.comfort_booking==='connected',v=cb?'Comfort Booking':provider(c)||'Указать сервис';if(cb){const s=el('span',v,'sales-v4-product-state');s.dataset.state='connected';s.title='Подключён Comfort Booking';return s}const b=button(v,()=>editProvider(c,b));b.className='sales-v4-product-state sales-v4-status-button';b.dataset.client=c.client_id;b.dataset.product=p;b.setAttribute('aria-label',c.client_name+' · Эквайринг · '+v);return b}
          const b=button(states[c.products[p]],()=>edit(c,p,b));b.className='sales-v4-product-state sales-v4-status-button';b.dataset.state=c.products[p];b.dataset.client=c.client_id;b.dataset.product=p;b.title='Редактировать: '+c.client_name+' · '+labels[p];b.setAttribute('aria-label',c.client_name+' · '+labels[p]+' · '+states[c.products[p]]);return b;
        })])));
        const next=matrix.querySelector('.sales-v4-scroll');if(next){next.scrollTop=top;next.scrollLeft=left}
      }
      function provider(c){return data.overrides.find(o=>o.client_id===c.client_id&&o.product_type==='acquiring')?.provider_name?.trim()||''}
      function editProvider(c,trigger){
        if(!active()||opened||c.products.comfort_booking==='connected')return;
        const id=c.client_id,old=data.overrides.find(o=>o.client_id===id&&o.product_type==='acquiring');
        const dlg=el('dialog',undefined,'sales-v4-product-dialog');opened=dlg;dlg.setAttribute('aria-labelledby','salesV4ProviderTitle');const title=el('h3','Эквайринг');title.id='salesV4ProviderTitle';
        const form=el('form'),fields=el('div',undefined,'sales-v4-dialog-fields');const val=field(fields,'Банк / платёжный сервис',input('text',provider(c)));val.maxLength=160;val.placeholder='Например, Сбер, Т-Банк, ЮKassa';const error=el('p',undefined,'sales-v4-dialog-error');error.setAttribute('role','alert');const footer=el('div',undefined,'sales-v4-dialog-footer');let saving=false,saved=false;
        const cancel=button('Отмена',()=>{if(!saving)dlg.close()});const save=el('button','Сохранить','btn primary');save.type='submit';footer.append(cancel,save);form.append(fields,el('p','Пустое поле — сервис не указан. Статусы продуктов и начисления не меняются.','sales-v4-muted'),error,footer);dlg.append(title,el('p',c.client_name,'sales-v4-muted'),form);content.append(dlg);
        dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault()});dlg.addEventListener('close',()=>{opened=null;dlg.remove();if(!active())return;const target=saved?Array.from(matrix.querySelectorAll('button[data-client]')).find(b=>b.dataset.client===id&&b.dataset.product==='acquiring'):trigger;if(target?.isConnected)target.focus({preventScroll:true})});
        form.onsubmit=async e=>{e.preventDefault();if(!active()||saving)return;saving=true;save.disabled=cancel.disabled=val.disabled=true;error.textContent='';const row={client_id:id,product_type:'acquiring',status:old?.status||c.products.acquiring,connected_on:old?.connected_on||null,note:old?.note||'',provider_name:val.value.trim(),updated_at:new Date().toISOString()};
          try{await request(sb.from('sales_v4_product_status').upsert(row,{onConflict:'client_id,product_type'}));if(!active()||!dlg.isConnected)return;data.overrides=data.overrides.filter(o=>o.client_id!==id||o.product_type!=='acquiring');data.overrides.push(row);draw();saved=true;dlg.close();status.textContent='Эквайринг сохранён'}catch(e){if(dlg.isConnected)error.textContent='Не удалось сохранить: '+e.message}finally{saving=false;save.disabled=cancel.disabled=val.disabled=false}
        };dlg.showModal();val.focus();
      }
      function edit(c,code,trigger){
        if(!active()||opened)return;
        const id=c.client_id,old=data.overrides.find(o=>o.client_id===id&&o.product_type===code);
        const dlg=el('dialog',undefined,'sales-v4-product-dialog');opened=dlg;dlg.setAttribute('aria-labelledby','salesV4EditTitle');
        const head=el('div',undefined,'sales-v4-dialog-head');const title=el('h3',labels[code]);title.id='salesV4EditTitle';const close=button('×',()=>{if(!saving)dlg.close()});close.className='sales-v4-dialog-close';close.setAttribute('aria-label','Закрыть');head.append(title,close);
        const subtitle=el('p',c.client_name,'sales-v4-muted');
        const form=el('form');const fields=el('div',undefined,'sales-v4-dialog-fields');
        const st=field(fields,'Статус',select(Object.entries(states),c.products[code]));
        const date=field(fields,'Дата подключения',input('date',old?.connected_on||''));
        const comment=el('textarea');comment.rows=3;comment.value=old?.note||'';field(fields,'Комментарий',comment);
        const error=el('p',undefined,'sales-v4-dialog-error');error.setAttribute('role','alert');
        const footer=el('div',undefined,'sales-v4-dialog-footer');let saving=false,saved=false;
        const cancel=button('Отмена',()=>{if(!saving)dlg.close()});const save=el('button','Сохранить','btn primary');save.type='submit';footer.append(cancel,save);form.append(fields,error,footer);dlg.append(head,subtitle,form);
        dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault()});
        dlg.addEventListener('close',()=>{opened=null;dlg.remove();if(!active())return;if(saved){const target=Array.from(matrix.querySelectorAll('button[data-client]')).find(b=>b.dataset.client===id&&b.dataset.product===code);(target||search).focus({preventScroll:true})}else if(trigger.isConnected)trigger.focus({preventScroll:true});});
        form.onsubmit=async e=>{
          e.preventDefault();if(!active()||saving)return;
          saving=true;save.disabled=cancel.disabled=close.disabled=st.disabled=date.disabled=comment.disabled=true;save.textContent='Сохранение…';error.textContent='';
          const row={client_id:id,product_type:code,status:st.value,connected_on:date.value||null,note:comment.value,updated_at:new Date().toISOString()};
          try{
            await request(sb.from('sales_v4_product_status').upsert(row,{onConflict:'client_id,product_type'}));
            if(!active()||!dlg.isConnected)return;
            data.overrides=data.overrides.filter(o=>o.client_id!==id||o.product_type!==code);data.overrides.push(row);
            draw();saved=true;dlg.close();status.textContent='Статус сохранён';
          }catch(e){if(active()&&dlg.isConnected)error.textContent='Не удалось сохранить: '+(e?.message||String(e))}
          finally{saving=false;save.disabled=cancel.disabled=close.disabled=st.disabled=date.disabled=comment.disabled=false;save.textContent='Сохранить'}
        };
        content.append(dlg);dlg.showModal();st.focus();
      }
      search.oninput=draw;product.onchange=draw;filter.onchange=draw;draw();
    }
    function renderAudit(){
      const body=el('div');content.append(body);
      const actor=id=>!id?'Система':(typeof profiles!=='undefined'&&Array.isArray(profiles)?profiles.find(p=>p.id===id)?.full_name:null)||id;
      const entity={sales_v4_billing_terms:'Тариф',sales_v4_client_crm:'CRM-ссылки',sales_v4_product_status:'Продукт',sales_finance_charges:'Начисление',sales_v4_management_plans:'План / цель',sales_v4_direction_plans:'Отдельный план продаж',sales_v4_website_sales:'Подписание / исправление продажи сайта',product_report:'Импорт Excel',contract_number_excel:'Номер договора (Excel)',bulk_receipts:'Массовый учёт оплат',opening_balances:'Начальные остатки'};
      const timestamp=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'—';
      (async()=>{try{const [events,revisions,closedMonths]=await Promise.all([
        request(sb.from('sales_v4_audit').select('id,entity,action,old_data,new_data,actor_id,created_at').order('id',{ascending:false}).range(0,199)),
        request(sb.from('sales_v4_register_revisions').select('revision,month,version,parent_version,created_at,created_by').order('revision',{ascending:false}).range(0,99)),
        request(sb.from('sales_v4_closed_months').select('month,version,row_count,total_cents,closed_at,closed_by').order('month',{ascending:false}).range(0,99))
      ]);if(!active()||!body.isConnected)return;
      body.append(el('h3','Изменения данных и финансов · последние 200'),table(['Дата (МСК)','Автор','Раздел','Клиент / договор','Действие','Подробности'],events.map(e=>{const a=e.new_data||e.old_data||{},c=data.contracts.find(x=>x.id===a.contract_id);const details=el('details');details.append(el('summary','Смотреть'),el('pre',JSON.stringify({было:e.old_data,стало:e.new_data},null,2)));return [timestamp(e.created_at),actor(e.actor_id),entity[e.entity]||e.entity,e.entity==='sales_v4_direction_plans'?(directionSpecs[a.direction]?.title||a.direction)+' · '+String(a.year||'')+(a.month_no?' / '+String(a.month_no).padStart(2,'0'):' / год'):e.entity==='sales_v4_website_sales'?(a.client_name||name(a.client_id)):e.entity==='sales_v4_management_plans'?String(a.year||'')+(a.month_no?' / '+String(a.month_no).padStart(2,'0'):' / год'):name(a.client_id||c?.client_id),({INSERT:'Создание',UPDATE:'Изменение',DELETE:'Удаление'})[e.action]||e.action,details]})),el('h3','Версии реестров · последние 100'),table(['Период','Дата (МСК)','Автор','Версия'],revisions.map(r=>[r.month,timestamp(r.created_at),actor(r.created_by),r.version])),el('h3','Закрытые месяцы · последние 100'),table(['Период','Дата (МСК)','Автор','Начисления','Сумма с НДС'],closedMonths.map(r=>[r.month,timestamp(r.closed_at),actor(r.closed_by),String(r.row_count),rub(r.total_cents)])));
      }catch(e){if(body.isConnected)body.textContent='Не удалось загрузить журнал: '+e.message;}})();
    }
    section.salesV4DirectionsChanged=(message,row)=>{if(!active())return;status.textContent=message;if(row){if(directionData){directionData.plans=mergePlanRows(directionData.plans,new Map([[directionKey(row),row]]),directionKey)}else directionPlanUpdates.set(directionKey(row),row)}else invalidateDirectionData();directionViewUpdate?.(row)};
    section.salesV4ManagementChanged=row=>{if(!active())return;status.textContent='План сохранён';if(managementViewUpdate)managementViewUpdate(row);else if(view==='annual'||view==='overview')managementPlanUpdates.set(managementKey(row),row)};
    section.salesV4SelectView=next=>{if(route==='finance'&&['register','minimum','terms','debt','receipts','ledger','receiptstats'].includes(next)){view=next;render()}};
    tabs();render();run(refresh)();
  }
  const old=window.salesFinanceOpen;
  function unmount(){const p=document.getElementById('salesV4Panel');if(p){epoch++;p.remove()}}
  window.salesBusinessReset=()=>{const p=document.getElementById('salesV4Panel');if(p?.parentElement?.id==='v13-v4-results')unmount()};
  window.salesV4Navigate=function(route){const p=document.getElementById('salesV4Panel');if(!authorized()||!routes[route]||(route==='v4-results'&&!(typeof salesBusinessAllowed==='function'&&salesBusinessAllowed()))){unmount();return;}if(p?.parentElement?.id==='v13-'+route)return;unmount();mount(route);};
  window.salesV4OpenFinance=function(view){window.v13Go('finance');document.getElementById('salesV4Panel')?.salesV4SelectView?.(view)};
  // Remove manager-only data from DOM on logout or role switch.
  setInterval(()=>{if(!(typeof salesBusinessAllowed==='function'&&salesBusinessAllowed()))window.salesBusinessReset();if(!authorized()){unmount();document.querySelectorAll('[data-v13-view^="v4-"],[data-v4-manager-group]').forEach(n=>n.hidden=true);}},500);
})(window.SalesV4Core,window.createSalesV4RegisterExcel);
})();
