/* ---------- Мови інтерфейсу: українська (за замовчуванням) й англійська.
   Вибір робиться в акаунті й зберігається локально; наступного разу
   сайт відкривається обраною мовою, без вибору — українською ---------- */
var LANG_KEY = "stickers-market:lang";
var NAME_KEY = "stickers-market:name";
var OPENED_KEY = "stickers-market:opened-packs";
function lsGet(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }
/* Повертає true тільки коли справді збереглося: код не обіцяє
   «збережено», якщо сховище недоступне чи переповнене */
function lsSet(k, v){ try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
function lsRemove(k){ try { localStorage.removeItem(k); } catch (e) {} }
var currentLang = lsGet(LANG_KEY) === "en" ? "en" : "uk";
/* ---------- Справжній серверний шар ----------
   Стиль та інтерфейс — копія прототипу, але дані й алгоритми серверні:
   паки, глобальні оцінки, переходи, нагороди й автопідтягування фото
   живуть на сервері та однакові для всіх. Локально лишаються тільки
   id пристрою, мова інтерфейсу й чернетка форми. */
var DEVICE_KEY = "stickers-market:device";
var ADD_DRAFT_KEY = "stickers-market:add-draft";
var deviceId = lsGet(DEVICE_KEY);
if (!deviceId || !/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)){
  deviceId = "dev-" + Date.now().toString(36) + "-" +
    Math.random().toString(36).slice(2, 12);
  lsSet(DEVICE_KEY, deviceId);
}
var dataLoaded = false;
var loadFailed = false;
var ME = null; /* {user:{name,lang,status}, stats:{...}, ownPacks:[...]} */
function api(path, options){
  options = options || {};
  options.headers = Object.assign(
    {"Content-Type":"application/json", "X-Device-Id":deviceId},
    options.headers || {});
  return fetch(path, options).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      if (!r.ok){
        var e = new Error((j && j.error) || ("http_" + r.status));
        e.code = j && j.error; e.status = r.status; e.body = j;
        throw e;
      }
      return j;
    });
  });
}
var THEME_FROM_SERVER = {communication:"chat", ukrainian:"ukraine"};
var THEME_TO_SERVER = {chat:"communication", ukraine:"ukrainian"};
var LANG_FROM_SERVER = {uk:"Українська", en:"Англійська", none:"Без тексту"};
var LANG_TO_SERVER = {"Українська":"uk", "Англійська":"en", "Без тексту":"none"};
function mapPack(p){
  var theme = THEME_FROM_SERVER[p.theme] || p.theme || "none";
  var style = (typeof THEME_PACK_STYLE !== "undefined" && THEME_PACK_STYLE[theme])
    || {icon:"hearts", grad:["#2b3058","#171a33"]};
  return {
    id:p.id, name:p.title, nameEn:p.titleEn || p.title,
    type:p.type === "emoji" ? "емодзі" : "стікери",
    count:p.count || 0, theme:theme, animated:!!p.animated,
    lang:LANG_FROM_SERVER[p.language] || "Без тексту",
    author:p.author || "", mine:!!p.own, real:true,
    userAdded:!!p.own,
    icon:style.icon, grad:style.grad,
    img:p.logo || null,
    stickers:(p.examples || []).map(function(ex){
      return {src:ex.file, emojis:ex.emoji ? [ex.emoji] : []};
    }),
    link:p.url, price:p.price ? String(p.price) : null,
    desc:p.desc || "", descEn:p.descEn || p.desc || "",
    tags:p.tags || [],
    rating:p.rating || {average:0, votes:0, fiveStars:0},
    myRating:p.myRating || 0,
    clicks:p.clicks || 0, pop:p.pop || 0, pinned:p.pinned || 0, transparent:!!p.transparent,
    createdAt:p.createdAt ? Date.parse(p.createdAt) || 0 : 0
  };
}
function upsertPack(pack){
  var i = PACKS.findIndex(function(x){ return x.id === pack.id; });
  if (i >= 0) PACKS[i] = pack; else PACKS.push(pack);
  return pack;
}
function loadMe(){
  return api("/api/me").then(function(me){
    ME = me;
    (me.ownPacks || []).forEach(function(p){ upsertPack(mapPack(p)); });
    return me;
  }).catch(function(){ return null; });
}
function loadData(){
  return Promise.all([
    api("/api/packs?lang=all"),
    api("/api/me").catch(function(){ return null; })
  ]).then(function(res){
    PACKS = (res[0].packs || []).map(mapPack);
    ME = res[1];
    if (ME) (ME.ownPacks || []).forEach(function(p){ upsertPack(mapPack(p)); });
    dataLoaded = true; loadFailed = false;
  }).catch(function(){
    dataLoaded = true; loadFailed = true;
  });
}


var STRINGS = {
  uk: {
    tagline:"Стікери та емодзі для Telegram", searchPlaceholder:"Пошук стікерів",
    find:"Знайти", openSearch:"Відкрити пошук стікерів", top:"ТОП", swipe:"гортай убік",
    catalog:"Каталог", creators:"Творцям", addOwn:"Додати свої стікери", best:"Найкраще",
    back:"Назад", clearSearch:"Очистити пошук", filterLabel:"Фільтр за типом",
    all:"Усе", stickers:"Стікери", emoji:"Емодзі",
    addPack:"Створити пак",

    addLinkLabel:"Посилання в Telegram",
    addLinkPlaceholder:"https://t.me/addstickers/…",
    addLinkPlaceholderEmoji:"https://t.me/addemoji/…",
    chooseTypeTitle:"Що додаєш?",
    changeType:"Змінити тип",
    addNameLabel:"Назва", addNamePlaceholder:"Котики-меми",
    addDescLabel:"Опис", addDescPlaceholder:"Пара слів про пак",
    optional:"необовʼязково",
    addThemeLabel:"Тема", addLangLabel:"Мова",
    addCountLabel:"Кількість", addCountPlaceholder:"24",

    addCountBad:"Кількість має бути числом від 1 до 200.",

    checkLinkBad:"Це не схоже на посилання пака Telegram. Потрібно t.me/{kind}/назва.",
    checkLinkTypeBad:"Це посилання на пак «{actual}», а вибрано «{chosen}». Потрібно t.me/{kind}/назва — або зміни тип угорі.",

    checkDupBad:"Такий пак уже є в маркеті: «{name}». Дублікат додати не можна.",

    checkNameBad:"Назва закоротка або задовга: потрібно 2–60 символів.",

    checkCleanBad:"У назві чи описі є заборонені слова або спам. Прибери їх.",

    tagsTitle:"Пошукові запити",

    tagsEmpty:"Зʼявляться самі, щойно введеш назву й обереш тему.",

    addTagPlaceholder:"Свій запит",
    addTagBtn:"Додати",
    removeTagAria:"Прибрати запит «{tag}»",

    publishBtn:"Опублікувати пак",
    agreeLabel:"Погоджуюсь з умовами конфіденційності та підтверджую: це мій пак, і він не містить фото чи зображень, на які в мене немає дозволу",

    addSuccessTitle:"Пак опубліковано!",
    addSuccessNote:"«{name}» уже в маркеті.",
    openMyPack:"Відкрити пак", addAnother:"Додати ще один",
    packSavedToast:"Пак «{name}» збережено",
    userPackNote:"Усі стікери цього пака дивись у Telegram за кнопкою нижче.",
    userPackNoteEmoji:"Усі емодзі цього пака дивись у Telegram за кнопкою нижче.",
    account:"Акаунт", profile:"Профіль", home:"Головна", search:"Пошук",
    random:"Рандом", randomAria:"Рандом — відкрити випадковий пак", add:"Додати",
    mainMenu:"Головне меню", zoomedSticker:"Збільшений стікер", close:"Закрити",
    reportTitle:"Побачили порушення авторських прав? Напишіть у підтримку",
    reportSupport:"Написати в підтримку", reportBtn:"Порушення?",
    reportAria:"Побачили порушення авторських прав?",
    tapOpen:"натисни, щоб відкрити сторінку пака",
    countInPack:"{n} шт. у паку", logoAlt:"Логотип пака «{name}»",
    infoType:"Тип", infoTheme:"Тема", infoLang:"Мова", infoCount:"Кількість",
    infoAnimated:"Анімовані", yes:"Так",
    infoPrice:"Ціна", infoAuthor:"Автор", free:"Безкоштовно",
    langUk:"Українська", langEn:"Англійська", langNone:"Без тексту",
    examplesStickers:"Приклади стікерів", examplesEmoji:"Приклади емодзі",
    exampleSource:"Приклад взято з оригінального паку, копіювати заборонено",
    information:"Інформація", rating:"Оцінка", ratingGroup:"Оцінка пака",
    ratingEmpty:"Постав оцінку паку", yourRating:"Твоя оцінка: {n} з 5",
    ratingAria:"Поставити оцінку {n} з 5",
    ratingLockedAria:"Твоя оцінка: {n} з 5. Змінити оцінку не можна",
    freeUpper:"БЕЗКОШТОВНО", openTelegram:"відкрити в Telegram",
    ctaAria:"{price} — відкрити в Telegram",
    sticker:"Стікер", emojiOne:"Емодзі",
    enlargeAria:"{word} {n} — збільшити", tileAlt:"{word} {n} з пака «{name}»",
    emojiOfSticker:"Emoji цього стікера:",
    searchEmpty:"Нічого не знайдено", searching:"Зачекайте, шукаємо…", searchEmptyFor:"Нічого не знайдено за назвою «{q}»",
    catalogEmptyTitle:"У цій темі поки немає паків",
    catalogEmptyNote:"У темі «{theme}» ще немає справжніх паків цією мовою. Додай перший — він одразу зʼявиться тут.",
    catalogEmptyBtn:"Додати пак",
    catalogAria:"Каталог: {theme}",
    userStatus:"Користувач", creator:"Творець стікерпаків",
    masterStatus:"Майстер стікерпаків", yourName:"Твоє імʼя", save:"Зберегти",
    editName:"Редагувати імʼя", nameSaved:"Імʼя збережено",
    language:"Мова", languageNote:"Мова інтерфейсу й паків",
    defaultBadge:"за замовчуванням",
    awards:"Нагороди", earned:"Отримано", notYet:"Ще ні",
    awardOpened5:"Перша пʼятірка",
    awardCreated:"Перший власний пак",
    awardOpened10:"Знавець паків",
    awardRated:"Перша оцінка",
    awardRated10:"Улюбленець спільноти",
    awardFiveStar10:"Десять пʼятірок",
    awardViewers100:"Сотня глядачів",
    awardCreated5:"Майстер паків",
    awardOpened5Note:"Відкрий 5 різних паків · відкрито: {n}",
    awardOpened10Note:"Відкрий 10 різних паків · відкрито: {n}",
    awardCreatedNote:"Твій пак уже в маркеті — вітаємо!",
    awardCreatedLockedNote:"Додай свій перший пак до маркету",
    awardRatedNote:"Отримай першу оцінку свого пака",
    awardRatedDoneNote:"Твій пак уже отримав оцінку",
    awardRated10Note:"10 користувачів оцінили твій пак · уже: {n}",
    awardFiveStar10Note:"Отримай 10 оцінок на 5 зірок · уже: {n}",
    awardViewers100Note:"100 переходів за посиланнями твоїх паків у Telegram · уже: {n}",
    awardCreated5Note:"Створи 5 стікерпаків · створено: {n}",
    showMoreAwards:"Дивитись ще", showLessAwards:"Згорнути",
    newAward:"Нова нагорода: {title}",
    myPacks:"Твої стікерпаки", statPacks:"паків", statStickers:"стікерів",
    statReviews:"відгуків",

    saveFailed:"Не вдалося зберегти. Спробуй ще раз.",
    noRatings:"без оцінок",
    homeEmptyTitle:"Паків цією мовою ще немає",
    homeEmptyNote:"Додай свій пак — він одразу зʼявиться тут. Паки без тексту показуються обома мовами, а мову можна змінити в профілі.",
    randomEmpty:"Паків для рандому цією мовою ще немає",
    randomOnlyOne:"Це єдиний пак цією мовою",
    deletePackBtn:"Видалити пак з маркету",
    deletePackConfirm:"Видалити «{name}» з маркету для всіх? У Telegram пак лишиться, прибереться тільки картка в маркеті.",
    deletePackYes:"Так, видалити", cancel:"Скасувати",
    packDeletedToast:"Пак «{name}» видалено з маркету",
    loading:"Завантаження паків…", loadFailed:"Не вдалося завантажити паки. Перевір інтернет і онови сторінку.",
    publishing:"Публікуємо…", serverNoTelegram:"Сервер ще не підключено до Telegram: автопідтягування фото тимчасово недоступне.",
    serverFetchFailed:"Telegram не віддав цей пак. Перевір посилання і спробуй ще раз.",
    serverRateLimited:"Забагато спроб. Зачекай хвилину і спробуй ще раз.",
    serverError:"Сервер не зміг опублікувати пак. Спробуй ще раз."
  },
  en: {
    tagline:"Stickers and emoji for Telegram", searchPlaceholder:"Search stickers",
    find:"Find", openSearch:"Open sticker search", top:"TOP", swipe:"swipe sideways",
    catalog:"Catalog", creators:"For creators", addOwn:"Add your stickers", best:"Best",
    back:"Back", clearSearch:"Clear search", filterLabel:"Filter by type",
    all:"All", stickers:"Stickers", emoji:"Emoji",
    addPack:"Create a pack",

    addLinkLabel:"Telegram link",
    addLinkPlaceholder:"https://t.me/addstickers/…",
    addLinkPlaceholderEmoji:"https://t.me/addemoji/…",
    chooseTypeTitle:"What are you adding?",
    changeType:"Change type",
    addNameLabel:"Name", addNamePlaceholder:"Cat Memes",
    addDescLabel:"Description", addDescPlaceholder:"A few words about the pack",
    optional:"optional",
    addThemeLabel:"Theme", addLangLabel:"Language",
    addCountLabel:"Count", addCountPlaceholder:"24",

    addCountBad:"The count must be a number from 1 to 200.",

    checkLinkBad:"This does not look like a Telegram pack link. Use t.me/{kind}/name.",
    checkLinkTypeBad:"This link is for a “{actual}” pack, but “{chosen}” is selected. Use t.me/{kind}/name — or change the type above.",

    checkDupBad:"This pack is already in the market: “{name}”. Duplicates cannot be added.",

    checkNameBad:"The name is too short or too long: 2–60 characters needed.",

    checkCleanBad:"The name or description contains banned words or spam. Please remove them.",

    tagsTitle:"Search queries",

    tagsEmpty:"They will appear on their own once you enter a name and pick a theme.",

    addTagPlaceholder:"Your own query",
    addTagBtn:"Add",
    removeTagAria:"Remove query “{tag}”",

    publishBtn:"Publish the pack",
    agreeLabel:"I agree to the privacy terms and confirm: this is my pack, and it contains no photos or images I do not have permission to use",

    addSuccessTitle:"Pack published!",
    addSuccessNote:"“{name}” is now in the market.",
    openMyPack:"Open the pack", addAnother:"Add another one",
    packSavedToast:"Pack “{name}” saved",
    userPackNote:"See all stickers of this pack in Telegram with the button below.",
    userPackNoteEmoji:"See all emoji of this pack in Telegram with the button below.",
    account:"Account", profile:"Profile", home:"Home", search:"Search",
    random:"Random", randomAria:"Random — open a random pack", add:"Add",
    mainMenu:"Main menu", zoomedSticker:"Enlarged sticker", close:"Close",
    reportTitle:"Seen a copyright violation? Message support",
    reportSupport:"Message support", reportBtn:"Violation?",
    reportAria:"Seen a copyright violation?",
    tapOpen:"tap to open the pack page",
    countInPack:"{n} in the pack", logoAlt:"“{name}” pack logo",
    infoType:"Type", infoTheme:"Theme", infoLang:"Language", infoCount:"Count",
    infoAnimated:"Animated", yes:"Yes",
    infoPrice:"Price", infoAuthor:"Author", free:"Free",
    langUk:"Ukrainian", langEn:"English", langNone:"No text",
    examplesStickers:"Sticker examples", examplesEmoji:"Emoji examples",
    exampleSource:"Example taken from the original pack, copying is prohibited",
    information:"Information", rating:"Rating", ratingGroup:"Pack rating",
    ratingEmpty:"Rate this pack", yourRating:"Your rating: {n} of 5",
    ratingAria:"Rate {n} of 5",
    ratingLockedAria:"Your rating: {n} of 5. The rating cannot be changed",
    freeUpper:"FREE", openTelegram:"open in Telegram",
    ctaAria:"{price} — open in Telegram",
    sticker:"Sticker", emojiOne:"Emoji",
    enlargeAria:"{word} {n} — enlarge", tileAlt:"{word} {n} from the “{name}” pack",
    emojiOfSticker:"Emoji for this sticker:",
    searchEmpty:"Nothing found", searching:"Wait, searching…", searchEmptyFor:"Nothing found for “{q}”",
    catalogEmptyTitle:"No packs in this theme yet",
    catalogEmptyNote:"No real packs in the “{theme}” theme in this language yet. Add the first one — it will appear here right away.",
    catalogEmptyBtn:"Add a pack",
    catalogAria:"Catalog: {theme}",
    userStatus:"User", creator:"Sticker pack creator",
    masterStatus:"Sticker pack master", yourName:"Your name", save:"Save",
    editName:"Edit name", nameSaved:"Name saved",
    language:"Language", languageNote:"Interface and pack language",
    defaultBadge:"default",
    awards:"Awards", earned:"Earned", notYet:"Not yet",
    awardOpened5:"First Five",
    awardCreated:"Your First Pack",
    awardOpened10:"Pack Explorer",
    awardRated:"First Rating",
    awardRated10:"Community Favorite",
    awardFiveStar10:"Ten Five-Stars",
    awardViewers100:"Hundred Viewers",
    awardCreated5:"Pack Master",
    awardOpened5Note:"Open 5 different packs · opened: {n}",
    awardOpened10Note:"Open 10 different packs · opened: {n}",
    awardCreatedNote:"Your pack is live in the market — congrats!",
    awardCreatedLockedNote:"Add your first pack to the market",
    awardRatedNote:"Get the first rating for your pack",
    awardRatedDoneNote:"Your pack has received a rating",
    awardRated10Note:"10 users rated your pack · so far: {n}",
    awardFiveStar10Note:"Earn 10 five-star ratings · so far: {n}",
    awardViewers100Note:"100 follows of your pack links to Telegram · so far: {n}",
    awardCreated5Note:"Create 5 sticker packs · created: {n}",
    showMoreAwards:"See more", showLessAwards:"Show less",
    newAward:"New award: {title}",
    myPacks:"Your sticker packs", statPacks:"packs", statStickers:"stickers",
    statReviews:"reviews",

    saveFailed:"Could not save. Please try again.",
    noRatings:"no ratings yet",
    homeEmptyTitle:"No packs in this language yet",
    homeEmptyNote:"Add your pack — it will appear here right away. Packs with no text show in both languages, and you can change the language in your profile.",
    randomEmpty:"No packs for random in this language yet",
    randomOnlyOne:"This is the only pack in this language",
    deletePackBtn:"Remove pack from the market",
    deletePackConfirm:"Remove “{name}” from the market for everyone? The pack stays in Telegram; only the market card is removed.",
    deletePackYes:"Yes, remove", cancel:"Cancel",
    packDeletedToast:"Pack “{name}” removed from the market",
    loading:"Loading packs…", loadFailed:"Could not load packs. Check your connection and refresh.",
    publishing:"Publishing…", serverNoTelegram:"The server is not connected to Telegram yet: automatic photo fetching is temporarily unavailable.",
    serverFetchFailed:"Telegram did not return this pack. Check the link and try again.",
    serverRateLimited:"Too many attempts. Wait a minute and try again.",
    serverError:"The server could not publish the pack. Please try again."
  }
};
function t(key){ return (STRINGS[currentLang] && STRINGS[currentLang][key]) || STRINGS.uk[key] || key; }
function tf(key, vars){
  var out = t(key);
  Object.keys(vars || {}).forEach(function(k){ out = out.split("{" + k + "}").join(String(vars[k])); });
  return out;
}
function escHTML(v){
  return String(v).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
/* Ім'я в акаунті: за замовчуванням «Кря» (автор «Холостяка»), можна змінити */
function accountName(){
  if (ME && ME.user && ME.user.name) return ME.user.name;
  var n = (lsGet(NAME_KEY) || "").trim();
  return n || "Користувач";
}
/* Відкриті паки рахуються для нагород: різні справжні паки, локально.
   Id паків, яких уже немає в маркеті, у рахунок не йдуть */
function openedPackIds(){
  /* Кількість відкритих різних паків рахує сервер (ME.stats.opened);
     список id на клієнті не потрібен. */
  return [];
}
var openedThisSession = {};
function recordOpenedPack(p){
  if (openedThisSession[p.id]) return;
  openedThisSession[p.id] = true;
  var before = ME && ME.stats ? ME.stats.opened : 0;
  api("/api/packs/" + encodeURIComponent(p.id) + "/open", {method:"POST", body:"{}"})
    .then(function(){ return loadMe(); })
    .then(function(){
      var after = ME && ME.stats ? ME.stats.opened : before;
      if (before < 5 && after >= 5) showToast(tf("newAward", {title:t("awardOpened5")}));
      else if (before < 10 && after >= 10) showToast(tf("newAward", {title:t("awardOpened10")}));
    }).catch(function(){});
}
/* Переходи за посиланнями власних паків у Telegram — для нагороди
   «Сотня глядачів»: рахується кожен реальний клік по кнопці Telegram */
function recordTelegramClick(p){
  api("/api/packs/" + encodeURIComponent(p.id) + "/click",
      {method:"POST", body:"{}", keepalive:true})
    .then(function(res){
      if (res.pack) p.clicks = res.pack.clicks || p.clicks;
      return loadMe();
    }).catch(function(){});
}
function ownTelegramClicks(){
  return ME && ME.stats ? (ME.stats.telegramClicks || 0) : 0;
}
var toastTimer = 0;
function showToast(msg){
  var toast = document.getElementById("toast");
  if (!toast) return;
  document.getElementById("toastText").textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ toast.hidden = true; }, 3400);
}

