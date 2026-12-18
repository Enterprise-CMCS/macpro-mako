import { expect, test } from "playwright/test";

import { getMetadataByFile } from "@/lib/metadata.handler";
import { DashboardPage } from "@/pages/dashboard.page";

let dashboardPage;

test.describe("dashboard smoke test - prod", { tag: ["@smprod"] }, () => {
  test.use({ storageState: "./playwright/.auth/eua-user.json" });

  test.beforeEach(async ({ page }) => {
    await page.goto("/dashboard");
    dashboardPage = new DashboardPage(page);
  });

  test.describe("UI validations", () => {
    test("nav banner updated", async () => {
      await expect(dashboardPage.homeLink).toBeVisible();
      await expect(dashboardPage.homeLink).toHaveText("Home");
      await expect(dashboardPage.homeLink).not.toHaveClass("underline");

      await expect(dashboardPage.dashboardLink).toBeVisible();
      await expect(dashboardPage.dashboardLink).toHaveText("Dashboard");
      await expect(dashboardPage.dashboardLink).toHaveClass(/underline/);

      await expect(dashboardPage.faqLink).toBeVisible();
      await expect(dashboardPage.faqLink).toHaveText("View FAQs");
      await expect(dashboardPage.faqLink).not.toHaveClass("underline");
    });

    test("page header", async ({ page }) => {
      await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Dashboard" })).toHaveText("Dashboard");

      await expect(dashboardPage.submissionBtn).not.toBeVisible();
    });

    test("SPA and Waiver tabs", async ({ page }) => {
      await expect(page.getByRole("tab", { name: "SPAs" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "SPAs" })).toHaveText("SPAs");

      await expect(page.getByRole("tab", { name: "Waivers" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Waivers" })).toHaveText("Waivers");
    });

    test("search field", async ({ page }) => {
      await expect(page.getByTestId("filtering").locator("p")).toBeVisible();
      await expect(page.getByTestId("filtering").locator("p")).toHaveText(
        "Search by Package ID, CPOC Name, or Submitter Name",
      );

      await expect(page.locator("#searchInput")).toBeVisible();
    });

    test("columns button", async ({ page }) => {
      await expect(page.getByRole("button", { name: /Columns/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /Columns/ })).toHaveText("Columns (4 hidden)");
    });

    test("filters buttons", async ({ page }) => {
      await expect(page.getByRole("button", { name: /Filters/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /Filters/ })).toHaveText("Filters");
    });

    test("export button", async ({ page }) => {
      await expect(page.getByRole("button", { name: /Export/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /Export/ })).toHaveText("Export");
    });

    test.describe("dashboard table", () => {
      test.describe("spas", () => {
        test("column headers", async ({ page }) => {
          const header = await page.locator("th");
          const count = await header.count();

          const headerValues = [
            "Actions",
            "Package ID",
            "State",
            "Authority",
            "Status",
            "Initial Submission",
            "Latest Package Activity",
            "Formal RAI Response",
            "Submitted By",
          ];

          for (let i = 0; i < count; i++) {
            await expect(await header.nth(i)).toBeVisible();
            await expect(await header.nth(i).textContent()).toEqual(headerValues[i]);
          }
        });

        test("table data", async ({ page }) => {
          await expect(page.locator("tbody")).toBeVisible();
        });

        test("table footer", async ({ page }) => {
          await expect(page.getByTestId("pagination")).toBeVisible();
        });
      });

      test.describe("waivers", () => {
        test.beforeEach(async ({ page }) => {
          await page.getByRole("tab", { name: "Waivers" }).click();
        });

        test("column headers", async ({ page }) => {
          const header = await page.locator("th");
          const count = await header.count();

          const headerValues = [
            "Actions",
            "SPA ID",
            "State",
            "Authority",
            "Status",
            "Initial Submission",
            "Latest Package Activity",
            "Formal RAI Response",
            "Submitted By",
          ];

          for (let i = 0; i < count; i++) {
            await expect(await header.nth(i)).toBeVisible();
            await expect(await header.nth(i).textContent()).toEqual(headerValues[i]);
          }
        });

        test("table data", async ({ page }) => {
          await expect(page.locator("tbody")).toBeVisible();
        });

        test("table footer", async ({ page }) => {
          await expect(page.getByTestId("pagination")).toBeVisible();
        });
      });
    });
  });

  test.describe("Interactions", () => {
    test("Download Exports", async ({ page }, testInfo) => {
      const meta = getMetadataByFile(testInfo.file!);

      if (meta) {
        testInfo.annotations.push({ type: "test:id", description: meta.id });
        testInfo.annotations.push({ type: "test:title", description: meta.title });
        testInfo.attach("metadata", {
          body: JSON.stringify(meta, null, 2),
          contentType: "application/json",
        });
      }

      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const dd = String(today.getDate()).padStart(2, "0");
      const expectedFilename = `spas-export-${mm}_${dd}_${yyyy}.csv`;

      await dashboardPage.validateDownload(page, {
        triggerSelector: "export-csv-btn",
        expectedFilename: expectedFilename,
      });
    });
  });
});
