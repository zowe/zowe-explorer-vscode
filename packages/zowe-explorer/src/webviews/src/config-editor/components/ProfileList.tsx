import { useProfileDrag } from "../hooks/useProfileDrag";
import { flatDropMarkerKey, nextVisibleSiblings } from "../utils/dragDropUtils";
import { getAllQualifiedProfileKeys } from "../utils/profileRenames";
import { getEffectiveProfileKeys } from "../utils/profileConflicts";
import { useProfileClipboardShortcuts } from "../hooks/useProfileClipboardShortcuts";
import { ProfileContextMenu } from "./ProfileContextMenu";
import { useProfileContextMenu } from "../hooks/useProfileContextMenu";
import { useProfileClipboard } from "../hooks/useProfileClipboard";
import { useState, useEffect, useMemo } from "react";
import * as l10n from "@vscode/l10n";
import { ProfileSearchFilter } from "./ProfileSearchFilter";
import { ProfileTree } from "./ProfileTree";
import { useIsLightTheme } from "../hooks/useIsLightTheme";
import { useScrollToSelected } from "../hooks/useScrollToSelected";
import { ProfileTypeBadge } from "./ProfileTypeBadge";
import { DefaultBadge } from "./DefaultBadge";
import { useEditorStore } from "../context/EditorStoreContext";

interface ProfileListProps {
  sortedProfileKeys: string[];
  selectedProfileKey: string | null;
  pendingProfiles: { [key: string]: any };
  profileMenuOpen: string | null;
  configPath: string;
  vscodeApi: any;
  onProfileSelect: (profileKey: string) => void;
  onProfileMenuToggle: (profileKey: string | null) => void;
  onDeleteProfile: (profileKey: string) => void;
  onSetAsDefault: (profileKey: string) => void;
  isProfileDefault: (profileKey: string) => boolean;
  getProfileType: (profileKey: string) => string | null;
  viewMode: "flat" | "tree";
  hasPendingSecureChanges: (profileKey: string) => boolean;
  hasPendingRename: (profileKey: string) => boolean;
  hasPendingDefaultChange: (profileKey: string) => boolean;
  profileSortOrder: "natural" | "alphabetical" | "reverse-alphabetical" | "type" | "defaults";
  onProfileSortOrderChange: (sortOrder: "natural" | "alphabetical" | "reverse-alphabetical" | "type" | "defaults") => void;
  expandedNodes: Set<string>;
  setExpandedNodes: React.Dispatch<React.SetStateAction<Set<string>>>;
  onProfileRename?: (originalKey: string, newKey: string, isDragDrop?: boolean) => boolean;
  configurations?: any[];
  selectedTab?: number | null;
  renames?: { [configPath: string]: { [originalKey: string]: string } };
  onViewModeToggle?: () => void;
}

