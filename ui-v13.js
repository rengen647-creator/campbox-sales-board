
(function(){
  var V={built:false,view:'today',managerId:null,managerOpen:false,stage:'call_book',analytics:'activity',moreOpen:false,analyticsLegacy:false};

  function h(s){return String(s==null?'':s).replace(/[&<>"']/g,function(m){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m];});}
  function el(tag,cls,html){var x=document.createElement(tag);if(cls)x.className=cls;if(html!=null)x.innerHTML=html;return x;}
  function pill(tone,text){return '<span class="v13-pill '+tone+'">'+h(text)+'</span>';}
  function app(){return document.getElementById('mainApp');}
  function screen(id){return document.getElementById('v13-'+id);}
  function isMobile(){return !!(window.matchMedia&&window.matchMedia('(max-width:820px)').matches);}
  function closeMore(){V.moreOpen=false;var m=document.getElementById('v13MobileMore');if(m)m.classList.remove('open');var b=document.getElementById('v13MoreBtn');if(b)b.classList.remove('more-active');}
  function cardByTitle(title){
    return Array.from(app().querySelectorAll('.card')).find(function(c){
      var q=c.querySelector('.section-title h2,h2');return q&&q.textContent.trim()===title;
    })||null;
  }
  function cleanupEmpty(node){if(node&&node.parentNode&&node.children.length===0)node.remove();}
  var v4Pages=['v4-overview','v4-clients','v4-products','v4-audit','v4-results'];
  function resultManager(){return typeof salesBusinessAllowed==='function'&&salesBusinessAllowed();}
  function v4Manager(){return typeof isManager==='function'&&isManager()&&currentProfile?.active===true&&!!currentUser?.id;}
  function titleMeta(id){
    var m={
      'v4-results':['Управление результатом','Прогноз и пробелы, договоры, деньги и развитие действующей базы.'],
      'v4-overview':['Пульт руководителя','Ключевые показатели, риски и точки роста коммерческого направления.'],
      'v4-clients':['Клиентская база','Все лагеря, договоры, продукты и ссылки на CRM.'],
      'v4-products':['Продукты','Подключения, охват и возможности допродаж.'],
      'v4-audit':['Журнал действий','История изменений тарифов, CRM, продуктов и реестров.'],
      today:['Сегодня','Что нужно сделать сегодня, чтобы не потерять месячный план.'],
      month:['Месяц','Темп выполнения цели и план восстановления.'],
      funnel:['Воронка','Где теряется результат и что именно нужно улучшить.'],
      contracts:['Контрактинг','Договоры, которые влияют на результат текущего месяца.'],
      team:['Команда','Кто отстаёт, почему и куда руководителю вмешаться.'],
      analytics:['Аналитика','Откуда берутся цифры, что они означают и что делать дальше.'],
      summary:['Итоги','Итоги дня, контрольные точки и управленческий вывод.'],
      report:['Отчёт','Готовый управленческий отчёт по живым данным доски.'],
      salary:['Зарплата','Начисления, поступления и прозрачный расчёт мотивации.'],
      finance:['Финансы','План комиссий по лагерям, поступления и результат менеджеров.']
    };return m[id]||m.today;
  }
  function go(id){
    if(document.getElementById('mainApp')?.classList.contains('retention-mode')){
      document.getElementById('mainApp').classList.remove('retention-mode');
      const panel=document.getElementById('retentionView');if(panel){panel.hidden=true;panel.classList.add('hidden')}
    }
    document.getElementById('retentionSidebarNav')?.classList.remove('active');
    if(!screen(id)||(v4Pages.includes(id)&&!v4Manager())||(id==='v4-results'&&!resultManager()))id='today';
    closeMore();
    if(id!=='team')V.managerOpen=false;
    V.view=id;
    if(typeof window.v13SetSubsection==='function')window.v13SetSubsection(id);
    document.querySelectorAll('.v13-screen').forEach(function(x){x.classList.toggle('active',x.id==='v13-'+id);});
    document.querySelectorAll('[data-v13-view]').forEach(function(x){x.classList.toggle('active',x.getAttribute('data-v13-view')===id);});
    var m=titleMeta(id),t=document.getElementById('v13PageTitle'),d=document.getElementById('v13PageDesc');
    if(t)t.textContent=m[0];if(d)d.textContent=m[1];
    refresh();
    if((id==='month'||id==='analytics')&&typeof renderPace==='function'){renderPace();renderActivityChart();renderConversionChart();renderCalendarHeatmap();}
    if(id==='salary'&&typeof window.salaryOpen==='function')window.salaryOpen();
    if(id==='finance'&&typeof window.salesFinanceOpen==='function')window.salesFinanceOpen();
    if(typeof window.salesV4Navigate==='function')window.salesV4Navigate(id);
    if(id==='contracts')loadMissingContractNumbers();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  window.v13Go=go;window.os3RefreshAnalytics=function(){renderAnalytics();};

  function navButton(id,icon,label){
    return '<button type="button" data-v13-view="'+id+'">'+icon+' &nbsp;'+label+'</button>';
  }
  function mobileButton(id,icon,label){return '<button type="button" data-v13-view="'+id+'"><span class="mi">'+icon+'</span><span class="ml">'+label+'</span></button>';}
  function renderMobileNav(){
    var mobile=document.getElementById('v13MobileNav');if(!mobile)return;
    var manager=typeof isManager==='function'&&isManager();
    var fixed=manager?['today','month','team']:['today','month','funnel'];
    mobile.innerHTML=mobileButton('today','⚡','Сегодня')+mobileButton('month','🎯','Месяц')+(manager?mobileButton('team','👥','Команда'):mobileButton('funnel','📊','Воронка'))+'<button type="button" id="v13MoreBtn"><span class="mi">•••</span><span class="ml">Ещё</span></button>';
    mobile.querySelectorAll('[data-v13-view]').forEach(function(b){b.classList.toggle('active',b.getAttribute('data-v13-view')===V.view);});
    var more=document.getElementById('v13MoreBtn');if(more)more.classList.toggle('active',fixed.indexOf(V.view)<0);
  }
  function renderMoreSheet(){
    var sheet=document.getElementById('v13MobileMore');if(!sheet)return;
    var manager=typeof isManager==='function'&&isManager();
    var items=[];
    if(manager)items.push(['funnel','📊','Воронка']);
    if(resultManager())items.push(['v4-results','▣','Управление результатом']);
    if(v4Manager())items.push(['v4-overview','▦','Пульт руководителя'],['v4-clients','👥','Клиентская база'],['v4-products','▤','Продукты'],['v4-audit','◷','Журнал действий']);
    items.push(['contracts','✍️','Контрактинг'],['analytics','📈','Аналитика'],['summary','✅','Итоги'],['salary','💰','Зарплата'],['finance','💳','Финансы']);
    items.push(['report','🧾','Отчёт']);
    sheet.innerHTML='<div class="v13-more-sheet"><div class="v13-more-handle"></div><div class="v13-more-title"><b>Ещё</b><small>Дополнительные разделы</small></div><div class="v13-more-grid">'+items.map(function(x){return '<button type="button" data-v13-view="'+x[0]+'"><span>'+x[1]+'</span>'+x[2]+'</button>';}).join('')+'</div></div>';
  }

  function build(){
    var a=app();if(!a||V.built)return;
    V.built=true;a.classList.add('v13-live');

    var sidebar=el('aside','v13-sidebar',
      '<div class="v13-brand"><div class="v13-logo">CB</div><div><b>CampBox Sales</b><small>Sales Coach · V13</small></div></div>'+
      '<nav class="v13-nav">'+
      navButton('v4-overview','▦','Пульт руководителя')+navButton('v4-results','▣','Управление результатом')+navButton('v4-clients','👥','Клиентская база')+navButton('v4-products','▤','Продукты')+navButton('v4-audit','◷','Журнал действий')+
      navButton('today','⚡','Сегодня')+navButton('month','🎯','Месяц')+navButton('funnel','📊','Воронка')+
      navButton('contracts','✍️','Контрактинг')+navButton('team','👥','Команда')+navButton('analytics','📈','Аналитика')+
      navButton('summary','✅','Итоги')+navButton('report','🧾','Отчёт')+navButton('salary','💰','Зарплата')+navButton('finance','💳','Финансы')+
      '</nav><div class="v13-side-context"><span>Дата</span><b id="v13SideDate">—</b><span>Период</span><b id="v13SideMonth">—</b></div><div class="v13-side-tools" id="v13SideTools"></div>');
    document.body.appendChild(sidebar);
    sidebar.addEventListener('click',function(e){var b=e.target.closest('[data-v13-view]');if(b)go(b.getAttribute('data-v13-view'));});

    var top=a.querySelector(':scope > .topbar');
    if(top){
      var pt=el('div','v13-page-title','<h1 id="v13PageTitle">Сегодня</h1><p id="v13PageDesc">Что нужно сделать сегодня, чтобы не потерять месячный план.</p>');
      top.insertBefore(pt,top.firstChild);
      var tools=document.getElementById('v13SideTools');
      ['accessBtn','excelBtn'].forEach(function(id){var b=document.getElementById(id);if(b)tools.appendChild(b);});
      Array.from(top.querySelectorAll('button')).forEach(function(b){if(b.textContent.trim()==='PDF')b.style.display='none';});
    }

    var host=el('div','v13-view-host');
    ['today','month','funnel','contracts','team','analytics','summary','report','salary','finance',...v4Pages].forEach(function(id){
      var s=el('section','v13-screen');s.id='v13-'+id;host.appendChild(s);
    });
    a.appendChild(host);

    var mobile=el('nav','v13-mobile-nav');mobile.id='v13MobileNav';document.body.appendChild(mobile);
    var more=el('div','v13-mobile-more');more.id='v13MobileMore';document.body.appendChild(more);
    renderMobileNav();renderMoreSheet();
    mobile.addEventListener('click',function(e){var b=e.target.closest('[data-v13-view]');if(b){go(b.getAttribute('data-v13-view'));return;}if(e.target.closest('#v13MoreBtn')){V.moreOpen=!V.moreOpen;more.classList.toggle('open',V.moreOpen);var mb=document.getElementById('v13MoreBtn');if(mb)mb.classList.toggle('more-active',V.moreOpen);}});
    more.addEventListener('click',function(e){var b=e.target.closest('[data-v13-view]');if(b){go(b.getAttribute('data-v13-view'));return;}if(e.target===more)closeMore();});

    var hiddenKpi=a.querySelector(':scope > .kpi-grid');
    if(hiddenKpi){hiddenKpi.classList.add('v13-data-only');screen('today').appendChild(hiddenKpi);}

    var context=a.querySelector(':scope > .context-card');if(context)screen('today').appendChild(context);

    var focus=cardByTitle('Фокус дня'),monthPlan=cardByTitle('План месяца');
    var focusParent=focus&&focus.parentNode,monthParent=monthPlan&&monthPlan.parentNode;
    if(focus)screen('today').appendChild(focus);
    if(monthPlan)screen('month').appendChild(monthPlan);
    cleanupEmpty(focusParent);if(monthParent!==focusParent)cleanupEmpty(monthParent);

    var pace=cardByTitle('Темп к цели месяца'),attention=cardByTitle('Что требует внимания');
    var paceParent=pace&&pace.parentNode,attParent=attention&&attention.parentNode;
    if(attention)screen('today').appendChild(attention);
    if(pace)screen('month').appendChild(pace);
    cleanupEmpty(paceParent);if(attParent!==paceParent)cleanupEmpty(attParent);

    var coach=a.querySelector('.coach-card');
    var teamWrap=document.getElementById('coachTeamWrap');
    if(teamWrap){
      teamWrap.classList.remove('manager-only');
      var tc=el('section','card v13-block v13-team-legacy','<div class="v13-section-title"><div><h2>Команда · у кого какая проблема</h2><p>Быстрый общий срез по просадкам менеджеров.</p></div></div>');
      var body=el('div','v13-body');body.appendChild(teamWrap);tc.appendChild(body);screen('team').appendChild(tc);
    }
    if(coach){coach.classList.add('v13-funnel-legacy');screen('funnel').appendChild(coach);}

    var daily=cardByTitle('Ежедневный отчёт команды');if(daily){daily.classList.add('v13-team-daily');screen('team').appendChild(daily);}
    var funnel=cardByTitle('Воронка месяца');if(funnel){funnel.classList.add('v13-funnel-legacy');screen('funnel').appendChild(funnel);}

    var analyticsGrid=Array.from(a.children).find(function(x){return x.classList&&x.classList.contains('analytics-grid');});
    if(analyticsGrid){analyticsGrid.classList.add('v13-analytics-legacy');screen('analytics').appendChild(analyticsGrid);}
    var calendar=cardByTitle('Календарь выполнения плана');if(calendar){calendar.classList.add('v13-analytics-legacy');screen('analytics').appendChild(calendar);}

    var checkpoints=cardByTitle('Контрольные точки месяца'),lead=cardByTitle('Командный итог руководителя');
    var cpParent=checkpoints&&checkpoints.parentNode,leadParent=lead&&lead.parentNode;
    if(checkpoints)screen('summary').appendChild(checkpoints);
    if(lead)screen('summary').appendChild(lead);
    cleanupEmpty(cpParent);if(leadParent!==cpParent)cleanupEmpty(leadParent);

    var miniGrid=Array.from(a.children).find(function(x){return x.classList&&x.classList.contains('three-col');});
    if(miniGrid){miniGrid.classList.add('v13-analytics-legacy');screen('analytics').appendChild(miniGrid);}

    createLiveBlocks();
    var resultEntry=el('section','card v13-block','<div class="v13-section-title"><div><h2>Управление результатом</h2><p>План и факт по трём направлениям, договоры и запуск, деньги на горизонте 7/30 дней, допродажи.</p></div></div><div class="v13-body"><button type="button" class="btn primary" data-v13-view="v4-results">Открыть управление результатом →</button></div>');
    resultEntry.id='salesResultHomeEntry';resultEntry.hidden=true;resultEntry.addEventListener('click',function(e){if(e.target.closest('[data-v13-view]')&&resultManager())go('v4-results')});screen('today').prepend(resultEntry);
    installSafeSubsections(sidebar);

    var oldMobile=document.getElementById('mobileBar');if(oldMobile)oldMobile.style.display='none';
    var manualFocus=document.getElementById('daySummary');if(manualFocus&&manualFocus.parentElement)manualFocus.parentElement.style.display='none';

    patchLiveFunctions();
    go('today');
    setTimeout(refresh,100);setTimeout(refresh,700);setTimeout(refresh,1800);
  }

  function installSafeSubsections(sidebar){
    var nav=sidebar.querySelector('.v13-nav'),registry={};
    if(!nav)return;
    ['today','month','funnel','contracts','team','analytics','summary','report'].forEach(function(id){
      var root=screen(id),parent=nav.querySelector('[data-v13-view="'+id+'"]');
      if(!root||!parent)return;
      // Direct children only: never move, delete, or alter legacy data nodes.
      var panels=Array.from(root.children).filter(function(el){
        return el.matches('.card,.analytics-grid,.pulse-grid,.grid,.v13-report-layout,.v13-kpis');
      });
      if(panels.length<2)return;
      registry[id]=panels;
      var holder=document.createElement('div');holder.className='v13-safe-subnav';holder.dataset.parent=id;
      var options=[{label:'Все блоки',value:'all'}].concat(panels.map(function(el,i){
        var heading=el.querySelector('h2,h3'),label=heading?heading.textContent.trim():'Блок '+(i+1);
        return {label:label,value:String(i)};
      }));
      options.forEach(function(o){
        var b=document.createElement('button');b.type='button';b.dataset.sectionChoice=o.value;
        b.textContent=o.label;b.className='v13-safe-subitem';holder.appendChild(b);
      });
      parent.insertAdjacentElement('afterend',holder);
      holder.addEventListener('click',function(e){
        var btn=e.target.closest('[data-section-choice]');if(!btn)return;
        e.preventDefault();e.stopPropagation();choose(id,btn.dataset.sectionChoice);
      });
    });
    function choose(id,value){
      var panels=registry[id]||[];
      panels.forEach(function(el,i){el.classList.toggle('v13-safe-hidden',value!=='all'&&Number(value)!==i);});
      var holder=nav.querySelector('.v13-safe-subnav[data-parent="'+id+'"]');
      if(holder)holder.querySelectorAll('[data-section-choice]').forEach(function(b){b.classList.toggle('active',b.dataset.sectionChoice===value)});
      V.safeSelected=V.safeSelected||{};V.safeSelected[id]=value;
    }
    window.v13SetSubsection=function(id){
      nav.querySelectorAll('.v13-safe-subnav').forEach(function(x){x.classList.toggle('open',x.dataset.parent===id)});
      if(registry[id])choose(id,V.safeSelected&&V.safeSelected[id]!==undefined?V.safeSelected[id]:'all');
    };
    window.v13ResetSubsections=function(){
      Object.keys(registry).forEach(function(id){choose(id,'all')});
    };
  }

  function createLiveBlocks(){
    var k=el('div','v13-kpis');k.id='v13TodayKpis';screen('today').insertBefore(k,screen('today').firstChild);
    var p=el('section','card v13-block','<div class="v13-section-title"><div><h2>Мой план сегодня</h2><p>План рассчитан автоматически. Заполняй только факт.</p></div>'+pill('good','АВТОПЛАН')+'</div><div class="v13-body" id="v13TodayPlan"><div id="v13TodayActivities"></div><div class="v13-today-outcomes" id="v13TodayOutcomes" role="group" aria-labelledby="v13TodayOutcomesTitle" hidden><h3 id="v13TodayOutcomesTitle">Результаты за день</h3><div class="v13-today-outcomes-grid">'+
      '<label><span>Получено реквизитов</span><input type="number" min="0" max="2147483647" step="1" inputmode="numeric" data-v13-outcome="requisites_fact"></label>'+
      '<label><span>Подключено лагерей</span><input type="number" min="0" max="2147483647" step="1" inputmode="numeric" data-v13-outcome="connected_fact"></label></div></div><div id="v13TodayRecommendation"></div></div>');
    bindTodayOutcomes(p);
    var ctx=screen('today').querySelector('.context-card');if(ctx&&ctx.nextSibling)screen('today').insertBefore(p,ctx.nextSibling);else screen('today').appendChild(p);

    var recovery=el('section','card v13-block','<div class="v13-section-title"><div><h2>План восстановления месяца</h2><p>Что должно измениться, чтобы вернуться к цели.</p></div></div><div class="v13-body"><div class="v13-recovery" id="v13Recovery"></div></div>');
    screen('month').appendChild(recovery);

    var team=el('section','card v13-block','<div class="v13-section-title"><div><h2>Команда</h2><p>Общий результат и детальный разбор каждого менеджера.</p></div></div><div class="v13-body"><div class="v13-team-summary" id="v13TeamSummary"></div><div class="v13-team-grid" id="v13TeamGrid"></div><div class="v13-manager-panel" id="v13ManagerPanel"></div><button type="button" class="v13-mobile-only v13-analytics-toggle" id="v13TeamDailyToggle">Показать ежедневный отчёт ↓</button></div>');
    screen('team').insertBefore(team,screen('team').firstChild);
    document.getElementById('v13TeamDailyToggle').addEventListener('click',function(){screen('team').classList.toggle('show-daily');var on=screen('team').classList.contains('show-daily');this.textContent=on?'Скрыть ежедневный отчёт ↑':'Показать ежедневный отчёт ↓';});

    var fd=el('section','card v13-block','<div class="v13-section-title"><div><h2>Разбор каждого этапа</h2><p>Факт → ориентир → диагноз → самоанализ → действие.</p></div></div><div class="v13-body"><div class="v13-stage-tabs" id="v13StageTabs"></div><div class="v13-stage-panel" id="v13StagePanel"></div></div>');
    screen('funnel').appendChild(fd);

    var cont=el('section','card v13-block','<div class="v13-section-title"><div><h2>Контрактинг</h2><p>Только договоры, способные повлиять на результат текущего месяца.</p></div><span id="v13ContractBadge"></span></div><div class="v13-body"><div class="v13-contract-grid" id="v13ContractsGrid"></div></div>');
    screen('contracts').appendChild(cont);
    var missing=el('section','card v13-block','<div class="v13-section-title"><div><h2>Нужно заполнить номер договора</h2><p>Ранее подписанные договоры без номера. Сохраняй номер непосредственно здесь.</p></div></div><div class="v13-body" id="v13MissingContractNumbers"><span>Загрузка…</span></div>');
    screen('contracts').appendChild(missing);

    var ag=el('section','card v13-block','<div class="v13-section-title"><div><h2>Как читать аналитику</h2><p>Откуда цифра взялась, что она означает и куда идти дальше.</p></div>'+pill('good','COACH MODE')+'</div><div class="v13-body"><div class="v13-analytics-tabs" id="v13AnalyticsTabs"></div><div class="v13-analytics-panel" id="v13AnalyticsPanel"></div><button type="button" class="v13-mobile-only v13-analytics-toggle" id="v13AnalyticsToggle">Показать динамику ↓</button></div>');
    screen('analytics').insertBefore(ag,screen('analytics').firstChild);
    document.getElementById('v13AnalyticsToggle').addEventListener('click',function(){V.analyticsLegacy=!V.analyticsLegacy;screen('analytics').classList.toggle('show-legacy',V.analyticsLegacy);this.textContent=V.analyticsLegacy?'Скрыть динамику ↑':'Показать динамику ↓';});

    var rep=el('div','v13-report-layout','<section class="card v13-report-settings"><div class="v13-section-title" style="padding:0 0 8px"><div><h2>Сформировать отчёт</h2><p>Краткий управленческий отчёт из живых данных.</p></div></div><label>Период</label><select id="v13ReportPeriod"><option value="current">К выбранной дате</option><option value="month">Весь выбранный месяц</option></select><label>Формат</label><select id="v13ReportType"><option value="short">Краткий управленческий</option><option value="team">По команде</option></select><button type="button" class="btn primary" style="width:100%;margin-top:12px" id="v13BuildReport">Сформировать отчёт</button><div class="v13-report-actions"><button type="button" class="btn" id="v13PdfReport">PDF</button><button type="button" class="btn" id="v13ExcelReport">Excel</button></div></section><section class="v13-report-preview" id="v13ReportPreview"></section>');
    screen('report').appendChild(rep);
    ['v13ReportPeriod','v13ReportType'].forEach(function(id){document.getElementById(id).addEventListener('change',renderReport);});
    document.getElementById('v13BuildReport').addEventListener('click',renderReport);
    document.getElementById('v13PdfReport').addEventListener('click',function(){renderReport();document.body.classList.add('v13-print-report');window.print();setTimeout(function(){document.body.classList.remove('v13-print-report');},300);});
    document.getElementById('v13ExcelReport').textContent='Excel · дашборд';
    document.getElementById('v13ExcelReport').addEventListener('click',function(){
      if(window.CampBoxReport) return window.CampBoxReport.excel();
      alert('Новая выгрузка Excel не загрузилась. Обнови страницу и повтори попытку.');
    });
  }

  function safeScope(){
    if(typeof currentUser==='undefined'||!currentUser)return null;
    if(typeof isManager==='function'&&isManager())return 'team';
    return currentUser.id;
  }
  function currentSelf(){return typeof currentUser!=='undefined'&&currentUser?currentUser.id:null;}
  function fd(uid){try{return coachForecastData(uid);}catch(e){return {target:0,fact:0,need:0,forecast:0,risk:0,wdDone:0,wdTotal:0};}}
  function diag(uid){try{return coachDiagnostics(uid)||[];}catch(e){return [];}}
  function risk(uid){try{return coachContractRisk(uid);}catch(e){return {all:[],over7:0,over3:0,late:0,ours:0};}}
  function worst(uid){try{return coachWorstLabel(uid);}catch(e){return 'Недостаточно данных';}}

  function todayOutcomeRow(){
    var uid=currentSelf();
    if(!uid||!currentProfile?.active)return null;
    return dayRows.find(function(r){return r.user_id===uid&&r.report_date===selectedDate;})||null;
  }

  function bindTodayOutcomes(card){
    card.querySelectorAll('[data-v13-outcome]').forEach(function(input){
      input.addEventListener('input',function(){
        var row=todayOutcomeRow(),key=input.dataset.v13Outcome;
        if(!row||isLoading)return;
        var value=dailyCount(input.value);
        if(dailyCount(row[key])===value)return;
        row[key]=value;
        syncSalesInputs(row.user_id,card);
        changed();
      });
      input.addEventListener('blur',function(){
        var row=todayOutcomeRow(),key=input.dataset.v13Outcome;
        if(row)input.value=dailyCount(row[key]);
      });
    });
  }

  function refreshTodayOutcomes(){
    var group=document.getElementById('v13TodayOutcomes'),row=todayOutcomeRow();
    if(!group)return;
    group.hidden=!row;
    if(!row)return;
    var rowKey=row.user_id+':'+row.report_date,switched=group.dataset.row!==rowKey;
    group.dataset.row=rowKey;
    group.querySelectorAll('[data-v13-outcome]').forEach(function(input){
      if(switched||document.activeElement!==input)input.value=dailyCount(row[input.dataset.v13Outcome]);
    });
  }

  function renderToday(){
    var uid=currentSelf(),box=document.getElementById('v13TodayKpis');if(!uid||!box)return;
    var f=fd(uid),tone=f.forecast>=f.target?'good':f.risk<=1?'warn':'bad';
    box.innerHTML='<div class="v13-kpi"><span>Цель месяца</span><b>'+f.target+'</b><small>KPI менеджера</small></div>'+
      '<div class="v13-kpi good"><span>Факт</span><b>'+f.fact+'</b><small>подключённых лагерей</small></div>'+
      '<div class="v13-kpi '+tone+'"><span>Прогноз</span><b>'+f.forecast+'</b><small>при текущем темпе</small></div>'+
      '<div class="v13-kpi '+tone+'"><span>Риск</span><b>'+(f.risk?'-'+f.risk:'0')+'</b><small>'+(f.risk?'ожидаемый недобор':'риск отсутствует')+'</small></div>';

    var plan=document.getElementById('v13TodayActivities'),recommendation=document.getElementById('v13TodayRecommendation');
    var row=(typeof dayRows!=='undefined'?dayRows:[]).find(function(r){return r.user_id===uid;});
    if(!row){plan.innerHTML='<div class="v13-empty">План появится после загрузки строки сотрудника.</div>';recommendation.innerHTML='';return;}
    var auto=null;try{auto=coachAutoPlan(uid);}catch(e){}
    var prio=[];try{prio=coachPriorityData(uid,diag(uid),f,risk(uid));}catch(e){}
    var keys=typeof activityKeys!=='undefined'?activityKeys:[];
    var vals=keys.filter(function(k){return Number(row[k+'_plan']||0)>0;}).map(function(k){return Math.min(100,pct(Number(row[k+'_fact']||0),Number(row[k+'_plan']||0)));});
    var dayPct=vals.length?Math.round(vals.reduce(function(a,b){return a+b;},0)/vals.length):0;
    var focus=prio[0]||{title:'Сохранить текущий темп',text:'Критичных просадок по текущим данным нет.'};

    // iOS V4 — one canonical fact input per activity; business callbacks below unchanged.
    // "Reason" is in normal document flow, not an oversized table column or popover.
    var icons={calls:'phone',booked:'calendar',meetings:'users',offers:'file',follow:'repeat'};
    var cards=keys.map(function(k){
      var target=Number(row[k+'_plan']||0),fact=Number(row[k+'_fact']||0);
      var rest=Math.max(target-fact,0),metric=auto&&auto.metrics&&auto.metrics[k]?auto.metrics[k]:null;
      var why=metric&&metric.shortReason?metric.shortReason:'Автоплан рассчитывается по фактическому темпу.';
      var completion=target>0?Math.min(100,Math.max(0,Math.round(fact/target*100))):0;
      return '<div class="ios4-activity '+(target>0&&rest===0?'complete':'pending')+'" data-ios4-metric="'+h(k)+'">'+
        '<div class="ios4-activity-main"><div class="ios4-activity-symbol" data-cb-icon="'+h(icons[k]||'today')+'" aria-hidden="true"></div>'+
        '<div class="ios4-activity-name"><strong>'+h(metricLabels[k]||k)+'</strong><span>'+(target===0?'План не задан':rest===0?'Цель на сегодня достигнута':'Осталось '+rest+' до плана')+'</span></div></div>'+
        '<div class="ios4-activity-values"><div class="ios4-activity-target"><small>План</small><b>'+target+'</b></div>'+
        '<label class="ios4-activity-actual"><span>Факт</span><input type="number" min="0" step="1" inputmode="numeric" aria-label="'+h(metricLabels[k]||k)+': факт" data-v13-fact="'+h(k)+'" value="'+fact+'"></label></div>'+
        '<div class="ios4-activity-lower"><div class="ios4-activity-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+completion+'" aria-label="Выполнение '+h(metricLabels[k]||k)+'"><i style="width:'+completion+'%"></i></div>'+
        '<details class="ios4-activity-reason"><summary>Откуда план?</summary><p>'+h(why)+'</p></details></div></div>';
    }).join('');
    plan.innerHTML='<div class="ios4-day-head">'+
      '<div class="ios4-day-heading"><span class="ios4-kicker">РАБОЧИЙ РИТМ</span><h3>Активность сегодня</h3>'+
      '<p>Введи факт. Остальное доска посчитает сама.</p></div>'+
      '<div class="ios4-day-ring" style="--ios4-pct:'+Math.min(100,Math.max(0,dayPct))+'"><div class="ios4-ring-core"><b>'+dayPct+'%</b><small>за день</small></div></div></div>'+
      '<div class="ios4-activity-grid">'+cards+'</div>';
    recommendation.innerHTML='<div class="ios4-focus-strip"><div class="ios4-focus-symbol" data-cb-icon="sparkle" aria-hidden="true"></div>'+
      '<div><span>РЕКОМЕНДАЦИЯ НА СЕГОДНЯ</span><strong>'+h(focus.title)+'</strong>'+
      '<p>'+h(focus.text)+'</p><small>'+h(worst(uid))+'</small></div></div>';

    plan.querySelectorAll('[data-v13-fact]').forEach(function(inp){
      inp.addEventListener('input',function(){
        var k=this.getAttribute('data-v13-fact'),v=Number(this.value)||0;row[k+'_fact']=v;
        plan.querySelectorAll('[data-v13-fact="'+k+'"]').forEach(function(x){if(x!==inp)x.value=v;});
        document.querySelectorAll('[data-user-id="'+uid+'"] [data-k="'+k+'_fact"]').forEach(function(x){x.value=v;});
        if(typeof changed==='function')changed();
      });
      inp.addEventListener('change',function(){if(typeof recalc==='function')recalc();});
    });
  }

  function renderMonth(){
    var uid=currentSelf();if(!uid)return;var f=fd(uid),d=diag(uid).filter(function(x){return x.tone!=='good';}).sort(function(a,b){return a.score-b.score;})[0];
    var r=document.getElementById('v13Recovery');if(!r)return;
    r.innerHTML='<div><span>Сейчас</span><b>Прогноз '+f.forecast+'/'+f.target+'</b><small>'+(f.risk?'риск недобора '+f.risk:'идём в цель')+'</small></div>'+
      '<div><span>Нужно поднять</span><b>'+h(d?d.label:'темп сохранить')+'</b><small>'+h(d?d.diagnosis:'критичных просадок нет')+'</small></div>'+
      '<div><span>Если исправим</span><b>'+(f.risk?'Возврат к цели':'Сохранение цели')+'</b><small>контроль по следующей рабочей дате</small></div>';
  }

  function renderTeam(){
    var grid=document.getElementById('v13TeamGrid'),sumBox=document.getElementById('v13TeamSummary');if(!grid||!sumBox||typeof profiles==='undefined')return;
    var ids=(typeof isManager==='function'&&isManager())?profiles.map(function(p){return p.id;}):[currentSelf()];
    ids=ids.filter(Boolean);if(!ids.length)return;
    var teamScope=(typeof isManager==='function'&&isManager())?'team':ids[0],tf=fd(teamScope);
    sumBox.innerHTML='<div><span>Цель</span><b>'+tf.target+'</b></div><div><span>Факт</span><b>'+tf.fact+'</b></div><div><span>Прогноз</span><b style="color:'+(tf.forecast>=tf.target?'#8fe2c5':'#ffd17e')+'">'+tf.forecast+'</b></div><div><span>Главная просадка</span><b style="font-size:12px">'+h(worst(teamScope))+'</b></div>';
    if(!V.managerId||ids.indexOf(V.managerId)<0)V.managerId=ids[0];
    grid.innerHTML=ids.map(function(id){
      var p=profiles.find(function(x){return x.id===id;})||{},f=fd(id),w=worst(id),tone=f.forecast>=f.target?'good':f.risk<=1?'warn':'bad';
      return '<div class="v13-person '+(V.managerId===id&&(!isMobile()||V.managerOpen)?'active':'')+'" data-v13-manager="'+h(id)+'"><div class="v13-person-head"><div><h3>'+h(p.full_name||p.email||'Сотрудник')+'</h3><small>менеджер</small></div>'+pill(tone,tone==='good'?'по плану':'риск')+'</div><div class="v13-person-stats"><div><span>Факт</span><b>'+f.fact+'/'+f.target+'</b></div><div><span>Прогноз</span><b>'+f.forecast+'/'+f.target+'</b></div><div><span>До цели</span><b>'+Math.max(f.target-f.fact,0)+'</b></div></div><div class="v13-diagnosis">'+h(w)+'</div><small class="v13-mobile-only" style="margin-top:8px;color:#83cfff;font-size:10px">Открыть разбор →</small></div>';
    }).join('');
    grid.querySelectorAll('[data-v13-manager]').forEach(function(x){x.addEventListener('click',function(){
      V.managerId=this.getAttribute('data-v13-manager');V.managerOpen=true;renderTeam();
      if(isMobile())setTimeout(function(){var p=document.getElementById('v13ManagerPanel');if(p)p.scrollIntoView({behavior:'smooth',block:'start'});},50);
    });});
    renderManagerPanel(V.managerId);
  }

  function actionFor(item){
    var map={calls:'Вернуть необходимый объём звонков и закрыть накопленный долг.',booked:'Разобрать первые 30 секунд звонка и назначение встречи.',meetings:'Подтверждать встречу заранее и фиксировать ценность разговора.',offers:'Не завершать встречу без следующего шага и персонального КП.',follow:'Закрыть просроченные повторные контакты.',call_book:'Разобрать 5 последних звонков без назначения встречи.',book_meet:'Проверить причины недоходимости и подтверждение встреч.',meet_offer:'Разобрать, чем заканчиваются встречи и почему нет КП.'};
    return map[item&&item.key]||'Сохранить текущий темп и контролировать показатель.';
  }
  function clientActions(root,uid){
    var clients=activeContractEntries().filter(function(c){return uid==='team'||c.user_id===uid;});
    var section=el('section','os3-client-actions','<h3>Клиенты и следующий шаг</h3><p>Доступны договоры на подписании. По ранним этапам поимённые данные в доске не ведутся.</p>'+clients.map(function(c){return '<article><b>'+h(c.client)+'</b><p>'+h(c.next_action||'Следующий шаг не указан')+' · '+h(c.next_contact||'Дата не задана')+' · '+(c.ball==='us'?'мяч у нас':'мяч у клиента')+'</p><button type="button" class="btn" data-os3-client-owner="'+h(c.user_id)+'">Открыть договоры менеджера</button></article>';}).join('')+(clients.length?'':'<p>Активных договоров нет.</p>'));
    root.append(section);section.querySelectorAll('[data-os3-client-owner]').forEach(function(b){b.onclick=function(){openContracts(b.dataset.os3ClientOwner);};});
  }
  function renderManagerPanel(id){
    var box=document.getElementById('v13ManagerPanel');if(!box||!id)return;
    box.classList.toggle('mobile-open',!isMobile()||V.managerOpen);
    var p=(typeof profiles!=='undefined'?profiles:[]).find(function(x){return x.id===id;})||{},f=fd(id),ds=diag(id),cr=risk(id);
    var weak=ds.filter(function(x){return x.tone!=='good';}).sort(function(a,b){return a.score-b.score;});
    var good=ds.filter(function(x){return x.tone==='good';}).slice(0,3);
    function get(key){return ds.find(function(x){return x.key===key;});}
    var calls=get('calls'),cb=get('call_book'),mo=get('meet_offer');
    box.innerHTML='<button type="button" class="v13-manager-close v13-mobile-only" id="v13ManagerClose">← К списку менеджеров</button>'+
      '<div class="v13-person-head"><div><h3>'+h(p.full_name||p.email||'Сотрудник')+'</h3><small>'+h(worst(id))+'</small></div>'+pill(f.forecast>=f.target?'good':f.risk<=1?'warn':'bad',f.forecast>=f.target?'ПО ПЛАНУ':'РИСК')+'</div>'+
      '<div class="v13-health"><div><span>Факт</span><b>'+f.fact+'/'+f.target+'</b></div><div><span>Прогноз</span><b>'+f.forecast+'/'+f.target+'</b></div><div><span>Звонки</span><b>'+(calls?h(calls.fact):'—')+'</b></div><div><span>Звонок→встреча</span><b>'+(cb?h(cb.fact):'—')+'</b></div><div><span>Встреча→КП</span><b>'+(mo?h(mo.fact):'—')+'</b></div></div>'+
      '<div class="v13-manager-columns"><div class="v13-coach-box"><h4>Что получается</h4><ul>'+(good.length?good.map(function(x){return '<li>'+h(x.label)+': '+h(x.diagnosis)+'</li>';}).join(''):'<li>Нужно больше данных для устойчивого вывода.</li>')+'</ul></div><div class="v13-coach-box"><h4>Что тянет вниз</h4><ul>'+(weak.length?weak.slice(0,4).map(function(x){return '<li>'+h(x.label)+': '+h(x.fact)+' при ориентире '+h(x.guide)+'</li>';}).join(''):'<li>Критичных просадок нет.</li>')+(cr.over7?'<li>Контрактинг: '+cr.over7+' договор(а) старше 7 дней.</li>':'')+'</ul></div></div>'+
      '<div class="v13-coach-box" style="margin-top:8px;border-color:rgba(163,109,245,.35)"><h4>Фокус Coach</h4><p>'+h(actionFor(weak[0]))+'</p></div>';
    clientActions(box,id);
    if(isManager()){var moneyButton=el('button','btn','Поступления менеджера');moneyButton.type='button';moneyButton.onclick=function(){go('finance');if(window.salesFinanceFor)window.salesFinanceFor(id);window.salesV4OpenFinance?.('receipts');};box.append(moneyButton);}
    var close=document.getElementById('v13ManagerClose');if(close)close.addEventListener('click',function(){V.managerOpen=false;renderTeam();setTimeout(function(){var g=document.getElementById('v13TeamGrid');if(g)g.scrollIntoView({behavior:'smooth',block:'start'});},30);});
  }

  function renderContracts(){
    var grid=document.getElementById('v13ContractsGrid'),badge=document.getElementById('v13ContractBadge');if(!grid)return;
    var all=[];try{all=activeContractEntries();}catch(e){}
    var visible=(typeof isManager==='function'&&isManager())?all:all.filter(function(c){return c.user_id===currentSelf();});
    var sort=document.getElementById('os3ContractSort')?.value||'age';
    visible.sort(function(a,b){if(sort==='name')return String(a.client||'').localeCompare(String(b.client||''),'ru');if(sort==='contact')return String(a.next_contact||'9999').localeCompare(String(b.next_contact||'9999'));return b.age-a.age;});
    if(badge)badge.innerHTML=pill(visible.some(function(c){return c.age>7;})?'bad':visible.length?'warn':'good',visible.length+' активных');
    var add=document.getElementById('v13AddOwnContract');
    if(!add){add=document.createElement('button');add.id='v13AddOwnContract';add.type='button';add.className='btn primary';add.textContent='+ Добавить договор';grid.parentElement.insertBefore(add,grid);}
    add.hidden=!currentSelf();
    add.onclick=function(){var uid=currentSelf();if(uid&&typeof openContracts==='function')openContracts(uid);};
    if(!visible.length){grid.innerHTML='<div class="v13-empty">Активных договоров на подписании нет.</div>';return;}
    grid.innerHTML=visible.map(function(c){
      var tone=c.age>7?'bad':c.age>=4?'warn':'good',next=c.next_action||'Следующий шаг не указан';
      return '<article class="v13-contract" data-os3-key="'+h(c.user_id+'|'+c.id)+'" data-os3-sent="'+h(c.sent_date)+'" data-os3-target="'+h(c.target_date)+'" data-os3-contact="'+h(c.next_contact)+'"><div class="v13-contract-head"><div><h3>'+h(c.client||'Без названия')+'</h3><small>'+h(c.manager||'')+'</small></div>'+pill(tone,c.age+' дн.')+'</div><div class="v13-contract-meta"><span class="v13-pill '+tone+'">'+(c.ball==='us'?'мяч у нас':'мяч у клиента')+'</span>'+(c.blocker?'<span class="v13-pill warn">'+h(c.blocker)+'</span>':'')+'</div><p>'+(c.age>7?'Высокий риск для месячного результата.':c.age>=4?'Требует контроля срока.':'Срок пока в норме.')+'</p><div class="v13-contract-next">'+h(next)+(c.next_contact?' · '+h(c.next_contact):'')+'</div><button type="button" class="btn" style="margin-top:8px" data-open-contract="'+h(c.user_id)+'">Открыть контрактинг</button></article>';
    }).join('');
    grid.querySelectorAll('[data-open-contract]').forEach(function(b){b.addEventListener('click',function(){if(typeof openContracts==='function')openContracts(this.getAttribute('data-open-contract'));});});
  }

  window.os3RefreshContracts=renderContracts;

  async function loadMissingContractNumbers(){
    var root=document.getElementById('v13MissingContractNumbers');
    if(!root||typeof sb==='undefined'||!sb)return;
    if(V.missingBusy)return;
    V.missingBusy=true;
    try{
      var response=await sb.from('daily_sales').select('report_date,user_id,comment').not('comment','is',null).order('report_date',{ascending:false}).limit(1000);
      if(response.error)throw response.error;
      var list=[];
      (response.data||[]).forEach(function(row){
        var obj;
        try{obj=JSON.parse(row.comment||'{}')}catch(e){return}
        if(obj.__type!=='daily_reflection'||!Array.isArray(obj.contracts))return;
        obj.contracts.forEach(function(c){
          if(c.status==='signed'&&!String(c.contract_number||'').trim()){
            if(typeof isManager==='function'&&!isManager()&&row.user_id!==currentSelf())return;
            list.push({date:row.report_date,user_id:row.user_id,key:String(c.id||''),client:String(c.client||'Без названия'),signed:String(c.signed_date||'')});
          }
        });
      });
      root.innerHTML=list.length?'<div style="display:grid;gap:10px">'+list.map(function(c,i){
        return '<div class="v13-contract" data-missing-index="'+i+'"><strong>'+h(c.client)+'</strong><div style="font-size:12px;color:#9aafd4;margin:5px 0">Подписан '+h(c.signed||'дата не заполнена')+'</div>'+
          '<div style="display:flex;gap:8px;flex-wrap:wrap"><input aria-label="Номер договора" placeholder="Введите номер договора" data-missing-number style="min-width:190px;flex:1;background:#0b1931;border:1px solid #344b70;color:#fff;border-radius:8px;padding:9px"/>'+
          '<button class="btn primary" type="button" data-missing-save="'+i+'">Сохранить номер</button></div><small data-missing-result></small></div>';
      }).join('')+'</div>':'<div class="v13-empty">Среди доступных записей подписанных договоров без номера не найдено.</div>';
      root.querySelectorAll('[data-missing-save]').forEach(function(btn){btn.addEventListener('click',async function(){
        var item=list[Number(btn.dataset.missingSave)],card=btn.closest('[data-missing-index]'),number=card.querySelector('[data-missing-number]').value.trim(),status=card.querySelector('[data-missing-result]');
        if(!number){status.textContent='Укажи номер договора.';return}
        btn.disabled=true;status.textContent='Сохраняем…';
        try{
          var q=await sb.from('daily_sales').select('comment').eq('report_date',item.date).eq('user_id',item.user_id).single();
          if(q.error)throw q.error;
          var data=JSON.parse(q.data.comment||'{}'),contract=(data.contracts||[]).find(function(c){return String(c.id||'')===item.key&&c.status==='signed';});
          if(!contract)throw Error('Договор изменился. Обнови список.');
          if(String(contract.contract_number||'').trim())throw Error('Номер уже заполнен. Обнови список.');
          contract.contract_number=number;
          var changed=JSON.stringify(data);
          var save=await sb.from('daily_sales').update({comment:changed}).eq('report_date',item.date).eq('user_id',item.user_id).eq('comment',q.data.comment).select('report_date');
          if(save.error)throw save.error;
          if(!save.data||!save.data.length)throw Error('Карточка была изменена другим пользователем. Повтори после обновления.');
          status.textContent='Номер сохранён';card.remove();
        }catch(err){status.textContent=/salary_contracts_client_number_unique|salary_contracts_contract_number_unique/.test(err.message||'')?'У этого лагеря уже есть договор с таким номером.':err.message||'Ошибка сохранения';btn.disabled=false}
      })});
    }catch(err){root.textContent='Не удалось получить список: '+(err.message||err)}
    finally{V.missingBusy=false}
  }

  var stageInfo={
    calls:{label:'Звонки',diagKey:'calls',causes:['Недостаточный объём первичных контактов','Нерегулярная работа по дням'],questions:['Выполнен ли базовый объём?','Есть ли накопленный долг активности?'],actions:['Закрыть базовый дневной план','Не увеличивать объём, если он уже выполнен']},
    call_book:{label:'Звонок → встреча',diagKey:'call_book',causes:['Слабый заход в первые 30 секунд','Рано презентуем продукт','Нет конкретной фиксации встречи'],questions:['Я понял процесс лагеря до презентации?','Есть ли у звонка цель назначить встречу?'],actions:['Разобрать 5 последних звонков','Заканчивать звонок двумя вариантами времени']},
    book_meet:{label:'Назначенная → проведённая',diagKey:'book_meet',causes:['Нет подтверждения встречи','Слабая ценность встречи для клиента'],questions:['Подтвердил ли я встречу заранее?','Понимает ли клиент, зачем приходить?'],actions:['Подтверждать встречу за день','Повторять ценность встречи']},
    meet_offer:{label:'Встреча → КП',diagKey:'meet_offer',causes:['Не выявлена конкретная задача','Нет следующего шага','КП не связано с болью клиента'],questions:['Чем закончилась встреча?','Есть ли дата следующего контакта?'],actions:['Не завершать встречу без следующего шага','Строить КП от найденной проблемы']},
    signing:{label:'Контрактинг',diagKey:null,causes:['Юристы клиента','Согласование цены','Нет внутреннего дедлайна решения'],questions:['Я знаю, кто подписывает?','У каждого договора есть дата следующего контакта?'],actions:['Дожимать договоры старше 7 дней','Фиксировать владельца следующего шага']},
    connected:{label:'Подключение',diagKey:null,causes:['Подписание не перешло в запуск','Нет чёткого handoff'],questions:['Что мешает подключить подписанный лагерь?','Есть ли дата запуска?'],actions:['Назначать дату подключения заранее','Контролировать переход после подписи']}
  };
  function renderFunnel(){
    var tabs=document.getElementById('v13StageTabs'),panel=document.getElementById('v13StagePanel');if(!tabs||!panel)return;
    tabs.innerHTML=Object.keys(stageInfo).map(function(k){return '<button type="button" data-v13-stage="'+k+'" class="'+(V.stage===k?'active':'')+'">'+h(stageInfo[k].label)+'</button>';}).join('');
    tabs.querySelectorAll('[data-v13-stage]').forEach(function(b){b.addEventListener('click',function(){V.stage=this.getAttribute('data-v13-stage');renderFunnel();});});
    var uid=(typeof isManager==='function'&&isManager())?(typeof coachUserId!=='undefined'?coachUserId:'team'):currentSelf();if(!uid)uid=safeScope();
    var d=diag(uid),info=stageInfo[V.stage],item=info.diagKey?d.find(function(x){return x.key===info.diagKey;}):null,f=fd(uid),cr=risk(uid);
    var fact='—',guide='—',delta='—',tone='warn',diagnosis='Нужно больше данных.';
    if(item){fact=item.fact;guide=item.guide;delta=item.delta;tone=item.tone;diagnosis=item.diagnosis;}
    else if(V.stage==='signing'){fact=cr.all.length;guide='без просрочки';delta=cr.over7?cr.over7+' >7 дн.':'0 >7 дн.';tone=cr.over7?'bad':cr.over3?'warn':'good';diagnosis=cr.over7?'Есть договоры с высоким риском':'Контрактинг под контролем';}
    else if(V.stage==='connected'){fact=f.fact;guide=f.target;delta=(f.forecast-f.target>=0?'+':'')+(f.forecast-f.target);tone=f.forecast>=f.target?'good':f.risk<=1?'warn':'bad';diagnosis='Прогноз '+f.forecast+' из '+f.target+'.';}
    var sourceRows=[];try{sourceRows=coachScopeRows(monthRows,uid,true);}catch(e){}
    var bases={call_book:[sum(sourceRows,'booked_fact'),sum(sourceRows,'calls_fact')],book_meet:[sum(sourceRows,'meetings_fact'),sum(sourceRows,'booked_fact')],meet_offer:[sum(sourceRows,'offers_fact'),sum(sourceRows,'meetings_fact')]};
    var base=bases[V.stage];
    if(base&&!base[1]){fact='Недостаточно данных';diagnosis='Нет базы для оценки конверсии';tone='warn';}
    panel.innerHTML=(base?'<div class="os3-base"><b>'+base[0]+' из '+base[1]+'</b><span>Числитель / знаменатель за период</span></div>':'')+'<div class="v13-person-head"><div><h3>'+h(info.label)+'</h3><small>Детальный самоанализ показателя</small></div>'+pill(tone,tone==='good'?'НОРМА':tone==='warn'?'ВНИМАНИЕ':'ПРОСАДКА')+'</div>'+
      '<div class="v13-stage-kpis"><div><span>Факт</span><b>'+h(fact)+'</b></div><div><span>Ориентир</span><b>'+h(guide)+'</b></div><div><span>Отклонение</span><b>'+h(delta)+'</b></div><div><span>Диагноз</span><b style="font-size:10px">'+h(diagnosis)+'</b></div></div>'+
      '<div class="v13-insight"><b>Coach:</b> '+h(diagnosis)+' '+h(actionFor(item))+'</div>'+
      '<div class="v13-self"><details><summary>Почему так может происходить</summary><ul>'+info.causes.map(function(x){return '<li>'+h(x)+'</li>';}).join('')+'</ul></details><details><summary>Вопросы к себе</summary><ul>'+info.questions.map(function(x){return '<li>'+h(x)+'</li>';}).join('')+'</ul></details><div><b style="font-size:11px">Что делать</b><ul>'+info.actions.map(function(x){return '<li>'+h(x)+'</li>';}).join('')+'</ul></div></div>';
    clientActions(panel,uid);
  }

  function renderAnalytics(){
    window.os3SyncAnalyticsScope?.();
    var tabs=document.getElementById('v13AnalyticsTabs'),panel=document.getElementById('v13AnalyticsPanel');if(!tabs||!panel)return;
    var modes={activity:'Активность',conversion:'Конверсия',pace:'Темп месяца',discipline:'Дисциплина'};
    tabs.innerHTML=Object.keys(modes).map(function(k){return '<button type="button" data-v13-analytics="'+k+'" class="'+(V.analytics===k?'active':'')+'">'+modes[k]+'</button>';}).join('');
    tabs.querySelectorAll('[data-v13-analytics]').forEach(function(b){b.addEventListener('click',function(){V.analytics=this.getAttribute('data-v13-analytics');renderAnalytics();});});
    var uid=isManager()&&typeof os3AnalyticsScope!=='undefined'?os3AnalyticsScope:currentSelf();if(!uid)return;var d=diag(uid),f=fd(uid),title='',source='',diagnosis='',what='',why='',next='';
    if(V.analytics==='activity'){
      var aa=d.filter(function(x){return x.type==='activity';}),weak=aa.filter(function(x){return x.tone!=='good';}).sort(function(a,b){return a.score-b.score;})[0];
      title='Активность · хватает ли объёма работы';source='Источник: ежедневный автоплан и факт действий менеджеров.';diagnosis=weak?weak.label+': '+weak.diagnosis:'Объём активности выполняется.';what='Сравниваем накопленный план и факт по каждому действию.';why='Отделяем проблему объёма от проблемы качества конверсии.';next=weak?actionFor(weak):'Не увеличивать активность без необходимости.';
    }else if(V.analytics==='conversion'){
      var cc=d.filter(function(x){return x.type==='conversion';}),cw=cc.filter(function(x){return x.tone!=='good';}).sort(function(a,b){return a.score-b.score;})[0];
      title='Конверсия · где именно теряем клиентов';source='Источник: фактические переходы между этапами воронки за выбранный месяц.';diagnosis=cw?cw.label+': '+cw.fact+' при ориентире '+cw.guide:'Критичных просадок конверсии нет.';what='Смотрим каждый переход отдельно и сравниваем с рабочим ориентиром.';why='Понимаем, на каком конкретном этапе теряется результат.';next=cw?actionFor(cw):'Сохранить текущую механику работы.';
    }else if(V.analytics==='pace'){
      title='Темп месяца · добегаем ли до цели';source='Источник: фактические подключения и скорость результата по рабочим дням.';diagnosis='Факт '+f.fact+' из '+f.target+', прогноз '+f.forecast+'.';what='Сравниваем факт, ожидаемый темп и прогноз на конец месяца.';why='Связываем ежедневную работу с итоговым KPI месяца.';next=f.risk?'Вернуться к узкому месту воронки и поднять только отстающий показатель.':'Сохранить текущий темп.';
    }else{
      var rows=[];try{rows=coachScopeRows(monthRows,uid,true);}catch(e){}
      var dates={};rows.forEach(function(r){if(!dates[r.report_date])dates[r.report_date]=[];dates[r.report_date].push(r);});
      var low=0,ok=0;Object.keys(dates).forEach(function(date){var rs=dates[date],vals=activityKeys.filter(function(k){return sum(rs,k+'_plan')>0;}).map(function(k){return pct(sum(rs,k+'_fact'),sum(rs,k+'_plan'));});var sc=vals.length?vals.reduce(function(a,b){return a+b;},0)/vals.length:100;if(sc<70)low++;else ok++;});
      title='Дисциплина · системно ли выполняем план';source='Источник: ежедневные plan/fact. Один слабый день не считаем системной проблемой.';diagnosis='Дней в рабочем темпе: '+ok+', явных провалов: '+low+'.';what='Ищем повторяющиеся отклонения по дням.';why='Отделяем разовую неудачу от системной проблемы.';next=low>=2?'Открыть повторяющийся красный показатель и разобрать причину.':'Продолжить текущий ритм и наблюдать.';
    }
    panel.innerHTML='<h3 style="margin:0">'+h(title)+'</h3><div class="v13-source">'+h(source)+'</div><div class="v13-insight"><b>Диагноз Coach:</b> '+h(diagnosis)+'</div><div class="v13-analytics-actions"><div><h4>Что смотрим</h4><p>'+h(what)+'</p></div><div><h4>Зачем</h4><p>'+h(why)+'</p></div><div><h4>Что дальше</h4><p>'+h(next)+'</p></div></div>';
  }

  function renderReport(){
    if(window.CampBoxReport)window.CampBoxReport.render();
  }

  function updateSide(){
    var sd=document.getElementById('v13SideDate'),sm=document.getElementById('v13SideMonth');
    if(sd&&typeof selectedDate!=='undefined')sd.textContent=selectedDate||'—';
    if(sm&&typeof selectedMonth!=='undefined')sm.textContent=selectedMonth||'—';
  }
  function refresh(){
    if(!V.built)return;updateSide();
    var manager=typeof isManager==='function'&&isManager();
    if((v4Pages.includes(V.view)&&!v4Manager())||(V.view==='v4-results'&&!resultManager())){go('today');return;}
    v4Pages.forEach(function(id){document.querySelectorAll('[data-v13-view="'+id+'"]').forEach(function(b){b.hidden=!v4Manager();});});
    document.querySelectorAll('[data-v13-view="v4-results"],#salesResultHomeEntry').forEach(function(b){b.hidden=!resultManager();});
    document.querySelectorAll('[data-v4-manager-group]').forEach(function(b){b.hidden=!v4Manager();});
    document.querySelectorAll('[data-v13-view="report"]').forEach(function(b){b.style.display='';});
    document.querySelectorAll('.v13-nav [data-v13-view="salary"]').forEach(function(b){b.classList.add('salary-nav-separator');});
    renderMobileNav();renderMoreSheet();
    var more=document.getElementById('v13MobileMore');if(more)more.classList.toggle('open',V.moreOpen);
    var mb=document.getElementById('v13MoreBtn');if(mb)mb.classList.toggle('more-active',V.moreOpen);
    try{refreshTodayOutcomes();renderToday();renderMonth();renderTeam();renderContracts();renderFunnel();renderAnalytics();renderReport();}catch(e){console.error('V13 refresh',e);}
  }

  function patchLiveFunctions(){
    try{
      if(typeof recalc==='function'&&!recalc.__v13){
        var base=recalc;var wrap=function(){var r=base.apply(this,arguments);setTimeout(refresh,0);return r;};wrap.__v13=true;recalc=wrap;
      }
    }catch(e){}
    try{
      if(typeof setCoachUser==='function'&&!setCoachUser.__v13){
        var baseCoach=setCoachUser;var wc=function(v){var r=baseCoach.apply(this,arguments);setTimeout(function(){renderFunnel();renderTeam();},0);return r;};wc.__v13=true;setCoachUser=wc;
      }
    }catch(e){}
  }

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',build);else build();
})();