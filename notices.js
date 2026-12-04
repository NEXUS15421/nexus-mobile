/* NEXUS Mobile notification projection. No network, AI, or new event types. */
(() => {
  'use strict';
  const categories=['すべて','期限','確認','分析','助言','システム'];
  const kinds={deadline:'期限',appointment:'期限',promise:'期限',action:'確認',consideration:'助言',ongoing:'助言',important:'確認'};
  const reportNames={weekly:'週間分析',monthly:'月間分析',yearly:'年間分析'};
  const arr=x=>Array.isArray(x)?x:[];
  const str=x=>typeof x==='string'?x:'';
  const validDate=d=>{if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;const t=Date.parse(d+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===d;};
  const delta=(d,t)=>validDate(d)&&validDate(t)?Math.round((Date.parse(d)-Date.parse(t))/86400000):null;
  const dateLabel=(d,t)=>{const n=delta(d,t);return n===null?'':n<0?`${-n}日超過`:n===0?'本日':`あと${n}日`;};
  function project({tasks=[],memos=[],assistant=[],history=[],issue=null,today,memoSeed}){
    const cards=[],seen=new Set(),memoMap=new Map(memos.map(m=>[m.id,m]));
    const linked=new Set(tasks.map(t=>t.source_memo_id).filter(Boolean));
    const add=c=>{if(!seen.has(c.id)){seen.add(c.id);cards.push(c);}};
    for(const t of tasks){const d=delta(t.deadline,today);if(t.repeat!=='once'||arr(t.completed).includes('once')||d===null||d>7)continue;
      add({id:'task:'+t.id,category:'期限',title:t.title,summary:`期限 ${t.deadline}${t.time?' · '+t.time:''}`,date:t.deadline,label:dateLabel(t.deadline,today),priority:d<=0?0:1,taskId:t.id});}
    const seeds=new Map();for(const m of memos){if(linked.has(m.id))continue;const seed=memoSeed(m);if(seed&&validDate(seed.deadline))seeds.set(m.id,seed);}
    const covered=new Set();
    for(const a of assistant){if(!a||!['active','review'].includes(a.status)||!str(a.id))continue;
      if(a.source_type==='report_schedule'){
        const date=validDate(a.report_end)?a.report_end:str(a.date);
        if(!validDate(date)||date>today||(validDate(a.visible_until)&&a.visible_until<today))continue;
        add({id:'assistant:'+a.id,category:'分析',title:str(a.title)||reportNames[a.report_kind]||'期間分析',summary:str(a.summary),evidence:str(a.evidence),label:date===today?'本日':'未作成・更新待ち',date,priority:3,report:true});continue;
      }
      if(linked.has(a.source_id)&&validDate(a.date)&&['deadline','action','appointment'].includes(a.kind))continue;
      const m=memoMap.get(a.source_id),seed=seeds.get(a.source_id);
      const matches=seed&&seed.deadline===a.date&&['deadline','appointment','action'].includes(a.kind);
      if(matches)covered.add(a.source_id);
      const category=matches?'期限':(kinds[a.kind]==='期限'&&!validDate(a.date)?'確認':kinds[a.kind]||'助言');
      const d=delta(a.date,today);
      add({id:'assistant:'+a.id,category,title:str(a.title)||'確認事項',summary:str(a.summary),evidence:str(a.evidence),source:[a.source_type==='diary'?'日記':a.source_type==='memo'?'メモ':'資料',str(a.source_title),str(a.source_date)].filter(Boolean).join(' · '),date:validDate(a.date)?a.date:'',label:d===null?(a.status==='review'?'確認候補':'助言'):dateLabel(a.date,today),priority:category==='期限'?(d!==null&&d<=0?0:1):category==='確認'?2:4,memoId:m?.id,seed:matches?seed:null});
    }
    for(const [id,seed] of seeds){if(covered.has(id))continue;const m=memoMap.get(id);add({id:'memo:'+id,category:'確認',title:seed.title,summary:`メモから検出した期限候補 ${seed.deadline}（登録前に確認）`,date:seed.deadline,label:dateLabel(seed.deadline,today),priority:2,memoId:id,seed,source:'メモ · '+str(m?.title),evidence:str(m?.body).slice(0,500)});}
    if(issue){add({id:'sync-issue',category:'システム',title:str(issue.title)||'同期を確認してください',summary:str(issue.summary),label:'要確認',priority:0,settings:true});}
    // PC currently exports plain historical strings, not an open/resolved state.
    // Keep them available without falsely counting them as unresolved issues.
    const past=[...new Set(arr(history).filter(x=>typeof x==='string'&&x.trim()))].reverse().slice(0,30);
    cards.sort((a,b)=>a.priority-b.priority||(a.date||'9999-12-31').localeCompare(b.date||'9999-12-31')||a.title.localeCompare(b.title,'ja')||a.id.localeCompare(b.id));
    return {cards,history:past};
  }
  function mount({getData,getRevision,openTask,openMemo,createTask,openSettings}){
    const $=id=>document.getElementById(id),dialog=$('notice-drawer'),bell=$('notice-open'),count=$('notice-count'),list=$('notice-list'),filters=$('notice-filters');
    let category='すべて',expanded=new Set(),limit=20,closing=false,animation=null,issue=null,lastSignature='',cached=null,lastRevision=null;
    const el=(tag,text,parent,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
    const btn=(text,parent,fn,cls)=>{const b=el('button',text,parent,cls);b.type='button';b.onclick=fn;return b;};
    const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
    function model(){const revision=getRevision?.();if(cached&&revision&&lastRevision&&revision.length===lastRevision.length&&revision.every((x,i)=>x===lastRevision[i]))return cached;const data=getData();cached={...project({...data,issue}),hasSnapshot:data.hasSnapshot};lastRevision=revision;return cached;}
    function refresh(force=false){
      const data=model(),n=data.cards.length;count.hidden=n===0;count.textContent=n>99?'99+':String(n);bell.setAttribute('aria-label',n?`お知らせ ${n}件の確認事項`:'お知らせ');
      if(!dialog.open||closing)return;
      const signature=JSON.stringify([data,category,limit,[...expanded]]);if(!force&&signature===lastSignature)return;lastSignature=signature;
      const oldScroll=list.scrollTop,oldFocus=document.activeElement?.dataset?.noticeFocus;
      $('notice-summary').textContent=n?`${n}件の確認事項があります`:'現在、確認事項はありません';
      $('notice-source').textContent=data.hasSnapshot?'PCから受信済みの情報・端末内の変更に基づきます。':'PCとの同期前です。端末内の情報のみ表示しています。';
      filters.replaceChildren();for(const cat of categories){const b=btn(cat,filters,()=>{category=cat;limit=20;refresh(true);list.scrollTop=0;});b.dataset.noticeFocus='filter:'+cat;b.setAttribute('aria-pressed',String(category===cat));}
      list.replaceChildren();const rows=data.cards.filter(c=>category==='すべて'||c.category===category);
      for(const c of rows.slice(0,limit)){
        const card=el('article','',list,'notice-card');card.dataset.category=c.category;card.dataset.priority=String(c.priority);
        const header=btn('',card,()=>{if(expanded.has(c.id))expanded.delete(c.id);else expanded.add(c.id);refresh(true);},'notice-card-toggle');header.dataset.noticeFocus='card:'+c.id;header.setAttribute('aria-expanded',String(expanded.has(c.id)));
        const marker=el('span',{期限:'◷',確認:'✓',分析:'▤',助言:'◇',システム:'!'}[c.category],header,'notice-icon');marker.setAttribute('aria-hidden','true');
        const body=el('span','',header,'notice-card-text'),meta=el('span','',body,'notice-meta');el('span',c.category,meta,'notice-category');el('span',c.label,meta);el('strong',c.title,body,'notice-title');el('span',c.summary,body,'notice-preview');el('span',expanded.has(c.id)?'⌃':'⌄',header,'notice-chevron');
        if(!expanded.has(c.id))continue;
        const detail=el('div','',card,'notice-detail');if(c.summary)el('p',c.summary,detail,'notice-full');if(c.date)el('p','対象日：'+c.date,detail,'notice-muted');if(c.source)el('p','参照元：'+c.source,detail,'notice-muted');if(c.evidence){const d=el('details','',detail);el('summary','根拠・関連情報',d);el('p',c.evidence,d,'notice-evidence');}
        const actions=el('div','',detail,'notice-actions');const action=(label,fn)=>btn(label,actions,()=>close(fn),'notice-action');
        if(c.taskId)action('TODOを開く',()=>openTask(c.taskId));
        if(c.memoId)action('関連メモを開く',()=>openMemo(c.memoId));
        if(c.seed)action('TODOに登録',()=>createTask(c.memoId));
        if(c.settings)action('同期状況を確認',openSettings);
        if(c.report)el('p','PC版の期間分析から作成・更新してください。',detail,'notice-muted');
        if(!c.taskId&&!c.memoId&&!c.report&&!c.settings&&c.source)el('p','元の資料はPC版で確認できます。',detail,'notice-muted');
      }
      if(!rows.length)el('p','この分類のお知らせはありません。',list,'notice-empty');
      if(rows.length>limit)btn(`さらに表示（残り ${rows.length-limit}件）`,list,()=>{limit+=20;refresh(true);},'notice-more');
      if((category==='すべて'||category==='システム')&&data.history.length){const d=el('details','',list,'notice-history');el('summary',`過去の同期競合記録（${data.history.length}種類）`,d);el('p','PCの履歴です。現在も未解決かどうかは判定できません。',d,'notice-muted');for(const s of data.history)el('p',s,d);}
      list.scrollTop=oldScroll;if(oldFocus){const node=[...dialog.querySelectorAll('[data-notice-focus]')].find(x=>x.dataset.noticeFocus===oldFocus);node?.focus({preventScroll:true});}
    }
    function open(){if(dialog.open)return;category='すべて';expanded=new Set();limit=20;closing=false;dialog.showModal();refresh(true);list.scrollTop=0;if(!reduced()&&dialog.animate)animation=dialog.animate([{transform:'translateX(100%)'},{transform:'translateX(0)'}],{duration:240,easing:'cubic-bezier(.2,.75,.25,1)'});}
    async function close(after){if(!dialog.open||closing)return;closing=true;animation?.cancel();if(!reduced()&&dialog.animate){try{animation=dialog.animate([{transform:'translateX(0)'},{transform:'translateX(100%)'}],{duration:200,easing:'ease-in',fill:'forwards'});await animation.finished;}catch(_){}}if(dialog.open)dialog.close();animation?.cancel();animation=null;closing=false;after?.();}
    bell.onclick=open;$('notice-close').onclick=()=>close();dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.addEventListener('close',()=>{if(!dialog.open&&!document.querySelector('dialog[open]'))bell.focus({preventScroll:true});});
    return {refresh,setIssue(value){issue=value;cached=null;refresh();}};
  }
  window.NXNotices={project,mount,dateLabel,categories};
})();
