"use strict";
const byId = id => document.getElementById(id);
const tabs = {feed:"タイムライン",tips:"TIPS",news:"ニュース",library:"ライブラリ",me:"マイページ"};
let selected="feed", snapshot={news:[],personas:[]}, events=[], syncFolder=null;
let writes=Promise.resolve();
let onFeedbackSaved=()=>{};
const drafts=new Map();
const db = new Promise((resolve,reject)=>{
  const request=indexedDB.open("nexus-mobile-reader",1);
  request.onupgradeneeded=()=>request.result.createObjectStore("reader");
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});
async function store(key,value) {
  const database=await db, writing=value!==undefined;
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction("reader",writing?"readwrite":"readonly");
    const items=transaction.objectStore("reader");
    const request=writing?items.put(value,key):items.get(key);
    transaction.oncomplete=()=>resolve(request.result);
    transaction.onerror=()=>reject(transaction.error);
    transaction.onabort=()=>reject(transaction.error);
  });
}
function element(tag,text,parent) {
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(parent)parent.append(node);
  return node;
}
function eventFor(doc,author,kind,active,note) {
  writes=writes.then(()=>recordEvent(doc,author,kind,active,note));
  return writes;
}
async function recordEvent(doc,author,kind,active,note) {
  if(events.length>=500){byId("status").textContent="評価500件を書き出し、PCで取り込んでください。";return}
  const next=[...events,{id:crypto.randomUUID(),doc,author,kind,active,...(note===undefined?{}:{note})}];
  try {
    await store("events",next);events=next;render();onFeedbackSaved();
  } catch {byId("status").textContent="操作を端末に保存できませんでした。"}
}
function stateFor(doc,author,kind){
  const current=events.findLast(row=>(kind==="follow"||row.doc===doc)&&row.author===author&&row.kind===kind);
  if(current)return current.active;
  if(kind==="follow")return (snapshot.follows||[]).includes(author);
  return Boolean(snapshot.feedback?.find(row=>row.doc===doc&&row.author===author)?.flags?.includes(kind));
}
function controls(parent,doc,author) {
  for(const [kind,label] of Object.entries({like:"いいね",save:"保存",...(author==="article"?{read:"既読"}:{follow:"フォロー"})})){
    const current=stateFor(doc,author,kind);
    const button=element("button",label,parent);
    button.setAttribute("aria-pressed",String(current));
    button.onclick=()=>eventFor(doc,author,kind,!current);
  }
  const details=element("details","",parent);
  element("summary","メモ",details);
  const draftKey=JSON.stringify([doc,author]);
  const memo=element("textarea",drafts.get(draftKey) ?? events.findLast(row=>row.doc===doc&&row.author===author&&row.kind==="note")?.note ?? snapshot.feedback?.find(row=>row.doc===doc&&row.author===author)?.note,details);
  memo.maxLength=500;memo.setAttribute("aria-label","メモ");
  if(drafts.has(draftKey))details.open=true;
  memo.oninput=()=>drafts.set(draftKey,memo.value);
  element("button","メモを保存",details).onclick=()=>{drafts.delete(draftKey);eventFor(doc,author,"note",Boolean(memo.value.trim()),memo.value.trim());};
}
function render() {
  const content=byId("content");
  content.replaceChildren();
  for(const button of byId("tabs").children)button.setAttribute("aria-pressed",String(button.dataset.tab===selected));
  if(selected==="me"){
    for(const persona of snapshot.personas){
      const profile=element("article","",content);
      element("h2",persona.name,profile);element("p",persona.profile,profile);
      if(Array.isArray(persona.growth))for(const row of persona.growth)element("p","記憶統合 "+row.created,profile);
    }
    element("button","取り込み確認済みの評価をクリア",content).onclick=async()=>{
      if(await store("drive-outbox")){byId("status").textContent="Driveへの同期確認待ちです。削除できません。";return;}
      if(!confirm("PCで取り込み済みの評価を端末から削除しますか。未送信の操作も消えます。"))return;
      await store("events",[]);events=[];render();
    };
  } else {
    const saved=new Set((snapshot.feedback||[]).filter(row=>row.flags.includes("save")).map(row=>row.doc+"\t"+row.author));
    for(const row of events)if(row.kind==="save") {
      const key=row.doc+"\t"+row.author;
      if(row.active)saved.add(key);else saved.delete(key);
    }
    for(const row of snapshot.news){
      if(selected==="tips"&&!row.tip)continue;
      if(selected==="library"&&![...saved].some(key=>key.startsWith(row.id+"\t")))continue;
      const article=element("article","",content);
      element("h2",row.title,article);element("time",row.date,article);
      element("p",selected==="tips"?row.tip:row.text,article);
      if(selected==="tips")continue;
      controls(article,row.id,"article");
      if(selected==="feed"||selected==="library")for(const author of row.personas||[]){
        const section=element("section","",article);
        element("strong",author.name+" · 仮想ユーザー",section);
        if(author.reply_to)element("p",author.reply_to.name+"への返信",section);
        if(author.quote_of)element("blockquote",author.quote_of.name+" · "+author.quote_of.text,section);
        element("p",author.text,section);controls(section,row.id,author.id);
      }
    }
  }
  if(!content.childElementCount)element("p","表示できる資料はありません。",content);
  byId("save").disabled=!events.length;
}
for(const [key,label] of Object.entries(tabs)){
  const button=element("button",label,byId("tabs"));
  button.dataset.tab=key;button.onclick=()=>{selected=key;render()};
}
async function readSnapshot(file) {
  if(file.size>20_000_000)throw new Error();
  const data=JSON.parse(await file.text());
  if(data.version!==1||!Array.isArray(data.news)||!Array.isArray(data.personas)||
      data.news.some(row=>!row||typeof row.id!=="string"||typeof row.title!=="string"||
        !Array.isArray(row.personas)||row.personas.some(person=>!person||typeof person.id!=="string"))||
      data.personas.some(row=>!row||typeof row.name!=="string")||
      (data.feedback!==undefined&&(!Array.isArray(data.feedback)||data.feedback.some(row=>!row||typeof row.doc!=="string"||typeof row.author!=="string"||!Array.isArray(row.flags))))||
      (data.follows!==undefined&&!Array.isArray(data.follows)))throw new Error("同期データの形式を確認してください。");
  if(JSON.stringify(data)!==JSON.stringify(snapshot)){await store("snapshot",data);snapshot=data;render();}byId("status").textContent="同期データを読み込みました。";
}
byId("import").onchange=async event=>{
  const file=event.target.files[0];
  if(!file)return;
  try{await readSnapshot(file)}
  catch{byId("status").textContent="NEXUS_Mobile_Data.json を読み込めませんでした。"}
  event.target.value="";
};
if(globalThis.showDirectoryPicker){
  const connect=byId("connect");
  connect.hidden=false;
  connect.onclick=async()=>{
    try{
      if(!syncFolder||await syncFolder.requestPermission({mode:"readwrite"})!=="granted")
        syncFolder=await showDirectoryPicker({mode:"readwrite"});
      await store("sync-folder",syncFolder);
      await refreshFolder();
    }catch(error){if(error.name!=="AbortError")byId("status").textContent="同期フォルダを読み込めませんでした。"}
  };
}
async function refreshFolder() {
  const handle=await syncFolder.getFileHandle("NEXUS_Mobile_Data.json");
  await readSnapshot(await handle.getFile());
}
byId("save").onclick=async()=>{
  const name="NEXUS_Mobile_Feedback-"+crypto.randomUUID()+".json";
  const blob=new Blob([JSON.stringify({version:1,events})],{type:"application/json"});
  if(syncFolder){
    try{
      if(await syncFolder.requestPermission({mode:"readwrite"})==="granted"){
        const inbox=await syncFolder.getDirectoryHandle("events",{create:true});
        const file=await inbox.getFileHandle(name,{create:true});
        const writer=await file.createWritable();await writer.write(blob);await writer.close();
        byId("status").textContent="同期フォルダに書き出しました。";return;
      }
    }catch(error){if(error.name==="AbortError")return}
  }
  if(globalThis.showSaveFilePicker){
    try{
      const file=await showSaveFilePicker({suggestedName:name});
      const writer=await file.createWritable();await writer.write(blob);await writer.close();return;
    }catch(error){if(error.name==="AbortError")return}
  }
  const url=URL.createObjectURL(blob), link=element("a");
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
const readerReady=Promise.all([store("snapshot"),store("events"),store("sync-folder")]).then(async([data,feedback,folder])=>{
  if(data)snapshot=data;if(feedback)events=feedback;render();
  if(folder){
    syncFolder=folder;
    if(await folder.queryPermission({mode:"readwrite"})==="granted")await refreshFolder();
  }
}).catch(()=>{byId("status").textContent="端末のオフライン保存を利用できません。";render()});
if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
