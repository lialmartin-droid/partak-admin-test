(() => {
  'use strict';

  const APP_VERSION = '2.2.0-cloud-test';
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
  let inquiriesCache = [];
  let inquiriesLoaded = false;
  let currentInquiryId = null;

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
  function defaultCompanySettings(){
    return {brandName:'Jizerský parťák',legalName:'',ico:'',dic:'',street:'',zip:'',city:'',phone:'',email:'',vatStatus:'unknown',defaultDueDays:14,defaultPaymentMethod:'Převodem',bankAccount:'',iban:'',bic:'',invoiceFooter:''};
  }
  function companySettingsKey(){ return STORAGE_PREFIX + 'company_settings'; }
  function loadCompanySettings(){
    const raw=localStorage.getItem(companySettingsKey());
    if(!raw) return defaultCompanySettings();
    try{return {...defaultCompanySettings(),...JSON.parse(raw)}}catch(e){return defaultCompanySettings()}
  }
  function saveCompanySettings(settings){
    const merged={...defaultCompanySettings(),...settings};
    localStorage.setItem(companySettingsKey(),JSON.stringify(merged));
    window.JPCloud?.scheduleCompanySync?.(merged);
  }
  function companyMissing(settings=loadCompanySettings()){
    const missing=[];
    if(!settings.legalName.trim()) missing.push('jméno / název podnikatele');
    if(!settings.ico.trim()) missing.push('IČO');
    if(!settings.street.trim()) missing.push('ulice a číslo');
    if(!settings.zip.trim()) missing.push('PSČ');
    if(!settings.city.trim()) missing.push('město');
    if(settings.defaultPaymentMethod==='Převodem' && !settings.bankAccount.trim() && !settings.iban.trim()) missing.push('bankovní účet nebo IBAN');
    return missing;
  }
  function supplierSnapshot(settings=loadCompanySettings()){ return JSON.parse(JSON.stringify(settings)); }
  function buyerSnapshot(job){ return {name:job?.customerName||'',address:job?.address||'',email:job?.email||'',phone:job?.phone||''}; }
  function normalizeData(data){
    data.counters ||= {jobs:{},invoices:{}};
    data.counters.jobs ||= {}; data.counters.invoices ||= {};
    data.jobs ||= []; data.income ||= []; data.expenses ||= []; data.materials ||= []; data.invoices ||= []; data.history ||= [];
    data.taxSettings = {...defaultTaxSettings(), ...(data.taxSettings||{})};
    return data;
  }
  function emptyData(){
    return { version:APP_VERSION, mode, counters:{jobs:{},invoices:{}}, jobs:[], income:[], expenses:[], materials:[], invoices:[], history:[], taxSettings:defaultTaxSettings() };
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
  function saveData(data){
    data=normalizeData(data); data.version=APP_VERSION; data.mode=mode;
    localStorage.setItem(storageKey(), JSON.stringify(data));
    window.JPCloud?.scheduleDataSync?.(mode,data);
  }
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
  function nextInvoiceNumber(data){
    const y=new Date().getFullYear(); data.counters.invoices[y]=(data.counters.invoices[y]||0)+1;
    const seq=String(data.counters.invoices[y]).padStart(4,'0');
    return mode==='test' ? `TEST-F-${y}-${seq}` : `F-${y}-${seq}`;
  }
  function jobById(data,id){return data.jobs.find(j=>j.id===id)}
  function invoiceById(data,id){return data.invoices.find(x=>x.id===id)}
  function jobIncomeTotal(data,id){return data.income.filter(x=>x.jobId===id).reduce((s,x)=>s+Number(x.amount||0),0)}
  function invoicePaidTotal(data,id){return data.income.filter(x=>x.invoiceId===id).reduce((s,x)=>s+Number(x.amount||0),0)}
  function invoiceOutstanding(data,inv){return Math.max(0,Number(inv.total||0)-invoicePaidTotal(data,inv.id))}
  function jobInvoiceTotal(data,id){return data.invoices.filter(x=>x.jobId===id&&x.status!=='Stornována').reduce((s,x)=>s+Number(x.total||0),0)}
  function jobOutstanding(data,job){const billed=jobInvoiceTotal(data,job.id);const base=billed>0?billed:Number(job.price||0);return Math.max(0,base-jobIncomeTotal(data,job.id))}
  function customerKey(job){return `${job.customerName}|${job.phone}`.toLowerCase()}
  function invoiceState(data,inv){
    if(inv.status==='Stornována') return 'Stornována';
    const paid=invoicePaidTotal(data,inv.id);
    if(paid>=Number(inv.total||0)&&Number(inv.total||0)>0) return 'Zaplaceno';
    if(inv.dueDate && inv.dueDate<today()) return 'Po splatnosti';
    return 'Vystaveno';
  }
  function invoiceVariableSymbol(inv){
    if(inv.variableSymbol) return String(inv.variableSymbol);
    const digits=String(inv.number||'').replace(/\D/g,'');
    return digits.slice(-10) || '';
  }
  function normalizedIban(value){ return String(value||'').replace(/\s+/g,'').toUpperCase(); }
  function isValidIban(value){
    const iban=normalizedIban(value);
    if(!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
    const rearranged=iban.slice(4)+iban.slice(0,4);
    let remainder=0;
    for(const ch of rearranged){
      const part=/\d/.test(ch)?ch:String(ch.charCodeAt(0)-55);
      for(const digit of part) remainder=(remainder*10+Number(digit))%97;
    }
    return remainder===1;
  }
  function buildSpayd(inv,supplier){
    const iban=normalizedIban(supplier?.iban); if(!isValidIban(iban)) return '';
    const amount=Number(inv.total||0).toFixed(2);
    const vs=invoiceVariableSymbol(inv);
    const msg=`Jizersky partak ${inv.number}`.replace(/[*]/g,' ').slice(0,60);
    return `SPD*1.0*ACC:${iban}*AM:${amount}*CC:CZK${vs?`*X-VS:${vs}`:''}*MSG:${msg}`;
  }
  function qrDataUrl(text){
    if(!text || typeof window.qrcode!=='function') return '';
    try{const qr=window.qrcode(0,'M');qr.addData(text);qr.make();return qr.createDataURL(5,1)}catch(e){return ''}
  }

  function showView(view){
    currentView=view; $$('.view').forEach(v=>v.classList.remove('active'));
    const el=$(`#view-${view}`); if(el) el.classList.add('active');
    $$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
    const titles={dashboard:'Přehled',inquiries:'Poptávky',jobs:'Zakázky',customers:'Zákazníci',invoices:'Faktury',income:'Příjmy',expenses:'Výdaje',tax:'Daňová rezerva',settings:'Nastavení firmy',history:'Historie změn',export:'Export / záloha','job-detail':'Detail zakázky'};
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
    const unpaidInvoices=d.invoices.filter(inv=>inv.status!=='Stornována' && invoiceOutstanding(d,inv)>0);
    const overdueInvoices=unpaidInvoices.filter(inv=>invoiceState(d,inv)==='Po splatnosti');
    const unpaid=unpaidInvoices.reduce((sum,inv)=>sum+invoiceOutstanding(d,inv),0);
    const overdueAmount=overdueInvoices.reduce((sum,inv)=>sum+invoiceOutstanding(d,inv),0);
    $('#statActiveJobs').textContent=active.length;
    $('#statActiveJobsSub').textContent=`${d.jobs.filter(j=>j.status==='Naplánováno').length} naplánováno`;
    $('#statUnpaid').textContent=formatMoney(unpaid); $('#statUnpaidSub').textContent=`${unpaidInvoices.length} faktur${overdueInvoices.length?` • ${overdueInvoices.length} po splatnosti`:''}`;
    const overdueBanner=$('#overdueBanner');
    overdueBanner.hidden=!overdueInvoices.length;
    if(overdueInvoices.length){
      $('#overdueBannerTitle').textContent=`${overdueInvoices.length} ${overdueInvoices.length===1?'faktura je':'faktury jsou'} po splatnosti`;
      $('#overdueBannerText').textContent=` Celkem zbývá uhradit ${formatMoney(overdueAmount)}.`;
    }
    $('#statMonthIncome').textContent=formatMoney(monthIncome); $('#statMonthExpenses').textContent=formatMoney(monthExpenses);

    const upcoming=d.jobs.filter(j=>j.date && !['Zaplaceno','Zrušeno'].includes(j.status)).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,6);
    $('#upcomingJobsBody').innerHTML=upcoming.map(job=>`<tr><td><button class="link-button job-number" data-open-job="${job.id}">${esc(job.number)}</button></td><td>${esc(job.customerName)}<span class="subtext">${esc(job.title)}</span></td><td>${formatDate(job.date)}</td><td><span class="badge" data-status="${esc(job.status)}">${esc(job.status)}</span></td><td>${job.price?formatMoney(job.price):'—'}</td></tr>`).join('');
    $('#upcomingEmpty').classList.toggle('show',!upcoming.length);

    const attention=[];
    inquiriesCache.filter(x=>inquiryModeMatch(x)&&inquiryStatusLabel(x)==='Nová').slice(0,3).forEach(i=>attention.push({title:'Nová webová poptávka',sub:`${i.name||''} • ${i.service||''}`}));
    overdueInvoices.slice(0,3).forEach(inv=>{const j=jobById(d,inv.jobId);attention.push({title:`${inv.number}: PO SPLATNOSTI`,sub:`${j?j.customerName:'Faktura'} • zbývá ${formatMoney(invoiceOutstanding(d,inv))}`})});
    d.jobs.filter(j=>j.status==='Poptávka').slice(0,3).forEach(j=>attention.push({title:`${j.number}: čeká na domluvu`,sub:j.customerName}));
    d.jobs.filter(j=>j.status==='Dokončeno'&&!d.invoices.some(inv=>inv.jobId===j.id&&inv.status!=='Stornována')).slice(0,3).forEach(j=>attention.push({title:`${j.number}: dokončeno bez faktury`,sub:j.customerName}));
    unpaidInvoices.filter(inv=>invoiceState(d,inv)!=='Po splatnosti').slice(0,3).forEach(inv=>{const j=jobById(d,inv.jobId);attention.push({title:`${inv.number}: čeká na platbu`,sub:j?j.customerName:'Faktura'})});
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

  function renderInvoices(){
    const d=loadData();
    const list=d.invoices.slice().sort((a,b)=>(b.issueDate||'').localeCompare(a.issueDate||''));
    $('#invoicesBody').innerHTML=list.map(inv=>{const j=jobById(d,inv.jobId);const paid=invoicePaidTotal(d,inv.id);const state=invoiceState(d,inv);return `<tr><td><span class="job-number">${esc(inv.number)}</span></td><td>${j?`<button class="link-button job-number" data-open-job="${j.id}">${esc(j.number)}</button>`:'—'}</td><td>${esc(j?.customerName||inv.buyerSnapshot?.name||'—')}</td><td>${formatDate(inv.issueDate)}</td><td>${formatDate(inv.dueDate)}</td><td><span class="badge" data-status="${esc(state)}">${esc(state)}</span></td><td><strong>${formatMoney(inv.total)}</strong><span class="subtext">uhrazeno ${formatMoney(paid)}${invoiceOutstanding(d,inv)>0?` • zbývá ${formatMoney(invoiceOutstanding(d,inv))}`:''}</span></td><td><div class="invoice-actions"><button class="row-button" data-print-invoice="${inv.id}">Tisk/PDF</button>${['Vystaveno','Po splatnosti'].includes(state)?`<button class="row-button" data-pay-invoice="${inv.id}">Platba</button>`:''}${inv.status!=='Stornována'&&paid===0?`<button class="row-button danger-text" data-storno-invoice="${inv.id}">Storno</button>`:''}</div></td></tr>`}).join('');
    $('#invoicesEmpty').classList.toggle('show',!list.length);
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

  function renderSettings(){
    const f=$('#companySettingsForm'); if(!f) return;
    const st=loadCompanySettings();
    Object.entries(st).forEach(([k,v])=>{ if(f.elements[k]) f.elements[k].value=v??''; });
    if(f.elements.vatPayer) f.elements.vatPayer.checked=st.vatStatus==='payer';
    const missing=companyMissing(st);
    const state=$('#settingsState');
    state.textContent=missing.length?'Nedokončeno':'Připraveno';
    state.classList.toggle('ready',!missing.length);
    const checks=[
      {ok:!!st.legalName.trim(),label:'Jméno / název podnikatele'},
      {ok:!!st.ico.trim(),label:'IČO'},
      {ok:!!(st.street.trim()&&st.zip.trim()&&st.city.trim()),label:'Fakturační adresa'},
      {ok:st.defaultPaymentMethod!=='Převodem'||!!(st.bankAccount.trim()||st.iban.trim()),label:'Bankovní údaje pro převod'},
      {ok:!st.iban.trim()||isValidIban(st.iban),label:'IBAN pro QR platbu',optional:true},
      {ok:st.vatStatus==='nonpayer'||st.vatStatus==='payer',label:st.vatStatus==='payer'?'Plátce DPH':'Neplátce DPH',optional:false},
      {ok:st.vatStatus!=='payer',label:'DPH výpočet',optional:st.vatStatus!=='payer'}
    ];
    $('#settingsChecklist').innerHTML=checks.map(x=>`<div class="settings-check ${x.ok?'ok':'missing'}"><b>${x.ok?'✓':'!'} ${esc(x.label)}</b><span>${x.ok?'Vyplněno / v pořádku':(x.label==='DPH výpočet'?'Tato verze neumí rozpis a výpočet DPH – pro plátce ji zatím nepoužívej k ostré fakturaci.':(x.optional?'Volitelné / lze doplnit později':'Je potřeba doplnit před ostrým fakturováním'))}</span></div>`).join('');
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
    const materials=d.materials.filter(x=>x.jobId===j.id);
    const purchaseMaterials=materials.reduce((s,x)=>s+Number(x.purchasePrice||0),0);
    const chargedMaterials=materials.reduce((s,x)=>s+Number(x.customerPrice||0),0);
    const invoices=d.invoices.filter(x=>x.jobId===j.id).sort((a,b)=>(b.issueDate||'').localeCompare(a.issueDate||''));
    const billed=invoices.filter(x=>x.status!=='Stornována').reduce((s,x)=>s+Number(x.total||0),0);
    const base=billed>0?billed:Number(j.price||0), outstanding=Math.max(0,base-income);
    const result=income-expenses;
    const materialsHtml=materials.length?`<div class="table-wrap"><table class="mini-table"><thead><tr><th>Materiál</th><th>Množství</th><th>Nákup</th><th>Zákazníkovi</th></tr></thead><tbody>${materials.map(m=>`<tr><td><strong>${esc(m.name)}</strong><span class="subtext">${formatDate(m.date)}${m.note?' • '+esc(m.note):''}</span></td><td>${esc(m.quantity||1)} ${esc(m.unit||'ks')}</td><td>${formatMoney(m.purchasePrice)}</td><td>${formatMoney(m.customerPrice)}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty show compact-empty">Zatím není evidovaný žádný materiál.</div>';
    const invoicesHtml=invoices.length?invoices.map(inv=>{const paid=invoicePaidTotal(d,inv.id);const state=invoiceState(d,inv);return `<div class="document-row"><div><strong>${esc(inv.number)}</strong><span>${formatDate(inv.issueDate)} • splatnost ${formatDate(inv.dueDate)} • ${formatMoney(inv.total)} • ${esc(state)}</span></div><div><button class="row-button" data-print-invoice="${inv.id}">Tisk/PDF</button>${['Vystaveno','Po splatnosti'].includes(state)?`<button class="row-button" data-pay-invoice="${inv.id}">Zapsat platbu</button>`:''}</div></div>`}).join(''):'<div class="empty show compact-empty">K zakázce zatím není faktura.</div>';
    $('#jobDetail').innerHTML=`
      <div class="detail-head"><div><p class="eyebrow">${esc(j.number)}</p><h2>${esc(j.title)}</h2><p>${esc(j.customerName)} • ${esc(j.address)}</p></div><span class="badge" data-status="${esc(j.status)}">${esc(j.status)}</span></div>
      <div class="detail-grid"><div>
        <section class="detail-card"><h3>Průběh zakázky</h3><div class="status-stepper">${STATUS_ORDER.map(s=>`<button class="${s===j.status?'current':''}" data-set-status="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>
        <section class="detail-card"><h3>Údaje o zakázce</h3><div class="info-grid"><div class="info-item"><span>Zákazník</span><strong>${esc(j.customerName)}</strong></div><div class="info-item"><span>Telefon</span><strong>${esc(j.phone)}</strong></div><div class="info-item"><span>E-mail</span><strong>${esc(j.email||'—')}</strong></div><div class="info-item"><span>Adresa</span><strong>${esc(j.address)}</strong></div><div class="info-item"><span>Typ práce</span><strong>${esc(j.category)}</strong></div><div class="info-item"><span>Termín</span><strong>${formatDate(j.date)}</strong></div></div></section>
        <section class="detail-card"><div class="panel-head"><div><h3>Materiál</h3></div><button class="button secondary small" data-add-material="${j.id}">+ Přidat materiál</button></div><div class="material-summary"><span>Nákup celkem <b>${formatMoney(purchaseMaterials)}</b></span><span>Účtováno zákazníkovi <b>${formatMoney(chargedMaterials)}</b></span></div>${materialsHtml}</section>
        <section class="detail-card"><h3>Poznámka / domluvený rozsah</h3><div class="note-box">${esc(j.note||'Bez poznámky.')}</div></section>
      </div><div>
        <section class="detail-card"><h3>Finance zakázky</h3><div class="money-summary"><div><span>Dohodnutá / fakturovaná cena</span><strong>${base?formatMoney(base):'—'}</strong></div><div><span>Výdaje</span><strong>${formatMoney(expenses)}</strong></div><div><span>Přijaté platby</span><strong>${formatMoney(income)}</strong></div><div><span>Zbývá zaplatit</span><strong>${base?formatMoney(outstanding):'—'}</strong></div><div class="result-box"><span>Výsledek z evidovaných plateb</span><strong>${formatMoney(result)}</strong></div></div></section>
        <section class="detail-card"><div class="panel-head"><div><h3>Faktury</h3></div><button class="button secondary small" data-create-invoice="${j.id}">+ Vytvořit fakturu</button></div>${invoicesHtml}</section>
        <section class="detail-card"><h3>Navazující záznamy</h3><div class="detail-actions"><button class="button secondary small" data-money="income">Přidat platbu</button><button class="button secondary small" data-money="expense">Přidat jiný výdaj</button></div></section>
        <section class="detail-card"><h3>Bezpečnost záznamu</h3><p class="panel-intro">Číslo <strong>${esc(j.number)}</strong> už nebude nikdy přiděleno jiné zakázce. Stejně tak se znovu nepoužije žádné vystavené číslo faktury.</p></section>
      </div></div>`;
  }

  function inquiryModeMatch(inq){ return (inq.environment||'test') === (mode==='test'?'test':'live'); }
  function inquiryStatusLabel(inq){ return inq.status || 'Nová'; }
  async function renderInquiries(force=false){
    const body=$('#inquiriesBody'), empty=$('#inquiriesEmpty'), count=$('#inquiriesCount');
    if(!body) return;
    try{
      if(force || !inquiriesLoaded){
        body.innerHTML='<tr><td colspan="7" class="subtext">Načítám poptávky…</td></tr>';
        inquiriesCache=await (window.JPCloud?.loadInquiries?.()||[]);
        inquiriesLoaded=true;
      }
      const list=inquiriesCache.filter(inquiryModeMatch);
      if(count) count.textContent=list.filter(x=>inquiryStatusLabel(x)==='Nová').length;
      body.innerHTML=list.map(i=>`<tr><td>${i.createdAt?new Intl.DateTimeFormat('cs-CZ',{dateStyle:'short',timeStyle:'short'}).format(new Date(i.createdAt)):'—'}</td><td><strong>${esc(i.name||'')}</strong><span class="subtext">${esc(i.phone||'')}${i.email?' • '+esc(i.email):''}</span></td><td>${esc(i.service||'')}</td><td>${esc(i.location||'')}</td><td>${Number(i.photoCount||0)}</td><td><span class="badge" data-status="${esc(inquiryStatusLabel(i))}">${esc(inquiryStatusLabel(i))}</span>${i.jobNumber?`<span class="subtext">${esc(i.jobNumber)}</span>`:''}</td><td><button class="row-button" data-open-inquiry="${i.id}">Detail</button></td></tr>`).join('');
      empty.classList.toggle('show',!list.length);
      if(!list.length) body.innerHTML='';
    }catch(err){console.error(err);body.innerHTML='<tr><td colspan="7">Poptávky se nepodařilo načíst. Zkontroluj Firebase a oprávnění.</td></tr>';}
  }
  async function openInquiry(id){
    const i=inquiriesCache.find(x=>x.id===id); if(!i)return; currentInquiryId=id;
    $('#inquiryModalTitle').textContent=`${i.name||'Poptávka'} – ${i.service||''}`;
    const detail=$('#inquiryDetail');
    detail.innerHTML=`<div class="inquiry-summary"><div><span>Telefon</span><strong>${esc(i.phone||'—')}</strong></div><div><span>E-mail</span><strong>${esc(i.email||'—')}</strong></div><div><span>Místo</span><strong>${esc(i.location||'—')}</strong></div><div><span>Preferovaný termín</span><strong>${esc(i.preferredWhen||'—')}</strong></div><div><span>Kdy volat</span><strong>${esc(i.contactTime||'Kdykoliv')}</strong></div><div><span>Odhad ceny</span><strong>${i.priceEstimate?'Chce nejdřív orientační cenu':'Bez požadavku'}</strong></div></div><div class="inquiry-description">${esc(i.description||'')}</div><div class="inquiry-photo-grid" id="inquiryPhotoGrid"><div class="inquiry-photo-loading">Načítám fotografie…</div></div>`;
    const accepted=i.status==='Přijata'; const rejected=i.status==='Odmítnuta';
    $('#acceptInquiryButton').disabled=accepted||rejected;
    $('#acceptInquiryButton').textContent=accepted?`Převedeno na ${i.jobNumber||'zakázku'}`:'Přijmout a vytvořit zakázku';
    $('#rejectInquiryButton').disabled=accepted||rejected;
    $('#inquiryModal').showModal();
    try{
      const photos=await window.JPCloud.loadInquiryPhotos(id); const grid=$('#inquiryPhotoGrid');
      if(!grid)return;
      grid.innerHTML=photos.length?photos.map(p=>`<a href="data:${esc(p.mime||'image/jpeg')};base64,${p.base64}" target="_blank" rel="noopener"><img src="data:${esc(p.mime||'image/jpeg')};base64,${p.base64}" alt="${esc(p.name||'Fotografie poptávky')}"></a>`).join(''):'<div class="inquiry-photo-loading">Bez fotografií.</div>';
    }catch(err){console.error(err);$('#inquiryPhotoGrid').innerHTML='<div class="inquiry-photo-loading">Fotografie se nepodařilo načíst.</div>';}
  }
  function categoryFromInquiry(service){
    const s=String(service||'');
    if(s.includes('Kurník')) return 'Kurníky a chovatelské stavby';
    if(s.includes('dřev')) return 'Práce se dřevem';
    if(s.includes('zahrada')) return 'Dům a zahrada';
    if(s.includes('senior')) return 'Praktická pomoc seniorům';
    if(s.includes('opravy')||s.includes('montáž')) return 'Drobné opravy a montáže';
    return 'Jiné';
  }
  async function acceptCurrentInquiry(){
    const i=inquiriesCache.find(x=>x.id===currentInquiryId); if(!i||i.status!=='Nová')return;
    let created=null;
    mutate(d=>{
      const number=nextJobNumber(d);
      const title=(i.service||'Poptávka')+(i.description?` – ${String(i.description).slice(0,70)}`:'');
      const note=[`Poptávka z webu: ${i.id}`,i.description||'',i.preferredWhen?`Preferovaný termín: ${i.preferredWhen}`:'',i.contactTime?`Kontakt: ${i.contactTime}`:'',i.priceEstimate?'Zákazník chce nejdřív orientační cenu.':''].filter(Boolean).join('\n');
      const job={id:crypto.randomUUID(),number,customerName:i.name||'',phone:i.phone||'',email:i.email||'',address:i.location||'',title,category:categoryFromInquiry(i.service),status:'Poptávka',date:'',price:0,note,sourceInquiryId:i.id,source:'web',createdAt:nowIso(),updatedAt:nowIso()};
      d.jobs.push(job); logHistory(d,`${number}: přijata webová poptávka`,`${job.customerName} – ${i.service||job.title}`,'job'); created=job;
    });
    if(!created)return;
    await window.JPCloud.updateInquiry(i.id,{status:'Přijata',jobId:created.id,jobNumber:created.number,acceptedAt:nowIso()});
    i.status='Přijata';i.jobId=created.id;i.jobNumber=created.number;
    $('#inquiryModal').close(); inquiriesLoaded=false; await renderInquiries(true); toast(`Poptávka převedena na ${created.number}.`); openJob(created.id);
  }
  async function rejectCurrentInquiry(){
    const i=inquiriesCache.find(x=>x.id===currentInquiryId); if(!i||i.status!=='Nová')return;
    if(!confirm('Odmítnout tuto poptávku? Číslo zakázky se nevytvoří.'))return;
    await window.JPCloud.updateInquiry(i.id,{status:'Odmítnuta',rejectedAt:nowIso()}); i.status='Odmítnuta';
    $('#inquiryModal').close(); await renderInquiries(true); toast('Poptávka byla označena jako odmítnutá.');
  }

  function renderAll(){ renderMode(); renderDashboard(); renderJobs(); renderCustomers(); renderInvoices(); renderMoney(); renderTax(); renderSettings(); renderHistory(); if(currentView==='job-detail') renderJobDetail(); populateMoneyJobs(); populateMoneyInvoices(); renderInquiries(); }

  function openJob(id){ currentJobId=id; renderJobDetail(); showView('job-detail'); }
  function populateMoneyJobs(){const d=loadData(); const sel=$('#moneyJobSelect'); const current=sel.value; sel.innerHTML='<option value="">Bez vazby na zakázku</option>'+d.jobs.map(j=>`<option value="${j.id}">${esc(j.number)} – ${esc(j.customerName)}</option>`).join(''); sel.value=current;}
  function populateMoneyInvoices(preferred=''){const d=loadData();const sel=$('#moneyInvoiceSelect');if(!sel)return;const jobId=$('#moneyJobSelect').value;const current=preferred||sel.value;const list=d.invoices.filter(inv=>inv.jobId===jobId&&inv.status!=='Stornována');sel.innerHTML='<option value="">Bez vazby na fakturu</option>'+list.map(inv=>`<option value="${inv.id}">${esc(inv.number)} – ${formatMoney(inv.total)}</option>`).join('');if([...sel.options].some(o=>o.value===current))sel.value=current;}
  function openMoney(kind,jobId='',options={}){
    $('#moneyForm').reset();
    $('#moneyKind').value=kind;
    $('#moneyTitle').textContent=options.title || (kind==='income'?'Přidat přijatou platbu':'Přidat výdaj');
    $('#moneyEyebrow').textContent=kind==='income'?'Příjem':'Výdaj';
    const cat=$('#moneyCategory'); cat.innerHTML=(kind==='income'?['Převod','Hotovost','Jiné']:['Materiál','Doprava / PHM','Nářadí a vybavení','Služba','Ostatní']).map(x=>`<option>${x}</option>`).join('');
    $('#moneyForm [name=date]').value=today();
    populateMoneyJobs();
    $('#moneyJobSelect').value=jobId||'';
    $('#moneyInvoiceRow').style.display=kind==='income'?'grid':'none';
    populateMoneyInvoices(options.invoiceId||'');
    if(options.description) $('#moneyForm [name=description]').value=options.description;
    if(options.amount!==undefined && options.amount!==null && options.amount!=='') $('#moneyForm [name=amount]').value=options.amount;
    $('#moneyModal').showModal();
  }

  function openMaterial(jobId){
    const f=$('#materialForm');f.reset();$('#materialJobId').value=jobId;f.elements.date.value=today();f.elements.quantity.value=1;f.elements.customerPrice.value=0;$('#materialModal').showModal();
  }
  function materialCustomerTotal(data,jobId){return data.materials.filter(m=>m.jobId===jobId).reduce((s,m)=>s+Number(m.customerPrice||0),0)}
  function openInvoice(jobId){
    const d=loadData(),j=jobById(d,jobId);if(!j)return;
    const active=d.invoices.find(inv=>inv.jobId===jobId&&inv.status!=='Stornována');
    if(active){toast('K této zakázce už existuje aktivní faktura.');return;}
    const company=loadCompanySettings(),missing=companyMissing(company);
    if(missing.length) toast(`Fakturační údaje nejsou kompletní: ${missing.slice(0,2).join(', ')}${missing.length>2?'…':''}`);
    const f=$('#invoiceForm');f.reset();$('#invoiceJobId').value=jobId;f.elements.issueDate.value=today();f.elements.serviceDate.value=j.date||today();f.elements.dueDate.value=shiftDate(Number(company.defaultDueDays)||14);f.elements.paymentMethod.value=company.defaultPaymentMethod||'Převodem';
    const mats=d.materials.filter(m=>m.jobId===jobId&&Number(m.customerPrice||0)>0),matTotal=mats.reduce((s,m)=>s+Number(m.customerPrice||0),0);
    f.elements.laborAmount.value=Math.max(0,Number(j.price||0)-matTotal);
    $('#invoiceMaterialPreview').innerHTML=mats.length?`<strong>Materiál na fakturu</strong>${mats.map(m=>`<span>${esc(m.name)} <b>${formatMoney(m.customerPrice)}</b></span>`).join('')}`:'<span>Žádný materiál není nastaven jako účtovaný zákazníkovi.</span>';
    updateInvoicePreview();$('#invoiceModal').showModal();
  }
  function updateInvoicePreview(){const d=loadData(),jobId=$('#invoiceJobId').value;const labor=Number($('#invoiceForm').elements.laborAmount.value||0),mat=materialCustomerTotal(d,jobId);$('#invoiceTotalPreview').textContent=formatMoney(labor+mat)}
  function syncInvoiceAndJobStatus(data,invoiceId){
    const inv=invoiceById(data,invoiceId);if(!inv||inv.status==='Stornována')return;const paid=invoicePaidTotal(data,inv.id);inv.status=paid>=Number(inv.total||0)&&Number(inv.total||0)>0?'Zaplaceno':'Vystaveno';const j=jobById(data,inv.jobId);if(!j)return;const active=data.invoices.filter(x=>x.jobId===j.id&&x.status!=='Stornována');if(active.length&&active.every(x=>x.status==='Zaplaceno'))j.status='Zaplaceno';else if(active.length&&j.status!=='Zaplaceno')j.status='Fakturováno';j.updatedAt=nowIso();
  }
  function printInvoice(invoiceId){
    const d=loadData(),inv=invoiceById(d,invoiceId);if(!inv)return;
    const j=jobById(d,inv.jobId);
    const supplier=inv.supplierSnapshot||loadCompanySettings();
    const buyer=inv.buyerSnapshot||buyerSnapshot(j);
    const state=invoiceState(d,inv),paid=invoicePaidTotal(d,inv.id),outstanding=invoiceOutstanding(d,inv);
    const paymentMethod=inv.paymentMethod||supplier.defaultPaymentMethod||'Převodem';
    const canPayByQr=state!=='Zaplaceno'&&outstanding>0&&paymentMethod==='Převodem'&&isValidIban(supplier.iban);
    const spayd=canPayByQr?buildSpayd({...inv,total:outstanding},supplier):'';
    const qrUrl=qrDataUrl(spayd);
    const missing=companyMissing(supplier);
    const w=window.open('','_blank');if(!w){toast('Pro tisk povol v prohlížeči nové okno.');return;}
    const rows=(inv.items||[]).map(i=>`<tr><td>${esc(i.description)}</td><td>${Number(i.qty||1).toLocaleString('cs-CZ')} ${esc(i.unit||'ks')}</td><td>${formatMoney(i.unitPrice)}</td><td><b>${formatMoney(Number(i.qty||1)*Number(i.unitPrice||0))}</b></td></tr>`).join('');
    const supplierLines=[supplier.legalName,supplier.street,[supplier.zip,supplier.city].filter(Boolean).join(' '),supplier.ico?`IČO: ${supplier.ico}`:'',supplier.dic?`DIČ: ${supplier.dic}`:'',supplier.phone||'',supplier.email||''].filter(Boolean).map(esc).join('<br>');
    const buyerLines=[buyer.name,buyer.address,buyer.phone,buyer.email].filter(Boolean).map(esc).join('<br>');
    const vatLine=supplier.vatStatus==='payer'?'Plátce DPH':'Neplátce DPH';
    const bankRows=paymentMethod==='Převodem'?[`<div><span>Způsob úhrady</span><strong>${esc(paymentMethod)}</strong></div>`,supplier.bankAccount?`<div><span>Číslo účtu</span><strong>${esc(supplier.bankAccount)}</strong></div>`:'',supplier.iban?`<div><span>IBAN</span><strong>${esc(supplier.iban)}</strong></div>`:'',supplier.bic?`<div><span>BIC / SWIFT</span><strong>${esc(supplier.bic)}</strong></div>`:'',`<div><span>Variabilní symbol</span><strong>${esc(invoiceVariableSymbol(inv))}</strong></div>`].filter(Boolean).join(''):`<div><span>Způsob úhrady</span><strong>${esc(paymentMethod)}</strong></div>`;
    const warning=mode==='test'?`<div class="warn">TESTOVACÍ NÁHLED – doklad není určen k ostrému použití.</div>`:(supplier.vatStatus==='payer'?`<div class="warn">POZOR: tato verze zatím neumí výpočet a rozpis DPH. Pro plátce DPH není tento doklad připraven k ostrému použití.</div>`:(missing.length?`<div class="warn">POZOR: ve fakturačních údajích chybí ${esc(missing.join(', '))}.</div>`:''));
    const paidStamp=state==='Zaplaceno'?`<div class="paid-stamp"><b>UHRAZENO</b><span>${formatMoney(paid)}</span></div>`:'';
    const qrBlock=canPayByQr?(qrUrl?`<div class="qr"><img src="${qrUrl}" alt="QR platba"><span>QR platba • zbývá ${formatMoney(outstanding)}</span></div>`:`<div class="qr-fallback">QR kód se nepodařilo vytvořit. Platební údaje jsou uvedeny vlevo.</div>`):paidStamp;
    const logo=`<div class="invoice-brand"><div class="logo-mark" aria-hidden="true"><svg viewBox="0 0 64 64" width="40" height="40"><path d="M32 5 18 24h8L14 39h14v8h8v-8h14L38 24h8L32 5Z" fill="#fff"/><path d="M19 48 32 38l13 10v11H19V48Z" fill="#fff"/><path d="M29 51h6v8h-6z" fill="#174b32"/></svg></div><div><strong>${esc(supplier.brandName||'Jizerský parťák')}</strong><small>Pomoc kolem domu, zahrady a hospodářství</small></div></div>`;
    w.document.write(`<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(inv.number)}</title><style>
      :root{--green:#174b32;--green2:#286548;--cream:#f7f4eb;--muted:#68736c;--line:#dce4de}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#1c241f;margin:40px;line-height:1.45;background:#fff}h1{font-size:28px;margin:0}.actions{margin-bottom:22px}.actions button{padding:9px 13px;border:1px solid #cfd8d1;border-radius:8px;background:#fff;cursor:pointer}.invoice-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px}.invoice-brand{display:flex;align-items:center;gap:12px;color:var(--green)}.invoice-brand>div:last-child{display:flex;flex-direction:column}.invoice-brand strong{font-size:20px}.invoice-brand small{font-size:10px;color:var(--muted)}.logo-mark{width:48px;height:48px;border-radius:13px;background:var(--green);color:#fff;display:flex;align-items:center;justify-content:center;line-height:1;flex:none}.invoice-title{text-align:right}.invoice-title small{display:block;color:var(--muted);margin-top:3px}.warn{background:#fff4cf;border:1px solid #e6cf82;padding:10px;margin:20px 0;font-size:12px}.status{display:inline-block;padding:6px 10px;border-radius:999px;background:${state==='Po splatnosti'?'#fde8e8':'#edf6ef'};color:${state==='Po splatnosti'?'#9a3535':'#285a3b'};font-size:12px;font-weight:700;margin-top:7px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin:30px 0}.grid p{margin:.45rem 0}.section-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--green);font-weight:700}small{color:var(--muted)}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{text-align:left;padding:10px;border-bottom:1px solid #ddd}th{font-size:11px;text-transform:uppercase}.total{text-align:right;font-size:22px;margin-top:20px}.summary{text-align:right;color:var(--muted);font-size:12px}.payment-grid{display:grid;grid-template-columns:1fr auto;gap:28px;align-items:center;margin:24px 0;padding:20px;background:#f7faf7;border:1px solid var(--line);border-radius:14px}.payment-details{display:grid;grid-template-columns:repeat(2,minmax(160px,1fr));gap:12px 24px}.payment-details div{display:flex;flex-direction:column}.payment-details span{font-size:10px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)}.payment-details strong{font-size:14px;margin-top:2px}.qr{text-align:center}.qr img{width:160px;height:160px;display:block}.qr span{font-size:11px;color:var(--muted)}.qr-fallback{font-size:11px;color:var(--muted);max-width:190px}.paid-stamp{width:170px;height:115px;border:4px solid var(--green2);border-radius:14px;color:var(--green2);display:flex;flex-direction:column;align-items:center;justify-content:center;transform:rotate(-3deg);text-align:center}.paid-stamp b{font-size:23px;letter-spacing:.08em}.paid-stamp span{font-size:12px;margin-top:5px}.footer{margin-top:36px;padding-top:16px;border-top:1px solid #ddd;color:var(--muted);font-size:11px}@media(max-width:700px){body{margin:18px}.invoice-head{flex-direction:column}.invoice-title{text-align:left}.grid,.payment-grid{grid-template-columns:1fr}.payment-details{grid-template-columns:1fr}.qr,.paid-stamp{justify-self:start}.total,.summary{text-align:left}}@media print{.actions,.warn{display:none}body{margin:20px}.payment-grid{break-inside:avoid}}
    </style></head><body><div class="actions"><button onclick="window.print()">Tisk / Uložit jako PDF</button></div><div class="invoice-head">${logo}<div class="invoice-title"><h1>Faktura ${esc(inv.number)}</h1><small>Zakázka ${esc(j?.number||'—')}</small><span class="status">${esc(state)}</span></div></div>${warning}<div class="grid"><div><span class="section-label">Dodavatel</span><p>${supplierLines||'<small>Fakturační údaje nejsou vyplněné.</small>'}<br>${esc(vatLine)}</p></div><div><span class="section-label">Odběratel</span><p>${buyerLines||'—'}</p></div><div><span class="section-label">Vystaveno</span><p>${formatDate(inv.issueDate)}</p></div><div><span class="section-label">Datum provedení služby</span><p>${formatDate(inv.serviceDate||inv.issueDate)}</p></div><div><span class="section-label">Splatnost</span><p>${formatDate(inv.dueDate)}</p></div><div><span class="section-label">Způsob úhrady</span><p>${esc(paymentMethod)}</p></div></div><table><thead><tr><th>Položka</th><th>Množství</th><th>Cena</th><th>Celkem</th></tr></thead><tbody>${rows}</tbody></table><div class="total">Celkem k úhradě: <b>${formatMoney(inv.total)}</b></div><div class="summary">Uhrazeno: ${formatMoney(paid)} • Zbývá: ${formatMoney(outstanding)}</div><div class="payment-grid"><div><span class="section-label">Platební údaje</span><div class="payment-details">${bankRows}</div></div>${qrBlock}</div>${inv.note?`<p><b>Poznámka:</b> ${esc(inv.note)}</p>`:''}${supplier.invoiceFooter?`<div class="footer">${esc(supplier.invoiceFooter)}</div>`:''}</body></html>`);w.document.close();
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
    const inv=d.invoices.find(x=>x.jobId===jobId&&x.status!=='Stornována'&&invoiceOutstanding(d,x)>0);
    openMoney('income',jobId,{title:'Zapsat platbu a označit jako zaplaceno',description:`Úhrada zakázky ${j.number}`,amount:price>0?outstanding:'',invoiceId:inv?.id||''});
    toast('Pro stav Zaplaceno je potřeba evidovat přijatou platbu.');
  }

  function exportFile(name,content,type){const blob=new Blob([content],{type});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
  function esc(v){return String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
  function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2200)}

  document.addEventListener('click',e=>{
    const inquiryButton=e.target.closest('[data-open-inquiry]'); if(inquiryButton){openInquiry(inquiryButton.dataset.openInquiry);return;}
    const nav=e.target.closest('[data-view]'); if(nav) showView(nav.dataset.view);
    const go=e.target.closest('[data-go]'); if(go) showView(go.dataset.go);
    const job=e.target.closest('[data-open-job]'); if(job) openJob(job.dataset.openJob);
    const close=e.target.closest('[data-close]'); if(close){ if(close.dataset.close==='moneyModal') pendingPaidJobId=null; $('#'+close.dataset.close).close(); }
    const status=e.target.closest('[data-set-status]'); if(status&&currentJobId){ const next=status.dataset.setStatus; if(next==='Zaplaceno'){requestPaidStatus(currentJobId)}else{mutate(d=>{const j=jobById(d,currentJobId);const old=j.status;j.status=next;j.updatedAt=nowIso();logHistory(d,`${j.number}: změna stavu`,`${old} → ${next}`,'job')}); toast('Stav zakázky byl změněn.'); renderJobDetail();} }
    const money=e.target.closest('[data-money]'); if(money){pendingPaidJobId=null;openMoney(money.dataset.money,currentJobId||'');}
    const mat=e.target.closest('[data-add-material]'); if(mat) openMaterial(mat.dataset.addMaterial);
    const ci=e.target.closest('[data-create-invoice]'); if(ci) openInvoice(ci.dataset.createInvoice);
    const pi=e.target.closest('[data-print-invoice]'); if(pi) printInvoice(pi.dataset.printInvoice);
    const pay=e.target.closest('[data-pay-invoice]'); if(pay){const d=loadData(),inv=invoiceById(d,pay.dataset.payInvoice),j=inv?jobById(d,inv.jobId):null;if(inv&&j)openMoney('income',j.id,{title:`Platba faktury ${inv.number}`,description:`Úhrada faktury ${inv.number}`,amount:invoiceOutstanding(d,inv),invoiceId:inv.id});}
    const st=e.target.closest('[data-storno-invoice]'); if(st&&confirm('Opravdu stornovat tuto fakturu? Její číslo zůstane v evidenci a nebude znovu použito.')){mutate(d=>{const inv=invoiceById(d,st.dataset.stornoInvoice);if(!inv||invoicePaidTotal(d,inv.id)>0)return;inv.status='Stornována';inv.stornoAt=nowIso();const j=jobById(d,inv.jobId);if(j&&!d.invoices.some(x=>x.jobId===j.id&&x.id!==inv.id&&x.status!=='Stornována'))j.status='Dokončeno';logHistory(d,`${inv.number}: stornována faktura`,`Číslo faktury zůstává trvale v evidenci.`,'invoice')});toast('Faktura byla stornována.');}
  });

  $('#refreshInquiriesButton')?.addEventListener('click',async()=>{inquiriesLoaded=false;await renderInquiries(true);toast('Poptávky obnoveny.');});
  $('#acceptInquiryButton')?.addEventListener('click',()=>acceptCurrentInquiry().catch(err=>{console.error(err);toast('Poptávku se nepodařilo převést.');}));
  $('#rejectInquiryButton')?.addEventListener('click',()=>rejectCurrentInquiry().catch(err=>{console.error(err);toast('Poptávku se nepodařilo odmítnout.');}));

  $('#newJobButton').addEventListener('click',()=>{$('#jobForm').reset();$('#jobModal').showModal()});
  $('#jobForm').addEventListener('submit',e=>{e.preventDefault(); const fd=new FormData(e.currentTarget); mutate(d=>{const number=nextJobNumber(d);const job={id:crypto.randomUUID(),number,customerName:fd.get('customerName').trim(),phone:fd.get('phone').trim(),email:fd.get('email').trim(),address:fd.get('address').trim(),title:fd.get('title').trim(),category:fd.get('category'),status:fd.get('status'),date:fd.get('date'),price:Number(fd.get('price')||0),note:fd.get('note').trim(),createdAt:nowIso(),updatedAt:nowIso()};d.jobs.push(job);logHistory(d,`${number}: vytvořena zakázka`,`${job.customerName} – ${job.title}`,'job')});$('#jobModal').close();toast('Zakázka byla vytvořena.');showView('jobs')});

  $('#addIncomeButton').addEventListener('click',()=>{pendingPaidJobId=null;openMoney('income')});
  $('#addExpenseButton').addEventListener('click',()=>{pendingPaidJobId=null;openMoney('expense')});
  $('#moneyJobSelect').addEventListener('change',()=>populateMoneyInvoices());
  $('#moneyModal').addEventListener('close',()=>{pendingPaidJobId=null});
  $('#moneyForm').addEventListener('submit',e=>{
    e.preventDefault();
    const fd=new FormData(e.currentTarget),kind=fd.get('kind'),amount=Number(fd.get('amount'));
    if(!(amount>0)){toast('Částka musí být vyšší než 0 Kč.');return;}
    let paymentCompletedJob=false, partialPayment=false;
    mutate(d=>{
      const rec={id:crypto.randomUUID(),date:fd.get('date'),jobId:fd.get('jobId'),invoiceId:kind==='income'?fd.get('invoiceId'):'',category:fd.get('category'),description:fd.get('description').trim(),amount,createdAt:nowIso()};
      (kind==='income'?d.income:d.expenses).push(rec);
      const j=jobById(d,rec.jobId);
      logHistory(d,kind==='income'?'Přidána platba':'Přidán výdaj',`${j?j.number+' • ':''}${rec.description} • ${formatMoney(rec.amount)}`,'finance');
      if(kind==='income'&&rec.invoiceId) syncInvoiceAndJobStatus(d,rec.invoiceId);
      if(kind==='income'&&j){
        const total=jobIncomeTotal(d,j.id),price=jobInvoiceTotal(d,j.id)||Number(j.price||0);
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

  $('#materialForm').addEventListener('submit',e=>{e.preventDefault();const fd=new FormData(e.currentTarget),purchase=Number(fd.get('purchasePrice')||0),customer=Number(fd.get('customerPrice')||0);if(purchase<0||customer<0)return;mutate(d=>{const m={id:crypto.randomUUID(),jobId:fd.get('jobId'),date:fd.get('date'),name:fd.get('name').trim(),quantity:Number(fd.get('quantity')||1),unit:fd.get('unit'),purchasePrice:purchase,customerPrice:customer,note:fd.get('note').trim(),createdAt:nowIso()};d.materials.push(m);if(purchase>0)d.expenses.push({id:crypto.randomUUID(),date:m.date,jobId:m.jobId,category:'Materiál',description:m.name,amount:purchase,materialId:m.id,createdAt:nowIso()});const j=jobById(d,m.jobId);logHistory(d,`${j?.number||'Zakázka'}: přidán materiál`,`${m.name} • nákup ${formatMoney(purchase)} • zákazníkovi ${formatMoney(customer)}`,'material')});$('#materialModal').close();toast('Materiál byl uložen a nákupní cena zapsána do výdajů.');});
  $('#invoiceForm').elements.laborAmount.addEventListener('input',updateInvoicePreview);
  $('#invoiceForm').addEventListener('submit',e=>{e.preventDefault();const fd=new FormData(e.currentTarget),jobId=fd.get('jobId'),labor=Number(fd.get('laborAmount')||0);let createdId='';mutate(d=>{const j=jobById(d,jobId);if(!j)return;if(d.invoices.some(x=>x.jobId===jobId&&x.status!=='Stornována'))return;const mats=d.materials.filter(m=>m.jobId===jobId&&Number(m.customerPrice||0)>0);const items=[];if(labor>0)items.push({description:`Práce – ${j.title}`,qty:1,unit:'služba',unitPrice:labor});mats.forEach(m=>items.push({description:m.name,qty:Number(m.quantity||1),unit:m.unit||'ks',unitPrice:Number(m.customerPrice||0)/Math.max(1,Number(m.quantity||1))}));const total=items.reduce((sum,i)=>sum+Number(i.qty||1)*Number(i.unitPrice||0),0);if(total<=0)return;const number=nextInvoiceNumber(d),company=loadCompanySettings(),inv={id:crypto.randomUUID(),number,jobId,issueDate:fd.get('issueDate'),serviceDate:fd.get('serviceDate')||fd.get('issueDate'),dueDate:fd.get('dueDate'),paymentMethod:fd.get('paymentMethod')||company.defaultPaymentMethod||'Převodem',variableSymbol:String(number).replace(/\D/g,'').slice(-10),supplierSnapshot:supplierSnapshot(company),buyerSnapshot:buyerSnapshot(j),items,total,note:fd.get('note').trim(),status:'Vystaveno',createdAt:nowIso()};d.invoices.push(inv);createdId=inv.id;if(Number(j.price||0)!==total){logHistory(d,`${j.number}: cena aktualizována`,`Dohodnutá cena ${formatMoney(j.price||0)} → fakturováno ${formatMoney(total)}`,'job');j.price=total;}j.status='Fakturováno';j.updatedAt=nowIso();const unassigned=d.income.filter(x=>x.jobId===jobId&&!x.invoiceId);unassigned.forEach(x=>x.invoiceId=inv.id);syncInvoiceAndJobStatus(d,inv.id);logHistory(d,`${number}: vystavena faktura`,`${j.number} • ${j.customerName} • ${formatMoney(total)}`,'invoice')});$('#invoiceModal').close();toast(createdId?'Faktura byla vytvořena.':'Fakturu se nepodařilo vytvořit.');});

  $('#companySettingsForm')?.addEventListener('submit',e=>{
    e.preventDefault();
    const fd=new FormData(e.currentTarget);
    const settings={...defaultCompanySettings()};
    Object.keys(settings).forEach(k=>{if(fd.has(k)) settings[k]=fd.get(k)});
    settings.defaultDueDays=Math.max(1,Number(fd.get('defaultDueDays')||14));
    settings.vatStatus=fd.has('vatPayer')?'payer':'nonpayer';
    settings.iban=normalizedIban(settings.iban);
    saveCompanySettings(settings);
    renderSettings();
    const d=loadData();logHistory(d,'Upraveny fakturační údaje','Změna nastavení firmy pro nově vystavované faktury.','settings');saveData(d);renderDashboard();renderHistory();
    toast('Nastavení firmy bylo uloženo.');
  });
  $('#invoiceForm')?.elements.issueDate?.addEventListener('change',e=>{
    const company=loadCompanySettings();const days=Number(company.defaultDueDays)||14;const d=new Date(e.target.value+'T12:00:00');if(!isNaN(d)){d.setDate(d.getDate()+days);$('#invoiceForm').elements.dueDate.value=d.toISOString().slice(0,10)}
    const serviceDate=$('#invoiceForm').elements.serviceDate;if(serviceDate && !serviceDate.value) serviceDate.value=e.target.value;
  });

  $('#taxForm').addEventListener('submit',e=>{e.preventDefault();saveTaxSettingsFromForm();toast('Daňová rezerva byla přepočítána.');});
  ['taxSource','taxExpenseMethod','taxActiveMonths','taxEmploymentBase','taxCreditAtEmployer','taxHealthPaid','taxSocialPaid','taxAlreadyReserved','taxSafetyBuffer','taxManualIncome','taxManualExpenses'].forEach(id=>{
    const changeOnly=['taxSource','taxExpenseMethod','taxActiveMonths'].includes(id);
    $('#'+id)?.addEventListener(changeOnly?'change':'input',()=>{saveTaxSettingsFromForm();});
  });
  $('#taxCreditAtEmployer')?.addEventListener('change',saveTaxSettingsFromForm);
  $('#taxSafetyBuffer')?.addEventListener('change',saveTaxSettingsFromForm);

  $('#jobSearch').addEventListener('input',renderJobs); $('#jobStatusFilter').addEventListener('change',renderJobs);
  $('#modeToggle').addEventListener('click',()=>{mode=mode==='test'?'live':'test';localStorage.setItem(STORAGE_PREFIX+'mode',mode);currentJobId=null;inquiriesLoaded=false;renderAll();showView('dashboard');renderInquiries(true);toast(mode==='test'?'Přepnuto na testovací data.':'Přepnuto na ostrá data.')});
  $('#menuButton').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
  $('#backToJobs').addEventListener('click',()=>showView('jobs'));

  $('#exportJsonButton').addEventListener('click',()=>{const d=loadData();const bundle={exportedAt:nowIso(),appVersion:APP_VERSION,mode,companySettings:loadCompanySettings(),data:d};exportFile(`jizersky-partak-${mode}-zaloha-${today()}.json`,JSON.stringify(bundle,null,2),'application/json;charset=utf-8');logOnly('Exportována JSON záloha','Stažena kompletní záloha aktuálního režimu včetně nastavení firmy.');});
  $('#exportCsvButton').addEventListener('click',()=>{const d=loadData();const cols=['Číslo zakázky','Zákazník','Telefon','E-mail','Adresa','Práce','Kategorie','Stav','Termín','Cena'];const rows=d.jobs.map(j=>[j.number,j.customerName,j.phone,j.email,j.address,j.title,j.category,j.status,j.date,j.price].map(csvCell).join(';'));exportFile(`jizersky-partak-${mode}-zakazky-${today()}.csv`,'\ufeff'+[cols.join(';'),...rows].join('\n'),'text/csv;charset=utf-8');logOnly('Exportovány zakázky CSV','Stažen CSV export aktuálního režimu.');});
  function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}
  function logOnly(title,description){const d=loadData();logHistory(d,title,description,'export');saveData(d);renderHistory();renderDashboard();toast(title)}
  $('#resetDataButton').addEventListener('click',()=>{if(!confirm(`Opravdu resetovat ${mode==='test'?'TESTOVACÍ':'OSTRÝ'} režim?`))return;if(mode==='live'&&!confirm('Jde o OSTRÁ DATA. Potvrďte ještě jednou jejich vymazání.'))return;localStorage.removeItem(storageKey());renderAll();toast('Aktuální režim byl resetován.')});

  async function startAdmin(){
    if(!window.JPCloud){
      await new Promise(resolve=>window.addEventListener('jp-cloud-module-ready',resolve,{once:true}));
    }
    const ok=await window.JPCloud.bootstrap(STORAGE_PREFIX);
    if(!ok) return;
    renderAll(); showView('dashboard'); inquiriesLoaded=false; await renderInquiries(true); renderDashboard();
  }
  startAdmin().catch(err=>{console.error(err);const el=$('#cloudGateMessage');if(el)el.textContent='Administraci se nepodařilo spustit. Zkontroluj nastavení Firebase a konzoli prohlížeče.';});
})();
