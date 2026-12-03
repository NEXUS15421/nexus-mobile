"use strict";
const byId = id => document.getElementById(id);
const tabs = {feed:"タイムライン", tips:"TIPS", news:"ニュース", library:"保存", me:"マイページ"};
let selected = "feed";
let snapshot = {news: [], personas: []};
let events = [];
let syncFolder = null;
let writes = Promise.resolve();
let onFeedbackSaved = () => {};
const drafts = new Map();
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

function noteFor(doc, author) {
  const draftKey = JSON.stringify([doc, author]);
  if (drafts.has(draftKey)) return drafts.get(draftKey);
  const local = events.findLast(row => row.doc === doc && row.author === author && row.kind === "note");
  if (local?.note !== undefined) return local.note;
  return feedbackRows().find(row => row.doc === doc && row.author === author)?.note || "";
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
  element("span", labelForRow(row), card, "card-kicker");
  element("h2", row.title, card, "card-title");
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

  const actions = element("div", "", card, "card-actions");
  const saved = stateFor(row.id, "article", "save");
  const saveButton = element("button", saved ? "保存済み" : "保存", actions, "save-button" + (saved ? " is-saved" : ""));
  saveButton.onclick = () => eventFor(row.id, "article", "save", !saved);
  const memoToggle = element("button", "メモ", actions);
  const nextHint = element("span", "保存したら左右にスワイプ", actions);
  nextHint.className = "deck-subtitle";

  const memoBox = element("div", "", card, "memo-box");
  memoBox.hidden = true;
  const memo = element("textarea", "", memoBox);
  memo.value = noteFor(row.id, "article");
  memo.maxLength = 500;
  memo.setAttribute("aria-label", "メモ");
  memo.oninput = () => drafts.set(JSON.stringify([row.id, "article"]), memo.value);
  const memoSave = element("button", "メモを保存", memoBox);
  memoSave.onclick = () => {
    drafts.delete(JSON.stringify([row.id, "article"]));
    eventFor(row.id, "article", "note", Boolean(memo.value.trim()), memo.value.trim());
  };
  memoToggle.onclick = () => {
    memoBox.hidden = !memoBox.hidden;
    if (!memoBox.hidden) memo.focus();
  };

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
  element("h2", "端末メンテナンス", panel, "deck-title");
  element("p", "Drive で取り込み済みなら、端末内の評価キャッシュを整理できます。", panel, "deck-subtitle");
  const clearButton = element("button", "取り込み確認済みの評価をクリア", panel);
  clearButton.onclick = async () => {
    if (await store("drive-outbox")) {
      byId("status").textContent = "Driveへの同期確認待ちです。削除できません。";
      return;
    }
    if (!confirm("PCで取り込み済みの評価を端末から削除しますか。未送信の操作も消えます。")) return;
    await store("events", []);
    events = [];
    render();
  };
}

function render() {
  const content = byId("content");
  content.replaceChildren();
  for (const button of byId("tabs").children) {
    button.setAttribute("aria-pressed", String(button.dataset.tab === selected));
  }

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

  const info = element("section", "", content, "info-panel");
  element("h2", tabs[selected], info, "deck-title");
  element("p", selected === "feed" ? "中央のカードを読み、気になったら保存して次のカードへ進んでください。" : "下の小さいカードが次に表示される候補です。", info, "deck-subtitle");

  const index = normalizeDeckIndex(rows);
  content.append(renderArticleCard(rows[index], index, rows.length));
  byId("save").disabled = !events.length;
}

for (const [key, label] of Object.entries(tabs)) {
  const button = element("button", label, byId("tabs"));
  button.dataset.tab = key;
  button.onclick = () => {
    selected = key;
    render();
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
  if (JSON.stringify(data) !== JSON.stringify(snapshot)) {
    await store("snapshot", data);
    snapshot = data;
    for (const key of Object.keys(deckIndex)) deckIndex[key] = 0;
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