/* SVG-іконки паків (лінійні, 24×24) */
var ICONS = {
  hearts: '<path d="M10.6 18.6 4.2 12.6a4.3 4.3 0 0 1 6.1-6l.3.3.3-.3a4.3 4.3 0 0 1 6.1 6l-1.1 1"/><path d="M17.9 21.2l-3-2.8a2.4 2.4 0 0 1 3.3-3.3l.3.3.3-.3a2.4 2.4 0 0 1 3.3 3.3Z"/>',
  pizza:  '<path d="M3.8 5.4c5.4-1.9 11-1.9 16.4 0L12 20.6Z"/><path d="M3.8 5.4c5.4 1.7 11 1.7 16.4 0"/><circle cx="10" cy="9.6" r="1.4"/><circle cx="14.6" cy="11.2" r="1.2"/><circle cx="11.6" cy="14.2" r="1.1"/>',
  ball:   '<circle cx="12" cy="12" r="9"/><path d="M12 7.2l3.1 2.3-1.2 3.6h-3.8L8.9 9.5Z"/><path d="M12 3v4.2M20.4 9.4l-5.3.1M16.9 19.4l-3-6.3M7.1 19.4l3-6.3M3.6 9.4l5.3.1"/>'
};
/* SVG-іконки тем каталогу */
var THEME_ICONS = {
  none:     '<circle cx="8" cy="8" r="4.2"/><rect x="13.8" y="13.8" width="7.2" height="7.2" rx="1.6"/><path d="M16.8 3.6 21 11h-8.4Z"/><path d="M4.2 20.4c2.4-2.2 5-2.2 7.4 0"/>',
  chat:     '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z"/><circle cx="8" cy="11.5" r="1.05" fill="currentColor" stroke="none"/><circle cx="12" cy="11.5" r="1.05" fill="currentColor" stroke="none"/><circle cx="16" cy="11.5" r="1.05" fill="currentColor" stroke="none"/>',
  hobby:    '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2.1-1 1.7-2.2-.4-1.1.4-2 1.6-2H17a4.5 4.5 0 0 0 4.5-4.5C21.5 7.4 17.2 3 12 3Z"/><circle cx="7.6" cy="10.2" r="1.1" fill="currentColor" stroke="none"/><circle cx="11" cy="7.2" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.4" cy="8.6" r="1.1" fill="currentColor" stroke="none"/><circle cx="7.4" cy="14.6" r="1.1" fill="currentColor" stroke="none"/>',
  travel:   '<path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4Z"/>',
  /* ukraine — справжній герб, див. UKRAINE_COAT нижче */
  food:     ICONS.pizza,
  sport:    ICONS.ball,
  military: '<path d="M12 3l7 2.6v5.6c0 4.6-3 7.8-7 9.8-4-2-7-5.2-7-9.8V5.6Z"/><path d="m12 7.8 1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4Z"/>',
  love:     '<path d="M12 20.3 4.6 13a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9A4.6 4.6 0 0 1 19.4 13Z"/>',
  anime:    '<circle cx="12" cy="12" r="9"/><ellipse cx="8.8" cy="11.6" rx="1.3" ry="2.1"/><ellipse cx="15.2" cy="11.6" rx="1.3" ry="2.1"/><path d="M10.8 16.3c.7.6 1.7.6 2.4 0"/>',
  realistic:'<rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M8.5 7.5 10 4.8h4l1.5 2.7"/><circle cx="12" cy="13.7" r="3.4"/><circle cx="18.2" cy="10.6" r=".9" fill="currentColor" stroke="none"/>'
};
/* Малий Державний герб України (тризуб) — SVG з Wikimedia Commons
   (File:Lesser Coat of Arms of Ukraine.svg, public domain), вбудовано inline */
var UKRAINE_COAT = '<svg class="coat" viewBox="-82.5 0 165 230.5" fill="#ffd500" role="img" aria-label="Герб України">'
  + '<path d="M-81.25 1.25h162.5v172.5a31.25 31.25 0 0 1-18.578029 28.565428L0 228.867475l-62.671971-27.802047A31.25 31.25 0 0 1-81.25 172.5z" fill="#005bbb" stroke="#ffd500" stroke-width="2.5"/>'
  + '<path d="M5.985561 78.82382a104.079383 104.079383 0 0 0 14.053598 56.017033 55 55 0 0 1-13.218774 70.637179A20 20 0 0 0 0 212.5a20 20 0 0 0-6.820384-7.021968 55 55 0 0 1-13.218774-70.637179A104.079383 104.079383 0 0 0-5.98556 78.82382l-1.599642-45.260519A30.103986 30.103986 0 0 1 0 12.5a30.103986 30.103986 0 0 1 7.585202 21.063301zM5 193.624749a45 45 0 0 0 6.395675-53.75496A114.079383 114.079383 0 0 1 0 112.734179a114.079383 114.079383 0 0 1-11.395675 27.13561A45 45 0 0 0-5 193.624749V162.5H5z"/>'
  + '<path id="tryzub-side" d="M27.779818 75.17546A62.64982 62.64982 0 0 1 60 27.5v145H0l-5-10a22.5 22.5 0 0 1 17.560976-21.95122l14.634147-3.292683a10 10 0 1 0-4.427443-19.503751zm5.998315 34.353887a20 20 0 0 1-4.387889 37.482848l-14.634146 3.292683A12.5 12.5 0 0 0 5 162.5h45V48.265462a52.64982 52.64982 0 0 0-12.283879 28.037802zM42 122.5h10v10H42z"/>'
  + '<use href="#tryzub-side" transform="scale(-1 1)"/></svg>';

