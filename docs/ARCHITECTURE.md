# Zowe Explorer Architecture Map

## Overview

This document provides a comprehensive architecture map of the Zowe Explorer VS Code extension ecosystem, detailing how the main extension connects to the Zowe Explorer API and extensibility framework, and how external extensions like the zFTP extension integrate with the system.

## Repository Structure

The Zowe Explorer project is organized as a monorepo with three main packages:

```
zowe-explorer-vscode/
├── packages/
│   ├── zowe-explorer/              # Main VS Code extension
│   ├── zowe-explorer-api/          # API and extensibility framework
│   └── zowe-explorer-ftp-extension/ # FTP protocol extension
```

---

## High-Level Architecture

```mermaid
%%{init: {'theme':'base', 'themeVariables': { 'primaryColor':'#fff','primaryTextColor':'#000','primaryBorderColor':'#666','lineColor':'#666','secondaryColor':'#f4f4f4','tertiaryColor':'#fff','edgeLabelBackground':'#fff'}}}%%
graph TB
    subgraph VSCode["VS Code Extension Host"]
        subgraph ZE["Zowe Explorer Extension<br/>(packages/zowe-explorer)"]
            DSTree["Dataset<br/>Tree View"]
            USSTree["USS<br/>Tree View"]
            JobsTree["Jobs<br/>Tree View"]
            APIReg["ZoweExplorerApi<br/>Register"]

            DSTree --> APIReg
            USSTree --> APIReg
            JobsTree --> APIReg
        end

        subgraph API["Zowe Explorer API Package<br/>(packages/zowe-explorer-api)"]
            subgraph Interfaces["MainframeInteraction Interfaces"]
                IMvs["IMvs"]
                IUss["IUss"]
                IJes["IJes"]
                ICommand["ICommand"]
            end

            subgraph RegClient["IApiRegisterClient Interface"]
                RegMethods["- registerMvsApi()<br/>- registerUssApi()<br/>- registerJesApi()<br/>- getExplorerExtenderApi()"]
            end

            subgraph Accessor["ZoweVsCodeExtension (Accessor)"]
                GetAPI["- getZoweExplorerApi()"]
            end
        end

        subgraph FTP["zFTP Extension (External Extension)<br/>(packages/zowe-explorer-ftp-extension)"]
            FtpMvs["FtpMvsApi<br/>(implements IMvs)"]
            FtpUss["FtpUssApi<br/>(implements IUss)"]
            FtpJes["FtpJesApi<br/>(implements IJes)"]
            FtpReg["Registers via<br/>ZoweVsCodeExtension.getZoweExplorerApi()"]

            FtpMvs -.-> FtpReg
            FtpUss -.-> FtpReg
            FtpJes -.-> FtpReg
        end

        APIReg --> Interfaces
        FtpReg --> Accessor
    end

    VSCode --> Mainframe["Mainframe Systems<br/>(z/OS via z/OSMF, FTP,<br/>or other protocols)"]

    style VSCode fill:#f9f9f9,stroke:#333,stroke-width:2px,color:#000
    style ZE fill:#e1f5ff,stroke:#01579b,stroke-width:2px,color:#000
    style API fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000
    style FTP fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000
    style Mainframe fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px,color:#000
```

---

## Component Details

### 1. Zowe Explorer Extension (`packages/zowe-explorer`)

**Purpose**: Main VS Code extension providing tree views and user interface for interacting with z/OS systems.

**Key Components**:

#### Entry Point

- **[`extension.ts`](packages/zowe-explorer/src/extension.ts)**: Main activation function
  - Initializes local storage and logging
  - Creates profile management
  - Initializes tree providers (Dataset, USS, Jobs)
  - Returns `ZoweExplorerApiRegister` instance for extensibility

#### Tree Providers

- **[`DatasetTree`](packages/zowe-explorer/src/trees/dataset/DatasetTree.ts)**: Manages dataset tree view
- **[`USSTree`](packages/zowe-explorer/src/trees/uss/USSTree.ts)**: Manages USS file system tree view
- **[`JobTree`](packages/zowe-explorer/src/trees/job/JobTree.ts)**: Manages jobs tree view

#### Extensibility Layer

- **[`ZoweExplorerApiRegister`](packages/zowe-explorer/src/extending/ZoweExplorerApiRegister.ts)**:

  - Singleton registry for API implementations
  - Provides static methods to get API instances by profile
  - Implements `IApiRegisterClient` interface
  - Manages API lookups for MVS, USS, JES, and Command operations

