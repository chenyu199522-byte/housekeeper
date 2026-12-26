import {webcrypto} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {verifyBackup} from '../electron/backup-format.mjs';
import type {BackupSettings, User} from '../types';
import {backupScheduler, backupService, type BackupFileInfo, type BackupManifest} from './backup';
import {CURRENT_USER} from './currentUser';
import {db, COLLECTION_KEYS as keys} from './db';

const hour = 3_600_000;
const owner = {id: 'sample-first', username: 'Demo', language: 'en', currency: 'USD'};
const other = {...owner, id: 'sample-second'};
const plan = (patch: Partial<BackupSettings> = {}): BackupSettings => ({
  ...backupService.getDefaultSettings(), enabled: true, folderPath: '/mock/backup', ...patch,
});
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const file = (name: string, mtime: number, fields: Partial<BackupFileInfo> = {}): BackupFileInfo =>
  ({name, path: name, size: 1, mtime, scope: 'user', userId: owner.id, ...fields});
const bridge = () => ({
  checkFolderWritable: vi.fn(async () => ({writable: true})),
  writeBackupFile: vi.fn(async (_input: {data: BackupManifest, fileName: string}) =>
    ({success: true, path: 'new', sizeBytes: 123})),
  listBackupFiles: vi.fn(async (): Promise<BackupFileInfo[]> => []),
  deleteBackupFile: vi.fn(async (_path: string) => true),
});
let ipc: ReturnType<typeof bridge>;

