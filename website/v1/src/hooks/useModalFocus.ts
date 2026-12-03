import { useEffect, useRef } from 'react';

const focusable = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Contain keyboard focus in a mounted modal and restore its invoker on close. */
export function useModalFocus(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const modal = ref.current;
    if (!modal) return;
    const root = modal.getRootNode() as Document | ShadowRoot;
    const previous = root.activeElement instanceof HTMLElement ? root.activeElement : null;
    // Honor autofocus when present; otherwise keep focus inside while lazy content loads.
    const initial = modal.querySelector<HTMLElement>('[data-dialog-initial-focus]') ?? modal.querySelector<HTMLElement>(focusable) ?? modal;
    initial.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = Array.from(modal.querySelectorAll<HTMLElement>(focusable)).filter((item) => item.getClientRects().length > 0 && !item.closest('[inert]'));
      if (!items.length) { event.preventDefault(); modal.focus(); return; }
      const index = items.indexOf(root.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); items[items.length - 1].focus(); }
      else if (!event.shiftKey && (index === -1 || index === items.length - 1)) { event.preventDefault(); items[0].focus(); }
    };
    modal.addEventListener('keydown', onKeyDown);
    return () => {
      modal.removeEventListener('keydown', onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);
  return ref;
}
