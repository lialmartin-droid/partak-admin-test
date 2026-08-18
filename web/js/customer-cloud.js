import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js';
import { getFirestore, collection, addDoc, doc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js';

const config = window.JP_FIREBASE_CONFIG || {};
const configured = ['apiKey','authDomain','projectId','appId'].every(k=>String(config[k]||'').trim());
const environment = window.JP_CUSTOMER_ENVIRONMENT === 'live' ? 'live' : 'test';
let app,auth,db,authPromise;

function onceAuth(){
  if(authPromise) return authPromise;
  authPromise = new Promise(async(resolve,reject)=>{
    if(!configured){ reject(new Error('Firebase není nastaven.')); return; }
    app ||= initializeApp(config); auth ||= getAuth(app); db ||= getFirestore(app);
    const off = onAuthStateChanged(auth, async user=>{
      if(user){ off(); resolve(user); return; }
      try{ const cred=await signInAnonymously(auth); off(); resolve(cred.user); }catch(e){ off(); reject(e); }
    });
  });
  return authPromise;
}
function loadImage(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file);const img=new Image();
    img.onload=()=>{URL.revokeObjectURL(url);resolve(img)};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Fotografii se nepodařilo načíst.'))};img.src=url;
  });
}
function canvasBlob(canvas,quality){
  return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
}
function blobToBase64(blob){
  return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=reject;r.readAsDataURL(blob)});
}
async function compressPhoto(file){
  const img=await loadImage(file);let maxDim=1600;let quality=.78;let blob=null;
  for(let attempt=0;attempt<6;attempt++){
    const scale=Math.min(1,maxDim/Math.max(img.naturalWidth,img.naturalHeight));
    const w=Math.max(1,Math.round(img.naturalWidth*scale)),h=Math.max(1,Math.round(img.naturalHeight*scale));
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
    blob=await canvasBlob(canvas,quality);
    if(blob && blob.size<=560*1024) break;
    maxDim=Math.round(maxDim*.82);quality=Math.max(.56,quality-.06);
  }
  if(!blob) throw new Error('Fotografii se nepodařilo zpracovat.');
  if(blob.size>700*1024) throw new Error(`Fotografie ${file.name} je i po zmenšení příliš velká.`);
  return {name:file.name.replace(/\.[^.]+$/,'')+'.jpg',mime:'image/jpeg',size:blob.size,base64:await blobToBase64(blob)};
}
async function submitInquiry(fields,files,onProgress=()=>{}){
  const user=await onceAuth();
  const ref=await addDoc(collection(db,'inquiries'),{
    ownerUid:user.uid, environment, status:'Nová',
    service:fields.service||'', description:fields.description||'', name:fields.name||'', phone:fields.phone||'',
    location:fields.location||'', preferredWhen:fields.when||'', email:fields.email||'', contactTime:fields.contactTime||'',
    priceEstimate:!!fields.priceEstimate, consentRecorded:true, photoCount:0,
    createdAt:serverTimestamp(), updatedAt:serverTimestamp()
  });
  let uploaded=0;
  for(let i=0;i<files.length;i++){
    onProgress(`Zpracovávám fotografii ${i+1}/${files.length}…`);
    const p=await compressPhoto(files[i]);
    await addDoc(collection(db,'inquiries',ref.id,'photos'),{ownerUid:user.uid,index:i,...p,createdAt:serverTimestamp()});
    uploaded++;
  }
  await updateDoc(doc(db,'inquiries',ref.id),{photoCount:uploaded,updatedAt:serverTimestamp()});
  return {id:ref.id,photoCount:uploaded,environment};
}
window.JPCustomerCloud={configured,environment,submitInquiry};
window.dispatchEvent(new Event('jp-customer-cloud-ready'));
