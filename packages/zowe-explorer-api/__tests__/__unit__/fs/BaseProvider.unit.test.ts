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

import { Mock, MockInstance } from "vitest";

import * as vscode from "vscode";
import { BaseProvider, ConflictViewSelection, DirEntry, FileEntry, ZoweScheme } from "../../../src/fs";
import { Gui } from "../../../src/globals";
import { MockedProperty } from "../../../__mocks__/mockUtils";
import { ErrorCorrelator, TrustPendingError, ZoweExplorerApiType } from "../../../src";

function getGlobalMocks(): { [key: string]: any } {
    return {
        testFileUri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/file.txt" }),
        testFolderUri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/folder" }),
        fileFsEntry: {
            name: "file.txt",
            conflictData: null,
            data: new Uint8Array([1, 2, 3]),
            metadata: {
                path: "/file.txt",
            },
            wasAccessed: true,
            type: vscode.FileType.File,
        },
        folderFsEntry: {
            name: "folder",
            metadata: {
                path: "/folder",
            },
            entries: new Map(),
            wasAccessed: true,
            type: vscode.FileType.Directory,
        },
    };
}
const globalMocks = getGlobalMocks();

describe("diffOverwrite", () => {
    function getBlockMocks(): { [key: string]: MockInstance<any> } {
        return {
            lookupAsFileMock: vi.spyOn((BaseProvider as any).prototype, "_lookupAsFile"),
            writeFileMock: vi.spyOn(vscode.workspace.fs, "writeFile").mockImplementation((() => undefined) as any),
        };
    }

    it("calls writeFile if URI exists in the file system", async () => {
        const blockMocks = getBlockMocks();
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: new Uint8Array([4, 5, 6]),
                etag: undefined,
                size: 3,
            },
        };
        const statusBarMsgMock = vi.spyOn(Gui, "setStatusBarMessage").mockImplementation((() => undefined) as any);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);

        const prov = new (BaseProvider as any)();
        await prov.diffOverwrite(globalMocks.testFileUri);

        expect(blockMocks.lookupAsFileMock).toHaveBeenCalled();
        expect(blockMocks.writeFileMock).toHaveBeenCalledWith(
            globalMocks.testFileUri.with({
                query: "forceUpload=true",
            }),
            fsEntry.data
        );
        blockMocks.writeFileMock.mockClear();
        expect(statusBarMsgMock.mock.calls[0][0]).toBe("$(check) Overwrite applied for file.txt");
        expect(fsEntry.conflictData).toBeNull();
    });

    it("returns early if the URI is not present in the file system", async () => {
        const blockMocks = getBlockMocks();
        blockMocks.lookupAsFileMock.mockReturnValueOnce(undefined);
        const prov = new (BaseProvider as any)();
        await prov.diffOverwrite(globalMocks.testFileUri);
        expect(blockMocks.lookupAsFileMock).toHaveBeenCalledWith(globalMocks.testFileUri);
        expect(blockMocks.writeFileMock).not.toHaveBeenCalled();
    });

    it("calls writeFile with closeEditor=true by default (single parameter overload)", async () => {
        const blockMocks = getBlockMocks();
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: new Uint8Array([4, 5, 6]),
                etag: undefined,
                size: 3,
            },
        };
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);

        const prov = new (BaseProvider as any)();
        await prov.diffOverwrite(globalMocks.testFileUri); // Single parameter - should close editor

        expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.closeActiveEditor");
        executeCommandMock.mockRestore();
    });

    it("calls writeFile with closeEditor=false when explicitly set (two parameter overload)", async () => {
        const blockMocks = getBlockMocks();
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: new Uint8Array([4, 5, 6]),
                etag: undefined,
                size: 3,
            },
        };
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);

        const prov = new (BaseProvider as any)();
        await prov.diffOverwrite(globalMocks.testFileUri, false); // Two parameters - should NOT close editor

        expect(executeCommandMock).not.toHaveBeenCalledWith("workbench.action.closeActiveEditor");
        executeCommandMock.mockRestore();
    });

    it("calls writeFile with closeEditor=true when explicitly set (two parameter overload)", async () => {
        const blockMocks = getBlockMocks();
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: new Uint8Array([4, 5, 6]),
                etag: undefined,
                size: 3,
            },
        };
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);

        const prov = new (BaseProvider as any)();
        await prov.diffOverwrite(globalMocks.testFileUri, true); // Two parameters - should close editor

        expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.closeActiveEditor");
        executeCommandMock.mockRestore();
    });
});