describe('本地文件夹备份', () => {
  beforeEach(() => {
    ipc = bridge();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('katanos', ipc);
    const profile = {...owner, apiKey: 'demo-credential', backupSettings: plan()};
    put(CURRENT_USER, profile);
    put(keys.users, [profile, other]);
    put(keys.todos, [owner, other].map(user => ({id: 'item-' + user.id, userId: user.id})));
    put('katanos_weather_loc_' + other.id, 'other weather');
  });

  afterEach(() => {
    backupScheduler.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('新账户默认关闭，仅备份本人，保留旧间隔并限制自定义设置', () => {
    expect(backupService.getDefaultSettings()).toEqual(backupService.normalizeSettings());
    expect(backupService.normalizeSettings({interval:'30m', maxBackups: 15})).toMatchObject(
      {enabled:false, scope:'user', interval:'30m', retentionValue:15});
    expect(backupService.normalizeSettings({intervalHours: 0, retentionValue: -4})).toMatchObject(
      {intervalHours:1, retentionValue:1});
    expect(backupService.normalizeSettings({intervalHours: 999, retentionValue: 999})).toMatchObject(
      {intervalHours:168, retentionValue:100});
    expect(backupService.normalizeSettings({intervalHours: 5.99, retentionValue: 2.5})).toMatchObject(
      {intervalHours:5, retentionValue:2});
  });

  it('同任务并发只写一次，不同范围独立，生成可验证、无凭据的完整文件', async () => {
    const single = backupService.triggerBackupNow(owner.id, plan({scope:undefined}));
    expect(backupService.triggerBackupNow(owner.id, plan())).toBe(single);
    const all = backupService.triggerBackupNow(owner.id, plan({scope:'all'}));
    expect((await Promise.all([single, all])).every(result => result.success)).toBe(true);
    expect(ipc.writeBackupFile).toHaveBeenCalledTimes(2);
    for (const [request] of ipc.writeBackupFile.mock.calls) {
      const {data: copy, fileName} = request;
      await verifyBackup(copy, {requireSeal: true});
      expect(JSON.stringify(copy)).not.toContain('demo-credential');
      const full = copy.scope === 'all';
      expect(fileName).toContain(full ? '_all_' : '_sample_');
      expect(copy.userId).toBe(full ? null : owner.id);
      const ids = full ? [owner.id, other.id] : [owner.id];
      expect(copy.data.users.map(user => user.id)).toEqual(ids);
      expect(copy.data.todos.map(todo => todo.userId)).toEqual(ids);
      expect(JSON.stringify(copy.extras).includes('other weather')).toBe(full);
    }
    expect(ipc.writeBackupFile.mock.calls.map(([request]) => request.data.scope).sort()).toEqual(['all','user']);
  });

  it('distinguishes offline history from an empty folder', async () => {
    ipc.listBackupFiles.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    await expect(backupService.getBackupHistory(plan().folderPath, owner.id)).rejects.toThrow('offline');
    expect(await backupService.getBackupHistory(plan().folderPath, owner.id)).toEqual([]);
  });

  it('清理只影响已验证新副本所属范围，不按文件名前六位匹配或删除旧云备份', async () => {
    const full = {scope: 'all' as const, userId: undefined};
    ipc.listBackupFiles.mockResolvedValue([
      file('owner-new', 1), file('owner-old', 2), file('other',3,{userId:other.id}),
      file('old-cloud',4,{legacy:true}), file('all-old',5,full), file('all-new',6,full),
      file('legacy-all',7,{...full,legacy:true}), file('unknown',8,{scope:undefined}),
    ]);
    const one = plan({retentionValue:1});
    expect(await backupService.applyRetentionPolicy(one,owner.id,'missing')).toEqual([]);
    expect(await backupService.applyRetentionPolicy(one,owner.id,'other')).toEqual([]);
    expect(await backupService.applyRetentionPolicy(one,owner.id,'owner-new')).toEqual(['owner-old']);
    expect(await backupService.applyRetentionPolicy({...one,scope:'all'},owner.id,'all-new')).toEqual(['all-old']);
    expect(ipc.deleteBackupFile).toHaveBeenCalledTimes(2);
    const rows = await backupService.getBackupHistory(one.folderPath, owner.id);
    expect(rows.map(row => row.name)).toEqual(['legacy-all','all-new','all-old','old-cloud','owner-old','owner-new']);
    expect(await backupService.getBackupHistory(one.folderPath)).toHaveLength(8);
  });

  it('按天保留时，受保护的新文件和其他用户的历史都保留', async () => {
    ipc.listBackupFiles.mockResolvedValue([
      file('old', 1), file('today',Date.now()), file('new', 2), file('other',3,{userId:other.id}),
    ]);
    expect(await backupService.applyRetentionPolicy(plan({retentionMode:'days'}),owner.id,'new')).toEqual(['old']);
  });

  it('上次成功后保存旧草稿、重启或更改设置时，都按剩余时间触发', async () => {
    vi.useFakeTimers();
    const draft = plan({intervalHours:3});
    const status = vi.fn();
    window.addEventListener('katanos:backup-status', status, {once:true});
    backupScheduler.start(owner.id,draft);
    await vi.advanceTimersByTimeAsync(1000);
    const result = await backupService.triggerBackupNow(owner.id,draft);
    expect(result.success).toBe(true);
    expect(status).toHaveBeenCalledTimes(1);
    const run = vi.spyOn(backupScheduler,'runBackup').mockResolvedValue(result);
    await vi.advanceTimersByTimeAsync(hour);
    expect(run).not.toHaveBeenCalled();
    await db.profile.updateSettings(owner.id,{backupSettings:{...draft,retentionValue:4}});
    expect(db.profile.getCurrentUser()?.backupSettings?.lastBackupAt).toBe(result.timestamp);
    backupScheduler.stop();
    backupScheduler.start(owner.id,draft);
    await vi.advanceTimersByTimeAsync(2 * hour - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('includes omitted local profiles in a full restore but leaves them out of a scoped restore',()=>{
    const incoming={...owner,id:'profile-in-snapshot'} as User;
    expect(db.restoreProfileIds({scope:'all',data:{users:[incoming]},currentUser:incoming}))
      .toEqual([owner.id,other.id,incoming.id]);
    expect(db.restoreProfileIds({scope:'user',userId:incoming.id,data:{users:[incoming]}}))
      .toEqual([incoming.id]);
  });

  it('validates before disconnecting a paired profile and preserves data if that step fails',async()=>{
    const stop=vi.fn(async()=>{throw Error('Review the restore again');});
    const backup=db.createFullBackupPayload();
    await expect(db.restore({...backup,data:{...backup.data,archives:undefined}},stop)).rejects.toThrow();
    expect(stop).not.toHaveBeenCalled();
    const original=backup.currentUser!.username;
    backup.currentUser!.username='Replacement';
    await expect(db.restore(backup,stop)).rejects.toThrow('Review the restore again');
    expect(stop).toHaveBeenCalledOnce();
    expect(db.profile.getCurrentUser()?.username).toBe(original);
  });

  it.each(['user','all'] as const)('自动备份 %s 按范围写入并恢复，换设备后不会沿用来源路径', async scope => {
    vi.useFakeTimers();
    const current = plan({scope,intervalHours:7,retentionValue:1});
    await db.profile.updateSettings(owner.id,{backupSettings:current});
    const identity = scope === 'all' ? {scope,userId:undefined} : {scope,userId:owner.id};
    ipc.listBackupFiles.mockResolvedValue([file('new',2,identity),file('old',1,identity)]);
    const run = vi.spyOn(backupScheduler,'runBackup');
    backupScheduler.start(owner.id,current);
    await vi.advanceTimersByTimeAsync(4999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect((await run.mock.results[0].value).success).toBe(true);
    expect(ipc.deleteBackupFile).toHaveBeenCalledWith('old');
    await vi.advanceTimersByTimeAsync(7 * hour - 1);
    expect(run).toHaveBeenCalledTimes(1);
    backupScheduler.stop();
    const copy = ipc.writeBackupFile.mock.calls[0][0].data;
    expect(copy.scope).toBe(scope);
    localStorage.clear();
    await db.restore(copy);
    expect(db.profile.getCurrentUser()?.backupSettings).toBeUndefined();
    expect(db.createFullBackupPayload().data.todos.map(todo => todo.userId))
      .toEqual(scope === 'all' ? [owner.id,other.id] : [owner.id]);
  });

  it.each([['30m', hour / 2], ['monthly', hour * 24 * 30]] as const)(
    '旧间隔 %s 不会被自定义小时覆盖或因浏览器计时溢出而提前启动', async (interval, ms) => {
      vi.useFakeTimers();
      const run = vi.spyOn(backupScheduler,'runBackup').mockResolvedValue({success:true,timestamp:new Date().toISOString()});
      backupScheduler.start(owner.id,plan({interval,runOnStartup:false}));
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(run).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(run).toHaveBeenCalledTimes(1);
    });

  it('暂停取消进行中的自动备份准备，仍允许明确选择立即备份', async () => {
    let resolve!: (data:{writable:boolean})=>void;
    ipc.checkFolderWritable.mockReturnValueOnce(new Promise(done => {resolve = done;}));
    backupScheduler.start(owner.id,plan());
    const pending = backupScheduler.runBackup();
    backupScheduler.start(owner.id,plan({enabled:false}));
    resolve({writable:true});
    expect((await pending).success).toBe(false);
    expect(backupScheduler.isRunning()).toBe(false);
    expect(ipc.writeBackupFile).not.toHaveBeenCalled();
    expect((await backupService.triggerBackupNow(owner.id,plan({enabled:false}))).success).toBe(true);
  });

  it('写入失败保留上次成功时间，不启动清理，过期回复也不污染新范围', async () => {
    const lastBackupAt = '2026-01-01T00:00:00.000Z';
    const current = plan({lastBackupAt});
    await db.profile.updateSettings(owner.id,{backupSettings:current});
    ipc.writeBackupFile.mockRejectedValueOnce(new Error('Mock disk full'));
    expect((await backupService.triggerBackupNow(owner.id,current)).success).toBe(false);
    expect(db.profile.getCurrentUser()?.backupSettings).toMatchObject({lastBackupAt,lastBackupStatus:'failed'});
    expect(ipc.listBackupFiles).not.toHaveBeenCalled();
    const revised = plan({scope:'all',enabled:false});
    await db.profile.updateSettings(owner.id,{backupSettings:revised});
    await backupService.updateBackupStatus(owner.id,current,new Date().toISOString(),'success');
    expect(db.profile.getCurrentUser()?.backupSettings).toEqual(revised);
  });

  it('恢复外部备份不导入路径、开关或保留策略，只复用本机同一资料的设置', async () => {
    const external = plan({folderPath:'/mock/untrusted',scope:'all',retentionValue:1});
    const profiles = [owner,other].map(profile => ({...profile,backupSettings:external})) as User[];
    await db.restore({scope:'all',currentUser:profiles[1],data:{users:profiles}});
    const restored = db.createFullBackupPayload();
    expect(restored.currentUser?.backupSettings).toBeUndefined();
    expect(restored.data.users.find(user=>user.id===owner.id)?.backupSettings).toEqual(plan());
    expect(JSON.stringify(restored)).not.toContain('/mock/untrusted');
    expect(profiles[0].backupSettings).toEqual(external);
    backupService.startScheduler(restored.currentUser!);
    expect(backupScheduler.isRunning()).toBe(false);
    expect(ipc.checkFolderWritable).not.toHaveBeenCalled();
  });
});
