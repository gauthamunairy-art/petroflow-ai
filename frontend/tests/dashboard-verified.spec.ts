/**
 * PetroFlow AI — Frontend verification test.
 *
 * Covers the task's step-5 acceptance criteria:
 *   - viewport 1440x900
 *   - body background is NOT white (rgb(255,255,255))
 *   - body fontFamily is NOT "Times New Roman"
 *   - uploads spe1_complete.zip (backend/) — opens the DropZoneAudit dialog
 *     (View 3) first since the intake is now a Dialog.
 *   - waits for study status COMPLETED (AgentTimeline status pill)
 *   - WebGL <canvas> has non-zero width/height
 *   - ECharts <canvas> elements exist
 *   - zero console errors and zero page errors during the flow
 *   - saves screenshot to frontend/tests/dashboard-verified.png
 *
 * Prerequisites: backend on :8000, frontend dev server on :3000.
 *
 * Uses expect.soft throughout so every criterion is evaluated and reported,
 * rather than stopping at the first failure.
 */
import path from "path";
import { test, expect } from "@playwright/test";

const SPE1_COMPLETE_ZIP = path.resolve(
  __dirname,
  "..",
  "..",
  "backend",
  "spe1_complete.zip",
);

const SCREENSHOT = path.resolve(__dirname, "dashboard-verified.png");

test("dashboard verification — load demo field, reach COMPLETED, render WebGL + ECharts, zero errors", async ({
  page,
}) => {
  test.setTimeout(180000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  // Filter benign Three.js / dev noise (also filtered by e2e.spec.ts).
  function filterAppErrors(errors: string[]): string[] {
    return errors.filter(
      (e) =>
        !e.includes("Next.js") &&
        !e.includes("react-devtools") &&
        !e.includes("HMR") &&
        !e.includes("webpack") &&
        !e.includes("favicon") &&
        !e.includes("Canvas has an existing context of a different type"),
    );
  }

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // 1. Viewport 1440x900
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/");

  // 2. Body background is NOT white
  const bgColor = await page.evaluate(
    () => getComputedStyle(document.body).backgroundColor,
  );
  await expect.soft(bgColor).not.toBe("rgb(255, 255, 255)");

  // 3. Body fontFamily is NOT "Times New Roman"
  const fontFamily = await page.evaluate(
    () => getComputedStyle(document.body).fontFamily,
  );
  await expect.soft(fontFamily.toLowerCase()).not.toContain("times new roman");

  // 4. Open the DropZoneAudit dialog (View 3), then upload spe1_complete.zip.
  await page.getByRole('button', { name: '+ New Study' }).click();
  await expect(page.getByText(/Field Data Intake/)).toBeVisible({
    timeout: 10000,
  });

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.waitFor({ state: "attached", timeout: 10000 });
  await fileInput.setInputFiles(SPE1_COMPLETE_ZIP);

  // 5. Wait for study status COMPLETED (AgentTimeline status pill shows it).
  await expect.soft(page.getByText(/completed/i)).toBeVisible({
    timeout: 180000,
  });

  // 6. WebGL <canvas> has non-zero width/height (Three.js Reservoir3DView).
  const webglCanvas = page.locator("canvas").first();
  await expect.soft(async () => {
    const box = await webglCanvas.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 0).toBeGreaterThan(0);
  }).toPass({ timeout: 30000 });

  const hasWebGL = await webglCanvas.evaluate((el: HTMLCanvasElement) => {
    const gl = el.getContext("webgl") || el.getContext("webgl2");
    return !!gl;
  });
  await expect.soft(hasWebGL).toBe(true);

  // 7. ECharts <canvas> elements exist (renderer: "canvas").
  const canvasCount = await page.locator("canvas").count();
  await expect.soft(canvasCount).toBeGreaterThanOrEqual(2);

  // 8. Zero console errors and zero page errors during the flow.
  await expect.soft(filterAppErrors([...consoleErrors])).toHaveLength(0);
  await expect.soft(filterAppErrors([...pageErrors])).toHaveLength(0);

  // 9. Screenshot.
  await page.screenshot({ path: SCREENSHOT, fullPage: true });
});
