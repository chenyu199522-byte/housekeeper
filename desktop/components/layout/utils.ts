/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
// Layout utilities - extracted from Layout.tsx

/**
 * Format time from seconds to MM:SS
 */
export function formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export {normalizeCategoryName} from '../../services/calendarCategories';

/**
 * Format file size to human readable
 */
export function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Format relative time (e.g., "2 hours ago")
 */
export function formatRelativeTime(date: Date, lang: string): string {
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (lang === 'zh') {
      if (diffMins < 1) return '刚刚';
      if (diffMins < 60) return `${diffMins} 分钟前`;
      if (diffHours < 24) return `${diffHours} 小时前`;
      if (diffDays < 7) return `${diffDays} 天前`;
      return date.toLocaleDateString('zh-CN');
    }
    if (diffMins < 1) return lang === 'it' ? 'Adesso' : 'Just now';
    if (diffMins < 60) return lang === 'it' ? `${diffMins} min fa` : `${diffMins}m ago`;
    if (diffHours < 24) return lang === 'it' ? `${diffHours} ore fa` : `${diffHours}h ago`;
    if (diffDays < 7) return lang === 'it' ? `${diffDays} giorni fa` : `${diffDays}d ago`;

    return date.toLocaleDateString(lang === 'zh' ? 'zh-CN' : lang === 'it' ? 'it-IT' : 'en-US');
}

/**
 * Clamp position to screen bounds
 */
export function clampToScreen(
    x: number,
    y: number,
    width: number,
    height: number
): { x: number; y: number } {
    const { innerWidth, innerHeight } = window;
    return {
        x: Math.max(0, Math.min(x, innerWidth - width)),
        y: Math.max(0, Math.min(y, innerHeight - height)),
    };
}

/**
 * Get backup interval label for display
 */
export function getBackupIntervalLabel(interval: string, lang: string): string {
    if (lang === 'zh') return ({'30m':'30 分钟','1h':'1 小时','6h':'6 小时','12h':'12 小时','24h':'每天','weekly':'每周','monthly':'每月'} as Record<string,string>)[interval] || interval;
    const labels: Record<string, Record<string, string>> = {
        '30m': { it: '30 minuti', en: '30 minutes' },
        '1h': { it: '1 ora', en: '1 hour' },
        '6h': { it: '6 ore', en: '6 hours' },
        '12h': { it: '12 ore', en: '12 hours' },
        '24h': { it: 'Giornaliero', en: 'Daily' },
        'weekly': { it: 'Settimanale', en: 'Weekly' },
        'monthly': { it: 'Mensile', en: 'Monthly' },
    };
    return labels[interval]?.[lang === 'it' ? 'it' : 'en'] || interval;
}
