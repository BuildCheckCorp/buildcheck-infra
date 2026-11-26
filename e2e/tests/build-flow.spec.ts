import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Main user journey:
 * register -> assemble a build with a conflict -> fix it -> save -> open the public link
 * as an anonymous visitor.
 *
 * Runs against the real stack (nginx + backend + PostgreSQL with the demo catalogue).
 */

interface Component {
  id: number;
  title: string;
  specs: Record<string, unknown>;
}

async function findComponent(request: APIRequestContext, query: string): Promise<Component> {
  const response = await request.get(`/api/components?${query}&in_stock=true&sort=price_asc&page_size=1`);
  expect(response.ok(), `GET /api/components?${query}`).toBeTruthy();
  const body = (await response.json()) as { items: Component[] };
  expect(body.items.length, `demo catalogue has a component for "${query}"`).toBeGreaterThan(0);
  return body.items[0];
}

async function pick(page: Page, category: string, componentId: number): Promise<void> {
  await page.getByTestId(`slot-${category}-pick`).click();
  const picker = page.getByTestId("picker");
  await expect(picker).toBeVisible();
  await picker.getByTestId(`picker-item-${componentId}`).click();
  await expect(picker).toBeHidden();
  await expect(page.getByTestId(`slot-line-${componentId}`)).toBeVisible();
}

test("register, build with a conflict, fix it, save and open the public link", async ({ page, request, browser }) => {
  const cpu = await findComponent(request, "category=cpu&spec=socket:AM5");
  const wrongBoard = await findComponent(request, "category=motherboard&spec=socket:AM4");
  const rightBoard = await findComponent(request, "category=motherboard&spec=socket:AM5");
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const buildName = `Сборка e2e ${Date.now()}`;

  await test.step("registration requires consent and logs the user in", async () => {
    await page.goto("/register");
    await page.getByTestId("register-email").fill(email);
    await page.getByTestId("register-password").fill("e2e-password-123");
    await page.getByTestId("register-submit").click();
    await expect(page.getByTestId("register-consent-error")).toBeVisible();
    await expect(page.getByTestId("user-menu")).toHaveCount(0);

    await page.getByTestId("register-consent").check();
    await page.getByTestId("register-submit").click();
    await expect(page.getByTestId("user-menu")).toContainText(email);
  });

  await test.step("a mismatching motherboard is reported and both parts are marked", async () => {
    await page.goto("/");
    await pick(page, "cpu", cpu.id);
    await pick(page, "motherboard", wrongBoard.id);

    const status = page.getByTestId("compat-status");
    await expect(status).toHaveAttribute("data-compatible", "false");
    const issue = page.getByTestId("issue-cpu_mb_socket");
    await expect(issue).toBeVisible();
    await expect(issue).toContainText("AM4");
    await expect(page.getByTestId(`part-mark-${cpu.id}`)).toHaveAttribute("data-severity", "error");
    await expect(page.getByTestId(`part-mark-${wrongBoard.id}`)).toHaveAttribute("data-severity", "error");
    await expect(page.getByTestId("slot-motherboard")).toHaveAttribute("data-status", "error");
  });

  await test.step("replacing the motherboard removes the conflict", async () => {
    await pick(page, "motherboard", rightBoard.id);
    await expect(page.getByTestId(`slot-line-${wrongBoard.id}`)).toHaveCount(0);
    await expect(page.getByTestId("compat-status")).toHaveAttribute("data-compatible", "true");
    await expect(page.getByTestId("issue-cpu_mb_socket")).toHaveCount(0);
    // no part carries an error mark any more (warning marks, e.g. "no cooler yet", may remain)
    await expect(page.locator('[data-testid^="part-mark-"][data-severity="error"]')).toHaveCount(0);
  });

  await test.step("prices from three stores and the minimum total are shown", async () => {
    const table = page.getByTestId("price-table");
    await expect(table).toBeVisible();
    await expect(page.getByTestId(`price-row-${cpu.id}`)).toBeVisible();
    await expect(page.getByTestId(`price-row-${rightBoard.id}`)).toBeVisible();
    // exactly one best price per part
    await expect(table.locator('[data-testid^="price-cell-"][data-best="true"]')).toHaveCount(2);
    await expect(page.getByTestId("min-total")).toContainText("₽");
  });

  let sharePath = "";
  await test.step("the build is saved and gets a public link", async () => {
    await page.getByTestId("build-name-input").fill(buildName);
    await page.getByTestId("save-build").click();
    const link = page.getByTestId("share-link");
    await expect(link).toBeVisible();
    const url = new URL(await link.inputValue());
    sharePath = url.pathname;
    expect(sharePath).toMatch(/^\/b\/[\w-]{10,}$/);
    await expect(page.getByTestId("build-state")).toHaveAttribute("data-dirty", "false");

    await page.getByTestId("nav-builds").click();
    await expect(page.locator('[data-testid^="build-row-"]')).toHaveCount(1);
    await expect(page.locator('[data-testid^="build-row-"]')).toContainText(buildName);
  });

  await test.step("an anonymous visitor opens the public link", async () => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "ru-RU" });
    const visitor = await context.newPage();
    await visitor.goto(sharePath);
    await expect(visitor.getByTestId("shared-build-title")).toHaveText(buildName);
    await expect(visitor.getByTestId("user-menu")).toHaveCount(0);
    await expect(visitor.getByTestId("compat-status")).toHaveAttribute("data-compatible", "true");
    await expect(visitor.getByText(cpu.title).first()).toBeVisible();
    await expect(visitor.getByText(rightBoard.title).first()).toBeVisible();
    await expect(visitor.getByTestId("min-total")).toContainText("₽");
    // read-only: nothing to save or remove here
    await expect(visitor.getByTestId("save-build")).toHaveCount(0);
    await context.close();
  });
});

test("a reference build with errors is shown with its conflicts on the public page", async ({ page }) => {
  await page.goto("/b/demo-bad-sff-overflow");
  await expect(page.getByTestId("shared-build-title")).toBeVisible();
  await expect(page.getByTestId("compat-status")).toHaveAttribute("data-compatible", "false");
  for (const code of ["mb_case_form_factor", "gpu_case_length", "cooler_case_height", "psu_case_form_factor"]) {
    await expect(page.getByTestId(`issue-${code}`)).toBeVisible();
  }
});

test("an unknown public link shows a clear message, not a broken page", async ({ page }) => {
  await page.goto("/b/no-such-token-000000");
  await expect(page.getByText(/не найдена|закрыт/i).first()).toBeVisible();
});

test("security headers are sent for pages, assets and the API", async ({ request }) => {
  const index = await request.get("/");
  const html = await index.text();
  const asset = html.match(/\/assets\/[^"']+\.js/)?.[0];
  expect(asset, "index.html references a script bundle").toBeTruthy();
  for (const path of ["/", "/b/some-token", asset!, "/api/health"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["strict-transport-security"], path).toContain("max-age=");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
  }
  expect((await request.get("/")).headers()["cache-control"]).toBe("no-cache");
  expect((await request.get(asset!)).headers()["cache-control"]).toContain("immutable");
});

test("the interface is in Russian and the catalogue filters work", async ({ page, request }) => {
  await page.goto("/catalog");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.getByTestId("catalog-category-gpu").click();
  const all = (await (await request.get("/api/components?category=gpu&page_size=1")).json()) as { total: number };
  await expect(page.getByTestId("catalog-total")).toContainText(String(all.total));
  await page.getByTestId("catalog-search").fill("zzz-нет-такого-товара");
  await expect(page.locator('[data-testid^="catalog-item-"]')).toHaveCount(0);
});
