'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
let device = localStorage.getItem('sm_device');
if (!device) { device = 'd_' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('sm_device', device); }
let lang = localStorage.getItem('sm_lang') || 'uk';
let me = null, themes = [], screen = 'home', lastList = 'home';

const T = {
 uk:{sub:'Стікери та емодзі для Telegram',searchPh:'Пошук стікерів',top:'ТОП',catalog:'Каталог',creators:'Творцям',addOwn:'Додати свої стікери',best:'Найкраще',home:'Головна',search:'Пошук',random:'Рандом',add:'Додати',profile:'Профіль',back:'← Назад',all:'Усе',stickers:'Стікери',emoji:'Емодзі',find:'Знайти',empty:'Поки порожньо. Додай перший пак!',emptyTheme:'У цій темі поки немає паків',noResults:'Нічого не знайдено',type:'Тип',theme:'Тема',language:'Мова',count:'Кількість',price:'Ціна',author:'Автор',free:'БЕЗКОШТОВНО',openTg:'відкрити в Telegram',examples:'Приклади',sourceNote:'Приклад взято з оригінального паку, копіювати заборонено',info:'Інформація',rating:'Оцінка',yourRating:n=>`Твоя оцінка: ${n} з 5`,noRating:'без оцінок',report:'Порушення?',reportText:'Побачили порушення авторських прав? Напишіть у підтримку',support:'Написати в підтримку',close:'Закрити',ukrainian:'Українська',english:'Англійська',noText:'Без тексту',chooseType:'Що додаємо?',changeType:'Змінити тип',link:'Посилання на пак',themeL:'Тема',langL:'Мова пака',agree:'Погоджуюсь з умовами конфіденційності та підтверджую: це мій пак, і він не містить фото чи зображень, на які в мене немає дозволу',publish:'Опублікувати пак',publishing:'Підтягую з Telegram…',awards:'Нагороди',ownPacks:'Твої стікерпаки',more:n=>`Дивитись ще (+${n})`,less:'Згорнути',save:'Зберегти',deletePack:'Видалити пак із маркету',status:{user:'Користувач',creator:'Творець стікерпаків',master:'Майстер стікерпаків'},randomEmpty:'Поки немає паків для рандому',added:'Пак опубліковано',rated:'Оцінку збережено',
  errors:{bad_link:'Це не посилання на пак Telegram',type_mismatch:'Посилання не відповідає вибраному типу',duplicate:'Такий пак уже є в маркеті',no_agree:'Постав галочку згоди',banned_content:'Пак не пройшов перевірку',telegram_not_configured:'Сервер ще не підключено до Telegram (немає токена бота)',telegram_fetch_failed:'Telegram не віддав пак. Перевір посилання',already_rated:'Ти вже оцінив цей пак',rate_limited:'Забагато запитів, зачекай хвилину'}},
 en:{sub:'Stickers and emoji for Telegram',searchPh:'Search stickers',top:'TOP',catalog:'Catalog',creators:'For creators',addOwn:'Add your stickers',best:'Best',home:'Home',search:'Search',random:'Random',add:'Add',profile:'Profile',back:'← Back',all:'All',stickers:'Stickers',emoji:'Emoji',find:'Search',empty:'Empty for now. Add the first pack!',emptyTheme:'No packs in this theme yet',noResults:'Nothing found',type:'Type',theme:'Theme',language:'Language',count:'Count',price:'Price',author:'Author',free:'FREE',openTg:'open in Telegram',examples:'Examples',sourceNote:'Example taken from the original pack, copying is prohibited',info:'Information',rating:'Rating',yourRating:n=>`Your rating: ${n} of 5`,noRating:'no ratings',report:'Violation?',reportText:'Seen a copyright violation? Message support',support:'Message support',close:'Close',ukrainian:'Ukrainian',english:'English',noText:'No text',chooseType:'What are we adding?',changeType:'Change type',link:'Pack link',themeL:'Theme',langL:'Pack language',agree:'I agree to the privacy terms and confirm: this is my pack and it contains no photos or images I have no permission for',publish:'Publish pack',publishing:'Fetching from Telegram…',awards:'Awards',ownPacks:'Your sticker packs',more:n=>`See more (+${n})`,less:'Collapse',save:'Save',deletePack:'Remove pack from the market',status:{user:'User',creator:'Sticker pack creator',master:'Sticker pack master'},randomEmpty:'No packs for random yet',added:'Pack published',rated:'Rating saved',
  errors:{bad_link:'This is not a Telegram pack link',type_mismatch:'Link does not match the chosen type',duplicate:'This pack is already in the market',no_agree:'Tick the consent box',banned_content:'The pack did not pass the check',telegram_not_configured:'Server is not connected to Telegram yet (no bot token)',telegram_fetch_failed:'Telegram did not return the pack. Check the link',already_rated:'You already rated this pack',rate_limited:'Too many requests, wait a minute'}},
};
const t = k => T[lang][k];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', 'x-device-id': device, ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'error'), { code: j.error });
  return j;
}
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; setTimeout(() => el.hidden = true, 2600); }

