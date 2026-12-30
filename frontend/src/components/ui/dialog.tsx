"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/i18n/provider";
import { Icon } from "./icon";

type Props = {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Opens as a panel on the end side of the screen, so the page behind stays in view. */
  side?: boolean;
};

export function Dialog({ title, children, onClose, wide = false, side = false }: Props) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`dialog ${side ? "drawer" : wide ? "wide-dialog" : ""}`}
      aria-label={title}
      onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="dialog-header">
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label={t("common.closeDialog")} onClick={onClose}><Icon name="close"/></button>
      </div>
      {children}
    </dialog>
  );
}
