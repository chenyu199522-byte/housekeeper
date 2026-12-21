import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION_KEYS as keys, db } from './db';
import { CURRENT_USER } from './currentUser';
import { assertDebtPaymentLinks } from '../electron/backup-constraints.mjs';

const owner = { id: 'owner', username: 'Demo', language: 'zh', currency: 'USD' };
const other = { ...owner, id: 'other' };
const debt = { id: 'loan', userId: owner.id, name: 'Test', balance: 100 };
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const pay = (amount: number) => db.financeDebts.repay(debt.id, amount, '2026-04-07', '还款');
const balance = async () => (await db.financeDebts.list(owner.id))[0].balance;
const entries = () => db.transactions.list(owner.id);

describe('关联债务还款', () => {
  beforeEach(() => {
    put(CURRENT_USER, owner);
    put(keys.users, [owner, other]);
    put(keys.financeDebts, [debt]);
    put(keys.transactions, []);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('编辑和删除按稳定 ID 调整，即使标签或债务名称被改动', async () => {
    put(keys.financeDebts, [debt, { ...debt, id: 'same-name' }]);
    const payment = await pay(40);
    expect(payment.repaymentDebtId).toBe(debt.id);
    expect(await balance()).toBe(60);
    await db.financeDebts.update(debt.id, { name: '新名称' });
    await db.transactions.update(payment.id, { amount: 20, tags: [] });
    expect(await balance()).toBe(80);
    expect((await entries()).map(tx => tx.amount)).toEqual([20]);
    await db.transactions.delete(payment.id);
    expect(await db.financeDebts.list(owner.id)).toEqual([{ ...debt, name: '新名称' }, { ...debt, id: 'same-name' }]);
    expect(await entries()).toEqual([]);
    await expect(db.transactions.delete(payment.id)).rejects.toThrow();
    expect(await balance()).toBe(100);
  });

  it('保留手动更正，并按分处理并发、多笔与重复保存', async () => {
    const payment = await pay(30.01);
    await db.financeDebts.update(debt.id, { balance: 64.99 });
    await Promise.all([pay(14.99), db.transactions.update(payment.id, { amount: 40.01 })]);
    await db.transactions.update(payment.id, { amount: 40.01 });
    expect(await balance()).toBe(40);
    await expect(db.transactions.delete(payment.id, payment)).rejects.toThrow('交易已变化');
    await db.transactions.delete(payment.id);
    expect(await balance()).toBe(80.01);
  });

  it('新增、修改都不允许超额、零值或无效精度，结清后不再收款', async () => {
    for (const amount of [130, -1, 0, 0.001, Infinity, NaN])
      await expect(pay(amount)).rejects.toThrow();
    expect(await entries()).toEqual([]);
    const payment = await pay(40);
    await pay(60);
    await expect(pay(0.01)).rejects.toThrow('超过');
    for (const amount of [40.01, 0, 0.001]) await expect(db.transactions.update(payment.id, { amount })).rejects.toThrow();
    expect(await balance()).toBe(0);
    expect((await entries()).map(tx => tx.amount)).toEqual([40, 60]);
  });

  it('拒绝改为收入、伪造关联、误删债务或跨用户修改', async () => {
    const payment = await pay(20);
    await expect(db.transactions.update(payment.id, { type: 'income' })).rejects.toThrow();
    await expect(db.transactions.update(payment.id, { repaymentDebtId: undefined })).rejects.toThrow();
    await expect(db.transactions.update(payment.id, { userId: other.id })).rejects.toThrow();
    await expect(db.transactions.add(payment)).rejects.toThrow();
    await expect(db.financeDebts.delete(debt.id)).rejects.toThrow('关联还款');
    put(CURRENT_USER, other);
    await expect(pay(20)).rejects.toThrow();
    await expect(db.transactions.delete(payment.id)).rejects.toThrow();
    await expect(db.transactions.update(payment.id, { amount: 40 })).rejects.toThrow();
    await expect(db.financeDebts.update(debt.id, { balance: 0 })).rejects.toThrow();
    await expect(db.financeDebts.delete(debt.id)).rejects.toThrow();
    expect(await balance()).toBe(80);
    expect(await entries()).toHaveLength(1);
  });

  it('旧标签不猜归属，保持原金额和手工余额', async () => {
    const old = { ...await pay(20), repaymentDebtId: undefined };
    put(keys.transactions, [old]);
    await db.transactions.update(old.id, { description: '备注更正' });
    await expect(db.transactions.update(old.id, { tags: [] })).rejects.toThrow('旧还款');
    await expect(db.transactions.update(old.id, { amount: 15 })).rejects.toThrow('旧还款');
    await expect(db.transactions.delete(old.id)).rejects.toThrow('旧还款');
    expect(await balance()).toBe(80);
    expect((await entries())[0]).toMatchObject({ description: '备注更正', amount: 20 });
  });

  it('第二个写入失败时，债务和流水一起回滚', async () => {
    const payment = await pay(40);
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(key, value) {
      if (key === keys.transactions) throw Error('写入失败');
      real.call(this, key, value);
    });
    await expect(db.transactions.update(payment.id, { amount: 10 })).rejects.toThrow('写入失败');
    await expect(db.transactions.delete(payment.id)).rejects.toThrow('写入失败');
    await expect(pay(10)).rejects.toThrow('写入失败');
    expect(await balance()).toBe(60);
    expect((await entries()).map(tx => tx.amount)).toEqual([40]);
  });

  it('备份接受旧记录，拒绝孤立、跨用户关联以及只恢复半边', async () => {
    const payment = await pay(20);
    expect(() => assertDebtPaymentLinks([payment], [debt])).not.toThrow();
    expect(() => assertDebtPaymentLinks([{ ...payment, repaymentDebtId: undefined }], [])).not.toThrow();
    expect(() => assertDebtPaymentLinks([payment], [])).toThrow('还款关联');
    expect(() => assertDebtPaymentLinks([payment], [{ ...debt, userId: other.id }])).toThrow('还款关联');
    await expect(db.restore({ data: { transactions: [] } })).rejects.toThrow('同时恢复');
    await expect(db.restore({ data: { transactions: [payment], financeDebts: [] } })).rejects.toThrow('还款关联');
    expect(await balance()).toBe(80);
    expect(await entries()).toHaveLength(1);
  });
});