describe("diffUseRemote", () => {
    function getBlockMocks(prov): { [key: string]: MockInstance<any> } {
        return {
            lookupAsFileMock: vi.spyOn(prov, "_lookupAsFile"),
            writeFileMock: vi.spyOn(vscode.workspace.fs, "writeFile").mockImplementation((() => undefined) as any),
        };
    }

    it("calls writeFile if the final data is different from the conflict data", async () => {
        const conflictArr = new Uint8Array([4, 5, 6]);
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: conflictArr,
                etag: undefined,
                size: 3,
            },
        };
        const statusBarMsgMock = vi.spyOn(Gui, "setStatusBarMessage").mockImplementation((() => undefined) as any);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValueOnce(undefined);

        const prov = new (BaseProvider as any)();
        const blockMocks = getBlockMocks(prov);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);
        await prov.diffUseRemote(globalMocks.testFileUri);

        expect(blockMocks.lookupAsFileMock).toHaveBeenCalled();
        expect(blockMocks.writeFileMock).toHaveBeenCalledWith(
            globalMocks.testFileUri.with({
                query: "forceUpload=true",
            }),
            conflictArr
        );
        blockMocks.writeFileMock.mockClear();
        expect(statusBarMsgMock).toHaveBeenCalledWith(expect.stringContaining("Used remote content for file.txt"), expect.anything());
        expect(fsEntry.conflictData).toBeNull();
        expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.closeActiveEditor");
    });

    it("does not call writeFile if the final data is the same as the conflict data", async () => {
        const fsEntry = {
            ...globalMocks.fileFsEntry,
            conflictData: {
                contents: new Uint8Array([1, 2, 3]),
                etag: undefined,
                size: 3,
            },
        };
        const statusBarMsgMock = vi.spyOn(Gui, "setStatusBarMessage").mockImplementation((() => undefined) as any);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValueOnce(undefined);

        const prov = new (BaseProvider as any)();
        const blockMocks = getBlockMocks(prov);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(fsEntry);
        await prov.diffUseRemote(globalMocks.testFileUri);

        expect(blockMocks.lookupAsFileMock).toHaveBeenCalled();
        expect(blockMocks.writeFileMock).not.toHaveBeenCalled();
        expect(statusBarMsgMock).toHaveBeenCalledWith(expect.stringContaining("Used remote content for file.txt"), expect.anything());
        expect(fsEntry.conflictData).toBeNull();
        expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.closeActiveEditor");
    });

    it("returns early if the URI is not present in the file system", async () => {
        const prov = new (BaseProvider as any)();
        const blockMocks = getBlockMocks(prov);
        blockMocks.lookupAsFileMock.mockReturnValueOnce(undefined);
        await prov.diffUseRemote(globalMocks.testFileUri);
        expect(blockMocks.lookupAsFileMock).toHaveBeenCalledWith(globalMocks.testFileUri);
        expect(blockMocks.writeFileMock).not.toHaveBeenCalled();
    });
});

describe("exists", () => {
    function getBlockMocks(): { [key: string]: MockInstance<any> } {
        return {
            lookupMock: vi.spyOn((BaseProvider as any).prototype, "lookup"),
        };
    }

    afterAll(() => {
        const blockMocks = getBlockMocks();
        blockMocks.lookupMock.mockRestore();
    });

    it("returns false when a URI does not exist in the provider", () => {
        const blockMocks = getBlockMocks();
        blockMocks.lookupMock.mockReturnValueOnce({ ...globalMocks.fileFsEntry });
        const prov: BaseProvider = new (BaseProvider as any)();
        expect(prov.exists(globalMocks.testFileUri)).toBe(true);
        expect(blockMocks.lookupMock).toHaveBeenCalledWith(globalMocks.testFileUri, true);
    });

    it("returns true when a URI exists in the provider", () => {
        const blockMocks = getBlockMocks();
        const prov: BaseProvider = new (BaseProvider as any)();
        expect(prov.exists(globalMocks.testFileUri)).toBe(false);
        expect(blockMocks.lookupMock).toHaveBeenCalledWith(globalMocks.testFileUri, true);
    });
});

describe("getEncodingForFile", () => {
    it("gets the encoding for a file entry", () => {
        const prov = new (BaseProvider as any)();
        const fileEntry = { ...globalMocks.fileFsEntry, encoding: { kind: "text" } };
        const _lookupAsFileMock = vi.spyOn(prov, "lookup").mockReturnValueOnce(fileEntry);
        expect(prov.getEncodingForFile(globalMocks.testFileUri)).toStrictEqual({ kind: "text" });
        _lookupAsFileMock.mockRestore();
    });
});

describe("removeEntry", () => {
    it("returns true if it successfully removed an entry", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", { ...globalMocks.fileFsEntry });

        expect(prov.removeEntry(globalMocks.testFileUri)).toBe(true);
    });

    it("returns false if it couldn't find the entry", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");

        expect(prov.removeEntry(globalMocks.testFileUri)).toBe(false);
    });

    it("returns early if it could not find the parent directory of the item to remove", () => {
        const parentDirMock = vi.spyOn(BaseProvider.prototype as any, "_lookupParentDirectory").mockReturnValue(undefined);
        const prov = new (BaseProvider as any)();
        expect(prov.removeEntry(globalMocks.testFileUri)).toBe(false);
        parentDirMock.mockRestore();
    });
});

