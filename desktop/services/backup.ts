/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import {sealPortableBackup} from '../electron/backup-format.mjs';
import { User, BackupSettings, BackupInterval } from '../types';
import { db } from './db';
import { t } from './translations';
import {version as appVersion} from '../package.json';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';

export interface BackupResult {
  success: boolean;
  path?: string;
  timestamp: string;
  error?: string;
  sizeBytes?: number;
}

export interface AIExportResult {
  canceled?: boolean;
  path?: string;
  readingPath?: string;
  folderPath?: string;
  folderOpened?: boolean;
  recordCount?: number;
  attachmentCount?: number;
  warnings?: string[];
}

export interface BackupFileInfo {
  name: string;
  path: string;
  size: number;
  mtime: number;
  scope: 'all' | 'user';
  legacy?: boolean;
  userId?: string;
}

export interface BackupManifest {
  archivesVersion?: number;
  schemaVersion: string;
  appVersion: string;
  timestamp: string;
  backupId: string;
  scope: 'user' | 'all';
  userId: string | null;
  currentUser: User | null;
  data: ReturnType<typeof db.createUserBackupPayload>['data'];
  extras: Record<string, any>;
}

const INTERVAL_MS: Record<BackupInterval, number> = {
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
};

const normalizeInterval = (interval: string): BackupInterval => {
  if (interval === 'hourly') return '1h';
  if (interval === 'monthly') return 'monthly';
  if (interval === 'daily' || interval === 'weekly') return interval;
  if (interval === '30m' || interval === '1h' || interval === '6h' || interval === '12h' || interval === '24h') {
    return interval;
  }
  return '24h';
};

const defaults: BackupSettings = {
  enabled: false, folderPath: '', scope: 'user', interval: '24h',
  retentionMode: 'count', retentionValue: 10, runOnStartup: true,
  lastBackupAt: null, lastBackupStatus: null,
};

function normalizeSettings(input: Partial<BackupSettings> & {maxBackups?: number} = {}): BackupSettings {
  const count = Number.isFinite(input.retentionValue) ? input.retentionValue : input.maxBackups;
  const days = input.retentionMode === 'days';
  return {
    enabled: input.enabled === true,
    folderPath: typeof input.folderPath === 'string' && input.folderPath.trim() ? input.folderPath : '',
    scope: input.scope === 'all' ? 'all' : 'user',
    interval: normalizeInterval(input.interval ?? defaults.interval),
    ...(Number.isFinite(input.intervalHours)
      ? {intervalHours: Math.min(168, Math.max(1, Math.floor(input.intervalHours!)))} : {}),
    retentionMode: days ? 'days' : 'count',
    retentionValue: Number.isFinite(count)
      ? Math.min(days ? Number.MAX_SAFE_INTEGER : 100, Math.max(1, Math.floor(count!))) : defaults.retentionValue,
    runOnStartup: input.runOnStartup ?? defaults.runOnStartup,
    lastBackupAt: input.lastBackupAt && Number.isFinite(Date.parse(input.lastBackupAt)) ? input.lastBackupAt : null,
    lastBackupStatus: input.lastBackupStatus === 'success' || input.lastBackupStatus === 'failed'
      ? input.lastBackupStatus : null,
  };
}

function sameDestination(a: BackupSettings, b: BackupSettings) {
  return a.folderPath === b.folderPath && (a.scope ?? 'user') === (b.scope ?? 'user');
}

const generateBackupId = (): string => {
  return `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 8)}`;
};

const formatTimestamp = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
};

class BackupScheduler {
  private intervalId: number | null = null;
  private generation = 0;
  private userId: string | null = null;
  private settings: BackupSettings | null = null;

  start(userId: string, input: BackupSettings) {
    this.stop();
    const settings = normalizeSettings(input);
    if (!userId || !settings.enabled || !settings.folderPath) return;
    this.userId = userId;
    this.settings = settings;

    // Layout drafts can predate a completed manual or scheduled backup.
    const current = db.profile.getCurrentUser();
    if (current?.id === userId && current.backupSettings?.lastBackupAt) {
      this.recordSuccess(userId, current.backupSettings, current.backupSettings.lastBackupAt);
    }
    const intervalMs = settings.intervalHours ? settings.intervalHours * INTERVAL_MS['1h'] : INTERVAL_MS[settings.interval];
    const now = Date.now();
    const last = Date.parse(settings.lastBackupAt ?? '');
    const due = last <= now ? last + intervalMs : NaN;
    const deadline = due > now ? due : now + (settings.runOnStartup ? 5000 : intervalMs);
    this.schedule(deadline, intervalMs, this.generation);
  }

