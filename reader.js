"use strict";
const byId = id => document.getElementById(id);
const tabs = {feed:"タイムライン", tips:"TIPS", library:"保存", memos:"メモ", todos:"TODO", news:"ニュース", me:"マイページ"};
let selected = "feed";
let snapshot = {news: [], personas: []};
let events = [];
let syncFolder = null;
let writes = Promise.resolve();
let onFeedbackSaved = () => {};
const deckIndex = {feed: 0, tips: 0, news: 0, library: 0};

const db = new Promise((resolve, reject) => {
  const request = indexedDB.open("nexus-mobile-reader", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("reader");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function store(key, value) {
  const database = await db;
  const writing = value !== undefined;
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("reader", writing ? "readwrite" : "readonly");
    const items = transaction.objectStore("reader");
    const request = writing ? items.put(value, key) : items.get(key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function element(tag, text, parent, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null && text !== "") node.textContent = text;
  if (className) node.className = className;
  if (parent) parent.append(node);
  return node;
}

function feedbackRows() {
  return Array.isArray(snapshot.feedback) ? snapshot.feedback : [];
}

function localFlag(doc, author, kind) {
  return events.findLast(row => row.doc === doc && row.author === author && row.kind === kind);
}

function stateFor(doc, author, kind) {
  const local = localFlag(doc, author, kind);
  if (local) return Boolean(local.active);
  return Boolean(feedbackRows().find(row => row.doc === doc && row.author === author)?.flags?.includes(kind));
}


function eventFor(doc, author, kind, active, note) {
  writes = writes.then(() => recordEvent(doc, author, kind, active, note));
  return writes;
}

async function recordEvent(doc, author, kind, active, note) {
  if (events.length >= 500) {
    byId("status").textContent = "評価500件を書き出し、PCで取り込んでください。";
    return;
  }
  const next = [...events, {id: crypto.randomUUID(), doc, author, kind, active, ...(note === undefined ? {} : {note})}];
  try {
    await store("events", next);
    events = next;
    render();
    onFeedbackSaved();
  } catch {
    byId("status").textContent = "操作を端末に保存できませんでした。";
  }
}

function currentRows() {
  const saved = savedKeys();
  if (selected === "tips") return snapshot.news.filter(row => row.tip);
  if (selected === "news") return snapshot.news;
  if (selected === "library") return snapshot.news.filter(row => saved.has(row.id + "\tarticle"));
  return snapshot.news;
}

function savedKeys() {
  const saved = new Set(feedbackRows().filter(row => row.flags?.includes("save")).map(row => row.doc + "\t" + row.author));
  for (const row of events) {
    if (row.kind !== "save") continue;
    const key = row.doc + "\t" + row.author;
    if (row.active) saved.add(key); else saved.delete(key);
  }
  return saved;
}

function normalizeDeckIndex(rows) {
  if (selected === "me") return 0;
  if (!rows.length) {
    deckIndex[selected] = 0;
    return 0;
  }
  const current = deckIndex[selected] || 0;
  deckIndex[selected] = ((current % rows.length) + rows.length) % rows.length;
  return deckIndex[selected];
}

function shiftDeck(delta) {
  const rows = currentRows();
  if (rows.length < 2) return;
  deckIndex[selected] = (normalizeDeckIndex(rows) + delta + rows.length) % rows.length;
  render();
}

function labelForRow(row) {
  if (selected === "tips") return "TIPS";
  if (selected === "library") return "保存済み";
  if (row.personas?.length) return "Timeline";
  return "News";
}

function rowText(row) {
  if (selected === "tips" && row.tip) return row.tip;
  return row.text || row.tip || "";
}

function renderArticleCard(row, index, total) {
  const shell = element("section", "", null, "swipe-shell");
  const topline = element("div", "", shell, "slot-topline");
  element("span", `${index + 1} / ${total}`, topline);
  element("span", selected === "feed" ? "左右スワイプ" : tabs[selected], topline);

  const stack = element("div", "", shell, "slot-stack");
  const card = element("article", "", stack, "swipe-card current");
  card.dataset.doc = row.id;
  const head = element("div", "", card, "card-head");
  const headMain = element("div", "", head, "card-head-main");
  element("span", labelForRow(row), headMain, "card-kicker");
  element("h2", row.title, headMain, "card-title");
  const saved = stateFor(row.id, "article", "save");
  const saveButton = element("button", "", head, "bookmark-button" + (saved ? " is-saved" : ""));
  saveButton.type = "button";
  saveButton.setAttribute("aria-label", saved ? "保存済み" : "保存");
  saveButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"></path></svg>';
  saveButton.onclick = () => eventFor(row.id, "article", "save", !saved);
  const meta = element("div", "", card, "card-meta");
  element("span", row.date || "日付未設定", meta);
  if (row.source) element("span", row.source, meta);
  const text = element("p", rowText(row), card, "card-text");
  if (!text.textContent) text.textContent = "本文の要約がありません。";

  if ((selected === "feed" || selected === "library") && Array.isArray(row.personas) && row.personas.length) {
    element("div", "", card, "card-divider");
    const personaList = element("div", "", card, "persona-list");
    for (const persona of row.personas.slice(0, 3)) {
      const bubble = element("section", "", personaList, "persona-bubble");
      const head = element("div", "", bubble, "persona-head");
      element("span", persona.name || persona.id, head, "persona-name");
      element("span", "仮想ユーザー", head);
      if (persona.reply_to) element("p", `${persona.reply_to.name} への返信`, bubble);
      if (persona.quote_of) {
        const quote = element("blockquote", "", bubble);
        quote.textContent = `${persona.quote_of.name} · ${persona.quote_of.text}`;
      }
      element("p", persona.text || "", bubble);
    }
  }

  element("p", "右上のしおりで保存、左右スワイプで次のカードへ進みます。", card, "card-bottom-note");

  const controls = element("div", "", shell, "swipe-controls");
  const prev = element("button", "← 前へ", controls, "nav-button");
  prev.onclick = () => shiftDeck(-1);
  const next = element("button", "次へ →", controls, "nav-button");
  next.onclick = () => shiftDeck(1);

  const rows = currentRows();
  if (rows.length > 1) {
    const preview = rows[(index + 1) % rows.length];
    const peek = element("aside", "", stack, "swipe-card peek");
    element("div", "NEXT", peek, "peek-label");
    element("h3", preview.title, peek, "mini-card-title");
    element("p", rowText(preview), peek, "mini-card-text");
  }
  attachSwipe(card);
  return shell;
}

function attachSwipe(card) {
  let startX = 0;
  let currentX = 0;
  let dragging = false;

  const point = event => event.touches ? event.touches[0] : event;
  const move = event => {
    if (!dragging) return;
    const p = point(event);
    currentX = p.clientX - startX;
    card.style.transform = `translateX(${currentX}px) rotate(${currentX / 18}deg)`;
    card.style.opacity = String(Math.max(.58, 1 - Math.abs(currentX) / 260));
    if (event.cancelable && Math.abs(currentX) > 12) event.preventDefault();
  };
  const cleanupPointer = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    cleanupPointer();
    card.classList.remove("dragging");
    const threshold = Math.min(110, Math.max(56, card.clientWidth * 0.18));
    if (Math.abs(currentX) >= threshold) {
      const direction = currentX > 0 ? -1 : 1;
      card.style.transition = "transform .22s ease, opacity .22s ease";
      card.style.transform = `translateX(${currentX > 0 ? card.clientWidth * 1.1 : -card.clientWidth * 1.1}px) rotate(${currentX > 0 ? 16 : -16}deg)`;
      card.style.opacity = "0";
      setTimeout(() => {
        card.style.transition = "";
        card.style.transform = "";
        card.style.opacity = "";
        shiftDeck(direction);
      }, 210);
      return;
    }
    card.style.transition = "transform .18s ease, opacity .18s ease";
    card.style.transform = "";
    card.style.opacity = "";
    setTimeout(() => { card.style.transition = ""; }, 200);
  };
  const start = event => {
    if (event.target.closest("button,textarea,input,summary,a")) return;
    const p = point(event);
    startX = p.clientX;
    currentX = 0;
    dragging = true;
    card.classList.add("dragging");
    if (event.type === "pointerdown") {
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    }
  };

  card.addEventListener("touchstart", start, {passive: true});
  card.addEventListener("touchmove", move, {passive: false});
  card.addEventListener("touchend", end, {passive: true});
  card.addEventListener("touchcancel", end, {passive: true});
  card.addEventListener("pointerdown", start);
}

function renderMePage(content) {
  if (snapshot.personas.length) {
    for (const persona of snapshot.personas) {
      const profile = element("article", "", content, "persona-card");
      element("h2", persona.name, profile);
      element("p", persona.profile || "プロフィール未設定", profile);
      if (Array.isArray(persona.growth) && persona.growth.length) {
        const growthWrap = element("div", "", profile);
        for (const row of persona.growth.slice(0, 5)) {
          element("p", `記憶統合 ${row.created}`, growthWrap, "deck-subtitle");
        }
      }
    }
  } else {
    element("section", "", content, "empty-state").textContent = "仮想ユーザーの情報はまだありません。";
  }

  const panel = element("section", "", content, "info-panel");
  element("h2", "同期状況", panel, "deck-title");
  element("p", `未確認の操作 ${events.length} 件。PCの受領確認まで自動で保持します。`, panel, "deck-subtitle");

}

// Organizer: independent memos/TODO, not comments on articles. Offline operations
// are journaled before displaying success; one batch at a time is sent to Drive.
function organizerRows(entity) {
  const key=entity==='memo'?'memos':'tasks';
  const map=new Map((snapshot.organizer?.[key]||[]).map(row=>[row.id,{...row}]));
  for(const e of events){if(e.kind!=='organizer'||e.entity!==entity)continue;const d=e.data, old=map.get(d.id);
    if(d.action==='delete'){map.delete(d.id);continue;}
    if(d.action==='complete'){if(old){const completed=new Set(old.completed||[]);if(d.active)completed.add(d.occurrence);else completed.delete(d.occurrence);map.set(d.id,{...old,completed:[...completed]});}continue;}
    const row={...old,...d,revision:'op:'+e.id,modified:e.modified||''};
    if(entity==='todo')row.completed=old&&old.repeat===row.repeat?old.completed:[];
    delete row.action;map.set(row.id,row);
  }return [...map.values()];
}
function saveMobileOrganizer(entity,fields){
  // The dialog retains its starting revision. A concurrent remote edit becomes a conflict copy on PC.
  const data={...fields};if(data.action==='create')data.id=entity+'-'+crypto.randomUUID().replaceAll('-','');
  const operation={id:crypto.randomUUID(),kind:'organizer',entity,data,modified:new Date().toISOString()};
  if(new TextEncoder().encode(JSON.stringify(operation)).length>2090000)return Promise.reject(Error("入力データが大きすぎます。"));
  const pending=writes.catch(()=>{}).then(async()=>{if(events.length>=500)throw Error('同期待ちが500件あります。PCと同期してから保存してください。');const next=[...events,operation];await store('events',next);events=next;render();onFeedbackSaved();return true;});
  writes=pending.catch(()=>{});return pending;
}
function assistantItems(){
  const items=snapshot.organizer?.assistant?.items;if(!Array.isArray(items))return [];
  // Changes awaiting PC interpretation invalidate the previously exported result.
  const changed=new Set(events.filter(e=>e.kind==='organizer'&&['create','save','delete'].includes(e.data?.action)).map(e=>e.data.id));
  const completed=new Set(organizerRows('todo').filter(t=>t.repeat==='once'&&t.completed?.includes('once')).map(t=>t.id));
  const out=[];for(const item of items){if(!item||String(item.source_id).startsWith("todo-")||changed.has(item.source_id)||completed.has(item.source_id))continue;let status=item.status;for(const e of events){if(e.kind==='assistant'&&e.data?.id===item.id&&e.data.source_hash===item.source_hash){if(e.data.action==='accept'&&status==='review')status='active';else if(e.data.action==='done'||e.data.action==='dismiss')status='hidden';}}if(status==='active'||status==='review')out.push({...item,status});}return out;
}
function saveAssistantAction(item,action){const data={id:item.id,source_id:item.source_id,source_hash:item.source_hash,action};const operation={id:crypto.randomUUID(),kind:'assistant',data};const pending=writes.catch(()=>{}).then(async()=>{if(events.length>=500)throw Error('同期待ちが500件あります。');const next=[...events,operation];await store('events',next);events=next;render();onFeedbackSaved();});writes=pending.catch(()=>{});pending.catch(e=>alert(e.message||'保存できませんでした。'));}
function drawAssistantMobile(box){const rows=assistantItems(),a=snapshot.organizer?.assistant;if(!a)return;const panel=element('section','',box,'org-reminders');element('h4','NEXUSからのお知らせ',panel);element('p',`PC解析済み ${a.analyzed||0}件 · 未解析 ${a.pending||0}件`,panel,'org-muted');if(!rows.length)element('p','現在のお知らせはありません。',panel,'org-muted');for(const item of rows){const line=element('div','',panel,'org-reminder-row');const text=element('div','',line);element('strong',item.title,text);element('small',item.summary,text);if(item.date){const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const delta=Math.round((Date.parse(item.date)-Date.parse(today))/86400000);element('small',item.date+' · '+(delta<0?'期限超過 '+(-delta)+'日':delta===0?'本日':'あと'+delta+'日'),text);}element('small','参照元：'+(item.source_type==='diary'?'日記':'メモ')+' · '+item.source_title+(item.source_date?'（'+item.source_date+'）':''),text);const details=element('details','',text);element('summary','原文',details);element('p',item.evidence,details);const b=element('button',item.status==='review'?'確認・登録':'完了',line);b.onclick=()=>saveAssistantAction(item,item.status==='review'?'accept':'done');const hide=element('button','非表示',line);hide.onclick=()=>saveAssistantAction(item,'dismiss');}element('p','メモ・日記の差分解析はPCの起動時・読み込み操作時に実行されます。TODO一覧の表示にAIは使いません。',panel,'org-muted');}
function drawMobileOrganizer(content){
  if(!window.NXOrganizer){element('p','画面を再読み込みしてください。',content);return;}
  const entity=selected==='memos'?'memo':'todo', box=element('section','',content,'info-panel org-page');
  if(entity==='memo')NXOrganizer.memoList(box,organizerRows(entity),fields=>saveMobileOrganizer(entity,fields));
  else NXOrganizer.taskList(box,organizerRows(entity),fields=>saveMobileOrganizer(entity,fields),{memos:organizerRows("memo")});
  if(entity==='todo')drawAssistantMobile(box);
  const count=events.filter(e=>e.kind==='organizer'||e.kind==='assistant').length;
  element('p',count?`端末に保存済み · PCの確認待ち ${count}件`:'端末内のデータを表示中',box,'org-muted');
  if(snapshot.organizer?.notices?.length)element('p',snapshot.organizer.notices.at(-1),box,'org-muted');
  if(!snapshot.organizer)element('p','PC版を更新して同期すると、既存のメモ・TODOも表示されます。',box,'org-muted');
}
// Keep navigation compact: supplementary pages and Drive settings in a dialog.
function openMobileTab(key){selected=key;render();window.scrollTo(0,0);}
byId("reminder-jump").onclick=()=>openMobileTab("todos");
function render() {
  document.body.dataset.tab=selected;
  const reminder=byId("reminder-jump");
  if(reminder&&window.NXOrganizer){const n=NXOrganizer.reminderCount(organizerRows("todo"),organizerRows("memo"))+assistantItems().filter(x=>x.status==='active').length;reminder.hidden=!n||selected==='todos';reminder.textContent=`期限・リマインダー ${n}件 →`;}
  const content = byId("content");
  content.replaceChildren();
  for (const button of byId("tabs").children) {
    button.setAttribute("aria-pressed", String(button.dataset.tab === selected));
  }

  byId("save").disabled = !events.length;
  if (selected === "memos" || selected === "todos") { drawMobileOrganizer(content); return; }
  if (selected === "me") {
    renderMePage(content);
    return;
  }

  const rows = currentRows();
  if (!rows.length) {
    const empty = element("section", "", content, "empty-state");
    element("h2", tabs[selected], empty, "deck-title");
    element("p", "表示できる資料はありません。同期後にもう一度確認してください。", empty);
    byId("save").disabled = !events.length;
    return;
  }

  const index = normalizeDeckIndex(rows);
  content.append(renderArticleCard(rows[index], index, rows.length));
  byId("save").disabled = !events.length;
}

for (const [key, label] of Object.entries(tabs).filter(([k])=>!["news","me"].includes(k))) {
  const button = element("button", label, byId("tabs"));
  button.dataset.tab = key;
  button.onclick = () => {
    openMobileTab(key);
  };
}

async function readSnapshot(file) {
  if (file.size > 20_000_000) throw new Error();
  const data = JSON.parse(await file.text());
  if (data.version !== 1 || !Array.isArray(data.news) || !Array.isArray(data.personas) ||
      data.news.some(row => !row || typeof row.id !== "string" || typeof row.title !== "string" || !Array.isArray(row.personas) || row.personas.some(person => !person || typeof person.id !== "string")) ||
      data.personas.some(row => !row || typeof row.name !== "string") ||
      (data.feedback !== undefined && (!Array.isArray(data.feedback) || data.feedback.some(row => !row || typeof row.doc !== "string" || typeof row.author !== "string" || !Array.isArray(row.flags)))) ||
      (data.follows !== undefined && !Array.isArray(data.follows))) {
    throw new Error("同期データの形式を確認してください。");
  }
  if(data.organizer!==undefined){const o=data.organizer;if(!o||o.version!==1||!Array.isArray(o.memos)||!Array.isArray(o.tasks)||!Array.isArray(o.notices)||o.memos.some(r=>!r||typeof r.id!=="string"||typeof r.title!=="string"||typeof r.body!=="string"||typeof r.revision!=="string")||o.tasks.some(r=>!r||typeof r.id!=="string"||typeof r.title!=="string"||typeof r.revision!=="string"||!Array.isArray(r.weekdays)||!Array.isArray(r.completed)))throw Error("メモ・TODOの同期データが不正です。");}
  if (JSON.stringify(data) !== JSON.stringify(snapshot)) {
    await store("snapshot", data);
    const currentId=currentRows().at(deckIndex[selected]||0)?.id;
    snapshot = data;
    if(Object.hasOwn(deckIndex,selected)&&currentId){const i=currentRows().findIndex(x=>x.id===currentId);if(i>=0)deckIndex[selected]=i;}
    render();
  }
  byId("status").textContent = "同期データを読み込みました。";
}

byId("import").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try { await readSnapshot(file); }
  catch { byId("status").textContent = "NEXUS_Mobile_Data.json を読み込めませんでした。"; }
  event.target.value = "";
};

if (globalThis.showDirectoryPicker) {
  const connect = byId("connect");
  connect.hidden = false;
  connect.onclick = async () => {
    try {
      if (!syncFolder || await syncFolder.requestPermission({mode: "readwrite"}) !== "granted") {
        syncFolder = await showDirectoryPicker({mode: "readwrite"});
      }
      await store("sync-folder", syncFolder);
      await refreshFolder();
    } catch (error) {
      if (error.name !== "AbortError") byId("status").textContent = "同期フォルダを読み込めませんでした。";
    }
  };
}

async function refreshFolder() {
  const handle = await syncFolder.getFileHandle("NEXUS_Mobile_Data.json");
  await readSnapshot(await handle.getFile());
}

byId("save").onclick = async () => {
  const name = "NEXUS_Mobile_Feedback-" + crypto.randomUUID() + ".json";
  const blob = new Blob([JSON.stringify({version: 1, events})], {type: "application/json"});
  if(blob.size>2200000){byId("status").textContent="未送信データが大きいため、Driveの自動同期で分割送信してください。";return;}
  if (syncFolder) {
    try {
      if (await syncFolder.requestPermission({mode: "readwrite"}) === "granted") {
        const inbox = await syncFolder.getDirectoryHandle("events", {create: true});
        const file = await inbox.getFileHandle(name, {create: true});
        const writer = await file.createWritable();
        await writer.write(blob);
        await writer.close();
        byId("status").textContent = "同期フォルダに書き出しました。";
        return;
      }
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  if (globalThis.showSaveFilePicker) {
    try {
      const file = await showSaveFilePicker({suggestedName: name});
      const writer = await file.createWritable();
      await writer.write(blob);
      await writer.close();
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const settingsDrawer=byId('settings-drawer');
byId('settings-open').onclick=()=>{if(!settingsDrawer.open)settingsDrawer.showModal();};
byId('settings-close').onclick=()=>settingsDrawer.close();
byId('mobile-news').onclick=()=>{settingsDrawer.close();openMobileTab('news');};
byId('mobile-me').onclick=()=>{settingsDrawer.close();openMobileTab('me');};
const readerReady = Promise.all([store("snapshot"), store("events"), store("sync-folder")]).then(async ([data, feedback, folder]) => {
  if (data) snapshot = data;
  if (feedback) events = feedback;
  render();
  if (folder) {
    syncFolder = folder;
    if (await folder.queryPermission({mode: "readwrite"}) === "granted") await refreshFolder();
  }
}).catch(() => {
  byId("status").textContent = "端末のオフライン保存を利用できません。";
  render();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