describe("cacheOpenedUri", () => {
    it("caches the URI for later use", () => {
        const prov = new (BaseProvider as any)();
        prov.cacheOpenedUri(globalMocks.testFileUri);
        expect(prov.openedUris).toContain(globalMocks.testFileUri);
    });
});

describe("invalidateFileAtUri", () => {
    it("returns true if it was able to invalidate the URI", () => {
        const fileEntry = { ...globalMocks.fileFsEntry };
        vi.spyOn((BaseProvider as any).prototype, "lookup").mockReturnValueOnce(fileEntry);
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", fileEntry);
        expect(prov.invalidateFileAtUri(globalMocks.testFileUri)).toBe(true);
    });

    it("returns false if the entry is not a file or undefined", () => {
        // case 1: folder
        const folderEntry = { ...globalMocks.folderFsEntry };
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", folderEntry);
        expect(prov.invalidateFileAtUri(globalMocks.testFolderUri)).toBe(false);

        // case 2: undefined
        expect(prov.invalidateFileAtUri(globalMocks.testFileUri)).toBe(false);
    });
});

describe("invalidateDirAtUri", () => {
    it("returns true if it was able to invalidate the URI", () => {
        const folderEntry = { ...globalMocks.folderFsEntry };
        vi.spyOn((BaseProvider as any).prototype, "lookup").mockReturnValueOnce(folderEntry);
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", folderEntry);
        expect(prov.invalidateDirAtUri(globalMocks.testFolderUri)).toBe(true);
        expect(folderEntry.entries.size).toBe(0);
    });

    it("returns false if the entry is not a folder or undefined", () => {
        // case 1: file
        const fileEntry = { ...globalMocks.fileFsEntry };
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", fileEntry);
        expect(prov.invalidateDirAtUri(globalMocks.testFileUri)).toBe(false);

        // case 2: undefined
        expect(prov.invalidateDirAtUri(globalMocks.testFolderUri)).toBe(false);
    });
});

describe("invalidateCache", () => {
    it("removes the entry from the parent directory", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        const fileEntry = { ...globalMocks.fileFsEntry };
        prov.root.entries.set("file.txt", fileEntry);
        prov.invalidateCache(globalMocks.testFileUri);
        expect(prov.root.entries.has("file.txt")).toBe(false);
    });

    it("does nothing when the parent directory does not exist", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        expect(() => prov.invalidateCache(globalMocks.testFileUri)).not.toThrow();
    });

    it("does nothing when the entry is not in the parent directory", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        expect(() => prov.invalidateCache(globalMocks.testFileUri)).not.toThrow();
        expect(prov.root.entries.size).toBe(0);
    });
});

describe("setEncodingForFile", () => {
    it("sets the encoding for a file entry", () => {
        const prov = new (BaseProvider as any)();
        const fileEntry = { ...globalMocks.fileFsEntry, encoding: undefined };
        const _lookupAsFileMock = vi.spyOn(prov, "lookup").mockReturnValueOnce(fileEntry);
        prov.setEncodingForFile(globalMocks.testFileUri, { kind: "text" });
        expect(fileEntry.encoding).toStrictEqual({ kind: "text" });
        _lookupAsFileMock.mockRestore();
    });
});

describe("_updateResourceInEditor", () => {
    it("executes vscode.open and workbench.action.files.revert commands", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", {
            name: "file.txt",
            data: new Uint8Array([1, 2, 3]),
            wasAccessed: true,
            type: vscode.FileType.File,
        });
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
        await prov._updateResourceInEditor(globalMocks.testFileUri);
        expect(executeCommandMock).toHaveBeenCalledWith("vscode.open", globalMocks.testFileUri);
        expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.files.revert");
    });

    it("returns early if the provided URI is not a file entry", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");

        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockClear();
        await prov._updateResourceInEditor(globalMocks.testFolderUri);
        expect(executeCommandSpy).not.toHaveBeenCalled();
    });
});

describe("lookup", () => {
    it("returns a valid file entry if it exists in the file system", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", { ...globalMocks.fileFsEntry });
        const entry = prov.lookup(globalMocks.testFileUri);
        expect(entry).toStrictEqual(globalMocks.fileFsEntry);
    });

    it("returns a valid folder entry if it exists in the file system", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", { ...globalMocks.folderFsEntry });
        const entry = prov.lookup(globalMocks.testFolderUri);
        expect(entry).toStrictEqual(globalMocks.folderFsEntry);
    });
});

