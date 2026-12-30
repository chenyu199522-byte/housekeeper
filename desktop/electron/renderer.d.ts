/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
export {};

type LoginStartStatus = 'enabled' | 'disabled' | 'other' | 'off' | 'unavailable';

interface BackupFileInfo {
  name: string;
  path: string;
  size: number;
  mtime: number;
  scope: 'all' | 'user';
  legacy?: boolean;
  userId?: string;
}

declare global {
  type SoftwareUpdateAction = 'status'|'check'|'enable'|'disable'|'download'|'later'|'skip'|'install';
  interface SoftwareUpdateStatus {
    current: string;
    latest?: string;
    notes?: { zh: string; en: string };
    automatic: boolean;
    phase: 'idle'|'checking'|'available'|'downloading'|'ready'|'installing'|'error'|'current'|'skipped'|'deferred';
    progress: number;
    error?: string;
    history: Array<{ at: string; version: string; result: 'installed'|'rollback'|'failed'|'skipped'|'downloaded' }>;
  }
  interface ProtectionState {
    level: 'free'|'standard'|'advanced'
    mode: 'off'|'startup'|'idle'
    minutes: number
    allowExternal: boolean
    allowTimers: boolean
    revision: number
    damaged: boolean
    cold: boolean
    locked: boolean
    migrating: boolean
    advanced?: boolean
  }
  interface Window {
    katanos?: {
      readonly demoMode?: boolean;
      readonly initialLanguage?: 'zh' | 'en';
      setDisplayLanguage?: (language: string) => Promise<boolean>;
      setAppIdentity?: (identity: {name: string; icon: string}) => Promise<boolean>;
      reloadDemoPreview?: () => Promise<boolean>;
      artwork?: import("../services/artwork").ArtworkBridge;
      softwareUpdate?: (action: SoftwareUpdateAction) => Promise<SoftwareUpdateStatus>;
      openDemo?: () => Promise<void>;
      chooseSyncFolder?: (userId:string) => Promise<string|null>;
      deviceSync?: (userId:string,action:string,payload?:unknown) => Promise<any>;
      lockStatus?:()=>Promise<ProtectionState>
      lockNow?:()=>Promise<ProtectionState>
      unlock?:(password:string)=>Promise<ProtectionState>
      configureLock?:(input:ProtectionState&{password?:string;current?:string})=>Promise<ProtectionState>
      finishProtection?:()=>Promise<ProtectionState>
      storageCipher?:(action:'read'|'write',rows:[string,string][])=>Promise<{protected:boolean;rows:[string,string][];migrating?:boolean}>
      externalAccessFolder?:()=>Promise<boolean>
      openProtectedBackup?:(data:unknown,password:string)=>Promise<any>
      onLockChange?:(callback:(state:ProtectionState)=>void)=>()=>void
      classicResult?: (ok:boolean) => Promise<void>;
      loginStartStatus?: () => Promise<LoginStartStatus>;
      setLoginStart?: (enabled:boolean) => Promise<LoginStartStatus>;
      storageStats?: () => Promise<{
        profiles:number;modules:number;parts:number;bankBackups:number;assistantBackups:number;
        phase:'waiting'|'working'|'done'|'attention';processed:number;failed:number;
      }>;
      assistantEntryReady?: (userId:string|null)=>Promise<unknown>;
      assistantEntryReply?: (payload:{id:string;result?:unknown;error?:string})=>Promise<unknown>;
      assistantEntryBackup?: (input:{key:string;payload:unknown})=>Promise<{fileName:string;digest:string}>;
      assistantUndoRow?: (input:{userId:string;collection:string;id:string;fileName:string;digest:string})=>Promise<Record<string,any>|null>;
      onAssistantEntryRequest?: (callback:(request:any)=>void)=>()=>void;
      aiPackageAction?: (packagePath:string,action:'folder'|'copyPrompt'|'chatgpt'|'copyFile'|'copyReading')=>Promise<boolean>;
      bankImportStatus:()=>Promise<import('../services/bankRunStatus').BankFileStatus>;
      bankImportResult:(input:{userId:string;fileDigest:string})=>Promise<{fileDigest:string;status:string;ledgerStatus:string;receipt?:unknown;error?:string;errorCode?:string}>;
      bankImportControlReady?:(userId:string)=>Promise<boolean>;
      bankImportScan:(userId:string)=>Promise<any[]>;
      bankImportBackup:(input:{key:string;payload:unknown})=>Promise<{fileName:string;digest:string}>;
      bankImportVerifyBackup:(evidence:{fileName:string;digest:string})=>Promise<boolean>;
      bankImportReadPriorState?:(input:{evidence:{fileName:string;digest:string};userId:string})=>Promise<import('../services/bankProjectionRepair').PriorEvidence|null>;
      bankImportReadBackupRows:(input:{evidence:{fileName:string;digest:string};userId:string;transactionIds:string[]})=>Promise<{fileName:string;digest:string;rows:import('../types').Transaction[]}>;
      bankImportOpenFolder:()=>Promise<void>;
      bankImportReply:(input:{id:string;result?:unknown;error?:string})=>Promise<void>;
      onBankImportRequest:(callback:(request:any)=>void)=>()=>void;
      importUbBackup: () => Promise<{ canceled?: boolean; payload?: unknown; name?: string }>;
      saveUbSafetyBackup: (payload: unknown) => Promise<{ path: string }>;
      exportUbFile: (content: string, format: "csv" | "json") => Promise<{ canceled?: boolean; path?: string }>;
      saveSnapshot: (payload: unknown, options?: { background: true }) => Promise<{ path?: string }>;
      saveBackgroundSnapshot?: (payload: unknown) => Promise<{ path?: string; reference?: string }>;
      saveFinanceLite?:(bytes:Uint8Array)=>Promise<boolean>;
      exportBankRewardsCsv: (content: string, suggestedName: string) => Promise<{ canceled?: boolean; path?: string }>;
      exportAIReading?: (payload: unknown) => Promise<import('../services/backup').AIExportResult>;
      exportSnapshot: (
        payload: unknown,
        suggestedName?: string
      ) => Promise<{ canceled?: boolean; path?: string }>;
      exportUserFolder: (
        payload: unknown,
        suggestedName?: string
      ) => Promise<{ canceled?: boolean; path?: string }>;
      importUserFolder: () => Promise<{ canceled?: boolean; payload?: unknown }>;
      setFullScreen: (enabled: boolean) => Promise<boolean>;
      isFullScreen: () => Promise<boolean>;
      onFullScreenChanged: (callback: (enabled: boolean) => void) => () => void;
      minimize: () => Promise<boolean>;
      confirmClose: (behavior?: 'quit' | 'tray') => Promise<boolean>;
      deleteUserData: (userId: string) => Promise<boolean>;
      openExternal: (url: string) => Promise<boolean>;
      copyText: (text: string) => Promise<boolean>;
      logError: (payload: unknown) => Promise<boolean>;
      onOpenAssistant?: (userId:string,callback:()=>void)=>()=>void;
      generateAI?: (input:{agent?:{steps:{name:string;args:string;callId:string;result:string}[]};requestId?:string;apiKey:string;prompt:string;model?:string;json?:boolean;webSearch?:boolean;test?:boolean;dailyDigest?:boolean;language?:string}) => Promise<{ok:boolean;call?:{name:string;args:string;callId:string};text?:string;error?:string;retryable?:boolean;sources?:{title:string;uri:string}[]}>;
      cancelAI?: (requestId:string) => Promise<boolean>;
      encryptSecret: (value: string) => Promise<{ ok?: boolean; value?: string; error?: string }>;
      decryptSecret: (value: string) => Promise<{ ok?: boolean; value?: string; error?: string }>;
      getAppInfo: () => Promise<{
        appVersion?: string;
        appName?: string;
        isPackaged?: boolean;
        appPath?: string;
        userDataPath?: string;
        katanosDataPath?: string;
        logDir?: string;
        platform?: string;
        arch?: string;
        osVersion?: string;
        locale?: string;
        logPath?: string;
        electronVersion?: string;
        chromeVersion?: string;
        nodeVersion?: string;
        v8Version?: string;
        uptimeSec?: number;
        startedAt?: string;
        totalMemory?: number;
        freeMemory?: number;
      }>;
      openLogFolder: () => Promise<{ ok?: boolean; error?: string }>;
      signalReady: () => Promise<void>;
      onRequestClose: (callback: (forceQuit: boolean) => void) => () => void;
      driveBackupStatus: () => Promise<{
        enabled:boolean;connected:boolean;account:string;folderUrl:string;transport?:string;syncDirectory?:string;
        intervalHours?:number;needsFreshBackup?:boolean;lastDeliveredAt?:string|null;lastPreparedAt:string|null;
        lastUploadedAt:string|null;pending:boolean;error:string|null;pendingCount?:number;latestSize?:number;
        lastAttemptAt?:string|null;lastAttemptKind?:'prepare'|'handoff'|'upload'|null;lastSuccessAt?:string|null;attemptFromReceipt?:boolean;
        runState?:'paused'|'processing'|'offline'|'action'|'failed'|'queued'|'idle';
        cloudState?:'none'|'waiting'|'unverified'|'verified';
      }>;
      exportQueuedBackup: () => Promise<{ canceled: boolean; path?: string }>;
      readListedBackup: (filePath:string) => Promise<unknown>;
      selectBackupFolder: () => Promise<{ canceled: boolean; path: string | null }>;
      writeBackupFile: (options: {
        folderPath: string;
        fileName: string;
        data: unknown;
      }) => Promise<{ success: boolean; path?: string; sizeBytes?: number; error?: string }>;
      listBackupFiles: (folderPath: string) => Promise<BackupFileInfo[]>;
      deleteBackupFile: (filePath: string) => Promise<boolean>;
      checkFolderWritable: (folderPath: string) => Promise<{ writable: boolean }>;
    };
  }
}
