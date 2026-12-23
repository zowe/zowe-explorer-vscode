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

import * as l10n from "@vscode/l10n";
import { VscodeToolbarButton } from "@vscode-elements/react-elements";
import { isFileProperty } from "../../utils/propertyUtils";
import type { RenderConfigCtx } from "./context";
import { ConfirmableDeleteButton } from "../ConfirmableDeleteButton";

interface PropertyActionButtonsProps {
  ctx: RenderConfigCtx;
  displayKey: string | undefined;
  path: string[];
  fullKey: string;
  pendingValue: any;
  isFromMergedProps: boolean;
  mergedProps: any;
  /** Toggles the inline auth-order editor in the property card (only used for `authOrder`). */
  onToggleAuthOrderEditor?: () => void;
  isAuthOrderEditorOpen?: boolean;
}

/**
 * The trailing action buttons for an editable property: make-secure, file-picker, edit
 * auth-order (toggles the inline editor), delete (with inline confirm) and overwrite-merged. Renders nothing when the
 * property is a non-`properties` `type` field or when no actions apply.
 */
export function PropertyActionButtons({
  ctx,
  displayKey,
  path,
  fullKey,
  pendingValue,
  isFromMergedProps,
  mergedProps,
  onToggleAuthOrderEditor,
  isAuthOrderEditorOpen,
}: PropertyActionButtonsProps) {
  const {
    isPropertySecure,
    canPropertyBeSecure,
    pendingPropertyDeletion,
    secureValuesAllowed,
    vscodeApi,
    configurations,
    selectedTab,
    handleToggleSecure,
    confirmDeleteProperty,
    setPendingPropertyDeletion,
    handleDeleteProperty,
    handleUnlinkMergedProperty,
  } = ctx;

  const isDeletedMergedProperty = false;

  if (!((displayKey !== "type" || path[path.length - 1] === "properties") && displayKey)) {
    return null;
  }

  const isSecure = isPropertySecure(fullKey, displayKey, path, mergedProps);
  const canBeSecure = canPropertyBeSecure(displayKey, path);

  const showSecureButton = canBeSecure && !isSecure && !isFromMergedProps && pendingPropertyDeletion !== fullKey;

  const showDeleteButton = !isFromMergedProps;
  const showUnlinkButton = isFromMergedProps && !isDeletedMergedProperty;
  const showFilePickerButton = !isFromMergedProps && isFileProperty(displayKey) && pendingPropertyDeletion !== fullKey;
  const showAuthOrderButton = !isFromMergedProps && displayKey === "authOrder" && !!onToggleAuthOrderEditor && pendingPropertyDeletion !== fullKey;

  // Only show the flex container if there are buttons to display
  if (showSecureButton || showDeleteButton || showUnlinkButton || showFilePickerButton || showAuthOrderButton) {
    return (
      <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
        {showFilePickerButton && (
          <VscodeToolbarButton
            onClick={() => {
              vscodeApi.postMessage({
                command: "SELECT_FILE",
                configPath: configurations[selectedTab!].configPath,
                fullKey: fullKey,
                source: "editor",
              });
            }}
            title={l10n.t("Select file")}
          >
            <span className="codicon codicon-folder-opened" style={{ position: "relative", top: "2px" }}></span>
          </VscodeToolbarButton>
        )}
        {showAuthOrderButton && (
          <VscodeToolbarButton onClick={onToggleAuthOrderEditor} title={l10n.t("Edit authentication order")} aria-expanded={!!isAuthOrderEditorOpen}>
            <span className="codicon codicon-list-selection"></span>
          </VscodeToolbarButton>
        )}
        {showSecureButton &&
          (secureValuesAllowed ? (
            <VscodeToolbarButton
              onClick={() => {
                handleToggleSecure(fullKey, displayKey, path, pendingValue);
              }}
              title={l10n.t("Make property secure")}
            >
              <span className="codicon codicon-unlock"></span>
            </VscodeToolbarButton>
          ) : (
            <VscodeToolbarButton
              onClick={() => {
                vscodeApi.postMessage({
                  command: "OPEN_VSCODE_SETTINGS",
                  searchText: "Zowe.vscode-extension-for-zowe Secure Credentials Enabled",
                });
              }}
              title={l10n.t("A credential manager is not available. Click to open VS Code settings to enable secure credentials.")}
            >
              <span className="codicon codicon-lock" style={{ opacity: 0.5, position: "relative", top: "-1px" }}></span>
            </VscodeToolbarButton>
          ))}
        {showDeleteButton && (
          <ConfirmableDeleteButton
            isConfirming={pendingPropertyDeletion === fullKey}
            onRequestDelete={() => handleDeleteProperty(fullKey)}
            onConfirmDelete={() => confirmDeleteProperty(fullKey)}
            onCancel={() => setPendingPropertyDeletion(null)}
          />
        )}
        {showUnlinkButton && (
          <VscodeToolbarButton
            onClick={(e: any) => {
              e.stopPropagation();
              handleUnlinkMergedProperty(displayKey, fullKey);
            }}
            title={l10n.t("Overwrite merged property")}
          >
            <span className="codicon codicon-add"></span>
          </VscodeToolbarButton>
        )}
      </div>
    );
  }
  return null;
}