function iconSVG(name){ return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>'; }
function gradCSS(g){ return 'background:linear-gradient(135deg,' + g[0] + ',' + g[1] + ')'; }

/* У маркеті тільки справжні паки з посиланнями Telegram.
   Оцінка не вигадується: ratingOf() бере глобальну оцінку з сервера
   (0 голосів — «без оцінок»).
   Інфо на сторінці пака: Тип / Тема (id з THEMES) / Мова / Кількість /
   Ціна (price:null — «Безкоштовно») / Автор */
var PACKS = []; /* заповнюється з /api/packs */

var THEMES = [
  { id:"none",     name:"Без теми", nameEn:"No theme" },
  { id:"chat",     name:"Спілкування", nameEn:"Chat" },
  { id:"hobby",    name:"Хоббі", nameEn:"Hobbies" },
  { id:"travel",   name:"Подорожі", nameEn:"Travel" },
  { id:"ukraine",  name:"Українські", nameEn:"Ukrainian" },
  { id:"food",     name:"Їжа", nameEn:"Food" },
  { id:"sport",    name:"Спорт", nameEn:"Sport" },
  { id:"military", name:"Військові", nameEn:"Military" },
  { id:"love",     name:"Любов", nameEn:"Love" },
  { id:"anime",    name:"Аніме", nameEn:"Anime" },
  { id:"realistic",name:"Реалістичні", nameEn:"Realistic" }
];

/* Іконки тем каталогу також працюють як логотипи паків користувача */
ICONS.none = THEME_ICONS.none;
ICONS.chat = THEME_ICONS.chat;
ICONS.hobby = THEME_ICONS.hobby;
ICONS.travel = THEME_ICONS.travel;
ICONS.military = THEME_ICONS.military;
ICONS.love = THEME_ICONS.love;
ICONS.anime = THEME_ICONS.anime;
ICONS.realistic = THEME_ICONS.realistic;

/* ---------- Паки, додані користувачем через форму «Створити пак» ----------
   Зберігаються локально (localStorage) і підмішуються до PACKS, тож
   зʼявляються в акаунті, каталозі теми, пошуку й «Найкраще» */
/* Вибрана мова фільтрує паки за мовою пака: українська мова інтерфейсу —
   українські паки, англійська — англійські, «Без тексту» показуються в обох.
   Діє на головній (ТОП, Найкраще), у пошуку, каталогах тем і рандомі;
   власні паки в акаунті показуються завжди */
function packLang(p){ return p.lang || "Українська"; }
function langMatches(p){
  var l = packLang(p);
  if (l === "Без тексту") return true;
  return currentLang === "en" ? l === "Англійська" : l === "Українська";
}
function visiblePacks(){ return PACKS.filter(langMatches); }

function packName(p){ return currentLang === "en" && p.nameEn ? p.nameEn : p.name; }
function cleanTitle(name){ return String(name||"").replace(/\s*[@➜].*$/,"").replace(/\s+/g," ").trim(); }
function shortPackName(p){ var w=cleanTitle(packName(p)).split(" ").filter(Boolean); return w.slice(0,2).join(" ") || packName(p); }
function packTitleHTML(p){ var full=cleanTitle(packName(p)); var words=full.split(" ").filter(Boolean);
  if(words.length<=2) return escHTML(full);
  return '<span class="title-marquee"><span class="title-marquee-track"><span>'+escHTML(full)+'</span><span aria-hidden="true">'+escHTML(full)+'</span></span></span>'; }
function packDesc(p){ return currentLang === "en" && p.descEn ? p.descEn : p.desc; }
function themeName(th){ return currentLang === "en" && th.nameEn ? th.nameEn : th.name; }
function typeLabel(p){ return p.type === "емодзі" ? t("emoji") : t("stickers"); }
function el(html){ var d=document.createElement("div"); d.innerHTML=html; return d.firstElementChild; }
function logoHTML(p){
  return '<span class="pack-logo" style="'+gradCSS(p.grad)+'">'
    + (p.img ? '<img src="'+p.img+'" alt="'+escHTML(tf("logoAlt",{name:packName(p)}))+'">' : iconSVG(p.icon))
    + '</span>';
}
function badgesHTML(p){
  return '<div class="badges"><span class="badge type">'+typeLabel(p)+'</span>'
       + (p.count ? '<span class="badge">'+tf("countInPack",{n:p.count})+'</span>' : '')
       + '</div>';
}
/* Інформація про пак: на початку сторінки — тільки Тип і Кількість,
   у розділі «Інформація» після прикладів — усі поля повністю */
function packInfoRows(p){
  var theme = THEMES.filter(function(t){ return t.id === p.theme; })[0];
  var rows = [
    [t("infoType"), typeLabel(p)]
  ];
  if (p.animated) rows.push([t("infoAnimated"), t("yes")]);
  if (theme) rows.push([t("infoTheme"), themeName(theme)]);
  rows.push([t("infoLang"), p.lang === "Англійська" ? t("langEn")
    : p.lang === "Без тексту" ? t("langNone") : t("langUk")]);
  if (p.count) rows.push([t("infoCount"), String(p.count)]);
  rows.push([t("infoPrice"), p.price ? escHTML(p.price) : t("free")]);
  if (p.author) rows.push([t("infoAuthor"), /^@[A-Za-z0-9_]{3,32}$/.test(p.author)
      ? '<a class="author-link" href="https://t.me/' + p.author.slice(1)
        + '" target="_blank" rel="noopener noreferrer">' + escHTML(p.author) + '</a>'
      : escHTML(p.author)]);
  return rows;
}
function packInfoHTML(rows){
  return '<dl class="pack-info">' + rows.map(function(r){
    return '<div class="pack-info-row"><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>';
  }).join("") + '</dl>';
}
var CHEVRON = '<span class="pack-arrow"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span>';
function packRow(p){
  var b = el('<button class="pack-row" type="button">' + logoHTML(p)
    + '<span class="pack-main"><span class="pack-name">'+escHTML(shortPackName(p))+'</span>'
    + (packDesc(p) ? '<div class="pack-sub">'+escHTML(packDesc(p))+'</div>' : '')
    + badgesHTML(p) + '</span>' + CHEVRON + '</button>');
  b.addEventListener("click", function(){ openPack(p); });
  return b;
}

/* ---------- ТОП: 5 найкращих справжніх паків за рейтингом ---------- */
var strip = document.getElementById("topStrip"), dots = document.getElementById("topDots");
function renderTop(){
  var topPacks = sortedByScore(visiblePacks()).slice(0, 5);
  strip.innerHTML = "";
  dots.innerHTML = "";
  strip.scrollLeft = 0;
  var emptyBox = document.getElementById("topEmpty");
  var swipeNote = document.getElementById("topSwipeNote");
  if (swipeNote) swipeNote.hidden = topPacks.length < 2;
  if (!topPacks.length){
    strip.hidden = true;
    dots.hidden = true;
    emptyBox.hidden = false;
    emptyBox.innerHTML = '<div class="home-empty">'
      + '<div class="empty-title">' + t(!dataLoaded ? "loading" : loadFailed ? "loadFailed" : "homeEmptyTitle") + '</div>'
      + '<div class="empty-note">' + t("homeEmptyNote") + '</div>'
      + '<button class="empty-add-btn" type="button" id="topEmptyAdd">' + t("catalogEmptyBtn") + '</button></div>';
    document.getElementById("topEmptyAdd").addEventListener("click", openAdd);
    return;
  }
  strip.hidden = false;
  dots.hidden = false;
  emptyBox.hidden = true;
  emptyBox.innerHTML = "";
  topPacks.forEach(function(p, idx){
    var art = p.img
      ? '<img class="top-logo" src="' + p.img + '" alt="' + escHTML(tf("logoAlt",{name:packName(p)})) + '">'
      : '<span class="big-icon">' + iconSVG(p.icon) + '</span>';
    var bg = p.img
      ? 'background:linear-gradient(150deg,#3b2a63,#1d1a3d 55%,#4a1030)'
      : gradCSS(p.grad);
    var r = ratingOf(p);
    var sub = typeLabel(p)
      + (p.count ? ' · ' + tf("countInPack",{n:p.count}) : '')
      + (r.votes ? ' · ★ ' + r.average.toFixed(1) : '')
      + ' · ' + t("tapOpen");
    var card = el('<button class="top-card" type="button" style="'+bg+'"><div class="art">'+art+'</div>'
      + '<div class="meta"><span class="rank">'+t("top")+' · №'+(idx+1)+'</span>'
      + '<div class="name">'+escHTML(shortPackName(p))+'</div>'
      + '<div class="sub">'+escHTML(sub)+'</div></div></button>');
    card.addEventListener("click", function(){ openPack(p); });
    strip.appendChild(card);
    dots.appendChild(document.createElement("span"));
  });
  syncDots();
}
function syncDots(){
  var cards = strip.children, best = 0, bestDist = 1e9;
  for (var i=0;i<cards.length;i++){
    var d = Math.abs(cards[i].offsetLeft - strip.scrollLeft - 2);
    if (d < bestDist){ bestDist = d; best = i; }
  }
  for (var j=0;j<dots.children.length;j++) dots.children[j].className = j===best ? "on" : "";
}
strip.addEventListener("scroll", syncDots, {passive:true});
renderTop();

/* ---------- Каталог: плитки тем, натискання відкриває сторінку теми ---------- */
function themeIconHTML(t){
  return t.id === "ukraine"
    ? UKRAINE_COAT
    : '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + THEME_ICONS[t.id] + '</svg>';
}
var themesBox = document.getElementById("themes");
function renderThemes(){
  themesBox.innerHTML = "";
  THEMES.forEach(function(th){
    if (th.id === "none") return; /* «Без теми» в каталозі не показується */
    var tile = el('<button class="theme" type="button" data-theme="'+th.id+'"'
      + ' aria-label="'+escHTML(tf("catalogAria",{theme:themeName(th)}))+'">'
      + '<span class="tic">' + themeIconHTML(th) + '</span>'
      + '<span class="tname">'+escHTML(themeName(th))+'</span></button>');
    tile.addEventListener("click", function(){ openCatalog(th); });
    themesBox.appendChild(tile);
  });
}
renderThemes();

/* ---------- Найкраще: до 10 паків за рейтингом (packScore),
   порядок перераховується після оцінки, додавання й зміни мови ---------- */
var bestGrid = document.getElementById("bestGrid");
function renderBest(){
  var best = sortedByScore(visiblePacks()).slice(0, 10);
  var section = document.getElementById("bestSection");
  if (section) section.hidden = !best.length;
  bestGrid.innerHTML = "";
  best.forEach(function(p){
    var r = ratingOf(p);
    var c = el('<button class="best-card shuffle-anim" type="button">'
      + logoHTML(p)
      + '<div class="pack-name">'+escHTML(shortPackName(p))+'</div>' + badgesHTML(p)
      + '<div class="best-rating">'
      + (r.votes
          ? '<span class="star-ic">★</span> ' + r.average.toFixed(1)
            + ' · ' + r.votes + ' ' + reviewsWord(r.votes)
          : escHTML(t("noRatings")))
      + '</div></button>');
    c.addEventListener("click", function(){ openPack(p); });
    bestGrid.appendChild(c);
  });
}
renderBest();

/* ---------- Екран пошуку: окремий екран, як пошуковик — спочатку вводиш текст,
   пошук запускається кнопкою «Знайти» або Enter, під час набору результати
   не оновлюються; поки тексту немає, пропозицій немає взагалі — список порожній.
   Глобальний нечіткий пошук за назвою по всіх паках:
   точний збіг, часткові збіги, схожі назви,
   помилки й трансліт. Ранжування: спочатку точний збіг, потім схожі;
   серед схожих вище ті, що мають більшу глобальну оцінку (rating).
   Фільтр за типом (Усе / Стікери / Емодзі) працює разом із запитом.
   Результати по 1 у ряд: лого, тип, назва ---------- */
var searchPage = document.getElementById("searchPage"),
    searchResults = document.getElementById("searchResults"),
    searchInput = document.getElementById("searchInput"),
    clearSearchBtn = document.getElementById("clearSearch"),
    filterBtns = document.querySelectorAll(".filter-btn");
var searchFilter = "all";
/* Запит, за яким реально шукали: результати рахуються тільки з нього,
   а не з тексту, який зараз набирають у полі */
var submittedQuery = "";
function searchRow(p){
  var r = ratingOf(p);
  var b = el('<button class="pack-row" type="button">' + logoHTML(p)
    + '<span class="pack-main"><span class="pack-name">' + escHTML(shortPackName(p)) + '</span>'
    + '<div class="badges"><span class="badge type">'
    + typeLabel(p) + '</span>'
    + (p.count ? '<span class="badge">' + tf("countInPack",{n:p.count}) + '</span>' : '')
    + (r.votes ? '<span class="badge">★ ' + r.average.toFixed(1) + '</span>' : '')
    + '</div></span>'
    + CHEVRON + '</button>');
  b.addEventListener("click", function(){ openPack(p); });
  return b;
}

/* Нормалізація й транслітерація: запит латиницею («kholostyak»)
   порівнюється з транслітерованою назвою, кирилиця — як є */
var TRANSLIT = {"а":"a","б":"b","в":"v","г":"h","ґ":"g","д":"d","е":"e","є":"ye",
  "ж":"zh","з":"z","и":"y","і":"i","ї":"yi","й":"y","к":"k","л":"l","м":"m","н":"n",
  "о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"kh","ц":"ts","ч":"ch",
  "ш":"sh","щ":"shch","ь":"","ю":"yu","я":"ya","ы":"y","э":"e","ё":"yo","ъ":""};
function normalizeText(t){
  return t.toLowerCase().replace(/[’'`ʼ]/g, "")
    .replace(/[^a-zа-яёіїєґ0-9]+/gi, " ").trim().replace(/\s+/g, " ");
}
function translitText(t){
  return t.split("").map(function(c){ return TRANSLIT[c] !== undefined ? TRANSLIT[c] : c; }).join("");
}
function levenshtein(a, b){
  var m = a.length, n = b.length, prev = [], cur = [], i, j;
  for (j = 0; j <= n; j++) prev[j] = j;
  for (i = 1; i <= m; i++){
    cur[0] = i;
    for (j = 1; j <= n; j++){
      cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1,
        prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    }
    var tmp = prev; prev = cur; cur = tmp;
  }
  return prev[n];
}
function similarity(a, b){
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}
function isSubsequence(q, t){
  var i = 0;
  for (var j = 0; j < t.length && i < q.length; j++) if (t[j] === q[i]) i++;
  return i === q.length;
}
/* Збіг пака із запитом: tier 0 — точний, 1 — частковий (початок/підрядок/слово),
   2 — схожий (помилки, трансліт), 99 — не підходить */
function matchPack(p, q, qCanon){
  if (!q) return {tier:1, sim:0};
  /* Шукаємо за назвою, пошуковими запитами, описом, автором, темою,
     типом, мовою й назвою пака з посилання — українською, англійською
     і транслітом, якою б мовою не був інтерфейс. Вага поля: назва
     важливіша за теги, теги — за опис, опис — за службові поля */
  var theme = THEMES.filter(function(x){ return x.id === p.theme; })[0];
  var parsed = parseTelegramLink(p.link || "");
  var fields = [
    {weight:1, exactTier:0, values:[p.name, p.nameEn]},
    {weight:0.97, exactTier:0, values:(p.tags || []).slice()},
    {weight:0.9, exactTier:1, values:[p.desc, p.descEn]},
    {weight:0.85, exactTier:1, values:[
      p.author,
      theme ? theme.name : "", theme ? theme.nameEn : "",
      p.type, p.type === "емодзі" ? "emoji" : "stickers",
      p.lang, parsed ? parsed.slug.replace(/_/g, " ") : ""
    ]}
  ];
  var best = {tier:99, sim:0};
  fields.forEach(function(field){
    field.values.forEach(function(raw){
      if (!raw) return;
      var m = matchOneName(raw, q, qCanon);
      if (m.tier === 99) return;
      var tier = m.tier === 0 ? field.exactTier : m.tier;
      var sim = m.sim * field.weight;
      if (tier < best.tier || (tier === best.tier && sim > best.sim))
        best = {tier:tier, sim:sim};
    });
  });
  return best;
}
function matchOneName(rawName, q, qCanon){
  var name = normalizeText(rawName), canon = translitText(name);
  if (name === q || canon === qCanon) return {tier:0, sim:1};
  var words = name.split(" "), canonWords = canon.split(" ");
  var qWords = q.split(" "), qCanonWords = qCanon.split(" ");
  function partial(text, query, textWords, queryWords){
    if (text.indexOf(query) === 0) return 0.95;
    var i, j;
    for (i = 0; i < textWords.length; i++)
      if (textWords[i].indexOf(query) === 0) return 0.9;
    if (text.indexOf(query) !== -1) return 0.85;
    if (queryWords.length > 1){
      var all = queryWords.every(function(qw){
        return textWords.some(function(w){ return w.indexOf(qw) !== -1; });
      });
      if (all) return 0.85;
    }
    return 0;
  }
  var part = Math.max(partial(name, q, words, qWords),
                      partial(canon, qCanon, canonWords, qCanonWords));
  if (part) return {tier:1, sim:part};
  var sim = Math.max(similarity(q, name), similarity(qCanon, canon));
  words.forEach(function(w){ sim = Math.max(sim, similarity(q, w)); });
  canonWords.forEach(function(w){ sim = Math.max(sim, similarity(qCanon, w)); });
  if (qWords.length > 1){
    var tokenSim = qWords.reduce(function(sum, qw, idx){
      var best = 0;
      words.forEach(function(w){ best = Math.max(best, similarity(qw, w)); });
      canonWords.forEach(function(w){
        best = Math.max(best, similarity(qCanonWords[idx], w));
      });
      return sum + best;
    }, 0) / qWords.length;
    sim = Math.max(sim, tokenSim);
  }
  if (q.length >= 3 && (isSubsequence(q.replace(/ /g, ""), name.replace(/ /g, ""))
      || isSubsequence(qCanon.replace(/ /g, ""), canon.replace(/ /g, ""))))
    sim = Math.max(sim, 0.62);
  if (q.length >= 3 && sim >= 0.6) return {tier:2, sim:sim};
  return {tier:99, sim:sim};
}
/* Оцінка пака — тільки з реальної оцінки користувача на цьому пристрої:
   поставив зірочки — середнє дорівнює їм і голос 1; не ставив — 0 голосів */
function ratingOf(p){
  /* Глобальна оцінка з сервера: середнє і голоси всіх користувачів */
  return p.rating || {average:0, votes:0};
}
/* Рейтинг для ТОПу, «Найкраще», каталогу й пошуку: баєсівське середнє,
   щоб один голос не перебивав стабільну оцінку, а паки без оцінок
   стояли нейтрально посередині, а не першими чи останніми */
function packScore(p){
  var r = ratingOf(p);
  return (r.votes * r.average + 2 * 3.5) / (r.votes + 2);
}
function compareByScore(a, b){
  if ((b.pinned||0) !== (a.pinned||0)) return (b.pinned||0) - (a.pinned||0);
  if ((b.pop||0) !== (a.pop||0)) return (b.pop||0) - (a.pop||0);
  var sa = packScore(a), sb = packScore(b);
  if (sb !== sa) return sb - sa;
  var ra = ratingOf(a), rb = ratingOf(b);
  /* Немає топової популярності (pop однаковий) і немає оцінок:
     першими — паки з частково прозорим фоном логотипа */
  if (!ra.votes && !rb.votes && !!b.transparent !== !!a.transparent)
    return (b.transparent ? 1 : 0) - (a.transparent ? 1 : 0);
  if (rb.votes !== ra.votes) return rb.votes - ra.votes;
  if (rb.average !== ra.average) return rb.average - ra.average;
  if ((b.createdAt || 0) !== (a.createdAt || 0)) return (b.createdAt || 0) - (a.createdAt || 0);
  return packName(a).localeCompare(packName(b), currentLang);
}
function sortedByScore(packs){ return packs.slice().sort(compareByScore); }
var searchSeq = 0;
function renderSearch(){
  var q = normalizeText(submittedQuery);
  clearSearchBtn.hidden = !searchInput.value;
  if (!q){
    searchResults.innerHTML = "";
    return;
  }
  var seq = ++searchSeq;
  searchResults.innerHTML = '<div class="search-loading"><svg class="search-loading-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg><span>' + t("searching") + '</span></div>';
  /* Справжній пошук на сервері: назва, теги, опис, тема, автор,
     трансліт і помилки; точний збіг першим, далі за глобальною оцінкою */
  api("/api/packs?lang=" + currentLang + "&q=" + encodeURIComponent(submittedQuery.trim()))
    .then(function(res){
      if (seq !== searchSeq) return;
      var found = (res.packs || []).map(mapPack)
        .filter(function(p){ return searchFilter === "all" || p.type === searchFilter; });
      found.forEach(upsertPack);
      searchResults.innerHTML = "";
      if (!found.length){
        var empty = el('<div class="empty"></div>');
        empty.textContent = tf("searchEmptyFor", {q:submittedQuery.trim()});
        searchResults.appendChild(empty);
      }
      found.forEach(function(p){ searchResults.appendChild(searchRow(p)); });
    })
    .catch(function(){
      if (seq !== searchSeq) return;
      searchResults.innerHTML = "";
      var empty = el('<div class="empty"></div>');
      empty.textContent = t("loadFailed");
      searchResults.appendChild(empty);
    });
}
document.getElementById("openSearch").addEventListener("click", openSearch);
document.getElementById("searchBack").addEventListener("click", goBack);
/* Пошук запускається тільки підтвердженням: кнопка «Знайти» або Enter.
   Під час набору тексту результати не чіпаємо — лише показуємо хрестик */
document.getElementById("searchForm").addEventListener("submit", function(e){
  e.preventDefault();
  submittedQuery = searchInput.value;
  renderSearch();
  searchInput.blur();
});
var searchDebounce = null;
searchInput.addEventListener("input", function(){
  clearSearchBtn.hidden = !searchInput.value;
  clearTimeout(searchDebounce);
  if (normalizeText(searchInput.value).length >= 2){
    searchDebounce = setTimeout(function(){
      submittedQuery = searchInput.value;
      renderSearch();
    }, 350);
  }
  /* Текст повністю стерли — пропозиції одразу зникають */
  if (!normalizeText(searchInput.value) && submittedQuery){
    submittedQuery = "";
    renderSearch();
  }
});
clearSearchBtn.addEventListener("click", function(){
  searchInput.value = "";
  submittedQuery = "";
  renderSearch();
  searchInput.focus();
});
filterBtns.forEach(function(b){
  b.addEventListener("click", function(){
    searchFilter = b.getAttribute("data-filter");
    filterBtns.forEach(function(x){
      var on = x === b;
      x.className = "filter-btn" + (on ? " on" : "");
      x.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderSearch();
  });
});

/* ---------- Сторінка каталогу теми: як екран пошуку, тільки паки вже знайдені —
   по 1 у ряд (лого, тип, назва). Спочатку найкращі: найбільше відгуків
   (rating.votes), далі найвища глобальна оцінка (rating.average) ---------- */
var catalogPage = document.getElementById("catalogPage"),
    catalogTitle = document.getElementById("catalogTitle"),
    catalogTitleIcon = document.getElementById("catalogTitleIcon"),
    catalogName = document.getElementById("catalogName"),
    catalogResults = document.getElementById("catalogResults");
function reviewsWord(n){
  if (currentLang === "en") return n === 1 ? "review" : "reviews";
  var mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "відгук";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "відгуки";
  return "відгуків";
}
var currentCatalogTheme = null;
function showCatalog(theme){
  currentCatalogTheme = theme;
  closeZoom();
  var packs = sortedByScore(PACKS.filter(function(p){
    return p.theme === theme.id && langMatches(p);
  }));
  catalogTitle.setAttribute("data-theme", theme.id);
  catalogTitleIcon.innerHTML = themeIconHTML(theme);
  catalogName.textContent = themeName(theme);
  catalogResults.innerHTML = "";
  if (!packs.length){
    var emptyBox = el('<div class="catalog-empty">'
      + '<div class="empty-title">' + t("catalogEmptyTitle") + '</div>'
      + '<div class="empty-note">' + tf("catalogEmptyNote",{theme:themeName(theme)}) + '</div>'
      + '<button class="empty-add-btn" type="button">' + t("catalogEmptyBtn") + '</button></div>');
    emptyBox.querySelector(".empty-add-btn").addEventListener("click", function(){
      addDraft.theme = theme.id;
      lsSet(ADD_DRAFT_KEY, JSON.stringify(addDraft));
      openAdd();
    });
    catalogResults.appendChild(emptyBox);
  }
  packs.forEach(function(p){ catalogResults.appendChild(searchRow(p)); });
  homeView.hidden = true;
  searchPage.hidden = true;
  packPage.hidden = true;
  addPage.hidden = true;
  profilePage.hidden = true;
  catalogPage.hidden = false;
  setActiveTab("home");
  window.scrollTo(0, 0);
}
document.getElementById("catalogBack").addEventListener("click", goBack);

/* ---------- Сторінка пака ---------- */
var homeView = document.getElementById("homeView"),
    packPage = document.getElementById("packPage"),
    overlay = document.getElementById("overlay"),
    zoomCard = document.getElementById("zoomCard"),
    reportOverlay = document.getElementById("reportOverlay");
var CLOSE_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
var SEND_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 10.6 13.4"/><path d="M21 3l-6.7 18-3.7-7.6L3 9.7Z"/></svg>';
var BACK_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5M11 6l-6 6 6 6"/></svg>';
var FLAG_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 21.5v-17"/><path d="M5.5 4.5h12.8l-2.7 4 2.7 4H5.5"/></svg>';
/* Приклади на сторінці пака: завжди рівно 3, перші три, без розгортання */
var EXAMPLES_COUNT = 3;

/* Приклади — тільки справжні картинки пака. Якщо превʼю немає
   (пак додано за посиланням), фейкових плиток не малюємо:
   сторінка чесно показує картку пака й веде в Telegram */
function packItems(p){
  if (!p.stickers) return [];
  return p.stickers.map(function(st, i){
    return { img: st.src, emojis: st.emojis || (st.emoji ? [st.emoji] : []), n: i + 1 };
  });
}

/* ---------- Оцінка пака: 5 зірок, одноразова — після першого вибору змінити не можна.
   Зберігається на сервері, входить у глобальну оцінку для всіх і одразу
   впливає на рейтинг пака в ТОПі, «Найкраще», каталозі й пошуку ---------- */
var STAR_ICON = '<svg class="star" viewBox="0 0 24 24" aria-hidden="true">'
  + '<path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9Z"/></svg>';
function getRating(p){
  return (p.myRating >= 1 && p.myRating <= 5) ? p.myRating : 0;
}
function ratingHTML(){
  var stars = "";
  for (var i = 1; i <= 5; i++){
    stars += '<button class="star-btn" type="button" data-star="' + i + '"'
      + ' aria-label="' + tf("ratingAria",{n:i}) + '" aria-pressed="false">'
      + STAR_ICON + '</button>';
  }
  return '<div class="rating-section"><div class="sec-head">'
    + '<h2><span class="bar"></span>' + t("rating") + '</h2></div>'
    + '<div class="rating-card"><div class="stars" role="group" aria-label="' + t("ratingGroup") + '">'
    + stars + '</div><p class="rating-note" id="ratingNote"></p></div></div>';
}
function wireRating(p){
  var btns = packPage.querySelectorAll(".star-btn"),
      note = document.getElementById("ratingNote"),
      current = getRating(p),
      locked = current > 0;
  function paint(v){
    btns.forEach(function(b){
      var n = parseInt(b.getAttribute("data-star"), 10);
      b.className = "star-btn" + (n <= v ? " on" : "");
      b.setAttribute("aria-pressed", n === current ? "true" : "false");
    });
    note.textContent = current ? tf("yourRating",{n:current}) : t("ratingEmpty");
  }
  function lock(){
    locked = true;
    btns.forEach(function(b){
      b.disabled = true;
      b.setAttribute("aria-label", tf("ratingLockedAria",{n:current}));
    });
  }
  btns.forEach(function(b){
    var n = parseInt(b.getAttribute("data-star"), 10);
    b.addEventListener("click", function(){
      if (locked) return;
      locked = true;
      api("/api/packs/" + encodeURIComponent(p.id) + "/rate",
          {method:"POST", body:JSON.stringify({stars:n})})
        .then(function(res){
          var fresh = mapPack(res.pack);
          p.rating = fresh.rating; p.myRating = fresh.myRating;
          current = p.myRating || n;
          paint(current); lock(); renderTop(); renderBest();
          loadMe();
        })
        .catch(function(e){
          if (e.code === "already_rated"){
            api("/api/packs/" + encodeURIComponent(p.id)).then(function(res){
              var fresh = mapPack(res.pack);
              p.rating = fresh.rating; p.myRating = fresh.myRating;
              current = p.myRating; paint(current); lock();
            }).catch(function(){ locked = false; });
          } else {
            locked = false;
            showToast(t("saveFailed"));
          }
        });
    });
    b.addEventListener("mouseenter", function(){ if (!locked) paint(n); });
    b.addEventListener("mouseleave", function(){ if (!locked) paint(current); });
    b.addEventListener("focus", function(){ if (!locked) paint(n); });
    b.addEventListener("blur", function(){ if (!locked) paint(current); });
  });
  paint(current);
  if (locked) lock();
}

/* ---------- «Розумна» синя кнопка: маленька пігулочка ↔ велика кнопка ----------
   Стан — чиста функція позиції прокрутки (scroll-driven), тому перехід
   однаково плавний в обидва боки й ніколи не стрибає:
   велика кнопка ще під краєм екрана (p=0) — пігулочка повна, плаває над меню;
   велика підʼїжджає в кадр (p→1) — пігулочка «розплавляється» (розтягується,
   сплющується, розмивається, тане й опускається до меню), а велика в цей
   час проявляється з напівпрозорої розмитої в повну; прокрутка вгору —
   усе навпаки, пігулочка знову збирається над меню. */
var ctaMiniEl = null, ctaEndEl = null, ctaMorphRaf = 0;
function updateCtaMorph(){
  if (packPage.hidden) return;
  if (!ctaEndEl || !ctaEndEl.isConnected){
    ctaEndEl = document.getElementById("ctaEnd");
    ctaMiniEl = document.getElementById("ctaMini");
  }
  if (!ctaEndEl || !ctaMiniEl) return;
  var vh = window.innerHeight || document.documentElement.clientHeight;
  var top = ctaEndEl.getBoundingClientRect().top;
  /* p=0 — верх великої кнопки щойно торкнувся нижнього краю екрана;
     p=1 — вона піднялася вище зони пігулочки й повністю в кадрі над меню */
  var meltRange = window.innerWidth >= 900 ? 214 : 172;
  var p = (vh - top) / meltRange;
  p = p < 0 ? 0 : (p > 1 ? 1 : p);
  /* Сторінка цілком влазить в екран — прокручувати нікуди, лишається велика */
  if (document.documentElement.scrollHeight <= vh + 2) p = 1;
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var e = reduced ? (p > 0.5 ? 1 : 0) : p * p * (3 - 2 * p); /* smoothstep */
  ctaMiniEl.style.opacity = String(1 - e);
  ctaMiniEl.style.transform = "translateY(" + (e * 18).toFixed(1) + "px)"
    + " scale(" + (1 + e * 0.20).toFixed(3) + "," + (1 - e * 0.42).toFixed(3) + ")";
  ctaMiniEl.style.filter = e > 0.01 ? "blur(" + (e * 7).toFixed(1) + "px)" : "";
  var miniGone = e >= 0.999;
  ctaMiniEl.style.visibility = miniGone ? "hidden" : "visible";
  ctaMiniEl.style.pointerEvents = e > 0.35 ? "none" : "auto";
  if ("inert" in ctaMiniEl) ctaMiniEl.inert = miniGone;
  if (miniGone) ctaMiniEl.setAttribute("aria-hidden", "true");
  else ctaMiniEl.removeAttribute("aria-hidden");
  ctaEndEl.style.opacity = String(0.18 + 0.82 * e);
  ctaEndEl.style.transform = "translateY(" + ((1 - e) * 10).toFixed(1) + "px)"
    + " scale(" + (0.975 + 0.025 * e).toFixed(3) + ")";
  ctaEndEl.style.filter = e < 0.99 ? "blur(" + ((1 - e) * 5).toFixed(1) + "px)" : "";
}
function queueCtaMorph(){
  if (packPage.hidden || ctaMorphRaf) return;
  ctaMorphRaf = requestAnimationFrame(function(){
    ctaMorphRaf = 0;
    updateCtaMorph();
  });
}
window.addEventListener("scroll", queueCtaMorph, {passive:true});
window.addEventListener("resize", queueCtaMorph);

var currentPack = null;
function showPack(p){
  currentPack = p;
  recordOpenedPack(p);
  var items = packItems(p).slice(0, EXAMPLES_COUNT);
  var logo = '<span class="pack-logo pack-head-logo" style="' + gradCSS(p.grad) + '">'
    + (p.img ? '<img src="' + p.img + '" alt="' + escHTML(tf("logoAlt",{name:packName(p)})) + '">' : iconSVG(p.icon))
    + '</span>';
  var ctaMain = p.price ? p.price : t("freeUpper");
  var ctaInner = '<span class="cta-main">' + ctaMain + '</span>'
    + '<span class="cta-sub">' + SEND_ICON + t("openTelegram") + '</span>';
  var cta = p.link
    ? '<a class="cta-btn" href="' + p.link + '" target="_blank" rel="noopener">' + ctaInner + '</a>'
    : '<button class="cta-btn" type="button" disabled>' + ctaInner + '</button>';
  /* Маленька плаваюча пігулочка — та сама дія, що й велика кнопка в кінці:
     поки прокручуєш, вона плаває над меню, а біля великої «розплавляється» */
  var ctaMiniInner = '<span class="cta-mini-main">' + ctaMain + '</span>'
    + '<span class="cta-mini-sub">' + SEND_ICON + 'Telegram</span>';
  var ctaMini = p.link
    ? '<a class="cta-mini" id="ctaMini" href="' + p.link + '" target="_blank" rel="noopener"'
      + ' aria-label="' + escHTML(tf("ctaAria",{price:ctaMain})) + '">' + ctaMiniInner + '</a>'
    : '<button class="cta-mini" id="ctaMini" type="button" disabled>' + ctaMiniInner + '</button>';
  /* Підпис-примітка лишається у звичайному потоці під великою кнопкою,
     а не плаває разом із пігулочкою над контентом */

  var infoRows = packInfoRows(p);
  var topRows = [[t("infoType"), typeLabel(p)]];
  if (p.count) topRows.push([t("infoCount"), String(p.count)]);
  packPage.innerHTML =
      '<div class="pack-topbar">'
    +   '<button class="ghost-btn back-btn" type="button" id="packBack">' + BACK_ICON + t("back") + '</button>'
    +   '<button class="report-btn" type="button" id="reportBtn" aria-haspopup="dialog"'
    +     ' aria-label="' + escHTML(t("reportAria")) + '">' + FLAG_ICON + t("reportBtn") + '</button>'
    + '</div>'
    + '<div class="pack-head"><div class="pack-head-main">'
    +   '<h2 class="pack-title">' + packTitleHTML(p) + '</h2>'
    +   packInfoHTML(topRows)
    + '</div>' + logo + '</div>'
    + '<div class="examples"><div class="sec-head"><h2><span class="bar"></span>'
    +     (p.type === "емодзі" ? t("examplesEmoji") : t("examplesStickers")) + '</h2></div>'
    +   (items.length
          ? '<div class="sticker-grid" id="stickerGrid"></div>'
            + '<p class="example-source">' + t("exampleSource") + '</p>'
          : '<div class="preview-empty">' + logoHTML(p)
            + '<p>' + t(p.type === "емодзі" ? "userPackNoteEmoji" : "userPackNote") + '</p></div>')
    + '</div>'
    + '<div class="info-section"><div class="sec-head"><h2><span class="bar"></span>' + t("information") + '</h2></div>'
    +   '<div class="info-card">' + packInfoHTML(infoRows) + '</div>'
    + '</div>'
    + ratingHTML()
    + '<div class="cta-end" id="ctaEnd">' + cta + '</div>'
    + (p.userAdded
        ? '<div class="delete-zone" id="deleteZone">'
          + '<button class="delete-btn" type="button" id="deletePackBtn">'
          + t("deletePackBtn") + '</button></div>'
        : '')
    + '<div class="cta-mini-bar">' + ctaMini + '</div>';

  var grid = document.getElementById("stickerGrid");

  /* Перехід у Telegram рахується для нагороди власника пака */
  packPage.querySelectorAll(".cta-btn, .cta-mini").forEach(function(a){
    if (a.tagName === "A") a.addEventListener("click", function(){
      recordTelegramClick(p);
    });
  });
  var deleteBtn = document.getElementById("deletePackBtn");
  if (deleteBtn) deleteBtn.addEventListener("click", function(){
    var zone = document.getElementById("deleteZone");
    zone.innerHTML = '<div class="delete-confirm"><p>'
      + escHTML(tf("deletePackConfirm", {name:packName(p)})) + '</p>'
      + '<div class="delete-actions">'
      + '<button class="delete-yes" type="button" id="deletePackYes">' + t("deletePackYes") + '</button>'
      + '<button class="delete-no" type="button" id="deletePackNo">' + t("cancel") + '</button>'
      + '</div></div>';
    document.getElementById("deletePackNo").addEventListener("click", function(){
      showPack(p);
    });
    document.getElementById("deletePackYes").addEventListener("click", function(){
      deleteUserPack(p);
    });
  });

  function renderTiles(){
    if (!grid) return;
    grid.innerHTML = "";
    items.forEach(function(item){
      var word = p.type === "емодзі" ? t("emojiOne") : t("sticker");
      var tile = el('<button class="sticker-tile" type="button"'
        + (item.img ? '' : ' style="' + gradCSS(p.grad) + '"')
        + ' aria-label="' + escHTML(tf("enlargeAria",{word:word, n:item.n})) + '">'
        + (item.img
            ? '<img src="' + item.img + '" alt="' + escHTML(tf("tileAlt",{word:word, n:item.n, name:packName(p)})) + '" loading="lazy">'
            : '<span class="tile-icon">' + iconSVG(item.icon) + '</span>')
        + '</button>');
      tile.addEventListener("click", function(){ openZoom(p, item); });
      grid.appendChild(tile);
    });
  }
  renderTiles();
  wireRating(p);

  document.getElementById("packBack").addEventListener("click", goBack);
  document.getElementById("reportBtn").addEventListener("click", openReport);
  homeView.hidden = true;
  searchPage.hidden = true;
  catalogPage.hidden = true;
  addPage.hidden = true;
  profilePage.hidden = true;
  packPage.hidden = false;
  /* Пак не має власної вкладки: лишаємо підсвіченою ту, звідки прийшли
     (Головна / Пошук / Рандом) */
  if (currentTab === "add" || currentTab === "profile") setActiveTab("home");
  window.scrollTo(0, 0);
  ctaEndEl = null; ctaMiniEl = null;
  updateCtaMorph();
}

/* Видалення власного пака з маркету на цьому пристрої: картка,
   його оцінка, відкритість і переходи прибираються разом */
function deleteUserPack(p){
  if (!p.mine) return;
  api("/api/packs/" + encodeURIComponent(p.id), {method:"DELETE"})
    .then(function(){
      PACKS = PACKS.filter(function(x){ return x.id !== p.id; });
      if (addSavedPackId === p.id) addSavedPackId = null;
      return loadMe();
    })
    .then(function(){
      renderTop(); renderThemes(); renderBest();
      showToast(tf("packDeletedToast", {name:packName(p)}));
      navStack = [""];
      if (location.hash) location.hash = "";
      else showHome();
    })
    .catch(function(){ showToast(t("saveFailed")); });
}

function showHome(){
  closeZoom();
  packPage.hidden = true;
  searchPage.hidden = true;
  catalogPage.hidden = true;
  addPage.hidden = true;
  profilePage.hidden = true;
  homeView.hidden = false;
  setActiveTab("home");
}

var focusSearchOnShow = false;
function showSearch(){
  closeZoom();
  homeView.hidden = true;
  packPage.hidden = true;
  catalogPage.hidden = true;
  addPage.hidden = true;
  profilePage.hidden = true;
  searchPage.hidden = false;
  setActiveTab("search");
  renderSearch();
  window.scrollTo(0, 0);
  if (focusSearchOnShow){
    focusSearchOnShow = false;
    searchInput.focus({preventScroll:true});
  }
}

/* ---------- Нижнє меню-пігулка: Головна / Пошук / Рандом / Додати / Профіль ---------- */
var addPage = document.getElementById("addPage"),
    profilePage = document.getElementById("profilePage"),
    navBtns = document.querySelectorAll(".nav-btn");
var currentTab = "home";
function setActiveTab(tab){
  currentTab = tab;
  navBtns.forEach(function(b){
    var on = b.getAttribute("data-tab") === tab;
    b.className = "nav-btn" + (on ? " on" : "");
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}
/* ---------- Форма «Створити пак»: посилання Telegram + дані,
   автоперевірка по пунктах, автозбереження чернетки й пака,
   автоматичний підбір пошукових запитів (тегів) ---------- */
var THEME_PACK_STYLE = {
  none:{icon:"none",grad:["#7c3aed","#db2777"]},
  chat:{icon:"chat",grad:["#2563eb","#06b6d4"]},
  hobby:{icon:"hobby",grad:["#7c3aed","#a855f7"]},
  travel:{icon:"travel",grad:["#0d9488","#14b8a6"]},
  ukraine:{icon:"hearts",grad:["#2563eb","#eab308"]},
  food:{icon:"pizza",grad:["#ef4444","#f97316"]},
  sport:{icon:"ball",grad:["#16a34a","#65a30d"]},
  military:{icon:"military",grad:["#5b6b35","#84a04a"]},
  love:{icon:"love",grad:["#e11d48","#ec4899"]},
  anime:{icon:"anime",grad:["#a21caf","#ec4899"]},
  realistic:{icon:"realistic",grad:["#6b5d4f","#a08b74"]}
};
/* Синоніми тем українською й англійською — для пошукових запитів */
var THEME_TAGS = {
  none:["без теми","різне","інше","no theme","misc","various","other"],
  chat:["спілкування","чат","розмова","повідомлення","chat","conversation","messages"],
  hobby:["хоббі","захоплення","творчість","hobby","hobbies","creative"],
  travel:["подорожі","мандрівки","відпочинок","travel","trip","vacation"],
  ukraine:["українські","україна","українська","ukraine","ukrainian"],
  food:["їжа","смачно","кухня","food","tasty","yummy"],
  sport:["спорт","тренування","sport","fitness","workout"],
  military:["військові","армія","захисники","military","army"],
  love:["любов","кохання","романтика","серце","love","romance","heart"],
  anime:["аніме","манга","anime","manga"],
  realistic:["реалістичні","фото","реальні","realistic","photo","real"]
};
var TYPE_TAGS = {
  "стікери":["стікери","стікерпак","stickers","sticker pack"],
  "емодзі":["емодзі","emoji","custom emoji"]
};
var LANG_TAGS = {
  "Українська":["українською","ukrainian"],
  "Англійська":["англійською","english"],
  "Без тексту":["без тексту","no text"]
};
var BANNED_WORDS = ["казино","casino","ставки","букмекер","порно","porn","наркоти",
  "спам","spam","віагра","viagra","легкий заробіток","швидкі гроші","заробити гроші",
  "free money","earn money","crypto giveaway","розіграш грошей"];
function parseTelegramLink(value){
  var text = String(value || "").trim();
  var m = text.match(
    /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(addstickers|addemoji)\/([A-Za-z0-9_]{3,64})(?![A-Za-z0-9_-])/i);
  if (!m){
    var tg = text.match(/tg:\/\/(addstickers|addemoji)\?set=([A-Za-z0-9_]{3,64})/i);
    if (tg) m = tg;
  }
  if (!m) return null;
  var kind = m[1].toLowerCase(), slug = m[2];
  return {
    kind:kind, slug:slug,
    type:kind === "addemoji" ? "емодзі" : "стікери",
    link:"https://t.me/" + kind + "/" + slug,
    key:kind + "/" + slug.toLowerCase()
  };
}
function findDuplicatePack(parsed){
  if (!parsed) return null;
  for (var i = 0; i < PACKS.length; i++){
    var other = parseTelegramLink(PACKS[i].link || "");
    if (other && other.key === parsed.key) return PACKS[i];
  }
  return null;
}
function hasBannedOrSpam(text){
  var norm = normalizeText(text);
  if (!norm) return false;
  var tokens = norm.split(" ");
  var padded = " " + norm + " ";
  for (var i = 0; i < BANNED_WORDS.length; i++){
    var banned = normalizeText(BANNED_WORDS[i]);
    if (!banned) continue;
    if (banned.indexOf(" ") !== -1){
      if (padded.indexOf(" " + banned + " ") !== -1) return true;
    } else if (tokens.some(function(tok){
      /* Точне слово або довгий корінь («наркоти…», «порно…»):
         «доставки» через «ставки» не блокується */
      return tok === banned || (banned.length >= 5 && tok.indexOf(banned) === 0);
    })) return true;
  }
  if (/(https?:\/\/|t\.me\/|www\.)/i.test(text)) return true;
  if (/(.)\1{7,}/.test(text)) return true;
  return false;
}
/* Пошукові запити автоматично: назва, її трансліт, слова з посилання,
   синоніми теми, типу й мови — щоб пак швидко знаходився в пошуку */
function generateTags(draft, parsed){
  var tags = [], seen = {};
  function push(raw){
    var tag = String(raw || "").trim().replace(/\s+/g, " ");
    if (tag.length < 2 || tags.length >= 24) return;
    var key = normalizeText(tag);
    if (!key || seen[key]) return;
    seen[key] = true;
    tags.push(tag);
  }
  var name = (draft.name || "").trim();
  if (name){
    push(name);
    name.split(/[\s\-–—_,.!?]+/).forEach(function(w){ if (w.length >= 3) push(w); });
    var translit = translitText(normalizeText(name));
    if (translit && translit !== normalizeText(name)){
      push(translit);
      translit.split(" ").forEach(function(w){ if (w.length >= 3) push(w); });
    }
  }
  if (parsed){
    var slugWords = parsed.slug.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[_\s]+/)
      .filter(function(w){ return w.length >= 3; });
    slugWords.forEach(push);
    if (slugWords.length > 1) push(slugWords.join(" "));
  }
  /* Пріоритет у межах ліміту: спочатку тип і мова, потім тема,
     слова з опису — останні, щоб важливі запити не витіснялися */
  if (parsed) (TYPE_TAGS[parsed.type] || []).forEach(push);
  (LANG_TAGS[draft.lang] || []).forEach(push);
  (THEME_TAGS[draft.theme] || []).forEach(push);
  var stopWords = {"для":1,"про":1,"або":1,"and":1,"the":1,"with":1,"for":1,"this":1,"that":1};
  normalizeText(draft.desc || "").split(" ").forEach(function(w){
    if (w.length >= 4 && !stopWords[w]) push(w);
  });
  return tags;
}
function emptyAddDraft(){
  return {type:"", link:"", name:"", desc:"", count:"", theme:"", lang:""};
}
function loadAddDraft(){
  try {
    var d = JSON.parse(lsGet(ADD_DRAFT_KEY) || "null");
    if (!d || typeof d !== "object") return emptyAddDraft();
    var out = emptyAddDraft();
    Object.keys(out).forEach(function(k){
      if (typeof d[k] === "string") out[k] = d[k];
    });
    if (["стікери", "емодзі"].indexOf(out.type) === -1) out.type = "";
    /* Стара чернетка без типу: підсвітити у виборі тип із її посилання */
    if (!out.type){
      var oldParsed = parseTelegramLink(out.link);
      if (oldParsed) out.type = oldParsed.type;
    }
    if (!THEMES.some(function(th){ return th.id === out.theme; })) out.theme = "";
    if (["Українська", "Англійська", "Без тексту"].indexOf(out.lang) === -1) out.lang = "";
    return out;
  } catch (e) { return emptyAddDraft(); }
}
var addDraft = loadAddDraft();
/* Крок сторінки «Додати»: спочатку вибір типу, потім форма */
var addStep = "choose";
var addSavedPackId = null;
var addAgreed = false;
var addSaveFailed = false;
function computeAddChecks(draft){
  var parsed = parseTelegramLink(draft.link);
  var duplicate = findDuplicatePack(parsed);
  var name = (draft.name || "").trim();
  var nameLetters = (name.match(/[a-zа-яёіїєґ0-9]/gi) || []).length;
  var nameOk = name.length >= 2 && name.length <= 60 && nameLetters >= 2;
  var theme = THEMES.filter(function(x){ return x.id === draft.theme; })[0];
  var cleanText = name + " " + (draft.desc || "");
  var banned = hasBannedOrSpam(cleanText);
  var countRaw = String(draft.count || "").trim();
  var countOk = !countRaw || (/^\d+$/.test(countRaw)
    && parseInt(countRaw, 10) >= 1 && parseInt(countRaw, 10) <= 200);
  /* На екрані — тільки короткі помилки; решта перевірок мовчки
     тримає кнопку публікації вимкненою, доки все не буде гаразд */
  var typeOk = !!draft.type && !!parsed && parsed.type === draft.type;
  var kind = draft.type === "емодзі" ? "addemoji" : "addstickers";
  var errors = [];
  if (draft.link.trim() && !parsed) errors.push(tf("checkLinkBad", {kind:kind}));
  if (parsed && draft.type && parsed.type !== draft.type)
    errors.push(tf("checkLinkTypeBad", {
      actual:parsed.type === "емодзі" ? t("emoji") : t("stickers"),
      chosen:draft.type === "емодзі" ? t("emoji") : t("stickers"),
      kind:kind
    }));
  if (duplicate) errors.push(tf("checkDupBad", {name:packName(duplicate)}));
  if (name && !nameOk) errors.push(t("checkNameBad"));
  if (cleanText.trim() && banned) errors.push(t("checkCleanBad"));
  if (!countOk) errors.push(t("addCountBad"));
  return {
    parsed:parsed, duplicate:duplicate, countOk:countOk, errors:errors,
    allOk:typeOk && !duplicate && nameOk && !!theme && !!draft.lang
      && !banned && countOk,
    tags:generateTags(draft, parsed)
  };
}

var CHECK_OK_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
var CHECK_BAD_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function tagChipsHTML(tags, removable){
  if (!tags.length) return '<p class="tags-empty">' + t("tagsEmpty") + '</p>';
  return '<div class="tag-cloud">' + tags.map(function(tag, i){
    return '<span class="tag-chip"><span>' + escHTML(tag) + '</span>'
      + (removable
          ? '<button class="tag-x" type="button" data-tag-index="' + i + '"'
            + ' aria-label="' + escHTML(tf("removeTagAria", {tag:tag})) + '">'
            + CHECK_BAD_ICON + '</button>'
          : '')
      + '</span>';
  }).join("") + '</div>';
}
var TYPE_ICONS = {
  /* Стікер: квадрат із загнутим куточком і зіркою */
  "стікери": '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M20 14.5 14.5 20"/><path d="M12 7.6l1.15 2.35 2.6.38-1.88 1.83.44 2.59L12 13.53l-2.31 1.22.44-2.59-1.88-1.83 2.6-.38Z"/>',
  /* Емодзі: усміхнене обличчя */
  "емодзі": '<circle cx="12" cy="12" r="9"/><circle cx="8.6" cy="10" r="1.15" fill="currentColor" stroke="none"/><circle cx="15.4" cy="10" r="1.15" fill="currentColor" stroke="none"/><path d="M8 14.2c1.1 1.5 2.5 2.3 4 2.3s2.9-.8 4-2.3"/>'
};
function renderAddTypeChoice(box){
  var cards = [
    ["стікери", t("stickers"), "t.me/addstickers"],
    ["емодзі", t("emoji"), "t.me/addemoji"]
  ].map(function(row){
    var on = addDraft.type === row[0];
    return '<button class="type-card' + (on ? ' on' : '') + '" type="button"'
      + ' data-add-type="' + row[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span class="tic"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'
      + TYPE_ICONS[row[0]] + '</svg></span>'
      + '<span class="tname">' + row[1] + '</span>'
      + '<span class="tsub">' + row[2] + '</span></button>';
  }).join("");
  box.innerHTML =
      '<h3 class="type-choice-title">' + t("chooseTypeTitle") + '</h3>'
    + '<div class="type-choice" role="group" aria-label="' + escHTML(t("chooseTypeTitle")) + '">'
    + cards + '</div>';
  box.querySelectorAll("[data-add-type]").forEach(function(card){
    card.addEventListener("click", function(){
      addDraft.type = card.getAttribute("data-add-type");
      addSaveFailed = !lsSet(ADD_DRAFT_KEY, JSON.stringify(addDraft));
      addStep = "form";
      renderAddForm();
      window.scrollTo(0, 0);
    });
  });
}
function renderAddForm(){
  var box = document.getElementById("addContent");
  if (!box) return;
  var saved = addSavedPackId
    ? PACKS.filter(function(p){ return p.id === addSavedPackId; })[0] : null;
  if (saved){ renderAddSuccess(box, saved); return; }
  if (addStep !== "form" || !addDraft.type){ renderAddTypeChoice(box); return; }

  var themeChips = THEMES.map(function(th){
    var on = addDraft.theme === th.id;
    return '<button class="pick-chip' + (on ? ' on' : '') + '" type="button"'
      + ' data-theme="' + th.id + '" data-theme-pick="' + th.id + '"'
      + ' aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span class="tic">' + themeIconHTML(th) + '</span>'
      + '<span>' + escHTML(themeName(th)) + '</span></button>';
  }).join("");
  var langChips = [
    ["Українська", t("langUk")], ["Англійська", t("langEn")], ["Без тексту", t("langNone")]
  ].map(function(pair){
    var on = addDraft.lang === pair[0];
    return '<button class="pick-chip' + (on ? ' on' : '') + '" type="button"'
      + ' data-lang-pick="' + pair[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span>' + pair[1] + '</span></button>';
  }).join("");

  box.innerHTML =
      '<form class="add-card" id="addForm" novalidate>'
    +   '<div class="add-type-row"><span class="badge type">'
    +     (addDraft.type === "емодзі" ? t("emoji") : t("stickers")) + '</span>'
    +     '<button class="change-type-btn" id="addChangeType" type="button">'
    +     '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5H17a3.5 3.5 0 0 1 3.5 3.5"/><path d="m17 20 3.5-3.5L17 13"/><path d="M20.5 16.5H7A3.5 3.5 0 0 1 3.5 13"/></svg>'
    +     t("changeType") + '</button></div>'
    +   '<div class="add-field"><label class="add-label" for="addLink">'
    +     t("addLinkLabel") + ' <span class="req" aria-hidden="true">*</span></label>'
    +     '<input class="add-input" id="addLink" type="url" inputmode="url" autocomplete="off"'
    +     ' placeholder="' + escHTML(t(addDraft.type === "емодзі"
          ? "addLinkPlaceholderEmoji" : "addLinkPlaceholder"))
    +     '" value="' + escHTML(addDraft.link) + '"></div>'
    +   '<div class="add-field"><label class="add-label" for="addName">'
    +     t("addNameLabel") + ' <span class="req" aria-hidden="true">*</span></label>'
    +     '<input class="add-input" id="addName" type="text" maxlength="70" autocomplete="off"'
    +     ' placeholder="' + escHTML(t("addNamePlaceholder")) + '" value="' + escHTML(addDraft.name) + '"></div>'
    +   '<div class="add-field"><label class="add-label" for="addDesc">'
    +     t("addDescLabel") + ' <span class="opt">' + t("optional") + '</span></label>'
    +     '<textarea class="add-input" id="addDesc" maxlength="160"'
    +     ' placeholder="' + escHTML(t("addDescPlaceholder")) + '">' + escHTML(addDraft.desc) + '</textarea></div>'
    +   '<div class="add-field"><span class="add-label" id="addThemeLabel">'
    +     t("addThemeLabel") + ' <span class="req" aria-hidden="true">*</span></span>'
    +     '<div class="pick-grid" role="group" aria-labelledby="addThemeLabel">' + themeChips + '</div></div>'
    +   '<div class="add-field"><span class="add-label" id="addLangLabel">'
    +     t("addLangLabel") + ' <span class="req" aria-hidden="true">*</span></span>'
    +     '<div class="lang-pick" role="group" aria-labelledby="addLangLabel">' + langChips + '</div></div>'
    +   '<div class="add-field"><label class="add-label" for="addCount">'
    +     t("addCountLabel") + ' <span class="opt">' + t("optional") + '</span></label>'
    +     '<input class="add-input" id="addCount" type="number" min="1" max="200" inputmode="numeric"'
    +     ' placeholder="' + escHTML(t("addCountPlaceholder")) + '" value="' + escHTML(addDraft.count) + '"></div>'
    +   '<p class="form-error" id="addFormError" aria-live="polite" hidden></p>'
    +   '<label class="agree-row" for="addAgree">'
    +     '<input type="checkbox" id="addAgree" aria-label="' + escHTML(t("agreeLabel")) + '"'
    +     (addAgreed ? ' checked' : '') + '>'
    +     '<span>' + t("agreeLabel") + '</span></label>'
    +   '<button class="publish-btn" id="addPublish" type="submit" disabled>'
    +     SEND_ICON + t("publishBtn") + '</button>'
    + '</form>';

  function refresh(){
    var res = computeAddChecks(addDraft);
    var errors = res.errors.slice();
    if (addSaveFailed) errors.push(t("saveFailed"));
    var errorBox = document.getElementById("addFormError");
    errorBox.textContent = errors.join(" ");
    errorBox.hidden = !errors.length;
    document.getElementById("addPublish").disabled = !(res.allOk && addAgreed);
    return res;
  }
  function autosave(){
    addSaveFailed = !lsSet(ADD_DRAFT_KEY, JSON.stringify(addDraft));
    refresh();
  }
  [["addLink","link"],["addName","name"],["addDesc","desc"],["addCount","count"]]
    .forEach(function(pair){
      document.getElementById(pair[0]).addEventListener("input", function(e){
        addDraft[pair[1]] = e.target.value;
        autosave();
      });
    });
  box.querySelectorAll("[data-theme-pick]").forEach(function(chip){
    chip.addEventListener("click", function(){
      addDraft.theme = chip.getAttribute("data-theme-pick");
      box.querySelectorAll("[data-theme-pick]").forEach(function(x){
        var on = x === chip;
        x.className = "pick-chip" + (on ? " on" : "");
        x.setAttribute("aria-pressed", on ? "true" : "false");
      });
      autosave();
    });
  });
  box.querySelectorAll("[data-lang-pick]").forEach(function(chip){
    chip.addEventListener("click", function(){
      addDraft.lang = chip.getAttribute("data-lang-pick");
      box.querySelectorAll("[data-lang-pick]").forEach(function(x){
        var on = x === chip;
        x.className = "pick-chip" + (on ? " on" : "");
        x.setAttribute("aria-pressed", on ? "true" : "false");
      });
      autosave();
    });
  });
  document.getElementById("addChangeType").addEventListener("click", function(){
    addStep = "choose";
    renderAddForm();
    window.scrollTo(0, 0);
  });
  document.getElementById("addAgree").addEventListener("change", function(e){
    addAgreed = e.target.checked;
    refresh();
  });
  document.getElementById("addForm").addEventListener("submit", function(e){
    e.preventDefault();
    var res = refresh();
    if (!res.allOk) return;
    if (!addAgreed){ document.getElementById("addAgree").focus(); return; }
    publishUserPack(res);
  });
  refresh();
}

function publishUserPack(res){
  var btn = document.getElementById("addPublish");
  if (btn){ btn.disabled = true; btn.textContent = t("publishing"); }
  api("/api/packs", {method:"POST", body:JSON.stringify({
      url:addDraft.link.trim(),
      type:addDraft.type === "емодзі" ? "emoji" : "stickers",
      theme:THEME_TO_SERVER[addDraft.theme] || addDraft.theme,
      language:LANG_TO_SERVER[addDraft.lang] || "none",
      name:addDraft.name.trim(),
      desc:addDraft.desc.trim(),
      agree:true
    })})
    .then(function(out){
      /* Назва, кількість, логотип і 3 приклади — справжні, з Telegram */
      var pack = upsertPack(mapPack(out.pack));
      addDraft = emptyAddDraft();
      lsRemove(ADD_DRAFT_KEY);
      addAgreed = false;
      addSavedPackId = pack.id;
      return loadMe().then(function(){ return pack; });
    })
    .then(function(pack){
      renderTop(); renderThemes(); renderBest(); renderAddForm();
      window.scrollTo(0, 0);
      if (ME && ME.stats && ME.stats.ownPacks === 5)
        showToast(tf("newAward", {title:t("awardCreated5")}));
      else
        showToast(tf("packSavedToast", {name:packName(pack)}));
    })
    .catch(function(e){
      var msg = t("serverError");
      if (e.code === "telegram_not_configured") msg = t("serverNoTelegram");
      else if (e.code === "telegram_fetch_failed") msg = t("serverFetchFailed");
      else if (e.code === "rate_limited") msg = t("serverRateLimited");
      else if (e.code === "duplicate")
        msg = tf("checkDupBad", {name:addDraft.name.trim()});
      else if (e.code === "type_mismatch" || e.code === "bad_link")
        msg = tf("checkLinkBad", {kind:addDraft.type === "емодзі" ? "addemoji" : "addstickers"});
      else if (e.code === "banned_content") msg = t("checkCleanBad");
      var errorBox = document.getElementById("addFormError");
      if (errorBox){ errorBox.textContent = msg; errorBox.hidden = false; }
      showToast(msg);
      renderAddForm();
      var box2 = document.getElementById("addFormError");
      if (box2){ box2.textContent = msg; box2.hidden = false; }
    });
}
function savePackTags(pack){
  return api("/api/packs/" + encodeURIComponent(pack.id) + "/tags",
    {method:"POST", body:JSON.stringify({tags:pack.tags})})
    .then(function(res){ pack.tags = res.pack.tags || pack.tags; });
}
function renderAddSuccess(box, pack){
  box.innerHTML =
      '<div class="add-card">'
    +   '<div class="add-success-icon">' + CHECK_OK_ICON + '</div>'
    +   '<h3 class="add-success-title">' + t("addSuccessTitle") + '</h3>'
    +   '<p class="add-success-note">'
    +     escHTML(tf("addSuccessNote", {name:packName(pack)})) + '</p>'
    +   '<div class="pack-list" id="addSavedRow" style="margin-top:18px"></div>'
    +   '<div class="add-field"><span class="add-label">' + t("tagsTitle") + '</span>'
    +     '<div id="addSavedTags"></div>'
    +     '<div class="add-tag-row">'
    +       '<input class="add-input" id="addOwnTag" type="text" maxlength="30" autocomplete="off"'
    +       ' placeholder="' + escHTML(t("addTagPlaceholder")) + '"'
    +       ' aria-label="' + escHTML(t("addTagPlaceholder")) + '">'
    +       '<button class="add-tag-btn" id="addOwnTagBtn" type="button">' + t("addTagBtn") + '</button>'
    +     '</div></div>'
    +   '<div class="success-actions">'
    +     '<button class="publish-btn" id="addOpenSaved" type="button">'
    +       SEND_ICON + t("openMyPack") + '</button>'
    +     '<button class="ghost-wide" id="addAnotherBtn" type="button">'
    +       '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
    +       t("addAnother") + '</button>'
    +   '</div>'
    + '</div>';
  document.getElementById("addSavedRow").appendChild(packRow(pack));
  function paintTags(){
    var holder = document.getElementById("addSavedTags");
    holder.innerHTML = tagChipsHTML(pack.tags || [], true);
    holder.querySelectorAll("[data-tag-index]").forEach(function(btn){
      btn.addEventListener("click", function(){
        var idx = parseInt(btn.getAttribute("data-tag-index"), 10);
        var removed = pack.tags.splice(idx, 1)[0];
        paintTags();
        savePackTags(pack).catch(function(){
          pack.tags.splice(idx, 0, removed);
          showToast(t("saveFailed"));
          paintTags();
        });
      });
    });
  }
  paintTags();
  function addOwnTag(){
    var input = document.getElementById("addOwnTag");
    var tag = input.value.trim().replace(/\s+/g, " ");
    if (tag.length < 2 || hasBannedOrSpam(tag)){ input.focus(); return; }
    var exists = (pack.tags || []).some(function(x){
      return normalizeText(x) === normalizeText(tag);
    });
    if (!exists && (pack.tags || []).length < 24){
      pack.tags.push(tag);
      paintTags();
      savePackTags(pack).catch(function(){
        pack.tags.splice(pack.tags.indexOf(tag), 1);
        showToast(t("saveFailed"));
        paintTags();
      });
    }
    input.value = "";
    input.focus();
  }
  document.getElementById("addOwnTagBtn").addEventListener("click", addOwnTag);
  document.getElementById("addOwnTag").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); addOwnTag(); }
  });
  document.getElementById("addOpenSaved").addEventListener("click", function(){
    openPack(pack);
  });
  document.getElementById("addAnotherBtn").addEventListener("click", function(){
    addSavedPackId = null;
    addStep = "choose";
    renderAddForm();
    window.scrollTo(0, 0);
  });
}
function showAdd(){
  if (!addSavedPackId) addStep = "choose";
  closeZoom();
  homeView.hidden = true;
  packPage.hidden = true;
  catalogPage.hidden = true;
  searchPage.hidden = true;
  profilePage.hidden = true;
  renderAddForm();
  addPage.hidden = false;
  setActiveTab("add");
  window.scrollTo(0, 0);
}
function openHome(){
  if (!location.hash){ showHome(); window.scrollTo({top:0, behavior:"smooth"}); return; }
  navigate("");
}
function openAdd(){
  if (location.hash === "#add") { showAdd(); return; }
  navigate("#add");
}
/* ---------- Акаунт: ім'я, мова, нагороди, інформація про твої стікерпаки ---------- */
var CHECK_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
var AWARD_ICONS = {
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  sparkles: '<path d="M11 3.5 12.6 8.9 18 10.5 12.6 12.1 11 17.5 9.4 12.1 4 10.5 9.4 8.9Z"/><path d="M18.6 15.8l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7Z"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M7 5.5H4.2a2.8 2.8 0 0 0 3 4.4M17 5.5h2.8a2.8 2.8 0 0 1-3 4.4"/><path d="M12 14v3M8.5 20.5h7M10 17h4l.6 3.5H9.4Z"/>',
  star: '<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.5l-5.1 2.7 1-5.6-4.1-4 5.7-.8Z"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.8-3 2.9-4.5 5.5-4.5s4.7 1.5 5.5 4.5"/><path d="M15.5 5.2a3.2 3.2 0 0 1 0 5.9M17.8 15.3c1.6.6 2.6 2 3 4.2"/>',
  medal: '<circle cx="12" cy="9" r="5.5"/><path d="M12 6.2l.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3Z"/><path d="M8.8 13.8 7 20l5-2.4L17 20l-1.8-6.2"/>',
  /* Перехід за посиланням у Telegram — паперовий літачок */
  send: '<path d="M21 3.5 10.8 13.7"/><path d="M21 3.5 14.2 20.5l-3.4-6.8L4 10.3Z"/>',
  /* Кілька паків — стопка шарів */
  layers: '<path d="m12 3.5 8.5 4.2L12 11.9 3.5 7.7Z"/><path d="m4.3 12.2 7.7 3.8 7.7-3.8"/><path d="m4.3 16.4 7.7 3.8 7.7-3.8"/>'
};
function ownPacks(){ return PACKS.filter(function(p){ return p.mine; }); }
/* Статус під імʼям в акаунті — автоматично за кількістю власних стікерпаків:
   немає паків — «Користувач», 1 і більше — «Творець стікерпаків»,
   більше 5 — «Майстер стікерпаків» */
function accountStatus(ownCount){
  if (ownCount > 5) return t("masterStatus");
  if (ownCount >= 1) return t("creator");
  return t("userStatus");
}
function awardsData(){
  /* Усі лічильники нагород — справжні, з сервера:
     відкриті паки, власні паки, отримані оцінки й переходи в Telegram */
  var s = (ME && ME.stats) || {};
  var opened = s.opened || 0;
  var own = s.ownPacks != null ? s.ownPacks : ownPacks().length;
  var ratings = s.ratingsReceived || 0;
  var fiveStarRatings = s.fiveStarsReceived || 0;
  var viewers = s.telegramClicks || 0;
  return [
    { icon:"eye", title:t("awardOpened5"), progress:Math.min(opened,5), target:5,
      note:tf("awardOpened5Note",{n:opened}) },
    { icon:"sparkles", title:t("awardCreated"), progress:Math.min(own,1), target:1,
      note:own ? t("awardCreatedNote") : t("awardCreatedLockedNote") },
    { icon:"trophy", title:t("awardOpened10"), progress:Math.min(opened,10), target:10,
      note:tf("awardOpened10Note",{n:opened}) },
    { icon:"star", title:t("awardRated"), progress:Math.min(ratings,1), target:1,
      note:ratings ? t("awardRatedDoneNote") : t("awardRatedNote") },
    { icon:"users", title:t("awardRated10"), progress:Math.min(ratings,10), target:10,
      note:tf("awardRated10Note",{n:ratings}) },
    { icon:"medal", title:t("awardFiveStar10"), progress:Math.min(fiveStarRatings,10), target:10,
      note:tf("awardFiveStar10Note",{n:fiveStarRatings}) },
    { icon:"send", title:t("awardViewers100"), progress:Math.min(viewers,100), target:100,
      note:tf("awardViewers100Note",{n:viewers}) },
    { icon:"layers", title:t("awardCreated5"), progress:Math.min(own,5), target:5,
      note:tf("awardCreated5Note",{n:own}) }
  ];
}
/* Нагороди: сітка 2 в ряд, перші 4 (2 ряди по 2) видно завжди,
   решта розгортається кнопкою «Дивитись ще»;
   стан тримається між перемальовуваннями (мова, імʼя) */
var awardsExpanded = false;
var AWARDS_VISIBLE = 4;
function renderProfile(){
  var box = document.getElementById("profileContent");
  if (!box) return;
  var name = accountName();
  var initial = (Array.from(name)[0] || "?").toUpperCase();
  var awards = awardsData();
  var earnedCount = awards.filter(function(a){ return a.progress >= a.target; }).length;
  var own = ownPacks();
  var totalStickers = own.reduce(function(sum,p){ return sum + p.count; }, 0);
  var totalReviews = own.reduce(function(sum,p){ return sum + ratingOf(p).votes; }, 0);

  function langOpt(lang, code, label, note){
    var on = currentLang === lang;
    return '<button class="lang-opt' + (on ? ' on' : '') + '" type="button" data-lang="' + lang + '"'
      + ' aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span class="lang-code">' + code + '</span>'
      + '<span class="lang-text"><span class="lang-name">' + label + '</span>'
      + '<span class="lang-note">' + note + '</span></span>'
      + '<span class="lang-check">' + CHECK_ICON + '</span></button>';
  }
  var awardsHTML = awards.map(function(a, i){
    var earned = a.progress >= a.target;
    var pct = Math.round(a.progress / a.target * 100);
    var extra = i >= AWARDS_VISIBLE;
    return '<div class="award' + (earned ? ' earned' : '') + (extra ? ' award-extra' : '') + '"'
      + (earned ? ' data-award="' + i + '" role="button" tabindex="0"' : '')
      + (extra && !awardsExpanded ? ' hidden' : '') + '>'
      + '<span class="award-icon"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'
      + AWARD_ICONS[a.icon] + '</svg></span>'
      + (earned ? '<span class="award-badge">' + CHECK_ICON + '</span>' : '')
      + '<h3 class="award-title">' + a.title + '</h3>'
      + '<p class="award-note">' + a.note + '</p>'
      + '<div class="award-progress" role="progressbar" aria-valuemin="0" aria-valuemax="' + a.target
      + '" aria-valuenow="' + a.progress + '" aria-label="' + escHTML(a.title) + '">'
      + '<i style="width:' + pct + '%"></i></div>'
      + '<div class="award-status"><span class="state">' + (earned ? t("earned") : t("notYet")) + '</span>'
      + '<span class="count">' + a.progress + ' / ' + a.target + '</span></div></div>';
  }).join("");

  box.innerHTML =
      '<div class="account-card">'
    +   '<span class="avatar" aria-hidden="true">' + escHTML(initial) + '</span>'
    +   '<div class="account-main">'
    +     '<div class="account-name-row">'
    +       '<h3 class="account-name">' + escHTML(name) + '</h3>'
    +       '<button class="edit-name-btn" id="editNameBtn" type="button"'
    +       ' aria-label="' + escHTML(t("editName")) + '" title="' + escHTML(t("editName")) + '"'
    +       ' aria-controls="nameForm" aria-expanded="false">'
    +       '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'
    +       '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'
    +       '</svg></button>'
    +     '</div>'
    +     '<p class="account-sub">' + accountStatus(own.length) + '</p>'
    +   '</div>'
    +   '<form class="name-form" id="nameForm" hidden>'
    +     '<input id="nameInput" type="text" maxlength="30" autocomplete="off"'
    +     ' value="' + escHTML(name) + '" aria-label="' + escHTML(t("yourName")) + '"'
    +     ' placeholder="' + escHTML(t("yourName")) + '">'
    +     '<button class="name-save" type="submit">' + t("save") + '</button>'
    +   '</form>'
    + '</div>'
    + '<div class="profile-section"><div class="sec-head">'
    +   '<h2><span class="bar"></span>' + t("language") + '</h2>'
    +   '<span class="sec-note">' + t("languageNote") + '</span></div>'
    +   '<div class="lang-opts" role="group" aria-label="' + escHTML(t("language")) + '">'
    +     langOpt("uk", "UA", "Українська", t("defaultBadge"))
    +     langOpt("en", "EN", "English", "")
    +   '</div></div>'
    + '<div class="profile-section"><div class="sec-head">'
    +   '<h2><span class="bar"></span>' + t("awards") + '</h2>'
    +   '<span class="sec-note">' + earnedCount + ' / ' + awards.length + '</span></div>'
    +   '<div class="awards-grid" id="awardsGrid">' + awardsHTML + '</div>'
    +   (awards.length > AWARDS_VISIBLE
        ? '<button class="awards-toggle" id="awardsToggle" type="button" aria-controls="awardsGrid"'
          + ' aria-expanded="' + (awardsExpanded ? 'true' : 'false') + '">'
          + '<span>' + (awardsExpanded ? t("showLessAwards") : t("showMoreAwards")) + '</span>'
          + '<span class="more-count"' + (awardsExpanded ? ' hidden' : '') + '>+'
          + (awards.length - AWARDS_VISIBLE) + '</span>'
          + '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 9.5 6.5 6.5 6.5-6.5"/></svg>'
          + '</button>'
        : '')
    + '</div>'
    + '<div class="profile-section"><div class="sec-head">'
    +   '<h2><span class="bar"></span>' + t("myPacks") + '</h2></div>'
    +   '<div class="my-stats">'
    +     '<div class="my-stat"><b>' + own.length + '</b><span>' + t("statPacks") + '</span></div>'
    +     '<div class="my-stat"><b>' + totalStickers + '</b><span>' + t("statStickers") + '</span></div>'
    +     '<div class="my-stat"><b>' + totalReviews + '</b><span>' + t("statReviews") + '</span></div>'
    +   '</div>'
    +   '<div class="pack-list" id="myPacksList" style="margin-top:0"></div>'
    + '</div>';

  /* Редагування імені — тільки після натискання на олівець біля імені:
     форма зʼявляється, повторне натискання або Esc її ховає без змін,
     після збереження знову звичайний текст з олівцем */
  var nameForm = document.getElementById("nameForm");
  var editNameBtn = document.getElementById("editNameBtn");
  function setNameEditing(on){
    nameForm.hidden = !on;
    editNameBtn.setAttribute("aria-expanded", on ? "true" : "false");
    var input = document.getElementById("nameInput");
    if (on){ input.focus(); input.select(); }
    else input.value = accountName();
  }
  editNameBtn.addEventListener("click", function(){ setNameEditing(nameForm.hidden); });
  document.getElementById("nameInput").addEventListener("keydown", function(e){
    if (e.key === "Escape"){ setNameEditing(false); editNameBtn.focus({preventScroll:true}); }
  });
  nameForm.addEventListener("submit", function(e){
    e.preventDefault();
    var input = document.getElementById("nameInput");
    var value = input.value.trim().slice(0, 30);
    if (!value){ input.focus(); input.select(); return; }
    lsSet(NAME_KEY, value);
    api("/api/me", {method:"POST", body:JSON.stringify({name:value})})
      .then(function(me){ ME = me; })
      .catch(function(){ showToast(t("saveFailed")); })
      .then(function(){
        renderProfile();
        showToast(t("nameSaved"));
        var pencil2 = document.getElementById("editNameBtn");
        if (pencil2) pencil2.focus({preventScroll:true});
      });
    return;
    var pencil = document.getElementById("editNameBtn");
    if (pencil) pencil.focus({preventScroll:true});
  });
  var awardsToggle = document.getElementById("awardsToggle");
  if (awardsToggle){
    awardsToggle.addEventListener("click", function(){
      awardsExpanded = !awardsExpanded;
      box.querySelectorAll(".award-extra").forEach(function(card){
        card.hidden = !awardsExpanded;
      });
      awardsToggle.setAttribute("aria-expanded", awardsExpanded ? "true" : "false");
      awardsToggle.querySelector("span").textContent =
        awardsExpanded ? t("showLessAwards") : t("showMoreAwards");
      var moreCount = awardsToggle.querySelector(".more-count");
      if (moreCount) moreCount.hidden = awardsExpanded;
    });
  }
  box.querySelectorAll(".lang-opt").forEach(function(b){
    b.addEventListener("click", function(){
      var lang = b.getAttribute("data-lang");
      if (lang !== currentLang) applyLanguage(lang, true);
    });
  });
  var list = document.getElementById("myPacksList");
  own.forEach(function(p){
    var r = ratingOf(p);
    var row = el('<button class="pack-row" type="button">' + logoHTML(p)
      + '<span class="pack-main"><span class="pack-name">' + escHTML(shortPackName(p)) + '</span>'
      + (packDesc(p) ? '<div class="pack-sub">' + escHTML(packDesc(p)) + '</div>' : '')
      + badgesHTML(p)
      + '<div class="badges"><span class="pack-rating">'
      + '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9Z"/></svg>'
      + (r.votes
          ? r.average.toFixed(1)
            + '<span class="reviews">· ' + r.votes + ' ' + reviewsWord(r.votes) + '</span>'
          : escHTML(t("noRatings")))
      + '</span>'
      + '<span class="badge type">' + t("infoAuthor") + ': ' + escHTML(accountName()) + '</span>'
      + '</div></span>' + CHEVRON + '</button>');
    row.addEventListener("click", function(){ openPack(p); });
    list.appendChild(row);
  });
}

/* Застосувати мову до всього інтерфейсу: статичні тексти, головна,
   пошук, каталог, сторінка пака й акаунт перемальовуються новою мовою */
function applyLanguage(lang, save){
  currentLang = lang === "en" ? "en" : "uk";
  if (save){
    lsSet(LANG_KEY, currentLang);
    api("/api/me", {method:"POST", body:JSON.stringify({lang:currentLang})})
      .then(function(me){ ME = me; }).catch(function(){});
  }
  document.documentElement.lang = currentLang;
  document.querySelectorAll("[data-i18n]").forEach(function(node){
    node.textContent = t(node.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(function(node){
    node.setAttribute("aria-label", t(node.getAttribute("data-i18n-aria")));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(function(node){
    node.setAttribute("placeholder", t(node.getAttribute("data-i18n-placeholder")));
  });
  var badge = document.getElementById("profileLangBadge");
  if (badge) badge.textContent = currentLang === "en" ? "EN" : "UA";
  renderTop();
  renderThemes();
  renderBest();
  if (!searchPage.hidden) renderSearch();
  if (!catalogPage.hidden && currentCatalogTheme){
    var cy = window.scrollY;
    showCatalog(currentCatalogTheme);
    window.scrollTo(0, cy);
  }
  if (!packPage.hidden && currentPack){
    var py = window.scrollY;
    showPack(currentPack);
    window.scrollTo(0, py);
    updateCtaMorph();
  }
  if (!profilePage.hidden){
    renderProfile();
    var on = document.querySelector(".lang-opt.on");
    if (on && save) on.focus({preventScroll:true});
  }
  if (!addPage.hidden) renderAddForm();
}

function showProfile(){
  loadMe().then(function(){ if (!profilePage.hidden) renderProfile(); });
  closeZoom();
  homeView.hidden = true;
  packPage.hidden = true;
  catalogPage.hidden = true;
  searchPage.hidden = true;
  addPage.hidden = true;
  renderProfile();
  profilePage.hidden = false;
  setActiveTab("profile");
  window.scrollTo(0, 0);
}
function openProfile(){
  if (location.hash === "#profile") { showProfile(); return; }
  navigate("#profile");
}
/* Рандом: випадковий пак із видимих цією мовою; якщо зараз відкритий
   пак — не той самий. Паків немає або він єдиний — чесний тост,
   а не падіння чи той самий пак по колу */
function openRandom(btn){
  var m = location.hash.match(/^#pack\/(.+)$/);
  var visible = visiblePacks();
  var pool = visible.filter(function(p){
    return !m || p.id !== m[1];
  });
  if (!pool.length){
    showToast(visible.length ? t("randomOnlyOne") : t("randomEmpty"));
    return;
  }
  var p = pool[Math.floor(Math.random() * pool.length)];
  setActiveTab("random");
  if (btn){
    btn.classList.remove("spin");
    void btn.offsetWidth;
    btn.classList.add("spin");
  }
  openPack(p);
}
navBtns.forEach(function(b){
  b.addEventListener("click", function(){
    var tab = b.getAttribute("data-tab");
    if (tab === "home") openHome();
    else if (tab === "search") openSearch();
    else if (tab === "random") openRandom(b);
    else if (tab === "add") openAdd();
    else if (tab === "profile") openProfile();
  });
});
/* Кнопка «Додати свої стікери» під каталогом — той самий перехід, що й «+» у меню */
document.getElementById("addOwnBtn").addEventListener("click", openAdd);
document.getElementById("addBack").addEventListener("click", goBack);
document.getElementById("profileBack").addEventListener("click", goBack);

/* Навігація через хеші (#search, #add, #profile, #catalog/<тема>, #pack/<id>): працює і кнопка
   «Назад», і жест/кнопка назад у браузері; з пака, відкритого з пошуку чи
   каталогу теми, назад — відповідно у пошук чи каталог, звідти на головну */
/* Власний стек навігації поверх хешів: «Назад» у застосунку й кнопка
   назад у браузері йдуть одним і тим самим шляхом, без петель */
var navStack = [location.hash || ""];
function navigate(hash){
  if (location.hash === hash){ route(); return; }
  navStack.push(hash);
  location.hash = hash;
}
function openSearch(){
  focusSearchOnShow = true;
  if (location.hash === "#search") { showSearch(); return; }
  navigate("#search");
}
function openCatalog(theme){
  var hash = "#catalog/" + theme.id;
  if (location.hash === hash) { showCatalog(theme); return; }
  navigate(hash);
}
function openPack(p){
  var hash = "#pack/" + p.id;
  if (location.hash === hash) { showPack(p); return; }
  navigate(hash);
}
function goBack(){
  if (navStack.length > 1){
    navStack.pop();
    location.hash = navStack[navStack.length - 1];
  } else if (location.hash){
    navStack = [""];
    location.hash = "";
  } else showHome();
}
function route(){
  closeReport();
  if (location.hash === "#search"){ showSearch(); return; }
  if (location.hash === "#add"){ showAdd(); return; }
  if (location.hash === "#profile"){ showProfile(); return; }
  var c = location.hash.match(/^#catalog\/(.+)$/);
  if (c){
    var theme = THEMES.filter(function(t){ return t.id === c[1]; })[0];
    if (theme && theme.id !== "none"){ showCatalog(theme); return; }
  }
  var m = location.hash.match(/^#pack\/(.+)$/);
  if (m){
    var p = PACKS.filter(function(x){ return x.id === m[1]; })[0];
    if (p){ showPack(p); return; }
  }
  showHome();
}
window.addEventListener("hashchange", function(){
  var h = location.hash || "";
  if (navStack[navStack.length - 1] === h){
    /* перехід уже записано через navigate()/goBack() */
  } else if (navStack.length > 1 && navStack[navStack.length - 2] === h){
    navStack.pop(); /* кнопка назад у браузері */
  } else {
    navStack.push(h); /* кнопка вперед або ручна зміна хеша */
  }
  route();
});

/* ---------- Збільшений стікер ---------- */
function openZoom(p, item){
  var word = p.type === "емодзі" ? t("emojiOne") : t("sticker");
  zoomCard.innerHTML =
      '<button class="zoom-x" type="button" aria-label="' + escHTML(t("close")) + '">' + CLOSE_ICON + '</button>'
    + '<div class="zoom-art"' + (item.img ? '' : ' style="' + gradCSS(p.grad) + '"') + '>'
    + (item.img
        ? '<img src="' + item.img + '" alt="' + escHTML(tf("tileAlt",{word:word, n:item.n, name:packName(p)})) + '">'
        : '<span class="tile-icon">' + iconSVG(item.icon) + '</span>')
    + '</div>'
    + (item.emojis && item.emojis.length
        ? '<div class="zoom-emoji">' + t("emojiOfSticker")
          + item.emojis.map(function(e){ return '<span class="big-emoji">' + e + '</span>'; }).join("")
          + '</div>'
        : '')
    + '<button class="zoom-close-btn" type="button">' + t("close") + '</button>';
  zoomCard.querySelector(".zoom-x").addEventListener("click", closeZoom);
  zoomCard.querySelector(".zoom-close-btn").addEventListener("click", closeZoom);
  overlay.classList.add("open");
  document.body.style.overflow = "hidden";
}
function closeZoom(){
  overlay.classList.remove("open");
  document.body.style.overflow = "";
}
overlay.addEventListener("click", function(e){ if (e.target === overlay) closeZoom(); });

/* ---------- Вікно «Порушення авторських прав» (кнопка тільки на сторінках паків) ---------- */
function openReport(){
  reportOverlay.classList.add("open");
  document.body.style.overflow = "hidden";
}
function closeReport(){
  reportOverlay.classList.remove("open");
  if (!overlay.classList.contains("open")) document.body.style.overflow = "";
}
document.getElementById("reportCloseX").addEventListener("click", closeReport);
document.getElementById("reportCloseBtn").addEventListener("click", closeReport);
reportOverlay.addEventListener("click", function(e){ if (e.target === reportOverlay) closeReport(); });

document.addEventListener("keydown", function(e){
  if (e.key !== "Escape") return;
  if (reportOverlay.classList.contains("open")) closeReport();
  else if (overlay.classList.contains("open")) closeZoom();
  else if (!packPage.hidden || !searchPage.hidden || !catalogPage.hidden || !addPage.hidden || !profilePage.hidden) goBack();
});

applyLanguage(currentLang, false);
loadData().then(function(){
  applyLanguage(currentLang, false);
  route();
});

/* Грамота за отриману нагороду: фото з імʼям акаунта, можна завантажити */
function wrapText(ctx, text, x, y, maxWidth, lineHeight){
  var words = String(text).split(" "), line = "", yy = y;
  for (var i = 0; i < words.length; i++){
    var test = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(test).width > maxWidth && line){
      ctx.fillText(line, x, yy); line = words[i]; yy += lineHeight;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
  return yy;
}
function makeCertificate(award){
  var c = document.createElement("canvas"); c.width = 1080; c.height = 1350;
  var x = c.getContext("2d");
  var g = x.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, "#2a1656"); g.addColorStop(.55, "#4c1d95"); g.addColorStop(1, "#9d174d");
  x.fillStyle = g; x.fillRect(0, 0, 1080, 1350);
  x.strokeStyle = "#f5b942"; x.lineWidth = 10; x.strokeRect(46, 46, 988, 1258);
  x.strokeStyle = "rgba(245,185,66,.45)"; x.lineWidth = 3; x.strokeRect(74, 74, 932, 1202);
  x.textAlign = "center"; x.fillStyle = "#f5b942";
  x.font = "800 44px system-ui, sans-serif";
  x.fillText("STICKERS MARKET", 540, 190);
  /* медаль */
  var mg = x.createRadialGradient(490, 320, 20, 540, 380, 130);
  mg.addColorStop(0, "#fde68a"); mg.addColorStop(1, "#d97706");
  x.fillStyle = mg; x.beginPath(); x.arc(540, 385, 118, 0, Math.PI * 2); x.fill();
  x.strokeStyle = "#fff7ed"; x.lineWidth = 6; x.stroke();
  x.fillStyle = "#fff7ed"; x.font = "120px system-ui, sans-serif";
  x.fillText("★", 540, 428);
  x.fillStyle = "#ffffff"; x.font = "800 64px system-ui, sans-serif";
  x.fillText(currentLang === "en" ? "CERTIFICATE" : "ГРАМОТА", 540, 620);
  x.fillStyle = "#e9d5ff"; x.font = "600 36px system-ui, sans-serif";
  x.fillText(currentLang === "en" ? "Awarded to" : "Нагороджується", 540, 700);
  x.fillStyle = "#ffffff"; x.font = "800 76px system-ui, sans-serif";
  wrapText(x, accountName(), 540, 800, 880, 88);
  x.fillStyle = "#f5b942"; x.font = "800 54px system-ui, sans-serif";
  wrapText(x, "«" + award.title + "»", 540, 960, 880, 66);
  x.fillStyle = "#e9d5ff"; x.font = "600 34px system-ui, sans-serif";
  wrapText(x, award.note, 540, 1075, 840, 44);
  var d = new Date();
  var date = d.toLocaleDateString(currentLang === "en" ? "en-GB" : "uk-UA");
  x.fillStyle = "#c4b5fd"; x.font = "600 32px system-ui, sans-serif";
  x.fillText(date + " · stickers-market.onrender.com", 540, 1215);
  return c.toDataURL("image/png");
}
function openCertificate(award){
  var url = makeCertificate(award);
  document.getElementById("certImg").src = url;
  var dl = document.getElementById("certDownload");
  dl.href = url;
  dl.download = "gramota-" + award.title.replace(/[^\p{L}\p{N}]+/gu, "-") + ".png";
  document.getElementById("certOverlay").classList.add("open");
}
function closeCertificate(){
  document.getElementById("certOverlay").classList.remove("open");
}
document.addEventListener("click", function(e){
  var card = e.target.closest ? e.target.closest("[data-award]") : null;
  if (card){
    var a = awardsData()[Number(card.getAttribute("data-award"))];
    if (a && a.progress >= a.target) openCertificate(a);
  }
  if (e.target.id === "certOverlay" || e.target.id === "certCloseBtn"
      || (e.target.closest && e.target.closest("#certCloseX"))) closeCertificate();
});

/* Логотип із фоном (непрозорий) заповнює рамку повністю,
   прозорий лишається цілим із відступами */
document.addEventListener("load", function(e){
  var img = e.target;
  if (!img || img.tagName !== "IMG") return;
  if (!img.closest || !(img.closest(".pack-logo") || img.classList.contains("top-logo"))) return;
  try {
    var c = document.createElement("canvas"); c.width = c.height = 8;
    var x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, 8, 8);
    var d = x.getImageData(0, 0, 8, 8).data;
    var corners = [3, 7 * 4 + 3, 7 * 8 * 4 + 3, (7 * 8 + 7) * 4 + 3];
    var opaque = corners.every(function(i){ return d[i] > 250; });
    if (opaque) img.classList.add("fill");
  } catch (err) {}
}, true);
