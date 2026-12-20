"use client";

import { useEffect } from "react";
import { useT } from "@/i18n/provider";
import { Icon } from "./icon";

export function Toast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const t = useT();
  useEffect(() => {
    const timer = setTimeout(onDismiss, 5500);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <div className="toast" role="status">
      <Icon name="circle"/>
      <span>{message}</span>
      <button aria-label={t("common.dismissNotification")} onClick={onDismiss}><Icon name="close" size={16}/></button>
    </div>
  );
}