describe("_lookupAsDirectory", () => {
    it("returns a valid entry if it exists in the file system", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", { ...globalMocks.folderFsEntry });
        const entry = prov._lookupAsDirectory(globalMocks.testFolderUri);
        expect(entry).toStrictEqual(globalMocks.folderFsEntry);
    });

    it("throws an error if the provided URI is a file", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", { ...globalMocks.fileFsEntry });
        expect((): unknown => prov._lookupAsDirectory(globalMocks.testFileUri)).toThrow("file not a directory");
    });
});

describe("_lookupAsFile", () => {
    it("returns a valid entry if it exists in the file system", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        const fileEntry = new FileEntry(globalMocks.fileFsEntry.name);
        prov.root.entries.set("file.txt", fileEntry);
        expect(prov._lookupAsFile(globalMocks.testFileUri)).toBe(fileEntry);
    });

    it("throws an error if the provided URI is a directory", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", globalMocks.folderFsEntry);
        expect((): any => prov._lookupAsFile(globalMocks.testFolderUri)).toThrow("file is a directory");
    });
});

describe("_lookupParentDirectory", () => {
    it("calls lookupAsDirectory for a given URI", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", { ...globalMocks.folderFsEntry });

        const lookupAsDirSpy = vi.spyOn((BaseProvider as any).prototype, "_lookupAsDirectory");
        expect(prov._lookupParentDirectory(globalMocks.testFolderUri)).toBe(prov.root);
        expect(lookupAsDirSpy).toHaveBeenCalledWith(
            vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: "/",
            }),
            false
        );
        // Restore the prototype-level spy so it does not leak into subsequent
        // tests in this file (Vitest does not auto-restore by default).
        lookupAsDirSpy.mockRestore();
    });
});

describe("_updateChildPaths", () => {
    it("updates the paths for all child entries", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        const relocatedFolder = { ...globalMocks.folderFsEntry };
        const relocatedFile = { ...globalMocks.fileFsEntry };
        prov.root.entries.set("folder", relocatedFolder);
        prov.root.entries.set("file.txt", relocatedFile);
        prov.root.metadata = {
            path: "/root/",
        };
        prov._updateChildPaths(prov.root);
        expect(relocatedFile.metadata.path).toBe("/root/file.txt");
        expect(relocatedFolder.metadata.path).toBe("/root/folder");
    });
});

describe("_getDeleteInfo", () => {
    it("returns the correct deletion info for a URI", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("folder", globalMocks.folderFsEntry);
        expect(prov._getDeleteInfo(globalMocks.testFolderUri)).toStrictEqual({
            entryToDelete: globalMocks.folderFsEntry,
            parent: prov.root,
            parentUri: vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: "/",
            }),
        });
    });

    it("throws an error if given an invalid URI", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        expect((): unknown => prov._getDeleteInfo(globalMocks.testFolderUri)).toThrow("file not found");
    });
});

describe("_createFile", () => {
    it("successfully creates a file entry", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.metadata = {
            profile: { name: "testProfile" } as any,
            path: "/",
        };

        const entry = await prov._createFile(globalMocks.testFileUri);
        expect(entry.metadata.path).toBe(globalMocks.testFileUri.path);
    });

    it("throws an error if the file already exists and overwrite is true", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.metadata = {
            profile: { name: "testProfile" } as any,
            path: "/",
        };

        const entry = await prov._createFile(globalMocks.testFileUri);
        expect(entry.metadata.path).toBe(globalMocks.testFileUri.path);

        try {
            await prov._createFile(globalMocks.testFileUri, { overwrite: true });
        } catch (err) {
            expect(err.message).toBe("file exists");
        }
    });

    it("throws an error if a folder already exists with the same URI", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.metadata = {
            profile: { name: "testProfile" } as any,
            path: "/",
        };
        const dirEntry = new DirEntry("file.txt");
        dirEntry.metadata = {
            ...prov.root.metadata,
            path: "/file.txt",
        };
        prov.root.entries.set("file.txt", dirEntry);
        vi.spyOn((BaseProvider as any).prototype, "_lookupParentDirectory").mockReturnValueOnce(prov.root);
        expect((): unknown => prov._createFile(globalMocks.testFileUri)).toThrow("file is a directory");
    });
});

describe("fireSoon", () => {
    vi.useFakeTimers();

    it("adds to bufferedEvents and calls setTimeout", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        vi.spyOn(global, "setTimeout");
        prov.fireSoon({
            type: vscode.FileChangeType.Deleted,
            uri: globalMocks.testFileUri,
        });
        expect(prov._bufferedEvents.length).toBe(1);
        expect(setTimeout).toHaveBeenCalled();
    });

    it("calls clearTimeout if fireSoonHandle is defined", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        vi.spyOn(global, "setTimeout");
        vi.spyOn(global, "clearTimeout");
        prov.fireSoon({
            type: vscode.FileChangeType.Deleted,
            uri: globalMocks.testFileUri,
        });
        expect(prov._bufferedEvents.length).toBe(1);
        expect(setTimeout).toHaveBeenCalled();

        prov.fireSoon({
            type: vscode.FileChangeType.Created,
            uri: globalMocks.testFileUri,
        });
        expect(clearTimeout).toHaveBeenCalled();
    });
});

