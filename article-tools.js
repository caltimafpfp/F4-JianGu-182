/* Plain-text article formatting. Only explicit HTTP(S) links and validated image references are rendered. */
const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
export function webURL(value){
  const s=String(value??'').trim();
  if(!/^https?:\/\//i.test(s)||/[\s\u0000-\u001f\u007f<>"']/u.test(s))return '';
  try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&u.hostname&&!u.username&&!u.password?u.href:'';}catch{return ''}
}
const imageRef=/^f4image:([a-zA-Z0-9_-]{10,80})$/;
const pendingRef=/^f4pending:([a-zA-Z0-9_-]{10,80})$/;
const inlinePattern=/\[圖片\]\(([^\s)]+)\)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'，。！？；、）】》]+)/giu;
// Explicit links use [顯示文字](https://網址), images use [圖片](網址或圖片編號).
function tokens(){return new RegExp(inlinePattern.source, 'giu')}
// Older articles may have inherited oversized values. Explicit new settings take precedence.
export const DEFAULT_TEXT_SIZE=18;
export const MIN_TEXT_SIZE=12;
export const MAX_TEXT_SIZE=36;
function parseTextSize(value){
  const n=Number(value);
  return Number.isInteger(n)&&n>=MIN_TEXT_SIZE&&n<=MAX_TEXT_SIZE?n:null;
}
export function articleTextSize(row,legacyField){
  const chosen=parseTextSize(row?.article_text_size);
  if(chosen!==null)return chosen;
  const legacy=parseTextSize(row?.[legacyField]);
  return legacy!==null&&legacy<=24?legacy:DEFAULT_TEXT_SIZE;
}
export const DEFAULT_IMAGE_SIZE='600';
export const IMAGE_SIZES=[['200','小型（200px）'],['400','中型（400px）'],['600','大型（600px）'],['original','原始尺寸（不超出畫面）']];
export const validImageSize=value=>IMAGE_SIZES.some(([v])=>v===String(value))?String(value):DEFAULT_IMAGE_SIZE;
export function imageSizeMap(row){
  return new Map((Array.isArray(row?.image_sizes)?row.image_sizes:[]).filter(x=>x&&typeof x.ref==='string').map(x=>[x.ref,validImageSize(x.size)]));
}
export function imageTag(ref,alt='文章圖片',className='',size=null){
  const url=webURL(ref), id=imageRef.exec(String(ref)), pending=pendingRef.exec(String(ref));
  const attrs=url?`src="${esc(url)}"`:id?`data-f4-image="${esc(id[1])}"`:pending?`data-f4-pending="${esc(pending[1])}"`:'';
  if(!attrs)return '';
  const display=size===null?'':` data-article-zoom tabindex="0" role="button" title="點擊放大圖片" aria-label="放大文章圖片" style="max-width:${validImageSize(size)==='original'?'100%':`min(100%, ${validImageSize(size)}px)`};max-height:none;height:auto;width:auto;cursor:zoom-in"`;
  return `<img ${attrs} class="${esc(className)}" alt="${esc(alt)}" loading="lazy" decoding="async"${display}>`;
}
export function renderRich(value,sizes=new Map(),defaultSize=DEFAULT_IMAGE_SIZE){
  const source=String(value??'');let out='',last=0;
  for(const m of source.matchAll(tokens())){
    out+=esc(source.slice(last,m.index));last=m.index+m[0].length;
    if(m[1]){
      const image=imageTag(m[1],'文章圖片','',sizes.get(m[1])??defaultSize);
      out+=image?`<figure class="article-inline-image">${image}</figure>`:esc(m[0]);
    }else{
      const raw=m[3]||m[4];let link=raw,tail='';
      if(m[4]){while(/[.,!?;:]$/.test(link)){tail=link.slice(-1)+tail;link=link.slice(0,-1)}
        while(link.endsWith(')')&&(link.match(/\)/g)||[]).length>(link.match(/\(/g)||[]).length){tail=')'+tail;link=link.slice(0,-1)}}
      const url=webURL(link);
      out+=url?`<a class="article-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(m[2]||link)}</a>${esc(tail)}`:esc(m[0]);
    }
  }
  return out+esc(source.slice(last));
}
export function normalizedImages(row){
  const all=[];
  const add=value=>{
    if(Array.isArray(value)){value.forEach(add);return}
    if(typeof value!=='string')return;
    const s=value.trim();if(!s)return;
    if(s.startsWith('[')){try{const a=JSON.parse(s);if(Array.isArray(a)){a.forEach(add);return}}catch{}}
    s.split(/\n+/).map(v=>v.trim()).filter(Boolean).forEach(v=>{if(!all.includes(v))all.push(v)});
  };
  add(row?.images);add(row?.image_urls);add(row?.image_url);return all;
}
export function inlineImages(value){return [...String(value??'').matchAll(tokens())].map(m=>m[1]).filter(Boolean)}
export function renderGallery(images,body='',sizes=new Map(),defaultSize=DEFAULT_IMAGE_SIZE){
  const inline=new Set(inlineImages(body));
  return [...new Set(images)].filter(ref=>!inline.has(ref)).map(ref=>imageTag(ref,'文章圖片','',sizes.get(ref)??defaultSize)).join('');
}
export const DEFAULT_COVER=new URL('./f4-official-logo.webp',import.meta.url).href;
export function coverRef(row,legacy=true){
  if(typeof row?.cover_image==='string')return row.cover_image;
  return legacy?(normalizedImages(row)[0]||inlineImages(row?.content||row?.body)[0]||''):'';
}
export function coverImage(row,legacy=true,fallback=true){
  return imageTag(coverRef(row,legacy),'文章封面','thumb')||(fallback?imageTag(DEFAULT_COVER,'F4撿骨182','thumb default-cover'):'');
}
// One accessible lightbox for all dynamically rendered article images.
export function enableImageZoom(root=document){
  if(root.dataset?.imageZoomReady)return;
  if(root.dataset)root.dataset.imageZoomReady='1';
  let dialog,photo,frame,zoom,previous;
  function init(){
    dialog=document.createElement('dialog');
    dialog.className='f4-lightbox';
    dialog.setAttribute('aria-label','文章圖片放大');
    dialog.innerHTML='<div class="f4-lightbox-bar"><span>圖片預覽</span><button type="button" data-zoom>原始大小</button><button type="button" data-close>關閉 ×</button></div><div class="f4-lightbox-frame"><img alt="放大圖片"></div>';
    document.body.append(dialog);photo=dialog.querySelector('img');frame=dialog.querySelector('.f4-lightbox-frame');zoom=dialog.querySelector('[data-zoom]');
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    zoom.onclick=()=>{const full=frame.classList.toggle('full');zoom.textContent=full?'適合畫面':'原始大小';frame.scrollTop=frame.scrollLeft=0};
    dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
    dialog.addEventListener('close',()=>{photo.removeAttribute('src');previous?.focus({preventScroll:true})});
  }
  function open(img){
    if(!img?.complete||!img.naturalWidth)return;
    if(!dialog)init();previous=img;photo.src=img.currentSrc||img.src;frame.classList.remove('full');zoom.textContent='原始大小';dialog.showModal();dialog.querySelector('[data-close]').focus();
  }
  root.addEventListener('click',e=>{const img=e.target.closest?.('img[data-article-zoom]');if(img)open(img)});
  root.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches?.('img[data-article-zoom]')){e.preventDefault();open(e.target)}});
}
export async function hydrateImages(root,readImage,pending){
  if(!root)return;
  for(const img of root.querySelectorAll('img[data-f4-pending]')){
    const url=pending?.get(img.dataset.f4Pending)?.preview;
    if(url)img.src=url;
  }
  await Promise.all([...root.querySelectorAll('img[data-f4-image]')].map(async img=>{
    try{
      const data=await readImage(img.dataset.f4Image);
      if(typeof data!=='string'||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(data))throw new Error('圖片格式不正確');
      if(img.isConnected)img.src=data;
    }catch{img.alt='圖片暫時無法載入';}
  }));
}
export function newsSort(a,b){return (+!!b.pinned)-(+!!a.pinned)||String(b.published_on||'').localeCompare(String(a.published_on||''))||Number(b.id||0)-Number(a.id||0)||String(b.__docId||'').localeCompare(String(a.__docId||''))}
export function publishedNews(rows){return rows.filter(n=>n.visible!==false).sort(newsSort)}
export function filterNews(rows,category,query){
  const q=String(query||'').trim().toLocaleLowerCase('zh-TW');
  return rows.filter(n=>(!category||n.category===category||category==='公告'&&!n.category)&&(!q||[n.title,n.summary,n.body].some(v=>String(v||'').toLocaleLowerCase('zh-TW').includes(q))));
}

