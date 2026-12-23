import { ProfileContextMenu } from "./ProfileContextMenu";
import { useProfileContextMenu } from "../hooks/useProfileContextMenu";
import { useProfileClipboard } from "../hooks/useProfileClipboard";
import React from "react";
import * as l10n from "@vscode/l10n";
import { useIsLightTheme } from "../hooks/useIsLightTheme";
import { useScrollToSelected } from "../hooks/useScrollToSelected";
import { ProfileTypeBadge } from "./ProfileTypeBadge";
import { DefaultBadge } from "./DefaultBadge";
import type { useProfileDrag } from "../hooks/useProfileDrag";

import { getProfileTypeIcon } from "../utils/profileColors";

// Re-exported for backward compatibility with existing importers (e.g. ProfileList, tests).
export { getColorForProfileType, PROFILE_TYPE_COLORS, coreTypeColors, coreColors, getProfileTypeIcon } from "../utils/profileColors";
export { useIsLightTheme };

interface ProfileTreeProps {
  drag: ReturnType<typeof useProfileDrag>;
  profileKeys: string[];
  selectedProfileKey: string | null;
  pendingProfiles: { [key: string]: any };
  onProfileSelect: (profileKey: string) => void;
  isProfileDefault: (profileKey: string) => boolean;
  getProfileType: (profileKey: string) => string | null;
  hasPendingSecureChanges: (profileKey: string) => boolean;
  hasPendingRename: (profileKey: string) => boolean;
  hasPendingDefaultChange: (profileKey: string) => boolean;
  isFilteringActive?: boolean;
  expandedNodes: Set<string>;
  setExpandedNodes: React.Dispatch<React.SetStateAction<Set<string>>>;
  onDeleteProfile?: (profileKey: string) => void;
  onSetAsDefault?: (profileKey: string) => void;
  onFilterChange?: (filterType: string | null) => void;
  filterType?: string | null; // Added to support toggle behavior
}

