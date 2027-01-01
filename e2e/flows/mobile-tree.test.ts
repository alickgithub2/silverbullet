import type { Page } from "@playwright/test";
import { expect, gotoSilverBulletPage, test } from "../fixtures/core.ts";

// Opening a page from the space tree drawer on a phone must not leave the
// tree's filter input focused: on a touch device that raises the on-screen
// keyboard over the page that was just opened.

/** Every element that took focus since `watchFocus`, as `tag.class`. */
async function focusLog(page: Page): Promise<string[]> {
  return await page.evaluate(() => (globalThis as any).__focusLog ?? []);
}

async function watchFocus(page: Page) {
  await page.evaluate(() => {
    const log: string[] = [];
    (globalThis as any).__focusLog = log;
    document.addEventListener(
      "focusin",
      (e) => {
        const el = e.target as HTMLElement;
        log.push(`${el.tagName.toLowerCase()}.${el.className}`);
      },
      true,
    );
  });
}

test.describe("space tree drawer on mobile", () => {
  // Firefox can't emulate a phone (`isMobile`): the context itself fails
  test.skip(
    ({ browserName }) => browserName === "firefox",
    "no mobile emulation",
  );
  test.use({
    viewport: { width: 393, height: 851 },
    hasTouch: true,
    isMobile: true,
    spaceFiles: {
      "index.md": "# Home\n\nWelcome",
      "Alpha.md": "# Alpha",
      "Projects/Beta.md": "# Beta",
      "Library/Config.md":
        '```space-lua\n-- boot: true\nconfig.set("view.defaults", {["std.spaceTree"] = {dock = "lhs", open = true}})\n```\n',
    },
  });

  async function openTreeDrawer(page: Page) {
    const button = page.locator(".sb-mobile-dock-left");
    await expect(button).toBeVisible({ timeout: 20_000 });
    await button.tap();
    const tree = page.locator(".sb-nav-root-lhs");
    await expect(tree.locator("[data-path='Projects']")).toBeVisible({
      timeout: 20_000,
    });
    return tree;
  }

  test("tapping a page opens it without focusing the tree's filter", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "index");
    await watchFocus(page);
    const tree = await openTreeDrawer(page);
    const row = tree.locator("[data-path='Alpha']");
    await expect(row).toBeVisible();
    const beforeTap = (await focusLog(page)).length;
    await row.tap();

    await expect(page.locator("#sb-current-page")).toContainText("Alpha", {
      timeout: 10_000,
    });
    // Let any late focus hand-off settle before looking.
    await page.waitForTimeout(1_000);
    const log = await focusLog(page);
    expect(
      log.slice(beforeTap).filter((f) => f.includes("sb-nav-input")),
    ).toEqual([]);
    const active = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.className ?? "",
    );
    expect(active).not.toContain("sb-nav-input");
  });

  test("expanding a folder and opening a page in it never focuses the filter", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "index");
    const tree = await openTreeDrawer(page);
    await watchFocus(page);
    await tree.locator("[data-path='Projects'] .sb-nav-chevron").tap();
    const row = tree.locator("[data-path='Projects/Beta']");
    await expect(row).toBeVisible();
    // The expand tap alone must not raise the keyboard over the tree.
    expect(await focusLog(page)).toEqual([]);
    await row.tap();
    await expect(page.locator("#sb-current-page")).toContainText("Beta", {
      timeout: 10_000,
    });
    await page.waitForTimeout(1_000);
    const log = await focusLog(page);
    expect(log.filter((f) => f.includes("sb-nav-input"))).toEqual([]);
  });
});
