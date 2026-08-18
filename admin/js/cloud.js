import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, writeBatch, query, orderBy, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js';

const config = window.JP_FIREBASE_CONFIG || {};
const requiredConfig = ['apiKey','authDomain','projectId','appId'];
const configured = requiredConfig.every(k => String(config[k] || '').trim());
let app, auth, db, storagePrefix = 'jp_admin_v1_';
let adminUser = null;
let bootPromise = null;
const syncTimers = new Map();
const collections = ['jobs','income','expenses','materials','invoices','history'];

const $ = s => document.querySelector(s);
function clean(v){ return JSON.parse(JSON.stringify(v)); }
function stableStringify(v){
  if(v===null||typeof v!=='object') return JSON.stringify(v);
  if(Array.isArray(v)) return '['+v.map(stableStringify).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stableStringify(v[k])).join(',')+'}';
}
function setCloudStatus(text, state='idle'){
  const el = $('#cloudStatus');
  if(!el) return;
  el.textContent = text;
  el.dataset.state = state;
}
function gate(mode, message=''){
  const el = $('#cloudGate');
  if(!el) return;
  el.hidden = mode === 'hide';
  $('#cloudConfigMissing')?.toggleAttribute('hidden', mode !== 'config');
  $('#cloudLoginForm')?.toggleAttribute('hidden', mode !== 'login');
  $('#cloudUnauthorized')?.toggleAttribute('hidden', mode !== 'unauthorized');
  if(message){
    const target = mode==='unauthorized' ? $('#cloudUnauthorizedMessage') : $('#cloudGateMessage');
    if(target) target.textContent = message;
  }
}
function onceAuthState(){
  return new Promise(resolve => {
    const off = onAuthStateChanged(auth, user => { off(); resolve(user); });
  });
}
async function isAdmin(user){
  if(!user) return false;
  const snap = await getDoc(doc(db,'admins',user.uid));
  return snap.exists() && snap.data()?.enabled !== false;
}
function normalizeLoaded(data, mode){
  return {
    version: data.version || '2.0.0-cloud', mode,
    counters: data.counters || {jobs:{},invoices:{}},
    jobs: data.jobs || [], income: data.income || [], expenses: data.expenses || [],
    materials: data.materials || [], invoices: data.invoices || [], history: data.history || [],
    taxSettings: data.taxSettings || {}
  };
}
async function readMode(mode){
  const metaSnap = await getDoc(doc(db,'modes',mode,'meta','state'));
  if(!metaSnap.exists()) return null;
  const meta = metaSnap.data();
  const result = {version:meta.version, counters:meta.counters||{jobs:{},invoices:{}}, taxSettings:meta.taxSettings||{}};
  for(const name of collections){
    const snap = await getDocs(collection(db,'modes',mode,name));
    result[name] = snap.docs.map(d => ({...d.data(), id:d.id}));
  }
  return normalizeLoaded(result,mode);
}
async function writeCollection(mode, name, items){
  const ref = collection(db,'modes',mode,name);
  const existing = await getDocs(ref);
  const incomingIds = new Set(items.map(x => String(x.id)));
  const ops = [];
  const existingMap=new Map(existing.docs.map(d=>[d.id,d.data()]));
  existing.docs.forEach(d => { if(!incomingIds.has(d.id)) ops.push({type:'delete',ref:d.ref}); });
  items.forEach(item => {
    const data=clean(item), old=existingMap.get(String(item.id));
    if(!old || stableStringify(old)!==stableStringify(data)) ops.push({type:'set',ref:doc(db,'modes',mode,name,String(item.id)),data});
  });
  for(let i=0;i<ops.length;i+=400){
    const batch = writeBatch(db);
    ops.slice(i,i+400).forEach(op => op.type==='delete' ? batch.delete(op.ref) : batch.set(op.ref,op.data));
    await batch.commit();
  }
}
async function syncData(mode, data){
  if(!adminUser || !db) return;
  setCloudStatus('Ukládám…','sync');
  const safe = clean(data);
  await setDoc(doc(db,'modes',mode,'meta','state'),{
    version:safe.version||'2.0.0-cloud', mode,
    counters:safe.counters||{jobs:{},invoices:{}}, taxSettings:safe.taxSettings||{},
    updatedAt:serverTimestamp(), updatedBy:adminUser.uid
  },{merge:true});
  for(const name of collections) await writeCollection(mode,name,safe[name]||[]);
  setCloudStatus('Uloženo v cloudu','ok');
}
function scheduleDataSync(mode,data){
  if(!adminUser || !db) return;
  clearTimeout(syncTimers.get(mode));
  syncTimers.set(mode,setTimeout(()=>syncData(mode,data).catch(err=>{
    console.error(err); setCloudStatus('Chyba ukládání','error');
  }),700));
}
async function loadCompany(){
  const snap = await getDoc(doc(db,'settings','company'));
  return snap.exists() ? snap.data().value || null : null;
}
async function syncCompany(settings){
  if(!adminUser || !db) return;
  setCloudStatus('Ukládám…','sync');
  await setDoc(doc(db,'settings','company'),{value:clean(settings),updatedAt:serverTimestamp(),updatedBy:adminUser.uid});
  setCloudStatus('Uloženo v cloudu','ok');
}
function scheduleCompanySync(settings){
  clearTimeout(syncTimers.get('company'));
  syncTimers.set('company',setTimeout(()=>syncCompany(settings).catch(err=>{
    console.error(err);setCloudStatus('Chyba ukládání','error');
  }),500));
}
async function migrateOrLoadMode(mode){
  const remote = await readMode(mode);
  const key = storagePrefix + mode + '_data';
  if(remote){
    localStorage.setItem(key,JSON.stringify(remote));
    return;
  }
  const raw = localStorage.getItem(key);
  if(raw){
    try{ await syncData(mode,JSON.parse(raw)); }catch(err){ console.error('První synchronizace selhala',err); }
  }
}
async function migrateOrLoadCompany(){
  const remote = await loadCompany();
  const key = storagePrefix + 'company_settings';
  if(remote){ localStorage.setItem(key,JSON.stringify(remote)); return; }
  const raw = localStorage.getItem(key);
  if(raw){ try{ await syncCompany(JSON.parse(raw)); }catch(err){ console.error(err); } }
}
function waitForAdminLogin(){
  return new Promise(resolve => {
    const form = $('#cloudLoginForm');
    if(!form){ resolve(false); return; }
    const handler = async e => {
      e.preventDefault();
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      const msg = $('#cloudLoginMessage');
      if(msg) msg.textContent = 'Přihlašuji…';
      try{
        const cred = await signInWithEmailAndPassword(auth,email,password);
        if(!(await isAdmin(cred.user))){
          const uid = cred.user.uid;
          await signOut(auth);
          gate('unauthorized',`Přihlášení proběhlo, ale účet ještě nemá oprávnění správce. UID: ${uid}`);
          if($('#cloudAdminUid')) $('#cloudAdminUid').textContent = uid;
          return;
        }
        form.removeEventListener('submit',handler);
        adminUser = cred.user;
        resolve(true);
      }catch(err){
        console.error(err);
        if(msg) msg.textContent = 'Přihlášení se nepodařilo. Zkontroluj e-mail a heslo.';
      }
    };
    form.addEventListener('submit',handler);
  });
}
async function bootstrap(prefix){
  if(bootPromise) return bootPromise;
  storagePrefix = prefix || storagePrefix;
  bootPromise = (async()=>{
    if(!configured){ gate('config'); setCloudStatus('Firebase nenastaven','error'); return false; }
    app = initializeApp(config); auth = getAuth(app); db = getFirestore(app);
    let user = await onceAuthState();
    if(user && await isAdmin(user)) adminUser = user;
    else {
      if(user) await signOut(auth);
      gate('login');
      const ok = await waitForAdminLogin();
      if(!ok) return false;
    }
    gate('hide');
    setCloudStatus('Načítám cloud…','sync');
    await migrateOrLoadCompany();
    await migrateOrLoadMode('test');
    await migrateOrLoadMode('live');
    setCloudStatus('Online • cloud','ok');
    const emailEl = $('#cloudUserEmail'); if(emailEl) emailEl.textContent = adminUser.email || '';
    $('#cloudLogout')?.addEventListener('click', async()=>{ await signOut(auth); location.reload(); });
    return true;
  })();
  return bootPromise;
}
function timestampToIso(v){
  if(!v) return '';
  if(typeof v === 'string') return v;
  if(v.toDate) return v.toDate().toISOString();
  return '';
}
async function loadInquiries(){
  if(!adminUser) return [];
  const snap = await getDocs(query(collection(db,'inquiries'),orderBy('createdAt','desc')));
  return snap.docs.map(d=>{
    const x=d.data();
    return {...x,id:d.id,createdAt:timestampToIso(x.createdAt),updatedAt:timestampToIso(x.updatedAt)};
  });
}
async function loadInquiryPhotos(inquiryId){
  const snap = await getDocs(collection(db,'inquiries',inquiryId,'photos'));
  return snap.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(a.index||0)-(b.index||0));
}
async function updateInquiry(id,patch){
  await updateDoc(doc(db,'inquiries',id),{...clean(patch),updatedAt:serverTimestamp(),updatedBy:adminUser.uid});
}

window.JPCloud = { bootstrap, scheduleDataSync, scheduleCompanySync, syncData, loadInquiries, loadInquiryPhotos, updateInquiry, get user(){return adminUser;} };
window.dispatchEvent(new Event('jp-cloud-module-ready'));
