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
function imageTag(ref,alt='文章圖片',className=''){
  const url=webURL(ref), id=imageRef.exec(String(ref)), pending=pendingRef.exec(String(ref));
  const attrs=url?`src="${esc(url)}"`:id?`data-f4-image="${esc(id[1])}"`:pending?`data-f4-pending="${esc(pending[1])}"`:'';
  if(!attrs)return '';
  return `<img ${attrs} class="${esc(className)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
}
export function renderRich(value){
  const source=String(value??'');let out='',last=0;
  for(const m of source.matchAll(tokens())){
    out+=esc(source.slice(last,m.index));last=m.index+m[0].length;
    if(m[1]){
      const image=imageTag(m[1]);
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
export function renderGallery(images,body=''){
  const inline=new Set(inlineImages(body));
  return [...new Set(images)].filter(ref=>!inline.has(ref)).map(ref=>imageTag(ref)).join('');
}
export function coverImage(row){
  return imageTag(normalizedImages(row)[0]||inlineImages(row.content||row.body)[0],'文章縮圖','thumb');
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