const ICONS = {
 home:'<path d="M3 11l9-8 9 8v9a2 2 0 0 1-2 2h-4v-7h-6v7H5a2 2 0 0 1-2-2z"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3" stroke-width="2.4" stroke="currentColor" fill="none" stroke-linecap="round"/>',
 cube:'<path d="M12 2l9 5v10l-9 5-9-5V7z" fill="#7c3aed" opacity=".9"/><path d="M12 2l9 5-9 5-9-5z" fill="#a78bfa"/><circle cx="8" cy="14" r="1.4" fill="#fff"/><circle cx="16" cy="14" r="1.4" fill="#fff"/><circle cx="12" cy="18" r="1.4" fill="#fff"/>',
 plus:'<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/>',
 user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6v1H4z"/>',
 pencil:'<path d="M16.9 3.6l3.5 3.5L8 19.5H4.5V16zM14.5 6l3.5 3.5"/>',
 star:f=>`<path d="M12 2l3 6.6 7 .8-5.2 4.8 1.4 7L12 17.8 5.8 21.2l1.4-7L2 9.4l7-.8z" fill="${f?'#f59e0b':'#d6d3ea'}"/>`,
 flag:'<path d="M5 21V4h11l-2.5 4L16 12H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
 sticker:'<rect x="3" y="3" width="18" height="18" rx="5" fill="#7c3aed" opacity=".85"/><circle cx="9" cy="10" r="1.6" fill="#fff"/><circle cx="15" cy="10" r="1.6" fill="#fff"/><path d="M8 15c1.2 1.4 6.8 1.4 8 0" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>',
 smile:'<circle cx="12" cy="12" r="10" fill="#f59e0b"/><circle cx="8.5" cy="10" r="1.5" fill="#7c2d12"/><circle cx="15.5" cy="10" r="1.5" fill="#7c2d12"/><path d="M7.5 14.5c1.5 2 7.5 2 9 0" stroke="#7c2d12" stroke-width="2" fill="none" stroke-linecap="round"/>',
};
const svg = (name, arg) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${typeof ICONS[name] === 'function' ? ICONS[name](arg) : ICONS[name]}</svg>`;
const THEME_COLORS = {communication:'#fce7f3',hobby:'#fef3c7',travel:'#dbeafe',ukrainian:'#dbeafe',food:'#ffedd5',sport:'#dcfce7',military:'#e7e5e4',love:'#ffe4e6',anime:'#ede9fe',realistic:'#f5f0e8'};
function themeIcon(id){ const c={communication:'#db2777',hobby:'#d97706',travel:'#0284c7',ukrainian:'#2563eb',food:'#ea580c',sport:'#16a34a',military:'#57534e',love:'#e11d48',anime:'#7c3aed',realistic:'#78716c'}[id]||'#7c3aed';
 return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${c}" opacity=".22"/><circle cx="12" cy="12" r="5" fill="${c}"/></svg>`; }

function ratingText(p){ return p.rating.votes ? `★ ${p.rating.average} (${p.rating.votes})` : t('noRating'); }
function packCard(p){ return `<div class="pack-card" data-pack="${esc(p.id)}" role="button" tabindex="0">
 ${p.logo?`<img src="${esc(p.logo)}" alt="">`:''}<div class="name">${esc(p.title)}</div>
 <div class="meta">${p.type==='emoji'?t('emoji'):t('stickers')} · ${p.count}</div><div class="meta">${ratingText(p)}</div></div>`; }
function packRow(p){ return `<button class="pack-row" data-pack="${esc(p.id)}">${p.logo?`<img src="${esc(p.logo)}" alt="">`:''}
 <span><span class="name">${esc(p.title)}</span><br><span class="meta">${p.type==='emoji'?t('emoji'):t('stickers')} · ${p.count} · ${ratingText(p)}</span></span></button>`; }
