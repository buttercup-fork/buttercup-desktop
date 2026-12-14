import { join } from "path";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { test, expect } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./helpers";

/**
 * Since core 8.2.0 an address without a scheme only matches https pages, so
 * the URL field says to type http:// for sites that only work over http (B-842).
 */
test.describe("URL field help", () => {
    let launched: LaunchedApp;
    let vaultDir: string;

    test.beforeAll(async () => {
        launched = await launchApp();
        vaultDir = mkdtempSync(join(tmpdir(), "buttercup-e2e-vault-"));
        // Stand in for the native "new vault" save dialog
        await launched.app.evaluate(
            ({ dialog }, filePath) => {
                dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as any;
            },
            join(vaultDir, "test.bcup")
        );
    });

    test.afterAll(async () => {
        await launched?.close();
        rmSync(vaultDir, { recursive: true, force: true });
    });

    test("shows under the URL field while editing only", async () => {
        const { window } = launched;
        const passwordPrompt = window.getByPlaceholder("Vault password...");
        await window.getByRole("button", { name: "Add Vault" }).click();
        await window.getByText("File", { exact: true }).click();
        await window.getByRole("button", { name: "Create New" }).click();
        await passwordPrompt.fill("pass-e2e-vault");
        await passwordPrompt.press("Enter");

        await window.getByRole("button", { name: "New Entry" }).click();
        await expect(window.getByPlaceholder("Title")).toBeFocused();
        await window.getByPlaceholder("Title").fill("Router");
        const url = window.getByPlaceholder("URL", { exact: true });
        const help = window.getByText("type http:// in front of the address");
        await expect(help).toHaveCount(1);
        await expect(help).toBeVisible();
        // Read out with the field, and placed right under it
        await expect(url).toHaveAccessibleDescription(
            "If the site only works over http, type http:// in front of the address."
        );
        const urlBox = (await url.boundingBox())!;
        const helpBox = (await help.boundingBox())!;
        expect(Math.abs(helpBox.x - urlBox.x)).toBeLessThan(2);
        const gap = helpBox.y - (urlBox.y + urlBox.height);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThan(12);

        await url.fill("http://router.example.com");
        await window.getByRole("button", { name: "Save" }).click();
        await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();
        await expect(window.getByText("http://router.example.com").first()).toBeVisible();
        await expect(help).toHaveCount(0);
    });
});
