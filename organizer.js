/* Shared local-only organizer controls; all user text inserted as text nodes. */
(() => {
  const el=(tag,text,parent,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const button=(text,parent,fn)=>{const n=el('button',text,parent);n.type='button';n.onclick=fn;return n;};
  function pinIcon(parent){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('aria-hidden','true');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');for(const d of ['M16 3l5 5-3 1-4 4 1 4-3 3-8-8 3-3 4 1 4-4z','M8 16l-5 5']){const p=document.createElementNS(ns,'path');p.setAttribute('d',d);svg.append(p);}parent.append(svg);return svg;}
  const days=['月','火','水','木','金','土','日'];
  const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const occurrence=(r,day=today())=>{if(r.start&&r.start>day)return null;if(r.repeat==='once')return 'once';if(r.repeat==='daily')return day;return r.repeat==='weekly'&&r.weekdays.includes((new Date(day+'T00:00:00Z').getUTCDay()+6)%7)?day:null;};
  const due=(r,day=today())=>{const o=occurrence(r,day);return o!==null&&!r.completed.includes(o);};
  const order=(a,b)=>(a.deadline||'9999-99-99').localeCompare(b.deadline||'9999-99-99')||(a.time||'99:99').localeCompare(b.time||'99:99')||(a.start||'').localeCompare(b.start||'')||a.title.localeCompare(b.title,'ja');
  const schedule=r=>[r.repeat==='daily'?'毎日':r.repeat==='weekly'?r.weekdays.map(x=>days[x]).join('・')+'曜日':r.deadline?'期限 '+r.deadline:r.start||'期限なし',r.time,r.repeat!=='once'&&r.start?'開始 '+r.start:''].filter(Boolean).join(' · ');
  // Local extraction: only a single unambiguous full date in a deadline/reminder context.
  function candidate(text){
    const raw=String(text||'').normalize('NFKC');
    if(!/(?:まで|期限|締[め切]切?|締切|リマインド|忘れず|忘れないよう|提出日|登録日)/u.test(raw))return null;
    const dates=new Set();
    for(const m of raw.matchAll(/(?<![0-9])([0-9]{4})(?:[年\/.-])([0-9]{1,2})(?:[月\/.-])([0-9]{1,2})(?:日)?(?![0-9])/gu)){
      const d=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');const t=new Date(d+'T00:00:00Z');
      if(!Number.isFinite(+t)||t.toISOString().slice(0,10)!==d)return null;dates.add(d);
    }
    if(dates.size!==1)return null;return [...dates][0];
  }
  const daysUntil=(date,day=today())=>Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000);
  const deadlineLabel=d=>{const n=daysUntil(d);return n<0?`${-n}日超過`:n===0?'今日が期限':`あと${n}日`;};
  function memoSeed(m){const deadline=candidate(m.title+'\n'+m.body);if(!deadline)return null;const title=(m.title&&m.title!=='無題'?m.title:m.body.replace(/\s+/g,' ').trim()).slice(0,200);return {title,deadline,source_memo_id:m.id};}
  function completionEffect(rect){
    const fx=el('div','✓',document.body,'org-complete-fx');fx.setAttribute('role','status');fx.setAttribute('aria-label','タスクを完了しました');
    fx.style.left=(rect.left+rect.width/2)+'px';fx.style.top=(rect.top+rect.height/2)+'px';setTimeout(()=>fx.remove(),950);
  }
  function reminderCount(tasks,memos){const linked=new Set(tasks.map(r=>r.source_memo_id).filter(Boolean));return tasks.filter(r=>r.deadline&&r.repeat==='once'&&!r.completed.includes('once')&&daysUntil(r.deadline)<=7).length+memos.filter(m=>!linked.has(m.id)&&memoSeed(m)).length;}
  function reminders(parent,tasks,memos,change,opts={}){
    const alerts=tasks.filter(r=>r.deadline&&r.repeat==='once'&&!r.completed.includes('once')).sort(order);
    const linked=new Set(tasks.map(r=>r.source_memo_id).filter(Boolean));
    const suggestions=memos.filter(m=>!linked.has(m.id)).map(m=>({m,seed:memoSeed(m)})).filter(x=>x.seed).sort((a,b)=>a.seed.deadline.localeCompare(b.seed.deadline));
    const shown=opts.compact?alerts.filter(r=>daysUntil(r.deadline)<=7).slice(0,3):alerts;
    const proposed=opts.compact?suggestions.slice(0,2):suggestions;
    if(!shown.length&&!proposed.length)return;
    const panel=el('section',null,parent,'org-reminders');el('h4','リマインダー',panel);
    for(const r of shown){const row=el('div',null,panel,'org-reminder-row');const info=el('div',null,row);el('strong',r.title,info);el('small',r.deadline+' · '+deadlineLabel(r.deadline),info,daysUntil(r.deadline)<=0?'org-urgent':'org-due');}
    for(const {m,seed} of proposed){const row=el('div',null,panel,'org-reminder-row org-suggestion');const info=el('div',null,row);el('strong',seed.title,info);el('small','メモから期限候補 '+seed.deadline+' · '+deadlineLabel(seed.deadline),info);if(m.body&&m.title!=='無題')el('small',m.body.replace(/\s+/g,' ').slice(0,120),info);button('確認・登録',row,()=>taskEditor(null,change,seed));}
    if(opts.compact&&suggestions.length>proposed.length)el('small',`ほか ${suggestions.length-proposed.length} 件の期限候補`,panel,'org-muted');
  }
  function line(parent,r,change,edit,compact=false){
    const wrap=el('div',null,parent,'org-line'),occ=occurrence(r), done=occ!==null&&r.completed.includes(occ), label=el('label',null,wrap,'org-check');
    const cb=el('input',null,label);cb.type='checkbox';cb.checked=done;cb.disabled=occ===null;cb.setAttribute('aria-label',r.title+' の完了');
    const content=el('span',null,label,'org-text');el('strong',r.title,content,done?'org-done':'');if(!compact)el('small',schedule(r),content);
    else if(r.deadline||r.time)el('small',[r.deadline?deadlineLabel(r.deadline):'',r.time].filter(Boolean).join(' · '),content);
    if(occ!==null)cb.onchange=async()=>{cb.disabled=true;const before=!cb.checked, active=cb.checked, rect=cb.getBoundingClientRect();try{if(!await change({action:'complete',id:r.id,revision:r.revision,occurrence:occ,active}))cb.checked=before;else if(active)completionEffect(rect);}catch(e){cb.checked=before;alert(e.message||"保存できませんでした。");}finally{cb.disabled=false;}};
    if(edit)button('編集',wrap,()=>edit(r));return wrap;
  }
  function dialog(title,submit,remove,options={}){
    const d=el('dialog',null,document.body,'org-dialog');const header=el('div',null,d,'org-toolbar');el('h2',title,header);const actions=el('div',null,header,'org-editor-actions');const form=el('form',null,d,'org-form');const status=el('p','',form,'org-status');status.setAttribute('role','status');let busy=false,dirty=false,closing=false,opening=null;
    const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sourceRect=options.origin?.getBoundingClientRect();
    function targetRect(){const current=options.id&&Array.from(document.querySelectorAll('.org-memo-card')).find(x=>x.dataset.memoId===options.id);const origin=current||options.origin;return origin?.isConnected?origin.getBoundingClientRect():sourceRect;}
    function morphFrame(rect){const box=d.getBoundingClientRect();if(!rect||!box.width||!box.height)return {opacity:0,transform:'scale(.94)'};return {opacity:.35,transform:`translate(${rect.left+rect.width/2-box.left-box.width/2}px,${rect.top+rect.height/2-box.top-box.height/2}px) scale(${Math.max(.12,Math.min(1,rect.width/box.width))},${Math.max(.12,Math.min(1,rect.height/box.height))})`};}
    async function finishClose(){if(closing)return;closing=true;opening?.cancel();if(options.memo&&!reduced()&&d.animate){d.classList.add('is-closing');try{await d.animate([{opacity:1,transform:'none'},morphFrame(targetRect())],{duration:220,easing:'cubic-bezier(.4,0,.8,.2)',fill:'forwards'}).finished;}catch(_){} }if(d.open)d.close();}
    if(options.memo)d.classList.add('memo-editor');
    form.addEventListener('input',()=>dirty=true);const close=()=>{if(!busy&&!closing&&(!dirty||confirm('保存していない変更を破棄しますか？')))finishClose();};const closeButton=button('閉じる',actions,close);d.addEventListener('cancel',e=>{e.preventDefault();close();});d.addEventListener('close',()=>{d.remove();const origin=options.id&&Array.from(document.querySelectorAll('.org-memo-card')).find(x=>x.dataset.memoId===options.id);(origin||options.origin)?.focus({preventScroll:true});},{once:true});
    const controls=el('div',null,form,'org-toolbar');const save=button('保存',actions,()=>form.requestSubmit());save.className='org-editor-save';actions.insertBefore(save,closeButton);
    const run=async(fn)=>{if(busy||closing)return;busy=true;save.disabled=true;closeButton.disabled=true;status.textContent='保存中…';try{if(await fn()){dirty=false;await finishClose();}else status.textContent='保存できませんでした。入力は保持しています。';}catch(e){status.textContent=e.message||'保存できませんでした。';}finally{busy=false;save.disabled=false;closeButton.disabled=false;}};
    form.onsubmit=e=>{e.preventDefault();run(submit);};if(remove)button('削除',controls,()=>{if(confirm('削除しますか？'))run(remove);});
    return {d,form,status,controls,actions,save,markDirty(){dirty=true;},show(){form.append(status,controls);closeButton.setAttribute('autofocus','');d.showModal();if(options.memo&&!reduced()&&d.animate){opening=d.animate([morphFrame(sourceRect),{opacity:1,transform:'none'}],{duration:270,easing:'cubic-bezier(.2,.75,.2,1)'});}}};
  }
  function input(parent,label,type,value){const l=el('label',label,parent,'org-field'),n=el('input',null,l);n.type=type;n.value=value||'';return n;}
  function taskEditor(row,change,seed={}){
    let title,repeat,start,time,week,deadline;const ui=dialog(row?'TODOを編集':'新しいTODO',()=>{const weekdays=week.filter(x=>x.checked).map(x=>Number(x.value));if(repeat.value==='weekly'&&!weekdays.length)throw Error('曜日を1つ以上選択してください。');if(repeat.value==='once'&&time.value&&!start.value&&!deadline.value)throw Error('時刻を設定する場合は日付を指定してください。');return change({action:row?'save':'create',...(row?{id:row.id,revision:row.revision}:{}),title:title.value,repeat:repeat.value,start:start.value,time:time.value,weekdays,deadline:repeat.value==='once'?deadline.value:'',source_memo_id:row?.source_memo_id||seed.source_memo_id||''});},row?()=>change({action:'delete',id:row.id,revision:row.revision}):null);
    title=input(ui.form,'やること','text',row?.title||seed.title);title.required=true;title.maxLength=200;
    const l=el('label','繰り返し',ui.form,'org-field');repeat=el('select',null,l);repeat.setAttribute('aria-label','繰り返し');for(const [value,text] of [['once','一回限り'],['daily','毎日'],['weekly','曜日指定']]){const o=el('option',text,repeat);o.value=value;}repeat.value=row?.repeat||'once';
    const w=el('div',null,ui.form,'org-week');week=days.map((day,i)=>{const l=el('label',null,w);const cb=el('input',null,l);cb.type='checkbox';cb.value=String(i);cb.checked=row?.weekdays?.includes(i)||false;l.append(document.createTextNode(day));return cb;});
    start=input(ui.form,'日付／繰り返し開始日（任意）','date',row?.start);time=input(ui.form,'時刻（任意・日本時間）','time',row?.time);deadline=input(ui.form,'期限（任意・一回限り）','date',row?.deadline||seed.deadline);const detect=button('文章から期限を抽出',ui.form,()=>{const d=candidate(title.value);if(d){repeat.value='once';deadline.value=d;toggle();ui.status.textContent='期限候補を入力しました。確認して保存してください。';}else ui.status.textContent='明確な期限を1件検出できませんでした。日付を指定してください。';});const toggle=()=>{w.hidden=repeat.value!=='weekly';deadline.parentElement.hidden=repeat.value!=='once';};repeat.onchange=toggle;let autoDate='';title.addEventListener('change',()=>{const d=candidate(title.value);if(repeat.value==='once'&&(!deadline.value||deadline.value===autoDate)){deadline.value=d||'';autoDate=d||'';if(d)ui.status.textContent='期限候補を入力しました。日付を確認してください。';}});deadline.addEventListener('input',()=>{autoDate='';});toggle();ui.show();
  }
  function memoEditor(row,change,origin){let title,body,pinned;const ui=dialog(row?'メモを編集':'新しいメモ',()=>{if(new TextEncoder().encode(body.value).length>500000)throw Error('本文は500KB以内です。');return change({action:row?'save':'create',...(row?{id:row.id,revision:row.revision}:{}),title:title.value,body:body.value,pinned});},row?()=>change({action:'delete',id:row.id,revision:row.revision}):null,{memo:true,origin,id:row?.id});title=input(ui.form,'タイトル','text',row?.title==='無題'?'':row?.title);title.maxLength=200;title.placeholder='タイトル';const l=el('label','本文',ui.form,'org-field');body=el('textarea',null,l);body.rows=9;body.placeholder='メモを入力';body.value=row?.body||'';pinned=Boolean(row?.pinned);const p=button('',ui.actions,()=>{pinned=!pinned;updatePin();ui.markDirty();});p.className='org-editor-pin';pinIcon(p);const updatePin=()=>{p.setAttribute('aria-pressed',String(pinned));p.setAttribute('aria-label',pinned?'固定を解除':'固定する');p.title=pinned?'固定を解除':'固定する';};updatePin();ui.actions.insertBefore(p,ui.save);ui.show();}
  function taskList(parent,rows,change,opts={}){parent.replaceChildren();const toolbar=el('div',null,parent,'org-toolbar');el('h3',opts.compact?'今日のTODO':'やることリスト',toolbar);if(opts.compact){if(opts.open)button('すべて見る',toolbar,opts.open);if(opts.memo)button('メモ',toolbar,opts.memo);}else button('＋ 新規TODO',toolbar,()=>taskEditor(null,change));if(opts.memos)reminders(parent,rows,opts.memos,change,opts);const pending=rows.filter(r=>due(r)).sort(order), all=rows.filter(r=>!due(r)).sort(order);const list=el('div',null,parent,'org-items');if(!pending.length)el('p','今日の未完了TODOはありません。',list,'org-muted');for(const r of (opts.compact?pending.slice(0,4):pending))line(list,r,change,opts.compact?null:r=>taskEditor(r,change),opts.compact);if(opts.compact){if(pending.length>4)el('small',`ほか ${pending.length-4}件`,parent,'org-muted');return;}const details=el('details',null,parent,'org-other');el('summary',`完了・今後の予定 (${all.length})`,details);for(const r of all)line(details,r,change,r=>taskEditor(r,change));}
  let memoQuery='',memoLayout='grid';try{memoLayout=localStorage.getItem('nexus-mobile-memo-layout')==='list'?'list':'grid';}catch(_){}
  function memoList(parent,rows,change){
    parent.replaceChildren();parent.classList.add('memo-page');
    const toolbar=el('div',null,parent,'org-toolbar memo-toolbar');el('h2','メモ',toolbar);
    const toggle=button(memoLayout==='grid'?'一覧':'グリッド',toolbar,()=>{memoLayout=memoLayout==='grid'?'list':'grid';try{localStorage.setItem('nexus-mobile-memo-layout',memoLayout);}catch(_){}toggle.textContent=memoLayout==='grid'?'一覧':'グリッド';draw();});toggle.setAttribute('aria-label','メモの表示形式を切り替える');
    const search=el('input',null,parent,'memo-search');search.type='search';search.placeholder='メモを検索';search.setAttribute('aria-label','メモ検索');search.value=memoQuery;
    const grid=el('div',null,parent,'org-memo-grid');
    const create=button('＋ メモ',parent,()=>memoEditor(null,change,create));create.className='memo-create';create.setAttribute('aria-label','新規メモ');
    function draw(){grid.replaceChildren();grid.dataset.layout=memoLayout;const filtered=rows.filter(r=>(r.title+'\n'+r.body).toLowerCase().includes(memoQuery.toLowerCase())).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.modified||'').localeCompare(a.modified||''));
      for(const pinned of [true,false]){const group=filtered.filter(r=>Boolean(r.pinned)===pinned);if(!group.length)continue;if(pinned||filtered.some(r=>r.pinned))el('h3',pinned?'固定済み':'その他',grid,'memo-group-label');
        for(const r of group){const card=button('',grid,()=>memoEditor(r,change,card));card.className='org-memo-card';card.dataset.memoId=r.id;if(r.pinned){const pin=el('span',null,card,'org-memo-pin');pin.setAttribute('aria-label','固定済み');pinIcon(pin);}if(r.title&&r.title!=='無題')el('strong',r.title,card);el('p',r.body||'（空のメモ）',card);const seed=memoSeed(r);if(seed)el('small','期限候補 '+seed.deadline,card,'org-due');}}
      if(!filtered.length)el('p',memoQuery?'一致するメモがありません。':'メモがありません。',grid,'org-muted');}
    search.oninput=()=>{memoQuery=search.value;draw();};draw();
  }
  window.NXOrganizer={today,occurrence,due,taskList,memoList,taskEditor,memoEditor,candidate,memoSeed,reminders,reminderCount};
})();
