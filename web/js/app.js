const menuButton = document.querySelector('.menu-button');
const nav = document.querySelector('.main-nav');
const navLinks = document.querySelectorAll('.main-nav a');
const requestForm = document.querySelector('#requestForm');
const formStatus = document.querySelector('#formStatus');
const photosInput = document.querySelector('#photos');
const photoList = document.querySelector('#photoList');
const submitButton = document.querySelector('#requestSubmitButton');
const year = document.querySelector('#year');

const MAX_PHOTOS = 8;
const MAX_PHOTO_SIZE = 10 * 1024 * 1024;

if (year) year.textContent = new Date().getFullYear();

if (menuButton && nav) {
  menuButton.addEventListener('click', () => {
    const isOpen = nav.classList.toggle('open');
    menuButton.setAttribute('aria-expanded', String(isOpen));
    menuButton.textContent = isOpen ? '✕' : '☰';
  });
  navLinks.forEach(link => link.addEventListener('click', () => {
    nav.classList.remove('open'); menuButton.setAttribute('aria-expanded','false'); menuButton.textContent='☰';
  }));
}

function formatFileSize(bytes){
  if(bytes < 1024*1024) return `${Math.max(1,Math.round(bytes/1024))} kB`;
  return `${(bytes/(1024*1024)).toFixed(1)} MB`;
}
function renderPhotoList(){
  if(!photosInput||!photoList)return;
  const files=Array.from(photosInput.files||[]); photoList.innerHTML='';
  if(!files.length)return;
  if(files.length>MAX_PHOTOS){photoList.innerHTML=`<div class="form-status error">Vyberte nejvýše ${MAX_PHOTOS} fotografií.</div>`;return;}
  if(files.some(f=>f.size>MAX_PHOTO_SIZE)){photoList.innerHTML='<div class="form-status error">Jedna fotografie může mít nejvýše 10 MB.</div>';return;}
  const count=document.createElement('div');count.className='photo-count';count.textContent=`Vybráno fotografií: ${files.length}/${MAX_PHOTOS}`;photoList.appendChild(count);
  files.forEach(file=>{const item=document.createElement('div');item.className='photo-item';const name=document.createElement('span');name.textContent=file.name;const size=document.createElement('span');size.textContent=formatFileSize(file.size);item.append(name,size);photoList.appendChild(item);});
}
photosInput?.addEventListener('change',renderPhotoList);

function waitForCustomerCloud(){
  if(window.JPCustomerCloud) return Promise.resolve(window.JPCustomerCloud);
  return new Promise(resolve=>window.addEventListener('jp-customer-cloud-ready',()=>resolve(window.JPCustomerCloud),{once:true}));
}

if(requestForm && formStatus){
  requestForm.addEventListener('submit', async event=>{
    event.preventDefault();
    if(!requestForm.checkValidity()){requestForm.reportValidity();formStatus.textContent='Doplňte prosím povinné údaje.';formStatus.className='form-status error';return;}
    const files=Array.from(photosInput?.files||[]);
    if(files.length>MAX_PHOTOS){formStatus.textContent=`Přiložit lze nejvýše ${MAX_PHOTOS} fotografií.`;formStatus.className='form-status error';return;}
    if(files.some(file=>file.size>MAX_PHOTO_SIZE)){formStatus.textContent='Jedna fotografie může mít nejvýše 10 MB.';formStatus.className='form-status error';return;}
    const fd=new FormData(requestForm);
    const fields={service:fd.get('service'),description:fd.get('description'),name:fd.get('name'),phone:fd.get('phone'),location:fd.get('location'),when:fd.get('when'),email:fd.get('email'),contactTime:fd.get('contactTime'),priceEstimate:fd.has('priceEstimate')};
    submitButton.disabled=true;submitButton.textContent='Odesílám…';formStatus.textContent='Připravuji bezpečné odeslání…';formStatus.className='form-status';
    try{
      const cloud=await waitForCustomerCloud();
      if(!cloud?.configured) throw new Error('Firebase není nastaven.');
      const result=await cloud.submitInquiry(fields,files,msg=>{formStatus.textContent=msg;formStatus.className='form-status';});
      formStatus.textContent=`Poptávka byla odeslána. Evidenční kód: ${result.id.slice(0,8).toUpperCase()}. Ozveme se po jejím posouzení.`;
      formStatus.className='form-status success';requestForm.reset();renderPhotoList();
    }catch(err){
      console.error(err);formStatus.textContent='Poptávku se nepodařilo odeslat. Zkuste to prosím znovu nebo zavolejte na +420 732 687 040.';formStatus.className='form-status error';
    }finally{submitButton.disabled=false;submitButton.textContent='Odeslat poptávku';}
  });
}
