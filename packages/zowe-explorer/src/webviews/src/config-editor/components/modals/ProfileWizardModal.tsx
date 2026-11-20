import { AuthOrderControls } from "../AuthOrderControls";
import { isAuthOrderProperty, isValidAuthOrder } from "../../utils/authOrder";
import * as l10n from "@vscode/l10n";
import { VscodeButton, VscodeSingleSelect, VscodeOption } from "@vscode-elements/react-elements";
import { ModalShell } from "../ModalShell";
import { EnvVarAutocomplete } from "../EnvVarAutocomplete";
import { useState, useRef, useEffect, useCallback } from "react";
import { isFileProperty, isValidPropertyKey } from "../../utils/propertyUtils";
import { sanitizeProfileNameSegment } from "../../utils/profileNames";
import { useEditorFields } from "../../context/EditorStoreContext";
import { useUtilityHelpers } from "../../hooks/useUtilityHelpers";
import { stringifyValueByType } from "../../utils";

export function ProfileWizardModal() {
  const {
    wizardModalOpen: isOpen,
    wizardRootProfile,
    wizardSelectedType,
    wizardProfileName,
    wizardProperties,
    wizardShowKeyDropdown,
    wizardNewPropertyKey,
    wizardNewPropertyValue,
    wizardNewPropertySecure,
    wizardMergedProperties,
    setWizardRootProfile: onRootProfileChange,
    setWizardSelectedType: onSelectedTypeChange,
    setWizardProfileName: onProfileNameChange,
    setWizardNewPropertyKey: onNewPropertyKeyChange,
    setWizardNewPropertyValue: onNewPropertyValueChange,
    setWizardNewPropertySecure,
    setWizardShowKeyDropdown: onShowKeyDropdownChange,
    handleWizardAddProperty: onAddProperty,
    handleWizardRemoveProperty: onRemoveProperty,
    handleWizardPropertyValueChange: onPropertyValueChange,
    handleWizardPropertySecureToggle: onPropertySecureToggle,
    handleWizardCreateProfile: onCreateProfile,
    handleWizardCancel: onCancel,
    handleWizardPopulateDefaults: onPopulateDefaults,
    getPropertyType,
    getAvailableProfiles,
    getWizardTypeOptions,
    getWizardPropertyOptions,
    getWizardPropertyDescriptions,
    wizardProfileNameValidation,
    secureValuesAllowed,
    vscodeApi,
  } = useEditorFields(
    "wizardModalOpen",
    "wizardRootProfile",
    "wizardSelectedType",
    "wizardProfileName",
    "wizardProperties",
    "wizardShowKeyDropdown",
    "wizardNewPropertyKey",
    "wizardNewPropertyValue",
    "wizardNewPropertySecure",
    "wizardMergedProperties",
    "setWizardRootProfile",
    "setWizardSelectedType",
    "setWizardProfileName",
    "setWizardNewPropertyKey",
    "setWizardNewPropertyValue",
    "setWizardNewPropertySecure",
    "setWizardShowKeyDropdown",
    "handleWizardAddProperty",
    "handleWizardRemoveProperty",
    "handleWizardPropertyValueChange",
    "handleWizardPropertySecureToggle",
    "handleWizardCreateProfile",
    "handleWizardCancel",
    "handleWizardPopulateDefaults",
    "getPropertyType",
    "getAvailableProfiles",
    "getWizardTypeOptions",
    "getWizardPropertyOptions",
    "getWizardPropertyDescriptions",
    "wizardProfileNameValidation",
    "secureValuesAllowed",
    "vscodeApi"
  );

  const utilityHelpers = useUtilityHelpers();
  const availableProfiles = getAvailableProfiles();
  const typeOptions = getWizardTypeOptions();
  const propertyOptions = getWizardPropertyOptions();
  const propertyDescriptions = getWizardPropertyDescriptions();
  const isProfileNameTakenValue = !wizardProfileNameValidation.isValid;
  const hasInvalidPropertyKey = wizardNewPropertyKey.includes(".");

  const trimmedWizardKey = wizardNewPropertyKey.trim();
  const isKeyDuplicate = Boolean(trimmedWizardKey && wizardProperties.some((prop) => prop.key === trimmedWizardKey));
  const isKeyUnrecognized = Boolean(
    trimmedWizardKey && !isKeyDuplicate && propertyOptions && propertyOptions.length > 0 && !propertyOptions.includes(trimmedWizardKey)
  );

  let wizardKeyError: string | undefined;
  let wizardKeyWarning: string | undefined;
  if (hasInvalidPropertyKey) {
    wizardKeyError = l10n.t("Property keys cannot contain a period (.).");
  } else if (isKeyDuplicate) {
    wizardKeyError = l10n.t("Property key already exists");
  } else if (isKeyUnrecognized) {
    wizardKeyWarning = l10n.t("Property is not defined in the schema for this profile");
  }

  const isAddPropertyDisabled =
    !isValidPropertyKey(trimmedWizardKey) ||
    Boolean(wizardKeyError) ||
    (isAuthOrderProperty(trimmedWizardKey) && !isValidAuthOrder(wizardNewPropertyValue));

  const canPropertyBeSecureForWizard = useCallback(
    (displayKey: string, profileType: string): boolean => {
      if (!displayKey) return false;
      if (!profileType) return true;
      return utilityHelpers.canPropertyBeSecureForType(displayKey, profileType);
    },
    [utilityHelpers]
  );

  const onNewPropertySecureToggle = useCallback(() => {
    if (secureValuesAllowed) {
      setWizardNewPropertySecure(!wizardNewPropertySecure);
    }
  }, [secureValuesAllowed, wizardNewPropertySecure, setWizardNewPropertySecure]);
  // State for searchable parent profile dropdown
  const [parentProfileSearch, setParentProfileSearch] = useState("");
  const [showParentProfileDropdown, setShowParentProfileDropdown] = useState(false);
  const parentProfileDropdownRef = useRef<HTMLDivElement>(null);

  const [isParentProfileInvalid, setIsParentProfileInvalid] = useState(false);

  // Update search text when wizardRootProfile changes
  useEffect(() => {
    if (wizardRootProfile) {
      setParentProfileSearch(wizardRootProfile === "root" ? "/ (root)" : wizardRootProfile);
    } else {
      setParentProfileSearch("");
    }
  }, [wizardRootProfile]);

  useEffect(() => {
    if (wizardProfileName.trim() && wizardRootProfile && wizardRootProfile !== "root") {
      const isInvalid = isInvalidParentProfile(wizardRootProfile, wizardProfileName);
      setIsParentProfileInvalid(isInvalid);
    } else {
      setIsParentProfileInvalid(false);
    }
  }, [wizardProfileName, wizardRootProfile]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (parentProfileDropdownRef.current && !parentProfileDropdownRef.current.contains(event.target as Node)) {
        setShowParentProfileDropdown(false);
        if (wizardRootProfile) {
          setParentProfileSearch(wizardRootProfile === "root" ? "/ (root)" : wizardRootProfile);
        } else {
          setParentProfileSearch("");
        }
      }
    };

    if (showParentProfileDropdown) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showParentProfileDropdown, wizardRootProfile]);

  const handleParentProfileSelect = (profile: string) => {
    onRootProfileChange(profile);
    setParentProfileSearch(profile === "root" ? "/ (root)" : profile);
    setShowParentProfileDropdown(false);
  };

  const handleParentProfileSearchChange = (value: string) => {
    setParentProfileSearch(value);
    setShowParentProfileDropdown(true);
  };

  const handleParentProfileFocus = () => {
    setShowParentProfileDropdown(true);
  };

  const isInvalidParentProfile = (parentProfile: string, profileName: string): boolean => {
    if (!profileName.trim()) return false;

    if (parentProfile === profileName.trim()) {
      return true;
    }

    if (profileName.trim().startsWith(parentProfile + ".")) {
      return true;
    }

    if (parentProfile.startsWith(profileName.trim() + ".")) {
      return true;
    }

    return false;
  };

  const filteredParentProfiles = availableProfiles.filter((profile: string) => {
    const displayName = profile === "root" ? "/ (root)" : profile;
    const isCurrentSelection = wizardRootProfile && parentProfileSearch === (wizardRootProfile === "root" ? "/ (root)" : wizardRootProfile);
    const matchesSearch = parentProfileSearch === "" || isCurrentSelection || displayName.toLowerCase().includes(parentProfileSearch.toLowerCase());
    const isValidParent = !isInvalidParentProfile(profile, wizardProfileName);
    return matchesSearch && isValidParent;
  });

  if (!isOpen) return null;

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      if (wizardProfileName.trim() && !isProfileNameTakenValue) {
        onCreateProfile();
      }
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onCancel}
      initialFocusSelector="input[type='text']"
      titleId="profile-wizard-title"
      overlayClassName="modal-backdrop"
      panelClassName="modal wizard-modal"
      panelId="profile-wizard-modal"
      onKeyDown={handleKeyDown}
    >
      <h3 className="wizard-title" id="profile-wizard-title">
        {l10n.t("Profile Wizard")}
      </h3>
      <div className="wizard-content">
        {/* Left Column */}
        <div className="wizard-left-column">
          {/* Parent Profile Selection */}
          <div>
            <label className="wizard-label" id="parent-profile-label">
              {l10n.t("Parent Profile")}
            </label>
            <div className="wizard-parent-profile-container" ref={parentProfileDropdownRef}>
              <input
                id="parent-profile-search"
                type="text"
                value={parentProfileSearch}
                onChange={(e) => handleParentProfileSearchChange((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (filteredParentProfiles.length > 0) {
                      handleParentProfileSelect(filteredParentProfiles[0]);
                    }
                  } else if (e.key === "Escape") {
                    setShowParentProfileDropdown(false);
                    if (wizardRootProfile) {
                      setParentProfileSearch(wizardRootProfile === "root" ? "/ (root)" : wizardRootProfile);
                    } else {
                      setParentProfileSearch("");
                    }
                  } else if (e.key === "ArrowDown") {
                    setShowParentProfileDropdown(true);
                  }
                }}
                onClick={handleParentProfileFocus}
                onFocus={(e) => (e.target as HTMLInputElement).select()}
                className={`modal-input wizard-input ${isParentProfileInvalid ? "error" : ""}`}
                placeholder={l10n.t("Select parent profile...")}
              />
              {showParentProfileDropdown && (
                <ul className="dropdown-list" id="parent-profile-dropdown">
                  {filteredParentProfiles.map((profile: string, index: number) => (
                    <li
                      key={profile}
                      id={`parent-profile-option-${index}`}
                      className="dropdown-item"
                      onMouseDown={() => handleParentProfileSelect(profile)}
                    >
                      {profile === "root" ? "/ (root)" : profile}
                    </li>
                  ))}
                  {filteredParentProfiles.length === 0 && <li className="dropdown-item disabled">{l10n.t("No profiles found")}</li>}
                </ul>
              )}
              {isParentProfileInvalid && (
                <div className="wizard-error" id="parent-profile-error">
                  {l10n.t("Invalid parent profile selection. This would create a circular reference or invalid hierarchy.")}
                </div>
              )}
            </div>
          </div>

          {/* Profile Name */}
          <div>
            <label className="wizard-label" id="profile-name-label">
              {l10n.t("Profile Name")}{" "}
              <span className="wizard-required-mark" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id="profile-name-input"
              type="text"
              value={wizardProfileName}
              aria-required="true"
              required
              onKeyDown={(e) => {
                // Handle Enter key to create profile
                if (e.key === "Enter") {
                  if (wizardProfileName.trim() && !isProfileNameTakenValue) {
                    onCreateProfile();
                  }
                  return;
                }
                // Handle Escape key to close modal
                if (e.key === "Escape") {
                  onCancel();
                }
              }}
              onChange={(e) => onProfileNameChange(sanitizeProfileNameSegment((e.target as HTMLInputElement).value))}
              className={`modal-input wizard-input ${isProfileNameTakenValue ? "error" : ""}`}
              placeholder={l10n.t("Enter profile name")}
            />
            {isProfileNameTakenValue ? (
              <div className="wizard-error" id="profile-name-error">
                {wizardProfileNameValidation.message ?? l10n.t("Profile name already exists under this root")}
              </div>
            ) : (
              <div className="wizard-hint" id="profile-name-required-hint">
                {l10n.t("A profile name is required to create a profile.")}
              </div>
            )}
          </div>

          {/* Type Selection with Populate Defaults Button */}
          <div>
            <label className="wizard-label" id="profile-type-label">
              {l10n.t("Profile Type")}
            </label>
            <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
              <VscodeSingleSelect
                id="profile-type-select"
                value={wizardSelectedType}
                onChange={(e: any) => onSelectedTypeChange(e.target!.value as string)}
                onKeyDown={handleKeyDown}
                className="modal-input wizard-select"
                style={{ flex: "1 1 auto", width: "100%", minWidth: 0 }}
              >
                <VscodeOption value="">{l10n.t("Select a type")}</VscodeOption>
                {typeOptions.map((type) => (
                  <VscodeOption key={type} value={type}>
                    {type}
                  </VscodeOption>
                ))}
              </VscodeSingleSelect>
              <button
                id="populate-defaults-button"
                onClick={onPopulateDefaults}
                disabled={!wizardSelectedType}
                className="wizard-button secondary"
                style={{
                  padding: "4px 8px",
                  fontSize: "12px",
                  width: "32px",
                  minWidth: "32px",
                  height: "32px",
                  flexShrink: 0,
                  flexGrow: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid var(--vscode-button-border)",
                  borderRadius: "4px",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
                title="Populate defaults"
              >
                <span className="codicon codicon-library"></span>
              </button>
            </div>
          </div>

          {/* Add New Property */}
          <div className="wizard-add-property-section" id="add-property-section">
            <label className="wizard-label" id="add-property-label">
              {l10n.t("Add Property")} {wizardSelectedType ? `(${wizardSelectedType})` : ""}
            </label>
            <div
              className="wizard-property-form"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.stopPropagation();
                }
              }}
            >
              <div className="wizard-property-input-container">
                <div style={{ position: "relative" }}>
                  <input
                    id="new-property-key-input"
                    type="text"
                    value={wizardNewPropertyKey}
                    onChange={(e) => {
                      onNewPropertyKeyChange((e.target as HTMLInputElement).value);
                      onShowKeyDropdownChange(true);
                    }}
                    onFocus={() => onShowKeyDropdownChange(true)}
                    onBlur={() => setTimeout(() => onShowKeyDropdownChange(false), 100)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (!isAddPropertyDisabled) {
                          onAddProperty();
                        }
                      } else if (e.key === "Escape") {
                        onCancel();
                      }
                    }}
                    className={`modal-input wizard-input ${wizardKeyError ? "error" : wizardKeyWarning ? "warning" : ""}`}
                    aria-invalid={Boolean(wizardKeyError)}
                    aria-describedby={wizardKeyError ? "wizard-property-key-error" : wizardKeyWarning ? "property-key-schema-warning" : undefined}
                    placeholder={l10n.t("Property key")}
                    style={{ paddingRight: "2rem" }}
                  />
                  {wizardNewPropertyKey && (
                    <button
                      id="clear-property-key-button"
                      onClick={() => onNewPropertyKeyChange("")}
                      className="profile-clear-button"
                      title="Clear input"
                    >
                      <span
                        className="codicon codicon-chrome-close"
                        style={{
                          fontSize: "12px",
                          lineHeight: 1,
                        }}
                      />
                    </button>
                  )}
                </div>
                {wizardKeyError && (
                  <div className="wizard-error" id="wizard-property-key-error">
                    {wizardKeyError}
                  </div>
                )}
                {wizardKeyWarning && (
                  <div className="wizard-warning" id="property-key-schema-warning">
                    <span className="codicon codicon-warning" style={{ flexShrink: 0 }} />
                    <span>{wizardKeyWarning}</span>
                  </div>
                )}
                {wizardShowKeyDropdown && (
                  <ul className="dropdown-list" id="property-key-dropdown">
                    {propertyOptions
                      .filter((opt) => opt.toLowerCase().includes(wizardNewPropertyKey.toLowerCase()))
                      .map((option, index) => (
                        <li
                          key={index}
                          id={`property-key-option-${index}`}
                          className="dropdown-item"
                          title={propertyDescriptions[option] || ""}
                          onMouseDown={() => {
                            onNewPropertyKeyChange(option);
                            onShowKeyDropdownChange(false);
                          }}
                        >
                          {option}
                        </li>
                      ))}
                  </ul>
                )}
              </div>

              {isAuthOrderProperty(wizardNewPropertyKey.trim()) && (
                <AuthOrderControls value={wizardNewPropertyValue} onChange={onNewPropertyValueChange} variant="wizard" />
              )}

              <div className="wizard-property-value-row">
                {(() => {
                  const propertyType = getPropertyType(wizardNewPropertyKey.trim());
                  if (wizardNewPropertySecure) {
                    return (
                      <input
                        id="new-property-value-input"
                        type="password"
                        value={wizardNewPropertyValue}
                        onChange={(e) => onNewPropertyValueChange((e.target as HTMLInputElement).value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            if (!isAddPropertyDisabled) {
                              onAddProperty();
                            }
                          } else if (e.key === "Escape") {
                            onCancel();
                          }
                        }}
                        className="modal-input wizard-property-value-input"
                        placeholder="••••••••"
                      />
                    );
                  } else if (propertyType === "boolean") {
                    return (
                      <VscodeSingleSelect
                        id="new-property-value-select"
                        value={wizardNewPropertyValue}
                        onChange={(e: any) => onNewPropertyValueChange(e.target!.value as string)}
                        onKeyDown={(e: any) => {
                          if (e.key === "Enter") {
                            if (!isAddPropertyDisabled) {
                              onAddProperty();
                            }
                          } else if (e.key === "Escape") {
                            onCancel();
                          }
                        }}
                        className="modal-input wizard-property-value-input"
                        style={{ width: "100%" }}
                      >
                        <VscodeOption value="true">true</VscodeOption>
                        <VscodeOption value="false">false</VscodeOption>
                      </VscodeSingleSelect>
                    );
                  } else if (propertyType === "number") {
                    return (
                      <input
                        id="new-property-value-number"
                        type="number"
                        value={wizardNewPropertyValue}
                        onChange={(e) => onNewPropertyValueChange((e.target as HTMLInputElement).value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            if (!isAddPropertyDisabled) {
                              onAddProperty();
                            }
                          } else if (e.key === "Escape") {
                            onCancel();
                          }
                        }}
                        className="modal-input wizard-property-value-input"
                        placeholder={l10n.t("Property value")}
                      />
                    );
                  } else {
                    const isAuthOrder = isAuthOrderProperty(wizardNewPropertyKey.trim());
                    const hasValidationError = isAuthOrder && !isValidAuthOrder(wizardNewPropertyValue);

                    return (
                      <EnvVarAutocomplete
                        value={wizardNewPropertyValue}
                        onChange={onNewPropertyValueChange}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            if (!isAddPropertyDisabled) {
                              onAddProperty();
                            }
                          } else if (e.key === "Escape") {
                            onCancel();
                          }
                        }}
                        className={`modal-input wizard-property-value-input ${hasValidationError ? "error" : ""}`}
                        placeholder={isAuthOrder ? l10n.t("e.g., basic, token") : l10n.t("Property value")}
                        vscodeApi={vscodeApi}
                      />
                    );
                  }
                })()}
                <div className="wizard-property-buttons">
                  {wizardNewPropertyKey && isFileProperty(wizardNewPropertyKey.trim()) && (
                    <button
                      id="file-picker-button"
                      onClick={() => {
                        if (vscodeApi) {
                          vscodeApi.postMessage({
                            command: "SELECT_FILE",
                            propertyIndex: -1,
                            isNewProperty: true,
                            source: "wizard",
                          });
                        } else {
                          const input = document.createElement("input");
                          input.type = "file";
                          input.accept = "*";

                          input.onchange = (event) => {
                            const target = event.target as HTMLInputElement;
                            if (target.files && target.files.length > 0) {
                              const file = target.files[0];
                              const fileName = file.name;
                              const filePath = (file as any).webkitRelativePath || fileName;
                              onNewPropertyValueChange(filePath);
                            }
                          };

                          input.click();
                        }
                      }}
                      className="wizard-file-picker"
                      title="Select file"
                    >
                      <span className="codicon codicon-folder-opened"></span>
                    </button>
                  )}
                  {canPropertyBeSecureForWizard(wizardNewPropertyKey, wizardSelectedType) ? (
                    secureValuesAllowed ? (
                      <button
                        id="secure-toggle-button"
                        onClick={onNewPropertySecureToggle}
                        className={`wizard-secure-toggle ${wizardNewPropertySecure ? "active" : "inactive"}`}
                        title={wizardNewPropertySecure ? "Secure (click to unsecure)" : "Unsecure (click to secure)"}
                      >
                        <span className={`codicon ${wizardNewPropertySecure ? "codicon-lock" : "codicon-unlock"}`}></span>
                      </button>
                    ) : (
                      <button
                        id="secure-settings-button"
                        onClick={() => {
                          vscodeApi.postMessage({
                            command: "OPEN_VSCODE_SETTINGS",
                            searchText: "Zowe.vscode-extension-for-zowe Secure Credentials Enabled",
                          });
                        }}
                        className="wizard-secure-toggle inactive"
                        title="A credential manager is not available. Click to open VS Code settings to enable secure credentials."
                      >
                        <span className="codicon codicon-lock" style={{ opacity: 0.5 }}></span>
                      </button>
                    )
                  ) : null}
                </div>
              </div>
              <VscodeButton id="add-property-button" onClick={onAddProperty} disabled={isAddPropertyDisabled} className="wizard-add-property-button">
                {l10n.t("Add Property")}
              </VscodeButton>
            </div>
          </div>
        </div>

        {/* Right Column - Properties List */}
        <div className="wizard-right-column" id="properties-column">
          <label className="wizard-label" id="properties-label">
            {l10n.t("Properties")} {wizardSelectedType ? `(${wizardSelectedType})` : ""}
          </label>
          <div className="wizard-properties-container" id="properties-container">
            {/* Combined Properties - User properties take precedence over inherited ones */}
            {(() => {
              // Get user property keys to check for overrides
              const userPropertyKeys = new Set(wizardProperties.map((prop) => prop.key));

              // Get schema properties for the selected type
              const schemaProperties = wizardSelectedType ? propertyOptions || [] : [];

              // Filter inherited properties to only show ones not overridden by user AND that exist in the schema
              const filteredInheritedProperties =
                wizardSelectedType && Object.keys(wizardMergedProperties).length > 0
                  ? Object.entries(wizardMergedProperties).filter(([key]) => !userPropertyKeys.has(key) && schemaProperties.includes(key))
                  : [];
              return (
                <>
                  {/* Inherited Properties (not overridden) */}
                  {filteredInheritedProperties.map(([key, propData]) => {
                    // Extract logical profile path from jsonLoc (e.g., "profiles.lpar1.profiles.zosmf.profiles.w.properties.host" -> "lpar1.zosmf.w")
                    const jsonLocParts = propData.argLoc?.jsonLoc?.split(".") || [];
                    const profilePathParts = jsonLocParts.slice(1, -2); // Remove "profiles" prefix and "properties" + property name suffix
                    const profilePath =
                      profilePathParts.filter((part: string, index: number) => part !== "profiles" || index % 2 === 0).join(".") || "unknown profile";

                    // Extract full normalized config path from osLoc
                    const fullConfigPath = propData.argLoc?.osLoc?.[0] || "unknown config";

                    return (
                      <div
                        key={`inherited-${key}`}
                        id={`inherited-property-${key}`}
                        className="wizard-property-item inherited"
                        title={`Inherited from: ${profilePath} (${fullConfigPath})`}
                      >
                        <span className="wizard-property-key">{key}</span>
                        <div className="wizard-property-value-container">
                          {propData.secure ? (
                            <span className="wizard-property-value-display">********</span>
                          ) : (
                            <span className="wizard-property-value-display">
                              {typeof propData.value === "object" ? JSON.stringify(propData.value) : String(propData.value)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {/* User-added Properties */}
                  {wizardProperties.length > 0
                    ? wizardProperties.map((prop, index) => {
                        const propertyType = getPropertyType(prop.key);
                        return (
                          <div key={index} id={`user-property-${index}`} className="wizard-property-item">
                            <span title={propertyDescriptions[prop.key] || ""} className="wizard-property-key">
                              {prop.key}
                            </span>
                            <div className="wizard-property-actions">
                              <div className="wizard-property-value-container">
                                {prop.secure ? (
                                  <input
                                    id={`property-value-input-${index}`}
                                    type="password"
                                    value={stringifyValueByType(prop.value)}
                                    onChange={(e) => onPropertyValueChange(index, (e.target as HTMLInputElement).value)}
                                    className="modal-input wizard-property-value-input-small"
                                    placeholder="••••••••"
                                  />
                                ) : propertyType === "boolean" ? (
                                  <VscodeSingleSelect
                                    id={`property-value-select-${index}`}
                                    value={stringifyValueByType(prop.value)}
                                    onChange={(e: any) => onPropertyValueChange(index, e.target!.value as string)}
                                    className="modal-input wizard-property-value-input-small"
                                    style={{ width: "100%" }}
                                  >
                                    <VscodeOption value="true">true</VscodeOption>
                                    <VscodeOption value="false">false</VscodeOption>
                                  </VscodeSingleSelect>
                                ) : propertyType === "number" ? (
                                  <input
                                    id={`property-value-number-${index}`}
                                    type="number"
                                    value={stringifyValueByType(prop.value)}
                                    onChange={(e) => onPropertyValueChange(index, (e.target as HTMLInputElement).value)}
                                    className="modal-input wizard-property-value-input-small"
                                  />
                                ) : (
                                  <EnvVarAutocomplete
                                    value={stringifyValueByType(prop.value)}
                                    onChange={(value) => onPropertyValueChange(index, value)}
                                    className="modal-input wizard-property-value-input-small"
                                    vscodeApi={vscodeApi}
                                  />
                                )}
                              </div>
                              {canPropertyBeSecureForWizard(prop.key, wizardSelectedType) ? (
                                secureValuesAllowed ? (
                                  <button
                                    id={`property-secure-toggle-${index}`}
                                    onClick={() => onPropertySecureToggle(index)}
                                    className={`wizard-property-secure-toggle ${prop.secure ? "active" : "inactive"}`}
                                    title={prop.secure ? "Secure (click to unsecure)" : "Unsecure (click to secure)"}
                                  >
                                    <span className={`codicon ${prop.secure ? "codicon-lock" : "codicon-unlock"}`}></span>
                                  </button>
                                ) : (
                                  <button
                                    id={`property-secure-settings-${index}`}
                                    onClick={() => {
                                      vscodeApi.postMessage({
                                        command: "OPEN_VSCODE_SETTINGS",
                                        searchText: "Zowe.vscode-extension-for-zowe Secure Credentials Enabled",
                                      });
                                    }}
                                    className="wizard-property-secure-toggle inactive"
                                    title="A credential manager is not available. Click to open VS Code settings to enable secure credentials."
                                  >
                                    <span className="codicon codicon-lock" style={{ opacity: 0.5 }}></span>
                                  </button>
                                )
                              ) : null}
                              <button
                                id={`remove-property-button-${index}`}
                                onClick={() => onRemoveProperty(index)}
                                className="wizard-button secondary"
                                style={{
                                  padding: "4px 8px",
                                  fontSize: "12px",
                                  minWidth: "32px",
                                  height: "28px",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                                title="Remove property"
                              >
                                <span className="codicon codicon-trash"></span>
                              </button>
                            </div>
                          </div>
                        );
                      })
                    : null}
                </>
              );
            })()}

            {/* Show "No properties added yet" when there are no properties at all */}
            {(() => {
              const userPropertyKeys = new Set(wizardProperties.map((prop) => prop.key));
              const schemaProperties = wizardSelectedType ? propertyOptions || [] : [];
              const filteredInheritedProperties =
                wizardSelectedType && Object.keys(wizardMergedProperties).length > 0
                  ? Object.entries(wizardMergedProperties).filter(([key]) => !userPropertyKeys.has(key) && schemaProperties.includes(key))
                  : [];

              const hasAnyProperties = wizardProperties.length > 0 || filteredInheritedProperties.length > 0;

              return !hasAnyProperties ? (
                <div className="wizard-no-properties" id="no-properties-message">
                  {l10n.t("No properties added yet")}
                </div>
              ) : null;
            })()}
          </div>
        </div>
      </div>

      <div className="wizard-actions" id="wizard-actions">
        <VscodeButton id="cancel-button" secondary onClick={onCancel}>
          {l10n.t("Cancel")}
        </VscodeButton>
        <VscodeButton
          id="create-profile-button"
          onClick={onCreateProfile}
          disabled={!wizardProfileName.trim() || isProfileNameTakenValue || isParentProfileInvalid}
          title={
            !wizardProfileName.trim()
              ? l10n.t("Enter a profile name to create the profile.")
              : isProfileNameTakenValue
                ? l10n.t("Profile name already exists under this root.")
                : isParentProfileInvalid
                  ? l10n.t("Invalid parent profile selection.")
                  : undefined
          }
        >
          {l10n.t("Create Profile")}
        </VscodeButton>
      </div>
    </ModalShell>
  );
}