  recordSuccess(userId: string, settings: BackupSettings, timestamp: string) {
    if (this.userId !== userId || !this.settings || !sameDestination(this.settings, settings)) return;
    const last = Date.parse(this.settings.lastBackupAt ?? '');
    if (!(last >= Date.parse(timestamp) && last <= Date.now())) this.settings.lastBackupAt = timestamp;
  }

  private schedule(deadline: number, intervalMs: number, generation: number) {
    // Browsers clamp delays above 2^31-1 to almost zero (a month exceeds it).
    this.intervalId = window.setTimeout(async () => {
      if (generation !== this.generation) return;
      // A manual backup may have succeeded since this timer was armed.
      const last = Date.parse(this.settings?.lastBackupAt ?? '');
      const next = last <= Date.now() ? Math.max(deadline, last + intervalMs) : deadline;
      if (Date.now() < next) { this.schedule(next, intervalMs, generation); return; }
      try { await this.runBackup(); }
      finally {
        if (generation === this.generation) this.schedule(Date.now() + intervalMs, intervalMs, generation);
      }
    }, Math.min(2147483647, Math.max(0, deadline - Date.now())));
  }

  stop() {
    this.generation++;
    if (this.intervalId !== null) {
      window.clearTimeout(this.intervalId);
      this.intervalId = null;
    }
    this.userId = null;
    this.settings = null;
  }

  async runBackup(): Promise<BackupResult> {
    if (!this.userId || !this.settings?.enabled || !this.settings.folderPath) {
      return {
        success: false,
        timestamp: new Date().toISOString(),
        error: 'No user or folder configured',
      };
    }

    const generation = this.generation;
    return backupService.triggerBackupNow(this.userId, this.settings, () => generation === this.generation);
  }

  isRunning(): boolean {
    return this.intervalId !== null;
  }

  getCurrentUserId(): string | null {
    return this.userId;
  }
}

export const backupScheduler = new BackupScheduler();
const pendingBackups = new Map<string, Promise<BackupResult>>();

