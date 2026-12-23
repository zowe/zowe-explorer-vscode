import * as l10n from "@vscode/l10n";
import { VscodeTextfield } from "@vscode-elements/react-elements";
import { useEditorStore } from "../context/EditorStoreContext";

export function ProfileSearchFilter() {
  const searchTerm = useEditorStore((state) => state.profileSearchTerm);
  const onSearchChange = useEditorStore((state) => state.setProfileSearchTerm);

  const clearSearch = () => {
    onSearchChange("");
  };

  return (
    <div
      style={{
        marginBottom: "10px",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
      }}
    >
      {/* Search Bar */}
      <VscodeTextfield
        className="config-input"
        type="text"
        data-testid="profile-search-input"
        placeholder={l10n.t("Search profiles...")}
        aria-label={l10n.t("Search profiles")}
        value={searchTerm}
        onInput={(e: any) => onSearchChange(e.target!.value as string)}
        style={{ width: "100%" }}
      >
        <span slot="content-before" className="codicon codicon-search" style={{ opacity: 0.7 }}></span>
        {searchTerm && (
          <span
            slot="content-after"
            className="codicon codicon-close"
            data-testid="clear-search"
            role="button"
            onClick={clearSearch}
            title={l10n.t("Clear search")}
            style={{ cursor: "pointer" }}
          ></span>
        )}
      </VscodeTextfield>
    </div>
  );
}
