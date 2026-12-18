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

import * as vscode from "vscode";
import { Gui } from "@zowe/zowe-explorer-api";
import { MockInstance } from "vitest";
import { MockedProperty } from "../../../__mocks__/mockUtils";
import { USSAttributeView } from "../../../../src/trees/uss/USSAttributeView";
import { UssFSProvider } from "../../../../src/trees/uss/UssFSProvider";
import { IZoweTree } from "../../../../../zowe-explorer-api/src/tree/IZoweTree";
import { IZoweUSSTreeNode } from "../../../../../zowe-explorer-api/src/tree";
import { ZoweUSSNode } from "../../../../src/trees/uss/ZoweUSSNode";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { MainframeInteraction } from "../../../../../zowe-explorer-api/src/extend";
import { SharedContext } from "../../../../src/trees/shared/SharedContext";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";
import * as fs from "fs";

vi.mock("fs");
describe("AttributeView unit tests", () => {
    let view: USSAttributeView;
    const context = { extensionPath: "some/fake/ext/path" } as unknown as vscode.ExtensionContext;
    const treeProvider = { refreshElement: vi.fn(), refresh: vi.fn() } as unknown as IZoweTree<IZoweUSSTreeNode>;
    const createDirMock = vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
    const createLocalDirMock = vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation((() => undefined) as any);
    const node = new ZoweUSSNode({
        label: "example_node",
        collapsibleState: vscode.TreeItemCollapsibleState.None,
        parentPath: "/z/some",
        profile: {
            type: "sampleType",
            message: "",
            failNotFound: false,
        },
    });
    const updateAttrsApiMock = vi.fn();
    const updateAttributesMock = vi.spyOn(node, "setAttributes").mockImplementation((() => undefined) as any);
    const onUpdateMock = vi.fn();
    const onUpdateMocked = new MockedProperty(ZoweUSSNode.prototype, "onUpdate", undefined, onUpdateMock);

    beforeAll(() => {
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({
            updateAttributes: vi.fn(),
            getTag: () => Promise.resolve("UTF-8"),
        } as unknown as MainframeInteraction.IUss);
        vi.spyOn(SharedContext, "isUssDirectory").mockReturnValue(false);
        view = new USSAttributeView(context, treeProvider, node);
    });

    afterAll(() => {
        createDirMock.mockRestore();
        createLocalDirMock.mockRestore();
        onUpdateMocked[Symbol.dispose]();
    });

    it("refreshes properly when webview sends 'refresh' command", async () => {
        // case 1: node is a root node
        await (view as any).onDidReceiveMessage({ command: "refresh" });
        expect(treeProvider.refresh).toHaveBeenCalled();

        // case 2: node is a child node
        node.getParent = vi.fn().mockReturnValueOnce({ label: "parent node" } as IZoweUSSTreeNode);
        await (view as any).onDidReceiveMessage({ command: "refresh" });
        expect(treeProvider.refreshElement).toHaveBeenCalled();
    });

    it("dispatches node data to webview when 'ready' command is received", async () => {
        const attrs = {
            group: "group",
            perms: "-rwxrwxrwx",
        };
        const getAttributesMock = vi.spyOn(ZoweUSSNode.prototype, "getAttributes").mockResolvedValue(attrs as any);
        await (view as any).onDidReceiveMessage({ command: "ready" });
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith({
            attributes: attrs,
            name: node.fullPath,
            readonly: false,
        });
        getAttributesMock.mockRestore();
    });

    it("updates attributes when 'update-attributes' command is received", async () => {
        const getAttributesMock = vi.spyOn(ZoweUSSNode.prototype, "getAttributes");
        // case 1: no attributes provided from webview (sanity check)
        updateAttrsApiMock.mockClear();
        await (view as any).onDidReceiveMessage({ command: "update-attributes" });
        expect(updateAttrsApiMock).not.toHaveBeenCalled();

        const attributes = {
            owner: "owner",
            group: "group",
            perms: "-rwxrwxrwx",
        };
        getAttributesMock.mockResolvedValue(attributes as any);

        // case 2: attributes provided from webview, pass owner/group as name
        await (view as any).onDidReceiveMessage({
            command: "update-attributes",
            attrs: attributes,
        });
        expect(updateAttributesMock).toHaveBeenCalled();
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith({
            updated: true,
        });

        // case 2: attributes provided from webview, pass owner/group as IDs
        await (view as any).onDidReceiveMessage({
            command: "update-attributes",
            attrs: {
                ...attributes,
                owner: "1",
                group: "9001",
            },
        });
        expect(updateAttributesMock).toHaveBeenCalled();
        expect(view.panel.webview.postMessage).toHaveBeenCalled();
    });

    it("handles any errors while updating attributes", async () => {
        const getAttributesMock = vi.spyOn(ZoweUSSNode.prototype, "getAttributes").mockRejectedValue(new Error("Failed to update attributes"));
        await (view as any).onDidReceiveMessage({
            command: "update-attributes",
            attrs: { owner: "someowner" },
        });
        expect(getAttributesMock).toHaveBeenCalled();
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith({
            updated: false,
        });
    });

    it("handles GET_LOCALIZATION command", async () => {
        const spyReadFile = vi.fn((path, encoding, callback) => {
            callback(null, "file contents");
        });
        Object.defineProperty(fs, "readFile", { value: spyReadFile, configurable: true });
        await (view as any).onDidReceiveMessage({ command: "GET_LOCALIZATION" });
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith({
            command: "GET_LOCALIZATION",
            contents: "file contents",
        });
    });

    it("if this.panel doesn't exist in GET_LOCALIZATION", async () => {
        const spyReadFile = vi.fn((path, encoding, callback) => {
            callback(null, "file contents");
        });
        Object.defineProperty(fs, "readFile", { value: spyReadFile, configurable: true });
        view.panel = undefined as any;
        await (view as any).onDidReceiveMessage({ command: "GET_LOCALIZATION" });
        expect(view.panel).toBeUndefined();
    });

    it("if read file throwing an error in GET_LOCALIZATION", async () => {
        const spyReadFile = vi.fn((path, encoding, callback) => {
            callback("error", "file contents");
        });
        Object.defineProperty(fs, "readFile", { value: spyReadFile, configurable: true });
        await (view as any).onDidReceiveMessage({ command: "GET_LOCALIZATION" });
        expect(spyReadFile).toHaveBeenCalledTimes(1);
    });
});

