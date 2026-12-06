"use strict";
// NX-DESIGN-CONFIG BEGIN
const NXMobileMotion = Object.freeze({"fast":140,"normal":220,"ripple":650,"focus":350,"plot":420,"sync":1800,"ease":"cubic-bezier(.2,.8,.2,1)","pressScale":0.975});
// NX-DESIGN-CONFIG END
const byId = id => document.getElementById(id);
const tabs = {feed:"タイムライン", tips:"TIPS", library:"保存済み", memos:"メモ", todos:"TODO", news:"ニュース", me:"マイページ"};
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

// Keep the already downloaded snapshot in memory; never scan all cards on every swipe.
// Group only downloaded members; the original rows and saved library stay independent.
function groupFeed(rows){
  const groups=new Map(),out=[];
  for(const row of rows){const e=row.event;if(!e||typeof e.id!=="string"||typeof e.title!=="string"||!e.id){out.push(row);continue;}
    if(!groups.has(e.id)){const rep={...row,relatedEventRows:[]};groups.set(e.id,rep);out.push(rep);}else groups.get(e.id).relatedEventRows.push(row);}
  return out;
}
let rowCache={snapshot:null,events:null,tips:[],library:[],feed:[]};
function currentRows() {
  if(rowCache.snapshot!==snapshot||rowCache.events!==events){
    const saved=savedKeys();
    rowCache={snapshot,events,feed:groupFeed(snapshot.news),tips:snapshot.news.filter(row=>row.tip),library:snapshot.news.filter(row=>saved.has(row.id+"\tarticle"))};
  }
  if(selected==="tips")return rowCache.tips;
  if(selected==="library")return rowCache.library;
  return selected==="feed"?rowCache.feed:snapshot.news;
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

// Navigate by the ID of the card that was actually previewed, not a later index.
let deckMove = null, deckGesture = null, deckRenderPending = false;
function shiftDeck(delta, navigation = null) {
  if(navigation && navigation.tab !== selected) return;
  const rows = currentRows();
  if (rows.length < 2) {render();return;}
  const current=normalizeDeckIndex(rows);
  const target=navigation?.target;
  const found=target==null?-1:rows.findIndex(row=>row.id===target);
  if(navigation && found<0){render();return;} // removed by sync: show a fresh preview instead
  deckIndex[selected] = found>=0?found:(current+delta+rows.length)%rows.length;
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
  return String(row.text || row.tip || "").replace(/^>\s*\*\*(?:登録キーワード|情報源):\*\*[^\n]*\n?/gm, "").trim();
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
  const meta = element("div", "", card, "card-meta");
  element("span", row.date || "日付未設定", meta);
  if (row.source) element("span", row.source, meta);
  if(selected!=="tips"){
    const raw=String(row.text||""), sourceMatch=raw.match(/^>\s*\*\*情報源:\*\*\s*([^\n|]+)/m), tagMatch=raw.match(/^>\s*\*\*登録キーワード:\*\*\s*([^\n]+)/m);
    const keywords=Array.isArray(row.keywords)?row.keywords.filter(k=>typeof k==="string"&&k.trim()):Array.from((tagMatch?.[1]||"").matchAll(/\[\[([^\]\n]+)\]\]/g),x=>x[1]);
    let publisher=typeof row.source_label==="string"?row.source_label:sourceMatch?.[1]?.trim()||"";
    let origin=null;try{const url=new URL(row.origin);if(["http:","https:"].includes(url.protocol)){origin=url.href;publisher=publisher||url.hostname;}}catch{}
    if(publisher||keywords.length||origin){
      const metadata=element("div","",card,"article-metadata");
      if(publisher||origin){const source=element("div","",metadata,"article-source");element("span","情報源",source,"metadata-label");if(origin){const a=element("a",publisher||"元記事を開く",source);a.href=origin;a.target="_blank";a.rel="noopener noreferrer";}else element("span",publisher,source);}
      if(keywords.length){const tags=element("div","",metadata,"article-keywords");element("span","登録キーワード",tags,"metadata-label");for(const k of keywords)element("span",k,tags,"article-keyword");}
    }
  }
  const text = element("p", rowText(row), card, "card-text");
  if (!text.textContent) text.textContent = "本文の要約がありません。";
  if(row.correction_notice)element("p",row.correction_notice,card,"card-meta");
  if(selected==="feed"&&row.relatedEventRows?.length){
    const panel=element("details","",card,"nx-event-group nx-ui-surface");element("summary",`${row.event.title} · 関連 ${row.relatedEventRows.length}件`,panel);
    for(const child of row.relatedEventRows){const section=element("section","",panel);element("h3",child.title,section);element("p",child.date,section);element("p",rowText(child),section);if(child.correction_notice)element("p",child.correction_notice,section);for(const person of child.personas||[]){element("strong",`${person.name||person.id} · AI生成`,section);element("p",person.text||"",section);}try{const url=new URL(child.origin);if(["http:","https:"].includes(url.protocol)){const a=element("a","元記事",section);a.href=url.href;a.target="_blank";a.rel="noopener noreferrer";}}catch{}}
  }

  if ((selected === "feed" || selected === "library") && Array.isArray(row.personas) && row.personas.length) {
    element("div", "", card, "card-divider");
    const personaList = element("div", "", card, "persona-list");
    for (const persona of row.personas.slice(0, 3)) {
      const bubble = element("section", "", personaList, "persona-bubble");
      const head = element("div", "", bubble, "persona-head");
      element("span", persona.name || persona.id, head, "persona-name");
      element("span", persona.persona_type === "real_person" ? "実在人物モデル · AI生成" : "仮想ユーザー · AI生成", head);
      if (persona.reply_to) element("p", `${persona.reply_to.name} への返信`, bubble);
      if (persona.quote_of) {
        const quote = element("blockquote", "", bubble);
        quote.textContent = `${persona.quote_of.name} · ${persona.quote_of.text}`;
      }
      element("p", persona.text || "", bubble);
    }
  }

  element("p", "左にスワイプでNEXTへ、右にスワイプで前へ。", card, "card-bottom-note");

  const controls = element("div", "", shell, "swipe-controls");
  const prev = element("button", "← 前へ", controls, "nav-button");
  const rows = currentRows(), tab=selected;
  const navigation=delta=>({tab,target:rows[(index+delta+rows.length)%rows.length]?.id});
  prev.disabled=rows.length<2;
  prev.onclick = () => {if(!deckMove)shiftDeck(-1,navigation(-1));};
  const next = element("button", "次へ →", controls, "nav-button");
  next.disabled=rows.length<2;
  next.onclick = () => {if(!deckMove)shiftDeck(1,navigation(1));};
  if (rows.length > 1) {
    const preview = rows[(index + 1) % rows.length];
    const peek = element("aside", "", stack, "swipe-card peek");
    element("div", "NEXT", peek, "peek-label");
    element("h3", preview.title, peek, "mini-card-title");
    element("p", rowText(preview), peek, "mini-card-text");
    peek.setAttribute("role","button");peek.tabIndex=0;peek.setAttribute("aria-label","NEXT: "+preview.title);
    peek.onclick=()=>{if(!deckMove)shiftDeck(1,navigation(1));};
    peek.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();peek.click();}};
  }
  attachSwipe(card,navigation);
  return shell;
}

