import { describe, it, expect } from "vitest";
import { displayQuantity } from "@/components/evidence/Quantity";

const base = (overrides: Partial<Parameters<typeof displayQuantity>[0]> = {}) => ({
  value: 1234.5678,
  unit: "m",
  tier: "simulator" as const,
  method: "simulator",
  method_version: "1.0",
  validity: "inside" as const,
  input_hashes: {},
  artifact_id: null,
  ...overrides,
});

describe("displayQuantity", () => {
  it("returns 'Not available' for null", () => {
    expect(displayQuantity(base({ value: null })).text).toBe("Not available");
  });
  it("returns 'Not available' for NaN", () => {
    expect(displayQuantity(base({ value: NaN as unknown as number })).text).toBe("Not available");
  });
  it("returns 'Not available' for Infinity", () => {
    expect(displayQuantity(base({ value: Infinity as unknown as number })).text).toBe("Not available");
  });
  it("returns 'Not available' for arrays", () => {
    expect(displayQuantity(base({ value: [1, 2, 3] as unknown as number })).text).toBe("Not available");
  });
  it("formats very small values in scientific notation", () => {
    expect(displayQuantity(base({ value: 2.5e-7 })).text).toBe("2.5E-7");
  });
  it("formats regular values with thousands separators", () => {
    expect(displayQuantity(base({ value: 5558.1 })).text).toBe("5,558");
  });
  it("returns 0 as '0'", () => {
    expect(displayQuantity(base({ value: 0 })).text).toBe("0");
  });
  it("includes the unit", () => {
    expect(displayQuantity(base({ value: 42, unit: "bar" })).unit).toBe("bar");
  });
  it("flags missing with reason", () => {
    const out = displayQuantity(base({ value: null, reason_missing: "no simulator run" }));
    expect(out.missing).toBe(true);
    expect(out.reason).toBe("no simulator run");
  });
});
