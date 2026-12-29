import { expect, test } from "@playwright/test";

test.describe("SLCR DSS Core Smoke Flows", () => {
  test("homepage renders single Ganga Pillars dropdown and footer links", async ({ page }) => {
    await page.goto("/homepage");
    await expect(page.getByText("Ganga Pillars")).toBeVisible();
    await expect(page.locator("footer").getByRole("link", { name: /database/i })).toBeVisible();
    await expect(page.locator("footer").getByRole("link", { name: /split/i })).toBeVisible();
  });

  test("unauthenticated user visiting /admin/datasets redirects to /admin/login", async ({ page }) => {
    await page.goto("/admin/datasets");
    await expect(page).toHaveURL(/\/admin\/login/);
    await expect(page.getByRole("button", { name: /back/i })).toBeVisible();
  });

  test("database explorer and holistic module expose Back navigation", async ({ page }) => {
    await page.goto("/database");
    await expect(page.getByRole("button", { name: /back/i })).toBeVisible();

    await page.goto("/holistic");
    await expect(page.getByRole("button", { name: /back/i })).toBeVisible();
  });
});
