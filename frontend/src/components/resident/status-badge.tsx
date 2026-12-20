"use client";

import { useT } from "@/i18n/provider";
import { statusClass, type Status } from "@/lib/issues";

export function StatusBadge({ status }: { status: Status }) {
  const t = useT();
  return <span className={`status-badge ${statusClass[status]}`}><i/>{t(`status.${status}`)}</span>;
}