function bindPacks(root=document){ root.querySelectorAll('[data-pack]').forEach(el=>el.onclick=()=>openPack(el.dataset.pack)); }
function secHead(title){ return `<div class="sec-head"><span class="bar"></span><h2>${esc(title)}</h2></div>`; }

function renderMenu(){
  const items=[['home','home',t('home')],['search','search',t('search')],['random','cube',t('random')],['add','plus',t('add')],['profile','user',t('profile')]];
  $('#menu').innerHTML = items.map(([id,icon,label])=>`<button data-nav="${id}" class="${screen===id?'active':''}">${svg(icon)}<span>${esc(label)}</span></button>`).join('');
  $('#menu').querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>go(b.dataset.nav));
}
async function go(id){
  if (id==='random') return randomPack();
  screen=id; renderMenu();
  if (id==='home') return renderHome();
  if (id==='search') return renderSearch();
  if (id==='add') return renderAddChoice();
  if (id==='profile') return renderProfile();
}
async function randomPack(){
  const {packs}=await api(`/api/packs?lang=${lang}`);
  if(!packs.length) return toast(t('randomEmpty'));
  screen='random'; renderMenu();
  openPack(packs[Math.floor(Math.random()*packs.length)].id);
}

async function renderHome(){
  lastList='home';
  const {packs}=await api(`/api/packs?lang=${lang}`);
  const top=packs.slice(0,10), best=[...packs].sort(()=>Math.random()-.5).slice(0,10);
  app.innerHTML=`
   <h1 class="logo">STICKERS MARKET</h1><p class="subtitle">${t('sub')}</p>
   <button class="searchbar" id="goSearch">${svg('search')} ${t('searchPh')}</button>
   ${secHead(t('top'))}
   ${top.length?`<div class="top-strip">${top.map(packCard).join('')}</div>`:`<div class="empty">${t('empty')}</div>`}
   ${secHead(t('catalog'))}
   <div class="catalog">${themes.map(th=>`<button class="theme" data-theme="${th.id}" style="background:${THEME_COLORS[th.id]||'#eee'}">${themeIcon(th.id)}${esc(lang==='uk'?th.uk:th.en)}</button>`).join('')}</div>
   ${secHead(t('creators'))}
   <button class="cta-add" id="goAdd">+ ${t('addOwn')}</button>
   ${secHead(t('best'))}
   ${best.length?`<div class="best">${best.map(packCard).join('')}</div>`:`<div class="empty">${t('empty')}</div>`}`;
  $('#goSearch').onclick=()=>go('search');
  $('#goAdd').onclick=()=>go('add');
  app.querySelectorAll('[data-theme]').forEach(b=>b.onclick=()=>renderCatalog(b.dataset.theme));
  bindPacks();
}
async function renderCatalog(themeId){
  lastList='catalog:'+themeId; screen='home'; renderMenu();
  const th=themes.find(x=>x.id===themeId);
  const {packs}=await api(`/api/packs?lang=${lang}&theme=${themeId}`);
  app.innerHTML=`<div class="topbar"><button class="back" id="backBtn">${t('back')}</button></div>
   ${secHead(lang==='uk'?th.uk:th.en)}
   ${packs.length?packs.map(packRow).join(''):`<div class="empty">${t('emptyTheme')}</div>`}`;
  $('#backBtn').onclick=()=>go('home'); bindPacks();
}
function renderSearch(){
  lastList='search';
  app.innerHTML=`<div class="topbar"><button class="back" id="backBtn">${t('back')}</button></div>
   <form class="search-form" id="searchForm"><input id="q" placeholder="${t('searchPh')}" autocomplete="off"><button>${t('find')}</button></form>
   <div class="filters">${[['all',t('all')],['stickers',t('stickers')],['emoji',t('emoji')]].map(([id,l])=>`<button data-f="${id}" class="${id==='all'?'active':''}">${l}</button>`).join('')}</div>
   <div id="results"></div>`;
  $('#backBtn').onclick=()=>go('home');
  let filter='all';
  app.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{filter=b.dataset.f;app.querySelectorAll('[data-f]').forEach(x=>x.classList.toggle('active',x===b));run();});
  async function run(){
    const q=$('#q').value.trim();
    if(!q){$('#results').innerHTML='';return;}
    const {packs}=await api(`/api/packs?lang=${lang}&q=${encodeURIComponent(q)}`);
    const list=packs.filter(p=>filter==='all'||p.type===filter);
    $('#results').innerHTML=list.length?list.map(packRow).join(''):`<div class="empty">${t('noResults')}</div>`;
    bindPacks($('#results'));
  }
  $('#searchForm').onsubmit=e=>{e.preventDefault();run();};
}
async function openPack(id){
  const {pack:p}=await api(`/api/packs/${encodeURIComponent(id)}`);
  api(`/api/packs/${encodeURIComponent(id)}/open`,{method:'POST',body:'{}'}).catch(()=>{});
  const th=themes.find(x=>x.id===p.theme);
  const langName=p.language==='uk'?t('ukrainian'):p.language==='en'?t('english'):t('noText');
  const media=f=>/\.(webm)$/i.test(f)?`<video src="${esc(f)}" autoplay loop muted playsinline></video>`:`<img src="${esc(f)}" alt="">`;
  app.innerHTML=`
   <div class="topbar"><button class="back" id="backBtn">${t('back')}</button>
   <button class="report" id="reportBtn">${t('report')}</button></div>
   <div class="pack-head"><div><h1>${esc(p.title)}</h1>
   <p class="meta" style="color:var(--muted);font-weight:700;margin-top:6px">${t('type')}: ${p.type==='emoji'?t('emoji'):t('stickers')}<br>${t('count')}: ${p.count}</p></div>
   ${p.logo?`<img class="logo" src="${esc(p.logo)}" alt="">`:''}</div>
   ${secHead(t('examples'))}
   <div class="examples">${p.examples.slice(0,3).map((ex,i)=>`<button class="example" data-ex="${i}">${media(ex.file)}</button>`).join('')}</div>
   <p class="source-note">${t('sourceNote')}</p>
   ${secHead(t('info'))}
   <div class="info">
    <div class="row"><span class="k">${t('type')}</span><span>${p.type==='emoji'?t('emoji'):t('stickers')}</span></div>
    ${p.theme&&p.theme!=='none'?`<div class="row"><span class="k">${t('theme')}</span><span>${esc(th?(lang==='uk'?th.uk:th.en):p.theme)}</span></div>`:''}
    <div class="row"><span class="k">${t('language')}</span><span>${langName}</span></div>
    <div class="row"><span class="k">${t('count')}</span><span>${p.count}</span></div>
    <div class="row"><span class="k">${t('price')}</span><span>${p.price?t('price')+' '+p.price:t('free').toLowerCase()}</span></div>
    ${p.author?`<div class="row"><span class="k">${t('author')}</span><span>${esc(p.author)}</span></div>`:''}
   </div>
   ${secHead(t('rating'))}
   <div class="stars" id="stars">${[1,2,3,4,5].map(n=>`<button data-star="${n}" ${p.myRating?'disabled':''} aria-label="${n}">${svg('star',p.myRating&&n<=p.myRating)}</button>`).join('')}</div>
   <p class="source-note" id="ratingNote">${p.myRating?t('yourRating')(p.myRating):ratingText(p)}</p>
   <a class="tg-big" id="tgBig" href="${esc(p.url)}" target="_blank" rel="noopener"><span class="free">${t('free')}</span><span class="open">${t('openTg')}</span></a>
   ${p.own?`<button class="delete-btn" id="delBtn">${t('deletePack')}</button>`:''}
   <a class="tg-pill" id="tgPill" href="${esc(p.url)}" target="_blank" rel="noopener">${t('free')} · Telegram</a>`;
  window.scrollTo(0,0);
  $('#backBtn').onclick=()=>{
    if(lastList.startsWith('catalog:')) renderCatalog(lastList.slice(8));
    else if(lastList==='search') go('search');
    else if(lastList==='profile') go('profile');
    else go('home');
  };
  $('#reportBtn').onclick=()=>showModal(`<p style="font-weight:800;font-size:17px">${t('reportText')}</p>
    <a class="support" href="https://t.me/kri_support_bot" target="_blank" rel="noopener">${t('support')}</a>
    <button class="back" onclick="closeModal()">${t('close')}</button>`);
  app.querySelectorAll('[data-ex]').forEach(b=>b.onclick=()=>{
    const ex=p.examples[Number(b.dataset.ex)];
    showModal(`${media(ex.file)}${ex.emoji?`<div class="emoji">${esc(ex.emoji)}</div>`:''}<button class="back" onclick="closeModal()">${t('close')}</button>`);
  });
  const click=()=>api(`/api/packs/${encodeURIComponent(id)}/click`,{method:'POST',body:'{}'}).catch(()=>{});
  $('#tgBig').onclick=click; $('#tgPill').onclick=click;
  const pill=$('#tgPill'), big=$('#tgBig');
  const io=new IntersectionObserver(es=>es.forEach(e=>pill.classList.toggle('melt',e.isIntersecting)),{threshold:.4});
  io.observe(big);
  app.querySelectorAll('[data-star]').forEach(b=>b.onclick=async()=>{
    try{
      const {pack}=await api(`/api/packs/${encodeURIComponent(id)}/rate`,{method:'POST',body:JSON.stringify({stars:Number(b.dataset.star)})});
      toast(t('rated')); openPack(pack.id);
    }catch(e){ toast(t('errors')[e.code]||e.message); }
  });
  const del=$('#delBtn');
  if(del) del.onclick=async()=>{ if(confirm(t('deletePack')+'?')){ await api(`/api/packs/${encodeURIComponent(id)}`,{method:'DELETE'}); go('profile'); } };
}
function showModal(html){ const m=$('#modal'); m.innerHTML=`<div class="modal-card">${html}</div>`; m.hidden=false; m.onclick=e=>{if(e.target===m)closeModal();}; }
window.closeModal=()=>{$('#modal').hidden=true;};