export const backupService = {
  async exportAIReading(userId: string): Promise<AIExportResult> {
    await flushPendingEdits();
    const payload = await financeWrite(async () => db.createUserBackupPayload(userId));
    const sealed = await sealPortableBackup(payload, appVersion);
    if (window.katanos?.exportAIReading) return window.katanos.exportAIReading(sealed);
    const blob = new Blob([JSON.stringify(sealed.aiReadable, null, 2)], {type:'application/json;charset=utf-8'});
    const url = URL.createObjectURL(blob), anchor = document.createElement('a');
    anchor.href = url; anchor.download = `housekeeper-ai-${sealed.timestamp.replace(/[:.]/g,'-')}.json`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return {canceled:false};
  },
  getNotificationLang(): string {
    const currentUser = db.profile.getCurrentUser();
    return currentUser?.language || 'en';
  },
  /**
   * Get default backup settings
   */
  getDefaultSettings(): BackupSettings {
    return {...defaults};
  },
  normalizeSettings,

  /**
   * Trigger an immediate backup
   */
  triggerBackupNow(userId: string, input: BackupSettings, active?: () => boolean): Promise<BackupResult> {
    const settings = normalizeSettings(input);
    const key = JSON.stringify([userId, settings.scope, settings.folderPath]);
    const pending = pendingBackups.get(key);
    if (pending) return pending;
    const task = this.performBackup(userId, settings, active).finally(() => pendingBackups.delete(key));
    pendingBackups.set(key, task);
    return task;
  },

  async performBackup(userId: string, settings: BackupSettings, active: () => boolean = () => true): Promise<BackupResult> {
    const timestamp = new Date();
    const isoTimestamp = timestamp.toISOString();
    const scope = settings.scope === 'all' ? 'all' : 'user';
    const paused = {success: false, timestamp: isoTimestamp, error: 'Backup paused'};

    if (!userId || !settings.folderPath) {
      return {
        success: false,
        timestamp: isoTimestamp,
        error: 'No backup folder configured',
      };
    }

    try {
      // Check if folder is writable
      if (window.katanos?.checkFolderWritable) {
        const { writable } = await window.katanos.checkFolderWritable(settings.folderPath);
        if (!active()) return paused;
        if (!writable) {
          await this.updateBackupStatus(userId, settings, isoTimestamp, 'failed');
          this.notifyBackupFailure('backupFolderNotWritable');
          return {
            success: false,
            timestamp: isoTimestamp,
            error: 'Folder not writable',
          };
        }
      }

      // Build backup payload
      await flushPendingEdits();
      const userPayload = await financeWrite(async () =>
        scope === 'all' ? db.createFullBackupPayload() : db.createUserBackupPayload(userId));
      if (!active()) return paused;
      if (userPayload.currentUser?.id !== userId) throw new Error('Backup profile changed');
      const manifest = await sealPortableBackup({
        schemaVersion: '2.0',
        archivesVersion: userPayload.archivesVersion,
        appVersion: appVersion,
        timestamp: isoTimestamp,
        backupId: generateBackupId(),
        scope,
        userId: scope === 'all' ? null : userId,
        currentUser: userPayload.currentUser,
        data: userPayload.data,
        extras: userPayload.extras || {},
      }, appVersion);

      // Generate filename
      if (!active()) return paused;
      const shortUserId = scope === 'all' ? 'all' : userId.slice(0, 6).replace(/[^\w-]/g, '_');
      const fileName = `katanos-backup-${formatTimestamp(timestamp)}_${shortUserId}_${manifest.backupId}.json`;

      // Write backup file atomically
      if (window.katanos?.writeBackupFile) {
        const result = await window.katanos.writeBackupFile({
          folderPath: settings.folderPath,
          fileName,
          data: manifest,
        });

        if (!result.success) {
          await this.updateBackupStatus(userId, settings, isoTimestamp, 'failed');
          this.notifyBackupFailure('backupWriteFailed');
          return {
            success: false,
            timestamp: isoTimestamp,
            error: result.error || 'Write failed',
          };
        }

        // Never prune history without a positively identified new copy.
        if (result.path && active()) await this.applyRetentionPolicy(settings, userId, result.path);

        await this.updateBackupStatus(userId, settings, isoTimestamp, 'success');
        // Notify success
        this.notifyBackupSuccess();

        return {
          success: true,
          path: result.path,
          timestamp: isoTimestamp,
          sizeBytes: result.sizeBytes ?? new Blob([JSON.stringify(manifest, null, 2)]).size,
        };
      } else {
        // Fallback for browser/web version - download file
        const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        await this.updateBackupStatus(userId, settings, isoTimestamp, 'success');
        return {
          success: true,
          timestamp: isoTimestamp,
          sizeBytes: blob.size,
        };
      }
    } catch (error) {
      await this.updateBackupStatus(userId, settings, isoTimestamp, 'failed');
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.notifyBackupFailure('backupError');
      return {
        success: false,
        timestamp: isoTimestamp,
        error: errorMessage,
      };
    }
  },

  /**
   * Apply retention policy - delete old backups
   */
  async applyRetentionPolicy(input: BackupSettings, userId?: string, writtenPath?: string): Promise<string[]> {
    const settings = normalizeSettings(input);
    if (!settings.folderPath || !writtenPath || !window.katanos?.listBackupFiles) {
      return [];
    }

    try {
      const files = await window.katanos.listBackupFiles(settings.folderPath);
      if (!files || files.length === 0) return [];

      // Only prune the destination just written. Unknown ownership or legacy cloud
      // copies are never candidates, even if they share a filename prefix.
      const owned = files.filter(file => !file.legacy && file.scope === settings.scope &&
        (file.scope === 'all' ? !file.userId : userId && file.userId === userId) &&
        Number.isFinite(file.mtime));
      if (!owned.some(file => file.path === writtenPath)) return [];
      // Reserve a slot for the new file even after clock corrections.
      const older = owned.filter(file => file.path !== writtenPath).sort((a, b) => b.mtime - a.mtime);
      const toDelete = settings.retentionMode === 'count'
        ? older.slice(settings.retentionValue - 1)
        : older.filter(file => file.mtime < Date.now() - settings.retentionValue * INTERVAL_MS.daily);

      const deletedPaths: string[] = [];
      for (const file of toDelete) {
        if (window.katanos?.deleteBackupFile) {
          try {
            if (await window.katanos.deleteBackupFile(file.path)) deletedPaths.push(file.path);
          } catch {
            // Ignore individual delete failures
          }
        }
      }

      return deletedPaths;
    } catch {
      return [];
    }
  },

  /**
   * Get list of existing backup files
   */
  async getBackupHistory(folderPath: string, userId?: string): Promise<BackupFileInfo[]> {
    if (!folderPath || !window.katanos?.listBackupFiles) {
      return [];
    }

    // Let the panel distinguish an unavailable disk from a genuinely empty folder.
    const files = await window.katanos.listBackupFiles(folderPath);
    return files.filter(file => userId === undefined || file.scope === 'all' ||
      (file.scope === 'user' && !!userId && file.userId === userId)).sort((a, b) => b.mtime - a.mtime);
  },

  /**
   * Start the backup scheduler for a user
   */
  startScheduler(user: User) {
    const settings = user.backupSettings;
    if (!settings?.enabled) {
      backupScheduler.stop();
      return;
    }
    backupScheduler.start(user.id, settings);
  },

  /**
   * Stop the backup scheduler
   */
  stopScheduler() {
    backupScheduler.stop();
  },

  async updateBackupStatus(
    userId: string,
    settings: BackupSettings,
    isoTimestamp: string,
    status: 'success' | 'failed'
  ) {
    if (status === 'success') backupScheduler.recordSuccess(userId, settings, isoTimestamp);
    try {
      const saved = await db.profile.updateSettings(userId, previous => {
        const current = previous.backupSettings;
        // A delayed IPC reply must not reactivate a removed plan or overwrite a new target.
        if (!current || !sameDestination(current, settings)) return {};
        return {backupSettings: {
          ...current,
          lastBackupAt: status === 'success' ? isoTimestamp : current.lastBackupAt,
          lastBackupStatus: status,
        }};
      });
      const plan = saved.backupSettings;
      if (plan && sameDestination(plan, settings)) {
        window.dispatchEvent(new CustomEvent('katanos:backup-status', {detail: {
          userId, folderPath: plan.folderPath, scope: plan.scope ?? 'user',
          lastBackupAt: plan.lastBackupAt, lastBackupStatus: plan.lastBackupStatus,
        }}));
      }
    } catch (error) {
      console.warn('Failed to persist backup status', error);
    }
  },

  /**
   * Notify backup success
   */
  notifyBackupSuccess() {
    const lang = this.getNotificationLang();
    window.dispatchEvent(
      new CustomEvent('katanos:notify', {
        detail: {
          title: t('backupSuccess', lang) || 'Backup exported successfully!',
          message: t('backupNowSuccess', lang) || 'Backup completed successfully!',
          type: 'success',
          silent: true,
        },
      })
    );
  },

  /**
   * Notify backup failure
   */
  notifyBackupFailure(messageKey: string) {
    const lang = this.getNotificationLang();
    const messageMap: Record<string, string> = {
      backupFolderNotWritable: t('backupFolderNotWritable', lang),
      backupWriteFailed: t('backupWriteFailed', lang),
      backupError: t('backupError', lang),
    };
    const message = messageMap[messageKey] || t('backupError', lang) || messageKey;
    window.dispatchEvent(
      new CustomEvent('katanos:notify', {
        detail: {
          title: t('error', lang) || 'Error',
          message,
          type: 'warning',
        },
      })
    );
  },

  /**
   * Select backup folder (opens native dialog)
   */
  async selectBackupFolder(): Promise<string | null> {
    if (!window.katanos?.selectBackupFolder) {
      return null;
    }
    const result = await window.katanos.selectBackupFolder();
    if (result.canceled || !result.path) {
      return null;
    }
    return result.path;
  },

  /**
   * Convert interval to human-readable label
   */
  getIntervalLabel(interval: BackupInterval, lang: string): string {
    const labels: Record<BackupInterval, Record<string, string>> = {
      '30m': { it: 'Ogni 30 minuti', en: 'Every 30 minutes', fr: 'Toutes les 30 minutes', es: 'Cada 30 minutos', de: 'Alle 30 Minuten' },
      '1h': { it: 'Ogni ora', en: 'Every hour', fr: 'Toutes les heures', es: 'Cada hora', de: 'Jede Stunde' },
      '6h': { it: 'Ogni 6 ore', en: 'Every 6 hours', fr: 'Toutes les 6 heures', es: 'Cada 6 horas', de: 'Alle 6 Stunden' },
      '12h': { it: 'Ogni 12 ore', en: 'Every 12 hours', fr: 'Toutes les 12 heures', es: 'Cada 12 horas', de: 'Alle 12 Stunden' },
      '24h': { it: 'Ogni 24 ore', en: 'Every 24 hours', fr: 'Toutes les 24 heures', es: 'Cada 24 horas', de: 'Alle 24 Stunden' },
      daily: { it: 'Giornaliero', en: 'Daily', fr: 'Quotidien', es: 'Diario', de: 'Täglich' },
      weekly: { it: 'Settimanale', en: 'Weekly', fr: 'Hebdomadaire', es: 'Semanal', de: 'Wöchentlich' },
      monthly: { it: 'Mensile', en: 'Monthly', fr: 'Mensuel', es: 'Mensual', de: 'Monatlich' },
    };
    if (lang === 'zh') return ({'30m':'每 30 分钟','1h':'每小时','6h':'每 6 小时','12h':'每 12 小时','24h':'每 24 小时',daily:'每天',weekly:'每周',monthly:'每 30 天'})[interval] || interval;
    return labels[interval]?.[lang] || labels[interval]?.en || interval;
  },
};

export default backupService;

