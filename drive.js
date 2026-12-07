"use strict";
// Browser-only OAuth. Optional device retention of short-lived access tokens. Never export tokens or configuration.
(() => {
const el = id => document.getElementById(id);
const scope = "https://www.googleapis.com/auth/drive.file";
const endpoint = "https://www.googleapis.com/drive/v3/files";
let config = {}, token = "", expires = 0, running = false, pickerPromise = null, queuedTimer = null, downloaded = null;
let authPending=false, authGeneration=0;
const validConfig = c => /^[0-9]+-[\w-]+\.apps\.googleusercontent\.com$/.test(c.client || "") && /^[\w-]{20,}$/.test(c.key || "") && /^\d+$/.test(c.project || "");
const connected = () => Boolean(token && Date.now() < expires - 30000);
const idPath = id => encodeURIComponent(id);
const sessionKey = 'nexus-drive-session-v1';
const deviceKey = 'nexus-mobile-drive-device-session-v1';
const backupKey = 'nexus-mobile-drive-config-v1';
const wifiKey = 'nexus-mobile-wifi-only-v1';
let wifiOnly = false, policyReady = false, policySaving = false, syncAbort = null, policyRevision = 0;
const connection = () => navigator.connection || navigator.mozConnection || navigator.webkitConnection;
function syncBlock(){
  if(!policyReady)return '同期設定を読み込んでいます。';
  if(policySaving)return '同期設定を保存しています。';
  if(!navigator.onLine)return 'オフライン・保存済みデータを表示しています。';
  if(!wifiOnly)return '';
  const type=connection()?.type;
  if(type==='wifi')return '';
  if(!type || type==='unknown')return 'Wi-Fi接続を判別できないため同期を停止しています。';
  return 'Wi-Fi接続待ち・操作は端末に保存されています。';
}
function requireSyncNetwork(){const reason=syncBlock();if(reason)throw Error(reason);}
// Local storage is the fast, authoritative device preference. IndexedDB retains
// compatibility with earlier releases and provides a second persistence path.
function policyStore(value){
  let timer;
  return Promise.race([store(wifiKey,value),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('保存領域の応答がありません。')),2500);})]).finally(()=>clearTimeout(timer));
}
async function loadSyncPolicy(){
  const revision=policyRevision;
  const local=readLocal(wifiKey);
  if(typeof local==='boolean'){
    wifiOnly=local;policyReady=true;updateSyncPolicy();return;
  }
  let saved;
  try{saved=await policyStore();}catch(_){saved=true;} // fail closed if old setting cannot be read
  if(revision!==policyRevision)return;
  wifiOnly=typeof saved==='boolean'?saved:false;
  policyReady=true;
  if(typeof saved==='boolean')writeLocal(wifiKey,wifiOnly);
  updateSyncPolicy();
}
function updateSyncPolicy(){
  el('wifi-only-sync').checked=wifiOnly;
  el('wifi-only-sync').disabled=false;
  el('wifi-sync-state').textContent=policySaving?'同期設定を保存しています。':!policyReady?'同期設定を読み込んでいます。変更できます。':
    wifiOnly?(syncBlock() || 'Wi-Fi接続中・同期可能'):'Wi-Fi制限なし（モバイル通信でも同期します）';
}
function networkChanged(){
  if(!policyReady)return;
  const reason=syncBlock();
  if(reason){syncAbort?.abort();update();if(connected() || !navigator.onLine)msg(reason);return;}
  update();
  if(validConfig(config))warm();
  if(!document.hidden)sync();
}
function readLocal(key){try{return JSON.parse(localStorage.getItem(key)||'null');}catch(_){return null;}}
function writeLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch(_){return false;}}
function removeLocal(key){try{localStorage.removeItem(key);}catch(_){}}
function clearSession(){try{sessionStorage.removeItem(sessionKey);}catch(_){}removeLocal(deviceKey);}
function rememberSession(){
  const row={client:config.client,project:config.project,token,expires};
  try{sessionStorage.setItem(sessionKey,JSON.stringify(row));}catch(_){}
  if(config.keepConnection && connected())return writeLocal(deviceKey,row);
  removeLocal(deviceKey);return true;
}
function restoreSession(){
  let session=null;try{session=JSON.parse(sessionStorage.getItem(sessionKey)||'null');}catch(_){}
  const valid=row=>row&&row.client===config.client&&row.project===config.project&&typeof row.token==='string'&&row.token&&Number.isFinite(row.expires)&&Date.now()<row.expires-30000;
  const saved=config.keepConnection?readLocal(deviceKey):null;
  if(!valid(saved))removeLocal(deviceKey);
  const row=valid(session)?session:valid(saved)?saved:null;
  if(row){token=row.token;expires=row.expires;return true;}
  clearSession();return false;
}
function backupConfig(){return writeLocal(backupKey,config);}
async function loadConfig(){
  let saved;try{saved=await store('drive-config');}catch(_){}
  if(validConfig(saved||{})){config=saved;backupConfig();return;}
  const copy=readLocal(backupKey);
  if(validConfig(copy||{})){
    config=copy;
    try{await store('drive-config',config);}catch(_){}
  }else config=saved||{};
}
async function protectStorage(request=false){
  const label=el('storage-state');
  try{
    const retained=await navigator.storage?.persisted?.() || (request && await navigator.storage?.persist?.());
    label.textContent=retained?'端末の永続保存：有効':'端末の通常保存：有効（ブラウザが削除する場合があります）';
  }catch(_){label.textContent='端末の永続保存状態を確認できません。';}
}


