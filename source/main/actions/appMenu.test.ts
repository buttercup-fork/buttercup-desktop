import { jest } from "@jest/globals";

// The app menu's layout (B-836, D-075): Buttercup, Edit, Vaults, View, Help.
// Labels are the translation keys (t is the identity here).

type Item = {
    label?: string;
    role?: string;
    type?: string;
    enabled?: boolean;
    accelerator?: string;
    click?: () => unknown;
    submenu?: Array<Item>;
};

const mockSend = jest.fn();
const mockOpenAboutLink = jest.fn();
const mockSetApplicationMenu = jest.fn();
let mockSources: Array<{ id: string; name: string; state: string; type: string }> = [];
let mockLastSourceID: string | null = null;

jest.unstable_mockModule("electron", () => ({
    app: { isPackaged: true },
    Menu: {
        buildFromTemplate: (template: Array<Item>) => template,
        setApplicationMenu: mockSetApplicationMenu
    }
}));
jest.unstable_mockModule("buttercup", () => ({
    VaultSourceStatus: { Locked: "locked", Pending: "pending", Unlocked: "unlocked" }
}));
jest.unstable_mockModule("../services/buttercup", () => ({
    getSourceDescriptions: () => mockSources
}));
jest.unstable_mockModule("./unsaved", () => ({
    lockAllSourcesAfterConfirming: jest.fn(),
    lockSourceAfterConfirming: jest.fn()
}));
jest.unstable_mockModule("../services/windows", () => ({
    closeWindows: jest.fn(),
    getMainWindow: jest.fn(),
    openMainWindow: async () => ({ webContents: { send: mockSend } })
}));
jest.unstable_mockModule("../services/lastVault", () => ({
    getLastSourceID: () => mockLastSourceID
}));
jest.unstable_mockModule("../services/about", () => ({ openAboutLink: mockOpenAboutLink }));
jest.unstable_mockModule("../services/biometrics", () => ({
    disableSourceBiometricUnlock: jest.fn(),
    sourceEnabledForBiometricUnlock: async () => false,
    supportsBiometricUnlock: async () => true
}));
jest.unstable_mockModule("../services/import", () => ({
    IMPORTERS: [["Buttercup", "csv", class {}]],
    startImport: jest.fn()
}));
jest.unstable_mockModule("../services/export", () => ({ exportVaultSource: jest.fn() }));
jest.unstable_mockModule("../../shared/i18n/trans", () => ({ t: (key: string) => key }));
jest.unstable_mockModule("../../shared/library/platform", () => ({ isOSX: () => false }));
jest.unstable_mockModule("../library/icons", () => ({
    getIconForProvider: () => "icon",
    getNativeImageMenuIcon: async () => undefined
}));
jest.unstable_mockModule("../library/log", () => ({ logErr: jest.fn() }));
// Used by the menu before B-836 (its Connection menu), so the test also runs against it
jest.unstable_mockModule("../services/config", () => ({
    getConfigValue: async () => ({ fileHostEnabled: false }),
    setConfigValue: jest.fn()
}));
jest.unstable_mockModule("./config", () => ({ handleConfigUpdate: jest.fn() }));

let appMenu: typeof import("./appMenu");

beforeAll(async () => {
    appMenu = await import("./appMenu");
});

beforeEach(() => {
    mockSend.mockClear();
    mockOpenAboutLink.mockClear();
    mockSetApplicationMenu.mockClear();
    mockSources = [{ id: "v1", name: "Personal", state: "unlocked", type: "file" }];
    mockLastSourceID = "v1";
});

async function buildMenu(): Promise<Array<Item>> {
    await appMenu.updateAppMenu();
    return mockSetApplicationMenu.mock.calls[0][0] as Array<Item>;
}

function menu(template: Array<Item>, label: string): Array<Item> {
    const found = template.find((item) => item.label === label);
    if (!found?.submenu) throw new Error(`No menu ${label}`);
    return found.submenu;
}

function names(items: Array<Item>): Array<string> {
    return items.map((item) => item.label ?? item.role ?? item.type ?? "?");
}

