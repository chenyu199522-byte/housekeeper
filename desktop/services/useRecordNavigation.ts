import { useEffect, useRef } from 'react';
import { takeNavigation, type NavigationRequest } from './navigation';

/** One-shot destinations work both on initial mount and when searching within the current page. */
export function useRecordNavigation(page: NavigationRequest['page'], handler: (target: NavigationRequest) => void | Promise<void>, ready = true) {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const jump = () => {
      void Promise.resolve().then(() => {
        if (!active) return;
        const target = takeNavigation(page);
        if (target) return current.current(target);
      }).catch(error => {
        if (active) window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'无法打开记录',message:error instanceof Error ? error.message : '请重试。',type:'error'}}));
      });
    };
    jump();
    window.addEventListener('katanos:navigate',jump);
    return () => { active = false; window.removeEventListener('katanos:navigate',jump); };
  },[page,ready]);
}

export function focusSearchRecord(attribute: string, id: string) {
  requestAnimationFrame(() => {
    const node = [...document.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(item=>item.getAttribute(attribute)===id);
    if (!node) return;
    document.querySelectorAll('[data-search-focus]').forEach(item=>item.removeAttribute('data-search-focus'));
    node.dataset.searchFocus = 'true'; node.tabIndex = -1;
    node.scrollIntoView({block:'center',behavior:'auto'}); node.focus({preventScroll:true});
  });
}
