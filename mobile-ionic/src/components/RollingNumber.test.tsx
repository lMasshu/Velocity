import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import RollingNumber from "./RollingNumber";
it("keeps one accessible value and settles on the latest digits", () => {
  const { rerender } = render(<RollingNumber text="00:09" direction="up" />);
  rerender(<RollingNumber text="00:10" direction="up" />);
  expect(screen.getByLabelText("00:10")).toBeInTheDocument();
  rerender(<RollingNumber text="00:12" direction="up" />);
  expect(screen.getByLabelText("00:12")).toHaveTextContent("00:12");
  rerender(<RollingNumber text="--" direction="down" />);
  expect(screen.getByLabelText("--")).toHaveTextContent("--");
});
