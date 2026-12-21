import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import CeHardshipStateEmailPreview from "../CE_Hardship";

describe("Initial Submission State Email Snapshot Test", () => {
  it("renders a CE Hardship Preview Template", () => {
    const { asFragment } = render(<CeHardshipStateEmailPreview />);

    expect(asFragment()).toMatchSnapshot();
  });
});
