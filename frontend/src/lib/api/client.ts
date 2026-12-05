import { ApiProblem, StudyView, StudyViewSchema } from "./types";

const API_BASE = "/api/backend";

function makeId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function parseError(res: Response, requestId: string): Promise<ApiProblem> {
  try {
    const data = await res.json();
    if (data && typeof data === "object" && "title" in data) {
      return {
        status: res.status,
        code: String(data.code ?? `HTTP_${res.status}`),
        title: String(data.title),
        detail: String(data.detail ?? res.statusText),
        request_id: String(data.request_id ?? requestId),
      };
    }
    return {
      status: res.status,
      code: `HTTP_${res.status}`,
      title: res.statusText || "Request failed",
      detail: typeof data?.detail === "string" ? data.detail : JSON.stringify(data?.detail ?? res.statusText),
      request_id: requestId,
    };
  } catch {
    return {
      status: res.status,
      code: `HTTP_${res.status}`,
      title: res.statusText || "Request failed",
      detail: "Unexpected non-JSON error from backend.",
      request_id: requestId,
    };
  }
}

export async function apiFetch<T>(
  path: string,
  opts: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs = 15_000, headers, ...rest } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const requestId = makeId();

  const mergedHeaders = new Headers(headers);
  mergedHeaders.set("X-Request-ID", requestId);
  if ((rest.method ?? "GET").toUpperCase() === "POST" && !mergedHeaders.has("Idempotency-Key")) {
    mergedHeaders.set("Idempotency-Key", makeId());
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: mergedHeaders,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw await parseError(res, requestId);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const studiesApi = {
  list: () => apiFetch<StudyView[]>("/studies"),
  get: async (id: string, units: "field" | "metric" = "field"): Promise<StudyView> => {
    const raw = await apiFetch<unknown>(`/studies/${encodeURIComponent(id)}?units=${units}`);
    return StudyViewSchema.parse(raw);
  },
  createFromUpload: (formData: FormData) =>
    apiFetch<{ study_id: string; status: string }>("/studies", {
      method: "POST",
      body: formData,
      timeoutMs: 120_000,
    }),
  submitGaps: (id: string, formData: FormData) =>
    apiFetch<StudyView>(`/studies/${encodeURIComponent(id)}/gaps`, {
      method: "POST",
      body: formData,
      timeoutMs: 120_000,
    }),
  getOptional: async <T>(path: string): Promise<{ available: boolean; data: T | null; endpoint: string }> => {
    try {
      const data = await apiFetch<T>(path);
      return { available: true, data, endpoint: path };
    } catch (err) {
      const p = err as ApiProblem;
      if (p?.status === 404 || p?.status === 501) {
        return { available: false, data: null, endpoint: path };
      }
      throw err;
    }
  },
};
