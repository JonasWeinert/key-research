// Settings as the app shows it: one full-window view, Key's pages and the open workspace's in one
// sidebar (Settings.tsx's frame), with the page of either part beside it. Moving between the
// parts keeps the frame, its search and its place in the sidebar.
import { SettingsFrame, AppSettingsPages, type AppSettingsProps } from "./Settings";
import { WorkspaceSettingsPages, type WorkspaceSettingsProps } from "./WorkspaceSettings";
import { settingsSections, type SettingsSection, type SettingsTarget, type WorkspaceSettingsSection } from "./settings-catalog";

export default function SettingsView({
  target,
  onTarget,
  workspaceId,
  ...rest
}: Omit<AppSettingsProps, "section" | "onSection"> &
  Pick<WorkspaceSettingsProps, "onRemoved"> & {
    /** The page shown; a workspace page names its workspace when it is not the window's. */
    target: SettingsTarget;
    onTarget: (target: SettingsTarget) => void;
  }) {
  // The workspace whose pages the sidebar lists: the one being changed, else the window's.
  const edited = (target.window === "workspace" ? target.workspaceId : undefined) ?? workspaceId ?? rest.workspaces[0]?.id;
  const known = settingsSections(target.window).some((s) => s.id === target.section);
  const section = known ? target.section : target.window === "app" ? "general" : "workspace";
  const toWorkspace = (id: string, at: WorkspaceSettingsSection = target.window === "workspace" ? (section as WorkspaceSettingsSection) : "workspace") => onTarget({ window: "workspace", section: at, workspaceId: id });
  return (
    <SettingsFrame
      place={{ window: target.window, section }}
      onPlace={(place) => onTarget(place.window === "app" ? { window: "app", section: place.section as SettingsSection } : { window: "workspace", section: place.section as WorkspaceSettingsSection, workspaceId: edited })}
      workspaces={rest.workspaces}
      workspaceId={edited}
      onWorkspace={(id) => toWorkspace(id)}
      onClose={rest.onClose}
    >
      {target.window === "app" || !edited ? (
        <AppSettingsPages {...rest} workspaceId={workspaceId} section={section as SettingsSection} onSection={(next) => onTarget({ window: "app", section: next })} />
      ) : (
        <WorkspaceSettingsPages
          {...rest}
          section={section as WorkspaceSettingsSection}
          onSection={(next) => toWorkspace(edited, next)}
          workspaceId={edited}
          onWorkspace={(id) => toWorkspace(id)}
        />
      )}
    </SettingsFrame>
  );
}