function attachSwipe(card,navigation) {
  let startX = 0, startY = 0, axis = null;
  let currentX = 0;
  let dragging = false;

  const point = event => event.touches ? event.touches[0] : event;
  const move = event => {
    if (!dragging) return;
    const p = point(event);
    const dx=p.clientX-startX,dy=p.clientY-startY;
    if(!axis && Math.max(Math.abs(dx),Math.abs(dy))>10)axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
    if(axis!=='x')return;
    currentX=dx;
    card.style.transform = `translateX(${currentX}px) rotate(${currentX / 18}deg)`;
    card.style.opacity = String(Math.max(.58, 1 - Math.abs(currentX) / 260));
    if (event.cancelable && Math.abs(currentX) > 12) event.preventDefault();
  };
  const cleanupPointer = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if(deckGesture===card)deckGesture=null;
    cleanupPointer();
    if(!card.isConnected)return;
    card.classList.remove("dragging");
    const threshold = Math.min(110, Math.max(56, card.clientWidth * 0.18));
    if (Math.abs(currentX) >= threshold && !deckMove) {
      const direction = currentX > 0 ? -1 : 1;
      const move={...navigation(direction)};deckMove=move;
      card.style.transition = "transform .22s ease, opacity .22s ease";
      card.style.transform = `translateX(${currentX > 0 ? card.clientWidth * 1.1 : -card.clientWidth * 1.1}px) rotate(${currentX > 0 ? 16 : -16}deg)`;
      card.style.opacity = "0";
      setTimeout(() => {
        card.style.transition = "";
        card.style.transform = "";
        card.style.opacity = "";
        if(deckMove===move){deckMove=null;shiftDeck(direction,move);}
      }, 210);
      return;
    }
    card.style.transition = "transform .18s ease, opacity .18s ease";
    card.style.transform = "";
    card.style.opacity = "";
    setTimeout(() => { card.style.transition = ""; }, 200);
    if(deckRenderPending)render();
  };
  const cancel = () => {currentX=0;end();};
  const start = event => {
    if (deckMove || !card.isConnected) return;
    if (event.type === "pointerdown" && event.pointerType === "touch") return;
    if (event.target.closest("button,textarea,input,summary,a,label")) return;
    const p = point(event);
    startX = p.clientX;
    startY = p.clientY; axis=null;
    currentX = 0;
    dragging = true;deckGesture=card;
    card.classList.add("dragging");
    if (event.type === "pointerdown") {
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", cancel);
    }
  };

  card.addEventListener("touchstart", start, {passive: true});
  card.addEventListener("touchmove", move, {passive: false});
  card.addEventListener("touchend", end, {passive: true});
  card.addEventListener("touchcancel", () => {currentX=0;end();}, {passive: true});
  card.addEventListener("pointerdown", start);
}

