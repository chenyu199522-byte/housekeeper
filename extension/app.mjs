import {localSummary} from './translation.mjs';
import {bindTranslation,merchantName} from './language.mjs';
import {products,channels,statuses,makeOffer,formValues,offerRule,serializePacket,receiptOffer} from './core.mjs';
import {issuers,readerKey,demoCard,createDemoProvider,runDemoBatch} from './providers.mjs';
import {readState,saveState,currentCard,putCard,putOffer,markConfirmed} from './store.mjs';
import {parseBatch,parseTile,reviewBatch,manualDraft} from './batch.mjs';
import {currentTab,onPage,captureRows,runSelection} from './capture.mjs';
import {tabJobId,jobMessage,readJob,clearJob} from './jobs.mjs';
import {localOnly,openDirectory,openLibrary,detectedBank} from './library.mjs';
import {icon,merchantIcon} from './icons.mjs';

const main = document.querySelector('main');
const modal = document.querySelector('dialog');
const toast = document.querySelector('#toast');
const escape = text => String(text ?? '').replace(/[&<>"']/g,c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const options = (values,selected) => Object.entries(values)
  .map(([value,name])=>`<option value="${value}" ${value === selected ? 'selected' : ''}>${name}</option>`).join('');
const channelLabel = value => Object.hasOwn(channels,value) ? channels[value] : '渠道待核实';
const channelOptions = {'':'未注明（选填）',...channels};
const today = () => {
  const d = new Date();
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
let state, busy = false, demo, query = '', toastTimer;
const chosen = new Set();
const realCard = () => currentCard(state);
function notice(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toastTimer = setTimeout(() => {toast.textContent = '';},3500);
}
function errorMessage(error) {
  const message = /quota|MAX_WRITE/i.test(error.message) ? '浏览器存储空间不足，请整理记录后重试。' : error.message;
  if (!modal.open) return notice(message);
  const area = modal.querySelector('[role=alert]');
  area.textContent = message;
  area.hidden = false;
}
function show(title,body,footer,submit) {
  modal.innerHTML = `<form autocomplete="off">
    <header><h2 id="dialog-title">${title}</h2>
      <button type="button" class="square" aria-label="关闭" data-close>${icon('close')}</button></header>
    <div class="body">${body}</div>
    <div role="alert" hidden></div>
    <footer>${footer}</footer>
  </form>`;
  modal.querySelector('[data-close]').onclick = () => modal.close();
  modal.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (busy || !submit) return;
    modal.querySelector('[role=alert]').hidden = true;
    try { await submit(Object.fromEntries(new FormData(event.target))); }
    catch (error) { errorMessage(error); }
  };
  if (!modal.open) modal.showModal();
  else modal.querySelector('[autofocus],.body button,footer button')?.focus();
}
function confirmRemoval(text,action) {
  const body = modal.querySelector('.body');
  const button = modal.querySelector('[data-remove]');
  button.hidden = true;
  body.innerHTML = `<p>${escape(text)}</p><p>只移除本机记录，已导入个人管家的优惠会保留。</p>`;
  modal.querySelector('footer').innerHTML = `<button type="button" data-cancel>取消</button>
    <button type="submit" class="danger">确认移除</button>`;
  const cancel = modal.querySelector('[data-cancel]');
  cancel.onclick = () => modal.close();
  cancel.focus();
  modal.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (!busy) await commit(action,'已移除');
  };
}
async function commit(action,message,reset = false) {
  if (demo || busy) return;
  busy = true;
  modal.inert = true;
  try {
    state = await saveState(state.revision,action);
    if (reset) query = '';
    modal.close();
    render();
    if (message) notice(message);
  } catch(error) {
    errorMessage(error);
  } finally {
    busy = false;
    modal.inert = false;
  }
}
function cardTile(card, selectable = true) {
  const subtitle = card.demo ? '示例银行' : products[card.product];
  const content = `<span class="plastic ${escape(card.product || 'sample')}">${icon('card')}</span>
    <span class="card-label"><small>${subtitle}</small><strong>${escape(card.label)}</strong></span>`;
  return selectable ? `<button class="card" data-pick aria-label="切换或管理卡片，当前为 ${escape(card.label)}">
    ${content}${icon('select')}</button>` : `<div class="card">${content}<span class="tag">演示</span></div>`;
}
function editCard(card,suggested) {
  show(card ? '编辑卡片' : '添加卡片',
    `<label>卡片或会员账户别名<input name="label" autocomplete="off" required maxlength="80" autofocus placeholder="例如 · 日常消费卡" value="${escape(card?.label)}"></label>
    <label>银行、钱包或超市<select name="product" required><option value="">请选择</option>${options(products,card?.product||suggested)}</select></label>
    <p>同款卡请使用不同的别名。请勿填写姓名、卡号或尾号。</p>
    <p id="bank-help">请选择与官网一致的来源。没有列出的卡片可手动整理。</p>`,
    `${card ? '<button type="button" data-remove class="remove">移除卡片</button>' : ''}
    <button type="submit" class="primary">保存卡片</button>`,
    fields => {
      if(card && (card.offers.length||card.inbox?.length||card.discovered?.length) &&
        readerKey(card.product)!==readerKey(fields.product) && issuers[card.product])
        throw Error('已有记录，请另加一张卡，避免混合不同来源的优惠。');
      return commit(s => putCard(s,fields,card?.ref),'卡片已保存',true);
    });
  const product=modal.querySelector('[name="product"]'), help=modal.querySelector('#bank-help');
  const intro=help.textContent;
  product.onchange=()=>help.textContent=issuers[product.value]?.hint || (product.value?'此产品支持手动整理和批量粘贴。':intro);
  product.onchange();
  if (card) modal.querySelector('[data-remove]').onclick = () => confirmRemoval(
    `移除“${card.label}”和该卡的 ${card.offers.length} 项优惠？重新添加后卡片编号会不同。`,
    s => {
      s.cards = s.cards.filter(c => c.ref !== card.ref);
      if (s.selected === card.ref) s.selected = s.cards[0]?.ref ?? null;
      query = '';
    });
}
function chooseCard() {
  show('我的卡片',state.cards.map((card,index) => `<div class="choice">
    <button type="button" data-index="${index}" ${card.ref === state.selected ? 'aria-current="true"' : ''}>
      <span><strong>${escape(card.label)}</strong><small>${products[card.product]} · ${card.offers.length} 项</small></span>
      ${card.ref === state.selected ? icon('check') : ''}</button>
    <button type="button" data-edit="${index}" class="square" aria-label="编辑 ${escape(card.label)}">${icon('edit')}</button>
  </div>`).join(''),`<button type="button" class="primary" data-add-card>${icon('plus')}添加卡片</button>`);
  modal.querySelector('[data-add-card]').onclick = () => editCard();
  modal.querySelectorAll('[data-index]').forEach(button => button.onclick = () => {
    const ref = state.cards[button.dataset.index].ref;
    if (ref === state.selected) modal.close();
    else commit(s => {s.selected = ref;},'',true);
  });
  modal.querySelectorAll('[data-edit]').forEach(button => button.onclick = () => editCard(state.cards[button.dataset.edit]));
}

function editOffer(item,draft) {
  const data = item ? formValues(item) : draft ? {...parseTile(draft.raw).fields,status:draft.confirmed?'enrolled':'unknown'} : {};
  if(draft && /\b(?:points?|miles?|membership rewards|ultimate rewards)\b|积分|里程/i.test(draft.raw)&&!data.reward){
    data.kind='points';
  }
  const value = key => escape(data[key]);
  show(item ? '编辑优惠' : '新增优惠',
    `${item ? '' : `<details><summary>粘贴优惠文字 · 离线提取</summary>
      <textarea id="paste" maxlength="800" rows="3" aria-label="优惠原文" placeholder="远山咖啡 Spend $15, get $5 back in-store through 12/31/2027"></textarea>
      <p>仅粘贴商家和优惠条件。请先去除个人信息。</p>
      <button type="button" class="secondary" id="extract">提取为草稿</button></details>
      <p role="status" id="draft-status" hidden></p>`}
    <div class="grid">
      <label>商家<input required maxlength="80" name="merchant" value="${value('merchant')}" placeholder="商家名称" autofocus></label>
      <label>分类<input maxlength="40" name="category" value="${value('category')}" placeholder="选填"></label>
    </div>
    <label>优惠名称<input maxlength="100" name="title" value="${value('title')}" placeholder="留空使用商家名称"></label>
    <div class="grid">
      <label>奖励类型<select name="kind">${options({fixed:'固定金额',rate:'按比例',points:'积分或里程'},data.kind)}</select></label>
      <label><span id="reward-label">返现（美元）</span><input name="reward" value="${value('reward')}" inputmode="decimal" required maxlength="10" placeholder="如 5"></label>
      <label>消费门槛（美元）<input name="min" value="${value('min')}" inputmode="decimal" maxlength="10" placeholder="选填"></label>
      <label>返现上限（美元）<input name="cap" value="${value('cap')}" inputmode="decimal" maxlength="10" placeholder="选填"></label>
      <label>适用渠道<select name="channel">${options(channelOptions,data.channel)}</select></label>
      <label>领取状态<select name="status">${options(statuses,data.status)}</select></label>
      <label>开始日期<input type="date" name="start" value="${value('start')}"></label>
      <label>结束日期<input type="date" name="end" value="${value('end')}"></label>
    </div>
    <label>优惠条款<textarea name="terms" rows="3" maxlength="800" placeholder="选填，请勿输入账户或个人信息">${value('terms')}</textarea></label>
    <p>只有银行已确认领取，才选择“已领取”。保存表单只更新本机记录。</p>`,
    `${item ? '<button type="button" class="remove" data-remove>移除优惠</button>' : ''}
    <button type="submit" class="primary">保存优惠</button>`,
    fields => commit(s => {const card=currentCard(s);putOffer(card,fields,item?.id,draft?.exportId);if(draft)card.inbox=card.inbox.filter(r=>r.raw!==draft.raw)},'优惠已保存',true));
  const inputs = modal.querySelector('form').elements;
  const updateKind = () => {
    const points=inputs.kind.value==='points';
    for(const el of [inputs.reward,inputs.cap]){
      el.disabled=points;
      el.closest('label').hidden=points;
    }
    inputs.terms.required=points;
    modal.querySelector('#reward-label').textContent = inputs.kind.value === 'rate' ? '返现比例（%）' : '返现（美元）';
  };
  inputs.kind.onchange = updateKind;
  updateKind();
  if (item) {
    modal.querySelector('[data-remove]').onclick = () => confirmRemoval(`移除“${item.merchant} · ${offerRule(item)}”？`,
      s => {const card = currentCard(s); card.offers = card.offers.filter(o => o.id !== item.id);});
  } else {
    modal.querySelector('#extract').onclick = () => {
      try {
        const draft = manualDraft(parseTile(modal.querySelector('#paste').value)).fields;
        for (const [key,value] of Object.entries(draft)) inputs[key].value = value;
        updateKind();
        modal.querySelector('details').open = false;
        inputs.merchant.focus();
        modal.querySelector('[role=alert]').hidden=true;
        const status=modal.querySelector('#draft-status');
        status.textContent=draft.kind==='points'?'已按积分或里程填写草稿，保留原条款。请核对后保存。':
          '已填入草稿，尚未保存。请核对商家、日期和奖励。';
        status.hidden=false;
      } catch (error) { errorMessage(error); }
    };
  }
}

const receipts=card=>(card.inbox||[]).filter(r=>r.confirmed===true && r.pending===false);
const exportSize=card=>card.offers.length+receipts(card).length;
async function exportOffers(card) {
  if(localOnly(card.product))return notice('此来源单独保存，不计入银行卡返现。');
  if(busy || demo)return;
  let text;
  busy=true;
  try {
    const ref=card.ref;
    if(receipts(card).some(r=>!r.exportId)){
      state=await saveState(state.revision,s=>{
        const active=currentCard(s);
        if(active?.ref!==ref)throw Error('当前卡片已切换，请重新打开。');
        for(const r of receipts(active))r.exportId ||= crypto.randomUUID();
      });
      card=realCard();render();
    } else {
      const live=await readState();
      if(live.revision!==state.revision || currentCard(live)?.ref!==ref)throw Error('卡片已变更，请重新打开插件。');
      card=currentCard(live);
    }
    text=serializePacket(card,receipts(card).map(r=>receiptOffer(r,parseTile(r.raw))));
  } catch(error) {return errorMessage(error);}
  finally {busy=false}
  show('导出优惠',`<div class="summary"><strong>${escape(card.label)}</strong><span>${exportSize(card)} 项</span></div>
    <p>原文按卡导入，无需填写渠道。未确认的领取保留在插件。</p>
    <section class="language-box">
      <div class="buttons"><strong>中文翻译</strong><button type="button" class="link" id="local-translate">本机翻译</button></div>
      <p id="translation-status" role="status"></p>
      <label class="with-zh" hidden><input type="checkbox" checked id="with-zh">附带中文译文和商家译名 · 适用于个人管家 1.0 正式版</label>
      <small>原文始终保留。按完整句式翻译，其他内容用 Chrome 本机翻译，首次可能下载语言包。</small>
    </section>
    <details><summary>查看 JSON 文件</summary><label>导出内容<textarea rows="6" readonly>${escape(text)}</textarea></label></details>
    <p>文件和剪贴板为明文，请妥善保管。</p>
    <section class="translation-preview">
      <div class="preview-heading"><h3>中英对照</h3><label class="check"><input id="missing-only" type="checkbox">只看缺译项</label></div>
      <div id="sample"></div>
    </section>`,
    `<button type="button" id="copy" class="secondary">${icon('copy')}复制 JSON</button>
    <button type="button" id="download" class="primary">${icon('file')}下载文件</button>`);
  bindTranslation({modal,card,text,update:value=>{text=value},cache:async translations=>{
    state=await saveState(state.revision,s=>{
      const target=currentCard(s);
      if(target?.ref!==card.ref)throw Error('卡片已变化。');
      target.translations=translations;
    });
  }});
  modal.querySelector('#copy').onclick = async event => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = '已复制';
    } catch {
      modal.querySelector('textarea').closest('details').open=true;modal.querySelector('textarea').select();
      errorMessage(new Error('剪贴板不可用，已全选 JSON，请按 Ctrl+C 复制。'));
    }
  };
  modal.querySelector('#download').onclick = () => {
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text],{type:'application/json'}));
    a.href = url;
    a.download = 'card-offers-' + today() + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url),10000);
  };
}
function verify(card) {
  const items = card.offers.filter(o => o.status !== 'enrolled');
  show('批量核实',`<p>${escape(card.label)} · 只选择你已在银行确认领取的优惠。这里只更新本机状态。</p>
    <label class="check"><input type="checkbox" id="all">全选</label>
    ${items.map((o,i) => `<label class="row">
      ${merchantIcon(o)}<span><strong>${escape(o.merchant)}</strong><small>${offerRule(o)} · ${channelLabel(o.channel)}</small>
      <small>${escape(o.title)}${o.end ? ' · 至 ' + escape(o.end) : ''}</small></span>
      <input type="checkbox" value="${i}" name="confirmed"></label>`).join('')}`,
    `<button type="submit" class="primary" disabled>标记已在银行领取</button>`,
    () => {
      const ids = boxes.filter(b => b.checked).map(b => items[b.value].id);
      if (ids.length) return commit(s => markConfirmed(currentCard(s),ids),`已在本机标记 ${ids.length} 项`);
    });
  const all = modal.querySelector('#all');
  const boxes = [...modal.querySelectorAll('[name=confirmed]')];
  const submit = modal.querySelector('[type=submit]');
  const sync = () => {
    const n = boxes.filter(b => b.checked).length;
    submit.disabled = !n;
    submit.textContent = n ? `标记已在银行领取 · ${n} 项` : '标记已在银行领取';
    all.checked = n === boxes.length;
    all.indeterminate = !!n && !all.checked;
  };
  all.onchange = () => {boxes.forEach(b => {b.checked = all.checked;}); sync();};
  boxes.forEach(b => b.onchange = sync);
}

