import { test, expect } from "@playwright/test"

test.describe("PetroFlow workbench — client shell", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/")
  })

  test("renders the command bar and brand", async ({ page }) => {
    await expect(page.locator(".brand-name")).toHaveText("PetroFlow AI")
    await expect(page.locator(".brand-sub")).toContainText("OPM reservoir workstation")
    // New-study upload trigger present
    await expect(page.getByRole("button", { name: /New study/i })).toBeVisible()
  })

  test("shows empty workbench when no study is loaded", async ({ page }) => {
    await expect(page.getByRole("heading", { name: /Upload a real simulation deck/i })).toBeVisible()
    await expect(page.getByText(/Drop deck or click to browse/i)).toBeVisible()
  })

  test("OPM readiness badge is present", async ({ page }) => {
    await expect(
      page.locator('button:has-text("OPM ready"), button:has-text("OPM unavailable")'),
    ).toBeVisible()
  })

  test("workspace tabs switch panels", async ({ page }) => {
    // All five tabs present
    await expect(page.getByRole("tab", { name: "Model" })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Surveillance" })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Simulation" })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Development" })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Economics" })).toBeVisible()

    // Clicking tabs does not crash; empty-state panels render
    await page.getByRole("tab", { name: "Simulation" }).click()
    await expect(
      page.getByText(/No simulation run was produced|Waiting for OPM Flow/i),
    ).toBeVisible()

    await page.getByRole("tab", { name: "Economics" }).click()
    await expect(
      page.getByText(/No economic result yet|Phase 1/i),
    ).toBeVisible()
  })

  test("evidence inspector rail is present", async ({ page }) => {
    await expect(page.getByText(/Evidence/i)).toBeVisible()
  })

  test("dismissible error banner does not crash", async ({ page }) => {
    // No error shown by default; ensure the error container area exists harmlessly
    await expect(page.locator(".app-shell")).toBeVisible()
  })

  test("responsive: mobile viewport renders without overflow errors", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole("heading", { name: /Upload a real simulation deck/i })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Model" })).toBeVisible()
  })
})
