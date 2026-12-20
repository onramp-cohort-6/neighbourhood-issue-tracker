"use client";

import { useState } from "react";
import { HelpDialog } from "@/components/dialogs/help-dialog";
import { UpdatesDialog } from "@/components/dialogs/updates-dialog";
import { IssueDetail } from "@/components/issue/issue-detail";
import { MasterDashboard } from "@/components/master/master-dashboard";
import { MunicipalWorkspace } from "@/components/municipal/municipal-workspace";
import { ReportForm } from "@/components/report/report-form";
import { IssueBrowser } from "@/components/resident/issue-browser";
import { Overview } from "@/components/resident/overview";
import { PageHeading } from "@/components/resident/page-heading";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { canOpen, homeViewFor, isStaffView, type View } from "@/components/shell/views";
import { Toast } from "@/components/ui/toast";
import { useIssueStore } from "@/hooks/use-issue-store";
import { useWorkspaceSession } from "@/hooks/use-workspace-session";
import { useI18n } from "@/i18n/provider";
import type { Issue, Municipality } from "@/lib/issues";
import { canManageIssues, type DemoSession, type Workspace } from "@/lib/session";

type Modal = "report" | "help" | "updates" | null;

export default function BaladiApp({ workspace }: { workspace: Workspace }) {
  const { t } = useI18n();
  const { session, signOut } = useWorkspaceSession(workspace);
  if (!session) return <main className="login-page"><p role="status">{t("common.openingWorkspace")}</p></main>;
  return <WorkspaceShell session={session} onSignOut={signOut}/>;
}

function WorkspaceShell({ session, onSignOut }: { session: DemoSession; onSignOut: () => void }) {
  const { t } = useI18n();
  const store = useIssueStore();
  const { role } = session;
  const [view, setView] = useState<View>(homeViewFor(role));
  const [cityOverride, setCityOverride] = useState<Municipality | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [mobileNav, setMobileNav] = useState(false);

  const city = cityOverride ?? session.municipality;
  const canManage = canManageIssues(role);
  const localIssues = store.issues.filter(issue => issue.municipality === city);
  const activeIssue = store.issues.find(issue => issue.id === selected);

  function navigate(next: View) {
    if (!canOpen(role, next)) return;
    setView(next);
    setMobileNav(false);
  }

  function submitReport(issue: Issue) {
    if (!store.addReport(issue)) { setToast(t("toast.dailyLimit")); return; }
    setCityOverride(issue.municipality);
    setModal(null);
    navigate("mine");
    setSelected(issue.id);
    setToast(t("toast.reportSaved"));
  }

  function moveIssue(issue: Issue, to: Issue["status"]) {
    if (!canManage || issue.status === to) return;
    if (to === "resolved" && !issue.afterImage) { setSelected(issue.id); setToast(t("toast.needAfterPhoto")); return; }
    store.moveIssue(issue, to);
    setToast(t("toast.moved", { id: issue.id, status: t(`status.${to}`) }));
  }

  const residentView = view === "municipal" || view === "master" ? null : view;

  return (
    <div className={`app-shell ${isStaffView(view) ? "staff-shell" : ""}`}>
      {mobileNav && <button className="sidebar-scrim" aria-label={t("shell.closeNavigation")} onClick={() => setMobileNav(false)}/>}
      <Sidebar role={role} email={session.email} city={city} view={view} open={mobileNav} myReportCount={store.issues.filter(issue => issue.mine).length}
        onNavigate={navigate} onCityChange={setCityOverride} onHelp={() => setModal("help")} onSignOut={onSignOut}/>

      <div className="main-shell">
        <Topbar role={role} city={city} view={view} onOpenMenu={() => setMobileNav(true)} onOpenUpdates={() => setModal("updates")}/>
        <main className="main-content">
          {role === "master" && view === "municipal" && (
            <div className="inspection-navigation">
              <button className="button secondary" onClick={() => navigate("master")}>{t("shell.backToMaster")}</button>
              <span>{t("shell.readOnlyInspection", { city: t(`municipality.${city}`) })}</span>
            </div>
          )}
          {store.saveWarning && <div className="notice warning" role="alert">{t("shell.storageWarning")}</div>}
          {residentView && <PageHeading view={residentView} city={city} onReport={() => setModal("report")}/>}

          {residentView === "overview" && <Overview issues={localIssues} city={city} onSelectIssue={setSelected} onOpenMap={() => navigate("map")} onHelp={() => setModal("help")}/>}
          {view === "master" && <MasterDashboard issues={store.issues} onSelect={issue => setSelected(issue.id)} onInspect={name => { setCityOverride(name); navigate("municipal"); }}/>}
          {view === "municipal" && <MunicipalWorkspace issues={localIssues} city={city} role={role === "master" ? "viewer" : role} onSelect={issue => setSelected(issue.id)} onMove={moveIssue}/>}
          {residentView && (
            <IssueBrowser key={residentView} view={residentView} city={city} issues={localIssues} supported={store.supported}
              onSupport={store.toggleSupport} onSelect={setSelected} onReport={() => setModal("report")} onViewAll={() => navigate("explore")}/>
          )}

          <footer className="page-footer">
            <span><span className="footer-brand">{t("brand.name")}.</span> {t("footer.tagline")}</span>
            <span>{t("footer.made")} <span className="footer-heart">♡</span> {t("footer.lebanon")}</span>
            <button onClick={() => setModal("help")}>{t("footer.privacy")}</button>
          </footer>
        </main>
      </div>

      {modal === "report" && (
        <ReportForm municipality={city} issues={store.issues} onClose={() => setModal(null)} onSubmit={submitReport}
          onSupport={id => { store.addSupport(id); setModal(null); setSelected(id); setToast(t("toast.supportAdded")); }}/>
      )}
      {activeIssue && (
        <IssueDetail key={activeIssue.id} issue={activeIssue} issues={store.issues} supported={store.supported.includes(activeIssue.id)}
          canManage={canManage && view === "municipal"} canRoute={role === "admin"}
          onSupport={() => store.toggleSupport(activeIssue.id)} onClose={() => setSelected(null)} onUpdate={store.updateIssue}
          onSubscribe={() => { setSelected(null); setModal("updates"); }}
          onMerge={targetId => { store.mergeInto(activeIssue, targetId); setSelected(targetId); setToast(t("toast.merged")); }}/>
      )}
      {modal === "help" && <HelpDialog onClose={() => setModal(null)}/>}
      {modal === "updates" && (
        <UpdatesDialog email={store.email} subscribed={store.subscribed} onEmailChange={store.saveEmail} onClose={() => setModal(null)}
          onSubscribe={() => { store.confirmSubscription(); setToast(t("toast.emailSaved")); }}
          onRemove={() => { store.clearEmailPreference(); setToast(t("toast.emailRemoved")); }}/>
      )}
      {toast && <Toast message={toast} onDismiss={() => setToast("")}/>}
    </div>
  );
}