- **[`ZoweExplorerExtender`](packages/zowe-explorer/src/extending/ZoweExplorerExtender.ts)**:
  - Implements `IApiExplorerExtender` interface
  - Provides profile management and initialization for external extensions
  - Handles Zowe configuration errors and validation

#### File System Providers

- **[`DatasetFSProvider`](packages/zowe-explorer/src/trees/dataset/DatasetFSProvider.ts)**: Virtual file system for datasets
- **[`UssFSProvider`](packages/zowe-explorer/src/trees/uss/UssFSProvider.ts)**: Virtual file system for USS files
- **[`JobFSProvider`](packages/zowe-explorer/src/trees/job/JobFSProvider.ts)**: Virtual file system for job outputs

#### Command Providers

- **[`ZoweCommandProvider`](packages/zowe-explorer/src/commands/ZoweCommandProvider.ts)**: Abstract base class for mainframe command execution
- **[`ConsoleCommandHandler`](packages/zowe-explorer/src/commands/ConsoleCommandHandler.ts)**: Handles z/OS console commands
- **[`TsoCommandHandler`](packages/zowe-explorer/src/commands/TsoCommandHandler.ts)**: Handles TSO commands
- **[`UnixCommandHandler`](packages/zowe-explorer/src/commands/UnixCommandHandler.ts)**: Handles Unix System Services commands

#### Webviews

- **[`SharedHistoryView`](packages/zowe-explorer/src/trees/shared/SharedHistoryView.ts)**: Manages persistent history for datasets, USS files, and jobs
- **[`USSAttributeView`](packages/zowe-explorer/src/trees/uss/USSAttributeView.ts)**: Provides UI for editing USS file attributes
- **[`CertificateWizard`](packages/zowe-explorer/src/utils/CertificateWizard.ts)**: Interactive wizard for certificate configuration
- **[`TroubleshootError`](packages/zowe-explorer/src/utils/TroubleshootError.ts)**: Error troubleshooting interface
- **[`ReleaseNotes`](packages/zowe-explorer/src/utils/ReleaseNotes.ts)**: Displays release notes in webview
- **[`ZosConsoleViewProvider`](packages/zowe-explorer/src/zosconsole/ZosConsolePanel.ts)**: z/OS console interface for issuing commands
- **[`TableViewProvider`](packages/zowe-explorer-api/src/vscode/ui/TableViewProvider.ts)**: Provides table-based views for resources (from API package)

---

### 2. Zowe Explorer API (`packages/zowe-explorer-api`)

**Purpose**: Provides interfaces, types, and base implementations for extending Zowe Explorer functionality.

**Key Components**:

#### Core Interfaces

- **[`MainframeInteraction`](packages/zowe-explorer-api/src/extend/MainframeInteraction.ts)**: Defines interfaces for mainframe operations
  - `ICommon`: Base interface for all API types
  - `IMvs`: Dataset operations (list, read, write, delete, etc.)
  - `IUss`: USS file operations (list, read, write, delete, etc.)
  - `IJes`: Job operations (submit, list, download spool files, etc.)
  - `ICommand`: Tso, Console, and Unix command operations

#### Extensibility Interfaces

- **[`IApiRegisterClient`](packages/zowe-explorer-api/src/Types.ts)**:

  - Type alias that extends [`IRegisterClient`](packages/zowe-explorer-api/src/extend/IRegisterClient.ts) interface
  - Used for registering API implementations
  - Methods: `registerMvsApi()`, `registerUssApi()`, `registerJesApi()`, `registerCommandApi()`
  - Provides access to `IApiExplorerExtender` via `getExplorerExtenderApi()`

- **[`IApiExplorerExtender`](packages/zowe-explorer-api/src/extend/IApiExplorerExtender.ts)**:
  - Interface for extension initialization
  - Methods: `initForZowe()`, `reloadProfiles()`
  - Allows extensions to register profile types and schemas

#### Access Point

- **[`ZoweVsCodeExtension`](packages/zowe-explorer-api/src/vscode/ZoweVsCodeExtension.ts)**:
  - Static accessor class for external extensions
  - `getZoweExplorerApi(version)`: Returns the API register instance
  - Validates minimum version requirements

#### File System Types

- **[`BaseProvider`](packages/zowe-explorer-api/src/fs/BaseProvider.ts)**: Base class for file system providers
- **Dataset, USS, and Jobs types**: Type definitions for file system operations

