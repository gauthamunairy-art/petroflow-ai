import { describe, expect, it } from "vitest"
import { clamp, fmt, fmtCompact, fmtDuration, fmtPct, remap } from "./utils"

describe("fmt", () => {
  it("renders a dash for missing values", () => {
    expect(fmt(null)).toBe("—")
    expect(fmt(undefined)).toBe("—")
    expect(fmt(Number.NaN)).toBe("—")
    expect(fmt(Number.POSITIVE_INFINITY)).toBe("—")
  })
  it("formats with two decimals max and thousands separators", () => {
    expect(fmt(5558.1)).toBe("5,558.1")
    expect(fmt(1000)).toBe("1,000")
    expect(fmt(21.4733)).toBe("21.47")
  })
})

describe("fmtCompact", () => {
  it("scales to k, M and G with the unit attached", () => {
    expect(fmtCompact(45_900_000, "stb")).toBe("45.9 Mstb")
    expect(fmtCompact(19_820, "stb")).toBe("19.82 kstb")
    expect(fmtCompact(2_500_000_000, "USD")).toBe("2.5 GUSD")
    expect(fmtCompact(512, "stb")).toBe("512 stb")
  })
  it("handles null", () => {
    expect(fmtCompact(null)).toBe("—")
  })
})

describe("fmtPct", () => {
  it("converts a fraction to a percentage string", () => {
    expect(fmtPct(0.432)).toBe("43.2 %")
    expect(fmtPct(1)).toBe("100.0 %")
    expect(fmtPct(0, 0)).toBe("0 %")
  })
  it("handles null", () => {
    expect(fmtPct(null)).toBe("—")
  })
})

describe("fmtDuration", () => {
  it("formats seconds and minutes", () => {
    expect(fmtDuration(12.34)).toBe("12.3 s")
    expect(fmtDuration(83)).toBe("1 m 23 s")
    expect(fmtDuration(null)).toBe("—")
  })
})

describe("clamp and remap", () => {
  it("clamps inside the range", () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(clamp(2, 0, 3)).toBe(2)
  })
  it("remaps linearly and survives a zero-width input range", () => {
    expect(remap(5, 0, 10, 0, 100)).toBe(50)
    expect(remap(5, 5, 5, 0, 100)).toBe(0)
  })
})
