import { join } from "path";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { parse } from "csv-parse/sync";
import { test, expect } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./helpers";

/**
 * The CSV export starts with a UTF-8 BOM, so Excel reads it as UTF-8 and
 * shows accented characters ("Accès" showed as "AccÃ¨s", #749), and the
 * export still imports into another vault.
 */
test.describe("CSV export", () => {
    let launched: LaunchedApp;
    let dir: string;
    test.beforeAll(async () => {
        launched = await launchApp();
        dir = mkdtempSync(join(tmpdir(), "buttercup-e2e-export-"));
        await launched.app.evaluate(({ dialog }) => {
            const g = globalThis as any;
            // The "unencrypted file" warning before export (B-682): answer it
            // with g.__e2eWarningAnswer (0 = Export) and keep what it said
            g.__e2eWarnings = [];
            dialog.showMessageBox = (async (...args: Array<any>) => {
                const options = args.find((arg) => arg && arg.message);
                g.__e2eWarnings.push(options.message);
                return { response: g.__e2eWarningAnswer ?? 0 };
            }) as any;
            dialog.showSaveDialog = (async () => ({
                canceled: false,
                filePath: g.__e2eSavePath
            })) as any;
            dialog.showOpenDialog = (async () => ({
                canceled: false,
                filePaths: [g.__e2eOpenPath]
            })) as any;
        });
    });
    test.afterAll(async () => {
        await launched?.close();
        rmSync(dir, { recursive: true, force: true });
    });
    const setPaths = (paths: { save?: string; open?: string }) =>
        launched.app.evaluate((_electron, { save, open }) => {
            const g = globalThis as any;
            g.__e2eSavePath = save;
            g.__e2eOpenPath = open;
        }, paths);
    const clickMenu = (labels: Array<string>) =>
        launched.app.evaluate(({ Menu }, labels) => {
            let items = Menu.getApplicationMenu().items;
            let item: Electron.MenuItem;
            for (const label of labels) {
                item = items.find((candidate) => candidate.label === label);
                items = item.submenu?.items ?? [];
            }
            item.click();
        }, labels);
    const createVault = async (name: string) => {
        const { app, window } = launched;
        await setPaths({ save: join(dir, `${name}.bcup`) });
        // What the app menu's "Add New" does
        await app.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].webContents.send("add-vault");
        });
        await window.getByText("File", { exact: true }).click();
        await window.getByRole("button", { name: "Create New" }).click();
        const passwordPrompt = window.getByPlaceholder("Vault password...");
        await passwordPrompt.fill("pass-e2e-vault");
        await passwordPrompt.press("Enter");
        await expect(passwordPrompt).toBeHidden();
        await expect(window.getByRole("button", { name: "New Entry" })).toBeVisible();
        // The "Vaults" menu is rebuilt in the background after a vault change:
        // wait until its current-vault header (a disabled item) shows the new vault
        await expect
            .poll(() =>
                launched.app.evaluate(
                    ({ Menu }, name) =>
                        Menu.getApplicationMenu()
                            .items.find((item) => item.label === "Vaults")
                            ?.submenu?.items.some((item) => item.label === name && !item.enabled) ??
                        false,
                    name
                )
            )
            .toBe(true);
    };

    test("starts with a UTF-8 BOM and imports again", async () => {
        const { window } = launched;
        await createVault("accents");
        await window.getByRole("button", { name: "New Entry" }).click();
        await expect(window.getByPlaceholder("Title")).toBeFocused();
        await window.getByPlaceholder("Title").fill("Café crème");
        await window.getByPlaceholder("Username").fill("élodie");
        await window.getByPlaceholder("Password", { exact: true }).fill("s3cret");
        await window.getByRole("button", { name: "Save" }).click();
        await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();

        const exported = join(dir, "export.csv");
        await setPaths({ save: exported });
        await clickMenu(["Vaults", "Export…"]);
        await expect(window.getByText("Successfully exported vault: accents")).toBeVisible();
        await expect.poll(() => existsSync(exported)).toBe(true);
        const warnings: Array<string> = await launched.app.evaluate(
            () => (globalThis as any).__e2eWarnings
        );
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("unencrypted");
        const bytes = readFileSync(exported);
        expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
        expect(bytes.subarray(3).toString("utf8")).toMatch(/^!type,/);
        expect(bytes.toString("utf8")).toContain("Café crème");

        await createVault("imported");
        await setPaths({ open: exported });
        await clickMenu(["Vaults", "Import", "Buttercup (CSV)"]);
        await expect(window.getByText("Successfully imported vault: export.csv")).toBeVisible();
        // The imported group sits next to the new vault's own "General"
        const groups = window.getByText("General", { exact: true });
        await expect(groups).toHaveCount(2);
        await groups.nth(1).click();
        await window.getByText("Café crème", { exact: true }).click();
        await expect(window.getByText("élodie", { exact: true }).first()).toBeVisible();
    });
    test("exports a field named like an Object.prototype member", async () => {
        const { window } = launched;
        await createVault("fields");
        const addEntry = async (title: string) => {
            await window.getByRole("button", { name: "New Entry" }).click();
            await expect(window.getByPlaceholder("Title")).toBeFocused();
            await window.getByPlaceholder("Title").fill(title);
        };
        const save = async () => {
            await window.getByRole("button", { name: "Save" }).click();
            await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();
        };
        // Only one entry has the field: the other rows used to read the
        // inherited Object.prototype.toString and the whole export failed
        await addEntry("Router");
        await window.getByRole("button", { name: "Add Custom Field" }).click();
        await window.keyboard.type("toString");
        await window.keyboard.press("Enter");
        await window.getByRole("textbox").last().fill("admin-pin");
        await save();
        await addEntry("Printer");
        await save();

        const exported = join(dir, "fields.csv");
        await setPaths({ save: exported });
        await clickMenu(["Vaults", "Export…"]);
        await expect(window.getByText("Successfully exported vault: fields")).toBeVisible();
        await expect.poll(() => existsSync(exported)).toBe(true);
        const rows: Array<Record<string, string>> = parse(readFileSync(exported, "utf8"), {
            bom: true,
            columns: true
        });
        const cell = (title: string) => rows.find((row) => row.title === title).toString;
        expect(cell("Router")).toBe("admin-pin");
        expect(cell("Printer")).toBe("");
    });

    test("Cancel at the unencrypted-file warning exports nothing (B-682)", async () => {
        const { app, window } = launched;
        await createVault("cancelled");
        const exported = join(dir, "cancelled.csv");
        await setPaths({ save: exported });
        await app.evaluate(() => {
            const g = globalThis as any;
            g.__e2eWarnings = [];
            g.__e2eWarningAnswer = 1;
        });
        try {
            await clickMenu(["Vaults", "Export…"]);
            await expect
                .poll(() => app.evaluate(() => (globalThis as any).__e2eWarnings.length))
                .toBe(1);
            // Give a write that should not happen the time to happen
            await window.waitForTimeout(1000);
            expect(existsSync(exported)).toBe(false);
            await expect(window.getByText("Successfully exported vault: cancelled")).toBeHidden();
        } finally {
            await app.evaluate(() => {
                (globalThis as any).__e2eWarningAnswer = 0;
            });
        }
    });

    test("a menu built for the previous vault acts on the current one (B-454)", async () => {
        const { app, window } = launched;
        await createVault("older");
        await window.getByRole("button", { name: "New Entry" }).click();
        await expect(window.getByPlaceholder("Title")).toBeFocused();
        await window.getByPlaceholder("Title").fill("Older entry");
        await window.getByRole("button", { name: "Save" }).click();
        await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();
        // Keep the Export item of the menu built for "older": right after a
        // vault switch, that is the menu a quick click still lands on
        await app.evaluate(({ Menu }) => {
            const current = Menu.getApplicationMenu().items.find((item) => item.label === "Vaults");
            (globalThis as any).__staleExport = current.submenu.items.find(
                (item) => item.label === "Export…"
            );
        });
        await createVault("newer");
        const exported = join(dir, "stale-menu.csv");
        await setPaths({ save: exported });
        await app.evaluate(() => (globalThis as any).__staleExport.click());
        await expect(window.getByText("Successfully exported vault: newer")).toBeVisible();
        await expect.poll(() => existsSync(exported)).toBe(true);
        expect(readFileSync(exported, "utf8")).not.toContain("Older entry");
    });
});