#### Profile Management

- **[`ProfilesCache`](packages/zowe-explorer-api/src/profiles/ProfilesCache.ts)**: Manages Zowe CLI profiles
- **[`ZoweExplorerZosmfApi`](packages/zowe-explorer-api/src/profiles/ZoweExplorerZosmfApi.ts)**: Default z/OSMF API implementation

---

### 3. zFTP Extension (`packages/zowe-explorer-ftp-extension`)

**Purpose**: Provides FTP protocol support as an alternative to z/OSMF for connecting to z/OS systems.

**Key Components**:

#### Entry Point

- **[`extension.ts`](packages/zowe-explorer-ftp-extension/src/extension.ts)**:
  - Activates and registers FTP API implementations
  - Uses `ZoweVsCodeExtension.getZoweExplorerApi()` to access the main extension
  - Registers FTP APIs: `FtpMvsApi`, `FtpUssApi`, `FtpJesApi`
  - Initializes profile schema for "zftp" profile type

#### API Implementations

- **[`AbstractFtpApi`](packages/zowe-explorer-ftp-extension/src/ZoweExplorerAbstractFtpApi.ts)**:

  - Base class implementing `ICommon` interface
  - Manages FTP session connections
  - Provides profile type name: "zftp"

- **[`FtpMvsApi`](packages/zowe-explorer-ftp-extension/src/ZoweExplorerFtpMvsApi.ts)**:

  - Implements `IMvs` interface
  - Provides dataset operations via FTP protocol
  - Uses `@zowe/zos-ftp-for-zowe-cli` package

- **[`FtpUssApi`](packages/zowe-explorer-ftp-extension/src/ZoweExplorerFtpUssApi.ts)**:

  - Implements `IUss` interface
  - Provides USS file operations via FTP protocol

- **[`FtpJesApi`](packages/zowe-explorer-ftp-extension/src/ZoweExplorerFtpJesApi.ts)**:
  - Implements `IJes` interface
  - Provides job operations via FTP protocol

#### Session Management

- **[`FtpSession`](packages/zowe-explorer-ftp-extension/src/ftpSession.ts)**:
  - Manages FTP connection lifecycle
  - Maintains separate connections for MVS, USS, and JES operations
  - Stored in global `SESSION_MAP` for reuse

---

## Data Flow

### 1. Extension Activation Flow

```mermaid
flowchart TD
    Start["VS Code starts Zowe Explorer"] --> Activate{"Does any configuration source need trust?"}
    Activate -->|No| Full["Load profiles, register providers and finish activation"]
    Activate -->|Yes| Restricted["Read user-level config only, show empty trees and wait for trust"]
    Full --> Return["Return the API register to extenders"]
    Restricted --> Return

    Return --> FTPActivate["zFTP extension.activate()"]
    FTPActivate --> GetAPI["Call ZoweVsCodeExtension.getZoweExplorerApi('1.15.0')"]
    GetAPI --> RegMvs["Register FtpMvsApi via registerMvsApi()"]
    RegMvs --> RegUss["Register FtpUssApi via registerUssApi()"]
    RegUss --> RegJes["Register FtpJesApi via registerJesApi()"]
    RegJes --> InitProfile["Initialize 'zftp' profile type via initForZowe()"]

    style Start fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    style Activate fill:#e1f5ff,stroke:#01579b,stroke-width:2px
    style Return fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style FTPActivate fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
```

#### Workspace trust lifecycle

Zowe Explorer tracks two separate things. **Trust** says whether it may use configuration from the workspace. **Session state** says how far startup has got (`inactive`, `activating` or `active`). So a session can be active while its mainframe requests are blocked. Extenders get the API at startup either way. `isReady()` is true only when the session is active and trusted. [Extender API](../packages/zowe-explorer-api/src/extend/IApiExplorerExtender.ts)

Trust covers the project folder (the first local workspace folder), a saved workspace file, and any parent folder where the SDK finds untrusted team configuration. Local workspace files retain their canonical path approvals. A saved workspace file from a filesystem provider requires approval for its own URI, even when every folder is virtual. Untitled workspaces have no saved file to approve. At startup Zowe Explorer fixes the project folder for the life of the extension host, even when the workspace has no local folder. Adding or removing other folders keeps the same project. The **approved** folder is the project that Zowe Explorer currently reads configuration from; it is cleared on revoke.