function setPill(state, text) {
  const pill = el("drive-pill");
  if (!pill) return;
  pill.className = `drive-pill ${state}`;
  pill.textContent = text;
  const core=el("core-status");if(core){core.dataset.state=state;core.title=text+" · 同期状況と設定";}
}

function msg(text) {
  el("drive-status").textContent = text;
  el("sync-overview-status").textContent = text;
}
function settingsShow(expand = !validConfig(config) || !config.data || !config.events) {
  if (!el("settings-drawer").open) el("settings-drawer").showModal();
  if (expand) el("drive-settings").open = true;
}
function setupState(id, ok, text) {
  const node = el(id);
  node.textContent = text || (ok ? "設定済み" : "未設定");
  node.className = ok ? "step-ok" : "step-wait";
}
let pendingRevision = 0;
async function showPending() {
  const revision = ++pendingRevision;
  try {
    const batch = await store("drive-outbox");
    if (revision !== pendingRevision) return;
    const sentIds = new Set(batch?.sent ? batch.ids : []);
    const sent = events.filter(e => sentIds.has(e.id)).length;
    el("sync-pending").textContent = `未送信：${events.length - sent}件 / PC受領確認待ち：${sent}件`;
  } catch (_) {
    if (revision === pendingRevision) el("sync-pending").textContent = "端末の送信状況を確認できません。";
  }
}