describe("_handleConflict", () => {
    it("returns 'ConflictViewSelection.UserDismissed' when user dismisses conflict prompt", async () => {
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce(undefined);
        const prov = new (BaseProvider as any)();
        expect(await prov._handleConflict(globalMocks.testFileUri, globalMocks.fileFsEntry)).toBe(ConflictViewSelection.UserDismissed);
    });

    it("returns 'ConflictViewSelection.Compare' when user selects 'Compare'", async () => {
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("Compare");
        const prov = new (BaseProvider as any)();
        const onDidCloseTextDocMock = vi.spyOn(vscode.workspace, "onDidCloseTextDocument");
        const executeCmdMock = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValueOnce(undefined);
        expect(await prov._handleConflict(globalMocks.testFileUri, globalMocks.fileFsEntry)).toBe(ConflictViewSelection.Compare);
        expect(onDidCloseTextDocMock).toHaveBeenCalled();
        expect(executeCmdMock).toHaveBeenCalledWith(
            "vscode.diff",
            globalMocks.testFileUri.with({
                query: "conflict=true",
            }),
            globalMocks.testFileUri.with({
                query: "inDiff=true",
            }),
            "file.txt (Remote) ↔ file.txt"
        );
        executeCmdMock.mockRestore();
    });

    it("returns 'ConflictViewSelection.Overwrite' when user selects 'Overwrite'", async () => {
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("Overwrite");
        const prov = new (BaseProvider as any)();
        // Use mockResolvedValue (not bare mockImplementation()) — under Vitest the
        // no-arg mockImplementation can leave the spy invoking the original method
        // when it's defined on the prototype.
        const diffOverwriteMock = vi.spyOn(prov, "diffOverwrite").mockResolvedValue(undefined as never);
        expect(await prov._handleConflict(globalMocks.testFileUri, globalMocks.fileFsEntry)).toBe(ConflictViewSelection.Overwrite);
        expect(diffOverwriteMock).toHaveBeenCalledWith(globalMocks.testFileUri, false);
    });
});
describe("_handleError", () => {
    it("calls ErrorCorrelator.displayError to display error to user - no options provided", () => {
        const displayErrorMock = vi.spyOn(ErrorCorrelator.prototype, "displayError").mockReturnValue(new Promise((_res, _rej) => {}));
        const prov = new (BaseProvider as any)();
        prov._handleError(new Error("example"));
        expect(displayErrorMock).toHaveBeenCalledWith(ZoweExplorerApiType.All, new Error("example"), {
            additionalContext: undefined,
            allowRetry: false,
            profileType: "any",
            templateArgs: undefined,
        });
    });
    it("calls ErrorCorrelator.displayError to display error to user - options provided", () => {
        const displayErrorMock = vi.spyOn(ErrorCorrelator.prototype, "displayError").mockReturnValue(new Promise((_res, _rej) => {}));
        const prov = new (BaseProvider as any)();
        prov._handleError(new Error("example"), {
            additionalContext: "Failed to list data sets",
            apiType: ZoweExplorerApiType.Mvs,
            profileType: "zosmf",
            templateArgs: {},
        });
        expect(displayErrorMock).toHaveBeenCalledWith(ZoweExplorerApiType.Mvs, new Error("example"), {
            additionalContext: "Failed to list data sets",
            allowRetry: false,
            profileType: "zosmf",
            templateArgs: {},
        });
    });
    it("shows no error for a TrustPendingError, since Zowe Explorer already shows its own disabled message", () => {
        const displayErrorMock = vi.spyOn(ErrorCorrelator.prototype, "displayError").mockReturnValue(new Promise((_res, _rej) => {}));
        displayErrorMock.mockClear(); // the spy is shared with the earlier tests in this describe
        const prov = new (BaseProvider as any)();
        // While Zowe Explorer is disabled, every blocked save, stat or read of an open editor
        // ends up here. An error toast for each one (with a Retry that fails the same way)
        // would flood the user.
        prov._handleError(new TrustPendingError("getUssApi is unavailable"), { apiType: ZoweExplorerApiType.Uss });
        expect(displayErrorMock).not.toHaveBeenCalled();
    });
});

