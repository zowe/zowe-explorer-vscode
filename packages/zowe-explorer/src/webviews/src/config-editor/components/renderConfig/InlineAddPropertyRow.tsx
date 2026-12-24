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

import { useState, useRef, useEffect } from "react";
import * as l10n from "@vscode/l10n";
import { useEditorFields } from "../../context/EditorStoreContext";
import { useUtilityHelpers } from "../../hooks/useUtilityHelpers";
import {
  fetchAllPropertyKeys,
  fetchExistingPropertyKeys,
  fetchInheritedPropertyKeys,
  fetchTypeOptions,
  getPropertyTypeForAddProfile,
} from "../../utils/propertyUtils";
import { getAddPropertyKeyWarning } from "../../utils/propertyKeyWarnings";
import { extractProfileKeyFromPath, parseValueByType } from "../../utils/configUtils";

interface InlineAddPropertyRowProps {
  path: string[];
  onClose: () => void;
}

export function InlineAddPropertyRow({ path, onClose }: InlineAddPropertyRowProps) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [isSecure, setIsSecure] = useState(false);

  const keyInputRef = useRef<HTMLInputElement>(null);
  const valueInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    configurations,
    selectedTab,
    selectedProfileKey,
    schemaValidations,
    pendingChanges,
    setPendingChanges,
    deletions,
    setDeletions,
    renames,
    mergedProperties,
    secureValuesAllowed,
    vscodeApi,
  } = useEditorFields(
    "configurations",
    "selectedTab",
    "selectedProfileKey",
    "schemaValidations",
    "pendingChanges",
    "setPendingChanges",
    "deletions",
    "setDeletions",
    "renames",
    "mergedProperties",
    "secureValuesAllowed",
    "vscodeApi"
  );
  const utilityHelpers = useUtilityHelpers();

  useEffect(() => {
    keyInputRef.current?.focus();
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const typeOptions =
    selectedTab !== null
      ? fetchTypeOptions({
          path,
          selectedTab,
          configurations,
          schemaValidations,
          pendingChanges,
          renames,
          deletions,
        })
      : [];

  const filteredOptions = typeOptions.filter((opt) => opt.toLowerCase().includes(key.toLowerCase()));

  const existingPropertyKeys = fetchExistingPropertyKeys({
    path,
    selectedTab,
    configurations,
    schemaValidations,
    pendingChanges,
    renames,
    deletions,
  });
  const keyWarning = getAddPropertyKeyWarning({
    key,
    initialKey: "",
    isEditing: false,
    existingPropertyKeys,
    inheritedPropertyKeys: fetchInheritedPropertyKeys({ mergedProperties, existingProperties: existingPropertyKeys }),
    allPropertyKeys: fetchAllPropertyKeys({ path, selectedTab, configurations, schemaValidations, pendingChanges, renames }),
  });

  const canBeSecure = utilityHelpers.canPropertyBeSecure(key.trim(), path);

  const handleAdd = () => {
    if (!key.trim() || selectedTab === null) return;
    const configPath = configurations[selectedTab]?.configPath;
    if (!configPath) return;

    const propertyKey = key.trim();
    const fullPath = [...path, propertyKey];
    const fullKey = fullPath.join(".");
    const profileKey = extractProfileKeyFromPath(fullPath);

    const propertyType = getPropertyTypeForAddProfile({
      propertyKey,
      selectedTab,
      configurations,
      selectedProfileKey,
      schemaValidations,
      pendingChanges,
      renames,
    });
    const convertedValue = parseValueByType(value, propertyType);

    setPendingChanges((prev) => ({
      ...prev,
      [configPath]: {
        ...prev[configPath],
        [fullKey]: { value: convertedValue, path: fullPath.slice(-1), profile: profileKey, secure: canBeSecure && isSecure },
      },
    }));

    setDeletions((prev) => {
      const newDeletions = { ...prev };
      if (newDeletions[configPath]) {
        newDeletions[configPath] = newDeletions[configPath].filter((k) => k !== fullKey);
      }
      return newDeletions;
    });

    onClose();
  };

  const handleKeyKeyDown = (e: any) => {
    if (e.key === "Enter") {
      e.preventDefault();
      setShowDropdown(false);
      valueInputRef.current?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const handleValueKeyDown = (e: any) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAdd();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="inline-add-property-row" ref={containerRef}>
      <div className="inline-add-fields">
        {/* Property Key Selection / Input */}
        <div className="inline-add-field">
          <div className="inline-add-label">{l10n.t("Property name")}</div>
          <div className="inline-add-key-container">
            <div
              className="inline-add-key-input-wrapper"
              onClick={() => {
                keyInputRef.current?.focus();
                setShowDropdown(true);
              }}
            >
              <span className="inline-add-plus-icon">+</span>
              <input
                ref={keyInputRef}
                type="text"
                className="inline-add-key-input"
                aria-label={l10n.t("Property name")}
                placeholder={l10n.t("Select or type property...")}
                value={key}
                onChange={(e: any) => {
                  setKey((e.target as HTMLInputElement).value);
                  setShowDropdown(true);
                }}
                onFocus={() => setShowDropdown(true)}
                onKeyDown={handleKeyKeyDown}
              />
              <span
                className="inline-add-dropdown-arrow codicon codicon-chevron-down"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowDropdown(!showDropdown);
                }}
              />
            </div>

            {showDropdown && filteredOptions.length > 0 && (
              <ul className="inline-add-dropdown-list">
                {filteredOptions.map((opt) => (
                  <li
                    key={opt}
                    className="inline-add-dropdown-item"
                    onClick={() => {
                      setKey(opt);
                      setShowDropdown(false);
                      valueInputRef.current?.focus();
                    }}
                  >
                    {opt}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Property Value Input */}
        <div className="inline-add-field">
          <div className="inline-add-label">{l10n.t("Value")}</div>
          <div className="inline-add-val-row">
            <input
              ref={valueInputRef}
              type="text"
              className="inline-add-val-input"
              aria-label={l10n.t("Value")}
              placeholder={l10n.t("Value (e.g. localhost, 443)...")}
              value={value}
              onChange={(e: any) => setValue((e.target as HTMLInputElement).value)}
              onKeyDown={handleValueKeyDown}
            />
            {canBeSecure &&
              (secureValuesAllowed ? (
                <button
                  type="button"
                  className={`wizard-secure-toggle ${isSecure ? "active" : "inactive"}`}
                  title={isSecure ? l10n.t("Unlock property") : l10n.t("Lock property")}
                  onClick={() => setIsSecure(!isSecure)}
                >
                  <span className={`codicon ${isSecure ? "codicon-lock" : "codicon-unlock"}`} />
                </button>
              ) : (
                <button
                  type="button"
                  className="wizard-secure-toggle inactive"
                  title={l10n.t("A credential manager is not available. Click to open VS Code settings to enable secure credentials.")}
                  onClick={() =>
                    vscodeApi.postMessage({
                      command: "OPEN_VSCODE_SETTINGS",
                      searchText: "Zowe.vscode-extension-for-zowe Secure Credentials Enabled",
                    })
                  }
                >
                  <span className="codicon codicon-lock" style={{ opacity: 0.5 }} />
                </button>
              ))}
          </div>
        </div>
      </div>

      {/* Helper hint / key warning */}
      {keyWarning ? (
        <span className="modal-warning inline-add-warning" id="inline-add-property-key-warning">
          <span className="codicon codicon-warning" style={{ flexShrink: 0 }} />
          <span>{keyWarning}</span>
        </span>
      ) : (
        <span className="inline-add-hint">{l10n.t("Select property from dropdown or type custom name")}</span>
      )}

      {/* Action Buttons */}
      <div className="inline-add-actions">
        <button type="button" className="inline-add-btn-secondary" onClick={onClose}>
          {l10n.t("Cancel")}
        </button>
        <button type="button" className="inline-add-btn-primary" onClick={handleAdd} disabled={!key.trim()}>
          <span className="codicon codicon-add" />
          <span>{l10n.t("Add")}</span>
        </button>
      </div>
    </div>
  );
}