export function ProfileList({
  sortedProfileKeys,
  selectedProfileKey,
  pendingProfiles,
  onProfileSelect,
  onDeleteProfile,
  onSetAsDefault,
  isProfileDefault,
  getProfileType,
  viewMode,
  hasPendingSecureChanges,
  hasPendingRename,
  hasPendingDefaultChange,
  profileSortOrder,
  onProfileSortOrderChange,
  expandedNodes,
  setExpandedNodes,
  onProfileRename,
  configurations,
  selectedTab,
  renames,
  onViewModeToggle,
  configPath,
}: ProfileListProps) {
  const [filteredProfileKeys, setFilteredProfileKeys] = useState<string[]>(sortedProfileKeys);
  const naturalOrder = profileSortOrder === "natural";
  const nextSibling = useMemo(() => nextVisibleSiblings(sortedProfileKeys, filteredProfileKeys), [sortedProfileKeys, filteredProfileKeys]);
  const reorderProfile = useEditorStore((state) => state.reorderProfile);
  const drag = useProfileDrag({
    configPath,
    nextSibling,
    naturalOrder,
    viewMode,
    // Include filtered and pending profiles, just as rename validation does.
    getOccupiedKeys: () => {
      const config = selectedTab == null ? undefined : configurations?.[selectedTab];
      return config
        ? getEffectiveProfileKeys(getAllQualifiedProfileKeys(config.properties?.profiles), Object.keys(pendingProfiles), renames?.[configPath] ?? {})
        : sortedProfileKeys;
    },
    onDrop: (source, hit) => {
      if (hit.position === "inside") onProfileRename?.(source, hit.destination, true);
      else reorderProfile(source, hit.target, hit.position);
    },
  });
  const { draggedProfile, hover, handleRowMouseDown } = drag;
  const markerKey = viewMode === "flat" && hover && flatDropMarkerKey(filteredProfileKeys, hover.target, hover.position);
  const searchTerm = useEditorStore((state) => state.profileSearchTerm);
  const filterType = useEditorStore((state) => state.profileFilterType);
  const onFilterChange = useEditorStore((state) => state.setProfileFilterType);
  const [isFilteringActive, setIsFilteringActive] = useState<boolean>(false);
  const [lastSelectedProfileKey, setLastSelectedProfileKey] = useState<string | null>(null);
  const scrollContainerRef = useScrollToSelected(selectedProfileKey);
  const isLightTheme = useIsLightTheme();

  const { contextMenu, setContextMenu, contextMenuRef, openContextMenu } = useProfileContextMenu();

  const clipboardActions = useProfileClipboard();

  const { profileClipboard } = clipboardActions;
  useProfileClipboardShortcuts(selectedProfileKey, clipboardActions);

  // Handle profile sort order change with auto-switch to flat view for type sorting
  const handleProfileSortOrderChange = (sortOrder: "natural" | "alphabetical" | "reverse-alphabetical" | "type" | "defaults") => {
    onProfileSortOrderChange(sortOrder);

    // Auto-switch to flat view when type sorting is selected in tree view
    if (sortOrder === "type" && viewMode === "tree" && onViewModeToggle) {
      onViewModeToggle();
    }
  };

  // Get unique profile types for filter dropdown
  const availableTypes = Array.from(
    new Set(sortedProfileKeys.map((key) => getProfileType(key)).filter((type): type is string => type !== null && type.trim() !== ""))
  ).sort();

  // Filter and sort profiles based on search term, type filter, and sort order
  useEffect(() => {
    let filtered = sortedProfileKeys;
    let isFiltering = false;

    if (searchTerm) {
      const lowerSearchTerm = searchTerm.toLowerCase();
      filtered = filtered.filter((profileKey) => {
        const leafName = profileKey.split(".").pop() ?? profileKey;
        return leafName.toLowerCase().includes(lowerSearchTerm);
      });
      isFiltering = true;
    }

    // Filter by type
    if (filterType) {
      filtered = filtered.filter((profileKey) => getProfileType(profileKey) === filterType);
      isFiltering = true;
    }

    // Apply type sorting if enabled
    if (profileSortOrder === "type") {
      filtered = filtered.sort((a, b) => {
        const typeA = getProfileType(a);
        const typeB = getProfileType(b);

        // Profiles without types go to the end
        if (!typeA && !typeB) return a.localeCompare(b);
        if (!typeA) return 1;
        if (!typeB) return -1;

        // Sort by type first, then by name within the same type
        const typeComparison = typeA.localeCompare(typeB);
        if (typeComparison !== 0) return typeComparison;

        return a.localeCompare(b);
      });
    }

    // Apply defaults sorting if enabled
    if (profileSortOrder === "defaults") {
      filtered = filtered.sort((a, b) => {
        const isDefaultA = isProfileDefault(a);
        const isDefaultB = isProfileDefault(b);

        // Default profiles come first
        if (isDefaultA && !isDefaultB) return -1;
        if (!isDefaultA && isDefaultB) return 1;

        // Within the same default status, sort alphabetically
        return a.localeCompare(b);
      });
    }

    // For tree view, expand filtered results to include parent profiles of matching children
    if (viewMode === "tree") {
      filtered = expandFilteredResultsForTree(filtered, sortedProfileKeys);
    }

    setFilteredProfileKeys(filtered);
    setIsFilteringActive(isFiltering);
  }, [sortedProfileKeys, searchTerm, filterType, getProfileType, viewMode, profileSortOrder]);

  // Auto-expand parent nodes of selected profile to ensure it's visible
  // Only run this when the selected profile actually changes, not on every render
  useEffect(() => {
    if (viewMode === "tree" && selectedProfileKey && selectedProfileKey !== lastSelectedProfileKey) {
      const parts = selectedProfileKey.split(".");

      // Check if any parent nodes need to be expanded
      let needsExpansion = false;
      for (let i = 1; i < parts.length; i++) {
        const parentKey = parts.slice(0, i).join(".");
        if (sortedProfileKeys.includes(parentKey) && !expandedNodes.has(parentKey)) {
          needsExpansion = true;
          break;
        }
      }

      // Only expand if the selected profile is not visible due to collapsed parents
      if (needsExpansion) {
        const newExpandedNodes = new Set(expandedNodes);
        for (let i = 1; i < parts.length; i++) {
          const parentKey = parts.slice(0, i).join(".");
          if (sortedProfileKeys.includes(parentKey)) {
            newExpandedNodes.add(parentKey);
          }
        }
        setExpandedNodes(newExpandedNodes);
      }

      // Update the last selected profile key
      setLastSelectedProfileKey(selectedProfileKey);
    }
  }, [selectedProfileKey, viewMode, sortedProfileKeys, setExpandedNodes, lastSelectedProfileKey]);

  // Helper function to expand filtered results for tree view
  const expandFilteredResultsForTree = (filteredKeys: string[], allKeys: string[]): string[] => {
    const expandedKeys = new Set(filteredKeys);

    // For each filtered key, add all its parent profiles
    filteredKeys.forEach((profileKey) => {
      const parts = profileKey.split(".");
      for (let i = 1; i < parts.length; i++) {
        const parentKey = parts.slice(0, i).join(".");
        if (allKeys.includes(parentKey)) {
          expandedKeys.add(parentKey);
        }
      }
    });

    // Return the expanded keys in the original order from allKeys
    return allKeys.filter((key) => expandedKeys.has(key));
  };

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        maxHeight: "400px",
        overflow: "hidden",
      }}
      data-profile-list=""
      data-testid="profile-list"
      data-view-mode={viewMode}
      data-profile-count={filteredProfileKeys.length}
      data-total-profiles={sortedProfileKeys.length}
    >
      <div className="profile-list-toolbar">
        {viewMode === "tree" && draggedProfile?.includes(".") && (
          <div className={`profile-root-drop${hover?.target === "" ? " drag-over" : ""}`} data-profile-key="ROOT" data-profile-drop-key="">
            <span className="codicon codicon-arrow-up" />
            {l10n.t("Move to root")}
          </div>
        )}
        <ProfileSearchFilter
          availableTypes={availableTypes}
          profileSortOrder={profileSortOrder}
          onProfileSortOrderChange={handleProfileSortOrderChange}
        />
      </div>
      <div
        ref={scrollContainerRef}
        className="profile-list-scroll"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onProfileSelect("");
          }
        }}
        onContextMenu={(e) => {
          if (viewMode === "tree") {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          openContextMenu(e, null);
        }}
      >
        {viewMode === "tree" ? (
          <ProfileTree
            drag={drag}
            profileKeys={filteredProfileKeys}
            selectedProfileKey={selectedProfileKey}
            pendingProfiles={pendingProfiles}
            onProfileSelect={onProfileSelect}
            onDeleteProfile={onDeleteProfile}
            isProfileDefault={isProfileDefault}
            getProfileType={getProfileType}
            hasPendingSecureChanges={hasPendingSecureChanges}
            hasPendingRename={hasPendingRename}
            hasPendingDefaultChange={hasPendingDefaultChange}
            isFilteringActive={isFilteringActive}
            expandedNodes={expandedNodes}
            setExpandedNodes={setExpandedNodes}
            onSetAsDefault={onSetAsDefault}
            onFilterChange={onFilterChange}
            filterType={filterType}
          />
        ) : (
          <>
            {filteredProfileKeys.map((profileKey) => {
              const rowHasPendingEdits =
                Boolean(pendingProfiles[profileKey]) ||
                hasPendingSecureChanges(profileKey) ||
                hasPendingRename(profileKey) ||
                hasPendingDefaultChange(profileKey);
              const isCut = !!(
                profileClipboard &&
                profileClipboard.type === "cut" &&
                (profileKey === profileClipboard.sourceKey || profileKey.startsWith(profileClipboard.sourceKey + "."))
              );
              return (
                <div
                  key={profileKey}
                  className={`profile-list-item ${selectedProfileKey === profileKey ? "selected" : ""} ${isCut ? "is-cut" : ""}`}
                  style={{
                    opacity: draggedProfile === profileKey || isCut ? 0.5 : 1,
                  }}
                  tabIndex={0}
                  role="option"
                  aria-selected={selectedProfileKey === profileKey}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (selectedProfileKey === profileKey) {
                        onProfileSelect("");
                      } else {
                        onProfileSelect(profileKey);
                      }
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onProfileSelect(profileKey);
                    openContextMenu(e, profileKey);
                  }}
                  onClick={() => {
                    if (selectedProfileKey === profileKey) {
                      // If clicking on the already selected profile, deselect it
                      onProfileSelect("");
                    } else {
                      onProfileSelect(profileKey);
                    }
                  }}
                  title={profileKey}
                  onMouseDown={naturalOrder ? (event) => handleRowMouseDown(event, profileKey) : undefined}
                  data-profile-drop-key={profileKey}
                  data-drop-position={markerKey === profileKey ? hover?.position : undefined}
                  data-testid="profile-list-item"
                  data-profile-key={profileKey}
                  data-profile-name={profileKey}
                  data-profile-type={getProfileType(profileKey)}
                  data-is-selected={selectedProfileKey === profileKey}
                >
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      overflow: "hidden",
                    }}
                    data-testid="profile-name"
                    data-profile-name={profileKey}
                  >
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{profileKey}</span>
                    {rowHasPendingEdits && (
                      <span
                        className="codicon codicon-circle-filled pending-change-indicator"
                        title={l10n.t("Unsaved changes")}
                        style={{ flexShrink: 0 }}
                      />
                    )}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                    {getProfileType(profileKey) && (
                      <ProfileTypeBadge
                        profileType={getProfileType(profileKey)!}
                        isLightTheme={isLightTheme}
                        filterActive={filterType === getProfileType(profileKey)}
                        onToggleFilter={() => {
                          const profileType = getProfileType(profileKey);
                          if (profileType) {
                            // If clicking on the same type that's already filtered, clear the filter
                            onFilterChange(filterType === profileType ? null : profileType);
                          }
                        }}
                      />
                    )}
                    {getProfileType(profileKey) && (
                      <DefaultBadge profileKey={profileKey} profileType={getProfileType(profileKey)!} isDefault={isProfileDefault(profileKey)} />
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      {contextMenu && (
        <ProfileContextMenu
          {...clipboardActions}
          contextMenu={contextMenu}
          contextMenuRef={contextMenuRef}
          onClose={() => setContextMenu(null)}
          onProfileSelect={onProfileSelect}
          onDeleteProfile={onDeleteProfile}
          onSetAsDefault={onSetAsDefault}
          isProfileDefault={isProfileDefault}
          getProfileType={getProfileType}
        />
      )}
    </div>
  );
}