function renderMePage(content) {
  if (snapshot.personas.length) {
    for (const persona of snapshot.personas) {
      const profile = element("article", "", content, "persona-card");
      element("h2", persona.name, profile);
      element("p", persona.persona_type === "real_person" ? "実在人物モデル · AI生成" : (persona.profile || "仮想ユーザー"), profile);
      if (persona.growth_mode) element("p", {knowledge_only:"人格固定型",adaptive:"人格成長型",static:"完全固定型"}[persona.growth_mode] || persona.growth_mode, profile);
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
    if(entity==='todo')row.completed=old&&old.repeat===row.repeat?(old.completed||[]):[];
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
  const a=snapshot.organizer?.assistant;if(!a)return [];const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const items=[...(Array.isArray(a.report_reminders)?a.report_reminders.filter(x=>x&&(x.report_end||x.date)&&((x.report_end||x.date)<=today)&&(!x.visible_until||today<=x.visible_until)):[]),...(Array.isArray(a.items)?a.items:[])];
  // Changes awaiting PC interpretation invalidate the previously exported result.
  const changed=new Set(events.filter(e=>e.kind==='organizer'&&['create','save','delete'].includes(e.data?.action)).map(e=>e.data.id));
  const completed=new Set(organizerRows('todo').filter(t=>t.repeat==='once'&&t.completed?.includes('once')).map(t=>t.id));
  const out=[];for(const item of items){if(!item||String(item.source_id).startsWith("todo-")||changed.has(item.source_id)||completed.has(item.source_id))continue;let status=item.status;for(const e of events){if(e.kind==='assistant'&&e.data?.id===item.id&&e.data.source_hash===item.source_hash){if(e.data.action==='accept'&&status==='review')status='active';else if(e.data.action==='done'||e.data.action==='dismiss')status='hidden';}}if(status==='active'||status==='review')out.push({...item,status});}return out;
}
function drawMobileOrganizer(content){
  if(!window.NXOrganizer){element('p','画面を再読み込みしてください。',content);return;}
  const entity=selected==='memos'?'memo':'todo', box=element('section','',content,'info-panel org-page');
  if(entity==='memo')NXOrganizer.memoList(box,organizerRows(entity),fields=>saveMobileOrganizer(entity,fields));
  else NXOrganizer.taskList(box,organizerRows(entity),fields=>saveMobileOrganizer(entity,fields));
  const count=events.filter(e=>e.kind==='organizer'||e.kind==='assistant').length;
  element('p',count?`端末に保存済み · PCの確認待ち ${count}件`:'端末内のデータを表示中',box,'org-muted');
  if(!snapshot.organizer)element('p','PC版を更新して同期すると、既存のメモ・TODOも表示されます。',box,'org-muted');
}
// Keep navigation compact: supplementary pages and Drive settings in a dialog.
let tabAnimation=null;
function openMobileTab(key){if(key===selected)return;const order=Object.keys(tabs),direction=order.indexOf(key)>order.indexOf(selected)?1:-1;tabAnimation?.cancel();deckMove=null;deckGesture=null;selected=key;render();window.scrollTo(0,0);const content=byId('content');if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&content.animate){tabAnimation=content.animate([{transform:`translateX(${direction*32}px)`,opacity:.45},{transform:'translateX(0)',opacity:1}],{duration:NXMobileMotion.normal,easing:NXMobileMotion.ease});}}
// Notifications are a local projection of existing PC snapshots and offline events.
const mobileNotices=window.NXNotices.mount({
  getRevision:()=>[snapshot,events,NXOrganizer.today()],
  getData:()=>({tasks:organizerRows('todo'),memos:organizerRows('memo'),assistant:assistantItems(),history:snapshot.organizer?.notices,today:NXOrganizer.today(),memoSeed:NXOrganizer.memoSeed,hasSnapshot:Boolean(snapshot.organizer)}),
  openTask:id=>{const row=organizerRows('todo').find(x=>x.id===id);openMobileTab('todos');if(row)NXOrganizer.taskEditor(row,fields=>saveMobileOrganizer('todo',fields));},
  openMemo:id=>{const row=organizerRows('memo').find(x=>x.id===id);openMobileTab('memos');if(row){const origin=[...document.querySelectorAll('.org-memo-card')].find(x=>x.dataset.memoId===id);NXOrganizer.memoEditor(row,fields=>saveMobileOrganizer('memo',fields),origin);}},
  createTask:id=>{const row=organizerRows('memo').find(x=>x.id===id);const seed=row&&NXOrganizer.memoSeed(row);if(seed&&!organizerRows('todo').some(t=>t.source_memo_id===id)){openMobileTab('todos');NXOrganizer.taskEditor(null,fields=>saveMobileOrganizer('todo',fields),seed);}},
  openSettings:()=>byId('settings-open').click()
});
window.NXMobileNoticeIssue=value=>mobileNotices.setIssue(value);
// Refresh deadline labels when returning to the PWA or crossing midnight in JST.
document.addEventListener('visibilitychange',()=>{if(!document.hidden)mobileNotices.refresh();});
setInterval(()=>{if(!document.hidden)mobileNotices.refresh();},60000);
function render() {
  mobileNotices.refresh();
  if(deckMove||deckGesture?.isConnected){deckRenderPending=true;return;}
  deckRenderPending=false;
  document.body.dataset.tab=selected;
  const content = byId("content");
  const active=document.activeElement, searchFocus=selected==='memos'&&active?.classList.contains('memo-search'),selection=searchFocus?[active.selectionStart,active.selectionEnd]:null;
  content.replaceChildren();
  for (const button of byId("tabs").children) {
    button.setAttribute("aria-pressed", String(button.dataset.tab === selected));
  }

  byId("save").disabled = !events.length;
  if (selected === "memos" || selected === "todos") { drawMobileOrganizer(content); if(searchFocus){const input=content.querySelector(".memo-search");input?.focus({preventScroll:true});if(selection&&selection[0]!==null)try{input.setSelectionRange(...selection);}catch(_){} } return; }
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

// The layout viewport and visible viewport can diverge as mobile browser chrome moves.
// Measure only the independent nav element; never reset scroll or touch stored data.
function keepMobileNavVisible(){
  const bar=byId('tabs'), root=document.documentElement, vv=window.visualViewport;
  if(!bar||!root)return;
  const offset=vv&&Math.abs(vv.scale-1)<.05?Math.max(0,root.clientHeight-vv.height-vv.offsetTop):0;
  root.style.setProperty('--nx-nav-offset',`${offset}px`);
  const height=bar.getBoundingClientRect().height;
  if(height>0)root.style.setProperty('--nx-nav-height',`${Math.ceil(height)}px`);
}
window.addEventListener('resize',keepMobileNavVisible,{passive:true});
window.visualViewport?.addEventListener('resize',keepMobileNavVisible,{passive:true});
window.visualViewport?.addEventListener('scroll',keepMobileNavVisible,{passive:true});
if(typeof ResizeObserver==='function')new ResizeObserver(keepMobileNavVisible).observe(byId('tabs'));
keepMobileNavVisible();

async function readSnapshot(file, driveRevision=null) {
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
  // Locally assigned revision travels atomically with the cached snapshot.
  // Never trust a revision field supplied by the imported JSON itself.
  delete data._nexusDriveRevision;
  if(driveRevision)data._nexusDriveRevision=driveRevision;
  if (JSON.stringify(data) !== JSON.stringify(snapshot)) {
    await store("snapshot", data);
    const originalTab=selected, positions={};
    for(const tab of Object.keys(deckIndex)){selected=tab;positions[tab]=currentRows().at(deckIndex[tab]||0)?.id;}
    snapshot = data;
    for(const tab of Object.keys(deckIndex)){selected=tab;const i=currentRows().findIndex(x=>x.id===positions[tab]);if(i>=0)deckIndex[tab]=i;}
    selected=originalTab;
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
byId('core-status').onclick=byId('settings-open').onclick;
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
