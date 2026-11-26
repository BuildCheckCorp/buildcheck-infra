import { expect, test } from "@playwright/test";

/**
 * Non-functional requirements, measured on the running stack:
 *   - the configurator loads in <= 4 s;
 *   - a compatibility check takes <= 1 s.
 * The measured values are printed (they are copied into REPORT.md).
 */

const LOAD_LIMIT_MS = 4000;
const CHECK_LIMIT_MS = 1000;

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))];
}

test("configurator loads within 4 seconds (cold cache)", async ({ browser, browserName }) => {
  const samples: number[] = [];
  for (let i = 0; i < 5; i++) {
    // a fresh context every time = empty HTTP cache and storage
    const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "ru-RU" });
    const page = await context.newPage();
    const started = Date.now();
    await page.goto("/");
    await expect(page.getByTestId("slot-cpu")).toBeVisible();
    await expect(page.getByTestId("slot-storage")).toBeVisible();
    samples.push(Date.now() - started);
    await context.close();
  }
  samples.sort((a, b) => a - b);
  console.log(`[perf] ${browserName} configurator load, ms: min=${samples[0]} median=${samples[2]} max=${samples[4]}`);
  // the median of five cold loads is the stable figure; the worst one gets some slack
  expect(samples[2]).toBeLessThanOrEqual(LOAD_LIMIT_MS);
  expect(samples[4]).toBeLessThanOrEqual(LOAD_LIMIT_MS * 1.5);
});

test("compatibility check of a full build answers within 1 second", async ({ request, browserName }) => {
  const shared = await request.get("/api/shared/demo-ok-am5-gaming");
  expect(shared.ok()).toBeTruthy();
  const build = (await shared.json()) as { items: { component: { id: number }; qty: number }[] };
  const items = build.items.map((i) => ({ component_id: i.component.id, qty: i.qty }));
  expect(items.length).toBeGreaterThanOrEqual(7);

  const timings: Record<string, number[]> = { "/api/compat/check": [], "/api/configurator/evaluate": [] };
  for (const path of Object.keys(timings)) {
    await request.post(path, { data: { items } }); // warm-up
    for (let i = 0; i < 30; i++) {
      const started = performance.now();
      const response = await request.post(path, { data: { items } });
      timings[path].push(performance.now() - started);
      expect(response.ok()).toBeTruthy();
    }
    const sorted = timings[path].sort((a, b) => a - b);
    console.log(
      `[perf] ${browserName} ${path} (${items.length} parts), ms: ` +
        `median=${percentile(sorted, 50).toFixed(0)} p95=${percentile(sorted, 95).toFixed(0)} max=${sorted[sorted.length - 1].toFixed(0)}`,
    );
    // p95, not the maximum: one GC pause or scheduler hiccup must not fail the build
    expect(percentile(sorted, 95)).toBeLessThanOrEqual(CHECK_LIMIT_MS);
  }
});

test("the check result appears in the UI within 1 second after a change", async ({ page, request, browserName }) => {
  const cpu = ((await (await request.get("/api/components?category=cpu&spec=socket:AM5&page_size=1")).json()) as {
    items: { id: number }[];
  }).items[0];
  await page.goto("/");
  await page.getByTestId("slot-cpu-pick").click();
  await expect(page.getByTestId(`picker-item-${cpu.id}`)).toBeVisible();
  const started = Date.now();
  await page.getByTestId(`picker-item-${cpu.id}`).click();
  // the banner exists for an empty build too: wait for an actual verdict
  await expect(page.getByTestId("compat-status")).toHaveAttribute("data-compatible", /true|false/);
  const elapsed = Date.now() - started;
  console.log(`[perf] ${browserName} click -> compatibility status shown, ms: ${elapsed}`);
  expect(elapsed).toBeLessThanOrEqual(CHECK_LIMIT_MS);
});
