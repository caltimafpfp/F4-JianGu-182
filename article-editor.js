import {webURL,renderRich,renderGallery,hydrateImages,inlineImages,imageTag,imageSizeMap,validImageSize,IMAGE_SIZES,DEFAULT_IMAGE_SIZE,DEFAULT_COVER,DEFAULT_TEXT_SIZE,MIN_TEXT_SIZE,MAX_TEXT_SIZE,articleTextSize} from './article-tools.js?v=20261231-textsize1';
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
const sizeOptions=(selected)=>IMAGE_SIZES.map(([v,label])=>`<option value="${v}" ${v===selected?'selected':''}>${label}</option>`).join('');
export function coverMarkup(prefix){
  return `<div class="cover-editor" id="${prefix}Cover">
    <strong>文章封面圖片（標題縮圖）</strong>
    <div class="cover-controls">
      <div class="cover-preview" aria-label="目前封面預覽"></div>
      <div class="cover-actions">
        <div class="cover-status" role="status"></div>
        <div class="cover-buttons">
          <button type="button" class="btn green" data-cover-file>選擇／更換封面圖片</button>
          <button type="button" class="btn ghost" data-cover-url>使用圖片網址</button>
          <button type="button" class="btn ghost" data-cover-remove>移除封面</button>
        </div>
        <input type="file" data-cover-input accept="image/png,image/jpeg,image/webp" hidden>
      </div>
    </div>
    <p class="article-helper">封面只用於文章列表，不會插入文章內文。儲存文章後生效。</p>
  </div>`;
}
export function editorMarkup(prefix){
  const textOptions=Array.from({length:MAX_TEXT_SIZE-MIN_TEXT_SIZE+1},(_,i)=>MIN_TEXT_SIZE+i).map(v=>`<option value="${v}" ${v===DEFAULT_TEXT_SIZE?'selected':''}>${v} px${v===DEFAULT_TEXT_SIZE?'（建議）':''}</option>`).join('');
  return `<div class="article-toolbar" id="${prefix}Tools">
    <label class="article-size-label">文章內文字體大小 <select class="select" data-text-size>${textOptions}</select><button type="button" class="btn ghost" data-reset-text-size>恢復建議大小</button></label>
    <p class="article-helper">只調整這篇文章的完整內文；不影響標題、封面與圖片尺寸。選擇後可立即預覽，儲存後生效。</p>
    <label class="article-size-label">新增插圖大小 <select class="select" data-new-size>${sizeOptions('400')}</select></label>
    <button type="button" class="btn ghost" data-act="link">插入超連結</button>
    <button type="button" class="btn green" data-act="file">＋ 從電腦新增圖片</button>
    <button type="button" class="btn ghost" data-act="image-url">插入圖片網址</button>
    <input type="file" data-files accept="image/png,image/jpeg,image/webp" multiple hidden>
    <p class="article-helper">選擇大小後新增插圖，也可以在下方調整每張已插入的圖片。圖片插入游標位置；JPG、PNG、WebP（單張 15 MB 內），儲存文章時上傳。</p>
    <div class="article-upload-status" role="status" aria-live="polite"></div>
    <div class="article-image-controls" hidden><strong>已插入的圖片・調整大小</strong><div data-image-list></div></div>
    <details class="article-preview"><summary>預覽文章（含圖片與超連結）</summary><div class="article-preview-body"></div></details>
  </div>`;
}
export function mountArticleEditor({prefix,body,images,saveImage,readImage,row=null,legacyCover=false}){
  const toolbar=document.getElementById(prefix+'Tools'),cover=document.getElementById(prefix+'Cover'),pending=new Map();
  const files=toolbar.querySelector('[data-files]'),status=toolbar.querySelector('.article-upload-status'),details=toolbar.querySelector('details'),preview=toolbar.querySelector('.article-preview-body');
  const textSize=toolbar.querySelector('[data-text-size]'),legacyTextField=prefix==='ge'?'content_size':'body_size';
  textSize.value=String(articleTextSize(row,legacyTextField));
  const newSize=toolbar.querySelector('[data-new-size]'),imageList=toolbar.querySelector('[data-image-list]'),listBox=toolbar.querySelector('.article-image-controls');
  const coverInput=cover.querySelector('[data-cover-input]'),coverPreview=cover.querySelector('.cover-preview'),coverStatus=cover.querySelector('.cover-status');
  const parseLines=()=>String(images.value||'').split(/\n+/).map(x=>x.trim()).filter(Boolean);
  const refs=()=>[...new Set([...inlineImages(body.value),...parseLines()])].filter(ref=>!!imageTag(ref));
  const accept=file=>supported.has(file.type)&&file.size<=maxFile&&file.size>0;
  let busy=false,sizes=imageSizeMap(row),coverValue=typeof row?.cover_image==='string'?row.cover_image:undefined;
  let lastList='',lastCover='';
  const message=s=>{status.textContent=s};
  function addPending(file){
    const id=crypto.randomUUID();pending.set(id,{file,preview:URL.createObjectURL(file),saved:null});return 'f4pending:'+id;
  }
  function refreshCover(){
    const ref=coverValue===undefined?(legacyCover?(parseLines()[0]||inlineImages(body.value)[0]||''):''):coverValue;
    const shown=ref||(legacyCover?DEFAULT_COVER:'');
    const description=ref?(coverValue===undefined?'目前沿用第一張文章圖片':'已選擇獨立封面'):(legacyCover?'未選擇封面，將顯示 F4 LOGO':'未選擇封面');
    const key=JSON.stringify([shown,description]);
    if(key===lastCover)return;lastCover=key;
    coverPreview.innerHTML=imageTag(shown,'封面預覽')||'<span>無封面</span>';
    coverStatus.textContent=description;hydrateImages(coverPreview,readImage,pending);
  }
  function refreshList(){
    const all=refs(),key=JSON.stringify(all.map(ref=>[ref,sizes.get(ref)??DEFAULT_IMAGE_SIZE]));
    if(key===lastList)return;lastList=key;listBox.hidden=!all.length;
    imageList.innerHTML=all.map((ref,i)=>`<div class="article-image-row"><div class="article-image-thumb">${imageTag(ref,'圖片 '+(i+1))}</div><label>圖片 ${i+1} <select class="select" data-size-index="${i}">${sizeOptions(sizes.get(ref)??DEFAULT_IMAGE_SIZE)}</select></label></div>`).join('');
    imageList.querySelectorAll('[data-size-index]').forEach(select=>select.onchange=()=>{
      sizes.set(all[Number(select.dataset.sizeIndex)],validImageSize(select.value));
      lastList=JSON.stringify(all.map(ref=>[ref,sizes.get(ref)??DEFAULT_IMAGE_SIZE]));
      details.open=true;refresh();
    });
    hydrateImages(imageList,readImage,pending);
  }
  function refresh(){
    refreshCover();refreshList();
    if(!details.open)return;
    preview.style.fontSize=articleTextSize({article_text_size:textSize.value},legacyTextField)+'px';
    preview.innerHTML=renderRich(body.value,sizes)+renderGallery(parseLines(),body.value,sizes);
    hydrateImages(preview,readImage,pending);
  }
  function insert(text){
    const start=body.selectionStart??body.value.length,end=body.selectionEnd??start;
    body.setRangeText(text,start,end,'end');body.focus();refresh();
  }
  function clearPending(){for(const {preview} of pending.values())URL.revokeObjectURL(preview);pending.clear();files.value=coverInput.value=''}
  function reset(next=null){
    clearPending();sizes=imageSizeMap(next);coverValue=typeof next?.cover_image==='string'?next.cover_image:undefined;newSize.value='400';textSize.value=String(articleTextSize(next,legacyTextField));lastList=lastCover='';message('');refresh();
  }
  const pickURL=()=>{const value=prompt('貼上完整網址（https:// 或 http://）');if(value===null)return '';const url=webURL(value);if(!url)alert('請輸入有效的 http:// 或 https:// 網址');return url.replaceAll(')','%29')};
  cover.querySelector('[data-cover-file]').onclick=()=>coverInput.click();
  coverInput.onchange=()=>{
    const file=coverInput.files[0];coverInput.value='';
    if(!file)return;
    if(!accept(file)){alert('請選擇 15 MB 內的 JPG、PNG、WebP 圖片');return}
    coverValue=addPending(file);refreshCover();
  };
  cover.querySelector('[data-cover-url]').onclick=()=>{const url=pickURL();if(url){coverValue=url;refreshCover()}};
  cover.querySelector('[data-cover-remove]').onclick=()=>{coverValue='';refreshCover()};
  toolbar.querySelector('[data-act="link"]').onclick=()=>{
    const url=pickURL();if(!url)return;
    const label=prompt('要顯示的連結文字（留空則直接顯示網址）',body.value.slice(body.selectionStart,body.selectionEnd)||'');
    if(label===null)return;
    const text=label.trim().replace(/[\[\]\r\n]/g,' ');
    insert(text?`[${text}](${url})`:url);
  };
  toolbar.querySelector('[data-act="image-url"]').onclick=()=>{
    const url=pickURL();if(url){sizes.set(url,validImageSize(newSize.value));insert(`\n[圖片](${url})\n`);details.open=true;refresh()}
  };
  toolbar.querySelector('[data-act="file"]').onclick=()=>files.click();
  files.onchange=()=>{
    const selected=[...files.files];files.value='';
    const inserted=[],errors=[];
    for(const file of selected){
      if(!accept(file)){errors.push(file.name);continue}
      const ref=addPending(file);sizes.set(ref,validImageSize(newSize.value));inserted.push(`[圖片](${ref})`);
    }
    if(inserted.length){insert('\n'+inserted.join('\n')+'\n');details.open=true;refresh()}
    message([inserted.length?`已選擇 ${inserted.length} 張圖片，儲存文章時上傳。`:'',errors.length?'略過不支援或超過大小的圖片：'+errors.join('、'):''].filter(Boolean).join(' '));
  };
  textSize.onchange=()=>{details.open=true;refresh()};
  toolbar.querySelector('[data-reset-text-size]').onclick=()=>{textSize.value=String(DEFAULT_TEXT_SIZE);details.open=true;refresh()};
  let timer;
  const onInput=()=>{clearTimeout(timer);timer=setTimeout(refresh,150)};
  body.addEventListener('input',onInput);images.addEventListener('input',onInput);details.addEventListener('toggle',refresh);
  refresh();
  return {
    reset,refresh,
    dispose(){clearTimeout(timer);clearPending();body.removeEventListener('input',onInput);images.removeEventListener('input',onInput);details.removeEventListener('toggle',refresh)},
    async resolve(){
      if(busy)throw new Error('圖片正在處理');
      busy=true;const controls=[...toolbar.querySelectorAll('button,input,select'),...cover.querySelectorAll('button,input')].filter(x=>!x.disabled);controls.forEach(x=>x.disabled=true);
      const wasBodyReadOnly=body.readOnly,wasImagesReadOnly=images.readOnly;body.readOnly=images.readOnly=true;
      try{
        let content=body.value,raw=images.value,nextCover=coverValue;
        const ids=[...new Set([...((content+'\n'+raw+'\n'+(nextCover||'')).matchAll(/f4pending:([a-zA-Z0-9_-]{10,80})/g))].map(m=>m[1]))];
        for(let i=0;i<ids.length;i++){
          const id=ids[i],image=pending.get(id);if(!image)throw new Error('圖片暫存已失效，請重新選擇該張圖片');
          message(`處理圖片 ${i+1} / ${ids.length}…`);
          image.saved??=await saveImage(id,image.file);
          const temp='f4pending:'+id;
          content=content.replaceAll(temp,image.saved);raw=raw.replaceAll(temp,image.saved);
          if(nextCover===temp)nextCover=image.saved;
          if(sizes.has(temp))sizes.set(image.saved,sizes.get(temp));
        }
        const gallery=raw.split(/\n+/).map(x=>x.trim()).filter(Boolean);
        if(gallery.some(v=>!webURL(v)&&!/^f4image:[a-zA-Z0-9_-]{10,80}$/.test(v)))throw new Error('圖片網址欄請填有效圖片網址，每行一個');
        body.value=content;images.value=raw;coverValue=nextCover;
        const image_sizes=refs().filter(ref=>sizes.has(ref)).map(ref=>({ref,size:sizes.get(ref)}));
        message(ids.length?'圖片已上傳，正在儲存文章…':'');
        refresh();return {content,images:[...new Set(gallery)],image_sizes,article_text_size:articleTextSize({article_text_size:textSize.value},legacyTextField),...(coverValue===undefined?{}:{cover_image:coverValue})};
      }finally{busy=false;controls.forEach(x=>x.disabled=false);body.readOnly=wasBodyReadOnly;images.readOnly=wasImagesReadOnly}
    }
  }
}