interface ProfileNode {
  key: string;
  name: string;
  children: ProfileNode[];
  level: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

export function ProfileTree({
  drag: { draggedProfile, hover, handleRowMouseDown },
  profileKeys,
  selectedProfileKey,
  pendingProfiles,
  onProfileSelect,
  isProfileDefault,
  getProfileType,
  hasPendingSecureChanges,
  hasPendingRename,
  hasPendingDefaultChange,
  isFilteringActive,
  expandedNodes,
  setExpandedNodes,
  onDeleteProfile,
  onSetAsDefault,
  onFilterChange,
  filterType,
}: ProfileTreeProps) {
  const hasNestedProfiles = profileKeys.some((key) => key.includes("."));

  const scrollContainerRef = useScrollToSelected(selectedProfileKey);
  const isLightTheme = useIsLightTheme();

  const { contextMenu, setContextMenu, contextMenuRef, openContextMenu } = useProfileContextMenu();

  const clipboardActions = useProfileClipboard();

  const { profileClipboard } = clipboardActions;

  const getEffectiveExpandedNodes = (): Set<string> => {
    if (!isFilteringActive || !hasNestedProfiles) {
      return expandedNodes;
    }

    const autoExpanded = new Set(expandedNodes);

    profileKeys.forEach((key) => {
      const parts = key.split(".");
      for (let i = 1; i < parts.length; i++) {
        const parentKey = parts.slice(0, i).join(".");
        if (profileKeys.includes(parentKey)) {
          autoExpanded.add(parentKey);
        }
      }
    });

    return autoExpanded;
  };

  const buildTree = (keys: string[]): ProfileNode[] => {
    const nodes: ProfileNode[] = [];
    const nodeMap = new Map<string, ProfileNode>();
    const effectiveExpandedNodes = getEffectiveExpandedNodes();

    // First pass: create all nodes
    keys.forEach((key) => {
      const parts = key.split(".");
      const name = parts[parts.length - 1];
      const level = parts.length - 1;

      const node: ProfileNode = {
        key,
        name,
        children: [],
        level,
        hasChildren: false,
        isExpanded: effectiveExpandedNodes.has(key),
      };

      nodeMap.set(key, node);

      if (level === 0) {
        nodes.push(node);
      }
    });

    keys.forEach((key) => {
      const node = nodeMap.get(key);
      if (!node) return;

      const parts = key.split(".");
      if (parts.length > 1) {
        const parentKey = parts.slice(0, -1).join(".");
        const parentNode = nodeMap.get(parentKey);
        if (parentNode) {
          parentNode.children.push(node);
          parentNode.hasChildren = true;
        }
      }
    });

    return nodes;
  };

  const toggleNode = (nodeKey: string) => {
    const newExpanded = new Set(expandedNodes);
    if (newExpanded.has(nodeKey)) {
      newExpanded.delete(nodeKey);
    } else {
      newExpanded.add(nodeKey);
    }
    setExpandedNodes(newExpanded);
  };

  const renderNode = (node: ProfileNode): React.ReactNode => {
    const isSelected = selectedProfileKey === node.key;
    const hasPendingChanges = pendingProfiles[node.key];
    const hasSecureChanges = hasPendingSecureChanges(node.key);
    const isDefault = isProfileDefault(node.key);
    const hasRename = hasPendingRename(node.key);
    const rowHasPendingEdits = Boolean(hasPendingChanges) || hasSecureChanges || hasRename || hasPendingDefaultChange(node.key);
    const isDragging = draggedProfile === node.key;
    const dropPosition = hover?.target === node.key ? hover.position : null;
    const isDragOver = dropPosition === "inside";
    const isCut = !!(
      profileClipboard &&
      profileClipboard.type === "cut" &&
      (node.key === profileClipboard.sourceKey || node.key.startsWith(profileClipboard.sourceKey + "."))
    );
    return (
      <div
        className="profile-tree-node"
        key={node.key}
        data-testid="profile-tree-node"
        data-profile-key={node.key}
        data-profile-name={node.name}
        data-profile-type={getProfileType(node.key)}
        data-profile-level={node.level}
        data-has-children={node.hasChildren}
        data-is-expanded={node.isExpanded}
        style={{ position: "relative" }}
      >
        <div
          className={`profile-tree-item ${isSelected ? "selected" : ""} ${isDragging ? "dragging" : ""} ${isDragOver ? "drag-over" : ""} ${isCut ? "is-cut" : ""}`}
          style={{
            cursor: "pointer",
            margin: "2px 0",
            padding: "5px 8px",
            paddingLeft: `${6 + node.level * 18}px`,
            borderRadius: "4px",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "0.9em",
            opacity: isDragging || isCut ? 0.5 : 1,
            transition: "all 0.15s ease",
            userSelect: "none",
            minHeight: "28px",
          }}
          data-profile-drop-key={node.key}
          data-drop-position={dropPosition}
          draggable={false}
          tabIndex={0}
          role="treeitem"
          aria-selected={isSelected}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              if (isSelected) {
                onProfileSelect("");
              } else {
                onProfileSelect(node.key);
              }
            } else if (node.hasChildren && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
              e.preventDefault();
              e.stopPropagation();
              const expand = e.key === "ArrowRight";
              if (node.isExpanded !== expand) {
                toggleNode(node.key);
              }
            }
          }}
          onMouseDown={(e) => handleRowMouseDown(e, node.key)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onProfileSelect(node.key);
            openContextMenu(e, node.key);
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (isSelected) {
              onProfileSelect("");
            } else {
              onProfileSelect(node.key);
            }
          }}
          title={node.key}
        >
          {/* Drag handle grip icon */}
          <span className="codicon codicon-grabber profile-drag-grip" title={l10n.t("Drag to reorder or nest")} />

          {/* Expand/collapse chevron */}
          {node.hasChildren ? (
            <span
              className={`codicon profile-tree-chevron ${node.isExpanded ? "codicon-chevron-down" : "codicon-chevron-right"}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleNode(node.key);
              }}
              title={node.isExpanded ? "Collapse" : "Expand"}
            />
          ) : (
            <span className="profile-tree-indent-spacer" draggable={false} />
          )}

          {/* Profile type icon */}
          <span
            className={`codicon ${getProfileTypeIcon(getProfileType(node.key), node.hasChildren || node.children.length > 0)} profile-item-type-icon`}
            title={getProfileType(node.key) || ""}
          />

          {/* Profile name */}
          <span
            style={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              alignItems: "center",
              gap: "4px",
              overflow: "hidden",
              pointerEvents: "none",
            }}
            draggable={false}
            data-testid="profile-name"
            data-profile-name={node.name}
          >
            <span
              style={{
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontWeight: node.level === 0 ? 600 : 400,
              }}
            >
              {node.name}
            </span>
            {rowHasPendingEdits && (
              <span
                className="codicon codicon-circle-filled pending-change-indicator"
                title={l10n.t("Unsaved changes")}
                draggable={false}
                style={{ flexShrink: 0 }}
              />
            )}
          </span>

          {/* Badges and actions */}
          <div className="profile-row-actions-group">
            {getProfileType(node.key) && isDefault && (
              <DefaultBadge profileKey={node.key} profileType={getProfileType(node.key)!} isDefault={isDefault} />
            )}
            {getProfileType(node.key) && (
              <ProfileTypeBadge
                profileType={getProfileType(node.key)!}
                isLightTheme={isLightTheme}
                filterActive={filterType === getProfileType(node.key)}
                onToggleFilter={() => {
                  const profileType = getProfileType(node.key);
                  if (profileType && onFilterChange) {
                    onFilterChange(filterType === profileType ? null : profileType);
                  }
                }}
              />
            )}
            <button
              type="button"
              className="profile-row-kebab-btn"
              title={l10n.t("More Actions")}
              onClick={(e) => {
                e.stopPropagation();
                onProfileSelect(node.key);
                openContextMenu(e, node.key);
              }}
            >
              <span className="codicon codicon-kebab-vertical"></span>
            </button>
          </div>
        </div>

        {node.isExpanded && node.children.length > 0 && (
          <div className="profile-tree-children">
            <span className="profile-tree-indent-guide" style={{ left: `${8 + node.level * 16 + 6}px` }} />
            {node.children.map(renderNode)}
          </div>
        )}
      </div>
    );
  };

  const treeNodes = buildTree(profileKeys);

  return (
    <div
      ref={scrollContainerRef}
      className="profile-tree profile-tree-scroll"
      data-testid="profile-tree"
      data-profile-count={profileKeys.length}
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: "100%",
        width: "100%",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onProfileSelect("");
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e, null);
      }}
    >
      {treeNodes.map((node) => renderNode(node))}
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