function listOffers(card) {
  const text = query.trim().normalize('NFKC').toLowerCase();
  const name=o=>merchantName(o,card.translations?.[o.id]);
  const rows = card.offers.filter(o => [o.merchant,o.title,o.category,o.terms,name(o)]
    .some(v => v?.normalize('NFKC').toLowerCase().includes(text)));
  const date = today();
  main.querySelector('#count').textContent = text ? `${rows.length} / ${card.offers.length} 项` : `共 ${exportSize(card)} 项`;
  const list = main.querySelector('.list');
  list.innerHTML = rows.map((o,i) => {
    const expiry = o.end && o.end < date ? '已过期' : o.start && o.start > date ? '尚未开始' : '';
    return `<button type="button" class="row" data-item="${i}">
      ${merchantIcon(o)}<span><strong>${name(o)?escape(name(o))+' · ':''}${escape(o.merchant)}</strong>
        <small>${o.channel === 'both' ? '' : channelLabel(o.channel) + ' · '}${escape(card.translations?.[o.id]?.terms===o.terms&&card.translations?.[o.id]?.zh||localSummary(o)||offerRule(o))}</small>
        ${o.end || expiry ? `<small>${expiry ? expiry + ' ' : ''}${o.end ? '至 ' + escape(o.end) : ''}</small>` : ''}
      </span>
      <span class="tag ${escape(o.status)}">${statuses[o.status]}</span>
    </button>`;
  }).join('') || `<div class="empty"><h3>${text ? '没有匹配的优惠' : receipts(card).length?'已有 '+receipts(card).length+' 项已领优惠':'还没有优惠'}</h3>
    <p>${text ? '可按商家、优惠名称、分类或条款查找。' : receipts(card).length?
      localOnly(card.product)?'点「领取记录」查看原条款。此来源仅在插件内保存。':'点下方「导出优惠」，适用条件可在管家中核实。':'手动添加，或粘贴商家文字生成草稿。'}</p></div>`;
  list.querySelectorAll('[data-item]').forEach(b => b.onclick = () => editOffer(rows[b.dataset.item]));
}
function renderDemo() {
  const {card,provider} = demo;
  const pending = card.offers.filter(o => !o.receipt);
  main.insertAdjacentHTML('beforeend',`${cardTile(card,false)}
    <div class="bar"><h2>模拟领取</h2>
      <label class="check">全选<input type="checkbox" id="all" ${pending.length ? '' : 'disabled'}></label>
    </div>
    <div class="list">${card.offers.map(o => `<label class="row">${merchantIcon(o)}
      <span><strong>${o.merchant}</strong><small>${escape(card.translations?.[o.id]?.terms===o.terms&&card.translations?.[o.id]?.zh||localSummary(o)||offerRule(o))}</small>
      ${o.receipt ? `<small class="success">模拟成功 · ${escape(o.receipt)}</small>` : ''}
      ${o.failure ? `<small class="warn">失败 · ${escape(o.failure)}</small>` : ''}</span>
      ${o.receipt ? '<span class="tag enrolled">已领取</span>' :
        `<input name="demo-offer" type="checkbox" value="${o.id}" ${chosen.has(o.id) ? 'checked' : ''}>`}
    </label>`).join('')}</div>
    <div class="actions"><p>仅演示 · 不连接银行、不保存、不导出</p>
    <button type="button" id="enroll" class="primary"></button>
    <button type="button" class="link" id="restart">重置演示</button></div>`);
  const all = main.querySelector('#all');
  const submit = main.querySelector('#enroll');
  const boxes = [...main.querySelectorAll('[name=demo-offer]')];
  const sync = () => {
    chosen.clear();
    boxes.filter(b => b.checked).forEach(b => chosen.add(b.value));
    all.checked = !!pending.length && chosen.size === pending.length;
    all.indeterminate = !!chosen.size && !all.checked;
    submit.disabled = !chosen.size;
    submit.innerHTML = icon('ticket') + (pending.length ? `一键领取 ${chosen.size} 项 · 演示` : '模拟领取完成');
  };
  all.onchange = () => { boxes.forEach(b => b.checked = all.checked); sync(); };
  boxes.forEach(b => b.onchange = sync);
  sync();
  main.querySelector('#restart').onclick = startDemo;
  submit.onclick = async () => {
    if (busy || !chosen.size) return;
    busy = true;
    submit.disabled = true;
    try {
      const results = await runDemoBatch(card,[...chosen],provider);
      const success = results.filter(r => r.ok).length;
      chosen.clear();
      results.filter(r => !r.ok).forEach(r => chosen.add(r.id));
      render();
      notice(`模拟成功 ${success} 项，失败 ${results.length - success} 项`);
    } finally {busy = false;}
  };
}
function startDemo() {
  if (busy) return;
  demo = {card:demoCard(),provider:createDemoProvider()};
  chosen.clear();
  demo.card.offers.forEach(o => chosen.add(o.id));
  render();
}
function batchPaste(input='') {
  show('批量粘贴 · '+escape(realCard().label),
    `<label>商户和优惠条款<textarea rows="8" id="raw-list" name="raw" required autofocus placeholder="每条之间空一行，或每行一条。">${escape(input)}</textarea></label>
    <p>只粘贴优惠文字，请去除个人信息。每批最多 100 项，核对后再保存。</p>`,
    '<button type="submit" class="primary">识别优惠</button>',
    ({raw})=>reviewRows(parseBatch(raw).map(r=>({...manualDraft(r),selected:true})),raw));
}
function reviewRows(rows,raw) {
  const card=realCard();
  const html=rows.map((r,i)=>`<article class="review">
    <label class="row"><input type="checkbox" data-pickrow="${i}" checked>
      <span><strong>${escape(r.fields.merchant||'待核对商家')}</strong><small data-note></small></span></label>
    <details><summary>原文与条件</summary><p class="copy-text">${escape(r.raw)}</p>
    ${r.issues.length?'<p class="warn">'+escape(r.issues.join(' '))+'</p>':''}
    <div class="grid">${Object.entries({merchant:'商家',kind:'类型',reward:'返现（美元或 %）',min:'门槛（美元）',cap:'上限（美元）',channel:'渠道',category:'分类（选填）',start:'起始',end:'截止',status:'领取状态'}).map(([k,label])=>{
      const opts={kind:{fixed:'美元',rate:'百分比',points:'积分或里程'},channel:channelOptions,status:statuses}[k];
      return `<label>${label}${opts?`<select data-k="${k}">${options(opts,r.fields[k])}</select>`:`<input data-k="${k}" type="${['start','end'].includes(k)?'date':'text'}" value="${escape(r.fields[k])}">`}</label>`;
    }).join('')}</div></details></article>`).join('');
  show('核对 · '+escape(card.label),'<p>领取状态默认待核实。请核实含限制的项目。</p>'+html,
    '<button type="button" class="secondary" id="back-paste">返回原文</button><button type="submit" class="primary">保存</button>',
    async()=>{
      const selected=reviewBatch(card,rows).filter(r=>r.selected&&!r.duplicate);
      if(!selected.length||selected.some(r=>r.error))throw Error('请核对已选项目。');
      await commit(s=>selected.forEach(r=>putOffer(currentCard(s),r.fields)),`已保存 ${selected.length} 项`,true);
    });
  const list=[...modal.querySelectorAll('article')];
  function update(){
    const reviewed=reviewBatch(card,rows);
    let n=0,errors=0;
    reviewed.forEach((r,i)=>{
      const el=list[i],note=el.querySelector('[data-note]');
      el.querySelector('strong').textContent=r.fields.merchant||'待核对商家';
      note.textContent=r.duplicate?'重复，自动跳过':r.error||[offerRule(makeOffer(r.fields)),channelLabel(r.fields.channel),r.fields.end].filter(Boolean).join(' · ');
      note.className=r.duplicate||r.error?'warn':'';
      if(r.selected&&!r.duplicate) {n++;if(r.error)errors++;}
    });
    const submit=modal.querySelector('[type=submit]');
    submit.disabled=!!errors||!n;
    submit.textContent=errors?'待核对 '+errors+' 项':'保存 '+n+' 项';
  }
  list.forEach((el,i)=>{
    el.querySelector('[data-pickrow]').onchange=e=>{rows[i].selected=e.target.checked;update()};
    const fields=rows[i].fields;
    const rewardType=()=>{
      for(const field of ['reward','cap']){
        const input=el.querySelector('[data-k="'+field+'"]');
        input.disabled=input.closest('label').hidden=fields.kind==='points';
        if(input.disabled)input.value=fields[field]='';
      }
    };
    rewardType();
    el.querySelectorAll('[data-k]').forEach(input=>input.oninput=()=>{
      fields[input.dataset.k]=input.value;
      if(input.dataset.k==='kind')rewardType();
      update();
    });
  });
  modal.querySelector('#back-paste').onclick=()=>batchPaste(raw);
  update();
}
function inbox() {
  const items=realCard()?.inbox||[];
  if(!items.length)return;
  const ready=items.map(r=>{
    if(!r.confirmed || r.pending)return;
    try {
      const row=parseTile(r.raw);
      if(!row.needsChannelOnly)return;
      return {...row.fields,status:'enrolled'};
    } catch {return;}
  });
  const canFill=ready.some(Boolean);
  show('领取记录 · '+escape(realCard().label),
    (canFill?'<p>已领取的条款可直接导出。渠道可留空，核实后再补充。</p><label class="row"><input id="fill-all" type="checkbox">全选仅缺渠道的优惠</label>':'')+
    '<p>未确认的请先核对银行结果，积分不计作现金。</p>'+items.map((r,i)=>`
    <div class="draft">${ready[i]?`<input type="checkbox" data-fill="${i}" aria-label="选择 ${escape(ready[i].merchant)}">`:''}<button type="button" data-draft="${i}"><span><strong>${ready[i]?'已领取 · 缺渠道':r.confirmed?'已领取 · 补条件':r.pending?'待核实 · 未收到确认':'待核实'}</strong>
    ${localSummary({terms:r.raw})&&!/消费|积分|返现/.test(r.raw)?'<small class="zh-summary">'+escape(localSummary({terms:r.raw}))+'</small>':''}
    <small class="copy-text">${escape(r.raw)}</small></span></button>
    <button type="button" class="link" data-drop="${i}">移除</button></div>`).join(''),
    canFill?`<select aria-label="使用渠道" id="fill-channel">${options(channelOptions,'')}</select><button type="submit" class="primary" id="fill-save" disabled>保存 0 项</button>`:'',
    async ()=>{
      if(!canFill)return;
      const channel=modal.querySelector('#fill-channel').value;
      const picks=[...modal.querySelectorAll('[data-fill]:checked')].map(el=>+el.dataset.fill);
      if(!picks.length||!Object.hasOwn(channelOptions,channel))return;
      await commit(s=>{
        const card=currentCard(s);
        const raws=new Set();
        for(const i of picks){
          const item=card.inbox[i];
          if(!ready[i]||item?.raw!==items[i].raw||!item.confirmed||item.pending)throw Error('草稿已变更，请重新打开。');
          putOffer(card,{...ready[i],channel},undefined,item.exportId);
          raws.add(item.raw);
        }
        card.inbox=card.inbox.filter(r=>!raws.has(r.raw));
      },`已保存 ${picks.length} 项`,true);
    });
  if(canFill){
    const picks=[...modal.querySelectorAll('[data-fill]')],all=modal.querySelector('#fill-all');
    const save=modal.querySelector('#fill-save');
    const count=()=>{
      const n=picks.filter(el=>el.checked).length;
      all.checked=n===picks.length;
      all.indeterminate=!!n&&!all.checked;
      save.textContent='保存 '+n+' 项';
      save.disabled=!n;
    };
    all.onchange=()=>{picks.forEach(el=>el.checked=all.checked);count()};

    picks.forEach(el=>el.onchange=count);
  }
  modal.querySelectorAll('[data-draft]').forEach(b=>b.onclick=()=>editOffer(null,items[+b.dataset.draft]));
  modal.querySelectorAll('[data-drop]').forEach(b=>b.onclick=()=>{
    if(b.textContent!=='确认移除'){b.textContent='确认移除';return}
    commit(s=>currentCard(s).inbox.splice(+b.dataset.drop,1),'已移除本机草稿');
  });
}
async function watchJob(){
  busy=true;
  show('后台领取','<p id="progress" role="status">正在核对原标签页…</p><progress></progress><p>现在可以切换标签页。请保留原优惠页，不要切卡或刷新。关闭侧栏不会停止任务。</p>',
    '<button type="button" id="stop" class="secondary">停止后续操作</button>');
  modal.querySelector('[data-close]').disabled=true;
  modal.querySelector('#stop').onclick=async e=>{
    const button=e.currentTarget;
    button.disabled=true;
    try{
      if(!(await jobMessage('stop'))?.ok)throw Error();
      button.textContent='已请求停止，正在核对当前项目';
    }catch{
      button.disabled=false;
      if(button.isConnected)errorMessage(new Error('未收到停止回执。请重试并在官网核实。'));
    }
  };
  const disconnected=()=>{
    busy=false;
    show('无法读取后台状态','<p>尚不确定领取是否完成。后台可能仍在运行，请先重新检查状态或到官网核实，不要重复领取。</p>',
      '<button type="button" id="check-job" class="primary">重新检查状态</button>');
    modal.querySelector('#check-job').onclick=()=>watchJob();
  };
  const update=async()=>{
    const job=await readJob();
    if(job?.active){
      modal.querySelector('#progress').textContent='已处理 '+job.done+' / '+job.total+' · 新领取 '+job.out.confirmed+' 项 · 原已领 '+job.out.existing+' 项';
      const meter=modal.querySelector('progress');meter.max=job.total;meter.value=job.done;
      return setTimeout(()=>update().catch(disconnected),500);
    }
    state=await readState();
    busy=false;render();
    const out=job?.out;
    show('后台处理结果','<p class="warn">'+escape(out?.stopReason||'')+'</p>'+
      (out?.confirmed!=null?'<strong>新领取 '+out.confirmed+' 项 · 原已领 '+out.existing+' 项</strong><p>未确认 '+out.unknown+' 项 · 需手动处理 '+(out.manual?.length||0)+' 项 · 未处理 '+(job.total-out.confirmed-out.existing-out.unknown-(out.manual?.length||0))+' 项</p>':'<p>请在原页面重新核对领取状态。</p>'),
      '<button type="button" class="primary" id="done-scan">完成</button>');
    modal.querySelector('#done-scan').onclick=()=>modal.close();
    await clearJob().catch(()=>errorMessage(new Error('已保留本次处理结果，重新打开时可能再次显示。')));
  };
  await update().catch(disconnected);
}
async function scanOffers(card) {
  if(busy)return;
  const issuer=card.product;
  busy=true;
  const btn=main.querySelector('#scan'); btn.disabled=true;btn.textContent='正在识别本页…';
  let scan;
  try {
    const id=await currentTab(issuer);
    scan={...await onPage(id,{action:'scan',issuer}),id};
    if(!scan.ok||!scan.session||!scan.items?.length)throw Error(scan.reason||'当前页未找到可确认的优惠。请打开全部优惠列表并加载更多。');
  }catch(e){
    show('未读取优惠',`<p>${escape(e.message)}</p><p>${escape(issuers[issuer].hint)} 也可以从卡片列表切换银行。</p>`,
      '<button type="button" class="secondary" id="pick-alt">切换卡片</button><button type="button" class="secondary" id="paste-alt">批量粘贴</button><button type="button" class="primary" id="close-scan">知道了</button>');
    modal.querySelector('#pick-alt').onclick=chooseCard;
    modal.querySelector('#paste-alt').onclick=()=>batchPaste();
    modal.querySelector('#close-scan').onclick=()=>modal.close();
    return;
  }finally{busy=false;btn.disabled=false;btn.textContent='读取本页优惠'}
  const {rows}=captureRows(card,scan.items);
  const merged=scan.merged||0;
  const totalSeen=Math.max(scan.listed||0,scan.items.length+merged);
  const skipped=totalSeen-rows.length-merged;
  const ready=rows.filter(r=>r.status==='available'&&!r.prevent).length;
  const existing=rows.filter(r=>r.status==='enrolled').length;
  const held=rows.length-ready-existing;
  const summary=scan.listed?`<div class="scan-summary" role="status"><strong>本页 ${totalSeen} 项 · 已识别 ${rows.length} 项</strong><small>待领取 ${ready} · 已领取 ${existing}${held?' · 仅查看或不重复 '+held:''}${merged?' · 合并重复 '+merged:''} · 跳过 ${skipped}</small></div>`:'';
  const langHint=scan.translated?'读取的是网页译文，无法还原英文。需要双语请先切回英文再读取，避免重复收录。':'';

  const reason=escape(issuers[issuer].hint);
  show(escape(card.label)+' · 优惠预览',
    `${summary}<p>请核对优惠适用卡和插件别名。${langHint}<span class="warn">${reason}</span></p>
    ${skipped?'<p class="warn">已跳过无法核实或有歧义的条目。可等列表加载完成后重新读取。</p>':''}
    ${ready&&tabJobId()!==null?'<label class="check bg-choice"><input type="checkbox" id="background-run"> 切到其他标签页后继续领取</label><p id="bg-note" hidden>允许后台处理本次勾选项。关侧栏后仍继续，需停止时请返回原标签页点「停止后续操作」。</p>':''}
    ${rows.some(r=>r.status==='available')?'<button type="button" class="link" id="save-available">保存待领到全部优惠</button>':''}
    <div class="buttons"><button type="button" class="link" id="select-all">全选</button><button type="button" class="link" id="select-none">清空</button><button type="button" class="link" id="scan-again">重新读取</button></div>
    ${rows.map((r,i)=>`<label class="row"><input type="checkbox" data-select="${i}" ${r.selected?'checked':'disabled'}>
      <span><strong>${escape(r.fields.merchant||'商家待核实')}</strong>${!scan.translated&&localSummary({terms:r.raw})?'<small class="zh-summary">'+escape(localSummary({terms:r.raw}))+'</small>':''}<small class="copy-text">${escape(r.fields.merchant && r.raw.startsWith(r.fields.merchant+'\n')?r.raw.slice(r.fields.merchant.length+1):r.raw)}</small></span>
      <span class="tag ${r.status}">${r.status==='enrolled'?'已领取':r.readOnly?'仅查看':r.prevent?'不重复':'待领取'}</span></label>`).join('')}`,
    '<button type="button" class="secondary" id="sync">仅收录已领</button><button type="button" class="primary" id="run-add">一键领取</button>');
  modal.querySelector('#scan-again').onclick=()=>{modal.close();void scanOffers(card)};
  const background=modal.querySelector('#background-run');
  if(background)background.onchange=()=>modal.querySelector('#bg-note').hidden=!background.checked;
  const remember=modal.querySelector('#save-available');
  if(remember)remember.onclick=()=>commit(s=>{
    const owner=currentCard(s);
    if(!owner||owner.ref!==card.ref)throw Error('所选卡片已改变，请重新读取。');
    owner.discovered=rows.filter(r=>r.status==='available').slice(0,500)
      .map(r=>({raw:r.raw,readOnly:r.readOnly}));
  },'已保存本页待领优惠，可在全部优惠中搜索');
  const picks=[...modal.querySelectorAll('[data-select]')];
  const add=modal.querySelector('#run-add'),sync=modal.querySelector('#sync');
  function counts(){
    picks.forEach((box,i)=>rows[i].selected=box.checked&&!box.disabled);
    const n=rows.filter(r=>r.selected&&r.status==='available').length, synced=rows.filter(r=>r.selected&&r.status==='enrolled').length;
    add.disabled=!n;sync.disabled=!synced;
    add.textContent='一键领取 '+n+' 项';sync.textContent='收录已领 '+synced+' 项';
  }
  picks.forEach(el=>el.onchange=counts);counts();
  for(const action of ['all','none'])modal.querySelector('#select-'+action).onclick=()=>{picks.forEach(b=>b.checked=!b.disabled&&action==='all');counts()};
  const start=async mode=>{
    if(busy)return;busy=true;
    if(mode==='add'&&background?.checked){
      try{
        const items=rows.filter(r=>r.selected).map(({key,raw,status,readOnly})=>({key,raw,status,readOnly}));
        const reply=await jobMessage('start',{ref:card.ref,revision:state.revision,session:scan.session,doc:scan.doc,items});
        if(!reply?.ok)throw Error(reply?.error||'后台任务未启动，请重新读取。');
        await watchJob();
      }catch(e){busy=false;errorMessage(e)}
      return;
    }
    let stopped=false;
    const total=rows.filter(r=>r.selected&&(mode==='add'||r.status==='enrolled')).length;
    show(mode==='add'?'正在领取':'正在收录','<p role="status" id="progress">准备中…</p><progress max="'+total+'" value="0"></progress><p>请保持侧栏和当前优惠页打开。切换网页会停止后续处理，已提交的领取无法撤回。</p>'+(readerKey(issuer)==='sapphire'&&mode==='add'?'<p>大通会在列表和详情之间切换，请等插件自动返回，无需手动点 Back。</p>':''),
    '<button type="button" class="secondary" id="stop">停止后续操作</button>');
    modal.querySelector('[data-close]').disabled=true;
    modal.querySelector('#stop').onclick=e=>{stopped=true;e.currentTarget.disabled=true;e.currentTarget.textContent='等待当前项目结束'};
    const progress=out=>{
      const n=out.confirmed+out.existing+out.unknown+(out.manual?.length||0);
      modal.querySelector('#progress').textContent=`已处理 ${n} / ${total} · 新领取 ${out.confirmed} 项 · 原已领 ${out.existing} 项`;
      modal.querySelector('progress').value=n;
    };
    let result;
    try {
      result=await runSelection({state,card,scan,rows,mode,stop:()=>stopped,updated:s=>state=s,progress});
    } catch(e){result={stopReason:e.message};try{state=await readState()}catch{}}
    busy=false;render();
    const count=realCard()?.inbox?.length||0;
    const personal=localOnly(card.product);
    const nReady=personal?0:exportSize(realCard()),nTerms=receipts(realCard()).length;
    show('处理结果',`<p class="warn">${escape(result.stopReason)}</p>
      ${result.confirmed!=null?`<strong>新领取 ${result.confirmed} 项 · 原已领 ${result.existing} 项</strong>
      <p>未确认 ${result.unknown} 项 · 未处理 ${total-result.confirmed-result.existing-result.unknown-(result.manual?.length||0)} 项</p>`:'<p>处理已中断，请核实银行记录。</p>'}
      ${result.manual?.length?'<p>需自行在官网处理 '+result.manual.length+' 项 · '+escape(result.manual.join('、'))+'</p>':''}
      <p>${personal?'此来源单独保存，不计入银行卡返现。':'本卡共有 '+nReady+' 项可导出，含 '+nTerms+' 项待核实条款。'}${count>nTerms?(count-nTerms)+' 项领取未确认，暂不导出。':''}${skipped?'另有 '+skipped+' 项无法识别或重复。':''}</p>
      <p>刷新银行优惠页后可以再次读取「已领取」，核对中断的记录。</p>`,
      `<button type="button" class="secondary" id="done-scan">${count?'查看记录':'完成'}</button><button type="button" id="export-now" ${personal?'hidden':''} class="primary" ${nReady?'':'disabled'}>导出到管家</button>`);
    modal.querySelector('#done-scan').onclick=()=>count?inbox():modal.close();
    modal.querySelector('#export-now').onclick=()=>exportOffers(realCard());
  };
  add.onclick=()=>start('add');sync.onclick=()=>start('sync');
}