describe("AttributeView unit tests - symbolic links", () => {
    const context = { extensionPath: "some/fake/ext/path" } as unknown as vscode.ExtensionContext;
    const treeProvider = { refreshElement: vi.fn(), refresh: vi.fn() } as unknown as IZoweTree<IZoweUSSTreeNode>;
    const profile = { type: "sampleType", message: "", failNotFound: false };
    let onUpdateMocked: MockedProperty<any, any>;

    beforeEach(() => {
        vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({
            updateAttributes: vi.fn(),
            getTag: () => Promise.resolve("UTF-8"),
        } as unknown as MainframeInteraction.IUss);
        onUpdateMocked = new MockedProperty(ZoweUSSNode.prototype, "onUpdate", undefined, vi.fn());
    });

    afterEach(() => {
        onUpdateMocked[Symbol.dispose]();
        vi.restoreAllMocks();
    });

    function openView(isSymlink: boolean): { node: ZoweUSSNode; view: USSAttributeView } {
        const node = new ZoweUSSNode({
            label: "linkOrFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentPath: "/z/some",
            profile,
            isSymlink,
        });
        return { node, view: new USSAttributeView(context, treeProvider, node) };
    }

    it("shows the target's attributes when opened for a symlink, as changes apply to the target", async () => {
        const { node, view } = openView(true);
        const targetAttrs = { owner: "bUser", group: "USERS", perms: "-rw-r-----" };
        const fetchMock = vi.spyOn(node, "fetchAttributes").mockResolvedValue(targetAttrs as any);
        vi.spyOn(node, "getAttributes").mockReturnValue(targetAttrs as any);

        await (view as any).onDidReceiveMessage({ command: "ready" });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ attributes: targetAttrs }));
    });

    it("does not fetch the attributes again when opened for a file that is not a symlink", async () => {
        const { node, view } = openView(false);
        const fetchMock = vi.spyOn(node, "fetchAttributes");
        vi.spyOn(node, "getAttributes").mockReturnValue({ perms: "-rw-r--r--" } as any);

        await (view as any).onDidReceiveMessage({ command: "ready" });

        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("AttributeView unit tests - read-only files", () => {
    const context = { extensionPath: "some/fake/ext/path" } as unknown as vscode.ExtensionContext;
    const treeProvider = { refreshElement: vi.fn(), refresh: vi.fn() } as unknown as IZoweTree<IZoweUSSTreeNode>;
    let view: USSAttributeView;
    let node: ZoweUSSNode;
    let ussApi: { updateAttributes: MockInstance; getTag: () => Promise<string> };

    beforeEach(() => {
        vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation((() => undefined) as any);
        node = new ZoweUSSNode({
            label: "profile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentPath: "/etc",
            profile: { name: "zosmf", type: "zosmf", message: "", failNotFound: false },
        });
        ussApi = { updateAttributes: vi.fn(), getTag: () => Promise.resolve("ISO8859-1") };
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(ussApi as unknown as MainframeInteraction.IUss);
        vi.spyOn(SharedContext, "isUssDirectory").mockReturnValue(false);
        view = new USSAttributeView(context, treeProvider, node);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("tells the webview the attributes are read-only for a read-only file", async () => {
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => uri?.path === node.resourceUri.path);
        vi.spyOn(ZoweUSSNode.prototype, "getAttributes").mockResolvedValue({ perms: "-rw-r--r--" } as any);
        await (view as any).onDidReceiveMessage({ command: "ready" });
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ readonly: true }));
    });

    it("tells the webview the attributes are editable for a writable file", async () => {
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockReturnValue(false);
        vi.spyOn(ZoweUSSNode.prototype, "getAttributes").mockResolvedValue({ perms: "-rw-r--r--" } as any);
        await (view as any).onDidReceiveMessage({ command: "ready" });
        expect(view.panel.webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ readonly: false }));
    });

    it("does not update the attributes of a read-only file", async () => {
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => uri?.path === node.resourceUri.path);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
        const setAttributesSpy = vi.spyOn(node, "setAttributes").mockImplementation((() => undefined) as any);
        vi.spyOn(ZoweUSSNode.prototype, "getAttributes").mockResolvedValue({ owner: "IBMUSER", group: "SYS1", perms: "-rw-r--r--" } as any);

        await (view as any).onDidReceiveMessage({ command: "update-attributes", attrs: { perms: "-rwxrwxrwx" } });

        expect(errorMessageSpy).toHaveBeenCalledWith("/etc/profile is read-only.");
        expect(ussApi.updateAttributes).not.toHaveBeenCalled();
        expect(setAttributesSpy).not.toHaveBeenCalled();
    });
});
