(() => {
  'use strict';

  const APP_VERSION = '1.2.0-github-test';
  const STORAGE_PREFIX = 'jp_admin_v1_';
  const STATUS_ORDER = ['Poptávka','Domluva','Naplánováno','Probíhá','Dokončeno','Fakturováno','Zaplaceno','Zrušeno'];
  const ACTIVE_STATUSES = ['Poptávka','Domluva','Naplánováno','Probíhá','Dokončeno','Fakturováno'];
  const TAX_YEAR = 2026;
  const TAX_23_THRESHOLD = 1762812;
  const TAX_BASIC_CREDIT = 30840;
  const SOCIAL_DECISION_FULL = 117521;
  const SOCIAL_DECISION_DEDUCTION = 9794;
  const SOCIAL_MIN_ASSESSMENT_FULL = 64644;
  const HEALTH_ASSESSMENT_RATE = 0.50;
  const HEALTH_RATE = 0.135;
  const SOCIAL_ASSESSMENT_RATE = 0.55;
  const SOCIAL_RATE = 0.292;
  let mode = localStorage.getItem(STORAGE_PREFIX + 'mode') || 'test';
  let currentView = 'dashboard';
  let currentJobId = null;
  let pendingPaidJobId = null;

  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const formatMoney = n => new Intl.NumberFormat('cs-CZ',{style:'currency',currency:'CZK',maximumFractionDigits:0}).format(Number(n)||0);
  const formatDate = value => value ? new Intl.DateTimeFormat('cs-CZ').format(new Date(value + (value.length===10?'T12:00:00':''))) : '—';
  const nowIso = () => new Date().toISOString();
  const today = () => new Date().toISOString().slice(0,10);

  function storageKey(){ return STORAGE_PREFIX + mode + '_data'; }
  function defaultTaxSettings(){
    return {source:'records',manualIncome:0,manualExpenses:0,expenseMethod:'actual',activeMonths:12,employmentBase:0,creditAtEmployer:true,healthPaid:0,socialPaid:0,alreadyReserved:0,safetyBuffer:true};
  }
  function normalizeData(data){
    data.counters ||= {jobs:{}};
    data.counters.jobs ||= {};
    data.jobs ||= []; data.income ||= []; data.expenses ||= []; data.history ||= [];
    data.taxSettings = {...defaultTaxSettings(), ...(data.taxSettings||{})};
    return data;
  }
  function emptyData(){
    return { version:APP_VERSION, mode, counters:{jobs:{}}, jobs:[], income:[], expenses:[], history:[], taxSettings:defaultTaxSettings() };
  }
  function demoData(){
    const y = new Date().getFullYear();
    const prefix = mode === 'test' ? `TEST-Z-${y}` : `Z-${y}`;
    const base = emptyData();
    base.counters.jobs[y] = 3;
    base.jobs = [
      {id:crypto.randomUUID(), number:`${prefix}-0001`, customerName:'Petr Novák', phone:'+420 777 111 222', email:'', address:'Jablonec nad Nisou', title:'Oprava a úprava kurníku', category:'Kurníky a chovatelské stavby', status:'Naplánováno', date:shiftDate(2), price:4200, note:'Zpevnit dvířka, opravit pletivo a doplnit nové bidlo.', createdAt:nowIso(), updatedAt:nowIso()},
      {id:crypto.randomUUID(), number:`${prefix}-0002`, customerName:'Jana Svobodová', phone:'+420 777 333 444', email:'jana@example.cz', address:'Liberec', title:'Montáž polic a garnýže', category:'Drobné opravy a montáže', status:'Domluva', date:shiftDate(5), price:1800, note:'Cena domluvena po zaslaných fotografiích.', createdAt:nowIso(), updatedAt:nowIso()},
      {id:crypto.randomUUID(), number:`${prefix}-0003`, customerName:'Miroslav Dvořák', phone:'+420 777 555 666', email:'', address:'Rychnov u Jablonce nad Nisou', title:'Výroba jednoduchého výběhu', category:'Kurníky a chovatelské stavby', status:'Poptávka', date:'', price:0, note:'Nejdřív zaměření a návrh řešení.', createdAt:nowIso(), updatedAt:nowIso()}
    ];
    if(mode==='test'){
      base.expenses = [{id:crypto.randomUUID(),date:today(),jobId:base.jobs[0].id,category:'Materiál',description:'Pletivo a vruty – test',amount:780,createdAt:nowIso()}];
      base.history = [{id:crypto.randomUUID(),ts:nowIso(),type:'system',title:'Vytvořena testovací databáze',description:'Ukázkové záznamy jsou oddělené od ostrých dat.'}];
    }
    return base;
  }
  function shiftDate(days){ const d=new Date(); d.setDate(d.getDate()+days); return d.toISOString().slice(0,10); }
  function loadData(){
    const raw = localStorage.getItem(storageKey());
    if(raw){ try{return normalizeData(JSON.parse(raw));}catch(e){} }
    const data = normalizeData(mode === 'test' ? demoData() : emptyData());
    saveData(data); return data;
  }
  function saveData(data){ data=normalizeData(data); data.version=APP_VERSION; data.mode=mode; localStorage.setItem(storageKey(), JSON.stringify(data)); }
  function mutate(mutator){ const data=loadData(); mutator(data); saveData(data); renderAll(); }
  function logHistory(data,title,description,type='change'){
    data.history.unshift({id:crypto.randomUUID(),ts:nowIso(),type,title,description});
    data.history = data.history.slice(0,5000);
  }
  function nextJobNumber(data){
    const y=new Date().getFullYear(); data.counters.jobs[y]=(data.counters.jobs[y]||0)+1;
    const seq=String(data.counters.jobs[y]).padStart(4,'0');
    return mode==='test' ? `TEST-Z-${y}-${seq}` : `Z-${y}-${seq}`;
  }
  function jobById(data,id){return data.jobs.find(j=>j.id===id)}
  function jobIncomeTotal(data,id){return data.income.filter(x=>x.jobId===id).reduce((s,x)=>s+Number(x.amount||0),0)}
  function jobOutstanding(data,job){return Math.max(0,Number(job.price||0)-jobIncomeTotal(data,job.id))}
  function customerKey(job){return `${job.customerName}|${job.phone}`.toLowerCase()}

  function showView(view){
    currentView=view; $$('.view').forEach(v=>v.classList.remove('active'));
    const el=$(`#view-${view}`); if(el) el.classList.add('active');
    $$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
    const titles={dashboard:'Přehled',jobs:'Zakázky',customers:'Zákazníci',invoices:'Faktury',income:'Příjmy',expenses:'Výdaje',tax:'Daňová rezerva',history:'Historie změn',export:'Export / záloha','job-detail':'Detail zakázky'};
    $('#pageTitle').textContent=titles[view]||'Administrace';
    window.scrollTo({top:0,behavior:'smooth'});
    if(innerWidth<760) $('#sidebar').classList.remove('open');
  }

  function renderMode(){
    const test=mode==='test';
    $('#modeLabel').textContent=test?'TESTOVACÍ':'OSTRÝ';
    $('#modePill').textContent=test?'TEST':'OSTRÁ DATA';
    $('#modePill').style.cssText=test?'':'background:#e7f4eb;border-color:#cbe4d3;color:#28603a';
    $('#modeToggle').classList.toggle('live',!test);
    const info=$('#modeInfo');
    info.className='alert '+(test?'test-alert':'live-alert');
    info.innerHTML=test?'<strong>Testovací režim je zapnutý.</strong> Záznamy používají vlastní řadu TEST a nikdy se nezapočítají do ostrých financí.':'<strong>Ostrý režim.</strong> Toto jsou skutečná data. Čísla zakázek se po přidělení znovu nepoužívají.';
  }

  function renderDashboard(){
    const d=loadData(); const month=today().slice(0,7);
    const active=d.jobs.filter(j=>ACTIVE_STATUSES.includes(j.status));
    const monthIncome=d.income.filter(x=>x.date?.startsWith(month)).reduce((s,x)=>s+Number(x.amount||0),0);
    const monthExpenses=d.expenses.filter(x=>x.date?.startsWith(month)).reduce((s,x)=>s+Number(x.amount||0),0);
    const unpaidJobs=d.jobs.filter(j=>j.status==='Fakturováno' && jobOutstanding(d,j)>0);
    const unpaid=unpaidJobs.reduce((s,j)=>s+jobOutstanding(d,j),0);
    $('#statActiveJobs').textContent=active.length;
    $('#statActiveJobsSub').textContent=`${d.jobs.filter(j=>j.status==='Naplánováno').length} naplánováno`;
    $('#statUnpaid').textContent=formatMoney(unpaid); $('#statUnpaidSub').textContent=`${unpaidJobs.length} zakázek`;
    $('#statMonthIncome').textContent=formatMoney(monthIncome); $('#statMonthExpenses').textContent=formatMoney(monthExpenses);

    const upcoming=d.jobs.filter(j=>j.date && !['Zaplaceno','Zrušeno'].includes(j.status)).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,6);
    $('#upcomingJobsBody').innerHTML=upcoming.map(job=>`<tr><td><button class="link-button job-number" data-open-job="${job.id}">${esc(job.number)}</button></td><td>${esc(job.customerName)}<span class="subtext">${esc(job.title)}</span></td><td>${formatDate(job.date)}</td><td><span class="badge" data-status="${esc(job.status)}">${esc(job.status)}</span></td><td>${job.price?formatMoney(job.price):'—'}</td></tr>`).join('');
    $('#upcomingEmpty').classList.toggle('show',!upcoming.length);

    const attention=[];
    d.jobs.filter(j=>j.status==='Poptávka').slice(0,3).forEach(j=>attention.push({title:`${j.number}: čeká na domluvu`,sub:j.customerName}));
    d.jobs.filter(j=>j.status==='Dokončeno').slice(0,3).forEach(j=>attention.push({title:`${j.number}: dokončeno bez faktury`,sub:j.customerName}));
    d.jobs.filter(j=>j.status==='Fakturováno').slice(0,3).forEach(j=>attention.push({title:`${j.number}: čeká na platbu`,sub:j.customerName}));
    if(!attention.length) attention.push({title:'Nic urgentního',sub:'Aktuálně není potřeba žádný zásah.'});
    $('#attentionList').innerHTML=attention.slice(0,6).map(x=>`<div class="attention-item"><i class="attention-dot"></i><div><b>${esc(x.title)}</b><span>${esc(x.sub)}</span></div></div>`).join('');
    renderHistoryInto('#recentHistory',d.history.slice(0,6));
  }

  function renderJobs(){
    const d=loadData(); $('#jobsCount').textContent=d.jobs.length;
    const q=($('#jobSearch').value||'').toLowerCase().trim(), status=$('#jobStatusFilter').value;
    const jobs=d.jobs.filter(j=>(!status||j.status===status)&&(!q||[j.number,j.customerName,j.phone,j.address,j.title,j.category].join(' ').toLowerCase().includes(q))).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
    $('#jobsBody').innerHTML=jobs.map(j=>`<tr><td><span class="job-number">${esc(j.number)}</span></td><td><strong>${esc(j.customerName)}</strong><span class="subtext">${esc(j.title)} • ${esc(j.address)}</span></td><td>${formatDate(j.date)}</td><td><span class="badge" data-status="${esc(j.status)}">${esc(j.status)}</span></td><td>${j.price?formatMoney(j.price):'—'}</td><td><button class="row-button" data-open-job="${j.id}">Detail</button></td></tr>`).join('');
    $('#jobsEmpty').classList.toggle('show',!jobs.length);
  }

  function renderCustomers(){
    const d=loadData(), map=new Map();
    d.jobs.forEach(j=>{const key=customerKey(j); if(!map.has(key)) map.set(key,{name:j.customerName,phone:j.phone,email:j.email,address:j.address,jobs:[]}); map.get(key).jobs.push(j)});
    const arr=[...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'cs'));
    $('#customersGrid').innerHTML=arr.map(c=>`<article class="customer-card"><h3>${esc(c.name)}</h3><p>${esc(c.phone)}${c.email?'<br>'+esc(c.email):''}<br>${esc(c.address)}</p><div class="customer-meta"><span>${c.jobs.length} zakázek</span><span>${formatMoney(c.jobs.reduce((s,j)=>s+Number(j.price||0),0))}</span></div></article>`).join('');
    $('#customersEmpty').classList.toggle('show',!arr.length);
  }

  function renderMoney(){
    const d=loadData();
    $('#incomeBody').innerHTML=d.income.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(x=>`<tr><td>${formatDate(x.date)}</td><td>${jobLabel(d,x.jobId)}</td><td>${esc(x.description)}</td><td>${esc(x.category)}</td><td><strong>${formatMoney(x.amount)}</strong></td></tr>`).join('');
    $('#incomeEmpty').classList.toggle('show',!d.income.length);
    $('#expensesBody').innerHTML=d.expenses.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(x=>`<tr><td>${formatDate(x.date)}</td><td>${jobLabel(d,x.jobId)}</td><td>${esc(x.category)}</td><td>${esc(x.description)}</td><td><strong>${formatMoney(x.amount)}</strong></td></tr>`).join('');
    $('#expensesEmpty').classList.toggle('show',!d.expenses.length);
  }
  function jobLabel(d,id){const j=jobById(d,id);return j?`<span class="job-number">${esc(j.number)}</span>`:'—'}

  function annualTaxBeforeCredit(base){
    base=Math.max(0,Number(base)||0);
    return Math.min(base,TAX_23_THRESHOLD)*0.15 + Math.max(0,base-TAX_23_THRESHOLD)*0.23;
  }
  function calculateTaxReserve(data){
    const st={...defaultTaxSettings(),...(data.taxSettings||{})};
    const recordedIncome=data.income.reduce((sum,x)=>sum+Number(x.amount||0),0);
    const recordedExpenses=data.expenses.reduce((sum,x)=>sum+Number(x.amount||0),0);
    const income=st.source==='manual'?Math.max(0,Number(st.manualIncome)||0):recordedIncome;
    const actualExpenses=st.source==='manual'?Math.max(0,Number(st.manualExpenses)||0):recordedExpenses;
    let deductibleExpenses=actualExpenses;
    if(st.expenseMethod!=='actual') deductibleExpenses=income*(Number(st.expenseMethod)||0)/100;
    deductibleExpenses=Math.min(income,Math.max(0,deductibleExpenses));
    const profit=Math.max(0,income-deductibleExpenses);
    const months=Math.max(1,Math.min(12,Math.round(Number(st.activeMonths)||12)));
    const inactive=12-months;
    const socialThreshold=Math.max(0,SOCIAL_DECISION_FULL-SOCIAL_DECISION_DEDUCTION*inactive);
    const socialMinAssessment=Math.max(0,SOCIAL_MIN_ASSESSMENT_FULL/12*months);

    const employmentBase=Math.max(0,Number(st.employmentBase)||0);
    let incomeTax=0;
    if(st.creditAtEmployer){
      // Sleva je považována za využitou u zaměstnavatele. Podnikání proto přidává daň podle mezní sazby.
      incomeTax=Math.max(0,annualTaxBeforeCredit(employmentBase+profit)-annualTaxBeforeCredit(employmentBase));
    }else{
      const combined=Math.max(0,annualTaxBeforeCredit(employmentBase+profit)-TAX_BASIC_CREDIT);
      const employmentOnly=Math.max(0,annualTaxBeforeCredit(employmentBase)-TAX_BASIC_CREDIT);
      incomeTax=Math.max(0,combined-employmentOnly);
    }

    const healthGross=profit*HEALTH_ASSESSMENT_RATE*HEALTH_RATE;
    const health=Math.max(0,healthGross-Math.max(0,Number(st.healthPaid)||0));

    const socialMandatory=profit>=socialThreshold && profit>0;
    let socialGross=0;
    if(socialMandatory){
      const assessment=Math.max(profit*SOCIAL_ASSESSMENT_RATE,socialMinAssessment);
      socialGross=assessment*SOCIAL_RATE;
    }
    const social=Math.max(0,socialGross-Math.max(0,Number(st.socialPaid)||0));
    const obligations=Math.max(0,incomeTax)+health+social;
    const buffer=st.safetyBuffer?obligations*0.10:0;
    const recommended=obligations+buffer;
    const reserved=Math.max(0,Number(st.alreadyReserved)||0);
    const reserveRate=income>0?recommended/income:0;
    return {st,recordedIncome,recordedExpenses,income,actualExpenses,deductibleExpenses,profit,months,socialThreshold,socialMandatory,incomeTax,healthGross,health,socialGross,social,buffer,recommended,reserved,stillToReserve:Math.max(0,recommended-reserved),employmentBase,reserveRate};
  }
  function renderTax(){
    if(!$('#taxForm')) return;
    const d=loadData(); const r=calculateTaxReserve(d); const st=r.st;
    $('#taxRecordedIncome').textContent=formatMoney(r.recordedIncome);
    $('#taxRecordedExpenses').textContent=formatMoney(r.recordedExpenses);
    $('#taxSource').value=st.source;
    $('#taxManualIncome').value=st.manualIncome||'';
    $('#taxManualExpenses').value=st.manualExpenses||'';
    $('#taxExpenseMethod').value=st.expenseMethod;
    $('#taxActiveMonths').value=st.activeMonths;
    $('#taxEmploymentBase').value=st.employmentBase||'';
    $('#taxCreditAtEmployer').checked=!!st.creditAtEmployer;
    $('#taxHealthPaid').value=st.healthPaid||0;
    $('#taxSocialPaid').value=st.socialPaid||0;
    $('#taxAlreadyReserved').value=st.alreadyReserved||0;
    $('#taxSafetyBuffer').checked=!!st.safetyBuffer;
    $('#taxManualFields').classList.toggle('hidden',st.source!=='manual');

    $('#taxRecommendedReserve').textContent=formatMoney(Math.ceil(r.recommended));
    $('#taxStillToReserve').textContent=formatMoney(Math.ceil(r.stillToReserve));
    $('#taxReserveCaption').textContent=st.safetyBuffer?'včetně 10% bezpečnostního polštáře':'bez bezpečnostního polštáře';
    $('#taxReserveRate').textContent=(r.reserveRate*100).toLocaleString('cs-CZ',{maximumFractionDigits:1})+' %';
    $('#taxPerThousand').textContent=formatMoney(Math.ceil(r.reserveRate*1000))+' z každých 1 000 Kč';
    $('#taxIncomeTax').textContent=formatMoney(Math.ceil(r.incomeTax));
    $('#taxHealth').textContent=formatMoney(Math.ceil(r.health));
    $('#taxSocial').textContent=formatMoney(Math.ceil(r.social));
    $('#taxBuffer').textContent=formatMoney(Math.ceil(r.buffer));
    $('#taxCalcIncome').textContent=formatMoney(r.income);
    $('#taxCalcExpenses').textContent=formatMoney(r.deductibleExpenses);
    $('#taxProfit').textContent=formatMoney(r.profit);
    $('#taxSocialThreshold').textContent=formatMoney(Math.round(r.socialThreshold));
    $('#taxSocialStatus').className='tax-status '+(r.socialMandatory?'warning':'ok');
    $('#taxSocialStatus').innerHTML=r.socialMandatory
      ? `<strong>Sociální pojištění vychází k doplacení.</strong><span>Daňový základ ${formatMoney(r.profit)} dosahuje rozhodné částky ${formatMoney(Math.round(r.socialThreshold))} pro ${r.months} měsíců činnosti.</span>`
      : `<strong>Sociální pojištění zatím nevychází.</strong><span>Daňový základ ${formatMoney(r.profit)} je pod rozhodnou částkou ${formatMoney(Math.round(r.socialThreshold))} pro ${r.months} měsíců činnosti.</span>`;
    $('#taxIncomeTaxNote').textContent=r.employmentBase>0?'počítá i vliv ročního základu ze zaměstnání':'počítá 15% sazbu; 23% hranice bez zadaného zaměstnání nemusí být zachycena';
    $('#taxSocialNote').textContent=`po odečtení zadaných záloh • ${r.months} měsíců činnosti`;
  }
  function saveTaxSettingsFromForm(){
    const d=loadData();
    d.taxSettings={
      source:$('#taxSource').value,
      manualIncome:Number($('#taxManualIncome').value||0),
      manualExpenses:Number($('#taxManualExpenses').value||0),
      expenseMethod:$('#taxExpenseMethod').value,
      activeMonths:Math.max(1,Math.min(12,Number($('#taxActiveMonths').value||12))),
      employmentBase:Number($('#taxEmploymentBase').value||0),
      creditAtEmployer:$('#taxCreditAtEmployer').checked,
      healthPaid:Number($('#taxHealthPaid').value||0),
      socialPaid:Number($('#taxSocialPaid').value||0),
      alreadyReserved:Number($('#taxAlreadyReserved').value||0),
      safetyBuffer:$('#taxSafetyBuffer').checked
    };
    saveData(d); renderTax();
  }

  function renderHistory(){renderHistoryInto('#historyList',loadData().history)}
  function renderHistoryInto(sel,items){
    const el=$(sel); if(!items.length){el.innerHTML='<div class="empty show">Zatím bez záznamů historie.</div>';return}
    el.innerHTML=items.map(x=>`<div class="timeline-item"><i class="timeline-dot"></i><div><strong>${esc(x.title)}</strong><p>${esc(x.description||'')}</p></div><time>${new Intl.DateTimeFormat('cs-CZ',{dateStyle:'short',timeStyle:'short'}).format(new Date(x.ts))}</time></div>`).join('');
  }

  function renderJobDetail(){
    if(!currentJobId) return; const d=loadData(), j=jobById(d,currentJobId); if(!j){showView('jobs');return}
    const expenses=d.expenses.filter(x=>x.jobId===j.id).reduce((s,x)=>s+Number(x.amount||0),0);
    const income=jobIncomeTotal(d,j.id);
    const outstanding=Math.max(0,Number(j.price||0)-income);
    $('#jobDetail').innerHTML=`
      <div class="detail-head"><div><p class="eyebrow">${esc(j.number)}</p><h2>${esc(j.title)}</h2><p>${esc(j.customerName)} • ${esc(j.address)}</p></div><span class="badge" data-status="${esc(j.status)}">${esc(j.status)}</span></div>
      <div class="detail-grid"><div>
        <section class="detail-card"><h3>Průběh zakázky</h3><div class="status-stepper">${STATUS_ORDER.map(s=>`<button class="${s===j.status?'current':''}" data-set-status="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>
        <section class="detail-card"><h3>Údaje o zakázce</h3><div class="info-grid"><div class="info-item"><span>Zákazník</span><strong>${esc(j.customerName)}</strong></div><div class="info-item"><span>Telefon</span><strong>${esc(j.phone)}</strong></div><div class="info-item"><span>E-mail</span><strong>${esc(j.email||'—')}</strong></div><div class="info-item"><span>Adresa</span><strong>${esc(j.address)}</strong></div><div class="info-item"><span>Typ práce</span><strong>${esc(j.category)}</strong></div><div class="info-item"><span>Termín</span><strong>${formatDate(j.date)}</strong></div></div></section>
        <section class="detail-card"><h3>Poznámka / domluvený rozsah</h3><div class="note-box">${esc(j.note||'Bez poznámky.')}</div></section>
      </div><div>
        <section class="detail-card"><h3>Finance zakázky</h3><div class="money-summary"><div><span>Dohodnutá cena</span><strong>${j.price?formatMoney(j.price):'—'}</strong></div><div><span>Výdaje</span><strong>${formatMoney(expenses)}</strong></div><div><span>Přijaté platby</span><strong>${formatMoney(income)}</strong></div><div><span>Zbývá zaplatit</span><strong>${j.price?formatMoney(outstanding):'—'}</strong></div></div></section>
        <section class="detail-card"><h3>Navazující doklady</h3><p class="panel-intro">Faktura bude ve 2. fázi vytvořena přímo odsud a ponese vlastní číslo.</p><div class="detail-actions"><button class="button secondary small" disabled>Vytvořit fakturu</button><button class="button secondary small" data-money="income">Přidat platbu</button><button class="button secondary small" data-money="expense">Přidat výdaj</button></div></section>
        <section class="detail-card"><h3>Bezpečnost záznamu</h3><p class="panel-intro">Číslo <strong>${esc(j.number)}</strong> už nebude nikdy přiděleno jiné zakázce. Zrušené zakázky zůstávají v evidenci se stavem Zrušeno.</p></section>
      </div></div>`;
  }

  function renderAll(){ renderMode(); renderDashboard(); renderJobs(); renderCustomers(); renderMoney(); renderTax(); renderHistory(); if(currentView==='job-detail') renderJobDetail(); populateMoneyJobs(); }

  function openJob(id){ currentJobId=id; renderJobDetail(); showView('job-detail'); }
  function populateMoneyJobs(){const d=loadData(); const sel=$('#moneyJobSelect'); const current=sel.value; sel.innerHTML='<option value="">Bez vazby na zakázku</option>'+d.jobs.map(j=>`<option value="${j.id}">${esc(j.number)} – ${esc(j.customerName)}</option>`).join(''); sel.value=current;}
  function openMoney(kind,jobId='',options={}){
    $('#moneyForm').reset();
    $('#moneyKind').value=kind;
    $('#moneyTitle').textContent=options.title || (kind==='income'?'Přidat přijatou platbu':'Přidat výdaj');
    $('#moneyEyebrow').textContent=kind==='income'?'Příjem':'Výdaj';
    const cat=$('#moneyCategory'); cat.innerHTML=(kind==='income'?['Převod','Hotovost','Jiné']:['Materiál','Doprava / PHM','Nářadí a vybavení','Služba','Ostatní']).map(x=>`<option>${x}</option>`).join('');
    $('#moneyForm [name=date]').value=today();
    populateMoneyJobs();
    $('#moneyJobSelect').value=jobId||'';
    if(options.description) $('#moneyForm [name=description]').value=options.description;
    if(options.amount!==undefined && options.amount!==null && options.amount!=='') $('#moneyForm [name=amount]').value=options.amount;
    $('#moneyModal').showModal();
  }

  function requestPaidStatus(jobId){
    const d=loadData(), j=jobById(d,jobId); if(!j) return;
    const income=jobIncomeTotal(d,j.id), price=Number(j.price||0), outstanding=Math.max(0,price-income);
    if((price>0 && outstanding<=0) || (price<=0 && income>0)){
      mutate(data=>{const job=jobById(data,jobId);const old=job.status;job.status='Zaplaceno';job.updatedAt=nowIso();logHistory(data,`${job.number}: změna stavu`,`${old} → Zaplaceno (platba již evidována)`,'job')});
      toast('Zakázka je označena jako zaplacená.');
      return;
    }
    pendingPaidJobId=jobId;
    openMoney('income',jobId,{title:'Zapsat platbu a označit jako zaplaceno',description:`Úhrada zakázky ${j.number}`,amount:price>0?outstanding:''});
    toast('Pro stav Zaplaceno je potřeba evidovat přijatou platbu.');
  }

  function exportFile(name,content,type){const blob=new Blob([content],{type});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
  function esc(v){return String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
  function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2200)}

  document.addEventListener('click',e=>{
    const nav=e.target.closest('[data-view]'); if(nav) showView(nav.dataset.view);
    const go=e.target.closest('[data-go]'); if(go) showView(go.dataset.go);
    const job=e.target.closest('[data-open-job]'); if(job) openJob(job.dataset.openJob);
    const close=e.target.closest('[data-close]'); if(close){ if(close.dataset.close==='moneyModal') pendingPaidJobId=null; $('#'+close.dataset.close).close(); }
    const status=e.target.closest('[data-set-status]'); if(status&&currentJobId){ const next=status.dataset.setStatus; if(next==='Zaplaceno'){requestPaidStatus(currentJobId)}else{mutate(d=>{const j=jobById(d,currentJobId);const old=j.status;j.status=next;j.updatedAt=nowIso();logHistory(d,`${j.number}: změna stavu`,`${old} → ${next}`,'job')}); toast('Stav zakázky byl změněn.'); renderJobDetail();} }
    const money=e.target.closest('[data-money]'); if(money){pendingPaidJobId=null;openMoney(money.dataset.money,currentJobId||'');}
  });

  $('#newJobButton').addEventListener('click',()=>{$('#jobForm').reset();$('#jobModal').showModal()});
  $('#jobForm').addEventListener('submit',e=>{e.preventDefault(); const fd=new FormData(e.currentTarget); mutate(d=>{const number=nextJobNumber(d);const job={id:crypto.randomUUID(),number,customerName:fd.get('customerName').trim(),phone:fd.get('phone').trim(),email:fd.get('email').trim(),address:fd.get('address').trim(),title:fd.get('title').trim(),category:fd.get('category'),status:fd.get('status'),date:fd.get('date'),price:Number(fd.get('price')||0),note:fd.get('note').trim(),createdAt:nowIso(),updatedAt:nowIso()};d.jobs.push(job);logHistory(d,`${number}: vytvořena zakázka`,`${job.customerName} – ${job.title}`,'job')});$('#jobModal').close();toast('Zakázka byla vytvořena.');showView('jobs')});

  $('#addIncomeButton').addEventListener('click',()=>{pendingPaidJobId=null;openMoney('income')});
  $('#addExpenseButton').addEventListener('click',()=>{pendingPaidJobId=null;openMoney('expense')});
  $('#moneyModal').addEventListener('close',()=>{pendingPaidJobId=null});
  $('#moneyForm').addEventListener('submit',e=>{
    e.preventDefault();
    const fd=new FormData(e.currentTarget),kind=fd.get('kind'),amount=Number(fd.get('amount'));
    if(!(amount>0)){toast('Částka musí být vyšší než 0 Kč.');return;}
    let paymentCompletedJob=false, partialPayment=false;
    mutate(d=>{
      const rec={id:crypto.randomUUID(),date:fd.get('date'),jobId:fd.get('jobId'),category:fd.get('category'),description:fd.get('description').trim(),amount,createdAt:nowIso()};
      (kind==='income'?d.income:d.expenses).push(rec);
      const j=jobById(d,rec.jobId);
      logHistory(d,kind==='income'?'Přidána platba':'Přidán výdaj',`${j?j.number+' • ':''}${rec.description} • ${formatMoney(rec.amount)}`,'finance');
      if(kind==='income'&&j){
        const total=jobIncomeTotal(d,j.id),price=Number(j.price||0);
        const shouldMarkPaid=(price>0&&total>=price)||(price<=0&&pendingPaidJobId===j.id&&total>0);
        if(shouldMarkPaid&&j.status!=='Zaplaceno'){
          const old=j.status;j.status='Zaplaceno';j.updatedAt=nowIso();
          logHistory(d,`${j.number}: změna stavu`,`${old} → Zaplaceno (evidována platba ${formatMoney(total)})`,'job');
          paymentCompletedJob=true;
        }else if(pendingPaidJobId===j.id&&!shouldMarkPaid){partialPayment=true;}
      }
    });
    pendingPaidJobId=null;
    $('#moneyModal').close();
    toast(paymentCompletedJob?'Platba uložena a zakázka označena jako Zaplaceno.':partialPayment?'Platba uložena. Do úplného zaplacení ještě část zbývá.':'Finanční záznam byl uložen.');
  });

  $('#taxForm').addEventListener('submit',e=>{e.preventDefault();saveTaxSettingsFromForm();toast('Daňová rezerva byla přepočítána.');});
  ['taxSource','taxExpenseMethod','taxActiveMonths','taxEmploymentBase','taxCreditAtEmployer','taxHealthPaid','taxSocialPaid','taxAlreadyReserved','taxSafetyBuffer','taxManualIncome','taxManualExpenses'].forEach(id=>{
    $('#'+id)?.addEventListener(id==='taxSource'||id==='taxExpenseMethod'?'change':'input',()=>{saveTaxSettingsFromForm();});
  });
  $('#taxCreditAtEmployer')?.addEventListener('change',saveTaxSettingsFromForm);
  $('#taxSafetyBuffer')?.addEventListener('change',saveTaxSettingsFromForm);

  $('#jobSearch').addEventListener('input',renderJobs); $('#jobStatusFilter').addEventListener('change',renderJobs);
  $('#modeToggle').addEventListener('click',()=>{mode=mode==='test'?'live':'test';localStorage.setItem(STORAGE_PREFIX+'mode',mode);currentJobId=null;renderAll();showView('dashboard');toast(mode==='test'?'Přepnuto na testovací data.':'Přepnuto na ostrá data.')});
  $('#menuButton').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
  $('#backToJobs').addEventListener('click',()=>showView('jobs'));

  $('#exportJsonButton').addEventListener('click',()=>{const d=loadData();exportFile(`jizersky-partak-${mode}-zaloha-${today()}.json`,JSON.stringify(d,null,2),'application/json;charset=utf-8');logOnly('Exportována JSON záloha','Stažena kompletní záloha aktuálního režimu.');});
  $('#exportCsvButton').addEventListener('click',()=>{const d=loadData();const cols=['Číslo zakázky','Zákazník','Telefon','E-mail','Adresa','Práce','Kategorie','Stav','Termín','Cena'];const rows=d.jobs.map(j=>[j.number,j.customerName,j.phone,j.email,j.address,j.title,j.category,j.status,j.date,j.price].map(csvCell).join(';'));exportFile(`jizersky-partak-${mode}-zakazky-${today()}.csv`,'\ufeff'+[cols.join(';'),...rows].join('\n'),'text/csv;charset=utf-8');logOnly('Exportovány zakázky CSV','Stažen CSV export aktuálního režimu.');});
  function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}
  function logOnly(title,description){const d=loadData();logHistory(d,title,description,'export');saveData(d);renderHistory();renderDashboard();toast(title)}
  $('#resetDataButton').addEventListener('click',()=>{if(!confirm(`Opravdu resetovat ${mode==='test'?'TESTOVACÍ':'OSTRÝ'} režim?`))return;if(mode==='live'&&!confirm('Jde o OSTRÁ DATA. Potvrďte ještě jednou jejich vymazání.'))return;localStorage.removeItem(storageKey());renderAll();toast('Aktuální režim byl resetován.')});

  renderAll(); showView('dashboard');
})();
