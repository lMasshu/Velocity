import { expect, it } from "vitest";
import { formatMetricNumber } from "./formatMetricNumber";
it("formats quantities in French without treating zero as missing", () => {
  expect(formatMetricNumber(1234567)).toBe("1\u202f234\u202f567");
  expect(formatMetricNumber(-1234.5, { minimumFractionDigits: 2 })).toBe(
    "-1\u202f234,50",
  );
  expect(formatMetricNumber(0)).toBe("0");
});
