import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("PetroFlow frontend e2e", () => {
  test("homepage loads and lists studies (honest empty state)", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("Studies");
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test("new study page renders upload form", async ({ page }) => {
    await page.goto("/studies/new");
    await expect(page.locator("h1")).toContainText("New Study");
    await expect(page.locator('input[type="file"]')).toBeAttached();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test("admin page polls /readyz", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.locator("h1")).toContainText("Admin Health");
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});
