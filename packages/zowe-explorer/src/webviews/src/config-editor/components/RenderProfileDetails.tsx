/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 *
 */

import { findProfile, profileKeyToPath } from "../utils/configUtils";
import { useEffect, useRef, useState } from "react";
import { RenderConfig } from "./renderConfig";
import { getOriginalProfileKeyWithNested, getRenamedProfileKeyWithNested } from "../utils/profileRenames";
import { getPropertyDescriptions } from "../utils/propertyUtils";
import { getInheritedFromPartsWithRenames } from "./renderConfig/inheritedFrom";
import * as l10n from "@vscode/l10n";
import { useEditorFields, useEditorStore } from "../context/EditorStoreContext";
import { selectHasPendingChanges } from "../store/selectors";
import { useUtilityHelpers } from "../hooks/useUtilityHelpers";
import { ProfileTypeBadge } from "./ProfileTypeBadge";
import { DefaultBadge } from "./DefaultBadge";
import { useIsLightTheme } from "../hooks/useIsLightTheme";
import { flattenProfiles } from "../utils";
import { getEffectiveProfileKeys, resolveProfileDestination } from "../utils/profileConflicts";
import { isValidProfileNameSegment, sanitizeProfileNameSegment } from "../utils/profileNames";

const getProfileTypeDescription = (type: string | null): string => {
  switch (type?.toLowerCase()) {
    case "base":
      return l10n.t("Base profile that stores values shared by multiple service profiles");
    case "rse":
      return l10n.t("IBM RSE API plug-in for Zowe CLI");
    case "zosmf":
      return l10n.t("z/OSMF Profile");
    case "ssh":
      return l10n.t("z/OS SSH Profile");
    case "tso":
      return l10n.t("TSO Profile");
    default:
      return type ? l10n.t("{0} Profile", type) : l10n.t("Generic Profile");
  }
};

