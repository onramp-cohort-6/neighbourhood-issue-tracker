"use client";

import { useState } from "react";
import { HelpDialog } from "@/components/dialogs/help-dialog";
import { IssueDetail } from "@/components/issue/issue-detail";
import { MunicipalitiesAdmin } from "@/components/master/municipalities-admin";
import { MasterDashboard } from "@/components/master/master-dashboard";
import { MunicipalWorkspace } from "@/components/municipal/municipal-workspace";
import { StaffIssue } from "@/components/municipal/staff-issue";
import { ReportForm } from "@/components/report/report-form";
import { IssueBrowser } from "@/components/resident/issue-browser";
import { MapExplorer } from "@/components/resident/map-explorer";
import { MyReports } from "@/components/resident/my-reports";
import { Overview } from "@/components/resident/overview";
import { PageHeading } from "@/components/resident/page-heading";
import { BrandingSettings } from "@/components/settings/branding-settings";
import { AccountPage } from "@/components/staff/account-page";
import { AreasPage } from "@/components/staff/areas-page";
import { AuditLog } from "@/components/staff/audit-log";
import { DigestPage } from "@/components/staff/digest-page";
import { TeamPage } from "@/components/staff/team-page";
import { BottomNav } from "@/components/shell/bottom-nav";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { canOpen, homeViewFor, isStaffView, type View } from "@/components/shell/views";
import { Toast } from "@/components/ui/toast";
import { useBranding } from "@/hooks/use-branding";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useIssueList } from "@/hooks/use-public-issues";
import { useWorkspaceSession } from "@/hooks/use-session";
import { useSupport } from "@/hooks/use-support";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import { isInLebanon } from "@/lib/geo";
import { roleOf, writeSession, type Session, type Workspace } from "@/lib/session";

export default function BaladiApp({ workspace }: { workspace: Workspace }) {
  const { t } = useI18n();
  const { session, signOut } = useWorkspaceSession(workspace);
  if (!session) return <main className="login-page"><p role="status">{t("common.openingWorkspace")}</p></main>;
  return <WorkspaceShell session={session} onSignOut={signOut}/>;
}