describe("_relocateEntry", () => {
    it("returns early if the entry does not exist in the file system", () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        const lookupAsDirMock = vi.spyOn(prov, "_lookupAsDirectory").mockReturnValueOnce(undefined);
        lookupAsDirMock.mockClear();

        prov._relocateEntry(
            globalMocks.testFileUri,
            globalMocks.testFileUri.with({
                path: "/file2.txt",
            }),
            "/file2.txt"
        );
        expect(lookupAsDirMock).not.toHaveBeenCalled();
    });

    it("returns early if one of the parent paths does not exist in the file system", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", { ...globalMocks.fileFsEntry });
        const writeFileMock = vi.spyOn(vscode.workspace.fs, "writeFile");
        const createDirMock = vi.spyOn(vscode.workspace.fs, "createDirectory");
        createDirMock.mockClear();
        const lookupAsDirMock = vi.spyOn(prov, "_lookupAsDirectory").mockReturnValueOnce(globalMocks.folderFsEntry).mockReturnValueOnce(undefined);
        lookupAsDirMock.mockClear();

        await prov._relocateEntry(
            globalMocks.testFileUri,
            globalMocks.testFileUri.with({
                path: "/file2.txt",
            }),
            "/file2.txt"
        );
        expect(lookupAsDirMock).toHaveBeenCalledTimes(2);
        expect(writeFileMock).not.toHaveBeenCalled();
        expect(createDirMock).not.toHaveBeenCalled();
        lookupAsDirMock.mockRestore();
    });

    it("writes new entry in the file system once relocated", async () => {
        const prov = new (BaseProvider as any)();
        prov.root = new DirEntry("");
        prov.root.entries.set("file.txt", { ...globalMocks.fileFsEntry });
        const deleteEntrySpy = vi.spyOn(prov.root.entries, "delete");
        const fireSoonSpy = vi.spyOn(prov, "fireSoon");
        const writeFileMock = vi.spyOn(vscode.workspace.fs, "writeFile");
        const createDirMock = vi.spyOn(vscode.workspace.fs, "createDirectory");
        const reopenEditorMock = vi.spyOn(prov, "_reopenEditorForRelocatedUri").mockResolvedValueOnce(undefined);
        vi.spyOn(prov, "_lookupAsFile").mockReturnValueOnce({
            ...globalMocks.fileFsEntry,
            metadata: { ...globalMocks.fileFsEntry.metadata, path: "/file2.txt" },
        });
        createDirMock.mockClear();

        const oldUri = globalMocks.testFileUri;
        const newUri = globalMocks.testFileUri.with({
            path: "/file2.txt",
        });
        await prov._relocateEntry(oldUri, newUri, "/file2.txt");
        expect(writeFileMock).toHaveBeenCalled();
        expect(createDirMock).not.toHaveBeenCalled();
        expect(deleteEntrySpy).toHaveBeenCalledWith("file.txt");
        expect(fireSoonSpy).toHaveBeenCalledWith({ type: vscode.FileChangeType.Deleted, uri: globalMocks.testFileUri });
        expect(reopenEditorMock).toHaveBeenCalledWith(oldUri, newUri);
    });
});

describe("_reopenEditorForRelocatedUri", () => {
    it("closes the old URI and opens the new, relocated URI", async () => {
        const tab = {
            input: { uri: globalMocks.testFileUri },
            viewColumn: vscode.ViewColumn.One,
        };
        const tabGroupsMock = new MockedProperty(vscode.window.tabGroups, "all", undefined, [
            {
                isActive: true,
                tabs: [tab],
            },
        ]);
        const closeTabMock = vi.spyOn(vscode.window.tabGroups, "close").mockImplementation((() => undefined) as any);
        const executeCmdMock = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValueOnce(undefined);
        const oldUri = globalMocks.testFileUri;
        const newUri = globalMocks.testFileUri.with({
            path: "/file2.txt",
        });
        const prov = new (BaseProvider as any)();
        await prov._reopenEditorForRelocatedUri(oldUri, newUri);
        expect(closeTabMock).toHaveBeenCalledWith(tab);
        expect(executeCmdMock).toHaveBeenCalled();
        tabGroupsMock[Symbol.dispose]();
    });

    it("gracefully handles tabs with no input URI", async () => {
        const tab = {
            input: null,
            viewColumn: vscode.ViewColumn.One,
        };
        const tabGroupsMock = new MockedProperty(vscode.window.tabGroups, "all", undefined, [
            {
                isActive: true,
                tabs: [tab],
            },
        ]);
        const oldUri = globalMocks.testFileUri;
        const newUri = globalMocks.testFileUri.with({
            path: "/file2.txt",
        });
        const prov = new (BaseProvider as any)();
        await expect(prov._reopenEditorForRelocatedUri(oldUri, newUri)).resolves.not.toThrow();
        tabGroupsMock[Symbol.dispose]();
    });
});

