import {webURL,renderRich,renderGallery,hydrateImages} from './article-tools.js?v=20261231';
const supported=new Set(['image/png','image/jpeg','image/webp']);
const maxFile=15*1024*1024;
const asDataURL=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
const asBlob=(canvas,type,quality)=>new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('圖片轉換失敗')),type,quality));
// Firestore fallback keeps a resized copy in its own document, safely below the per-document limit.
async function fitForFirestore(file){
  if(file.size<=650000)return asDataURL(file);
  const bitmap=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    for(let size=2400;size>=700;size=Math.floor(size*.76)){
      const scale=Math.min(1,size/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for(const quality of [.88,.77,.65]){
        const blob=await asBlob(canvas,'image/webp',quality);if(blob.size<=650000&&blob.type==='image/webp')return asDataURL(blob);
      }
    }
  }finally{bitmap.close()}
  throw new Error('圖片過大，請先縮小檔案再上傳');
}
export function makeSaveImage({app,db,doc,setDoc,getDoc,auth}){
  let storageUnavailable=false;
  return async (id,file)=>{
    if(!auth.currentUser)throw new Error('請重新登入管理後台');
    // Use the existing Firebase Storage bucket and its configured authorization first.
    if(!storageUnavailable){
      try{
        const {getStorage,ref,uploadBytes,getDownloadURL}=await import('https://www.gstatic.com/firebasejs/12.2.1/firebase-storage.js');
        const storage=getStorage(app);storage.maxUploadRetryTime=8000;storage.maxOperationRetryTime=8000;
        const ext=file.type==='image/png'?'png':file.type==='image/jpeg'?'jpg':'webp';
        const target=ref(storage,`article-images/${id}.${ext}`);
        await uploadBytes(target,file,{contentType:file.type});
        const url=await getDownloadURL(target);
        if(!webURL(url))throw new Error('無法取得圖片網址');return url;
      }catch(err){
        storageUnavailable=true;
        console.warn('Firebase Storage unavailable; saving compressed article image to Firestore.',err?.code||'storage unavailable');
      }
    }
    const data=await fitForFirestore(file);
    if(typeof data!=='string'||data.length>900000||!/^data:image\/(?:webp|jpeg|png);base64,/.test(data))throw new Error('圖片超過可儲存大小');
    const target=doc(db,'article_images',id);
    await setDoc(target,{data,name:file.name.slice(0,200),created_at:new Date().toISOString()});
    const check=await getDoc(target);if(!check.exists()||check.data().data!==data)throw new Error('圖片儲存驗證失敗');
    return 'f4image:'+id;
  }
}
export function editorMarkup(prefix){
  return `<div class="article-toolbar" id="${prefix}Tools">
    <button type="button" class="btn ghost" data-act="link">插入超連結</button>
    <button type="button" class="btn green" data-act="file">＋ 從電腦新增圖片</button>
    <button type="button" class="btn ghost" data-act="image-url">插入圖片網址</button>
    <input type="file" data-files accept="image/png,image/jpeg,image/webp" multiple hidden>
    <p class="article-helper">網址直接貼上即可點擊；也可使用按鈕設定連結文字。圖片插入游標位置，支援 JPG、PNG、WebP（單張 15 MB 內）。插圖會在儲存文章時上傳。</p>
    <div class="article-upload-status" role="status" aria-live="polite"></div>
    <details class="article-preview"><summary>預覽文章（含圖片與超連結）</summary><div class="article-preview-body"></div></details>
  </div>`;
}
export function mountArticleEditor({prefix,body,images,saveImage,readImage}){
  const toolbar=document.getElementById(prefix+'Tools'),pending=new Map();
  const files=toolbar.querySelector('[data-files]'),status=toolbar.querySelector('.article-upload-status'),details=toolbar.querySelector('details'),preview=toolbar.querySelector('.article-preview-body');
  const parseLines=()=>String(images.value||'').split(/\n+/).map(x=>x.trim()).filter(Boolean);
  let busy=false;
  const message=s=>{status.textContent=s};
  function insert(text){
    const start=body.selectionStart??body.value.length,end=body.selectionEnd??start;
    body.setRangeText(text,start,end,'end');body.focus();refresh();
  }
  const refresh=()=>{
    if(!details.open)return;
    preview.innerHTML=renderRich(body.value)+renderGallery(parseLines(),body.value);
    hydrateImages(preview,readImage,pending);
  };
  function reset(){for(const {preview} of pending.values())URL.revokeObjectURL(preview);pending.clear();files.value='';message('');refresh()}
  const pickURL=()=>{const value=prompt('貼上完整網址（https:// 或 http://）');if(value===null)return '';const url=webURL(value);if(!url)alert('請輸入有效的 http:// 或 https:// 網址');return url.replaceAll(')','%29')};
  toolbar.querySelector('[data-act="link"]').onclick=()=>{
    const url=pickURL();if(!url)return;
    const label=prompt('要顯示的連結文字（留空則直接顯示網址）',body.value.slice(body.selectionStart,body.selectionEnd)||'');
    if(label===null)return;
    const text=label.trim().replace(/[\[\]\r\n]/g,' ');
    insert(text?`[${text}](${url})`:url);
  };
  toolbar.querySelector('[data-act="image-url"]').onclick=()=>{const url=pickURL();if(url)insert(`\n[圖片](${url})\n`)};
  toolbar.querySelector('[data-act="file"]').onclick=()=>files.click();
  files.onchange=()=>{
    const selected=[...files.files];files.value='';
    const refs=[],errors=[];
    for(const file of selected){
      if(!supported.has(file.type)||file.size>maxFile||file.size<=0){errors.push(file.name);continue}
      const id=crypto.randomUUID();
      pending.set(id,{file,preview:URL.createObjectURL(file),saved:null});
      refs.push(`[圖片](f4pending:${id})`);
    }
    if(refs.length){insert('\n'+refs.join('\n')+'\n');details.open=true;refresh()}
    message([refs.length?`已選擇 ${refs.length} 張圖片，儲存文章時上傳。`:'',errors.length?'略過不支援或超過大小的圖片：'+errors.join('、'):''].filter(Boolean).join(' '));
  };
  const onInput=()=>refresh();
  body.addEventListener('input',onInput);images.addEventListener('input',onInput);details.addEventListener('toggle',refresh);
  return {
    reset,refresh,
    dispose(){reset();body.removeEventListener('input',onInput);images.removeEventListener('input',onInput)},
    async resolve(){
      if(busy)throw new Error('圖片正在處理');
      busy=true;const controls=[...toolbar.querySelectorAll('button')].filter(x=>!x.disabled);controls.forEach(x=>x.disabled=true);
      const wasBodyReadOnly=body.readOnly,wasImagesReadOnly=images.readOnly;body.readOnly=images.readOnly=true;
      try{
        let content=body.value,raw=images.value;
        const ids=[...new Set([...((content+'\n'+raw).matchAll(/f4pending:([a-zA-Z0-9_-]{10,80})/g))].map(m=>m[1]))];
        for(let i=0;i<ids.length;i++){
          const id=ids[i],image=pending.get(id);if(!image)throw new Error('圖片暫存已失效，請重新選擇該張圖片');
          message(`處理圖片 ${i+1} / ${ids.length}…`);
          image.saved??=await saveImage(id,image.file);
          content=content.replaceAll('f4pending:'+id,image.saved);raw=raw.replaceAll('f4pending:'+id,image.saved);
        }
        body.value=content;images.value=raw;
        message(ids.length?'圖片已上傳，正在儲存文章…':'');
        const gallery=raw.split(/\n+/).map(x=>x.trim()).filter(Boolean);
        if(gallery.some(v=>!webURL(v)&&!/^f4image:[a-zA-Z0-9_-]{10,80}$/.test(v)))throw new Error('圖片網址欄請填有效圖片網址，每行一個');
        refresh();return {content,images:[...new Set(gallery)]};
      }finally{busy=false;controls.forEach(x=>x.disabled=false);body.readOnly=wasBodyReadOnly;images.readOnly=wasImagesReadOnly}
    }
  }
}