function renderAddChoice(){
  app.innerHTML=`${secHead(t('chooseType'))}<div class="choice">
   <button data-type="stickers">${svg('sticker')}${t('stickers')}</button>
   <button data-type="emoji">${svg('smile')}${t('emoji')}</button></div>`;
  app.querySelectorAll('[data-type]').forEach(b=>b.onclick=()=>renderAddForm(b.dataset.type));
}
function renderAddForm(type){
  const allThemes=[{id:'none',uk:'Без теми',en:'No theme'},...themes];
  let theme='none', packLang=lang;
  app.innerHTML=`<div class="topbar"><button class="back" id="backBtn">${t('back')}</button>
   <button class="report" id="changeType">${type==='emoji'?t('emoji'):t('stickers')} · ${t('changeType')}</button></div>
   <form class="add" id="addForm">
    <label>${t('link')}</label>
    <input type="url" id="link" placeholder="https://t.me/${type==='emoji'?'addemoji':'addstickers'}/…" required>
    <label>${t('themeL')}</label>
    <div class="chips" id="themeChips">${allThemes.map((th,i)=>`<button type="button" data-theme="${th.id}" class="${i===0?'wide active':''}">${esc(lang==='uk'?th.uk:th.en)}</button>`).join('')}</div>
    <label>${t('langL')}</label>
    <div class="chips" id="langChips">${[['uk',t('ukrainian')],['en',t('english')],['none',t('noText')]].map(([id,l])=>`<button type="button" data-lang="${id}" class="${id===packLang?'active':''}">${l}</button>`).join('')}</div>
    <label class="agree"><input type="checkbox" id="agree"><span>${t('agree')}</span></label>
    <div id="formError"></div>
    <button class="primary" id="publishBtn" disabled style="width:100%">${t('publish')}</button>
   </form>`;
  $('#backBtn').onclick=()=>go('home');
  $('#changeType').onclick=renderAddChoice;
  const sync=()=>{$('#publishBtn').disabled=!($('#agree').checked&&$('#link').value.trim());};
  $('#agree').onchange=sync; $('#link').oninput=sync;
  app.querySelectorAll('#themeChips button').forEach(b=>b.onclick=()=>{theme=b.dataset.theme;app.querySelectorAll('#themeChips button').forEach(x=>x.classList.toggle('active',x===b));});
  app.querySelectorAll('#langChips button').forEach(b=>b.onclick=()=>{packLang=b.dataset.lang;app.querySelectorAll('#langChips button').forEach(x=>x.classList.toggle('active',x===b));});
  $('#addForm').onsubmit=async e=>{
    e.preventDefault();
    const btn=$('#publishBtn'); btn.disabled=true; btn.textContent=t('publishing');
    try{
      const {pack}=await api('/api/packs',{method:'POST',body:JSON.stringify({url:$('#link').value,type,theme,language:packLang,agree:$('#agree').checked})});
      toast(t('added')); lastList='home'; openPack(pack.id);
    }catch(err){
      $('#formError').innerHTML=`<div class="error">${esc(t('errors')[err.code]||err.message)}</div>`;
      btn.textContent=t('publish'); sync();
    }
  };
}