function update() {
  const login = el("drive-login");
  login.textContent = authPending?"接続中…":connected() ? "Drive 接続済み" : validConfig(config)?"再接続":"Drive に接続";
  login.disabled = !validConfig(config) || running || connected() || authPending;
  login.classList.toggle("hidden", connected());
  el("drive-config-save").disabled = running || authPending;
  el("drive-refresh").disabled = running;
  el("settings-sync-now").disabled = running;
  el("setup-sync-now").disabled = running;
  el("settings-drive-login").disabled = login.disabled;
  el("settings-drive-login").textContent = connected() ? "接続済み" : "Google Driveに接続・再接続";
  setupState("step-config", validConfig(config));
  el('keep-drive-connection').checked=Boolean(config.keepConnection);
  el('keep-drive-connection').disabled=running || authPending || !validConfig(config);
  el('quick-keep').checked=Boolean(config.keepConnection);
  el('quick-keep').disabled=running || authPending;
  el('quick-keep-wrap').hidden=!validConfig(config)||connected()||Boolean(config.keepConnection);
  el('auth-expiry').textContent=connected()?`接続有効期限：${new Date(expires).toLocaleString('ja-JP')}（端末時刻）`:'未接続でも保存済みのメモ・TODOを利用できます。';
  el('renew-drive').hidden=!connected();el('renew-drive').disabled=running||authPending;
  el('saved-setup-state').textContent=validConfig(config)&&config.data&&config.events?'初回設定：保存済み（再選択不要）': '初回設定：未完了';
  setupState("step-auth", connected(), connected() ? "接続済み" : "未接続");
  setupState("step-data", Boolean(config.data), config.data ? "選択済み" : "未選択");
  setupState("step-events", Boolean(config.events), config.events ? "選択済み" : "未選択");
  updateSyncPolicy();
  showPending();
  for (const k of ["data", "events"]) el("drive-pick-" + k).disabled = !connected() || running;

  if (!navigator.onLine) setPill("is-offline", "オフライン");
  else if (running) setPill("is-syncing", "同期中");
  else if (connected() && wifiOnly && syncBlock()) setPill("is-offline", "同期待機");
  else if (connected() && (!config.data || !config.events)) setPill("is-offline", "設定途中");
  else if (connected()) setPill("is-online", "接続中");
  else if (validConfig(config)) setPill("is-offline", "未接続");
  else setPill("is-offline", "要設定");
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(Error("Googleライブラリを読み込めません"));
    document.head.append(s);
  });
}
let gis;
function warm() {
  if(syncBlock())return Promise.resolve();
  if (!gis) gis = loadScript("https://accounts.google.com/gsi/client").catch(() => {
    gis = null;
    msg("Google認証の読み込みに失敗しました。オンラインで再試行してください。");
  });
  return gis;
}
async function persist() {
  try{await store('drive-config',config);}catch(e){throw Error('設定を端末に保存できません。ブラウザの保存設定を確認してください。');}
  backupConfig();
  update();
}
function revokeLocal() { authGeneration++;authPending=false;token = ""; expires = 0; downloaded = null; clearSession(); update(); }
function errorText(e) { return e instanceof Error ? e.message : "同期に失敗しました"; }

function requestSignal(){
  const timeout=AbortSignal.timeout(30000);
  const active=syncAbort?.signal;
  if(!active)return timeout;
  if(typeof AbortSignal.any==='function')return AbortSignal.any([active,timeout]);
  const controller=new AbortController();
  for(const signal of [active,timeout]){
    if(signal.aborted)controller.abort(signal.reason);
    else signal.addEventListener('abort',()=>controller.abort(signal.reason),{once:true});
  }
  return controller.signal;
}
async function request(url, opts = {}) {
  requireSyncNetwork();
  if (syncAbort?.signal.aborted) throw Error("同期を中断しました。次回再試行します。");
  if (!connected()) throw Error("Google Driveへの再接続が必要です。");
  const response = await fetch(url, {...opts, headers: {...opts.headers, Authorization: `Bearer ${token}`}, cache: "no-store", signal: requestSignal()});
  if (response.status === 401) { revokeLocal(); throw Error("認証の有効期限が切れました。再接続してください。"); }
  if (response.status === 403 || response.status === 404) throw Error(`Drive HTTP ${response.status}: アクセス権またはファイルIDを確認し、必要に応じて再選択してください。`);
  if (!response.ok) throw Error(`Drive HTTP ${response.status}`);
  return response;
}
async function meta(id) { return (await request(`${endpoint}/${idPath(id)}?fields=id,name,mimeType,parents,trashed,size,version`)).json(); }
async function loadPicker() {
  if (!pickerPromise) pickerPromise = (async () => {
    if (!globalThis.gapi) await loadScript("https://apis.google.com/js/api.js");
    await new Promise((resolve, reject) => gapi.load("picker", {callback: resolve, onerror: reject, timeout: 15000, ontimeout: reject}));
  })().catch(() => {
    pickerPromise = null;
    throw Error("Google Pickerの読み込みに失敗しました。");
  });
  return pickerPromise;
}

