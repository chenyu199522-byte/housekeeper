import React, { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { COLLECTIONS, sealPortableBackup } from '../electron/backup-format.mjs';
import { backupService } from '../services/backup';
import type { BackupSettings } from '../types';
import { db } from '../services/db';
import { readProtectedBackup } from './Protection';
import FolderBackupPanel from './FolderBackupPanel';

vi.mock('../services/db', () => ({
  db: { profile: { getCurrentUser: () => null }, restore: vi.fn(), restoreProfileIds:()=>['test'] },
}));
vi.mock('./Protection', () => ({ readProtectedBackup: vi.fn(async raw => raw) }));

const plan = backupService.normalizeSettings({ enabled: false, folderPath: 'test-folder', scope: 'user',
  lastBackupAt: '2025-01-03T00:00:00Z', lastBackupStatus: 'success' });
const bridge = {
  selectBackupFolder: vi.fn(async () => ({ canceled: false, path: 'another-folder' })),
  listBackupFiles: vi.fn(async (_folder: string) => [
    { name: 'profile.json', path: 'profile', scope: 'user', userId: 'test', mtime: 42, size: 2048 },
    { name: 'all.json', path: 'all', scope: 'all', mtime: 33, size: 2500 },
    { name: 'private.json', path: 'other', scope: 'user', userId: 'another', mtime: 50, size: 2048 },
  ]),
  writeBackupFile: vi.fn(),
  readListedBackup: vi.fn(),
  driveBackupStatus: vi.fn(async () => ({ pendingCount: 3, syncDirectory: 'previous-folder' })),
  exportQueuedBackup: vi.fn(async () => ({ canceled: false })),
};

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('katanos', bridge);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Panel({ lang = 'en', saved = plan }: { lang?: string; saved?: BackupSettings }) {
  const [draft, setDraft] = useState(saved);
  return <><FolderBackupPanel lang={lang} userId="test" saved={saved} draft={draft}
    dirty={saved !== draft} saving={false} onChange={setDraft}/>
    <output data-testid="settings">{JSON.stringify(draft)}</output></>;
}

it('keeps the legacy queue separate and waits for an explicit export', async () => {
  render(<Panel saved={backupService.getDefaultSettings()} lang="zh"/>);
  const save = await screen.findByRole('button', { name: '另存最新备份' });
  expect(screen.getByText('请选择本机可访问的文件夹')).toBeTruthy();
  expect(bridge.exportQueuedBackup).not.toHaveBeenCalled();
  expect(bridge.listBackupFiles).not.toHaveBeenCalled();
  fireEvent.click(save);
  expect(await screen.findByText(/已另存最新一份/)).toBeTruthy();
  expect(bridge.exportQueuedBackup).toHaveBeenCalledOnce();
});

it('uses only the saved destination and limits scheduling and retention values', async () => {
  render(<Panel/>);
  expect(await screen.findByText('profile.json')).toBeTruthy();
  expect(screen.getByText('all.json')).toBeTruthy();
  expect(screen.queryByText('private.json')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Change folder' }));
  await screen.findByText('another-folder');
  fireEvent.click(screen.getByRole('button', { name: 'All profiles' }));
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.change(screen.getByLabelText('Interval'), { target: { value: '500' } });
  fireEvent.change(screen.getByLabelText('Keep latest'), { target: { value: '0' } });
  expect(JSON.parse(screen.getByTestId('settings').textContent!)).toMatchObject({
    scope: 'all', enabled: true, folderPath: 'another-folder', intervalHours: 168, retentionValue: 1,
    lastBackupAt: null, lastBackupStatus: null,
  });
  expect(bridge.listBackupFiles).not.toHaveBeenCalledWith('another-folder');
  expect(screen.queryByText('profile.json')).toBeNull();
  expect((screen.getByRole('button', { name: 'Back up now' }) as HTMLButtonElement).disabled).toBe(true);
});

it('allows an immediate backup when scheduling is paused', async () => {
  const spy = vi.spyOn(backupService, 'triggerBackupNow').mockResolvedValue({ success: true, timestamp: new Date().toISOString() });
  render(<Panel/>);
  await screen.findByText('profile.json');
  fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
  await screen.findByText('Backup saved to the selected folder.');
  expect(spy).toHaveBeenCalledWith('test', plan);
});

async function fixture() {
  const profile = { id: 'test', username: 'Art' };
  const data = { ...Object.fromEntries(Object.keys(COLLECTIONS).map(key => [key, []])), users: [profile] };
  return sealPortableBackup({ schemaVersion: '2.0', data, currentUser: profile, userId: 'test',
    scope: 'user', timestamp: '2025-01-03T00:00:00Z' }, '1.0.1');
}

it('routes a history entry through decryption and verification, then waits for confirmation', async () => {
  const payload = await fixture();
  bridge.readListedBackup.mockResolvedValue({ encrypted: true });
  vi.mocked(readProtectedBackup).mockResolvedValueOnce(payload);
  vi.mocked(db.restore).mockRejectedValueOnce(Error('blocked'));
  render(<Panel/>);
  const [restore] = await screen.findAllByRole('button', { name: 'Restore' });
  fireEvent.click(restore);
  // The dialog's text mounts before showModal exposes the controls.
  const dialog = within(await screen.findByRole('dialog', { name: 'Restore this backup?' }));
  expect(dialog.getByText('Checksum verified')).toBeTruthy();
  expect(bridge.readListedBackup).toHaveBeenCalledWith('profile');
  expect(readProtectedBackup).toHaveBeenCalledWith({ encrypted: true });
  expect(db.restore).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm and restore' }));
  await screen.findByRole('alert');
  expect(db.restore).toHaveBeenCalledWith(payload);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('explicitly confirms the affected pairing and detaches it before an older restore',async()=>{
  const payload=await fixture();
  const deviceSync=vi.fn(async (_id:string,action:string,_data:unknown)=>action==='restore-plan'?
    {token:'one-use',paired:[{id:'test',folder:'Shared folder'}]}:undefined);
  vi.stubGlobal('katanos',{...bridge,deviceSync});
  vi.spyOn(db.profile,'getCurrentUser').mockReturnValue(payload.currentUser);
  bridge.readListedBackup.mockResolvedValue(payload);
  const commit=vi.fn();
  vi.mocked(db.restore).mockImplementationOnce(async (_payload,beforeCommit)=>{
    await beforeCommit?.();commit();throw Error('cancelled test');
  });
  render(<Panel/>);
  fireEvent.click((await screen.findAllByRole('button',{name:'Restore'}))[0]);
  const dialog = within(await screen.findByRole('dialog', { name: 'Restore this backup?' }));
  expect(dialog.getByText('Save the pairing keys and folders first')).toBeTruthy();
  const button=dialog.getByRole('button',{name:'Confirm and restore'}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(deviceSync).toHaveBeenCalledTimes(1);
  expect(db.restore).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('checkbox',{name:/I saved the keys/}));
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  await screen.findByRole('alert');
  expect(deviceSync).toHaveBeenLastCalledWith('test','forget',{token:'one-use'});
  expect(deviceSync.mock.invocationCallOrder[1]).toBeLessThan(commit.mock.invocationCallOrder[0]);
});

it('allows file selection without a configured folder, supports cancel, and blocks corrupted files', async () => {
  const payload = await fixture();
  const view = render(<Panel saved={backupService.getDefaultSettings()}/>);
  const input = view.container.querySelector('input[type=file]')!;
  function select(data: unknown) {
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(data)], 'demo.json')] } });
  }
  select(payload);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  select({ ...payload, timestamp: '2025-01-05T00:00:00Z' });
  await screen.findByRole('alert');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(db.restore).not.toHaveBeenCalled();
});
