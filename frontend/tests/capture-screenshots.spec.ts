import path from "path";
import { test, expect } from "@playwright/test";

const SPE1_COMPLETE_ZIP = path.resolve(
  __dirname,
  "..",
  "..",
  "backend",
  "spe1_complete.zip",
);

test("capture verified workstation + physics tab screenshots", async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/");

  // Open intake dialog + upload complete deck
  await page.getByRole("button", { name: "+ New Study" }).click();
  await expect(page.getByText(/Field Data Intake/)).toBeVisible({ timeout: 10000 });
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.waitFor({ state: "attached", timeout: 10000 });
  await fileInput.setInputFiles(SPE1_COMPLETE_ZIP);

  // Wait for COMPLETED so Reservoir3DView has a studyId (renders WebGL).
  await expect(page.getByText(/completed/i)).toBeVisible({ timeout: 180000 });

  // Close the intake dialog so the workstation/deck are fully visible.
  const closeBtn = page.getByRole("button", { name: /close/i });
  if ((await closeBtn.count()) > 0) await closeBtn.first().click();

  // ---- View 1: Main 3D Reservoir Simulation Workstation ----
  await expect(page.getByText(/Reservoir HUD/)).toBeVisible({ timeout: 20000 });
  await page.screenshot({
    path: path.resolve(__dirname, "verified-workstation.png"),
    fullPage: true,
  });

  // ---- View 2: Subsurface Physics & Well Engineering Tab ----
  await page.getByRole("button", { name: "Physics", exact: true }).click();
  await expect(page.getByText(/Buckley-Leverett/)).toBeVisible({ timeout: 15000 });
  await page.screenshot({
    path: path.resolve(__dirname, "verified-physics-tab.png"),
    fullPage: true,
  });
});