function allLabels(items: Array<Item>): Array<string> {
    return items.flatMap((item) => [item.label ?? "", ...allLabels(item.submenu ?? [])]);
}

test("menus are Buttercup, Edit, Vaults, View, Help in that order", async () => {
    const template = await buildMenu();
    expect(template.map((item) => item.label)).toEqual([
        "Buttercup",
        "app-menu.edit",
        "app-menu.vaults",
        "app-menu.view",
        "app-menu.help"
    ]);
});

test("there is no Connection menu or Current Vault menu", async () => {
    const labels = allLabels(await buildMenu());
    expect(labels).not.toContain("app-menu.connection");
    expect(labels).not.toContain("app-menu.enable-browser-access");
    expect(labels).not.toContain("app-menu.current");
});

test("Buttercup holds Preferences (Ctrl+,), Close Window and Quit", async () => {
    const items = menu(await buildMenu(), "Buttercup");
    expect(names(items)).toEqual([
        "app-menu.preferences",
        "separator",
        "app-menu.close-window",
        "app-menu.quit"
    ]);
    expect(items[0].accelerator).toBe("Ctrl+,");
});

test("Edit keeps Electron's editing roles and adds Find (Ctrl+F)", async () => {
    const items = menu(await buildMenu(), "app-menu.edit");
    expect(names(items)).toEqual([
        "undo",
        "redo",
        "separator",
        "cut",
        "copy",
        "paste",
        "delete",
        "separator",
        "selectAll",
        "separator",
        "app-menu.search"
    ]);
    const find = items[items.length - 1];
    expect(find.accelerator).toBe("Ctrl+F");
    expect(find.enabled).toBe(true);
    await find.click!();
    expect(mockSend).toHaveBeenCalledWith("open-search");
});

test("Find is greyed out when no vault is open", async () => {
    mockSources = [];
    mockLastSourceID = null;
    const items = menu(await buildMenu(), "app-menu.edit");
    expect(items[items.length - 1].enabled).toBe(false);
});

test("Vaults lists the vault actions under the current vault's name, Lock All last", async () => {
    const items = menu(await buildMenu(), "app-menu.vaults");
    expect(names(items)).toEqual([
        "app-menu.add-new-vault",
        "app-menu.unlock-vault",
        "separator",
        "Personal",
        "app-menu.lock-current-vault",
        "app-menu.biometrics",
        "app-menu.import",
        "app-menu.export",
        "separator",
        "app-menu.lock-all"
    ]);
    expect(items[3].enabled).toBe(false);
    expect(items[4].accelerator).toBe("Ctrl+L");
    expect(items[4].enabled).toBe(true);
    expect(items[9].accelerator).toBe("Ctrl+Alt+L");
});

test("without a vault, Vaults has no header and its vault actions are greyed out", async () => {
    mockSources = [];
    mockLastSourceID = null;
    const items = menu(await buildMenu(), "app-menu.vaults");
    expect(names(items)).toEqual([
        "app-menu.add-new-vault",
        "app-menu.unlock-vault",
        "separator",
        "app-menu.lock-current-vault",
        "app-menu.biometrics",
        "app-menu.import",
        "app-menu.export",
        "separator",
        "app-menu.lock-all"
    ]);
    for (const index of [3, 4, 5, 6]) expect(items[index].enabled).toBe(false);
});

test("Help opens the About dialog's fixed links by name, then About", async () => {
    const items = menu(await buildMenu(), "app-menu.help");
    expect(names(items)).toEqual([
        "about.links.website",
        "about.links.releases",
        "about.links.issues",
        "about.links.security",
        "separator",
        "about.label"
    ]);
    for (const item of items.slice(0, 4)) await item.click!();
    expect(mockOpenAboutLink.mock.calls.map((call) => call[0])).toEqual([
        "website",
        "releases",
        "issues",
        "security"
    ]);
    await items[5].click!();
    expect(mockSend).toHaveBeenCalledWith("open-about");
});