export const RenderProfileDetails = () => {
  const [isEditing, setIsEditing] = useState(false);
  const isLightTheme = useIsLightTheme();

  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState("");
  // Key the profile is being renamed to, so the resulting selection change keeps edit mode open.
  const renamingToRef = useRef<string | null>(null);
  // Pending debounced rename, and the latest commit function for it to call.
  const nameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef<(value: string) => void>(() => {});
  // sortOrderVersion value produced by our own rename, which must not remount the edit container.
  const ignoreVersionRef = useRef<number | null>(null);
  const keyRef = useRef<{ profile: string | null; version: number; token: number } | null>(null);

  const {
    handleSetAsDefault,
    handleDeleteProfile,
    confirmDeleteProfile,
    duplicateProfile,
    handleRenameProfile,
    highlightProfileCard,
    setHighlightProfileCard,
    openProfileInEditMode,
    setOpenProfileInEditMode,
  } = useEditorFields(
    "handleRenameProfile",
    "handleSetAsDefault",
    "handleDeleteProfile",
    "confirmDeleteProfile",
    "duplicateProfile",
    "highlightProfileCard",
    "setHighlightProfileCard",
    "openProfileInEditMode",
    "setOpenProfileInEditMode"
  );

  const onHighlightProfileCardConsumed = () => setHighlightProfileCard(false);
  const {
    selectedProfileKey,
    configurations,
    selectedTab,
    configEditorSettings,
    sortOrderVersion,
    pendingChanges,
    renames,
    schemaValidations,
    mergedProperties,
    isSaving,
  } = useEditorFields(
    "selectedProfileKey",
    "configurations",
    "selectedTab",
    "configEditorSettings",
    "sortOrderVersion",
    "pendingChanges",
    "renames",
    "schemaValidations",
    "mergedProperties",
    "isSaving"
  );

  const hasPendingChanges = useEditorStore(selectHasPendingChanges);
  const saveStartedRef = useRef(false);

  const { propertySortOrder, showMergedProperties } = configEditorSettings;

  const { isProfileDefault, extractPendingProfiles, getProfileType } = useUtilityHelpers();

  // Ref for the card container — used to apply the blink animation.
  const cardRef = useRef<HTMLDivElement>(null);

  // Return to the normal view once a save (top bar Save) has finished and nothing is left pending.
  useEffect(() => {
    if (isSaving) {
      saveStartedRef.current = true;
      return;
    }
    if (!saveStartedRef.current) return;
    saveStartedRef.current = false;
    if (!hasPendingChanges) setIsEditing(false);
  }, [isSaving, hasPendingChanges]);

  const clearNameTimer = () => {
    if (nameTimerRef.current) {
      clearTimeout(nameTimerRef.current);
      nameTimerRef.current = null;
    }
  };
  useEffect(() => clearNameTimer, []);

  // Reset editing mode when selected profile changes (but not when the change is an inline rename)
  useEffect(() => {
    // Keep what the user is typing when the selection change comes from our own rename.
    if (selectedProfileKey && selectedProfileKey === renamingToRef.current) return;
    clearNameTimer();
    setNameDraft(selectedProfileKey?.split(".").pop() ?? "");
    setNameError("");
    renamingToRef.current = null;
    ignoreVersionRef.current = null;
    // A profile just created in the wizard opens straight in edit mode.
    setIsEditing(openProfileInEditMode);
    if (openProfileInEditMode) setOpenProfileInEditMode(false);
  }, [selectedProfileKey]);

  // Blink the entire profile card when highlightProfileCard becomes true.
  useEffect(() => {
    if (!highlightProfileCard || !cardRef.current) return;
    const card = cardRef.current;
    card.classList.add("profile-highlight-blink");
    card.addEventListener(
      "animationend",
      () => {
        card.classList.remove("profile-highlight-blink");
      },
      { once: true }
    );
    // Clear the flag as soon as the blink starts, not on animationend: an unrelated remount of
    // this tree (e.g. after a save) can tear down the card before the animation finishes, which
    // would otherwise leave highlightProfileCard stuck and replay the blink later.
    onHighlightProfileCardConsumed?.();
  }, [highlightProfileCard]);

  if (!selectedProfileKey) {
    return (
      <div className="profile-details-empty-placeholder">
        <span className="codicon codicon-info" style={{ fontSize: "28px", opacity: 0.5, marginBottom: "8px" }} />
        <p>{l10n.t("Select a profile from the left sidebar to view its details.")}</p>
      </div>
    );
  }

  const currentConfig = configurations[selectedTab!];
  if (!currentConfig) {
    return null;
  }
  const currentConfigPath = currentConfig.configPath;
  const pendingProfiles = extractPendingProfiles(currentConfigPath);

  const effectiveProfileKey = getOriginalProfileKeyWithNested(selectedProfileKey, currentConfigPath, renames);
  const effectivePath = profileKeyToPath(selectedProfileKey);
  const savedProfile =
    getRenamedProfileKeyWithNested(effectiveProfileKey, currentConfigPath, renames) === selectedProfileKey
      ? findProfile(currentConfig.properties?.profiles, effectiveProfileKey)
      : undefined;

  const effectiveProfile = {
    ...(savedProfile || pendingProfiles[selectedProfileKey] || {}),
  };
  delete effectiveProfile.profiles;

  const profileType = getProfileType(selectedProfileKey, selectedTab, configurations, pendingChanges, renames);
  const isDefault = isProfileDefault(selectedProfileKey);
  const leafName = selectedProfileKey.split(".").pop() || selectedProfileKey;
  const parts = selectedProfileKey.split(".");
  const parentKey = parts.length > 1 ? parts.slice(0, -1).join(".") : null;
  const breadcrumbPath = parts.join(" > ");

  const schemaDesc =
    (profileType && currentConfigPath && schemaValidations[currentConfigPath]?.typeDescriptions?.[profileType]) ||
    (profileType && currentConfigPath && schemaValidations[currentConfigPath]?.typeTitles?.[profileType]);
  const typeDesc = schemaDesc || getProfileTypeDescription(profileType);
  const rawProps = (effectiveProfile.properties ?? effectiveProfile) as Record<string, unknown>;
  const hostVal = typeof rawProps.host === "string" ? rawProps.host : "";
  const portVal = rawProps.port !== undefined && rawProps.port !== null ? String(rawProps.port) : "";
  const subtitleHostPort = hostVal ? (portVal ? `${hostVal}:${portVal}` : hostVal) : "";

  const propertyDescriptions =
    selectedTab !== null && currentConfig
      ? getPropertyDescriptions({ path: effectivePath, selectedTab, configurations, schemaValidations, pendingChanges, renames })
      : {};

  // Remount the edit container only for real changes: a different profile or a sort order refresh,
  // not for the selection/version changes our own inline rename causes (that would drop focus).
  if (!keyRef.current) keyRef.current = { profile: selectedProfileKey, version: sortOrderVersion, token: 0 };
  const keyState = keyRef.current;
  if (keyState.profile !== selectedProfileKey) {
    if (selectedProfileKey !== renamingToRef.current) keyState.token++;
    keyState.profile = selectedProfileKey;
  }
  if (keyState.version !== sortOrderVersion) {
    if (sortOrderVersion === ignoreVersionRef.current) ignoreVersionRef.current = null;
    else keyState.token++;
    keyState.version = sortOrderVersion;
  }

  const commitProfileName = (value: string) => {
    clearNameTimer();
    const name = value.trim();
    if (name === leafName) {
      setNameDraft(leafName);
      setNameError("");
      return;
    }
    if (!name) {
      setNameError(l10n.t("Profile name cannot be empty"));
      return;
    }
    if (!isValidProfileNameSegment(name)) {
      setNameError(l10n.t("Profile name can only contain letters, numbers, underscores, and hyphens"));
      return;
    }
    const newKey = parentKey ? `${parentKey}.${name}` : name;
    const destination = resolveProfileDestination({
      proposedKey: newKey,
      sourceKey: selectedProfileKey,
      profileKeys: getEffectiveProfileKeys(
        Object.keys(flattenProfiles(currentConfig.properties.profiles)),
        Object.keys(pendingProfiles),
        renames[currentConfigPath] || {}
      ),
      onConflict: "reject",
    });
    if (destination.status === "conflict") {
      setNameError(destination.message);
      return;
    }
    setNameError("");
    renamingToRef.current = newKey;
    ignoreVersionRef.current = sortOrderVersion + 1;
    handleRenameProfile(selectedProfileKey, newKey);
  };
  commitRef.current = commitProfileName;

  // Everything the edit view lists: the profile's own properties, its secure properties (masked) and
  // the properties it inherits from other profiles.
  interface ViewProperty {
    key: string;
    value: string;
    inheritedFrom?: string;
  }
  const ownProperties: ViewProperty[] = Object.entries(rawProps)
    .filter(([k]) => k !== "profiles" && k !== "properties" && k !== "type")
    .map(([key, val]) => ({ key, value: typeof val === "object" ? JSON.stringify(val) : String(val) }));
  const secureNames: string[] = Array.isArray(effectiveProfile.secure) ? effectiveProfile.secure : [];
  const shownKeys = new Set(ownProperties.map((entry) => entry.key));
  const secureProperties: ViewProperty[] = secureNames.filter((name) => !shownKeys.has(name)).map((key) => ({ key, value: "••••••••" }));
  secureProperties.forEach((entry) => shownKeys.add(entry.key));

  const allowedBySchema = profileType ? Object.keys(schemaValidations[currentConfigPath]?.propertySchema[profileType] || {}) : [];
  const inheritedProperties: ViewProperty[] = [];
  if (mergedProperties && showMergedProperties !== "hide") {
    Object.entries(mergedProperties).forEach(([key, propData]: [string, any]) => {
      if (shownKeys.has(key) || (profileType && !allowedBySchema.includes(key))) return;
      const source = getInheritedFromPartsWithRenames(propData.jsonLoc, propData.osLoc, selectedProfileKey, currentConfigPath, renames);
      if (!source) return;
      inheritedProperties.push({
        key,
        value: propData.secure ? "••••••••" : typeof propData.value === "object" ? JSON.stringify(propData.value) : String(propData.value),
        inheritedFrom: source.profilePath,
      });
    });
  }
  const byKey = (a: ViewProperty, b: ViewProperty) => a.key.localeCompare(b.key);
  const ownAndSecure = [...ownProperties, ...secureProperties].sort(byKey);
  inheritedProperties.sort(byKey);
  const propEntries: ViewProperty[] =
    propertySortOrder === "merged-first"
      ? [...inheritedProperties, ...ownAndSecure]
      : propertySortOrder === "non-merged-first"
        ? [...ownAndSecure, ...inheritedProperties]
        : [...ownAndSecure, ...inheritedProperties].sort(byKey);

  return (
    <div ref={cardRef} className="profile-details-wrapper">
      {/* Header section */}
      <div className="profile-details-header">
        <div className="profile-details-header-left">
          <div className="profile-details-badges-row">
            {profileType && <ProfileTypeBadge profileType={profileType} isLightTheme={isLightTheme} filterActive={false} onToggleFilter={() => {}} />}
            {profileType && isDefault && <DefaultBadge profileKey={selectedProfileKey} profileType={profileType} isDefault={isDefault} />}
          </div>
          <h1 className="profile-details-main-title">{isEditing ? l10n.t("Editing Profile: {0}", leafName) : leafName}</h1>
          <div className="profile-details-subtitle">
            {isEditing ? (
              <span>
                <span className="codicon codicon-folder" style={{ marginRight: "4px" }} />
                {breadcrumbPath} · {l10n.t("Layer: {0}", currentConfigPath)}
              </span>
            ) : (
              <span>
                {typeDesc}
                {subtitleHostPort ? ` · ${subtitleHostPort}` : ""}
              </span>
            )}
          </div>
        </div>

        {/* Action Buttons Top Right */}
        <div className="profile-details-actions-right">
          {!isEditing ? (
            <>
              <button type="button" id="edit-profile" className="profile-panel-btn primary" onClick={() => setIsEditing(true)}>
                <span className="codicon codicon-edit" />
                <span>{l10n.t("Edit Profile")}</span>
              </button>
              <button
                type="button"
                id="set-as-default"
                className={`profile-panel-btn ${isDefault ? "active-default" : "secondary"}`}
                onClick={() => handleSetAsDefault(selectedProfileKey)}
              >
                <span className={`codicon ${isDefault ? "codicon-check" : "codicon-star-empty"}`} />
                <span>{isDefault ? l10n.t("Active Default") : l10n.t("Set Default")}</span>
              </button>
              <button
                type="button"
                className="profile-panel-btn secondary"
                onClick={() => duplicateProfile(selectedProfileKey)}
                title={l10n.t("Duplicate profile")}
              >
                <span className="codicon codicon-copy" />
                <span>{l10n.t("Duplicate")}</span>
              </button>
              <button
                type="button"
                id="delete-profile"
                className="profile-panel-btn danger"
                onClick={() => {
                  if (confirmDeleteProfile) {
                    confirmDeleteProfile(selectedProfileKey);
                  } else {
                    handleDeleteProfile(selectedProfileKey);
                  }
                }}
                title={l10n.t("Delete profile")}
              >
                <span className="codicon codicon-trash" />
                <span>{l10n.t("Delete")}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                id="set-as-default"
                className={`profile-panel-btn ${isDefault ? "active-default" : "secondary"}`}
                onClick={() => handleSetAsDefault(selectedProfileKey)}
              >
                <span className="codicon codicon-check" />
                <span>{isDefault ? l10n.t("Active Default") : l10n.t("Set Default")}</span>
              </button>
              <button type="button" className="profile-panel-btn secondary" onClick={() => setIsEditing(false)}>
                <span>{l10n.t("Cancel")}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* View Mode Content */}
      {!isEditing ? (
        <div className="profile-view-mode-container">
          {/* Metadata Card */}
          <div className="profile-metadata-card">
            <div className="profile-metadata-row">
              <span className="codicon codicon-folder metadata-icon" />
              <span className="metadata-label">{l10n.t("Hierarchy Path:")}</span>
              <code className="metadata-code-badge">{selectedProfileKey}</code>
            </div>
            <div className="profile-metadata-row">
              <span className="codicon codicon-type-hierarchy-super metadata-icon" />
              <span className="metadata-label">{l10n.t("Parent Profile:")}</span>
              <span className="metadata-value-text">{parentKey || l10n.t("Root Level (No Parent)")}</span>
            </div>
            <div className="profile-metadata-row">
              <span className="codicon codicon-account metadata-icon" />
              <span className="metadata-label">{l10n.t("Profile Type:")}</span>
              <code className="metadata-code-badge">{profileType ? `${profileType} (${typeDesc})` : l10n.t("None")}</code>
            </div>
            <div className="profile-metadata-row">
              <span className="codicon codicon-database metadata-icon" />
              <span className="metadata-label">{l10n.t("Config Layer:")}</span>
              <code className="metadata-code-badge">{currentConfigPath}</code>
            </div>
          </div>

          <div className="profile-details-divider" />

          {/* Connection Properties list */}
          <div className="profile-properties-view-section">
            <div className="profile-section-heading">{l10n.t("CONNECTION PROPERTIES ({0})", propEntries.length)}</div>
            <div className="profile-view-prop-list">
              {propEntries.map(({ key, value, inheritedFrom }) => (
                <div key={key} className="profile-view-prop-row">
                  <div className="profile-view-prop-key">
                    <span className="codicon codicon-wrench prop-wrench-icon" />
                    <span>{key}</span>
                    {inheritedFrom && (
                      <span
                        className="codicon codicon-link profile-view-prop-inherited-icon"
                        title={l10n.t("Inherited from {0}", inheritedFrom)}
                        aria-label={l10n.t("Inherited from {0}", inheritedFrom)}
                      />
                    )}
                  </div>
                  <div className={`profile-view-prop-val${inheritedFrom ? " inherited" : ""}`}>{value}</div>
                </div>
              ))}
              {propEntries.length === 0 && <div className="profile-no-props-text">{l10n.t("No properties configured for this profile.")}</div>}
            </div>
          </div>
        </div>
      ) : (
        /* Edit Mode Content */
        <div key={`${keyState.token}-${propertySortOrder}`} className="profile-edit-mode-container">
          <div className="profile-details-divider" />

          {/* PROFILE IDENTITY Section */}
          <div className="profile-edit-section">
            <div className="profile-section-heading">{l10n.t("PROFILE IDENTITY")}</div>
            <div className="profile-identity-grid">
              <div className="profile-identity-row">
                <label className="profile-identity-label" htmlFor="profile-identity-name-input">
                  {l10n.t("Profile Name")}
                </label>
                <input
                  id="profile-identity-name-input"
                  type="text"
                  className="profile-identity-input"
                  value={nameDraft}
                  aria-invalid={!!nameError}
                  style={nameError ? { borderColor: "var(--vscode-inputValidation-errorBorder, #be1100)" } : undefined}
                  onChange={(e) => {
                    const value = sanitizeProfileNameSegment((e.target as HTMLInputElement).value);
                    setNameDraft(value);
                    setNameError("");
                    clearNameTimer();
                    nameTimerRef.current = setTimeout(() => commitRef.current(value), 500);
                  }}
                  onBlur={() => commitProfileName(nameDraft)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitProfileName(nameDraft);
                    } else if (e.key === "Escape") {
                      clearNameTimer();
                      setNameDraft(leafName);
                      setNameError("");
                    }
                  }}
                />
                <span className="profile-identity-hint" style={nameError ? { color: "var(--vscode-errorForeground, #f48771)" } : undefined}>
                  {nameError || l10n.t("Letters, numbers, underscores, and hyphens only.")}
                </span>
              </div>
              <div className="profile-identity-row">
                <span className="profile-identity-label">{l10n.t("Parent Profile")}</span>
                <span className="profile-identity-value">{parentKey ? `${parentKey} [base]` : l10n.t("Root Level (No Parent)")}</span>
              </div>
              <div className="profile-identity-row">
                <span className="profile-identity-label">{l10n.t("Profile Type")}</span>
                <span className="profile-identity-value">{profileType ? `${profileType} — ${typeDesc}` : ""}</span>
              </div>
            </div>
          </div>

          <div className="profile-details-divider" style={{ marginTop: "20px" }} />

          {/* CONNECTION PROPERTIES Section */}
          <div className="profile-edit-section">
            <RenderConfig obj={effectiveProfile} path={effectivePath} mergedProps={mergedProperties} propertyDescriptions={propertyDescriptions} />
          </div>
        </div>
      )}
    </div>
  );
};
