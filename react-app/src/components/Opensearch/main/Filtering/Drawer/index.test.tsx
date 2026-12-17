import { screen, waitFor, waitForElementToBeRemoved, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { opensearch } from "shared-types";
import { describe, expect, it, vi } from "vitest";

import { sendGAEvent } from "@/utils/ReactGA/SendGAEvent";
import { getDashboardQueryString, renderFilterDrawer } from "@/utils/test-helpers";

import { triggerGAEvent } from "./hooks";
import { OsFilterDrawer } from "./index";

const setup = (
  filters: opensearch.Filterable<opensearch.main.Field>[],
  tab: "spas" | "waivers",
) => {
  const user = userEvent.setup();
  const rendered = renderFilterDrawer(
    <OsFilterDrawer />,
    getDashboardQueryString({ filters, tab }),
  );
  return {
    user,
    ...rendered,
  };
};

describe("OsFilterDrawer", () => {
  describe("SPA Filters", () => {
    it("should display the drawer closed initially", () => {
      setup([], "spas");
      expect(
        screen.getByRole("button", { name: "Open filter panel" }).getAttribute("data-state"),
      ).toEqual("closed");
    });
    it("should handle clicking the Filter button and opening the drawer", async () => {
      const { user } = setup([], "spas");
      await user.click(screen.getByRole("button", { name: "Open filter panel" }));
      expect(screen.getByRole("heading", { name: "Filter by", level: 4 })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Close" })).toBeInTheDocument();

      [
        "State",
        "Authority",
        "Request Type",
        "Status",
        "RAI Withdraw Enabled",
        "Initial Submission",
        "Final Disposition",
        "Latest Package Activity",
        "Formal RAI Response",
        "CPOC Name",
      ].forEach((label) => {
        const button = screen.queryByRole("button", { name: label });
        expect(button).toBeInTheDocument();
        expect(button.getAttribute("data-state")).toEqual("closed");
      });
    });
    it("opens the Request Type filter", async () => {
      const { user } = setup([], "spas");
      await user.click(screen.getByRole("button", { name: "Open filter panel" }));
      await user.click(screen.getByRole("button", { name: "Request Type" }));
      expect(
        screen.getByRole("button", { name: "Select all Request Type options" }),
      ).toBeInTheDocument();
    });
    it("should handle clicking the Reset button", async () => {
      const { user } = setup(
        [
          {
            label: "State",
            field: "state.keyword",
            component: "multiSelect",
            prefix: "must",
            type: "terms",
            value: ["MD"],
          },
          {
            label: "Authority",
            field: "authority.keyword",
            component: "multiCheck",
            prefix: "must",
            type: "terms",
            value: ["CHIP SPA"],
          },
          {
            label: "RAI Withdraw Enabled",
            field: "raiWithdrawEnabled",
            component: "boolean",
            prefix: "must",
            type: "match",
            value: true,
          },
          {
            label: "Final Disposition",
            field: "finalDispositionDate",
            component: "dateRange",
            prefix: "must",
            type: "range",
            value: {
              gte: "2025-01-01T00:00:00.000Z",
              lte: "2025-01-01T23:59:59.999Z",
            },
          },
        ],
        "spas",
      );
      await user.click(screen.getByRole("button", { name: "Open filter panel" }));
      const state = screen.getByRole("button", {
        name: "State",
      }).parentElement.parentElement;
      await waitFor(() => expect(state.getAttribute("data-state")).toEqual("open"));
      expect(within(state).queryByLabelText("Remove MD")).toBeInTheDocument();

      const authority = screen.getByRole("button", {
        name: "Authority",
      }).parentElement.parentElement;
      expect(authority.getAttribute("data-state")).toEqual("open");
      expect(within(authority).queryByLabelText("CHIP SPA").getAttribute("data-state")).toEqual(
        "checked",
      );

      const raiWithdraw = screen.getByRole("button", {
        name: "RAI Withdraw Enabled",
      }).parentElement.parentElement;
      expect(raiWithdraw.getAttribute("data-state")).toEqual("open");
      expect(within(raiWithdraw).queryByLabelText("Yes").getAttribute("data-state")).toEqual(
        "checked",
      );

      const finalDisposition = screen.getByRole("button", {
        name: "Final Disposition",
      }).parentElement.parentElement;
      expect(finalDisposition.getAttribute("data-state")).toEqual("open");
      expect(
        within(finalDisposition).queryByText("Jan 01, 2025 - Jan 01, 2025"),
      ).toBeInTheDocument();

      await user.click(screen.queryByRole("button", { name: "Clear all filters" }));

      expect(state.getAttribute("data-state")).toEqual("open");
      if (within(state).queryByLabelText("Remove MD")) {
        await waitForElementToBeRemoved(within(state).queryByLabelText("Remove MD"));
      }
      expect(within(state).queryByLabelText("Remove MD")).toBeNull();

      expect(authority.getAttribute("data-state")).toEqual("open");
      expect(within(authority).queryByLabelText("CHIP SPA").getAttribute("data-state")).toEqual(
        "unchecked",
      );

      expect(raiWithdraw.getAttribute("data-state")).toEqual("open");
      expect(within(raiWithdraw).queryByLabelText("Yes").getAttribute("data-state")).toEqual(
        "unchecked",
      );

      expect(finalDisposition.getAttribute("data-state")).toEqual("open");
      expect(within(finalDisposition).queryByText("Pick a date")).toBeInTheDocument();
    });
    it("should handle clicking the Close button", async () => {
      const { user } = setup([], "spas");
      await user.click(screen.getByRole("button", { name: "Open filter panel" }));
      expect(screen.getByRole("heading", { name: "Filter by", level: 4 })).toBeInTheDocument();
      await user.click(screen.queryByRole("button", { name: "Close" }));
      expect(
        screen.getByRole("button", { name: "Open filter panel" }).getAttribute("data-state"),
      ).toEqual("closed");
    });
    describe("State filter", () => {
      it("should handle expanding the State filter", async () => {
        const { user } = setup([], "spas");
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        const state = screen.getByRole("button", {
          name: "State",
        }).parentElement.parentElement;
        expect(state.getAttribute("data-state")).toEqual("closed");
        await user.click(screen.getByRole("button", { name: "State" }));
        expect(state.getAttribute("data-state")).toEqual("open");
        const combo = screen.getByRole("combobox");
        expect(combo).toBeInTheDocument();
      });
      it("should display a state filter if one is selected", async () => {
        const { user } = setup(
          [
            {
              label: "State",
              field: "state.keyword",
              component: "multiSelect",
              prefix: "must",
              type: "terms",
              value: ["MD"],
            },
          ],
          "spas",
        );
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        const state = screen.getByRole("button", {
          name: "State",
        }).parentElement.parentElement;
        await waitFor(() => expect(state.getAttribute("data-state")).toEqual("open"));

        const combo = screen.getByRole("combobox");
        expect(combo).toBeInTheDocument();
        expect(screen.queryByLabelText("Remove MD")).toBeInTheDocument();
      });
    });
    describe("Authority filter", () => {
      it("should handle expanding the Authority filter", async () => {
        const { user } = setup([], "spas");
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        const authority = screen.getByRole("button", {
          name: "Authority",
        }).parentElement.parentElement;
        expect(authority.getAttribute("data-state")).toEqual("closed");
        await user.click(screen.getByRole("button", { name: "Authority" }));
        expect(authority.getAttribute("data-state")).toEqual("open");
        expect(
          screen.queryByRole("button", { name: "Select all Authority options" }),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "Clear all Authority options" }),
        ).toBeInTheDocument();

        const chip = screen.queryByLabelText("CHIP SPA");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("unchecked");

        const med = screen.queryByLabelText("Medicaid SPA");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");
      });
      it("should display spa filter authorities if one filter is selected", async () => {
        const { user } = setup(
          [
            {
              label: "Authority",
              field: "authority.keyword",
              component: "multiCheck",
              prefix: "must",
              type: "terms",
              value: ["CHIP SPA"],
            },
          ],
          "spas",
        );
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        // it should already be expanded if there is a filter already set
        await waitFor(() =>
          expect(
            screen
              .getByRole("button", {
                name: "Authority",
              })
              .parentElement.parentElement.getAttribute("data-state"),
          ).toEqual("open"),
        );

        const chip = screen.queryByLabelText("CHIP SPA");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("checked");

        const med = screen.queryByLabelText("Medicaid SPA");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");
      });
      it("should handle selecting a filter", async () => {
        const { user } = setup([], "spas");
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        await user.click(screen.getByRole("button", { name: "Authority" }));

        const chip = screen.queryByLabelText("CHIP SPA");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("unchecked");

        const med = screen.queryByLabelText("Medicaid SPA");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");

        await user.click(chip);
        expect(chip.getAttribute("data-state")).toEqual("checked");
      });
      it("should handle clicking Select All", async () => {
        const { user } = setup([], "spas");
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        await user.click(screen.getByRole("button", { name: "Authority" }));

        const chip = screen.queryByLabelText("CHIP SPA");
        expect(chip).toBeInTheDocument();

        expect(chip.getAttribute("data-state")).toEqual("unchecked");

        const med = screen.queryByLabelText("Medicaid SPA");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");

        await user.click(screen.getByRole("button", { name: "Select all Authority options" }));
        await waitFor(() => {
          expect(chip.getAttribute("data-state")).toEqual("checked");
          expect(med.getAttribute("data-state")).toEqual("checked");
        });
      });
      it("should handle clicking Clear", async () => {
        const { user } = setup(
          [
            {
              label: "Authority",
              field: "authority.keyword",
              component: "multiCheck",
              prefix: "must",
              type: "terms",
              value: ["CHIP SPA", "Medicaid SPA"],
            },
          ],
          "spas",
        );
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        const chip = screen.queryByLabelText("CHIP SPA");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("checked");

        const med = screen.queryByLabelText("Medicaid SPA");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("checked");

        await user.click(screen.getByRole("button", { name: "Clear all Authority options" }));
        await waitFor(() => {
          expect(chip.getAttribute("data-state")).toEqual("unchecked");
          expect(med.getAttribute("data-state")).toEqual("unchecked");
        });
      });
    });
  });
  describe("Waiver Filters", () => {
    it("should display the drawer closed initially", () => {
      setup([], "waivers");
      expect(
        screen.getByRole("button", { name: "Open filter panel" }).getAttribute("data-state"),
      ).toEqual("closed");
    });
    it("should open the drawer and show all the filters, if you click the Filter button", async () => {
      const { user } = setup([], "waivers");
      await user.click(screen.getByRole("button", { name: "Open filter panel" }));
      expect(screen.getByRole("heading", { name: "Filter by", level: 4 })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeInTheDocument();

      [
        "State",
        "Authority",
        "Action Type",
        "Status",
        "RAI Withdraw Enabled",
        "Initial Submission",
        "Final Disposition",
        "Latest Package Activity",
        "Formal RAI Response",
        "CPOC Name",
      ].forEach((label) => {
        const button = screen.queryByRole("button", { name: label });
        expect(button).toBeInTheDocument();
        expect(button.getAttribute("data-state")).toEqual("closed");
      });
    });
    describe("Authority filter", () => {
      it("should handle clicking the Authority filter", async () => {
        const { user } = setup([], "waivers");
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        const authority = screen.getByRole("button", {
          name: "Authority",
        }).parentElement.parentElement;
        expect(authority.getAttribute("data-state")).toEqual("closed");
        await user.click(screen.getByRole("button", { name: "Authority" }));
        expect(authority.getAttribute("data-state")).toEqual("open");
        expect(
          screen.queryByRole("button", { name: "Select all Authority options" }),
        ).toBeVisible();
        expect(screen.queryByRole("button", { name: "Clear all Authority options" }));

        const chip = screen.queryByLabelText("1915(b)");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("unchecked");

        const med = screen.queryByLabelText("1915(c)");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");
      });
      it("should display waivers filter authorities if one filter is selected", async () => {
        const { user } = setup(
          [
            {
              label: "Authority",
              field: "authority.keyword",
              component: "multiCheck",
              prefix: "must",
              type: "terms",
              value: ["1915(b)"],
            },
          ],
          "waivers",
        );
        await user.click(screen.getByRole("button", { name: "Open filter panel" }));

        // it should already be expanded if there is a filter already set
        await waitFor(() =>
          expect(
            screen
              .getByRole("button", {
                name: "Authority",
              })
              .parentElement.parentElement.getAttribute("data-state"),
          ).toEqual("open"),
        );

        const chip = screen.queryByLabelText("1915(b)");
        expect(chip).toBeInTheDocument();
        expect(chip.getAttribute("data-state")).toEqual("checked");

        const med = screen.queryByLabelText("1915(c)");
        expect(med).toBeInTheDocument();
        expect(med.getAttribute("data-state")).toEqual("unchecked");
      });
    });
  });
  it("should show for filters for an invalid tab", async () => {
    // @ts-expect-error
    const { user } = setup([], "invalid");
    await user.click(screen.getByRole("button", { name: "Open filter panel" }));
    expect(screen.getAllByRole("button").length).toEqual(2);
    expect(screen.getByRole("button", { name: "Clear all filters" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  // Mock the GA utility
  vi.mock("@/utils/ReactGA/SendGAEvent", () => ({
    sendGAEvent: vi.fn(),
  }));

  describe("triggerGAEvent", () => {
    it("sends a GA event for string values", () => {
      triggerGAEvent("authority.keyword", "Medicaid SPA");
      expect(sendGAEvent).toHaveBeenCalledWith("dash_filter_change", {
        filter_key: "authority.keyword",
        value: "Medicaid SPA",
      });
    });

    it("sends a GA event for array values", () => {
      triggerGAEvent("state.keyword", ["MD", "VA"]);
      expect(sendGAEvent).toHaveBeenCalledWith("dash_filter_change", {
        filter_key: "state.keyword",
        value: "MD, VA",
      });
    });

    it("sends a cleared GA event for empty arrays", () => {
      triggerGAEvent("state.keyword", []);
      expect(sendGAEvent).toHaveBeenCalledWith("dash_filter_change", {
        filter_key: "state.keyword",
        value: "(cleared)",
      });
    });

    it("redacts submitter and CPOC names", () => {
      triggerGAEvent("submitterName.keyword", ["Riley Quinn"]);
      expect(sendGAEvent).toHaveBeenCalledWith("dash_filter_change", {
        filter_key: "submitterName.keyword",
        value: "(redacted)",
      });

      triggerGAEvent("leadAnalystName.keyword", ["Riley Quinn"]);
      expect(sendGAEvent).toHaveBeenCalledWith("dash_filter_change", {
        filter_key: "leadAnalystName.keyword",
        value: "(redacted)",
      });
    });
  });
});
