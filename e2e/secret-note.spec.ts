import { join } from "path";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { test, expect } from "@playwright/test";
import { EntryPropertyValueType } from "buttercup";
import { launchApp, type LaunchedApp } from "./helpers";

/**
 * Core 8.2.0 gives an SSH key's private key the hidden multi-line type
 * "secret_note" (B-734). Desktop showed a type it didn't know as plain text in
 * one line; it now hides the key like a password and shows it on request with
 * its line breaks kept (B-846). Skipped with a core that has no such type.
 */
test.describe("SSH private key (secret note)", () => {
    test.skip(
        !(EntryPropertyValueType as Record<string, string>).SecretNote,
        "needs core 8.2.0 or later (B-842)"
    );

    let launched: LaunchedApp;
    let vaultDir: string;

    // Shaped like a key, but not one (a real key's header would trip secret scanners)
    const KEY = [
        "-----BEGIN E2E TEST VALUE-----",
        "c2VjcmV0LW5vdGUtbGluZS10d28",
        "-----END E2E TEST VALUE-----"
    ].join("\n");
    const NEW_KEY = [
        "-----BEGIN E2E TEST VALUE-----",
        "bmV3LXNlY3JldC1saW5lLXR3bw",
        "bmV3LXNlY3JldC1saW5lLXRocmVl",
        "-----END E2E TEST VALUE-----"
    ].join("\n");

    const clip = () => launched.app.evaluate(({ clipboard }) => clipboard.readText());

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
        const { window } = launched;
        const passwordPrompt = window.getByPlaceholder("Vault password...");
        await window.getByRole("button", { name: "Add Vault" }).click();
        await window.getByText("File", { exact: true }).click();
        await window.getByRole("button", { name: "Create New" }).click();
        await passwordPrompt.fill("pass-e2e-vault");
        await passwordPrompt.press("Enter");
    });

    test.afterAll(async () => {
        await launched?.close();
        rmSync(vaultDir, { recursive: true, force: true });
    });

    test("is hidden, revealed with its line breaks, copied whole and edited", async () => {
        const { window } = launched;
        // New Entry's type menu: SSH Key
        const newEntry = window.getByRole("button", { name: "New Entry" });
        await window
            .locator(".bp4-button-group")
            .filter({ has: newEntry })
            .getByRole("button")
            .last()
            .click();
        await window.getByRole("menuitem", { name: "SSH Key" }).click();
        await expect(window.getByPlaceholder("Title")).toBeFocused();
        await window.getByPlaceholder("Title").fill("Server");
        await window.getByPlaceholder("Public key").fill("ssh-ed25519 AAAAC3Nz server");
        // The private key is edited in a multi-line box
        const keyBox = window.locator("textarea.bp4-input");
        await keyBox.fill(KEY);
        await window.getByRole("button", { name: "Save" }).click();
        await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();

        // Hidden, with its label, and none of the key on the page
        const keyField = window.locator("[role=content]").filter({ hasText: "●●●●●●●●" });
        await expect(window.getByText("Private key", { exact: true })).toBeVisible();
        await expect(keyField).toBeVisible();
        await expect(window.getByText(/E2E TEST VALUE/)).toHaveCount(0);

        // Copy gives the whole key, line breaks included, without revealing it
        await keyField.locator(".bp4-button:has(.bp4-icon-clipboard)").click();
        await expect.poll(clip).toBe(KEY);
        await expect(window.getByText(/E2E TEST VALUE/)).toHaveCount(0);

        // Reveal shows it in lines, in a monospace font; Hide covers it again
        await keyField.getByRole("button", { name: "Reveal" }).click();
        const shown = window.getByTestId("note-value");
        await expect(shown).toBeVisible();
        expect(await shown.innerText()).toBe(KEY);
        expect(await shown.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
        await window.getByRole("button", { name: "Hide" }).click();
        await expect(window.getByTestId("note-value")).toHaveCount(0);
        await expect(window.getByText("●●●●●●●●")).toBeVisible();

        // Edit: the box holds the key with its line breaks, and a new key is kept
        await window.getByRole("button", { name: "Edit" }).click();
        await expect(keyBox).toHaveValue(KEY);
        await keyBox.fill(NEW_KEY);
        await window.getByRole("button", { name: "Save" }).click();
        await expect(window.getByRole("button", { name: "Edit" })).toBeVisible();
        await window.getByRole("button", { name: "Reveal" }).click();
        expect(await window.getByTestId("note-value").innerText()).toBe(NEW_KEY);
    });
});
