import { VscodeToolbarButton } from "@vscode-elements/react-elements";
import * as l10n from "@vscode/l10n";
import { Footer } from "./Footer";
import { RenderProfiles } from "./renderProfiles";
import { RenderDefaults } from "./renderDefaults";
import { RenderProfileDetails } from "./RenderProfileDetails";
import { useEditorFields } from "../context/EditorStoreContext";
import { SortDropdown } from "./SortDropdown";
import { useElementWidth } from "../hooks/useElementWidth";

const PROFILE_SORT_OPTIONS = ["natural", "alphabetical", "reverse-alphabetical", "type", "defaults"] as const;
type ProfileSortOrder = (typeof PROFILE_SORT_OPTIONS)[number];

export function Panels() {
  const { setWizardModalOpen, toggleViewMode } = useEditorFields("setWizardModalOpen", "toggleViewMode");
  const onProfileWizard = () => setWizardModalOpen(true);
  const onViewModeToggle = toggleViewMode;
  const { configurations, selectedTab, configEditorSettings, setDefaultsCollapsedWithStorage, setProfileSortOrderWithStorage } = useEditorFields(
    "configurations",
    "selectedTab",
    "configEditorSettings",
    "setDefaultsCollapsedWithStorage",
    "setProfileSortOrderWithStorage"
  );

  const { viewMode, defaultsCollapsed, profilesCollapsed, profileSortOrder } = configEditorSettings;

  const profileSortDisplayNames: Record<ProfileSortOrder, string> = {
    natural: l10n.t("File Order"),
    alphabetical: l10n.t("Alphabetical"),
    "reverse-alphabetical": l10n.t("Reverse Alphabetical"),
    type: l10n.t("By Type"),
    defaults: l10n.t("By Defaults"),
  };

  const toggleDefaultsCollapse = () => {
    setDefaultsCollapsedWithStorage(!defaultsCollapsed);
  };

  const [headingRef] = useElementWidth();

  return (
    <div className="panels">
      {configurations.map((config, index) => (
        <div key={index} className={`panel ${selectedTab === index ? "active" : ""}`}>
          <div className="panel-content">
            <div className="config-section profiles-section">
              <div className="section-card profiles-card">
                <div className="profile-heading-container" data-tutorial-id="profiles-heading" ref={selectedTab === index ? headingRef : undefined}>
                  <div className="profiles-header-title">{l10n.t("Profiles")}</div>
                  <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
                    <SortDropdown
                      options={PROFILE_SORT_OPTIONS as unknown as ProfileSortOrder[]}
                      selectedOption={(profileSortOrder as ProfileSortOrder) ?? "natural"}
                      onOptionChange={(opt) => setProfileSortOrderWithStorage(opt)}
                      getDisplayName={(opt) => profileSortDisplayNames[opt]}
                      icon="codicon-list-filter"
                    />
                    <VscodeToolbarButton
                      title={viewMode === "tree" ? l10n.t("Switch to flat view") : l10n.t("Switch to tree view")}
                      onClick={onViewModeToggle}
                      data-testid="view-mode-toggle"
                      data-current-view={viewMode}
                    >
                      <span className={`codicon ${viewMode === "tree" ? "codicon-list-flat" : "codicon-list-tree"}`}></span>
                    </VscodeToolbarButton>
                    <button
                      className="add-profile-header-btn"
                      onClick={onProfileWizard}
                      data-testid="profile-wizard-button"
                      title={l10n.t("Add Profile")}
                    >
                      <span className="codicon codicon-add"></span>
                      <span>{l10n.t("Add Profile")}</span>
                    </button>
                  </div>
                </div>
                {selectedTab === index && !profilesCollapsed && (
                  <div className="profile-list-container" data-tutorial-id="profiles-list">
                    <RenderProfiles profilesObj={config.properties.profiles} />
                  </div>
                )}
              </div>

              {/* Collapsible Defaults Section */}
              {selectedTab === index && (
                <div className="config-section defaults-section section-card" data-tutorial-id="defaults-section">
                  <div className="defaults-heading-container">
                    <button className="defaults-toggle-button" onClick={toggleDefaultsCollapse}>
                      <span className={`codicon ${defaultsCollapsed ? "codicon-chevron-right" : "codicon-chevron-down"}`}></span>
                      <h2>{l10n.t("Defaults")}</h2>
                    </button>
                  </div>
                  {!defaultsCollapsed && (
                    <div className="defaults-content">
                      <RenderDefaults defaults={config.properties.defaults ?? {}} />
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="resize-divider" id={`resize-divider-${index}`}></div>
            <div className="config-section profile-details-section section-card" data-tutorial-id="profile-details-panel">
              {selectedTab === index && (
                <div className="profile-details-content">
                  <RenderProfileDetails />
                </div>
              )}
            </div>
          </div>
          {selectedTab === index && <Footer />}
        </div>
      ))}
    </div>
  );
}