const AWARDS=[
 {id:'open5',icon:'search',uk:['Перша пʼятірка','Відкрий 5 стікерпаків'],en:['First five','Open 5 sticker packs'],get:s=>s.opened,target:5},
 {id:'own1',icon:'sticker',uk:['Перший власний пак','Створи свій перший стікерпак'],en:['First own pack','Create your first sticker pack'],get:s=>s.ownPacks,target:1},
 {id:'open10',icon:'cube',uk:['Знавець паків','Відкрий 10 стікерпаків'],en:['Pack connoisseur','Open 10 sticker packs'],get:s=>s.opened,target:10},
 {id:'rated1',icon:'star',uk:['Перша оцінка','Ваш стікерпак хтось оцінив'],en:['First rating','Someone rated your sticker pack'],get:s=>s.ratingsReceived,target:1},
 {id:'rated10',icon:'user',uk:['Улюбленець спільноти','Ваш стікерпак оцінили 10 користувачів'],en:['Community favourite','10 users rated your sticker pack'],get:s=>s.ratingsReceived,target:10},
 {id:'five10',icon:'star',uk:['Десять пʼятірок','Ваш стікерпак отримав 10 оцінок 5 зірок'],en:['Ten five-stars','Your pack got ten 5-star ratings'],get:s=>s.fiveStarsReceived,target:10},
 {id:'clicks100',icon:'flag',uk:['Сотня глядачів','Ваш стікерпак відкрили 100 глядачів за посиланням у Telegram'],en:['Hundred viewers','100 viewers opened your pack via the Telegram link'],get:s=>s.telegramClicks,target:100},
 {id:'own5',icon:'plus',uk:['Майстер паків','Ви створили 5 стікерпаків'],en:['Pack master','You created 5 sticker packs'],get:s=>s.ownPacks,target:5},
];
let awardsExpanded=false;
async function renderProfile(){
  lastList='profile';
  me=await api('/api/me');
  const {user,stats,ownPacks}=me;
  const awardHtml=(a,hidden)=>{const cur=Math.min(a.get(stats),a.target);const [title,desc]=lang==='uk'?a.uk:a.en;
    return `<div class="award ${cur>=a.target?'done':''}" ${hidden?'hidden':''}>${svg(a.icon,true)}<div class="t">${esc(title)}</div><div class="d">${esc(desc)}</div><div class="p">${cur}/${a.target}</div></div>`;};
  app.innerHTML=`
   <div class="profile-head"><div class="avatar">${esc((user.name||'?').slice(0,1).toUpperCase())}</div>
    <div><div class="pname"><span id="nameText">${esc(user.name)}</span>
     <button class="pencil" id="editName" aria-label="Edit">${svg('pencil')}</button></div>
     <div id="nameEdit" hidden class="name-edit"><input id="nameInput" value="${esc(user.name)}" maxlength="40">
     <button class="primary" id="saveName">${t('save')}</button></div>
     <div class="pstatus">${t('status')[user.status]}</div></div></div>
   ${secHead(lang==='uk'?'Мова':'Language')}
   <div class="lang-toggle filters">
     <button data-lang="uk" class="${lang==='uk'?'active':''}">Українська</button>
     <button data-lang="en" class="${lang==='en'?'active':''}">English</button></div>
   ${secHead(t('awards'))}
   <div class="awards">${AWARDS.map((a,i)=>awardHtml(a,i>=4&&!awardsExpanded)).join('')}</div>
   <button class="more-btn" id="awardsMore">${awardsExpanded?t('less'):t('more')(AWARDS.length-4)}</button>
   ${secHead(t('ownPacks'))}
   ${ownPacks.length?ownPacks.map(packRow).join(''):`<div class="empty">${t('empty')}</div>`}`;
  $('#editName').onclick=()=>{$('#nameEdit').hidden=false;$('#nameText').hidden=true;$('#nameInput').focus();};
  $('#saveName').onclick=async()=>{
    await api('/api/me',{method:'POST',body:JSON.stringify({name:$('#nameInput').value})});
    renderProfile();
  };
  app.querySelectorAll('[data-lang]').forEach(b=>b.onclick=async()=>{
    lang=b.dataset.lang; localStorage.setItem('sm_lang',lang); document.documentElement.lang=lang;
    await api('/api/me',{method:'POST',body:JSON.stringify({lang})}).catch(()=>{});
    renderMenu(); renderProfile();
  });
  $('#awardsMore').onclick=()=>{awardsExpanded=!awardsExpanded;renderProfile();};
  bindPacks();
}

(async function init(){
  document.documentElement.lang=lang;
  try{ themes=(await api('/api/themes')).themes; }catch{ themes=[]; }
  renderMenu(); renderHome();
})();
