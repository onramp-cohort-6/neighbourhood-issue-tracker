"use client";

import { Dialog } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";

const steps: { key: "snap" | "voice" | "progress"; icon: IconName }[] = [
  { key: "snap", icon: "camera" }, { key: "voice", icon: "people" }, { key: "progress", icon: "circle" },
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Dialog title={t("help.title")} onClose={onClose}>
      <div className="dialog-body help-content">
        <p className="muted">{t("help.intro")}</p>
        {steps.map(step => (
          <div className="help-step" key={step.key}>
            <span className="stat-icon green"><Icon name={step.icon}/></span>
            <div><h3>{t(`help.steps.${step.key}.title`)}</h3><p>{t(`help.steps.${step.key}.text`)}</p></div>
          </div>
        ))}
        <div className="info-note"><Icon name="shield"/><div><strong>{t("help.previewTitle")}</strong><p>{t("help.previewText")}</p></div></div>
        <p className="small muted">{t("help.emergency")}</p>
      </div>
    </Dialog>
  );
}
