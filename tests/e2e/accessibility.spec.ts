import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./support/helpers";

const PUBLIC_SCREENS = ["/", "/artisans", "/sign-in", "/sign-up"] as const;

test("public screens pass axe in light, dark, and 320px phone viewports with no overflow", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const modes = [
    { label: "light desktop", colorScheme: "light" as const, width: 1280, height: 800 },
    { label: "dark desktop", colorScheme: "dark" as const, width: 1280, height: 800 },
    { label: "light 320px phone", colorScheme: "light" as const, width: 320, height: 700 },
  ];

  for (const mode of modes) {
    await page.emulateMedia({ colorScheme: mode.colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: mode.width, height: mode.height });
    for (const screen of PUBLIC_SCREENS) {
      await page.goto(screen);
      await page.waitForLoadState("load");
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, `axe violations on ${screen} (${mode.label})`).toEqual([]);
      if (mode.width === 320) {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `horizontal overflow on ${screen} (320px)`).toBeLessThanOrEqual(1);
      }
    }
  }
});

test("unauthenticated visitors are redirected away from protected admin and account pages", async ({
  page,
}) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/sign-in/);

  await page.goto("/jobs");
  await expect(page).toHaveURL(/\/sign-in/);
});
