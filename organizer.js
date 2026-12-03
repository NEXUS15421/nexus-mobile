/* Shared local-only organizer controls; all user text inserted as text nodes. */
(() => {
  const el=(tag,text,parent,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const button=(text,parent,fn)=>{const n=el('button',text,parent);n.type='button';n.onclick=fn;return n;};
  const days=['月','火','水','木','金','土','日'];
  const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const occurrence=(r,day=today())=>{if(r.start&&r.start>day)return null;if(r.repeat==='once')return 'once';if(r.repeat==='daily')return day;return r.repeat==='weekly'&&r.weekdays.includes((new Date(day+'T00:00:00Z').getUTCDay()+6)%7)?day:null;};
  const due=(r,day=today())=>{const o=occurrence(r,day);return o!==null&&!r.completed.includes(o);};
  const order=(a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99')||(a.start||'').localeCompare(b.start||'')||a.title.localeCompare(b.title,'ja');
  const schedule=r=>[r.repeat==='daily'?'毎日':r.repeat==='weekly'?r.weekdays.map(x=>days[x]).join('・')+'曜日':r.start||'期限なし',r.time,r.repeat!=='once'&&r.start?'開始 '+r.start:''].filter(Boolean).join(' · ');
  function line(parent,r,change,edit,compact=false){
    const wrap=el('div',null,parent,'org-line'),occ=occurrence(r), done=occ!==null&&r.completed.includes(occ), label=el('label',null,wrap,'org-check');
    const cb=el('input',null,label);cb.type='checkbox';cb.checked=done;cb.disabled=occ===null;cb.setAttribute('aria-label',r.title+' の完了');
    const content=el('span',null,label,'org-text');el('strong',r.title,content,done?'org-done':'');if(!compact)el('small',schedule(r),content);
    else if(r.time)el('small',r.time,content);
    if(occ!==null)cb.onchange=async()=>{cb.disabled=true;const before=!cb.checked;try{if(!await change({action:'complete',id:r.id,revision:r.revision,occurrence:occ,active:cb.checked}))cb.checked=before;}catch(e){cb.checked=before;alert(e.message||"保存できませんでした。");}finally{cb.disabled=false;}};
    if(edit)button('編集',wrap,()=>edit(r));return wrap;
  }
  function dialog(title,submit,remove){
    const d=el('dialog',null,document.body,'org-dialog');const header=el('div',null,d,'org-toolbar');el('h2',title,header);const form=el('form',null,d,'org-form');const status=el('p','',form,'org-status');status.setAttribute('role','status');let busy=false,dirty=false;
    form.addEventListener('input',()=>dirty=true);const close=()=>{if(!busy&&(!dirty||confirm('保存していない変更を破棄しますか？')))d.close();};button('閉じる',header,close);d.addEventListener('cancel',e=>{e.preventDefault();close();});d.addEventListener('close',()=>d.remove(),{once:true});
    const controls=el('div',null,form,'org-toolbar');const save=el('button','保存',controls);save.type='submit';
    const run=async(fn)=>{if(busy)return;busy=true;save.disabled=true;status.textContent='保存中…';try{if(await fn()){dirty=false;d.close();}else status.textContent='保存できませんでした。入力は保持しています。';}catch(e){status.textContent=e.message||'保存できませんでした。';}finally{busy=false;save.disabled=false;}};
    form.onsubmit=e=>{e.preventDefault();run(submit);};if(remove)button('削除',controls,()=>{if(confirm('削除しますか？'))run(remove);});
    return {d,form,status,controls,show(){form.append(status,controls);d.showModal();}};
  }
  function input(parent,label,type,value){const l=el('label',label,parent,'org-field'),n=el('input',null,l);n.type=type;n.value=value||'';return n;}
  function taskEditor(row,change){
    let title,repeat,start,time,week;const ui=dialog(row?'TODOを編集':'新しいTODO',()=>{const weekdays=week.filter(x=>x.checked).map(x=>Number(x.value));if(repeat.value==='weekly'&&!weekdays.length)throw Error('曜日を1つ以上選択してください。');if(repeat.value==='once'&&time.value&&!start.value)throw Error('時刻を設定する場合は日付を指定してください。');return change({action:row?'save':'create',...(row?{id:row.id,revision:row.revision}:{}),title:title.value,repeat:repeat.value,start:start.value,time:time.value,weekdays});},row?()=>change({action:'delete',id:row.id,revision:row.revision}):null);
    title=input(ui.form,'やること','text',row?.title);title.required=true;title.maxLength=200;
    const l=el('label','繰り返し',ui.form,'org-field');repeat=el('select',null,l);repeat.setAttribute('aria-label','繰り返し');for(const [value,text] of [['once','一回限り'],['daily','毎日'],['weekly','曜日指定']]){const o=el('option',text,repeat);o.value=value;}repeat.value=row?.repeat||'once';
    const w=el('div',null,ui.form,'org-week');week=days.map((day,i)=>{const l=el('label',null,w);const cb=el('input',null,l);cb.type='checkbox';cb.value=String(i);cb.checked=row?.weekdays?.includes(i)||false;l.append(document.createTextNode(day));return cb;});
    start=input(ui.form,'日付／繰り返し開始日（任意）','date',row?.start);time=input(ui.form,'時刻（任意・日本時間）','time',row?.time);const toggle=()=>w.hidden=repeat.value!=='weekly';repeat.onchange=toggle;toggle();ui.show();
  }
  function memoEditor(row,change){let title,body,pinned;const ui=dialog(row?'メモを編集':'新しいメモ',()=>{if(new TextEncoder().encode(body.value).length>500000)throw Error('本文は500KB以内です。');return change({action:row?'save':'create',...(row?{id:row.id,revision:row.revision}:{}),title:title.value,body:body.value,pinned:pinned.checked});},row?()=>change({action:'delete',id:row.id,revision:row.revision}):null);title=input(ui.form,'タイトル','text',row?.title==='無題'?'':row?.title);title.maxLength=200;const l=el('label','本文',ui.form,'org-field');body=el('textarea',null,l);body.rows=9;body.value=row?.body||'';const p=el('label',null,ui.form,'org-check');pinned=el('input',null,p);pinned.type='checkbox';pinned.checked=Boolean(row?.pinned);p.append(document.createTextNode('固定する'));ui.show();}
  function taskList(parent,rows,change,opts={}){parent.replaceChildren();const toolbar=el('div',null,parent,'org-toolbar');el('h3',opts.compact?'今日のTODO':'やることリスト',toolbar);if(opts.compact){if(opts.open)button('すべて見る',toolbar,opts.open);if(opts.memo)button('メモ',toolbar,opts.memo);}else button('＋ 新規TODO',toolbar,()=>taskEditor(null,change));const pending=rows.filter(r=>due(r)).sort(order), all=rows.filter(r=>!due(r)).sort(order);const list=el('div',null,parent,'org-items');if(!pending.length)el('p','今日の未完了TODOはありません。',list,'org-muted');for(const r of (opts.compact?pending.slice(0,4):pending))line(list,r,change,opts.compact?null:r=>taskEditor(r,change),opts.compact);if(opts.compact){if(pending.length>4)el('small',`ほか ${pending.length-4}件`,parent,'org-muted');return;}const details=el('details',null,parent,'org-other');el('summary',`完了・今後の予定 (${all.length})`,details);for(const r of all)line(details,r,change,r=>taskEditor(r,change));}
  function memoList(parent,rows,change){parent.replaceChildren();const toolbar=el('div',null,parent,'org-toolbar');el('h2','メモ',toolbar);button('＋ 新規メモ',toolbar,()=>memoEditor(null,change));const search=el('input',null,parent);search.type='search';search.placeholder='メモを検索';search.setAttribute('aria-label','メモ検索');const grid=el('div',null,parent,'org-memo-grid');const draw=()=>{grid.replaceChildren();const filtered=rows.filter(r=>(r.title+'\n'+r.body).toLowerCase().includes(search.value.toLowerCase())).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.modified||'').localeCompare(a.modified||''));for(const r of filtered){const card=button('',grid,()=>memoEditor(r,change));card.className='org-memo-card';el('strong',(r.pinned?'◆ ':'')+(r.title||'無題'),card);el('p',r.body||'（空のメモ）',card);}if(!filtered.length)el('p','メモがありません。',grid,'org-muted');};search.oninput=draw;draw();}
  window.NXOrganizer={today,occurrence,due,taskList,memoList,taskEditor,memoEditor};
})();