function render() {
  main.innerHTML = `<header><h1><span class="symbol">${icon('ticket')}</span>Card Offers</h1>
    <a class="rules-link" href="rules.html" target="_blank" rel="noopener noreferrer" aria-label="使用守则（新标签页）">使用守则</a>
    <button type="button" id="demo" class="link">${demo ? '退出演示' : '演示'}</button></header>`;
  main.querySelector('#demo').onclick = () => {
    if (busy) return;
    if (demo) {demo = null; chosen.clear(); render();}
    else startDemo();
  };
  if (demo) return renderDemo();
  const card = realCard();
  let detected;
  main.insertAdjacentHTML('beforeend',`<nav class="toolstrip" aria-label="优惠工具">
    <button id="directory">${icon('card')}领取中心</button>
    <button id="library">${icon('search')}全部优惠</button>
    <button id="notify">${icon('bell')}商户提醒</button>
    </nav><button id="detected" class="discovery" hidden></button>`);
  const portal=main.querySelector('#directory');
  const shortcut=main.querySelector('#detected');
  portal.onclick=()=>openDirectory({state,show,modal,escape,editCard,detected,selectCard:c=>commit(s=>{s.selected=c.ref},'',true)});
  shortcut.onclick=()=>portal.click();
  main.querySelector('#library').onclick=()=>openLibrary({state,show,modal,escape,today});
  main.querySelector('#notify').onclick=()=>import('./reminders.mjs').then(m=>m.openReminders({show,modal,notice})).catch(errorMessage);
  detectedBank().then(key=>{
    if(!shortcut.isConnected||!key)return;
    detected=key;
    if(readerKey(card?.product)===key)return;
    shortcut.hidden=false;
    shortcut.textContent='检测到 '+issuers[key].name+'，选择对应的卡或会员账户 ›';
  });
  if (!card) {
    main.insertAdjacentHTML('beforeend',`<div class="welcome">
      <div class="plastic">${icon('card')}</div><h2>按卡片整理优惠</h2>
      <p>用别名区分卡片，在本机记录商家优惠。<br>无需银行登录信息，也能独立使用。</p>
      <button type="button" class="primary" data-add-card>${icon('plus')}添加卡片</button>
      <button type="button" class="link" id="try">试用批量领取演示</button>
    </div>`);
    main.querySelector('[data-add-card]').onclick = () => editCard();
    main.querySelector('#try').onclick = startDemo;
    return;
  }
  const issuer = issuers[card.product];
  const personal=localOnly(card.product);
  const pending = card.offers.filter(o => o.status !== 'enrolled').length;
  main.insertAdjacentHTML('beforeend',`${cardTile(card)}
    <div class="bar"><h2>本卡优惠</h2><span id="count"></span>
      <button type="button" class="link" id="batch">批量粘贴</button><button type="button" class="link" id="new">${icon('plus')}新增优惠</button></div>
    <label class="search">${icon('search')}<input aria-label="查找优惠" type="search" placeholder="查找商家、分类或条款" value="${escape(query)}"></label>
    <div class="list"></div>
    <div class="actions">
      ${card.inbox?.length?`<button class="link warn" type="button" id="inbox">领取记录 · ${card.inbox.length} 项</button>`:''}
      ${issuer ? `<div class="capture"><a class="link" href="${issuer.url}" target="_blank" rel="noopener noreferrer">${issuer.name} 官网${icon('arrow')}</a><button type="button" id="scan" class="primary">读取本页优惠</button></div>` : '<button type="button" class="link" id="bank-select">选择支持网页读取的银行</button>'}
      <div class="buttons">
        <button type="button" class="link" id="verify" ${pending ? '' : 'disabled'}>${icon('check')}批量核实</button>
        <button type="button" class="link" id="export" ${personal?'hidden':''} ${exportSize(card)&&!personal ? '' : 'disabled'}>${icon('file')}导出优惠${receipts(card).length?' · '+exportSize(card):''}</button>
      </div>
    </div>`);
  main.querySelector('[data-pick]').onclick = chooseCard;
  main.querySelector('#batch').onclick=()=>batchPaste();
  if(issuer)main.querySelector('#scan').onclick=()=>scanOffers(card).catch(errorMessage);
  else main.querySelector('#bank-select').onclick=()=>editCard(card);
  if(card.inbox?.length)main.querySelector('#inbox').onclick=inbox;
  main.querySelector('#new').onclick = () => editOffer();
  main.querySelector('#export').onclick = () => exportOffers(card);
  main.querySelector('#verify').onclick = () => verify(card);
  main.querySelector('[type=search]').oninput = event => {query = event.target.value; listOffers(card);};
  listOffers(card);
}
async function init() {
  try {
    state = await readState();
    render();
    if(await readJob())await watchJob();
  } catch {
    main.innerHTML = '<div class="welcome"><h2>无法读取本地优惠</h2><p>请从 Chrome 或 Edge 的扩展程序入口打开，检查浏览器存储权限。</p><button class="primary">重试</button></div>';
    main.querySelector('button').onclick = init;
  }
}
modal.addEventListener('cancel', event => {if (busy) event.preventDefault();});
init();
