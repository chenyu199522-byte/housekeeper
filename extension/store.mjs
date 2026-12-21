import {makeCard,makeOffer,sameOffer} from './core.mjs';

export const key = 'cardOffersV1';
export function emptyState() {
  return {revision:0, selected:null, cards:[]};
}
export async function readState() {
  const saved = (await chrome.storage.local.get(key))[key];
  if (saved === undefined) return emptyState();
  if (!saved || !Number.isSafeInteger(saved.revision) || !Array.isArray(saved.cards) ||
      saved.cards.some(c => c.demo || !Array.isArray(c.offers))) {
    throw Error('无法读取本地记录，原数据已保留。');
  }
  return saved;
}
export async function saveState(revision, change) {
  return navigator.locks.request(key, async () => {
    const state = await readState();
    if (state.revision !== revision) throw Error('另一个窗口已更新，请保留输入内容并重新打开插件。');
    change(state);
    state.revision++;
    await chrome.storage.local.set({[key]:state});
    return state;
  });
}
export function currentCard(state) {
  return state.cards.find(c => c.ref === state.selected);
}
export function putCard(state, fields, ref) {
  const card = makeCard(fields,ref);
  const old = state.cards.find(c => c.ref === ref);
  if (ref && !old) throw Error('卡片已移除。');
  if (state.cards.some(c => c.ref !== ref && c.label === card.label)) throw Error('这个别名已存在，请换一个别名。');
  if (old) Object.assign(old,card);
  else state.cards.push({...card, offers:[]});
  state.selected = card.ref;
}
export function putOffer(card, fields, id, receiptId) {
  if (receiptId && card.offers.some(o=>o.id===receiptId)) throw Error('此领取回执已经保存。');
  const item = makeOffer(fields,id ?? receiptId);
  const index = card.offers.findIndex(o => o.id === id);
  if (id && index < 0) throw Error('优惠已移除。');
  if (card.offers.some(o => o.id !== id && sameOffer(o,item))) throw Error('本卡已有相同商家、日期、渠道和返现条件的优惠，请编辑原项。');
  if (index >= 0) card.offers[index] = item;
  else {
    if (card.offers.length >= 500) throw Error('本卡已达 500 项，请先整理已有优惠。');
    card.offers.unshift(item);
  }
}
export function markConfirmed(card, ids) {
  const selection = new Set(ids);
  for (const item of card.offers) {
    if (selection.has(item.id)) item.status = 'enrolled';
  }
}
