import { expect, test, type Page } from "@playwright/test";

/**
 * Keyboard-only walkthrough: every action below is done with Tab, Shift+Tab,
 * Enter, Space, arrows and Esc — no mouse clicks. Checks that focus is always
 * visible, never lost to <body> after an action, and that dialogs trap focus
 * and give it back to their opener.
 */

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@buildcheck.example.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin12345";

/** Press Tab (or Shift+Tab) until the element matching `selector` has focus. */
async function tabTo(page: Page, selector: string, { back = false, max = 150 } = {}): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  throw new Error(`"${selector}" was not reached with ${back ? "Shift+Tab" : "Tab"} in ${max} presses`);
}

const byTestId = (id: string) => `[data-testid="${id}"]`;

/** Description of the focused element, or "body" when focus is lost. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) return "body";
    return el.dataset.testid ?? el.getAttribute("aria-label") ?? el.tagName.toLowerCase();
  });
}

async function expectFocusKept(page: Page, what: string): Promise<void> {
  await expect.poll(() => focused(page), { message: `focus after ${what}` }).not.toBe("body");
}

/** Every Tab stop on the page shows a focus indicator and has an accessible name. */
async function auditTabStops(page: Page, max = 60): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const problems: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const ringVisible = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none";
      const labelled = el.getAttribute("aria-labelledby");
      const name = (
        el.getAttribute("aria-label") ||
        (labelled ? document.getElementById(labelled)?.textContent : "") ||
        (el as HTMLInputElement).labels?.[0]?.textContent ||
        el.textContent ||
        el.getAttribute("title") ||
        ""
      ).trim();
      const r = el.getBoundingClientRect();
      return {
        id: el.dataset.testid ?? el.outerHTML.slice(0, 70),
        ringVisible,
        named: name.length > 0,
        onScreen: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight,
      };
    });
    if (!stop) break;
    if (!stop.ringVisible) problems.push(`no focus ring: ${stop.id}`);
    if (!stop.named) problems.push(`no accessible name: ${stop.id}`);
    if (!stop.onScreen) problems.push(`focused but off screen: ${stop.id}`);
  }
  expect(problems, `Tab stops on ${page.url()}`).toEqual([]);
}

test("skip link and focus indicators on the public screens", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("slot-cpu-pick").waitFor();
  await page.keyboard.press("Tab");
  const skip = page.locator(".skip-link");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
  await page.keyboard.press("Tab");
  // the first stop inside the page content is the build name
  await expect(page.getByTestId("build-name-input")).toBeFocused();

  for (const [path, ready] of [
    ["/", "slot-cpu-pick"],
    ["/catalog", "catalog-total"],
    ["/b/demo-bad-sff-overflow", "shared-build-title"],
    ["/login", "login-email"],
    ["/register", "register-email"],
  ] as const) {
    await page.goto(path);
    await page.getByTestId(ready).first().waitFor();
    await auditTabStops(page);
  }
});

test("configurator: pick, replace and remove parts with the keyboard only", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("slot-cpu-pick").waitFor();

  // open the CPU picker with Enter: focus lands in the search box
  await tabTo(page, byTestId("slot-cpu-pick"));
  await page.keyboard.press("Enter");
  const picker = page.getByTestId("picker");
  await expect(picker).toBeVisible();
  await expect(page.getByTestId("picker-search")).toBeFocused();

  // Esc closes it and gives focus back to the opener
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(page.getByTestId("slot-cpu-pick")).toBeFocused();

  // focus stays inside the open picker (Tab wraps around, Shift+Tab too)
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("picker-search")).toBeFocused();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="picker"]'))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="picker"]'))).toBe(true);

  // type a query, reach the first result with Tab and choose it with Enter
  await tabTo(page, byTestId("picker-search"));
  await page.keyboard.type("7600");
  await expect(picker.locator('[data-testid^="picker-item-"]').first()).toContainText("7600");
  await tabTo(page, '[data-testid^="picker-item-"]');
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator('[data-testid^="slot-line-"]')).toHaveCount(1);
  await expectFocusKept(page, "choosing a part");

  // the board: picked with Space this time
  await tabTo(page, byTestId("slot-motherboard-pick"));
  await page.keyboard.press(" ");
  await expect(picker).toBeVisible();
  await tabTo(page, '[data-testid^="picker-item-"][data-compatible="true"]');
  await page.keyboard.press(" ");
  await expect(picker).toBeHidden();
  await expect(page.locator('[data-testid^="slot-line-"]')).toHaveCount(2);
  await expectFocusKept(page, "choosing a board");
  await expect(page.getByTestId("compat-status")).toBeVisible();

  // remove the CPU with the keyboard: focus must not fall to <body>
  await tabTo(page, byTestId("slot-cpu-remove"), { back: true });
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid^="slot-line-"]')).toHaveCount(1);
  await expectFocusKept(page, "removing a part");
});

test("login, account menu and logout with the keyboard only", async ({ page }) => {
  await page.goto("/login");
  await tabTo(page, byTestId("login-email"));
  await page.keyboard.type(ADMIN_EMAIL);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("login-password")).toBeFocused();
  await page.keyboard.type(ADMIN_PASSWORD);
  await page.keyboard.press("Enter");
  const menuButton = page.getByTestId("user-menu");
  await expect(menuButton).toContainText(ADMIN_EMAIL);
  await expectFocusKept(page, "logging in");

  // open the account menu with Enter; arrows move between items; Esc closes it
  await tabTo(page, byTestId("user-menu"), { back: true });
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("logout")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();

  // ArrowDown on the button opens the menu too; leaving it with Tab closes it
  await page.keyboard.press("ArrowDown");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();

  // admin tabs and a rule switch
  await page.goto("/admin");
  await page.getByTestId("admin-store-citilink").waitFor();
  // tab list: only the active tab is a Tab stop, arrows move between tabs
  await tabTo(page, byTestId("admin-tab-prices"));
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("admin-tab-rules")).toBeFocused();
  await expect(page.getByTestId("admin-rules")).toBeVisible();
  await expect(page.getByTestId("admin-tab-rules")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("admin-tab-prices")).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByTestId("admin-tab-rules")).toBeFocused();
  // arrows wrap around: right from the last tab is the first one, left from the first is the last
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("admin-tab-prices")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("admin-tab-rules")).toBeFocused();
  await expect(page.getByTestId("admin-rules")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator('[role="tab"]:focus')).toHaveCount(0);
  await auditTabStops(page, 40);

  // logout from the menu with Enter
  await page.goto("/");
  await page.getByTestId("slot-cpu-pick").waitFor();
  await tabTo(page, byTestId("user-menu"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("logout")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("nav-login")).toBeVisible();
  await expectFocusKept(page, "logging out");
});

test("catalogue: open a product card and add it to the build with the keyboard", async ({ page }) => {
  await page.goto("/catalog?category=cpu");
  await page.locator('[data-testid^="catalog-item-"]').first().waitFor();
  await auditTabStops(page, 40);

  await tabTo(page, ".cat-row-title");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".cat-row-title").first()).toBeFocused();

  await tabTo(page, '[data-testid^="add-to-build-"]');
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("nav-configurator")).toContainText("1");
  await expectFocusKept(page, "adding to the build");
});