| Event                        | Normal path                                                                                                                               | If interrupted or declined                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Startup needs a decision     | Show the welcome views and wait before finishing activation.                                                                              | Ignoring the notification leaves trust `pending`. Declining sets it to `untrusted`.                           |
| Trust granted after startup  | Once every source is trusted, unblock requests, finish activation, then tell extenders.                                                   | If activation fails, undo registrations and show the pending views again so the user can retry.               |
| Project folder changes       | If VS Code restarts extensions, the new host starts normally. Otherwise block remote requests at once and offer Reload Window.            | Dismissing the offer leaves the trees disabled with a reload action. Only a new host uses the folder.         |
| Trust granted again (resume) | Restore the same project's profiles and file watcher, check the folder again, tell extenders, then refresh trees and rerun deferred work. | A project change during resume needs a reload. A failed resume offers Retry.                                  |
| Revoke trust                 | Block requests, remove the project and workspace-file approvals, clear the approved folder, and switch to user-level profiles.            | If storage fails, this window stays disabled anyway. Retry removes what failed, until trust is granted again. |

`WorkspaceTrust.ts` makes the decisions and decides their order. `extension.ts` supplies the steps that activate, resume and disable the session. To follow a grant, start at `applyTrustDecision` and take the branch for the current session state. [Trust decisions](../packages/zowe-explorer/src/configuration/WorkspaceTrust.ts) · [Session operations](../packages/zowe-explorer/src/extension.ts)

**What if the workspace changes while a dialog is open?** Requests to review at the same time share one dialog and one answer. Before applying a grant, the review checks that the locations it showed still match what needs a decision. Trust changes run one at a time through `runExclusive`. A notification that may never be answered uses `runDetached`, so its answer waits its turn behind later folder changes. Tests cover folders added during a dialog, a project change during resume, and the order of extender events. [Decision and ordering tests](../packages/zowe-explorer/__tests__/__unit__/configuration/WorkspaceTrust.unit.test.ts) · [Folder-change tests](../packages/zowe-explorer/__tests__/__unit__/extension.trust.unit.test.ts)

### 2. API Call Flow (Example: List Datasets)

```mermaid
flowchart TD
    Click["User clicks on profile in Dataset tree"] --> GetChildren["DatasetTree.getChildren()"]
    GetChildren --> GetAPI["ZoweExplorerApiRegister.getMvsApi(profile)"]
    GetAPI --> CheckType{"Checks profile type"}

    CheckType -->|"zosmf"| ZosmfAPI["Returns ZoweExplorerZosmfApi instance"]
    ZosmfAPI --> ZosmfSDK["Uses @zowe/zos-files-for-zowe-sdk"]

    CheckType -->|"zftp"| FtpAPI["Returns FtpMvsApi instance"]
    FtpAPI --> FtpCLI["Uses @zowe/zos-ftp-for-zowe-cli"]

    ZosmfSDK --> CallAPI["api.dataSet(filter, options)"]
    FtpCLI --> CallAPI

    CallAPI --> Response["Returns IZosFilesResponse with dataset list"]
    Response --> Display["DatasetTree displays results in tree view"]

    style Click fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    style CheckType fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style Display fill:#e1f5ff,stroke:#01579b,stroke-width:2px
```

### 3. Extension Registration Flow

```mermaid
flowchart TD
    Ext["External Extension (e.g., zFTP)"] --> Import["Import: import { ZoweVsCodeExtension }<br/>from '@zowe/zowe-explorer-api'"]
    Import --> Call["Call: ZoweVsCodeExtension.getZoweExplorerApi(minVersion)"]
    Call --> Validate1["Validates Zowe Explorer is installed"]
    Call --> Validate2["Validates version compatibility"]

    Validate1 --> Returns["Returns: IApiRegisterClient instance"]
    Validate2 --> Returns

    Returns --> RegMvs["registerMvsApi(new CustomMvsApi())"]
    Returns --> RegUss["registerUssApi(new CustomUssApi())"]
    Returns --> RegJes["registerJesApi(new CustomJesApi())"]

    RegMvs --> GetExtender["Call: getExplorerExtenderApi()"]
    RegUss --> GetExtender
    RegJes --> GetExtender

    GetExtender --> Init["initForZowe(profileType, schemas)"]
    GetExtender --> Reload["reloadProfiles(profileType)"]

    style Ext fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
    style Import fill:#e1f5ff,stroke:#01579b,stroke-width:2px
    style Returns fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style GetExtender fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
```

