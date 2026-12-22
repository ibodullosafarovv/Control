import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

/** Browser top-layer dialog, even when mounted inside a clipped ShadowRoot. */
export function DemoDialog({ onDismiss, children, ...props }: ComponentPropsWithoutRef<'dialog'> & { onDismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const root = dialog.getRootNode() as Document | ShadowRoot;
    const invoker = root.activeElement;
    dialog.showModal();
    return () => { dialog.close(); if (invoker instanceof HTMLElement && invoker.isConnected) invoker.focus({preventScroll:true}); };
  }, []);
  return <dialog {...props} ref={ref} className="demo-top-dialog" aria-label={props['aria-label'] || 'Demo editor'} onCancel={event => { event.preventDefault(); onDismiss(); }} onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}>{children}</dialog>;
}