describe("onCloseEvent", () => {
    it("disposes the event if all visible text editors are not in a conflict", () => {
        const fakeProvider = { _lookupAsFile: vi.fn(), onDocClosedEventDisposable: { dispose: vi.fn() } };
        const visibleTextEditorsMock = new MockedProperty(vscode.window, "visibleTextEditors", undefined, [
            { document: { uri: vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET.TWO" }) } },
        ]);
        (BaseProvider as any).onCloseEvent.bind(fakeProvider)({
            uri: vscode.Uri.from({ scheme: ZoweScheme.DS, query: "conflict=true", path: "/profile/DATA.SET" }),
        });
        expect(fakeProvider.onDocClosedEventDisposable.dispose).toHaveBeenCalled();
        visibleTextEditorsMock[Symbol.dispose]();
    });
});

describe("getQueryKey", () => {
    let prov: any;

    beforeEach(() => {
        prov = new (BaseProvider as any)();
    });

    it("should return an empty string if the URI has no query parameters", () => {
        const uri = { query: "" } as vscode.Uri;
        const result = prov.getQueryKey(uri);
        expect(result).toBe("");
    });

    it('should return an empty string if no parameters have the value "true"', () => {
        const uri = { query: "foo=false&bar=123&baz=string" } as vscode.Uri;
        const result = prov.getQueryKey(uri);
        expect(result).toBe("");
    });

    it('should return a sorted, underscore-separated string of only parameters equal to "true"', () => {
        const uri = { query: "c=true&b=false&a=true" } as vscode.Uri;
        const result = prov.getQueryKey(uri);

        expect(result).toBe("_a=true_c=true");
    });
});

describe("updateProfile", () => {
    let prov: any;

    beforeEach(() => {
        prov = new (BaseProvider as any)();
    });

    it("should update the profile for entries matching the profile name", () => {
        prov.root = new DirEntry("");
        const oldProfile = { name: "testProfile", type: "zowe" };
        const newProfile = { name: "testProfile", type: "zowe", updated: true };

        prov.root.entries.set("file.txt", {
            name: "file.txt",
            type: vscode.FileType.File,
            metadata: {
                path: "/file.txt",
                profile: oldProfile,
            },
        });

        prov.updateProfile(newProfile);

        const entry = prov.root.entries.get("file.txt");
        expect(entry.metadata.profile).toEqual(newProfile);
    });

    it("should update profiles recursively in nested directories", () => {
        prov.root = new DirEntry("");
        const oldProfile = { name: "testProfile", type: "zowe" };
        const newProfile = { name: "testProfile", type: "zowe", updated: true };

        const subDir = new DirEntry("subdir");
        subDir.metadata = { path: "/subdir", profile: oldProfile };
        subDir.entries.set("nested.txt", {
            name: "nested.txt",
            type: vscode.FileType.File,
            metadata: {
                path: "/subdir/nested.txt",
                profile: oldProfile,
            },
        });
        prov.root.entries.set("subdir", subDir);

        prov.updateProfile(newProfile);

        expect(subDir.metadata.profile).toEqual(newProfile);
        const nestedEntry = subDir.entries.get("nested.txt");
        expect(nestedEntry.metadata.profile).toEqual(newProfile);
    });

    it("should not update entries with different profile names", () => {
        prov.root = new DirEntry("");
        const otherProfile = { name: "otherProfile", type: "zowe" };
        const newProfile = { name: "testProfile", type: "zowe", updated: true };

        prov.root.entries.set("file.txt", {
            name: "file.txt",
            type: vscode.FileType.File,
            metadata: {
                path: "/file.txt",
                profile: otherProfile,
            },
        });

        prov.updateProfile(newProfile);

        const entry = prov.root.entries.get("file.txt");
        expect(entry.metadata.profile).toEqual(otherProfile);
    });

    it("should not update entries with same profile name but different type", () => {
        prov.root = new DirEntry("");
        const otherProfile = { name: "testProfile", type: "ssh" };
        const newProfile = { name: "testProfile", type: "zosmf", updated: true };

        prov.root.entries.set("file.txt", {
            name: "file.txt",
            type: vscode.FileType.File,
            metadata: {
                path: "/file.txt",
                profile: otherProfile,
            },
        });

        prov.updateProfile(newProfile);

        const entry = prov.root.entries.get("file.txt");
        expect(entry.metadata.profile).toEqual(otherProfile);
    });

    it("should handle null or undefined entries gracefully", () => {
        prov.root = new DirEntry("");
        const newProfile = { name: "testProfile", type: "zowe" };

        expect(() => prov.updateProfile(newProfile)).not.toThrow();
    });
});

describe("executeWithReuse", () => {
    let prov: any;
    let keyGenSpy: Mock;
    let checkLocalSpy: Mock;
    let executeSpy: Mock;
    let testUri: vscode.Uri;

    beforeEach(() => {
        prov = new (BaseProvider as any)();
        keyGenSpy = vi.fn((uri: vscode.Uri) => uri.toString());
        checkLocalSpy = vi.fn(() => false);
        executeSpy = vi.fn().mockResolvedValue("result");
        testUri = vscode.Uri.from({ scheme: "zowe", path: "/test" });
    });

    it("executes the operation and caches the promise, then cleans up after resolution", async () => {
        const options = {
            keyGenerator: (uri: vscode.Uri) => uri.toString(),
            checkLocal: () => false,
            execute: async () => {
                return "success";
            },
        };
        const promise = prov.executeWithReuse(testUri, options);
        const expectedKey = testUri.with({ query: "fetch=true" }).toString();

        expect(prov.requestCache.has(expectedKey)).toBe(true);
        await promise;
        expect(prov.requestCache.has(expectedKey)).toBe(false);
    });

    it("reuses an in-flight request for the same key", async () => {
        let resolveRequest!: (val: any) => void;

        executeSpy.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveRequest = resolve;
                })
        );

        const promise1 = prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });
        const promise2 = prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        resolveRequest("result");

        await Promise.all([promise1, promise2]);

        expect(executeSpy).toHaveBeenCalledTimes(1);
    });

    it("uses a fetch key and ignores local check if query param fetch=true", async () => {
        const fetchUri = testUri.with({ query: "fetch=true" });

        await prov.executeWithReuse(fetchUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        expect(keyGenSpy).toHaveBeenCalled();
        expect(checkLocalSpy).not.toHaveBeenCalled();
        expect(executeSpy).toHaveBeenCalled();
    });

    it("reuses an existing explicit fetch request even if current request is normal", async () => {
        const fetchUri = testUri.with({ query: "fetch=true" });
        const cachedPromise = Promise.resolve("cached");
        prov.requestCache.set(fetchUri.toString(), cachedPromise);

        checkLocalSpy.mockReturnValue(false);

        const result = await prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        expect(result).toBe("cached");
        expect(executeSpy).not.toHaveBeenCalled();
    });

    it("avoids network if local entry is found", async () => {
        checkLocalSpy.mockReturnValue(true);

        await prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        expect(checkLocalSpy).toHaveBeenCalled();
        expect(prov.requestCache.has(testUri.toString())).toBe(false);
    });

    it("forces network if local entry is missing", async () => {
        checkLocalSpy.mockReturnValue(false);
        keyGenSpy.mockImplementation((u: vscode.Uri) => u.query);

        const promise = prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        expect(executeSpy).toHaveBeenCalled();
        expect(prov.requestCache.has("fetch=true")).toBe(true);

        await promise;
    });

    it("does not perform local check if conflict or diff query params exist", async () => {
        const conflictUri = testUri.with({ query: "conflict=true" });

        await prov.executeWithReuse(conflictUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
        });

        expect(checkLocalSpy).not.toHaveBeenCalled();
        expect(executeSpy).toHaveBeenCalled();
    });

    it("returns successfully for readDirectory action with a directory result", async () => {
        executeSpy.mockResolvedValue({ type: vscode.FileType.Directory });

        const result = await prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
            action: "readDirectory",
        });

        expect(result).toEqual({ type: vscode.FileType.Directory });
    });

    it("throws FileNotADirectory for readDirectory action with a file result", async () => {
        executeSpy.mockResolvedValue({ type: vscode.FileType.File });

        const promise = prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
            action: "readDirectory",
        });

        await expect(promise).rejects.toThrow(vscode.FileSystemError.FileNotADirectory(testUri));
    });

    it("returns successfully for readFile action with a file result", async () => {
        executeSpy.mockResolvedValue({ type: vscode.FileType.File });

        const result = await prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
            action: "readFile",
        });

        expect(result).toEqual({ type: vscode.FileType.File });
    });

    it("throws FileIsADirectory for readFile action with a directory result", async () => {
        executeSpy.mockResolvedValue({ type: vscode.FileType.Directory });

        const promise = prov.executeWithReuse(testUri, {
            keyGenerator: keyGenSpy,
            checkLocal: checkLocalSpy,
            execute: executeSpy,
            action: "readFile",
        });

        await expect(promise).rejects.toThrow(vscode.FileSystemError.FileIsADirectory(testUri));
    });

    describe("validateResult", () => {
        it("throws FileNotADirectory if action is readDirectory and result type is File", () => {
            const fileResult = { type: vscode.FileType.File };

            expect(() => {
                prov.validateResult(fileResult, testUri, "readDirectory");
            }).toThrow(vscode.FileSystemError.FileNotADirectory(testUri));
        });

        it("throws FileIsADirectory if action is readFile and result type is Directory", () => {
            const dirResult = { type: vscode.FileType.Directory };

            expect(() => {
                prov.validateResult(dirResult, testUri, "readFile");
            }).toThrow(vscode.FileSystemError.FileIsADirectory(testUri));
        });
    });
});
