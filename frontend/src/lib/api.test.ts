import { afterEach, describe, expect, it, vi } from "vitest"
import { getEconomics, getGridMeta, getStudy, getTimeseries, getWells, readyz } from "./api"

function mockFetch(status: number, body: unknown) {
  const response = {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 404 ? "Not Found" : "OK",
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
  vi.stubGlobal("fetch", vi.fn(async () => response))
}

afterEach(() => vi.unstubAllGlobals())

describe("optional Phase 1/2 endpoints", () => {
  it("return null on 404 instead of throwing", async () => {
    mockFetch(404, { detail: "Not Found" })
    expect(await getTimeseries("abc")).toBeNull()
    expect(await getWells("abc")).toBeNull()
    expect(await getEconomics("abc")).toBeNull()
    expect(await getGridMeta("abc")).toBeNull()
  })
  it("return null when the network is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED") }))
    expect(await getTimeseries("abc")).toBeNull()
  })
})

describe("getStudy", () => {
  it("surfaces the FastAPI detail message on error", async () => {
    mockFetch(404, { detail: "Study not found." })
    await expect(getStudy("missing")).rejects.toThrow("Study not found.")
  })
})

describe("readyz", () => {
  it("falls back to degraded when the backend is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    const r = await readyz()
    expect(r.status).toBe("degraded")
    expect(r.opm_flow_available).toBe(false)
  })
})
