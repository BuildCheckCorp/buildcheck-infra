import { expect, test, type Page } from "@playwright/test";

/**
 * Captures the screenshots used in the documentation. Not part of the regular
 * run; enable with SCREENSHOTS=1:
 *
 *   docker compose --profile e2e run --rm -e SCREENSHOTS=1 e2e \
 *     sh -c "npm ci --no-audit --no-fund && npx playwright test screenshots --project=chromium"
 *
 * Files are written to e2e/screenshots/ (copy them to docs/screenshots/).
 */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture documentation screenshots");

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@buildcheck.example.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin12345";
const shot = (name: string) => ({ path: `screenshots/${name}.png`, fullPage: true });

/** Close notifications so they do not cover the page in the picture. */
async function dismissToasts(page: Page): Promise<void> {
  const toasts = page.getByTestId("toast");
  for (let i = await toasts.count(); i > 0; i--) {
    await toasts.first().getByRole("button").click().catch(() => undefined);
  }
  await expect(toasts).toHaveCount(0);
}

test.use({ viewport: { width: 1440, height: 900 } });

test("configurator: compatible build, price table, dark theme", async ({ page }) => {
  await page.goto("/b/demo-ok-am5-gaming");
  await page.getByTestId("copy-to-configurator").click();
  await expect(page.getByTestId("compat-status")).toHaveAttribute("data-compatible", "true");
  await expect(page.getByTestId("min-total")).toBeVisible();
  await dismissToasts(page);
  await page.screenshot(shot("configurator-compatible"));

  await page.getByTestId("theme-toggle").click();
  await page.waitForTimeout(300);
  await page.screenshot(shot("configurator-dark"));
});

test("configurator: build with conflicts and the part picker", async ({ page }) => {
  await page.goto("/b/demo-bad-platform-mix");
  await page.getByTestId("copy-to-configurator").click();
  await expect(page.getByTestId("compat-status")).toHaveAttribute("data-compatible", "false");
  await dismissToasts(page);
  await page.screenshot(shot("configurator-conflict"));

  await page.getByTestId("slot-motherboard-pick").click();
  await expect(page.getByTestId("picker")).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: "screenshots/picker-recommendations.png" });
});

test("catalogue and public build page", async ({ page }) => {
  await page.goto("/catalog?category=gpu");
  await expect(page.locator('[data-testid^="catalog-item-"]').first()).toBeVisible();
  await page.screenshot(shot("catalog"));

  await page.goto("/b/demo-bad-sff-overflow");
  await expect(page.getByTestId("shared-build-title")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot(shot("shared-build"));
});

test("admin panel", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("login-email").fill(ADMIN_EMAIL);
  await page.getByTestId("login-password").fill(ADMIN_PASSWORD);
  await page.getByTestId("login-submit").click();
  await page.getByTestId("nav-admin").click();
  await expect(page.getByTestId("admin-store-citilink")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot(shot("admin-prices"));
  await page.getByTestId("admin-tab-rules").click();
  await expect(page.getByTestId("admin-rules")).toBeVisible();
  await page.screenshot(shot("admin-rules"));
});