**Note on API Access:**
Extenders have two ways to access the Zowe Explorer API:

1. **Using the helper method** (shown above): Import `ZoweVsCodeExtension` from `@zowe/zowe-explorer-api` and call `getZoweExplorerApi(minVersion)`. This provides version validation and type safety.

2. **Direct VS Code API access**: Call `vscode.extensions.getExtension("Zowe.vscode-extension-for-zowe")` directly without importing the API package. The extension's `exports` property returns the same `IApiRegisterClient` instance. This approach doesn't require the API package dependency but lacks built-in version checking.

Both approaches return the same `IApiRegisterClient` instance that provides access to:

- **API registration methods**: `registerMvsApi()`, `registerUssApi()`, `registerJesApi()`, `registerCommandApi()`
- **API lookup methods**: `getMvsApi()`, `getUssApi()`, `getJesApi()`, `getCommandApi()`, `getCommonApi()`
- **Explorer extender API** via `getExplorerExtenderApi()`:
  - [`ProfilesCache`](packages/zowe-explorer-api/src/profiles/ProfilesCache.ts): Access to loaded profiles and profile management
  - Profile operations: `reloadProfiles()`, `initForZowe()` for profile type registration
  - SSO authentication: `ssoLogin()`, `ssoLogout()` for token-based login/logout against the API ML or a profile type's registered auth API
  - [`ErrorCorrelator`](packages/zowe-explorer-api/src/utils/ErrorCorrelator.ts): Contribute user-friendly error messages and tips
  - [`ILocalStorageAccess`](packages/zowe-explorer-api/src/extend/ILocalStorageAccess.ts): Access to Zowe Explorer's local storage
  - [`TableProviderRegistry`](packages/zowe-explorer-api/src/vscode/ui/utils/TableProviderRegistry.ts): Register custom table views
- **Event emitters**: `onProfilesUpdate`, `onProfileUpdated`, `onVaultUpdate`, `onCredMgrUpdate`
- **Dataset attributes provider**: `getDataSetAttrProvider()` for dataset attribute management

Additionally, extenders can access Zowe Explorer's command handlers and utilities through the VS Code command palette:

- Console, TSO, and Unix command execution via [`ConsoleCommandHandler`](packages/zowe-explorer/src/commands/ConsoleCommandHandler.ts), [`TsoCommandHandler`](packages/zowe-explorer/src/commands/TsoCommandHandler.ts), [`UnixCommandHandler`](packages/zowe-explorer/src/commands/UnixCommandHandler.ts)
- Certificate wizard, troubleshooting tools, and other UI components via registered VS Code commands

---

## Key Design Patterns

### 1. **Singleton Pattern**

- `ZoweExplorerApiRegister`: Single instance manages all API registrations
- `ZoweExplorerExtender`: Single instance manages extension functionality

### 2. **Registry Pattern**

- API implementations are registered by profile type
- Lookup by profile returns the appropriate API implementation
- Supports multiple implementations for the same interface (z/OSMF, FTP, custom)

### 3. **Strategy Pattern**

- Different API implementations (`IMvs`, `IUss`, `IJes`) can be swapped based on profile type
- Tree providers use APIs through interfaces, not concrete implementations

### 4. **Factory Pattern**

- `ZoweExplorerApiRegister` acts as a factory for API instances
- Static methods like `getMvsApi()`, `getUssApi()`, `getJesApi()` create/retrieve instances

### 5. **Extension Point Pattern**

- Well-defined interfaces (`IApiRegisterClient`, `IApiExplorerExtender`) for extensibility
- External extensions can register implementations without modifying core code

---

## Extension Points

### For External Extensions

1. **Access the API**:

   ```typescript
   import { ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
   const api = ZoweVsCodeExtension.getZoweExplorerApi("1.15.0");
   ```

2. **Register API Implementations**:

   ```typescript
   api.registerMvsApi(new CustomMvsApi());
   api.registerUssApi(new CustomUssApi());
   api.registerJesApi(new CustomJesApi());
   api.registerCommandApi(new CustomCommandApi());
   ```

3. **Initialize Profile Type**:
   ```typescript
   const extenderApi = api.getExplorerExtenderApi();
   await extenderApi.initForZowe(profileType, schemas);
   await extenderApi.reloadProfiles(profileType);
   ```

### Interfaces to Implement