function WorkspaceShell({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const { t } = useI18n();
  const { nameOf } = useMunicipalities();
  const role = roleOf(session);
  const [view, setView] = useState<View>(homeViewFor(role));
  const [inspected, setInspected] = useState("");
  const [modal, setModal] = useState<"report" | "help" | null>(null);
  // An email about an issue links straight to it: /resident?issue=…
  const [selected, setSelected] = useState<string | null>(() => new URLSearchParams(window.location.search).get("issue"));
  const [toast, setToast] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const support = useSupport({ onError: error => setToast(errorText(error, t)) });

  const municipalityId = inspected || (session.kind === "resident" ? session.municipalityId : session.staff.municipalityId) || "";
  const cityName = nameOf(municipalityId);
  const residentView = isStaffView(view) ? null : (view as "overview" | "explore" | "map" | "mine" | "supported");
  const municipalStaff = session.kind === "staff" && session.staff.role !== "master_admin" ? session.staff : null;
  // The platform administrator sees the platform's own logo and colour, everyone else their municipality's.
  const branding = useBranding(role === "master_admin" ? null : municipalityId);

  // The report map opens around the issues of the resident's municipality.
  const nearHome = useIssueList({ municipalityId, limit: 50 }, session.kind === "resident").data?.pages[0].items.find(issue => isInLebanon(issue.location))?.location;

  function navigate(next: View) {
    if (!canOpen(role, next)) return;
    setView(next);
    setMobileNav(false);
  }

  return (
    <div className="app-shell">
      {mobileNav && <button type="button" className="sidebar-scrim" aria-label={t("shell.closeNavigation")} onClick={() => setMobileNav(false)}/>}
      <Sidebar role={role} person={session.kind === "staff" ? session.staff : undefined} municipalityId={municipalityId} logoUrl={branding.logoUrl} view={view} open={mobileNav}
        onNavigate={navigate} onCityChange={id => writeSession({ kind: "resident", municipalityId: id })} onHelp={() => { setMobileNav(false); setModal("help"); }} onSignOut={onSignOut}/>

      <div className="main-shell">
        <Topbar role={role} cityName={cityName} logoUrl={branding.logoUrl} view={view} onOpenMenu={() => setMobileNav(true)}/>
        <main className="main-content">
          {residentView && residentView !== "overview" && <PageHeading view={residentView} onReport={() => setModal("report")}/>}

          {view === "overview" && (
            <Overview municipalityId={municipalityId} cityName={cityName} supported={support.ids} onSupport={support.toggle} onSelect={setSelected}
              onReport={() => setModal("report")} onOpenMap={() => navigate("map")} onViewAll={() => navigate("explore")}/>
          )}
          {view === "map" && <MapExplorer key={municipalityId} municipalityId={municipalityId} cityName={cityName} onSelect={setSelected}/>}
          {view === "mine" && <MyReports onSelect={setSelected} onReport={() => setModal("report")}/>}
          {(view === "explore" || view === "supported") && (
            <IssueBrowser key={view} view={view} municipalityId={municipalityId} cityName={cityName} supported={support.ids}
              onSupport={support.toggle} onSelect={setSelected} onReport={() => setModal("report")}/>
          )}

          {view === "municipal" && municipalStaff && <MunicipalWorkspace cityName={cityName} role={municipalStaff.role} onSelect={setSelected} onToast={setToast}/>}
          {view === "team" && municipalStaff && <TeamPage cityName={cityName} selfId={municipalStaff.id} onToast={setToast}/>}
          {view === "activity" && municipalStaff && <AuditLog cityName={cityName} onSelect={setSelected}/>}
          {view === "digest" && municipalStaff && <DigestPage cityName={cityName} municipalityId={municipalityId} onSelect={setSelected}/>}
          {view === "areas" && municipalStaff && <AreasPage cityName={cityName} municipalityId={municipalityId} onToast={setToast}/>}
          {view === "account" && session.kind === "staff" && <AccountPage staff={session.staff} cityName={cityName} onToast={setToast}/>}
          {view === "settings" && session.kind === "staff" && <BrandingSettings key={municipalityId} platform={role === "master_admin"} municipalityId={municipalityId} cityName={cityName} onToast={setToast}/>}
          {view === "municipalities" && <MunicipalitiesAdmin onToast={setToast}/>}
          {view === "master" && <MasterDashboard onSelect={setSelected} onInspect={id => { setInspected(id); navigate("municipal"); }}/>}
          {view === "municipal" && role === "master_admin" && (
            <>
              <div className="inspection-navigation">
                <button type="button" className="button secondary" onClick={() => { setInspected(""); navigate("master"); }}>{t("shell.backToMaster")}</button>
                <span>{t("shell.readOnlyInspection", { city: cityName })}</span>
              </div>
              <IssueBrowser view="explore" municipalityId={municipalityId} cityName={cityName} supported={[]} onSelect={setSelected}/>
            </>
          )}

          <footer className="page-footer">
            <span><span className="footer-brand">{t("brand.name")}</span> · {t("brand.tagline")}</span>
            <button type="button" onClick={() => setModal("help")}>{t("footer.privacy")}</button>
          </footer>
        </main>
      </div>
      <BottomNav role={role} view={view} onNavigate={navigate} onReport={() => setModal("report")}/>

      {modal === "report" && (
        <ReportForm center={nearHome} onClose={() => setModal(null)}
          onSent={refCode => { setModal(null); navigate("mine"); setToast(t("toast.reportSent", { id: refCode })); }}
          onSupport={id => { support.add(id); setModal(null); setSelected(id); }}/>
      )}
      {selected && (municipalStaff
        ? <StaffIssue key={selected} issueId={selected} role={municipalStaff.role} municipalityId={municipalityId} onClose={() => setSelected(null)} onToast={setToast}/>
        : <IssueDetail key={selected} issueId={selected} supported={support.has(selected)} onSupport={role === "resident" ? () => support.toggle(selected) : undefined} onClose={() => setSelected(null)}/>)}
      {modal === "help" && <HelpDialog onClose={() => setModal(null)}/>}
      {toast && <Toast message={toast} onDismiss={() => setToast("")}/>}
    </div>
  );
}
