// A question over the page that has to be answered or closed before going on.
import { useEffect, useRef, type ReactNode } from 'react';

export function Dialog({ title, busy = false, wide, onClose, children, actions }: { title: string; busy?: boolean; wide?: boolean; onClose: () => void; children: ReactNode; actions: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  return (
    <dialog ref={box} aria-label={title} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} className={`m-auto max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] ${wide ? 'max-w-[600px]' : 'max-w-[520px]'} overflow-y-auto rounded-xl border border-line bg-panel p-6 text-ink shadow-xl backdrop:bg-black/30`}>
      <h2 className="text-[16px] font-semibold">{title}</h2>
      {children}
      <div className="mt-5 flex flex-wrap justify-end gap-2">{actions}</div>
    </dialog>
  );
}
