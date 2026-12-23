
(function(){
  'use strict';

  const S={
    ready:false,loading:false,schemaReady:true,tab:'mine',clientView:'active',clientQuery:'',month:'',
    clients:[],contracts:[],pauses:[],products:[],payments:[],retentions:[],retentionReady:false,retentionError:'',standalone:{sales:[],entries:[]},standaloneReady:false,productBonusDept:null,dept:null,audit:[],config:null,lastError:''
  };

  // Export readiness is scoped to the successfully loaded salary month and user.
  let personalSalarySnapshot=null;
  let personalSalaryAccess=null; // cached per current user; database RLS is authoritative
  let personalSalarySyncBusy=false;

  const PRODUCTS={
    campbox:{label:'CampBox / комиссия',short:'CampBox',rate:.10,period:true},
    order_management:{label:'Модуль управления заказами',short:'Order Management',rate:.0805,period:true},
    comfort_booking:{label:'Comfort Booking',short:'Comfort Booking',rate:.0805,period:true},
    maps:{label:'Актуализация 2ГИС + Яндекс',short:'2ГИС + Яндекс',fixed:6000},
    site:{label:'Разработка сайта',short:'Сайт',rate1:.11,rateN:.0805,live:4025},
    site_support:{label:'Сопровождение сайта',short:'Сопровождение',rate1:.11,rateN:.0805}
  };

  function q(id){return document.getElementById(id)}
  function esc(v=''){return String(v).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
  function money(v){return Number(v||0).toLocaleString('ru-RU',{minimumFractionDigits:Number(v||0)%1?2:0,maximumFractionDigits:2})+' ₽'}
  function round2(v){return Math.round((Number(v||0)+Number.EPSILON)*100)/100}
  function isoMonth(v){return /^\d{4}-\d{2}$/.test(v||'')?v:(typeof selectedMonth!=='undefined'&&selectedMonth?selectedMonth:new Date().toISOString().slice(0,7))}
  function isCreditedInMonth(c,month){return String(c.credited_date||c.signed_date||'').slice(0,7)===month}
  function monthStartIso(m){return m+'-01'}
  function nextMonthIso(m){const [y,mo]=m.split('-').map(Number);return new Date(Date.UTC(y,mo,1)).toISOString().slice(0,10)}
  function currentMonth(){const d=new Date(),z=d.getTimezoneOffset()*60000;return new Date(d-z).toISOString().slice(0,7)}
  function monthName(m){try{return new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'}).format(new Date(m+'-01T12:00:00')).replace(/^./,x=>x.toUpperCase())}catch(e){return m}}
  function todayIso(){const d=new Date(),z=d.getTimezoneOffset()*60000;return new Date(d-z).toISOString().slice(0,10)}
  function dateRu(v){if(!v)return '—';const p=String(v).slice(0,10).split('-');return p.length===3?p.reverse().join('.'):String(v)}
  function dateObj(s){return new Date(String(s).slice(0,10)+'T00:00:00Z')}
  function addDaysIso(s,n){const d=dateObj(s);d.setUTCDate(d.getUTCDate()+Number(n||0));return d.toISOString().slice(0,10)}
  function addMonthsIso(s,n){const [y,m,d]=String(s).slice(0,10).split('-').map(Number);const x=new Date(Date.UTC(y,m-1+n,d));return x.toISOString().slice(0,10)}
  // Calendar-month expiry, clamped for dates like Aug 31 -> Feb 28.
  function addMonthsClampedIso(s,n){
    const [y,m,d]=String(s).slice(0,10).split('-').map(Number);
    const first=new Date(Date.UTC(y,m-1+n,1)),last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
    first.setUTCDate(Math.min(d,last));return first.toISOString().slice(0,10);
  }
  function retentionAt(contractId,date,managerId){
    return S.retentions.find(r=>r.contract_id===contractId&&r.status==='successful'&&r.retained_by===managerId&&r.resolved_at&&r.resolved_at<=date&&date<addMonthsClampedIso(r.resolved_at,6))||null;
  }
  function retentionEnd(r){return r?.resolved_at?addMonthsClampedIso(r.resolved_at,6):null}
  function retentionCurrent(contractId,date){return S.retentions.filter(r=>r.contract_id===contractId&&r.status==='successful'&&r.resolved_at&&date>=r.resolved_at&&date<retentionEnd(r)).sort((a,b)=>String(b.resolved_at).localeCompare(String(a.resolved_at)))[0]||null}
  function diffDaysInclusive(a,b){return Math.max(0,Math.floor((dateObj(b)-dateObj(a))/86400000)+1)}
  function maxDate(a,b){return !a?b:!b?a:(a>b?a:b)}
  function contractorRate(pct){pct=Number(pct)||0;if(pct<80)return 0;if(pct<100)return 2000;if(pct<=103)return 5000;return 7000}
  function vatRate(){const v=Number(S.config?.vat_rate);return Number.isFinite(v)&&v>=0?v:22}
  function netOfVat(gross){const k=1+vatRate()/100;return k>0?Number(gross||0)/k:Number(gross||0)}
  function manager(){try{return typeof isManager==='function'&&isManager()}catch(e){return false}}
  function profileName(id){const p=(typeof profiles!=='undefined'?profiles:[]).find(x=>x.id===id);return p?(p.full_name||p.email||'Сотрудник'):'—'}
  function client(id){return S.clients.find(x=>x.id===id)}
  function contract(id){return S.contracts.find(x=>x.id===id)}
  function contractClient(c){return c?client(c.client_id):null}
  function contractProducts(id){return S.products.filter(x=>x.contract_id===id)}
  function product(contractId,type){return S.products.find(x=>x.contract_id===contractId&&x.product_type===type)}
  function contractPauses(id){return S.pauses.filter(x=>x.contract_id===id).sort((a,b)=>String(a.pause_start).localeCompare(String(b.pause_start)))}
  function openPause(id){return contractPauses(id).filter(x=>!x.resumed_at).sort((a,b)=>String(b.pause_start).localeCompare(String(a.pause_start)))[0]||null}
  function pauseEnd(p){
    if(!p)return null;
    if(p.resumed_at){
      const x=addDaysIso(p.resumed_at,-1);
      return x>=p.pause_start?x:null;
    }
    return p.pause_until;
  }
  function pausedOn(contractId,date){
    return contractPauses(contractId).some(p=>{
      const end=pauseEnd(p);return !!end&&date>=p.pause_start&&date<=end;
    });
  }
  function commissionEnd(first,contractId){
    if(!first)return null;
    let end=addMonthsIso(first,12);
    contractPauses(contractId).forEach(p=>{
      const pe=pauseEnd(p);if(!pe)return;
      const ps=maxDate(p.pause_start,first);
      if(pe<ps||ps>=end)return;
      end=addDaysIso(end,diffDaysInclusive(ps,pe));
    });
    return end;
  }
  function contractValidOn(c,date){
    if(!c||!date)return false;
    if(c.signed_date&&date<c.signed_date)return false;
    if(c.terminated_date&&date>c.terminated_date)return false;
    if(pausedOn(c.id,date))return false;
    return true;
  }
  function commissionState(prod,c,date){
    if(!prod?.first_payment_date)return 'no_start';
    if(date<prod.first_payment_date)return 'before_start';
    if(c?.terminated_date&&date>c.terminated_date)return 'terminated';
    if(pausedOn(c.id,date))return 'paused';
    const end=commissionEnd(prod.first_payment_date,c.id);
    if(date<end)return 'active';
    return retentionAt(c.id,date,c.contractor_id)?'retained':'expired';
  }
  function monthIndexActive(prod,c,date){
    if(!prod?.first_payment_date)return null;
    const first=dateObj(prod.first_payment_date),cur=dateObj(date);
    let days=Math.max(0,Math.floor((cur-first)/86400000));
    contractPauses(c.id).forEach(p=>{
      const pe=pauseEnd(p);if(!pe)return;
      const from=maxDate(p.pause_start,prod.first_payment_date),to=pe<date?pe:date;
      if(to>=from)days-=diffDaysInclusive(from,to);
    });
    return Math.min(12,Math.max(1,Math.floor(days/30.4375)+1));
  }
  function contractStatusLabel(c){
    if(c.status==='terminated')return 'Расторгнут';
    if(c.status==='paused'){
      const p=openPause(c.id);
      return p?'Пауза до '+dateRu(p.pause_until):'На паузе';
    }
    return 'Активный';
  }
  function statusPill(status){
    const tone=status==='paid'||status==='Выплачено'?'good':status==='confirmed'||status==='Подтверждено'?'good':status==='excluded'?'bad':'warn';
    const label={paid:'Выплачено',confirmed:'Подтверждено',preliminary:'Предварительно',excluded:'Исключено'}[status]||status;
    return '<span class="salary-pill '+tone+'">'+esc(label)+'</span>';
  }
  function contractPill(c){
    const tone=c.status==='active'?'good':c.status==='paused'?'warn':'bad';
    return '<span class="salary-pill '+tone+'">'+esc(contractStatusLabel(c))+'</span>';
  }
  function productOptions(selected=''){
    return Object.entries(PRODUCTS).map(([k,v])=>'<option value="'+k+'" '+(k===selected?'selected':'')+'>'+esc(v.label)+'</option>').join('');
  }
  function employeeOptions(selected=''){
    return (typeof profiles!=='undefined'?profiles:[]).filter(p=>p.active!==false).map(p=>'<option value="'+esc(p.id)+'" '+(p.id===selected?'selected':'')+'>'+esc(p.full_name||p.email||'Сотрудник')+'</option>').join('');
  }
  function contractOptions(selected='',includeTerminated=false){
    return S.contracts.filter(c=>includeTerminated||c.status!=='terminated').sort((a,b)=>String(contractClient(a)?.client_name||'').localeCompare(String(contractClient(b)?.client_name||''),'ru')).map(c=>{
      const cc=contractClient(c);return '<option value="'+esc(c.id)+'" '+(c.id===selected?'selected':'')+'>'+esc((cc?.client_name||'Без названия')+' · '+dateRu(c.signed_date)+' · '+contractStatusLabel(c))+'</option>';
    }).join('');
  }

  function screen(){return q('v13-salary')}

  function ensureRoot(){
    const root=screen();if(!root||S.ready)return false;
    S.ready=true;S.month=isoMonth('');
    root.innerHTML=
      '<div class="salary-tabs" id="salaryTabs">'+
        '<button data-salary-tab="mine" class="active">Моя зарплата</button>'+
        '<button data-salary-tab="payments" class="salary-manager-only">Поступления</button>'+'<button data-salary-tab="standalone" class="salary-manager-only">Самостоятельные продукты</button>'+
        '<button data-salary-tab="clients" class="salary-manager-only">База клиентов</button>'+
        '<button data-salary-tab="team" class="salary-manager-only">Команда</button>'+
        '<button data-salary-tab="rules" class="salary-manager-only">Настройки мотивации</button>'+
        '<button data-salary-tab="history" class="salary-manager-only">История изменений</button>'+
      '</div>'+
      '<div id="salarySetup" class="salary-setup hidden"><h3>Нужно обновить таблицы Salary</h3><p>Интерфейс договорных циклов уже установлен, но Supabase ещё не обновлён. Выполни актуальный файл <b>salary_v1_migration.sql</b> целиком в SQL Editor. Он сохранит старую историю и автоматически перенесёт существующих клиентов в первый договорный цикл.</p></div>'+
      '<div id="salaryMine" class="salary-panel active"></div>'+
      '<div id="salaryPayments" class="salary-panel salary-manager-only"></div>'+'<div id="salaryStandalone" class="salary-panel salary-manager-only"></div>'+
      '<div id="salaryClients" class="salary-panel salary-manager-only"></div>'+
      '<div id="salaryTeam" class="salary-panel salary-manager-only"></div>'+
      '<div id="salaryRules" class="salary-panel salary-manager-only"></div>'+
      '<div id="salaryHistory" class="salary-panel salary-manager-only"></div>';
    q('salaryTabs').addEventListener('click',e=>{
      const b=e.target.closest('[data-salary-tab]');if(!b)return;S.tab=b.dataset.salaryTab;renderTabs();
    });
    applyRoles();return true;
  }

  function applyRoles(){
    document.querySelectorAll('.salary-manager-only').forEach(x=>x.classList.toggle('hidden',!manager()));
    if(!manager()&&S.tab!=='mine')S.tab='mine';
  }

  function renderTabs(){
    applyRoles();
    document.querySelectorAll('[data-salary-tab]').forEach(b=>b.classList.toggle('active',b.dataset.salaryTab===S.tab));
    const map={mine:'salaryMine',payments:'salaryPayments',standalone:'salaryStandalone',clients:'salaryClients',retention:'salaryRetention',team:'salaryTeam',rules:'salaryRules',history:'salaryHistory'};
    Object.entries(map).forEach(([k,id])=>q(id)?.classList.toggle('active',k===S.tab));
    if(S.tab==='mine')renderMine();
    if(S.tab==='payments')renderPayments();
    if(S.tab==='standalone')renderStandalone();
    if(S.tab==='clients')renderClients();
    // Retention case management lives in the dedicated Sales sidebar workspace.
    if(S.tab==='team')renderTeam();
    if(S.tab==='rules')renderRules();
    if(S.tab==='history')renderHistory();
  }

  async function schemaProbe(){
    try{
      const checks=await Promise.all([
        sb.from('salary_contracts').select('id').limit(1),
        sb.from('salary_contract_pauses').select('id').limit(1),
        sb.from('salary_client_products').select('id,contract_id').limit(1),
        sb.from('salary_payments').select('id,contract_id').limit(1)
      ]);
      const bad=checks.find(x=>x.error);if(bad?.error)throw bad.error;
      S.schemaReady=true;S.lastError='';
    }catch(e){S.schemaReady=false;S.lastError=e?.message||String(e)}
    q('salarySetup')?.classList.toggle('hidden',S.schemaReady);
    return S.schemaReady;
  }

  async function syncDepartmentMonth(){
    if(!manager()||!S.schemaReady)return;
    const first=monthStartIso(S.month),next=nextMonthIso(S.month);
    const existing=await sb.from('salary_department_months').select('*').eq('month',first).maybeSingle();
    if(existing.data?.finalized){S.dept=existing.data;return}
    const [ms,ds]=await Promise.all([
      sb.from('month_settings').select('min_plan').eq('month',first).maybeSingle(),
      sb.from('salary_contracts').select('id,signed_date,credited_date,status').neq('status','terminated')
    ]);
    if(ms.error||ds.error)return;
    const target=Number(ms.data?.min_plan||0),actual=(ds.data||[]).filter(c=>isCreditedInMonth(c,S.month)).length;
    const pct=target?Math.round(actual/target*10000)/100:0,rate=contractorRate(pct),finalized=S.month<currentMonth();
    const row={month:first,target_plan:target,actual_sales:actual,completion_pct:pct,contractor_rate:rate,finalized,updated_by:currentUser?.id||null,updated_at:new Date().toISOString()};
    const old=existing.data;
    const changed=!old||Number(old.target_plan)!==target||Number(old.actual_sales)!==actual||Number(old.completion_pct)!==pct||Number(old.contractor_rate)!==rate||!!old.finalized!==finalized;
    if(changed)await sb.from('salary_department_months').upsert(row,{onConflict:'month'});
    S.dept=row;
  }

  async function load(){
    if(!ensureRoot()&&!S.ready)return;
    if(typeof sb==='undefined'||!sb||typeof currentUser==='undefined'||!currentUser)return;
    if(S.loading)return;S.loading=true;
    personalSalarySnapshot=null;S.productBonusDept=null;S.standaloneReady=false;S.standalone={sales:[],entries:[]};
    try{
      const ok=await schemaProbe();if(!ok){renderAll();return}
      await syncDepartmentMonth();
      const exportMonth=S.month,exportUser=currentUser.id;
      const first=monthStartIso(S.month),next=nextMonthIso(S.month);
      const tasks=[
        sb.from('salary_clients').select('*').order('client_name'),
        sb.from('salary_contracts').select('*').order('signed_date',{ascending:false}),
        sb.from('salary_contract_pauses').select('*').order('pause_start',{ascending:false}),
        sb.from('salary_client_products').select('*').eq('active',true),
        sb.from('salary_payments').select('*').gte('payment_date',first).lt('payment_date',next).order('payment_date',{ascending:false}),
        sb.from('salary_department_months').select('*').eq('month',first).maybeSingle(),
        sb.from('salary_config').select('*').eq('id',1).maybeSingle()
      ];
      if(manager())tasks.push(sb.from('salary_audit').select('*').order('created_at',{ascending:false}).limit(150));
      const res=await Promise.all(tasks);for(const r of res){if(r.error)throw r.error}
      S.clients=res[0].data||[];S.contracts=res[1].data||[];S.pauses=res[2].data||[];S.products=res[3].data||[];S.payments=res[4].data||[];S.dept=res[5].data||S.dept;S.productBonusDept=res[5].data||null;S.config=res[6].data||null;S.audit=manager()?(res[7]?.data||[]):[];
      // Optional until the separate retention migration is applied.
      const retentionResult=await sb.from('salary_retentions').select('*').order('created_at',{ascending:false}).limit(2000);
      S.retentionReady=!retentionResult.error;S.retentionError=retentionResult.error?.message||'';
      S.retentions=retentionResult.data||[];
      try{S.standalone=await window.StandaloneProducts.load(sb);S.standaloneReady=true;}catch(e){S.standaloneReady=false;console.error('Standalone product load',e?.message);}
      if(S.standaloneReady&&S.retentionReady&&res[5].data&&S.month===exportMonth&&currentUser?.id===exportUser&&(exportMonth<'2026-12'||!S.standalone.sales.some(x=>x.seller_id===exportUser&&x.connected_on.slice(0,7)===exportMonth)||window.StandaloneProducts.connectionRate(S.productBonusDept,exportMonth))){
        personalSalarySnapshot={month:exportMonth,userId:exportUser};
      }

      renderAll();
    }catch(e){
      console.error('Salary cycles load',e);S.lastError=e?.message||String(e);
      if((S.lastError||'').toLowerCase().includes('salary_')||(S.lastError||'').toLowerCase().includes('contract_id'))S.schemaReady=false;
      renderAll();
    }finally{S.loading=false}
  }

  function renderAll(){if(!S.ready)return;applyRoles();renderTabs()}
  function monthControl(id){return '<div class="salary-field"><label>Месяц</label><input id="'+id+'" type="month" value="'+esc(S.month)+'"></div>'}
  function bindMonth(id){q(id)?.addEventListener('change',e=>{S.month=isoMonth(e.target.value);load()})}

  function paymentAccrual(p,cnt,userId){
    if(!cnt||p.status==='excluded'||cnt.contractor_id!==userId)return null;
    const cc=contractClient(cnt),cfg=PRODUCTS[p.product_type],prod=product(cnt.id,p.product_type);if(!cc||!cfg)return null;
    if(!contractValidOn(cnt,p.payment_date))return null;
    let amount=0,rate='',formula='',note='',base=Number(p.amount||0),gross=null;

    if(cfg.period){
      const state=commissionState(prod,cnt,p.payment_date);if(state!=='active'&&state!=='retained')return null;
      if(p.product_type==='campbox'){
        gross=Number(p.amount||0);base=round2(netOfVat(gross));amount=round2(base*.10);rate='10%';
        formula=money(gross)+' / '+(1+vatRate()/100).toLocaleString('ru-RU')+' = '+money(base)+' × 10%';
        note=state==='retained'?'Успешное удержание · начисление по 10% до '+dateRu(retentionEnd(retentionAt(cnt.id,p.payment_date,userId))):
        'Поступление с НДС '+money(gross)+' · НДС '+vatRate().toLocaleString('ru-RU')+'% · '+monthIndexActive(prod,cnt,p.payment_date)+' месяц из 12';
      }else{
        amount=round2(base*cfg.rate);rate=(cfg.rate*100).toLocaleString('ru-RU')+'%';formula=money(base)+' × '+rate;
        note=state==='retained'?'Успешное удержание · период до '+dateRu(retentionEnd(retentionAt(cnt.id,p.payment_date,userId))):monthIndexActive(prod,cnt,p.payment_date)+' месяц из 12';
      }
    }else if(p.product_type==='maps'){
      if(p.event_type!=='payment')return null;amount=6000;rate='40%';formula='15 000 ₽ × 40%';
    }else if(p.product_type==='site'){
      if(p.event_type==='site_live'){base=0;amount=4025;rate='4 025 ₽';formula='фикс за выход сайта в ЖР'}
      else {const r=Number(p.payment_number||1)===1?.11:.0805;amount=round2(base*r);rate=(r*100).toLocaleString('ru-RU')+'%';formula=money(base)+' × '+rate}
    }else if(p.product_type==='site_support'){
      if(p.event_type!=='payment')return null;const r=Number(p.payment_number||1)===1?.11:.0805;amount=round2(base*r);rate=(r*100).toLocaleString('ru-RU')+'%';formula=money(base)+' × '+rate;
    }
    if(amount<=0)return null;
    return {date:p.payment_date,client:cc.client_name,direction:cfg.short,event:p.event_type==='site_live'?'Выход сайта в ЖР':'Поступление'+(p.payment_number?' №'+p.payment_number:''),base,rate,formula,amount,status:p.status,payment_id:p.id,note,gross,contract_id:cnt.id,contract_signed:cnt.signed_date};
  }

  function salaryFor(userId){
    const rows=[],dept=S.dept||{contractor_rate:0,completion_pct:0,finalized:false};

    S.contracts.filter(c=>c.contractor_id===userId&&isCreditedInMonth(c,S.month)).forEach(c=>{
      const rate=Number(dept.contractor_rate||0),cc=contractClient(c);
      if(cc)rows.push({date:c.credited_date||c.signed_date,client:cc.client_name,direction:'Контракторство',event:'Договор подписан',base:0,rate:money(rate),formula:'1 договор × '+money(rate),amount:rate,status:dept.finalized?'confirmed':'preliminary',note:'Выполнение отдела '+Number(dept.completion_pct||0).toLocaleString('ru-RU')+'% · зачёт '+dateRu(c.credited_date||c.signed_date)+(rate===0?' · премия после выполнения порога плана':''),contract_id:c.id,contract_signed:c.signed_date});
    });

    S.payments.forEach(p=>{
      const cnt=contract(p.contract_id),a=paymentAccrual(p,cnt,userId);if(a)rows.push(a);
    });

    if(S.config?.sales_head_id===userId){
      S.payments.forEach(p=>{
        if(p.status==='excluded'||p.product_type!=='campbox'||p.event_type!=='payment')return;
        const cnt=contract(p.contract_id),cc=contractClient(cnt),prod=product(cnt?.id,'campbox');if(!cnt||!cc||!prod?.first_payment_date)return;
        if(!contractValidOn(cnt,p.payment_date))return;
        if(commissionState(prod,cnt,p.payment_date)==='expired'){
          const gross=Number(p.amount||0),base=round2(netOfVat(gross)),amount=round2(base*.01);
          rows.push({date:p.payment_date,client:cc.client_name,direction:'1% руководителю',event:'CampBox после 12 мес.',base,rate:'1%',formula:money(gross)+' / '+(1+vatRate()/100).toLocaleString('ru-RU')+' = '+money(base)+' × 1%',amount,status:p.status,payment_id:p.id,note:'Поступление с НДС '+money(gross)+' · период '+profileName(cnt.contractor_id)+' завершён с учётом пауз',gross,contract_id:cnt.id,contract_signed:cnt.signed_date});
        }
      });
    }
    if(S.standaloneReady)rows.push(...window.StandaloneProducts.accruals(S.standalone.sales,S.standalone.entries,userId,S.month),...window.StandaloneProducts.connectionBonuses(S.standalone.sales,userId,S.month,S.productBonusDept));
    rows.sort((a,b)=>String(b.date).localeCompare(String(a.date)));return rows;
  }

  function totals(rows){
    const t={total:0,contract:0,campbox:0,products:0,site:0,head:0};
    rows.forEach(r=>{
      t.total+=r.amount;
      if(r.direction==='Контракторство')t.contract+=r.amount;
      else if(r.direction==='CampBox')t.campbox+=r.amount;
      else if(r.direction==='1% руководителю')t.head+=r.amount;
      else if(r.direction==='Сайт'||r.direction==='Сопровождение')t.site+=r.amount;
      else t.products+=r.amount;
    });return t;
  }

  function mineRows(){return salaryFor(currentUser.id)}

  function accrualTable(rows){
    if(!rows.length)return '<div class="salary-empty">За выбранный месяц начислений нет.</div>';
    return '<div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Дата</th><th>Клиент</th><th>Договор</th><th>Направление</th><th>Событие</th><th>База</th><th>Ставка</th><th>Формула</th><th>Начислено</th><th>Статус</th></tr></thead><tbody>'+
      rows.map(r=>'<tr><td>'+dateRu(r.date)+'</td><td>'+esc(r.client)+'</td><td>'+dateRu(r.contract_signed)+'</td><td>'+esc(r.direction)+'</td><td>'+esc(r.event)+(r.note?'<br><small style="color:#8395b2">'+esc(r.note)+'</small>':'')+'</td><td>'+(r.base?money(r.base):'—')+'</td><td>'+esc(r.rate)+'</td><td>'+esc(r.formula)+'</td><td><b>'+money(r.amount)+'</b></td><td>'+statusPill(r.status)+'</td></tr>').join('')+
      '</tbody></table></div>';
  }

  function contractingSummary(userId){
    const contracts=S.contracts.filter(c=>c.contractor_id===userId&&isCreditedInMonth(c,S.month));
    const rate=Number(S.dept?.contractor_rate||0);
    const items=contracts.map(c=>({c,name:contractClient(c)?.client_name||'Клиент не найден',rate,amount:rate}));
    return {items,count:items.length,rate,total:items.reduce((n,x)=>n+x.amount,0)};
  }
  function contractingPanel(userId){
    const x=contractingSummary(userId);
    return '<div class="salary-card"><div class="salary-head"><div><h2>Контрактинг · подписанные договоры</h2><p>Кто законтрактован за выбранный месяц и сколько начислено за каждый договор. Ставка зависит от выполнения плана отдела.</p></div><span class="salary-pill blue">'+x.count+' договоров</span></div>'+
      '<div class="salary-body"><div class="salary-report-preview"><div><span>Законтрактовано</span><b>'+x.count+'</b></div><div><span>Ставка за договор</span><b>'+money(x.rate)+'</b></div><div><span>Начислено за контрактинг</span><b>'+money(x.total)+'</b></div></div>'+
      (x.items.length?'<div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Лагерь</th><th>Номер договора</th><th>Дата договора</th><th>Дата зачёта</th><th>Ставка</th><th>Начислено</th></tr></thead><tbody>'+
       x.items.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.c.contract_number||'Не указан')+'</td><td>'+dateRu(x.c.signed_date)+'</td><td>'+dateRu(x.c.credited_date||x.c.signed_date)+'</td><td>'+money(x.rate)+'</td><td><b>'+money(x.amount)+'</b></td></tr>').join('')+
       '</tbody></table></div>':'<div class="salary-empty">В этом месяце подписанных договоров нет. Начислено 0 ₽.</div>')+
      '</div></div>';
  }

  function salaryStatusTotals(rows){
    return rows.reduce((out,row)=>{const amount=Number(row.amount||0);if(row.status==='confirmed'||row.status==='paid')out.confirmed+=amount;else if(row.status==='preliminary')out.preliminary+=amount;return out;},{confirmed:0,preliminary:0});
  }
  function salarySummaryRows(rows){
    const amounts=salaryStatusTotals(rows);
    return [['Подтверждённые начисления',amounts.confirmed],['Предварительные начисления',amounts.preliminary],['Всего расчётных начислений, включая предварительные',totals(rows).total]];
  }
  function salaryStatusSummary(rows){
    const {confirmed,preliminary}=salaryStatusTotals(rows);
    const excluded=S.payments.filter(p=>p.status==='excluded'&&contract(p.contract_id)?.contractor_id===currentUser.id);
    return '<section class="salary-kpis" aria-label="Статусы начислений"><div class="salary-kpi good"><span>Подтверждённые начисления</span><b>'+money(confirmed)+'</b></div><div class="salary-kpi warn"><span>Предварительные начисления</span><b>'+money(preliminary)+'</b></div><div class="salary-kpi"><span>Исключённые поступления</span><b>'+excluded.length+'</b><small>'+money(excluded.reduce((s,p)=>s+Number(p.amount||0),0))+' поступлений; в зарплату не включены</small></div></section>';
  }
  function salaryLifecycle(contracts){
    const events=[];
    contracts.forEach(c=>{const name=contractClient(c)?.client_name||'Лагерь';events.push({date:c.signed_date,label:name+' · договор подписан'});S.pauses.filter(p=>p.contract_id===c.id).forEach(p=>{events.push({date:p.pause_start,label:name+' · пауза'});if(p.resumed_at)events.push({date:p.resumed_at,label:name+' · возобновление'});});S.retentions.filter(r=>r.contract_id===c.id).forEach(r=>{events.push({date:r.opened_at,label:name+' · начало удержания'});if(r.resolved_at)events.push({date:r.resolved_at,label:name+(r.status==='successful'?' · удержан, отдельное окно до '+dateRu(retentionEnd(r)):' · не удержан')});});if(c.terminated_date)events.push({date:c.terminated_date,label:name+' · расторгнут'});});
    events.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    return '<details class="os3-disclosure"><summary>История договоров, пауз и удержания</summary><ol class="salary-timeline">'+events.map(e=>'<li class="salary-event"><time>'+dateRu(e.date)+'</time><span>'+esc(e.label)+'</span></li>').join('')+'</ol>'+(events.length?'':'<p>Событий пока нет.</p>')+'</details>';
  }
  function renderMine(){
    const box=q('salaryMine');if(!box)return;if(!S.schemaReady){box.innerHTML='';return}
    const rows=mineRows(),t=totals(rows),amounts=salaryStatusTotals(rows),status=S.month<currentMonth()?'Закрытый период':'Предварительно';
    const myContracts=S.contracts.filter(c=>c.contractor_id===currentUser.id);
    const activeProducts=S.products.filter(p=>{
      const c=contract(p.contract_id);if(!c||c.contractor_id!==currentUser.id||!p.first_payment_date||!PRODUCTS[p.product_type]?.period)return false;
      return ['active','retained'].includes(commissionState(p,c,S.month+'-28'))&&(!c.terminated_date||S.month+'-28'<=c.terminated_date);
    });

    box.innerHTML=
      '<div class="salary-card"><div class="salary-head"><div><h2>Отчёт по зарплате</h2><p>Месяц, итог и полная расшифровка по договорным циклам.</p></div><span class="salary-pill blue">XLSX</span></div><div class="salary-body">'+
        '<div class="salary-toolbar">'+monthControl('salaryMineMonth')+'<div class="salary-field"><label>Сотрудник</label><input value="'+esc(profileName(currentUser.id))+'" disabled></div><button class="btn primary" id="salaryExcelBtn">Сформировать Excel</button><button type="button" class="btn" id="salaryPersonalExportBtn" hidden style="display:none" title="Только суммы и количество, без клиентов и договоров">Личный отчёт JSON</button><button type="button" class="btn" id="salaryPersonalSyncBtn" hidden style="display:none" title="Передать только свой агрегат за выбранный месяц">Передать в НАШ ДОМ</button></div>'+
        '<div class="salary-report-preview"><div><span>Период</span><b>'+esc(monthName(S.month))+'</b></div><div data-salary-confirmed><span>Подтверждённые начисления</span><b>'+money(amounts.confirmed)+'</b></div><div><span>Начислений</span><b>'+rows.length+'</b></div><div><span>Статус</span><b>'+status+'</b></div></div>'+
      '</div></div>'+
      '<div class="salary-kpis">'+
        '<div class="salary-kpi" data-salary-total><span>Всего расчётных начислений</span><b>'+money(t.total)+'</b><small>включая предварительные; разбивка по направлениям ниже</small></div>'+
        '<div class="salary-kpi"><span>Контракторство</span><b>'+money(t.contract)+'</b><small>разово за каждый новый договор подключения лагеря</small></div>'+
        '<div class="salary-kpi good"><span>CampBox · 10%</span><b>'+money(t.campbox)+'</b><small>12 месяцев, паузы и успешные удержания</small></div>'+
        '<div class="salary-kpi"><span>Доп. продукты</span><b>'+money(t.products)+'</b><small>модули и карты</small></div>'+
        '<div class="salary-kpi warn"><span>Сайты / 1% РОП</span><b>'+money(t.site+t.head)+'</b><small>сайты, сопровождение, управленческий 1%</small></div>'+
      '</div>'+salaryStatusSummary(rows)+salaryLifecycle(myContracts)+
      '<p class="os3-rule-note">База фиксированной ставки контракторства — минимальный план отдела. Выполнение = фактические договоры / минимальный план. Закрытые периоды не пересчитываются.</p>'+
      '<div class="salary-grid2">'+
        '<div class="salary-card"><div class="salary-head"><div><h2>Расшифровка расчётных начислений</h2><p>Суммы по направлениям включают предварительные начисления. Пауза не съедает срок мотивации; успешное удержание даёт отдельное шестимесячное окно без нового договора.</p></div></div><div class="salary-body"><div class="salary-breakdown">'+
          '<div><span>Контракторство</span><b>'+money(t.contract)+'</b></div><div><span>CampBox</span><b>'+money(t.campbox)+'</b></div><div><span>Доп. продукты</span><b>'+money(t.products)+'</b></div><div><span>Сайты / сопровождение</span><b>'+money(t.site)+'</b></div><div><span>1% руководителю</span><b>'+money(t.head)+'</b></div>'+
        '</div></div></div>'+
        '<div class="salary-card"><div class="salary-head"><div><h2>Действующие периоды мотивации</h2><p>12 месяцев с учётом пауз и успешных удержаний.</p></div></div><div class="salary-body"><div class="salary-timeline">'+
          (activeProducts.length?activeProducts.map(p=>{const c=contract(p.contract_id),cc=contractClient(c),retained=retentionAt(c.id,S.month+'-28',c.contractor_id),end=retained?retentionEnd(retained):commissionEnd(p.first_payment_date,c.id),idx=monthIndexActive(p,c,S.month+'-28');return '<div class="salary-event"><time>'+dateRu(p.first_payment_date)+'</time><div><b>'+esc(cc?.client_name||'')+' · '+esc(PRODUCTS[p.product_type]?.short||p.product_type)+'</b><small>договор '+dateRu(c.signed_date)+' · '+(c.status==='paused'?'мотивация на паузе':retained?'успешное удержание':'месяц '+(idx||1)+' из 12')+'</small></div><span class="salary-pill '+(c.status==='paused'?'warn':'good')+'">до '+dateRu(end)+'</span></div>'}).join(''):'<div class="salary-empty">Нет активных 12-месячных периодов.</div>')+
        '</div></div></div>'+
      '</div>'+
      standaloneSummary(currentUser.id,rows)+contractingPanel(currentUser.id)+
      '<div class="salary-card"><div class="salary-head"><div><h2>Начисления за '+esc(monthName(S.month))+'</h2><p>Договорный цикл указан отдельно, поэтому повторное подключение не смешивается со старой историей.</p></div></div><div class="salary-body">'+accrualTable(rows)+'</div></div>';

    bindMonth('salaryMineMonth');q('salaryExcelBtn')?.addEventListener('click',exportMineExcel);
    q('salaryPersonalExportBtn')?.addEventListener('click',exportPersonalSalary);
    q('salaryPersonalSyncBtn')?.addEventListener('click',syncPersonalSalary);
    showPersonalSalarySync();
  }

  // Explicit allowlist: no names, client IDs, contract details, tokens or network calls.
  function personalSalaryAggregate(month,signed,contractMotivation,accrued,confirmed,preliminary,exportedAt){
    const amounts=[contractMotivation,accrued,confirmed,preliminary];
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Number.isInteger(signed)||signed<0||
       amounts.some(value=>!Number.isFinite(value)||value<0)||!Number.isFinite(Date.parse(exportedAt))){
      throw new Error('Некорректные данные зарплаты. Обновите отчёт.');
    }
    return {version:1,month,signed,motivation:round2(contractMotivation),accrued:round2(accrued),
      confirmed:round2(confirmed),preliminary:round2(preliminary),
      source:'sales-board-my-salary',exportedAt};
  }
  // Each export must use a complete, current "My salary" view and a provisioned workspace.
  function personalSalaryReady(userId,month){
    return typeof currentUser!=='undefined'&&currentUser?.id===userId&&S.tab==='mine'&&!S.loading&&
      S.schemaReady&&!S.lastError&&S.retentionReady&&S.standaloneReady&&!!personalSalarySnapshot&&
      personalSalarySnapshot.userId===userId&&personalSalarySnapshot.month===month&&S.month===month;
  }
  function personalSalaryHasAccess(userId){
    return personalSalaryAccess?.userId===userId&&personalSalaryAccess.allowed===true;
  }
  async function refreshPersonalSalaryAccess(userId){
    if(typeof currentUser==='undefined'||currentUser?.id!==userId||typeof sb==='undefined'||!sb)return false;
    try{
      const result=await sb.from('nash_dom_workspaces').select('user_id').eq('user_id',userId).maybeSingle();
      if(currentUser?.id!==userId)return false;
      if(result.error){personalSalaryAccess=null;return false;}
      const allowed=result.data?.user_id===userId;
      personalSalaryAccess={userId,allowed};
      return allowed;
    }catch{if(currentUser?.id===userId)personalSalaryAccess=null;return false;}
  }
  // Both optional controls start hidden; non-entitled staff keep the existing Excel-only UI.
  async function showPersonalSalarySync(){
    const syncButton=q('salaryPersonalSyncBtn'),jsonButton=q('salaryPersonalExportBtn');
    if(!syncButton||!jsonButton||typeof currentUser==='undefined'||!currentUser?.id)return;
    const userId=currentUser.id;
    const allowed=personalSalaryAccess?.userId===userId?personalSalaryHasAccess(userId):await refreshPersonalSalaryAccess(userId);
    if(allowed&&currentUser?.id===userId&&q('salaryPersonalSyncBtn')===syncButton&&q('salaryPersonalExportBtn')===jsonButton){
      for(const button of [syncButton,jsonButton]){button.hidden=false;button.style.display='';}
    }
  }
  async function exportPersonalSalary(){
    if(personalSalarySyncBusy)return;
    const userId=typeof currentUser!=='undefined'?currentUser?.id:null,month=S.month;
    if(!userId||!personalSalaryReady(userId,month)){
      alert('Дождитесь полной загрузки своего отчёта за выбранный месяц или обновите страницу.');return;
    }
    if(!personalSalaryHasAccess(userId)){alert('Нет доступа к личному хранилищу.');return;}
    personalSalarySyncBusy=true;
    try{
      // Recheck the entitlement immediately before each export, including the local JSON download.
      if(!await refreshPersonalSalaryAccess(userId))throw new Error('Нет доступа к личному хранилищу.');
      if(!personalSalaryReady(userId,month))throw new Error('Месяц или учётная запись изменились. Обновите отчёт.');
      const rows=mineRows(),t=totals(rows),status=salaryStatusTotals(rows);
      const snapshot=personalSalaryAggregate(month,contractingSummary(userId).count,t.contract,t.total,status.confirmed,status.preliminary,new Date().toISOString());
      if(!confirm('Скачать только агрегаты собственной зарплаты за '+month+'? Клиенты, договоры и платёжные данные не включаются.'))return;
      if(!personalSalaryReady(userId,month)||!personalSalaryHasAccess(userId))throw new Error('Месяц или учётная запись изменились. Обновите отчёт.');
      const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='my-salary-aggregate-'+snapshot.month+'.json';
      document.body.appendChild(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);}
    }catch(error){alert(error.message||'Не удалось сформировать личный отчёт.');}
    finally{personalSalarySyncBusy=false;}
  }
  async function syncPersonalSalary(){
    if(personalSalarySyncBusy)return;
    const userId=typeof currentUser!=='undefined'?currentUser?.id:null,month=S.month;
    if(!userId||!personalSalaryReady(userId,month)){
      alert('Дождитесь полной загрузки своего отчёта за выбранный месяц.');return;
    }
    if(!personalSalaryHasAccess(userId)){alert('Нет доступа к личному хранилищу.');return;}
    personalSalarySyncBusy=true;
    try{
      if(!confirm('Передать только свои зарплатные агрегаты за '+month+' в НАШ ДОМ? Клиенты, договоры и платежи не передаются.'))return;
      if(!await refreshPersonalSalaryAccess(userId))throw new Error('Нет доступа к личному хранилищу.');
      if(!personalSalaryReady(userId,month))throw new Error('Месяц или учётная запись изменились. Обновите отчёт.');
      const rows=mineRows(),t=totals(rows),status=salaryStatusTotals(rows);
      const snapshot=personalSalaryAggregate(month,contractingSummary(userId).count,t.contract,t.total,status.confirmed,status.preliminary,new Date().toISOString());
      const payload={user_id:userId,month:snapshot.month,signed:snapshot.signed,motivation:snapshot.motivation,
        accrued:snapshot.accrued,confirmed:snapshot.confirmed,preliminary:snapshot.preliminary,
        source:snapshot.source,exported_at:snapshot.exportedAt};
      // Database RLS independently restricts writes to the authenticated workspace owner.
      const response=await sb.from('nash_dom_salary_snapshots').upsert(payload,{onConflict:'user_id,month'}).select('month').single();
      if(response.error||response.data?.month!==snapshot.month)throw new Error('Личный агрегат не сохранён. Проверьте вход и попробуйте ещё раз.');
      alert('Агрегаты переданы за '+snapshot.month+'. В НАШ ДОМ нажмите «Обновить из Sales Board».');
    }catch(error){alert(error.message||'Не удалось передать личный агрегат.');}
    finally{personalSalarySyncBusy=false;}
  }

  async function exportMineExcel(){
    if(!S.standaloneReady){alert('Отчёт ещё не полностью загружен. Обновите страницу.');return;}
    const rows=mineRows(),t=totals(rows),name=profileName(currentUser.id);
    if(typeof XLSX==='undefined'){alert('Библиотека Excel не загрузилась. Обнови страницу и попробуй ещё раз.');return}
    const summary=[['Отчёт по зарплате CampBox'],['Сотрудник',name],['Период',monthName(S.month)],...salarySummaryRows(rows),['Примечание','Статусы начислений взяты из исходных записей. Подтверждённая сумма не означает остаток к выплате.'],[],['Категория','Расчётная сумма, включая предварительные'],['Контракторство',t.contract],['CampBox · 10%',t.campbox],['Доп. продукты',t.products],['Сайты / сопровождение',t.site],['1% руководителю',t.head]];
    const details=[['Дата','Клиент','Дата договора','Направление','Событие','Поступление с НДС','База расчёта','Ставка','Формула','Начислено','Статус'],
      ...rows.map(r=>[r.date,r.client,r.contract_signed||'',r.direction,r.event,r.gross??'',r.base,r.rate,r.formula,r.amount,{paid:'Выплачено',confirmed:'Подтверждено',preliminary:'Предварительно',excluded:'Исключено'}[r.status]||r.status])
    ];
    const wb=XLSX.utils.book_new(),ws1=XLSX.utils.aoa_to_sheet(summary),ws2=XLSX.utils.aoa_to_sheet(details);
    ws1['!cols']=[{wch:64},{wch:28}];ws2['!cols']=[{wch:12},{wch:25},{wch:14},{wch:22},{wch:26},{wch:18},{wch:16},{wch:12},{wch:36},{wch:16},{wch:16}];
    XLSX.utils.book_append_sheet(wb,ws1,'Итог');XLSX.utils.book_append_sheet(wb,ws2,'Начисления');
    XLSX.writeFile(wb,'Зарплата_'+name.replace(/[^\p{L}\p{N}_-]+/gu,'_')+'_'+S.month+'.xlsx');
  }

  function standaloneSummary(userId,rows){
    if(!S.standaloneReady)return '<div class="salary-callout warn">Отдельные продукты не загрузились. Итог зарплаты может быть неполным. Обновите отчёт.</div>';
    const sales=S.standalone.sales.filter(x=>!userId||x.seller_id===userId);
    const total=type=>rows.filter(r=>r.standalone_product_type===type&&!r.standalone_connection_bonus).reduce((a,r)=>a+r.amount,0);
    const bonus=rows.filter(r=>r.standalone_connection_bonus),bonusTotal=bonus.reduce((a,r)=>a+r.amount,0),plan=window.StandaloneProducts.connectionRate(S.productBonusDept,S.month);
    const rateText=plan?money(plan.rate)+' за подключение · командный план '+plan.actual+' / '+plan.target+(plan.finalized?' · закрыто':' · предварительно'):(S.month<'2026-12'?'Премия действует с декабря 2026':'Нет подтверждённого месячного плана команды');
    const body=sales.map(x=>{const p=window.StandaloneProducts.period(x,S.standalone.entries);return '<tr><td>'+esc(x.client_name)+'</td><td>'+esc(window.StandaloneProducts.labels[x.product_type])+'</td><td>'+esc(profileName(x.seller_id))+'</td><td>'+esc(x.deal_ref)+'</td><td>'+dateRu(x.connected_on)+'</td><td>'+dateRu(p.first)+'</td><td>'+dateRu(p.end)+'</td><td>'+money(rows.filter(r=>r.standalone_sale_id===x.id).reduce((t,r)=>t+r.amount,0))+'</td></tr>'}).join('');
    return '<div class="salary-card"><div class="salary-head"><div><h2>Самостоятельные продажи продуктов</h2><p>Не входят в план лагерей и контракторство. 8,05% фактических поступлений за 12 месяцев + разовая премия 500/2 500 ₽ за фактическое подключение. Ставка зависит только от месячного плана отдела. До закрытия месяца премия предварительная; поздний ввод не меняет закрытую премию.</p></div></div><div class="salary-body"><div class="salary-report-preview"><div><span>МУЗ · мотивация</span><b>'+money(total('order_management'))+'</b></div><div><span>Comfort Booking · мотивация</span><b>'+money(total('comfort_booking'))+'</b></div><div><span>Продаж в месяце</span><b>'+sales.filter(x=>x.connected_on.slice(0,7)===S.month).length+'</b></div><div><span>Премия за подключение</span><b>'+money(bonusTotal)+'</b><small>'+esc(rateText)+'</small></div></div>'+(sales.length?'<div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Клиент</th><th>Продукт</th><th>Продавец</th><th>Договор / сделка</th><th>Подключение</th><th>Первая оплата</th><th>До (не включая)</th><th>Мотивация за месяц</th></tr></thead><tbody>'+body+'</tbody></table></div>':'<div class="salary-empty">Отдельных продаж пока нет.</div>')+'</div></div>';
  }

  let standaloneBusy=false;
  function renderStandalone(){
    const box=q('salaryStandalone');if(!box||!manager())return;
    if(!S.standaloneReady){box.innerHTML='<div class="salary-callout warn">Не удалось загрузить самостоятельные продажи. Обновите страницу.</div>';return}
    const sales=S.standalone.sales,entries=S.standalone.entries,types=window.StandaloneProducts.labels;
    const field=(title,html)=>'<div class="salary-field"><label>'+title+'</label>'+html+'</div>';
    const inp=(id,type,extra='')=>'<input id="'+id+'" type="'+type+'" '+extra+'>';
    const choose=(id,opts)=>'<select id="'+id+'">'+opts+'</select>';
    const options=(xs)=>xs.map(([v,t])=>'<option value="'+esc(v)+'">'+esc(t)+'</option>').join('');
    const clientOpts=options([['','Новый клиент (только продукт)'],...S.clients.map(c=>[c.id,c.client_name])]);
    const sellerOpts=options([['','Выберите продавца'],...(typeof profiles!=='undefined'?profiles:[]).filter(p=>p.active!==false&&['employee','manager'].includes(p.role)).map(p=>[p.id,p.full_name||p.email])]);
    const saleOpts=options([['','Выберите продажу'],...sales.map(x=>[x.id,x.client_name+' · '+types[x.product_type]+' · '+x.deal_ref])]);
    box.innerHTML='<div class="salary-card"><div class="salary-head"><div><h2>Добавить самостоятельную продажу</h2><p>Даже если клиент уже в базе, продавец продукта закрепляется отдельно. Новый клиент не создаёт карточку лагеря в КСМ и не входит в план. Фикс 500/2 500 ₽ считается один раз по фактической дате подключения.</p></div></div><div class="salary-body"><div class="salary-form-grid">'+
      field('Клиент из базы',choose('stClient',clientOpts))+field('Название нового клиента',inp('stName','text','maxlength="250"'))+field('Продукт',choose('stType',options(Object.entries(types))))+field('Менеджер-продавец',choose('stSeller',sellerOpts))+field('Номер договора / ID сделки',inp('stDeal','text','maxlength="150"'))+field('Дата фактического подключения',inp('stDate','date','value="'+todayIso()+'"'))+field('&nbsp;','<button id="stCreate" class="btn primary">Добавить продукт</button>')+'</div></div></div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>Счёт или фактическая оплата</h2><p>Здесь вводите только отдельные продукты. Не дублируйте запись в обычных поступлениях. Сумма — расчётная база продукта, как в текущей мотивации; счёт сам по себе не начисляет 8,05%; фикс за подключение считается по дате фактического подключения.</p></div></div><div class="salary-body"><div class="salary-form-grid">'+
      field('Продажа',choose('stSale',saleOpts))+field('Тип записи',choose('stKind',options([['payment','Фактическая оплата'],['invoice','Выставлен счёт']])) )+field('Дата',inp('stEntryDate','date','value="'+todayIso()+'"'))+field('Срок оплаты счёта',inp('stDue','date','disabled'))+field('Сумма, ₽',inp('stAmount','number','min="0.01" step="0.01"'))+field('Номер счёта / ID платежа',inp('stRef','text','maxlength="150"'))+field('Комментарий',inp('stComment','text','maxlength="1000"'))+field('&nbsp;','<button id="stEntryAdd" class="btn primary">Зафиксировать</button>')+'</div></div></div>'+
      standaloneSummary(null,sales.flatMap(x=>[...window.StandaloneProducts.accruals([x],entries,x.seller_id,S.month),...window.StandaloneProducts.connectionBonuses([x],x.seller_id,S.month,S.productBonusDept)]))+
      '<div class="salary-card"><div class="salary-head"><div><h2>Реестр самостоятельных продуктов</h2><p>Счета, оплаты и исправления. Исключённые записи остаются в истории.</p></div>'+monthControl('standMonth')+'</div><div class="salary-body"><div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Дата</th><th>Клиент / продукт</th><th>Событие</th><th>Сумма</th><th>Документ</th><th>Срок</th><th>Статус</th><th></th></tr></thead><tbody>'
      +entries.filter(e=>e.entry_date.slice(0,7)===S.month).sort((a,b)=>b.entry_date.localeCompare(a.entry_date)).map(e=>{const x=sales.find(s=>s.id===e.sale_id);return '<tr><td>'+dateRu(e.entry_date)+'</td><td>'+esc((x?.client_name||'—')+' · '+(types[x?.product_type]||'—'))+'</td><td>'+ (e.kind==='payment'?'Оплата':'Счёт')+'</td><td>'+money(e.amount)+'</td><td>'+esc(e.external_ref)+'</td><td>'+dateRu(e.due_date)+'</td><td>'+statusPill(e.status)+'</td><td>'+(e.status!=='excluded'?'<button class="btn" data-st-exclude="'+esc(e.id)+'">Исключить</button>':'—')+'</td></tr>'}).join('')+'</tbody></table></div></div></div>';
    const val=id=>q(id)?.value||'';
    const busy=async(fn)=>{if(standaloneBusy)return;standaloneBusy=true;try{await fn();await load()}catch(e){alert(e.message||String(e))}finally{standaloneBusy=false}};
    q('stClient').onchange=()=>{q('stName').disabled=!!val('stClient');if(val('stClient'))q('stName').value=''};
    q('stKind').onchange=()=>{q('stDue').disabled=val('stKind')!=='invoice';if(q('stDue').disabled)q('stDue').value=''};
    q('stCreate').onclick=()=>busy(async()=>{
      const c=client(val('stClient')),name=c?.client_name||val('stName').trim(),seller=val('stSeller'),deal=val('stDeal').trim(),date=val('stDate'),type=val('stType');
      if(!name||!seller||!deal||!date||!types[type])throw Error('Заполните клиента, продукт, продавца, номер договора / ID и дату.');
      if(c&&S.products.some(p=>p.client_id===c.id&&p.product_type===type&&p.active)&&!confirm('У клиента уже есть такое направление в обычном договоре. Это действительно другая самостоятельная продажа? Не дублируйте оплату.'))return;
      const {error}=await sb.from('salary_product_sales').insert({client_id:c?.id||null,client_name:name,seller_id:seller,product_type:type,deal_ref:deal,connected_on:date});if(error)throw error;
    });
    q('stEntryAdd').onclick=()=>busy(async()=>{
      const sale=val('stSale'),kind=val('stKind'),date=val('stEntryDate'),due=kind==='invoice'?val('stDue')||null:null,amount=Number(val('stAmount')),ref=val('stRef').trim();
      if(!sale||!date||!Number.isFinite(amount)||amount<=0||!ref)throw Error('Выберите продажу, дату, положительную сумму и уникальный номер платежа или счёта.');
      const {error}=await sb.from('salary_product_sale_entries').insert({sale_id:sale,kind,entry_date:date,due_date:due,amount,external_ref:ref,status:'confirmed',comment:val('stComment').trim()});if(error)throw error;
    });
    box.querySelectorAll('[data-st-exclude]').forEach(b=>b.onclick=()=>{if(confirm('Исключить ошибочную запись из расчётов? Она останется в аудите.'))busy(async()=>{const {error}=await sb.from('salary_product_sale_entries').update({status:'excluded'}).eq('id',b.dataset.stExclude);if(error)throw error})});
    bindMonth('standMonth');
  }
  window.salaryOpenStandalone=function(){if(!manager())return;if(!S.ready)ensureRoot();S.tab='standalone';renderTabs();load()};

  function renderPayments(){
    const box=q('salaryPayments');if(!box||!manager())return;
    const contracts=S.contracts.filter(c=>c.status!=='terminated');
    box.innerHTML=
      '<div class="salary-card"><div class="salary-head"><div><h2>Добавить поступление / событие</h2><p>Привязка к договору. Для сайта вводи сумму без НДС и номер платежа (первый = 1). Запуск сайта — отдельное событие с фиксированной премией.</p></div><span class="salary-pill blue">РУКОВОДИТЕЛЬ</span></div><div class="salary-body">'+
        (contracts.length?
        '<div class="salary-form-grid">'+
          '<div class="salary-field"><label>Дата</label><input id="salPayDate" type="date" value="'+todayIso()+'"></div>'+
          '<div class="salary-field"><label>Клиент / договор</label><select id="salPayContract">'+contractOptions()+'</select></div>'+
          '<div class="salary-field"><label>Направление</label><select id="salPayProduct">'+productOptions()+'</select></div>'+
          '<div class="salary-field"><label>Событие</label><select id="salPayEvent"><option value="payment">Поступление</option><option value="site_live">Выход сайта в ЖР</option></select></div>'+
          '<div class="salary-field"><label>Сумма</label><input id="salPayAmount" type="number" min="0" step="0.01" placeholder="0"></div>'+
          '<div class="salary-field"><label>№ платежа</label><input id="salPayNumber" type="number" min="1" placeholder="1"></div>'+
          '<div class="salary-field"><label>Статус</label><select id="salPayStatus"><option value="confirmed">Подтверждено</option><option value="preliminary">Предварительно</option><option value="paid">Выплачено</option></select></div>'+
          '<div class="salary-field"><label>&nbsp;</label><button class="btn primary" id="salPayAdd">Добавить</button></div>'+
        '</div><div id="salPayPreview" class="salary-callout good" style="margin-top:10px"></div>':
        '<div class="salary-empty">Сначала добавь активный договор в базе клиентов.</div>')+
      '</div></div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>Реестр поступлений</h2><p>Все записи за '+esc(monthName(S.month))+'.</p></div><div class="salary-actions">'+monthControl('salaryPayMonth')+'<button type="button" class="btn" id="salPayTemplate">Скачать шаблон Excel</button><label class="btn">Импорт Excel<input id="salPayImport" type="file" accept=".xlsx,.xls" hidden></label></div></div><div class="salary-body">'+paymentsTable()+'</div></div>';
    bindMonth('salaryPayMonth');
    ['salPayContract','salPayProduct','salPayEvent','salPayAmount','salPayNumber','salPayDate'].forEach(id=>q(id)?.addEventListener('input',paymentPreview));
    q('salPayAdd')?.addEventListener('click',addPayment);q('salPayTemplate')?.addEventListener('click',downloadPaymentsTemplate);q('salPayImport')?.addEventListener('change',e=>{const file=e.target.files?.[0];e.target.value='';importPayments(file)});paymentPreview();
  }

  function paymentPreview(){
    const contractId=q('salPayContract')?.value,type=q('salPayProduct')?.value,event=q('salPayEvent')?.value||'payment',date=q('salPayDate')?.value,amount=Number(q('salPayAmount')?.value||0),num=Number(q('salPayNumber')?.value||0);
    const cnt=contract(contractId),cc=contractClient(cnt),prod=product(contractId,type),cfg=PRODUCTS[type];if(!cnt||!cc||!cfg){if(q('salPayPreview'))q('salPayPreview').textContent='Сначала выбери договор.';return}
    let txt='';
    if(cnt.terminated_date&&date>cnt.terminated_date)txt='Договор расторгнут '+dateRu(cnt.terminated_date)+'. Начисление после расторжения не создаётся.';
    else if(pausedOn(cnt.id,date)){const p=contractPauses(cnt.id).find(x=>{const e=pauseEnd(x);return e&&date>=x.pause_start&&date<=e});txt='На дату платежа договор на паузе до '+dateRu(p?.pause_until)+'. Мотивация не начисляется, а 12-месячный срок заморожен.'}
    else if(event==='site_live'&&type==='site')txt='Выход сайта в ЖР → разовая выплата 4 025 ₽ контрактору '+profileName(cnt.contractor_id)+'.';
    else if(event==='site_live')txt='Для выхода в ЖР выбери направление «Разработка сайта».';
    else if((type==='site'||type==='site_support')&&!num)txt='Укажи номер платежа. Первый счёт = №1 (11%), последующие = 8,05%.';
    else if(type==='maps')txt='Продажа 2ГИС + Яндекс → фикс 6 000 ₽ контрактору '+profileName(cnt.contractor_id)+'.';
    else if(type==='site'||type==='site_support'){const r=num===1?.11:.0805;txt=money(amount)+' × '+(r*100).toLocaleString('ru-RU')+'% = '+money(amount*r)+' контрактору '+profileName(cnt.contractor_id)+'.'}
    else if(cfg.period){
      if(!prod?.first_payment_date)txt='Это первая оплата направления. После сохранения начнётся новый 12-месячный период этого договорного цикла.';
      else {
        const state=commissionState(prod,cnt,date);
        if(state==='active'||state==='retained'){
          if(type==='campbox'){const base=round2(netOfVat(amount)),mot=round2(base*.10);txt='С НДС '+money(amount)+' → без НДС '+money(base)+' → 10% = '+money(mot)+' контрактору '+profileName(cnt.contractor_id)+' · '+(state==='retained'?'успешное удержание до '+dateRu(retentionEnd(retentionAt(cnt.id,date,cnt.contractor_id))):monthIndexActive(prod,cnt,date)+' месяц из 12')+'.'}
          else txt=money(amount)+' × '+(cfg.rate*100).toLocaleString('ru-RU')+'% = '+money(amount*cfg.rate)+' контрактору '+profileName(cnt.contractor_id)+' · '+(state==='retained'?'успешное удержание до '+dateRu(retentionEnd(retentionAt(cnt.id,date,cnt.contractor_id))):monthIndexActive(prod,cnt,date)+' месяц из 12')+'.';
        }else if(state==='expired'&&type==='campbox'){const base=round2(netOfVat(amount)),mot=round2(base*.01);txt='12 месяцев с учётом пауз завершены → без НДС '+money(base)+' → 1% = '+money(mot)+' руководителю продаж.'}
        else if(state==='paused')txt='На эту дату мотивационный период заморожен из-за паузы.';
        else txt='По этому направлению мотивация менеджеру уже не начисляется.';
      }
    }
    q('salPayPreview').innerHTML='<b>Предпросмотр:</b> '+esc(txt);
  }

  function paymentsTable(){
    if(!S.payments.length)return '<div class="salary-empty">За выбранный месяц поступлений нет.</div>';
    return '<div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Дата</th><th>Клиент</th><th>Договор</th><th>Направление</th><th>Событие</th><th>Сумма</th><th>№</th><th>Контрактор</th><th>Статус</th><th></th></tr></thead><tbody>'+
      S.payments.map(p=>{const cnt=contract(p.contract_id),cc=contractClient(cnt);return '<tr><td>'+dateRu(p.payment_date)+'</td><td>'+esc(cc?.client_name||'—')+'</td><td>'+dateRu(cnt?.signed_date)+'</td><td>'+esc(PRODUCTS[p.product_type]?.short||p.product_type)+'</td><td>'+esc(p.event_type==='site_live'?'Выход в ЖР':'Поступление')+'</td><td>'+money(p.amount)+'</td><td>'+(p.payment_number||'—')+'</td><td>'+esc(profileName(cnt?.contractor_id))+'</td><td>'+statusPill(p.status)+'</td><td><button class="btn danger" data-sal-del-payment="'+esc(p.id)+'">Удалить</button></td></tr>'}).join('')+
      '</tbody></table></div>';
  }

  async function addPayment(){
    const contractId=q('salPayContract')?.value,type=q('salPayProduct')?.value,event=q('salPayEvent')?.value,date=q('salPayDate')?.value,amount=Number(q('salPayAmount')?.value||0),num=Number(q('salPayNumber')?.value||0)||null,status=q('salPayStatus')?.value||'confirmed';
    const cnt=contract(contractId),cc=contractClient(cnt);
    if(!cnt||!cc||!type||!date){alert('Заполни дату, договор и направление.');return}
    if(cnt.status==='terminated'){alert('Нельзя добавить новое поступление в расторгнутый договор. Создай новый договорный цикл.');return}
    if(event==='payment'&&amount<=0){alert('Для поступления сумма должна быть больше 0.');return}
    if(event==='site_live'&&type!=='site'){alert('Выход сайта в ЖР доступен только для разработки сайта.');return}
    if(event==='payment'&&(type==='site'||type==='site_support')&&!num){alert('Укажи номер платежа: 1 для первого счёта, 2 и далее для последующих.');return}
    // События сайта проверяем по всей истории договора, а не только за выбранный месяц.
    if(type==='site'&&(event==='site_live'||(event==='payment'&&num===1))){
      const {data:prior,error:checkError}=await sb.from('salary_payments').select('event_type,payment_number,status').eq('contract_id',contractId).eq('product_type','site').neq('status','excluded');
      if(checkError){alert('Не удалось проверить историю сайта: '+checkError.message);return}
      const already=(prior||[]).some(p=>event==='site_live'?p.event_type==='site_live':p.event_type==='payment'&&Number(p.payment_number||1)===1);
      if(already){alert(event==='site_live'?'Запуск сайта уже зафиксирован в этом договоре. Повторная премия не начисляется.':'Первый оплаченный счёт за сайт уже зафиксирован. Повторные счета указывай с №2.');return}
    }
    const duplicate=S.payments.some(p=>p.contract_id===contractId&&p.product_type===type&&p.payment_date===date&&p.event_type===event&&Number(p.amount)===amount&&Number(p.payment_number||0)===Number(num||0));
    if(duplicate&&!confirm('Похожая запись уже есть в этом договоре. Всё равно добавить?'))return;

    let prod=product(contractId,type);
    if(!prod){
      const ins=await sb.from('salary_client_products').insert({client_id:cc.id,contract_id:contractId,product_type:type,first_payment_date:event==='payment'?date:null,active:true}).select('*').single();
      if(ins.error){alert(ins.error.message);return}prod=ins.data;S.products.push(prod);
    }
    const row={payment_date:date,client_id:cc.id,contract_id:contractId,product_type:type,event_type:event,amount:event==='site_live'?0:amount,payment_number:event==='site_live'?null:num,status,created_by:currentUser.id,updated_at:new Date().toISOString()};
    const {error}=await sb.from('salary_payments').insert(row);if(error){alert(error.message);return}
    if(event==='payment'&&!prod.first_payment_date)await sb.from('salary_client_products').update({first_payment_date:date,updated_at:new Date().toISOString()}).eq('id',prod.id);
    await load();
  }

  document.addEventListener('click',async e=>{
    const del=e.target.closest('[data-sal-del-payment]')?.dataset.salDelPayment;
    if(del){if(manager()&&confirm('Удалить поступление? История удаления сохранится в аудите.')){const {error}=await sb.from('salary_payments').delete().eq('id',del);if(error)alert(error.message);else load()}return}

    const pause=e.target.closest('[data-contract-pause]')?.dataset.contractPause;
    if(pause){await pauseContract(pause);return}
    const resume=e.target.closest('[data-contract-resume]')?.dataset.contractResume;
    if(resume){await resumeContract(resume);return}
    const edit=e.target.closest('[data-contract-edit-pause]')?.dataset.contractEditPause;
    if(edit){await editPause(edit);return}
    const terminate=e.target.closest('[data-contract-terminate]')?.dataset.contractTerminate;
    if(terminate){await terminateContract(terminate);return}
    const renew=e.target.closest('[data-contract-renew]')?.dataset.contractRenew;
    if(renew){await renewContract(renew);return}
    const retain=e.target.closest('[data-contract-retention]')?.dataset.contractRetention;
    if(retain){openRetentionForContract(retain);return}
    const view=e.target.closest('[data-client-view]')?.dataset.clientView;
    if(view){S.clientView=view;renderClients();return}
  });

  function filteredClientContracts(list){
    const term=(S.clientQuery||'').trim().toLocaleLowerCase('ru');
    if(!term)return list;
    return list.filter(c=>{
      const cc=contractClient(c);
      return [cc?.client_name||'',profileName(c.contractor_id),c.signed_date||'']
        .some(value=>String(value).toLocaleLowerCase('ru').includes(term));
    });
  }

  function updateClientSearch(){
    const status={active:'active',paused:'paused',archive:'terminated'}[S.clientView]||'active';
    const matches=filteredClientContracts(S.contracts.filter(c=>c.status===status));
    if(q('salClientSearchResults'))q('salClientSearchResults').innerHTML=contractTable(matches);
    if(q('salClientMatches'))q('salClientMatches').textContent='Найдено: '+matches.length;
  }

  function openRetentionForContract(contractId){
    if(!manager())return;
    S.tab='retention';renderTabs();
    const selector=q('retContract');if(selector&&Array.from(selector.options).some(o=>o.value===contractId))selector.value=contractId;
    q('retReason')?.focus();
  }
  function renderRetention(){
    const box=q('salaryRetention');if(!box||!manager())return;
    if(!S.retentionReady){box.innerHTML='<div class="salary-card"><div class="salary-body"><h2>Удержание пока не подключено</h2><p>Требуется отдельная миграция salary_retention_v1_migration.sql. Остальные разделы зарплаты продолжают работать.</p><small>'+esc(S.retentionError)+'</small></div></div>';return}
    const active=S.contracts.filter(c=>c.status==='active');
    const opened=S.retentions.filter(r=>r.status==='in_progress'),successful=S.retentions.filter(r=>r.status==='successful');
    const current=successful.filter(r=>retentionEnd(r)>todayIso());
    const rowName=r=>esc(contractClient(contract(r.contract_id))?.client_name||'Лагерь не найден');
    const label=r=>r.status==='in_progress'?'В работе':r.status==='successful'?'Удержан':'Не удержан';
    box.innerHTML=
      '<div class="salary-card"><div class="salary-head"><div><h2>Удержание лагерей</h2><p>Успех даёт исходному контрактору право на переменную мотивацию за платежи в течение 6 календарных месяцев с даты удержания, если обычный 12-месячный срок уже завершён. Новый договор или фикс за контрактинг не создаются.</p></div></div>'+
      '<div class="salary-body"><div class="salary-kpis">'+
      '<div class="salary-kpi"><span>В удержании</span><b>'+opened.length+'</b></div>'+
      '<div class="salary-kpi good"><span>Успешных удержаний</span><b>'+successful.length+'</b></div>'+
      '<div class="salary-kpi good"><span>Активных 6-месячных окон</span><b>'+current.length+'</b></div></div>'+
      (active.length?'<div class="salary-form-grid" style="margin-top:12px"><div class="salary-field"><label>Лагерь / действующий договор</label><select id="retContract">'+active.map(c=>'<option value="'+esc(c.id)+'">'+esc(contractClient(c)?.client_name||'—')+' · '+esc(profileName(c.contractor_id))+'</option>').join('')+'</select></div>'+
      '<div class="salary-field"><label>Дата начала удержания</label><input id="retOpened" type="date" value="'+todayIso()+'"></div>'+
      '<div class="salary-field"><label>Причина риска</label><input id="retReason" placeholder="Например: отказ продлевать работу"></div>'+
      '<div class="salary-field"><label>&nbsp;</label><button class="btn primary" id="retAdd" type="button">+ Взять в удержание</button></div></div>':'<div class="salary-empty">Нет активных договоров.</div>')+
      '</div></div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>Реестр удержаний</h2><p>Успех фиксируется руководителем с датой и сохраняется в истории изменений. Окна от разных случаев не суммируются дважды.</p></div></div>'+
      '<div class="salary-body">'+(S.retentions.length?'<div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Лагерь</th><th>Ответственный</th><th>Начало</th><th>Статус</th><th>Дата результата</th><th>Мотивация до</th><th>Причина</th><th>Действие</th></tr></thead><tbody>'+
      S.retentions.map(r=>{const c=contract(r.contract_id);return '<tr><td>'+rowName(r)+'</td><td>'+esc(profileName(c?.contractor_id))+'</td><td>'+dateRu(r.opened_at)+'</td><td>'+label(r)+'</td><td>'+dateRu(r.resolved_at)+'</td><td>'+(r.status==='successful'?dateRu(retentionEnd(r)):'—')+'</td><td>'+esc(r.reason||'—')+'</td><td>'+(r.status==='in_progress'?'<button class="btn good" type="button" data-ret-success="'+esc(r.id)+'">Удержан</button> <button class="btn" type="button" data-ret-fail="'+esc(r.id)+'">Не удержан</button>':'<span class="salary-pill '+(r.status==='successful'?'good':'warn')+'">Завершено</span>')+'</td></tr>'}).join('')+
      '</tbody></table></div>':'<div class="salary-empty">Случаев удержания пока нет.</div>')+'</div></div>';
    q('retAdd')?.addEventListener('click',addRetention);
    box.querySelectorAll('[data-ret-success]').forEach(b=>b.addEventListener('click',()=>resolveRetention(b.dataset.retSuccess,true)));
    box.querySelectorAll('[data-ret-fail]').forEach(b=>b.addEventListener('click',()=>resolveRetention(b.dataset.retFail,false)));
  }
  async function addRetention(){
    if(!manager()||!S.retentionReady)return;
    const contractId=q('retContract')?.value,opened=q('retOpened')?.value,reason=q('retReason')?.value.trim(),cnt=contract(contractId);
    if(!cnt||cnt.status!=='active'||!opened||!reason){alert('Выбери активный договор, дату и причину риска.');return}
    if(S.retentions.some(r=>r.contract_id===contractId&&r.status==='in_progress')){alert('Этот лагерь уже находится в удержании.');return}
    const {error}=await sb.from('salary_retentions').insert({contract_id:contractId,status:'in_progress',opened_at:opened,reason,created_by:currentUser.id});
    if(error)alert('Не удалось создать удержание: '+error.message);else await load();
  }
  async function resolveRetention(id,success){
    if(!manager()||!S.retentionReady)return;
    const r=S.retentions.find(x=>x.id===id),cnt=contract(r?.contract_id);
    if(!r||r.status!=='in_progress'||!cnt)return;
    if(success&&cnt.status!=='active'){alert('Для успешного удержания договор должен быть активным.');return}
    const done=prompt('Дата '+(success?'успешного удержания':'неуспешного завершения')+' (ГГГГ-ММ-ДД):',todayIso());
    if(!done)return;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(done)||Number.isNaN(Date.parse(done))||done<r.opened_at||done>todayIso()){alert('Укажи корректную дату не раньше начала удержания и не позже сегодняшней.');return}
    if(success){
      const nextEnd=addMonthsClampedIso(done,6);
      const overlaps=S.retentions.some(x=>x.id!==r.id&&x.contract_id===r.contract_id&&x.status==='successful'&&x.resolved_at&&done<retentionEnd(x)&&x.resolved_at<nextEnd);
      if(overlaps){alert('На эту дату уже действует 6-месячное окно удержания. Повторное начисление не создаём.');return}
    }
    if(!confirm(success?'Подтвердить успешное удержание и период мотивации на 6 месяцев с '+dateRu(done)+'? Это может изменить расчёт прошлых месяцев.':'Закрыть удержание как неуспешное?'))return;
    const payload={status:success?'successful':'unsuccessful',resolved_at:done,retained_by:success?cnt.contractor_id:null,updated_at:new Date().toISOString()};
    const {error}=await sb.from('salary_retentions').update(payload).eq('id',id).eq('status','in_progress');
    if(error)alert('Не удалось сохранить результат: '+error.message);else await load();
  }

  function renderClients(){
    const box=q('salaryClients');if(!box||!manager())return;
    const active=S.contracts.filter(c=>c.status==='active'),paused=S.contracts.filter(c=>c.status==='paused'),archived=S.contracts.filter(c=>c.status==='terminated');
    const counts={active:active.length,paused:paused.length,archive:archived.length};
    const pendingClients=S.clients.filter(c=>c.active&&!S.contracts.some(x=>x.client_id===c.id&&x.status!=='terminated'));
    box.innerHTML=
      '<div class="salary-grid2">'+
        '<div class="salary-card"><div class="salary-head"><div><h2>Новый клиент / договор</h2><p>Новый клиент создаёт первый договорный цикл. Повторный клиент восстанавливается из архива.</p></div></div><div class="salary-body"><div class="salary-form-grid">'+
          '<div class="salary-field"><label>Клиент</label><input id="salClientName" placeholder="Название лагеря"></div>'+
          '<div class="salary-field"><label>Контрактор</label><select id="salClientContractor">'+employeeOptions(currentUser.id)+'</select></div>'+
          '<div class="salary-field"><label>Дата подписания</label><input id="salClientSigned" type="date"></div>'+
          '<div class="salary-field"><label>&nbsp;</label><button class="btn primary" id="salClientAdd">Создать</button></div>'+
        '</div></div></div>'+
        '<div class="salary-card"><div class="salary-head"><div><h2>Направление договора</h2><p>Первая оплата относится только к выбранному договорному циклу.</p></div></div><div class="salary-body">'+
          (S.contracts.filter(c=>c.status!=='terminated').length?'<div class="salary-form-grid"><div class="salary-field"><label>Клиент / договор</label><select id="salProdContract">'+contractOptions()+'</select></div><div class="salary-field"><label>Направление</label><select id="salProdType">'+productOptions()+'</select></div><div class="salary-field"><label>Первая оплата</label><input id="salProdFirst" type="date"></div><div class="salary-field"><label>&nbsp;</label><button class="btn primary" id="salProdAdd">Добавить направление</button></div></div>':'<div class="salary-empty">Нет активных договоров.</div>')+
        '</div></div>'+
      '</div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>Клиенты без оформленного договора</h2><p>Общая база Sales и КСМ. Здесь могут быть лагеря, добавленные КСМ: подписание ещё не подтверждено. Начисления только после отдельного оформления.</p></div><span class="salary-pill blue">'+pendingClients.length+' ждут</span></div><div class="salary-body">'+
        (pendingClients.length?'<div class="salary-contract-list">'+pendingClients.map(c=>'<div class="salary-contract-card"><div class="salary-contract-top"><div><h3>'+esc(c.client_name)+'</h3><small>'+(c.signed_date?'Дата подписания '+dateRu(c.signed_date):'Договор ещё не подтверждён')+'</small></div><button class="btn" data-sal-use-client="'+esc(c.id)+'">Оформить договор</button></div></div>').join('')+'</div>':'<div class="salary-empty">Нет клиентов в ожидании оформления.</div>')+
      '</div></div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>База клиентов и договоров</h2><p>Расторгнутые договоры не удаляются: они уходят в архив.</p></div><label class="btn">Импорт Excel<input id="salClientImport" type="file" accept=".xlsx,.xls" hidden></label></div><div class="salary-body">'+
        '<div class="salary-subtabs"><button class="'+(S.clientView==='active'?'active':'')+'" data-client-view="active">Активные · '+counts.active+'</button><button class="'+(S.clientView==='paused'?'active':'')+'" data-client-view="paused">На паузе · '+counts.paused+'</button><button class="'+(S.clientView==='archive'?'active':'')+'" data-client-view="archive">Архив · '+counts.archive+'</button></div>'+
        '<div class="salary-client-search"><div class="salary-field"><label for="salClientSearch">Поиск по лагерю, менеджеру или дате договора</label><input id="salClientSearch" type="search" placeholder="Начни вводить название лагеря" value="'+esc(S.clientQuery)+'" autocomplete="off" aria-controls="salClientSearchResults"></div><span class="salary-client-search-count" id="salClientMatches"></span><button class="btn" id="salClientClear" type="button">Сбросить</button></div>'+
        '<div id="salClientSearchResults">'+contractTable(filteredClientContracts(S.clientView==='active'?active:S.clientView==='paused'?paused:archived))+'</div>'+
      '</div></div>';
    box.querySelectorAll('[data-sal-use-client]').forEach(btn=>btn.addEventListener('click',()=>{
      const cc=client(btn.dataset.salUseClient);if(!cc)return;
      const name=q('salClientName'),date=q('salClientSigned'),ctr=q('salClientContractor');
      if(name)name.value=cc.client_name;
      if(date)date.value=cc.signed_date||'';
      if(ctr&&cc.contractor_id)ctr.value=cc.contractor_id;
      name?.focus();
    }));
    q('salClientAdd')?.addEventListener('click',addClient);q('salProdAdd')?.addEventListener('click',addProduct);q('salClientImport')?.addEventListener('change',e=>importClients(e.target.files?.[0]));
    q('salClientSearch')?.addEventListener('input',e=>{S.clientQuery=e.target.value;updateClientSearch()});
    q('salClientClear')?.addEventListener('click',()=>{S.clientQuery='';const input=q('salClientSearch');if(input){input.value='';input.focus()}updateClientSearch()});
    updateClientSearch();
  }

  function contractTable(list){
    if(!list.length)return '<div class="salary-empty">'+(S.clientQuery?.trim()?'По запросу ничего не найдено.':'В этом разделе пока нет договоров.')+'</div>';
    return '<div class="salary-contract-list">'+list.map(c=>{
      const cc=contractClient(c),ps=contractProducts(c.id),op=openPause(c.id);
      const period=ps.filter(p=>p.first_payment_date&&PRODUCTS[p.product_type]?.period).map(p=>{
        const activeR=retentionCurrent(c.id,todayIso()),end=activeR?retentionEnd(activeR):commissionEnd(p.first_payment_date,c.id);
        return '<div><span class="salary-pill blue">'+esc(PRODUCTS[p.product_type]?.short||p.product_type)+'</span> старт '+dateRu(p.first_payment_date)+' → до '+dateRu(end)+(c.status==='paused'?' · <b>заморожено</b>':'')+'</div>';
      }).join('')||'<span style="color:#8293af">12-месячные направления ещё не запущены</span>';
      let actions='';
      if(c.status==='active')actions='<button class="btn primary" data-contract-retention="'+c.id+'">🛟 Поставить на удержание</button><button class="btn" data-contract-pause="'+c.id+'">Поставить на паузу</button><button class="btn danger" data-contract-terminate="'+c.id+'">Расторгнуть</button>';
      if(c.status==='paused')actions='<button class="btn good" data-contract-resume="'+c.id+'">Возобновить</button><button class="btn" data-contract-edit-pause="'+c.id+'">Изменить паузу</button><button class="btn danger" data-contract-terminate="'+c.id+'">Расторгнуть</button>';
      if(c.status==='terminated')actions='<button class="btn primary" data-contract-renew="'+c.id+'">↻ Новый договор</button>';
      return '<article class="salary-contract-card '+c.status+'"><div class="salary-contract-top"><div><h3>'+esc(cc?.client_name||'Без названия')+'</h3><small>Договор от '+dateRu(c.signed_date)+' · контрактор '+esc(profileName(c.contractor_id))+'</small></div>'+contractPill(c)+'</div>'+
        (op?'<div class="salary-pause-banner"><b>Пауза:</b> '+dateRu(op.pause_start)+' → '+dateRu(op.pause_until)+(op.reason?' · '+esc(op.reason):'')+'</div>':'')+
        (c.status==='terminated'?'<div class="salary-pause-banner terminated"><b>Расторгнут:</b> '+dateRu(c.terminated_date)+(c.termination_reason?' · '+esc(c.termination_reason):'')+'</div>':'')+
        '<div class="salary-contract-periods">'+period+'</div><div class="salary-contract-actions">'+actions+'</div></article>';
    }).join('')+'</div>';
  }

  async function addClient(){
    const name=q('salClientName')?.value.trim(),contractor=q('salClientContractor')?.value,signed=q('salClientSigned')?.value||null;
    if(!name||!contractor||!signed){alert('Укажи клиента, контрактора и дату подписания.');return}
    const norm=v=>String(v||'').toLocaleLowerCase('ru').replace(/[^\p{L}\p{N}]/gu,'');
    const matches=S.clients.filter(c=>norm(c.client_name)===norm(name));
    if(matches.length>1){alert('Несколько клиентов с похожим названием: нужна ручная сверка.');return}
    const same=matches[0]||null;
    if(same&&S.contracts.some(c=>c.client_id===same.id&&c.status!=='terminated')){
      alert('У лагеря уже есть действующий договорный цикл.');return;
    }
    let clientId=same?.id;
    if(!clientId){
      const ins=await sb.from('salary_clients').insert({client_name:name,contractor_id:contractor,signed_date:signed,active:true,created_by:currentUser.id,updated_at:new Date().toISOString()}).select('*').single();
      if(ins.error){alert(ins.error.message);return}
      clientId=ins.data.id;
    }
    // Отметка Sales создаёт только клиентскую запись; зарплатный договор создаётся здесь.
    const ci=await sb.from('salary_contracts').insert({client_id:clientId,contractor_id:contractor,signed_date:signed,status:'active',created_by:currentUser.id,updated_at:new Date().toISOString()});
    if(ci.error){alert('Ошибка создания договора: '+ci.error.message);return}
    if(same){
      const {error}=await sb.from('salary_clients').update({active:true,contractor_id:contractor,signed_date:signed,updated_at:new Date().toISOString()}).eq('id',clientId);
      if(error)alert('Договор создан, но карточка клиента не обновилась: '+error.message);
    }
    await load();
  }

  async function addProduct(){
    const contractId=q('salProdContract')?.value,type=q('salProdType')?.value,first=q('salProdFirst')?.value||null,cnt=contract(contractId),cc=contractClient(cnt);
    if(!cnt||!cc||!type){alert('Выбери договор и направление.');return}
    const {error}=await sb.from('salary_client_products').upsert({client_id:cc.id,contract_id:contractId,product_type:type,first_payment_date:first,active:true,updated_at:new Date().toISOString()},{onConflict:'contract_id,product_type'});
    if(error)alert(error.message);else load();
  }

  async function pauseContract(id){
    const c=contract(id);if(!c||c.status!=='active')return;
    const start=prompt('Дата начала паузы (ГГГГ-ММ-ДД):',todayIso());if(!start)return;
    const until=prompt('Пауза ДО какой даты? (ГГГГ-ММ-ДД):',addMonthsIso(start,1));if(!until)return;
    if(until<start){alert('Дата окончания паузы не может быть раньше начала.');return}
    const reason=prompt('Причина паузы / комментарий:','')||'';
    const ins=await sb.from('salary_contract_pauses').insert({contract_id:id,pause_start:start,pause_until:until,reason,created_by:currentUser.id,updated_at:new Date().toISOString()});
    if(ins.error){alert(ins.error.message);return}
    const up=await sb.from('salary_contracts').update({status:'paused',updated_at:new Date().toISOString()}).eq('id',id);
    if(up.error)alert(up.error.message);else load();
  }

  async function editPause(id){
    const p=openPause(id);if(!p){alert('Активная пауза не найдена.');return}
    const until=prompt('Пауза ДО какой даты? (ГГГГ-ММ-ДД):',p.pause_until);if(!until)return;
    if(until<p.pause_start){alert('Дата окончания паузы не может быть раньше начала.');return}
    const reason=prompt('Причина / комментарий:',p.reason||'')??p.reason;
    const {error}=await sb.from('salary_contract_pauses').update({pause_until:until,reason,updated_at:new Date().toISOString()}).eq('id',p.id);
    if(error)alert(error.message);else load();
  }

  async function resumeContract(id){
    const c=contract(id),p=openPause(id);if(!c||!p)return;
    const resume=prompt('Дата фактического возобновления (ГГГГ-ММ-ДД):',addDaysIso(p.pause_until,1));if(!resume)return;
    if(resume<p.pause_start){alert('Дата возобновления не может быть раньше начала паузы.');return}
    const up1=await sb.from('salary_contract_pauses').update({resumed_at:resume,updated_at:new Date().toISOString()}).eq('id',p.id);
    if(up1.error){alert(up1.error.message);return}
    const up2=await sb.from('salary_contracts').update({status:'active',updated_at:new Date().toISOString()}).eq('id',id);
    if(up2.error)alert(up2.error.message);else load();
  }

  async function terminateContract(id){
    const c=contract(id),cc=contractClient(c);if(!c||!cc)return;
    const date=prompt('Дата расторжения (ГГГГ-ММ-ДД):',todayIso());if(!date)return;
    if(c.signed_date&&date<c.signed_date){alert('Дата расторжения не может быть раньше подписания.');return}
    const reason=prompt('Причина расторжения / комментарий:','')||'';
    if(!confirm('Расторгнуть договор '+cc.client_name+'? Он уйдёт в архив, история сохранится.'))return;
    const p=openPause(id);if(p&&!p.resumed_at){
      const resume=date>p.pause_start?date:p.pause_start;
      await sb.from('salary_contract_pauses').update({resumed_at:resume,updated_at:new Date().toISOString()}).eq('id',p.id);
    }
    const up=await sb.from('salary_contracts').update({status:'terminated',terminated_date:date,termination_reason:reason,updated_at:new Date().toISOString()}).eq('id',id);
    if(up.error){alert(up.error.message);return}
    const other=S.contracts.some(x=>x.client_id===cc.id&&x.id!==id&&x.status!=='terminated');
    if(!other)await sb.from('salary_clients').update({active:false,updated_at:new Date().toISOString()}).eq('id',cc.id);
    S.clientView='archive';await load();
  }

  async function renewContract(oldId){
    const old=contract(oldId),cc=contractClient(old);if(!old||!cc)return;
    const signed=prompt('Дата подписания НОВОГО договора (ГГГГ-ММ-ДД):',todayIso());if(!signed)return;
    const people=(profiles||[]).filter(p=>p.active!==false);
    const list=people.map((p,i)=>(i+1)+'. '+(p.full_name||p.email)).join('\n');
    const choice=prompt('Кто новый контрактор?\n'+list,'1');if(!choice)return;
    const idx=Number(choice)-1,person=people[idx];
    if(!person){alert('Не удалось определить сотрудника. Введи номер из списка.');return}
    const ins=await sb.from('salary_contracts').insert({client_id:cc.id,contractor_id:person.id,signed_date:signed,status:'active',created_by:currentUser.id,updated_at:new Date().toISOString()}).select('*').single();
    if(ins.error){alert(ins.error.message);return}
    const newId=ins.data.id;
    const oldTypes=[...new Set(contractProducts(oldId).map(p=>p.product_type))];
    for(const type of oldTypes){
      await sb.from('salary_client_products').insert({client_id:cc.id,contract_id:newId,product_type:type,first_payment_date:null,active:true});
    }
    await sb.from('salary_clients').update({active:true,contractor_id:person.id,signed_date:signed,updated_at:new Date().toISOString()}).eq('id',cc.id);
    S.clientView='active';alert('Новый договор создан. История старого договора сохранена в архиве. Первые оплаты направлений сброшены и начнут новый 12-месячный период.');await load();
  }

  async function loadExecutiveSummary(){
    const el=q('salaryExecutiveSummary');if(!el||!manager())return;
    const month=S.month+'-01';
    const {data,error}=await sb.rpc('campbox_executive_summary',{p_month:month});
    if(!el.isConnected)return;
    if(error||!data){el.textContent='Межкомандная сводка недоступна: '+(error?.message||'Нет доступа или данных');return;}
    const tiles=[
      ['Подписано договоров',data.signed_contracts,'Договоры с фактической датой в месяце'],
      ['Запущено лагерей',data.launched_camps,'Уникальные лагеря со статусом «Запущена» и датой в месяце'],
      ['Подтверждённых платежей',data.confirmed_payment_count,'Зарегистрированные подтверждённые поступления'],
      ['Сумма подтверждённых поступлений',money(Number(data.confirmed_payment_amount||0)),'По данным зарплатного модуля'],
      ['Задач внедрения в работе',data.open_onboarding_tasks,'Все открытые задачи, независимо от месяца'],
      ['Лагерей без назначенного КСМ',data.csm_clients_at_risk,'Организационный риск, не оценка здоровья клиента']
    ];
    el.innerHTML='<div class="salary-card"><div class="salary-head"><div><h2>CampBox · единая управленческая сводка</h2><p>Подписание ≠ запуск ≠ подтверждённое поступление. Все показатели независимы.</p></div><button class="btn" type="button" id="salaryExecRefresh">Обновить</button></div><div class="salary-body"><div class="salary-kpis">'+
      tiles.map(([label,value,note])=>'<div class="salary-kpi"><span>'+esc(label)+'</span><b>'+esc(String(value??0))+'</b><small>'+esc(note)+'</small></div>').join('')+
      '</div></div></div>';
    q('salaryExecRefresh')?.addEventListener('click',loadExecutiveSummary);
  }

  async function loadQualityDashboard(){
    const el=q('salaryQualityDashboard');if(!el||!manager())return;
    const results=await Promise.all([
      sb.rpc('campbox_quality_counts'),
      sb.from('salary_contracts').select('id,client_id,contract_number,signed_date,status').eq('status','active'),
      sb.from('salary_clients').select('id,client_name'),
      sb.from('csm_camps').select('id,name,contract_number,responsible_id,active').eq('active',true),
      sb.from('sales_handoff_statuses').select('contract_key,state,reason').eq('state','conflict')
    ]);
    if(!el.isConnected)return;
    const bad=results.find(x=>x.error);
    if(bad){el.textContent='Диагностика недоступна: '+bad.error.message;return}
    const d=results[0].data||{},contracts=results[1].data||[],clients=results[2].data||[],camps=results[3].data||[],handoffs=results[4].data||[];
    const names=new Map(clients.map(c=>[c.id,c.client_name]));
    const problems=[
      ...contracts.filter(c=>!String(c.contract_number||'').trim()).map(c=>({kind:'Договор без номера',name:names.get(c.client_id)||c.client_id,detail:c.signed_date||'Дата не указана'})),
      ...camps.filter(c=>!String(c.contract_number||'').trim()).map(c=>({kind:'КСМ без номера договора',name:c.name,detail:'Заполнить в карточке КСМ'})),
      ...camps.filter(c=>!c.responsible_id).map(c=>({kind:'КСМ не назначен',name:c.name,detail:'Назначить ответственного'})),
      ...handoffs.map(c=>({kind:'Конфликт передачи',name:c.contract_key,detail:c.reason||'Требуется сверка'}))
    ];
    const fields=[['Договоры без номера',d.missing_contract_numbers],['КСМ без номера',d.missing_csm_numbers],['КСМ не назначен',d.unassigned_csm],['Конфликты передачи',d.handoff_conflicts],['Переданы, но нет зарплатного договора',d.handoff_without_salary],['В зарплате, но не в КСМ',d.salary_without_csm],['Не совпали даты подписания',d.signed_date_disagreements],['Возможные дубли клиентов',d.duplicate_client_name_groups],['Дубли номера внутри лагеря',d.duplicate_contract_number_groups],['Нет задачи подключения',d.onboarding_tasks_missing]];
    el.innerHTML='<div class="salary-card"><div class="salary-head"><div><h2>Контроль данных Sales ↔ КСМ</h2><p>Список отклонений; без автоматического удаления и объединения клиентов. Одинаковый номер у разных лагерей разрешён.</p></div><button class="btn" type="button" id="salaryQualityRefresh">Перепроверить</button></div><div class="salary-body"><div class="salary-kpis">'+
      fields.map(([name,n])=>'<div class="salary-kpi"><span>'+esc(name)+'</span><b>'+Number(n||0)+'</b></div>').join('')+'</div>'+
      '<p>Номеров, общих для нескольких лагерей: '+Number(d.shared_contract_number_groups||0)+'. Это не ошибка.</p><details><summary>Показать проблемные карточки ('+problems.length+')</summary><div class="salary-table-wrap"><table class="salary-table"><thead><tr><th>Проблема</th><th>Лагерь / договор</th><th>Следующее действие</th></tr></thead><tbody>'+
      problems.slice(0,500).map(p=>'<tr><td>'+esc(p.kind)+'</td><td>'+esc(p.name)+'</td><td>'+esc(p.detail)+'</td></tr>').join('')+
      '</tbody></table></div></details></div></div>';
    q('salaryQualityRefresh')?.addEventListener('click',loadQualityDashboard);
  }

  function renderTeam(){
    const box=q('salaryTeam');if(!box||!manager())return;
    const active=(typeof profiles!=='undefined'?profiles:[]).filter(p=>p.active!==false),rows=active.map(p=>({p,rows:salaryFor(p.id)}));
    const all=rows.reduce((a,x)=>a+totals(x.rows).total,0),contractSum=rows.reduce((a,x)=>a+totals(x.rows).contract,0),comm=rows.reduce((a,x)=>a+totals(x.rows).campbox,0),head=rows.reduce((a,x)=>a+totals(x.rows).head,0);
    box.innerHTML='<div id="salaryExecutiveSummary">Загрузка межкомандной сводки…</div>'+ '<div id="salaryQualityDashboard">Загрузка контроля данных…</div>'+ '<div class="salary-card"><div class="salary-head"><div><h2>Команда · '+esc(monthName(S.month))+'</h2><p>ФОТ и расчёты с учётом пауз и повторных договоров.</p></div>'+monthControl('salaryTeamMonth')+'</div><div class="salary-body">'+
      '<div class="salary-kpis"><div class="salary-kpi good"><span>Подтверждённые начисления команды</span><b>'+money(rows.reduce((n,x)=>n+salaryStatusTotals(x.rows).confirmed,0))+'</b><small>Всего расчётных, включая предварительные: '+money(all)+'</small></div><div class="salary-kpi"><span>Контракторство</span><b>'+money(contractSum)+'</b></div><div class="salary-kpi good"><span>CampBox</span><b>'+money(comm)+'</b></div><div class="salary-kpi"><span>Сотрудников</span><b>'+rows.length+'</b></div><div class="salary-kpi warn"><span>1% руководителю</span><b>'+money(head)+'</b></div></div>'+
      '<div class="salary-card"><div class="salary-head"><div><h2>Контрактинг по сотрудникам</h2><p>Количество договоров и фиксированное начисление по каждому менеджеру.</p></div></div><div class="salary-body"><div class="salary-team-cards">'+rows.map(x=>{const k=contractingSummary(x.p.id);return '<div class="salary-person"><h3>'+esc(x.p.full_name||x.p.email||'Сотрудник')+'</h3><div class="sum">'+k.count+' договоров · '+money(k.total)+'</div><small>Ставка '+money(k.rate)+'</small>'+k.items.map(z=>'<div class="salary-breakdown"><div><span>'+esc(z.name)+'</span><b>'+money(z.amount)+'</b></div></div>').join('')+'</div>'}).join('')+'</div></div></div>'+ 
      '<div class="salary-team-cards">'+rows.map(x=>{const t=totals(x.rows);return '<div class="salary-person"><h3>'+esc(x.p.full_name||x.p.email||'Сотрудник')+'</h3><div class="sum">'+money(salaryStatusTotals(x.rows).confirmed)+'</div><small>Подтверждённые начисления</small><p>Всего расчётных, включая предварительные: '+money(t.total)+'</p><small>'+x.rows.length+' начислений · ниже расчётные суммы по направлениям</small><div class="salary-breakdown"><div><span>Контракторство</span><b>'+money(t.contract)+'</b></div><div><span>CampBox</span><b>'+money(t.campbox)+'</b></div><div><span>Остальное</span><b>'+money(t.products+t.site+t.head)+'</b></div></div></div>'}).join('')+'</div>'+
    '</div></div>';box.insertAdjacentHTML('beforeend',standaloneSummary(null,rows.flatMap(x=>x.rows)));bindMonth('salaryTeamMonth');loadQualityDashboard();loadExecutiveSummary();
  }

  function rule(name,desc,formula,badge){return '<div class="salary-rule"><div><b>'+esc(name)+'</b><small>'+esc(desc)+'</small></div><code>'+esc(formula)+'</code><span class="salary-pill blue">'+esc(badge)+'</span></div>'}

  function renderRules(){
    const box=q('salaryRules');if(!box||!manager())return;const head=S.config?.sales_head_id||'',vat=vatRate();
    box.innerHTML='<div class="salary-card"><div class="salary-head"><div><h2>Настройки мотивации</h2><p>Договорные циклы, паузы, успешное удержание и получатель 1%.</p></div></div><div class="salary-body">'+
      '<div class="salary-form-grid" style="margin-bottom:10px"><div class="salary-field"><label>Руководитель продаж · получатель 1%</label><select id="salaryHeadSelect"><option value="">Не выбран</option>'+employeeOptions(head)+'</select></div><div class="salary-field"><label>НДС CampBox, %</label><input id="salaryVatRate" type="number" min="0" max="99.99" step="0.01" value="'+vat+'"></div><div class="salary-field"><label>&nbsp;</label><button class="btn primary" id="salaryHeadSave">Сохранить настройки</button></div></div>'+
      '<div class="salary-rule-list">'+
        rule('Контракторство','Разово за каждый новый подписанный договорный цикл. Повторное подключение после расторжения — новый фикс.','<80% = 0 ₽ · 80–99,99% = 2 000 ₽ · 100–103% = 5 000 ₽ · >103% = 7 000 ₽','1 раз / договор')+
        rule('Пауза договора','12-месячный период не идёт во время паузы. Дата «пауза до» обязательна.','конец периода + длительность паузы','заморозка срока')+
        rule('Расторжение','Договорный цикл переносится в архив. Платежи и начисления не удаляются.','новый договор = новый цикл','архив')+
        rule('2ГИС + Яндекс','Стоимость продукта 15 000 ₽.','15 000 × 40% = 6 000 ₽','40%')+
        rule('CampBox / комиссия','Сумма вводится с НДС. 10% считается от суммы без НДС. 12 месяцев продлеваются на паузы.','(платёж / (1 + НДС)) × 10%','12 мес. + паузы')+
        rule('Order Management','8,05% от оплаты, 12 месяцев продлеваются на паузы.','платёж × 8,05%','12 мес. + паузы')+
        rule('Comfort Booking','8,05% от оплаты, 12 месяцев продлеваются на паузы.','платёж × 8,05%','12 мес. + паузы')+
        rule('Самостоятельное подключение МУЗ / Comfort Booking','Разовая премия продавцу по фактической дате подключения. Личный план не влияет на ставку. По лагерям правила прежние.','команда < 100% минимума: 500 ₽ · ≥ 100%: 2 500 ₽','1 раз / продукт')+
        rule('Оплата первого счёта за сайт','11% от суммы первого оплаченного счёта за разработку сайта без НДС.','платёж №1 × 11%','1 раз / договор')+
        rule('Запуск сайта в живой режим','После публикации работающего сайта. Независимо от платежа.','фикс 4 025 ₽','1 раз / договор')+
        rule('Последующие платежи за сайт','Действующая ставка на платежи со второго.','платёж №2+ × 8,05%','по платежам')+
        rule('Сопровождение сайта','Первый и последующие платежи.','№1 = 11% · №2+ = 8,05%','по платежам')+
        rule('Удержание','При подтверждённом успехе менеджер получает переменную мотивацию за платежи в течение 6 календарных месяцев с даты успешного удержания. Если обычный период ещё действует, ставки не удваиваются.','дата успеха → 6 мес. · без нового фикс-бонуса','6 месяцев')+
        rule('Руководитель продаж','1% CampBox начинается после стандартного срока и всех действующих окон удержания.','(платёж без НДС) × 1%','после срока')+
      '</div></div></div>';
    q('salaryHeadSave')?.addEventListener('click',saveConfig);
  }

  async function saveConfig(){
    const id=q('salaryHeadSelect')?.value||null,vat=Number(q('salaryVatRate')?.value);
    if(!Number.isFinite(vat)||vat<0||vat>=100){alert('Укажи корректный НДС от 0 до 99,99%.');return}
    const {error}=await sb.from('salary_config').upsert({id:1,sales_head_id:id,vat_rate:vat,updated_by:currentUser.id,updated_at:new Date().toISOString()},{onConflict:'id'});
    if(error)alert(error.message);else load();
  }

  function renderHistory(){
    const box=q('salaryHistory');if(!box||!manager())return;
    box.innerHTML='<div class="salary-card"><div class="salary-head"><div><h2>История изменений</h2><p>Договоры, паузы, расторжения, удержания, платежи и настройки сохраняются в аудите.</p></div></div><div class="salary-body"><div class="salary-timeline">'+
      (S.audit.length?S.audit.map(a=>'<div class="salary-event"><time>'+new Date(a.created_at).toLocaleString('ru-RU')+'</time><div><b>'+esc(a.entity_type)+' · '+esc(a.action)+'</b><small>'+esc(a.entity_id||'')+'</small></div><span class="salary-pill blue">'+esc(profileName(a.actor_id))+'</span></div>').join(''):'<div class="salary-empty">История пока пустая.</div>')+
      '</div></div></div>';
  }

  async function importClients(file){
    if(!file||typeof XLSX==='undefined')return;
    try{
      const wb=XLSX.read(await file.arrayBuffer(),{type:'array'}),ws=wb.Sheets[wb.SheetNames[0]],rows=XLSX.utils.sheet_to_json(ws,{defval:''});if(!rows.length){alert('Файл пустой.');return}
      let addedClients=0,addedContracts=0;
      for(const r of rows){
        const name=String(r['Клиент']||r['client']||'').trim();if(!name)continue;
        const contractorName=String(r['Контрактор']||r['contractor']||'').trim().toLowerCase();
        const prof=(profiles||[]).find(p=>String(p.full_name||p.email||'').trim().toLowerCase()===contractorName);if(!prof)continue;
        const signed=excelDate(r['Дата подписания']||r['signed_date']);
        let cc=S.clients.find(x=>x.client_name.trim().toLowerCase()===name.toLowerCase());
        if(!cc){
          const ins=await sb.from('salary_clients').insert({client_name:name,contractor_id:prof.id,signed_date:signed,active:true,created_by:currentUser.id}).select('*').single();
          if(ins.error)continue;cc=ins.data;S.clients.push(cc);addedClients++;
        }
        let cnt=S.contracts.find(c=>c.client_id===cc.id&&((signed&&c.signed_date===signed)||(!signed&&c.status!=='terminated')));
        if(!cnt){
          const ci=await sb.from('salary_contracts').insert({client_id:cc.id,contractor_id:prof.id,signed_date:signed,status:'active',created_by:currentUser.id}).select('*').single();
          if(ci.error)continue;cnt=ci.data;S.contracts.push(cnt);addedContracts++;
        }
        const type=parseProduct(String(r['Направление']||r['product']||''));
        if(type)await sb.from('salary_client_products').upsert({client_id:cc.id,contract_id:cnt.id,product_type:type,first_payment_date:excelDate(r['Первая оплата']||r['first_payment_date']),active:true},{onConflict:'contract_id,product_type'});
      }
      alert('Импорт завершён. Новых клиентов: '+addedClients+'. Новых договоров: '+addedContracts+'.');load();
    }catch(e){alert('Ошибка импорта: '+e.message)}
  }

  function downloadPaymentsTemplate(){
    if(!manager())return;
    if(typeof XLSX==='undefined'){alert('Библиотека Excel не загрузилась. Обнови страницу.');return}
    const wb=XLSX.utils.book_new();
    const sheet=(name,rows,widths)=>{
      const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=widths.map(w=>({wch:w}));
      XLSX.utils.book_append_sheet(wb,ws,name);
    };
    sheet('Поступления',[['Дата','Клиент','Дата договора','Номер договора','Направление','Событие','Сумма','Номер оплаты']],[15,35,18,24,36,25,16,16]);
    sheet('Договоры',[['Клиент','Дата договора','Номер договора','Статус'],...S.contracts.map(c=>[contractClient(c)?.client_name||'',dateRu(c.signed_date)==='—'?'':dateRu(c.signed_date),String(c.contract_number||''),c.status==='terminated'?'Расторгнут':'Действующий / на паузе'])],[35,18,24,28]);
    sheet('Инструкция',[
      ['Поле','Как заполнить'],
      ['Дата','Фактическая дата поступления (ДД.ММ.ГГГГ).'],
      ['Клиент','Скопируйте точное название из листа Договоры.'],
      ['Дата договора / Номер договора','Скопируйте данные из листа Договоры. Если несколько договоров — обязательно уточните нужный. Номер храните как текст.'],
      ['Направление','Используйте одно из значений ниже.'],
      ...Object.values(PRODUCTS).map(p=>['Направление',p.label]),
      ['Событие','Поступление или Выход сайта в ЖР (только разработка сайта).'],
      ['Сумма','Число больше нуля. CampBox — с НДС; разработка и сопровождение сайта — без НДС. Для запуска сайта — 0.'],
      ['Номер оплаты','Для разработки и сопровождения сайта обязателен: 1 — первый счёт, 2 и далее — последующие. Для других направлений можно оставить пустым.'],
      ['Статус','Импортированные записи получают статус Подтверждено.'],
      ['Импорт','Заполняйте только первый лист. Перед сохранением система проверит строки и попросит подтверждение. Совпадающие записи пропускаются.']
    ],[28,105]);
    XLSX.writeFile(wb,'CampBox_Шаблон_поступлений_'+S.month+'.xlsx');
  }

  function paymentImportDate(v){
    const d=excelDate(v);if(!d)return null;
    const t=new Date(d+'T00:00:00Z');return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===d?d:null;
  }

  function paymentImportKey(p){
    return JSON.stringify([p.contract_id,p.product_type,p.payment_date,p.event_type,Number(p.amount),Number(p.payment_number||0)]);
  }

  let paymentsImportBusy=false;
  async function importPayments(file){
    if(!file||!manager()||paymentsImportBusy)return;
    if(typeof XLSX==='undefined'){alert('Библиотека Excel не загрузилась. Обнови страницу.');return}
    paymentsImportBusy=true;
    try{
      const wb=XLSX.read(await file.arrayBuffer(),{type:'array'}),ws=wb.Sheets[wb.SheetNames[0]],rows=XLSX.utils.sheet_to_json(ws,{defval:''});
      if(!rows.length){alert('Файл пустой. Заполни первый лист шаблона.');return}
      const planned=[],issues=[],seen=new Set(),siteOnce=new Set(),history=new Map();
      for(const [i,r] of rows.entries()){
        const line=(r.__rowNum__??i+1)+1, fail=msg=>issues.push('Строка '+line+': '+msg);
        const name=String(r['Клиент']||r['client']||'').trim();
        if(!name){fail('не указан клиент');continue}
        const clients=S.clients.filter(x=>x.client_name.trim().toLowerCase()===name.toLowerCase());
        if(clients.length!==1){fail('клиент не найден или неоднозначен: '+name);continue}
        const cc=clients[0],rawSigned=r['Дата договора']||r['Дата подписания']||r['contract_date'],signed=paymentImportDate(rawSigned);
        const number=String(r['Номер договора']||r['contract_number']||'').trim().toLowerCase();
        if(rawSigned&&!signed){fail('некорректная дата договора');continue}
        const matches=S.contracts.filter(c=>c.client_id===cc.id&&(signed?c.signed_date===signed:true)&&(number?String(c.contract_number||'').trim().toLowerCase()===number:true)&&((signed||number)?true:c.status!=='terminated'));
        if(matches.length!==1){fail('договор не найден или неоднозначен: '+name);continue}
        const cnt=matches[0],type=parseProduct(String(r['Направление']||r['product']||'')),date=paymentImportDate(r['Дата']||r['payment_date']);
        if(!type||!date){fail('некорректная дата или направление');continue}
        if((cnt.signed_date&&date<cnt.signed_date)||(cnt.terminated_date&&date>cnt.terminated_date)||(cnt.status==='terminated'&&!cnt.terminated_date)){fail('дата вне периода договора');continue}
        const rawEvent=String(r['Событие']||'').trim().toLowerCase();
        const event=rawEvent.includes('жр')||rawEvent==='site_live'?'site_live':'payment';
        if(rawEvent&&!['поступление','payment','site_live'].includes(rawEvent)&&!rawEvent.includes('жр')){fail('неизвестное событие');continue}
        const rawAmount=r['Сумма']||r['amount']||0;
        const amount=event==='site_live'?0:Number(String(rawAmount).replace(/\s/g,'').replace(',','.'));
        const rawNum=r['Номер оплаты']||r['payment_number']||'',num=event==='site_live'||rawNum===''?null:Number(rawNum);
        if(event==='site_live'&&type!=='site'){fail('запуск возможен только для разработки сайта');continue}
        if(event==='payment'&&(!Number.isFinite(amount)||amount<=0)){fail('сумма должна быть больше нуля');continue}
        if((num!==null&&(!Number.isInteger(num)||num<1))||(event==='payment'&&(type==='site'||type==='site_support')&&!num)){fail('некорректный номер оплаты');continue}
        if(!history.has(cnt.id)){
          const existing=[];
          for(let offset=0;;offset+=500){
            const result=await sb.from('salary_payments').select('id,contract_id,product_type,payment_date,event_type,amount,payment_number,status').eq('contract_id',cnt.id).order('id').range(offset,offset+499);
            if(result.error)throw Error('Не удалось проверить историю платежей: '+result.error.message);
            const batch=result.data||[];existing.push(...batch);if(batch.length<500)break;
          }
          history.set(cnt.id,existing);
        }
        const row={payment_date:date,client_id:cc.id,contract_id:cnt.id,product_type:type,event_type:event,amount:round2(amount),payment_number:num,status:'confirmed',created_by:currentUser.id};
        if(event==='payment'&&row.amount<=0){fail('сумма после округления должна быть больше нуля');continue}
        const key=paymentImportKey(row),prior=history.get(cnt.id).filter(p=>p.status!=='excluded');
        if(seen.has(key)||prior.some(p=>paymentImportKey(p)===key)){fail('совпадающее поступление уже есть');continue}
        if(type==='site'&&(event==='site_live'||num===1)){
          const onceKey=cnt.id+':'+event;
          if(siteOnce.has(onceKey)||prior.some(p=>p.product_type==='site'&&(event==='site_live'?p.event_type==='site_live':p.event_type==='payment'&&Number(p.payment_number||1)===1))){fail('запуск сайта или первый счёт уже учтён');continue}
          siteOnce.add(onceKey);
        }
        seen.add(key);planned.push({row,cc,cnt,line});
      }
      const details=issues.slice(0,12).join('\n')+(issues.length>12?'\n… и ещё '+(issues.length-12):'');
      if(!planned.length){alert('Нет поступлений для загрузки.\n'+details);return}
      if(!confirm('Готово к загрузке: '+planned.length+'\nБудет пропущено: '+issues.length+'\n'+details+'\n\nПодтвердить импорт?'))return;
      let added=0,failed=[];
      planned.sort((a,b)=>a.row.payment_date.localeCompare(b.row.payment_date));
      for(const {row,cc,cnt,line} of planned){
        const type=row.product_type,event=row.event_type,date=row.payment_date;
        let prod=product(cnt.id,type);
        if(!prod){
          const pi=await sb.from('salary_client_products').insert({client_id:cc.id,contract_id:cnt.id,product_type:type,first_payment_date:event==='payment'?date:null,active:true}).select('*').single();
          if(pi.error){failed.push('Строка '+line+': '+pi.error.message);continue}
          prod=pi.data;S.products.push(prod);
        }
        const ins=await sb.from('salary_payments').insert(row);
        if(ins.error){failed.push('Строка '+line+': '+ins.error.message);continue}
        added++;
        if(!prod.first_payment_date&&event==='payment'){
          const updated=await sb.from('salary_client_products').update({first_payment_date:date}).eq('id',prod.id);
          if(updated.error)failed.push('Строка '+line+': платёж сохранён, но не обновлена дата первой оплаты');
          else prod.first_payment_date=date;
        }
      }
      alert('Импортировано поступлений: '+added+'. Пропущено при проверке: '+issues.length+'. Ошибок сохранения: '+failed.length+(failed.length?'\n'+failed.slice(0,10).join('\n'):''));
      load();
    }catch(e){alert('Ошибка импорта: '+e.message)}
    finally{paymentsImportBusy=false}
  }

  function parseProduct(v){
    const s=String(v||'').toLowerCase();
    if(s.includes('order')||s.includes('управлен')||s==='om')return 'order_management';
    if(s.includes('comfort')||s.includes('комфорт'))return 'comfort_booking';
    if(s.includes('2гис')||s.includes('яндекс')||s.includes('карт'))return 'maps';
    if(s.includes('сопровожд'))return 'site_support';
    if(s.includes('сайт'))return 'site';
    if(s.includes('campbox')||s.includes('комисс'))return 'campbox';
    return null;
  }

  function excelDate(v){
    if(!v)return null;
    if(typeof v==='number'&&typeof XLSX!=='undefined'){const d=XLSX.SSF.parse_date_code(v);if(d)return [d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-')}
    const s=String(v).trim();if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
    const m=s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);return m?[m[3],m[2].padStart(2,'0'),m[1].padStart(2,'0')].join('-'):null;
  }

  function init(){if(!ensureRoot())return;load()}
  window.salaryRefresh=function(){if(!S.ready)ensureRoot();const wanted=isoMonth(typeof selectedMonth!=='undefined'?selectedMonth:S.month);if(!S.month)S.month=wanted;applyRoles();if(screen()?.classList.contains('active'))load()};
  window.salaryOpen=function(){if(!S.ready)ensureRoot();load()};

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(init,0));else setTimeout(init,0);
})();
