(function(){
'use strict';
const $=id=>document.getElementById(id);
const e=(tag,t,cl)=>{const a=document.createElement(tag);if(t!==undefined)a.textContent=t;if(cl)a.className=cl;return a};
const b=(t,fn)=>{const a=e('button',t,'btn');a.type='button';a.onclick=fn;return a};
const n=v=>Number(v)||0, rub=v=>(n(v)/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
const labels={campbox:'CampBox',site:'Сайт',comfort_booking:'Комфорт Букинг',order_management:'МУЗ',maps:'ДР / карты',acquiring:'Эквайринг',site_support:'Поддержка сайта'};
const stages=[['calls','Звонки'],['booked','Назначено встреч'],['meetings','Проведено встреч'],['offers','КП'],['follow','Повторные контакты'],['requisites','Получено реквизитов'],['connected','Подписано / зачтено']];
const statuses={unknown:'Не проверено',not_offered:'Не предложен',offered:'Предложен',connecting:'Подключается',connected:'Подключён',disconnected:'Отключён'};
const tabs=[['overview','Пульт руководителя'],['clients','Клиентская база'],['products','Продукты'],['report','Отчёты'],['analytics','Аналитика'],['summary','Итоги'],['funnel','Воронка']];
const today=()=>new Date(Date.now()+3*3600000).toISOString().slice(0,10);
const active=()=>currentProfile?.active&&currentProfile.role==='marketer'&&!!currentUser?.id;
const table=(heads,rows)=>{const wrap=e('div',undefined,'market-scroll'),t=e('table'),h=e('thead'),tr=e('tr'),body=e('tbody');heads.forEach(k=>tr.append(e('th',k)));h.append(tr);t.append(h);rows.forEach(row=>{const r=e('tr');row.forEach(v=>{const cell=e('td');if(v instanceof Node)cell.append(v);else cell.textContent=v??'—';r.append(cell)});body.append(r)});t.append(body);wrap.append(t);if(!rows.length)wrap.append(e('p','Нет записей по выбранным условиям'));return wrap};
const cards=items=>{const box=e('div',undefined,'market-grid');items.forEach(([k,v])=>{const x=e('div',undefined,'market-kpi');x.append(e('span',k),e('strong',v));box.append(x)});return box};
const link=(v)=>{if(!v)return '—';try{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password)return '—';const a=e('a','Открыть');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a}catch{return '—'}};
const sum=(rows,k)=>rows.reduce((s,r)=>s+n(r[k]),0);
function model(d,month){
 const date=c=>c.credited_date||c.signed_date||'',signed=d.contracts.filter(c=>c.status!=='terminated'&&date(c).slice(0,7)===month&&date(c)<=d.cutoff),actual=signed.length;
 const target=d.months.find(x=>x.month===month+'-01')?.target_plan??null,year=Number(month.slice(0,4)),annual=d.plans.find(x=>x.year===year&&x.month_no===0)?.value??null,goal=d.plans.find(x=>x.year===year&&x.month_no===Number(month.slice(5)))?.value??target;
 const yearActual=d.contracts.filter(c=>c.status!=='terminated'&&date(c).slice(0,4)===String(year)&&date(c)<=today()).length;
 const metrics=stages.map(([k,label])=>({k,label,plan:k==='requisites'?null:sum(d.daily,k+'_plan'),fact:k==='connected'?actual:sum(d.daily,k+'_fact')}));
 const members=d.members.filter(x=>d.daily.some(r=>r.user_id===x.id)||signed.some(c=>c.contractor_id===x.id)).map(x=>{const rows=d.daily.filter(r=>r.user_id===x.id);return [x.full_name||'Сотрудник',...stages.map(([k])=>k==='connected'?signed.filter(c=>c.contractor_id===x.id).length:sum(rows,k+'_fact'))]});
 const matrix=window.SalesV4Core.productMatrix(d.clients,d.contracts,d.products,d.overrides);
 const extra=window.StandaloneProducts.financeModel(d.clients,d.contracts,d.standaloneSales||[],d.standaloneEntries||[]);
 const finance=window.SalesV4Core.financeSnapshot({clients:extra.clients,contracts:extra.contracts,charges:[...d.charges,...extra.charges],payments:[...d.payments,...extra.payments],openingBalances:d.openingBalances,asOf:d.cutoff,period:month});
 return {actual,target,goal,annual,yearActual,metrics,members,matrix,finance,signed,financeContracts:extra.contracts};
}
let generation=0, controller=null;
window.CampBoxMarketing={model};
window.campboxMarketingClose=()=>{generation++;controller=null;const root=$('marketingApp');if(root)root.replaceChildren()};
window.campboxMarketingOpen=async function(){
 if(!active())return;
 if(!window.SalesV4Core&&document.readyState==='loading')await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
 if(!active()||!window.SalesV4Core)return;
 const root=$('marketingApp'),owner=currentUser.id,token=++generation;
 let month=today().slice(0,7),tab='overview',data=null,m=null,requestNo=0;
 let directionYear=Number(today().slice(0,4)),directionAggregate=null,directionRequest=0;
 const valid=()=>active()&&currentUser.id===owner&&token===generation;
 root.replaceChildren();
 const header=e('div',undefined,'market-top');const title=e('div');title.append(e('h1','CampBox Sales'),e('p',(currentProfile.full_name||'Маркетолог')+' · Маркетолог · только просмотр'));header.append(title,b('Выйти',()=>logout()));
 const nav=e('nav',undefined,'market-nav'),control=e('div',undefined,'market-controls'),period=e('input');period.type='month';period.value=month;period.max=month;period.setAttribute('aria-label','Месяц отчёта');
 const status=e('span','Загрузка…');status.setAttribute('role','status');control.append(e('label','Месяц отчёта'),period,b('Обновить',()=>load()),status);
 const body=e('section',undefined,'market-content card pad');root.append(header,nav,control,body);
 const btns=new Map(tabs.map(([id,label])=>{let x=b(label,()=>{tab=id;render()});nav.append(x);return [id,x]}));
 const name=id=>data.clients.find(c=>c.id===id)?.client_name||'Неизвестный лагерь',cn=id=>m.financeContracts.find(c=>c.id===id)?.contract_number||'Без номера';
 const percent=(fact,plan)=>plan>0?Math.round(fact/plan*100)+'%':'—';
 function heading(t){body.append(e('h2',t))}
 function filters(draw,opts){const wrap=e('div',undefined,'market-controls'),search=e('input');search.type='search';search.placeholder='Поиск по лагерю';wrap.append(search);let select=e('select');for(const [v,t] of opts){const o=e('option',t);o.value=v;select.append(o)}wrap.append(select);const list=e('div');body.append(wrap,list);const go=()=>{list.replaceChildren();draw(list,search.value.trim().toLocaleLowerCase('ru'),select.value)};search.oninput=select.onchange=go;go()}
 function renderDirectionMarketing(){
    const slot=e('section',undefined,'market-direction-plans');
    slot.append(e('h3','Отдельные планы продаж · только просмотр'));
    const control=e('div',undefined,'market-controls'),picker=e('select');picker.setAttribute('aria-label','Год отдельных планов');
    const cy=Number(today().slice(0,4));for(let y=cy+2;y>=cy-3;y--){const o=e('option',String(y));o.value=String(y);picker.append(o)}picker.value=String(directionYear);
    const result=e('div');control.append(e('label','Год отдельных планов'),picker);slot.append(control,result);body.append(slot);
    picker.onchange=()=>{directionYear=Number(picker.value);drawDirectionMarketing(result)};
    drawDirectionMarketing(result);
 }
 async function drawDirectionMarketing(result){
   const year=directionYear,req=++directionRequest;
   result.replaceChildren(e('p','Загрузка планов…'));
   try{
     if(!directionAggregate||directionAggregate.year!==year){
       const res=await sb.rpc('sales_v4_direction_marketing_snapshot',{p_year:year});
       if(!valid()||req!==directionRequest||!result.isConnected)return;if(res.error)throw res.error;
       if(res.data?.year!==year||!Array.isArray(res.data.plans)||!Array.isArray(res.data.facts))throw Error('Неожиданный формат отчёта');
       directionAggregate=res.data;
     }
     if(!valid()||req!==directionRequest||!result.isConnected)return;
     const val=(rows,direction,m)=>{const v=rows.find(x=>x.direction===direction&&x.year===year&&x.month_no===m)?.value;return Number.isSafeInteger(v)&&v>=0?v:null};
     const months=['Год','Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
     result.replaceChildren(table(['Период','Сайты · план','Сайты · факт','Выполнено','Comfort Booking · план','Comfort Booking · факт','Выполнено'],months.map((label,m)=>{
       const sp=val(directionAggregate.plans,'site',m),sf=val(directionAggregate.facts,'site',m),cp=val(directionAggregate.plans,'comfort_booking',m),cf=val(directionAggregate.facts,'comfort_booking',m);
       return [label,sp??'Не задан',sf??'—',sf===null?'—':percent(sf,sp),cp??'Не задан',cf??'—',cf===null?'—':percent(cf,cp)];
     })),e('p','Сайты: количество по подписанным договорам. Comfort Booking: самостоятельные подключения. Отдельно от лагерей.'));
   }catch(error){if(valid()&&req===directionRequest&&result.isConnected)result.replaceChildren(e('p','Не удалось получить отдельные планы: '+(error.message||String(error))),b('Повторить',()=>drawDirectionMarketing(result)))}
 }
 function render(){
  if(!valid())return;btns.forEach((v,k)=>v.setAttribute('aria-pressed',String(k===tab)));body.replaceChildren();
  if(!data||!m){body.append(e('p','Загрузка данных…'));return}
  const t=m.finance.total;
  if(tab==='overview'){
   heading('Пульт руководителя');
   body.append(cards([['План года',m.annual??'Не задан'],['Факт года',m.yearActual],['Цель месяца',m.goal??'Не задана'],['Факт месяца',m.actual],['Выполнение цели',percent(m.actual,m.goal)],['Активные лагеря',m.matrix.filter(c=>c.active).length],['Выручка за месяц',rub(t.periodReceived)],['Получено всего',rub(t.received)],['Расчётная дебиторка',rub(t.debt)],['Просрочка',rub(t.overdue)]]));
   renderDirectionMarketing();
    body.append(e('p','Финансы: фактические поступления по дате оплаты; задолженность рассчитана по существующим правилам. Данные на '+data.cutoff+'.'),e('h3','Должники'),table(['Лагерь','Начислено всего','Получено всего','Долг','Просрочено'],m.finance.clients.filter(r=>r.debt>0).sort((a,b)=>b.debt-a.debt).map(r=>[r.client_name,rub(r.charged),rub(r.received),rub(r.debt),rub(r.overdue)])),e('h3','Поступления по продуктам'),table(['Продукт','За месяц','За всё время','Остаток'],Object.entries(m.finance.products).map(([k,v])=>[labels[k]||k,rub(v.periodReceived),rub(v.received),rub(v.debt)]))); 
   body.append(e('h3','Детализация дебиторки'),table(['Лагерь','Договор','Период','Продукт','Начислено / остаток сверки','Осталось'],m.finance.clients.flatMap(r=>[...r.chargeRows,...r.openingRows].filter(c=>c.remaining>0).map(c=>[r.client_name,cn(c.contract_id),c.month||c.as_of,labels[c.product_type]||c.product_type,rub(c.cents),rub(c.remaining)]))),e('h3','Фактические оплаты за месяц'),table(['Лагерь','Договор','Дата','Продукт','Сумма'],m.finance.clients.flatMap(r=>r.paymentRows.filter(p=>p.payment_date.slice(0,7)===month).map(p=>[r.client_name,cn(p.contract_id),p.payment_date,labels[p.product_type]||p.product_type,rub(p.cents)]))));
  }else if(tab==='clients'){
   heading('Клиентская база');filters((box,q,f)=>{const rows=m.matrix.filter(c=>c.client_name.toLocaleLowerCase('ru').includes(q)&&(f==='all'||f==='active'&&c.active||f==='debt'&&m.finance.clients.find(r=>r.client_id===c.client_id)?.debt>0));box.append(table(['Лагерь','Статус','Договоры','Продукты','Битрикс CampBox','Битрикс TravelLine','Получено','Долг'],rows.map(c=>{const crm=data.crm.find(x=>x.client_id===c.client_id)||{},fin=m.finance.clients.find(r=>r.client_id===c.client_id);return [c.client_name,c.active?'Активен':'Неактивен',data.contracts.filter(x=>x.client_id===c.client_id).map(x=>x.contract_number||'Без номера').join(', ')||'—',Object.keys(c.products).filter(k=>c.products[k]==='connected').map(k=>labels[k]).join(', ')||'—',link(crm.bitrix_campbox),link(crm.bitrix_travelline),rub(fin?.received),rub(fin?.debt)]})))},[['all','Все клиенты'],['active','Активные'],['debt','С задолженностью']]);
  }else if(tab==='products'){
   heading('Продукты');filters((box,q,f)=>{const cols=f==='all'?Object.keys(labels):[f];box.append(cards(cols.map(k=>[labels[k],m.matrix.filter(c=>c.active&&c.products[k]==='connected').length+' подключено'])),table(['Лагерь',...cols.map(k=>labels[k])],m.matrix.filter(c=>c.client_name.toLocaleLowerCase('ru').includes(q)).map(c=>[c.client_name,...cols.map(k=>k==='acquiring'?(c.products.comfort_booking==='connected'?'Comfort Booking':data.overrides.find(x=>x.client_id===c.client_id&&x.product_type===k)?.provider_name||'Не указан'):statuses[c.products[k]]||'Не проверено')])))},[['all','Все продукты'],...Object.entries(labels)]);
  }else if(tab==='report'||tab==='analytics'||tab==='funnel'){
   heading(tab==='report'?'Отчёты по продажам':tab==='analytics'?'Аналитика команды':'Воронка продаж');
   body.append(cards([['Цель месяца',m.goal??'—'],['Зачтено договоров',m.actual],['Выполнение',percent(m.actual,m.goal)],['Осталось',m.goal==null?'—':Math.max(0,m.goal-m.actual)]]));
   const metrics=m.metrics.map(x=>[x.label,x.plan??'—',x.fact,percent(x.fact,x.plan)]);
   body.append(table(['Этап','План','Факт','Выполнение'],metrics));
   if(tab==='funnel'){
    const chain=m.metrics.filter(x=>['calls','booked','meetings','offers','connected'].includes(x.k));
    body.append(e('h3','Соотношение этапов'),table(['Переход','Факт из','Факт в','Соотношение'],chain.slice(1).map((x,i)=>[chain[i].label+' → '+x.label,chain[i].fact,x.fact,percent(x.fact,chain[i].fact)])),e('p','Соотношение фактических объёмов за период, не конверсия одной когорты.'));
   }
   if(tab==='analytics'){
    const dates=Array.from(new Set(data.daily.map(r=>r.report_date).concat(m.signed.map(c=>c.credited_date||c.signed_date)))).sort();
    body.append(e('h3','Динамика по дням'),table(['Дата',...stages.map(x=>x[1])],dates.map(d=>[d,...stages.map(([k])=>k==='connected'?m.signed.filter(c=>(c.credited_date||c.signed_date)===d).length:sum(data.daily.filter(r=>r.report_date===d),k+'_fact'))])));
   }
   body.append(e('h3','Результаты по менеджерам'),table(['Менеджер',...stages.map(x=>x[1])],m.members));
   if(tab==='report')body.append(b('Скачать Excel',()=>{if(!window.XLSX)return alert('Excel-модуль не загрузился');const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Показатель','План','Факт','Выполнение'],...metrics]),'Продажи');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Менеджер',...stages.map(x=>x[1])],...m.members]),'Команда');XLSX.writeFile(wb,'CampBox_Маркетинг_'+month+'.xlsx')}));
  }else{
   heading('Итоги');body.append(e('h3','Итоги дня'),table(['Дата','Сводка','Результат','Блокеры','План на завтра'],data.summaries.slice().sort((a,b)=>b.report_date.localeCompare(a.report_date)).map(r=>[r.report_date,r.day_summary||'—',r.result_text||'—',r.blockers_text||'—',r.tomorrow_text||'—'])),e('h3','Контрольные точки'),table(['Дата','План','Факт','Комментарий'],data.checkpoints.map(r=>[r.checkpoint_date,r.plan,r.fact,r.comment||'—'])));
  }
 }
 async function load(){
  const req=++requestNo;directionRequest++;directionAggregate=null;month=period.value;if(!month||month>today().slice(0,7)){period.value=today().slice(0,7);month=period.value}status.textContent='Загрузка…';data=null;m=null;render();
  try{const res=await sb.rpc('sales_marketing_snapshot',{p_month:month+'-01'});if(!valid()||req!==requestNo)return;if(res.error)throw res.error;data=res.data;m=model(data,month);status.textContent='Данные на '+data.cutoff;render()}catch(error){if(valid()&&req===requestNo){body.replaceChildren(e('p','Не удалось получить данные: '+(error.message||String(error))),b('Повторить',load));status.textContent='Ошибка загрузки'}}
 }
 period.onchange=load;await load();
};
})();