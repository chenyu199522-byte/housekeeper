import { useCallback, useEffect, useRef, useState } from 'react';
import { flushPendingEdits } from './pendingEdits';

/** Autosaving editors must remain mounted until their last keystrokes are durable. */
export function usePageNavigation<T = never>(initialPage: string, prepare?: (destination: string) => void | Promise<void>) {
  const [route, setRoute] = useState<{page: string; context?: T}>({page: initialPage});
  const revision = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  useEffect(() => () => { revision.current += 1; }, []);
  const navigate = useCallback(async (destination: string, context?: T) => {
    const request = ++revision.current;
    let failureTitle = '页面加载失败';
    try {
      const loading = prepare?.(destination);
      if (loading) await loading;
      if (request !== revision.current) return;
      // An editor can receive more input while a cold module is being read.
      failureTitle = '保存未完成';
      saving.current ||= flushPendingEdits().finally(() => { saving.current = null; });
      await saving.current;
      // Commit transient navigation state only with the matching, successfully saved page.
      if (request === revision.current) setRoute({page: destination, context});
    } catch (error) {
      if (request !== revision.current) return;
      window.dispatchEvent(new CustomEvent('katanos:notify', { detail: {
        title: failureTitle, message: `当前页面已保留，请重试。${error instanceof Error ? error.message : ''}`, type: 'error',
      } }));
    }
  }, [prepare]);
  return [route.page, navigate, route.context] as const;
}