async function choose(kind) {
  let returnToSettings = false;
  try {
    requireSyncNetwork();
    await loadPicker();
    requireSyncNetwork();
    if (!connected()) throw Error("再接続してください。");
    const p = google.picker;
    const view = new p.DocsView(p.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(kind === "events");
    if (kind === "events") view.setMimeTypes("application/vnd.google-apps.folder");
    const picker = new p.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(config.key)
      .setAppId(config.project)
      .setOrigin(location.origin)
      .setCallback(async data => {
        if (data.action === p.Action.CANCEL) { if (returnToSettings) settingsShow(); return; }
        if (data.action !== p.Action.PICKED) return;
        try {
          const selected = await meta(data.docs[0].id);
          if (selected.trashed || (kind === "data"
            ? (selected.name !== "NEXUS_Mobile_Data.json" || selected.mimeType === "application/vnd.google-apps.folder")
            : (selected.name !== "events" || selected.mimeType !== "application/vnd.google-apps.folder"))) {
            throw Error(kind === "data" ? "NEXUS_Mobile_Data.json を選択してください。" : "91_Mobile 内の events フォルダを選択してください。");
          }
          const otherId = config[kind === "data" ? "events" : "data"];
          if (otherId) {
            const other = await meta(otherId);
            if (!selected.parents?.some(x => other.parents?.includes(x))) throw Error("同期データとeventsは同じ91_Mobile内を指定してください。");
          }
          config[kind] = selected.id;
          await persist();
          msg(kind === "data" ? "受信用ファイルを選択しました。次に送信用フォルダを選んでください。" : "送信用フォルダを選択しました。");
          if (config.data && config.events) await sync();
        } catch (e) { msg(errorText(e)); }
        finally { if (returnToSettings) settingsShow(); }
      }).build();
    // Native modal dialogs are in the browser top layer, above the Picker iframe.
    returnToSettings = el("settings-drawer").open;
    if (returnToSettings) el("settings-drawer").close();
    picker.setVisible(true);
  } catch (e) { msg(errorText(e)); if (returnToSettings) settingsShow(); }
}

el("drive-config-save").onclick = async () => {
  const next = {client: el("drive-client").value.trim(), key: el("drive-key").value.trim(), project: el("drive-project").value.trim()};
  if (!validConfig(next)) { msg("クライアントID・APIキー・数字のプロジェクト番号を確認してください。"); return; }
  if (await store("drive-outbox") && (next.client !== config.client || next.project !== config.project)) {
    msg("未確認の送信があります。現在の設定でPCに取り込んでから変更してください。");
    return;
  }
  if (next.client === config.client && next.project === config.project) Object.assign(next, {data: config.data, events: config.events, keepConnection: Boolean(config.keepConnection)});
  const previous=config;
  if (next.client !== config.client || next.project !== config.project || next.key !== config.key) revokeLocal();
  config = next;
  try{await persist();}catch(e){config=previous;update();msg(errorText(e));return;}
  protectStorage(true);
  warm();
  msg(connected() ? "設定を保存しました。" : "設定を保存しました。ステップ2でGoogle Driveに接続してください。");
};

el('wifi-only-sync').onchange=async e=>{
  const revision=++policyRevision;
  const previous=wifiOnly;
  wifiOnly=e.target.checked;
  const desired=wifiOnly;
  policyReady=true;
  policySaving=true;
  syncAbort?.abort();
  updateSyncPolicy();
  // Do not wait for IndexedDB when localStorage is usable. Rapid taps remain possible.
  const localSaved=writeLocal(wifiKey,desired);
  if(localSaved){
    policySaving=false;
    policyStore(desired).catch(()=>{});
  }else{
    try{await policyStore(desired);}catch(_){
      if(revision!==policyRevision)return;
      wifiOnly=previous;policySaving=false;updateSyncPolicy();
      el('wifi-sync-state').textContent='設定を保存できません。ブラウザの保存設定を確認してください。';
      msg('Wi-Fi同期設定を保存できませんでした。');return;
    }
  }
  if(revision!==policyRevision)return;
  policySaving=false;update();
  msg(wifiOnly?'Wi-Fi接続時のみ同期する設定を保存しました。':'Wi-Fi制限を解除し、設定を保存しました。');
  networkChanged();
};
async function changeKeepConnection(e){
  const previous=Boolean(config.keepConnection);
  config.keepConnection=e.target.checked;
  if(!config.keepConnection)removeLocal(deviceKey);
  try{await persist();}catch(err){config.keepConnection=previous;update();msg(errorText(err));return;}
  if(connected()&&!rememberSession()){msg('この端末に接続情報を保持できませんでした。');return;}
  msg(config.keepConnection?'有効期限内の接続をこの端末で保持します。':'接続情報はタブを閉じると消えます。初回設定は保持します。');
}
el('keep-drive-connection').onchange=changeKeepConnection;
el('quick-keep').onchange=changeKeepConnection;
el('protect-storage').onclick=()=>protectStorage(true);
function authorizeDrive() {
  if(authPending||running||!validConfig(config))return;
  const reason=syncBlock();if(reason){msg(reason);return;}
  if (!globalThis.google?.accounts?.oauth2) {
    warm();
    msg("Google認証を準備しています。もう一度押してください。");
    return;
  }
  const generation=++authGeneration;authPending=true;update();
  const done=()=>{if(generation!==authGeneration)return false;authPending=false;update();return true;};
  try {
    google.accounts.oauth2.initTokenClient({
      client_id: config.client,
      scope,
      callback: async r => {
        if(!done())return;
        if (r.error || !r.access_token || !Number.isFinite(Number(r.expires_in)) || Number(r.expires_in)<=30 || !google.accounts.oauth2.hasGrantedAllScopes(r, scope)) {
          msg("Google Driveへのアクセス許可が必要です。");
          return;
        }
        token = r.access_token;
        expires = Date.now() + Number(r.expires_in || 0) * 1000;
        const retained=rememberSession();
        update();
        if(!retained)msg("認証は成功しましたが、端末に接続情報を保持できませんでした。");
        if (config.data && config.events) {el("drive-settings").open=false;await sync();}
        else {
          settingsShow();
          msg(config.data ? "接続しました。ステップ4で送信用フォルダを選んでください。" : "接続しました。ステップ3で受信用ファイルを選んでください。");
        }
      },
      error_callback: () => {if(done())msg("認証が中断されました。再接続ボタンで再試行できます。");}
    }).requestAccessToken({prompt: ""});
  } catch (e) { if(done())msg(errorText(e)); }
  // Some browsers report no callback when a popup closes. Allow a later explicit retry.
  setTimeout(()=>{if(generation===authGeneration&&authPending){authGeneration++;authPending=false;update();msg("接続を確認できませんでした。必要なら再接続してください。");}},120000);
}
el("drive-login").onclick=authorizeDrive;
el("renew-drive").onclick=authorizeDrive;

el("drive-pick-data").onclick = () => choose("data");
el("drive-pick-events").onclick = () => choose("events");
el("drive-disconnect").onclick = () => {
  const old = token;
  revokeLocal();
  if (old && globalThis.google?.accounts?.oauth2) google.accounts.oauth2.revoke(old, () => {});
  window.NXMobileNoticeIssue?.(null);
  msg("接続を解除しました。端末のキャッシュ・未送信操作は保持します。");
};

async function sha256(text) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function acknowledge(batch, receipt) {
  if (!receipt || receipt.sha256 !== batch.sha) return false;
  if (receipt.invalid || receipt.applied + receipt.duplicate !== batch.ids.length) {
    throw Error("PCが一部の評価を受理できませんでした。未確認の操作を保持しています。PC側のログを確認してください。");
  }
  const ids = new Set(batch.ids);
  writes = writes.then(async () => {
    const onlyObservations=events.filter(e=>ids.has(e.id)).every(e=>e.kind==="timeline_observation");
    const next = events.filter(e => !ids.has(e.id));
    await store("events", next);
    events = next;
    await store("drive-outbox", null);
    if(!onlyObservations||selected==="me")render();
  });
  await writes;
  return true;
}

async function upload(batch) {
  if (batch.folder !== config.events) throw Error("送信待ちの評価があります。元のeventsフォルダを選択してください。");
  const boundary = "nexus_" + crypto.randomUUID().replaceAll("-", "");
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({id: batch.fileId, name: batch.name, parents: [batch.folder], mimeType: "application/json"})}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${batch.text}\r\n--${boundary}--\r\n`;
  try {
    await request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {method: "POST", headers: {"Content-Type": `multipart/related; boundary=${boundary}`}, body});
  } catch (e) {
    if (!String(e.message).includes("HTTP 409")) throw e;
    const m = await meta(batch.fileId);
    if (m.name !== batch.name || !m.parents?.includes(batch.folder)) throw e;
    const response = await request(`${endpoint}/${idPath(batch.fileId)}?alt=media`);
    if (await sha256(await response.text()) !== batch.sha) throw Error("送信済みファイルの内容が一致しません。");
  }
  batch.sent = true;
  await store("drive-outbox", batch);
}

async function sync() {
  if (running || authPending) return;
  if (!connected() || !config.data) return;
  const reason=syncBlock();if(reason){msg(reason);update();return;}
  running = true;
  syncAbort = new AbortController();
  update();
  try {
    const m = await meta(config.data);
    if (m.trashed || m.name !== "NEXUS_Mobile_Data.json" || Number(m.size) > 20000000) throw Error("同期データを再選択してください。");
    const revision=snapshot._nexusDriveRevision;
    if (!m.version || revision?.id!==config.data || revision.version!==String(m.version)) {
      const response = await request(`${endpoint}/${idPath(config.data)}?alt=media`);
      await readSnapshot(await response.blob(),m.version?{id:config.data,version:String(m.version)}:null);
    }
    downloaded = {id: config.data, version: m.version, snapshot};
    let batch = await store("drive-outbox");
    if (batch && await acknowledge(batch, snapshot.receipts?.[batch.name])) batch = null;
    await writes;
    if (!config.events) {
      window.NXMobileNoticeIssue?.({title:"送信用フォルダが未設定",summary:"PCにメモ・TODOの変更を送るには、設定・同期から送信用フォルダを選択してください。"});
      msg("PCからの受信のみ完了。メモ・TODOをPCに送るにはステップ4の送信用フォルダを選んでください。");
      return;
    }
    if (!batch && events.length) {
      const folder = await meta(config.events);
      if (folder.trashed || folder.name !== "events" || folder.mimeType !== "application/vnd.google-apps.folder" || !folder.parents?.some(x => m.parents?.includes(x))) {
        throw Error("同期データとeventsフォルダの場所が一致しません。");
      }
      const items=[];let bytes=32;const encoder=new TextEncoder();
      for(const event of events.slice(0,500)){const size=encoder.encode(JSON.stringify(event)).length+1;if(bytes+size>2100000)break;items.push(event);bytes+=size;}
      if(!items.length)throw Error('未送信の操作が大きすぎます。PC側で確認してください。');
      const text = JSON.stringify({version: 1, events: items});
      const generated = await (await request(`${endpoint}/generateIds?count=1&space=drive&type=files`)).json();
      if (!generated.ids?.[0]) throw Error("DriveのファイルIDを取得できませんでした。");
      batch = {ids: items.map(e => e.id), text, sha: await sha256(text), name: `NEXUS_Mobile_Feedback-${crypto.randomUUID()}.json`, folder: config.events, fileId: generated.ids[0], sent: false};
      await store("drive-outbox", batch);
    }
    if (batch && !batch.sent) await upload(batch);
    window.NXMobileNoticeIssue?.(null);
    msg(batch ? `Driveへ送信済み：${batch.ids.length}件。PCの取り込み確認を待っています。` : `同期完了 ${new Date().toLocaleTimeString("ja-JP")}`);
  } catch (e) {
    if(!syncBlock()&&!syncAbort?.signal.aborted)window.NXMobileNoticeIssue?.({title:connected()?"同期に失敗しました":"Driveへの再接続が必要です",summary:"設定・同期で詳細を確認してください。未送信の操作は端末に保持します。"});
    msg(syncBlock() || (syncAbort?.signal.aborted ? '同期を中断しました。次回再試行します。' : errorText(e)));
  } finally {
    const interrupted=syncAbort?.signal.aborted;
    syncAbort=null;
    running = false;
    update();
    if(interrupted && !syncBlock() && !document.hidden)queueMicrotask(sync);
  }
}

autoBind();
function autoBind() {
  const syncNow = () => {
    if (!validConfig(config)) { settingsShow(); msg("ステップ1の設定を保存してください。"); return; }
    const reason=syncBlock();if(reason){msg(reason);return;}
    if (!connected()) { el("drive-login").click(); return; }
    if (!config.data || !config.events) { settingsShow(); msg(config.data ? "ステップ4で送信用フォルダを選んでください。" : "ステップ3で受信用ファイルを選んでください。"); return; }
    sync();
  };
  el("drive-refresh").onclick = syncNow;
  el("settings-sync-now").onclick = syncNow;
  el("setup-sync-now").onclick = syncNow;
  el("settings-drive-login").onclick = authorizeDrive;
  let pull = null, refreshing = false, hideTimer;
  const pullStatus = el('pull-status'), announcement=el('pull-announcement');
  const threshold=64, maxDistance=88;
  function showPull(phase, distance=0, message=''){
    pullStatus.dataset.phase=phase;
    pullStatus.style.setProperty('--pull-height',`${distance}px`);
    pullStatus.style.setProperty('--pull-angle',`${Math.min(1,distance/threshold)*180}deg`);
    pullStatus.style.setProperty('--pull-opacity',String(Math.min(1,distance/32)));
    el('pull-message').textContent=message;
  }
  function resetPull(){pull=null;if(!refreshing)showPull('idle');}
  function startPull(e){
    if(refreshing || running || e.touches.length!==1 || window.scrollY>2 ||
       document.querySelector('dialog[open]') || !e.target.closest('#content,.app-header') ||
       e.target.closest('button,input,textarea,select,summary,a,label,[contenteditable]'))return;
    clearTimeout(hideTimer);showPull('idle');
    pull={x:e.touches[0].clientX,y:e.touches[0].clientY,d:0,active:false};
  }
  function movePull(e){
    if(!pull)return;
    if(e.touches.length!==1){resetPull();return;}
    const t=e.touches[0], dx=t.clientX-pull.x, dy=t.clientY-pull.y;
    if(!pull.active){
      if(window.scrollY>2 || dy<-8 || (Math.abs(dx)>10 && Math.abs(dx)>dy)){resetPull();return;}
      if(dy<12 || dy<Math.abs(dx)*1.2)return;
      pull.active=true;
    }
    if(e.cancelable)e.preventDefault();
    pull.d=Math.max(0,Math.min(maxDistance,(dy-8)*.58));
    showPull(pull.d>=threshold?'armed':'pulling',pull.d);
  }
  function showPullMessage(message){
    announcement.textContent=message;
    showPull('message',54,message);
    hideTimer=setTimeout(()=>showPull('idle'),2600);
  }
  async function endPull(){
    const refresh=pull?.active && pull.d>=threshold;
    pull=null;
    if(!refresh || running){resetPull();return;}
    const reason=syncBlock();
    if(reason){msg(reason);showPullMessage(reason);return;}
    if(!connected()){
      showPullMessage('Driveへの接続が必要です。');
      if(validConfig(config))el('drive-login').click();else msg('Drive 同期設定を完了してください。');
      return;
    }
    if(!config.data){msg('同期データを選択してください。');showPullMessage('同期データを選択してください。');return;}
    refreshing=true;showPull('refreshing',54);announcement.textContent='同期中';
    try{await sync();}finally{
      refreshing=false;
      announcement.textContent=el('drive-status').textContent;
      const status=el('drive-status').textContent;
      if(status.startsWith('同期完了') || status.startsWith('Driveへ送信済み') || status.startsWith('PCからの受信のみ完了'))showPull('idle');
      else showPullMessage(status);
    }
  }
  document.addEventListener('touchstart',startPull,{passive:true});
  document.addEventListener('touchmove',movePull,{passive:false});
  document.addEventListener('touchend',endPull,{passive:true});
  document.addEventListener('touchcancel',resetPull,{passive:true});
}

onFeedbackSaved = kind => { showPending(); if(kind==="timeline")return; clearTimeout(queuedTimer); queuedTimer = setTimeout(sync, 1500); };
const syncPolicyReady=loadSyncPolicy();
Promise.all([readerReady,syncPolicyReady]).then(async () => {
  await loadConfig();
  protectStorage();
  el("drive-client").value = config.client || "";
  el("drive-key").value = config.key || "";
  el("drive-project").value = config.project || "";
  if (validConfig(config)) {
    warm();
    if(restoreSession()){update();msg('接続を復元しました。');if(config.data)await sync();}
    else {if(config.data&&config.events)window.NXMobileNoticeIssue?.({title:"Driveへの再接続が必要です",summary:"接続の有効期限を確認してください。保存済みデータは端末で利用できます。"});msg(config.data && config.events ? `初回設定は保存済みです。「再接続」で同期を再開できます。${events.length ? ` 未送信・確認待ち：${events.length}件。` : ""}` : "初回の連携設定を完了してください。");}
  } else {
    el("drive-settings").open = true;
    if(!el("settings-drawer").open)el("settings-drawer").showModal();
    msg("Drive 同期設定を入力してください。");
  }
  update();
  if(validConfig(config) && config.data && config.events) el("drive-settings").open = false;
}).catch(() => msg("端末の保存領域を開けませんでした。"));
setInterval(() => {
  if (token && !connected()) {
    if(!authPending){revokeLocal();
    window.NXMobileNoticeIssue?.({title:"Driveの接続期限が切れました",summary:"再接続すると同期を再開できます。メモ・TODOは端末で利用できます。"});
    msg("Driveの接続期限が切れました。再接続で同期を再開できます。メモ・TODOはそのまま利用できます。");}
  } else if (!document.hidden && navigator.onLine && !document.querySelector(".org-dialog[open]") && document.activeElement?.tagName !== "TEXTAREA") {
    sync();
  }
}, 120000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (token && !connected()) {
    if(!authPending){revokeLocal();
    window.NXMobileNoticeIssue?.({title:"Driveの接続期限が切れました",summary:"再接続すると同期を再開できます。メモ・TODOは端末で利用できます。"});
    msg("Driveの接続期限が切れました。再接続で同期を再開できます。メモ・TODOはそのまま利用できます。");}
  } else if (connected() && !document.querySelector(".org-dialog[open]") && document.activeElement?.tagName !== "TEXTAREA") {
    sync();
  }
});
window.addEventListener("online", networkChanged);
window.addEventListener("offline", networkChanged);
connection()?.addEventListener?.('change',networkChanged);
})();