- **`MainframeInteraction.IMvs`**: Dataset operations
- **`MainframeInteraction.IUss`**: USS file operations
- **`MainframeInteraction.IJes`**: Job operations
- **`MainframeInteraction.ICommand`**: Tso, Console, and Unix command operations
- **`MainframeInteraction.ICommon`**: Base interface with common methods

---

## Profile Management

### Profile Types

1. **zosmf**: Default profile type using z/OSMF REST API
2. **zftp**: FTP profile type provided by zFTP extension
3. **Custom**: Extensions can register additional profile types

### Profile Resolution

```mermaid
flowchart TD
    Select["User selects profile in tree view"] --> Type["Profile has type property<br/>(e.g., 'zftp')"]
    Type --> Lookup["ZoweExplorerApiRegister looks up<br/>registered API for that type"]
    Lookup --> Returns["Returns appropriate API implementation"]
    Returns --> Use["Tree provider uses API to perform operations"]

    style Select fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    style Lookup fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style Use fill:#e1f5ff,stroke:#01579b,stroke-width:2px
```

---

## Communication Patterns

### 1. **Request-Response API Calls**

- Tree providers call API methods directly
- APIs return promises that resolve with results

### 2. **Event-Based Communication**

- `onProfileUpdated`: Emitted when profiles change
- File system providers emit change events for file updates

### 3. **VS Code Extension API**

- Tree views register with VS Code
- Commands registered via `vscode.commands.registerCommand()`
- File systems registered via `vscode.workspace.registerFileSystemProvider()`

---

## Dependencies

### Zowe Explorer → Zowe Explorer API

- Direct dependency
- Imports interfaces, types, and base classes
- Uses API register for extensibility

### zFTP Extension → Zowe Explorer API

- Direct dependency
- Imports interfaces to implement
- Uses `ZoweVsCodeExtension` to access main extension

### zFTP Extension → Zowe Explorer

- Indirect dependency via API
- No direct imports from main extension
- Communicates through API interfaces only

### External Dependencies

- **[@zowe/imperative](https://docs.zowe.org/stable/typedoc/modules/_zowe_imperative)**: Zowe CLI framework
- **[@zowe/zos-files-for-zowe-sdk](https://docs.zowe.org/stable/typedoc/modules/_zowe_zos_files_for_zowe_sdk)**: z/OSMF dataset/USS operations
- **[@zowe/zos-jobs-for-zowe-sdk](https://docs.zowe.org/stable/typedoc/modules/_zowe_zos_jobs_for_zowe_sdk)**: z/OSMF job operations
- **[@zowe/core-for-zowe-sdk](https://docs.zowe.org/stable/typedoc/modules/_zowe_core_for_zowe_sdk)**: REST Client operations
- **[@zowe/zosmf-for-zowe-sdk](https://docs.zowe.org/stable/typedoc/modules/_zowe_zosmf_for_zowe_sdk)**: z/OSMF operations
- **@zowe/secrets-for-zowe-sdk**: Secure Credential operations
- **@zowe/zos-ftp-for-zowe-cli**: FTP protocol operations

---

## Security Considerations

1. **Credential Management**:

   - Profiles stored in Zowe CLI configuration
   - Credentials can be stored in secure credential manager
   - `KeytarCredentialManager` for secure storage

2. **Session Management**:

   - FTP sessions cached and reused
   - Sessions released on extension deactivation
   - Connection pooling for efficiency

3. **Profile Validation**:
   - Profiles validated before use
   - Schema validation for profile types
   - Error handling for invalid configurations

---

## Future Extensibility

The architecture supports:

1. **Additional Protocol Support**: New extensions can add support for other protocols (SSH, REST, etc.)
2. **Custom Tree Providers**: Extensions can add new tree views
3. **Custom Commands**: Extensions can register additional commands
4. **Custom File Systems**: Extensions can provide alternative file system implementations
5. **Custom Webviews**: Extensions can add custom UI panels

---

## Summary

The Zowe Explorer architecture is designed for extensibility and modularity:

- **Core Extension** provides UI and tree views
- **API Package** defines interfaces and contracts
- **External Extensions** implement interfaces for different protocols
- **Registry Pattern** allows dynamic API selection based on profile type
- **Clean Separation** between UI, business logic, and protocol implementations

This design allows the Zowe Explorer ecosystem to grow with new capabilities without modifying the core extension, making it a robust platform for mainframe development tools in VS Code.
