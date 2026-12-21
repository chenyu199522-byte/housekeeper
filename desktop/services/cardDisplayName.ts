import {cardDisplayName} from './cardFlowModel';
export {accountCardDisplayName, cardDisplayName} from './cardFlowModel';

/** Refuse user or assistant input before persistence instead of silently changing an intended name. */
export function assertCardNamePrivate(name: string) {
  const normalized = name.trim().normalize('NFKC');
  if (cardDisplayName(normalized) !== normalized || /(?:\p{Nd}\D*){12}/u.test(normalized))
    throw new Error('名称和卡种中请勿填写卡号。需要记录尾号时，请在卡片详情中手动填写。');
}
