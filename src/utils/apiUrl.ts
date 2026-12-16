import { Capacitor, CapacitorHttp } from "@capacitor/core";

const configuredApiUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const nativeApiUrl = typeof window === "undefined"
  ? ""
  : window.location.origin.replace(/\/+$/, "");
const apiBaseUrl = configuredApiUrl || (Capacitor.isNativePlatform() ? nativeApiUrl : "");

export function apiRequestUrl(path: string): string {
  return `${apiBaseUrl}/api${path}`;
}

type NativeFormDataEntry =
  | { type: "string"; key: string; value: string }
  | { type: "base64File"; key: string; value: string; fileName: string; contentType: string };

export async function fetchApiRequest(url: string, init?: RequestInit): Promise<Response> {
  if (!Capacitor.isNativePlatform()) {
    return fetch(url, init);
  }

  const headers = new Headers(init?.headers);
  let data: string | NativeFormDataEntry[] | undefined;
  let dataType: "formData" | undefined;

  if (init?.body instanceof FormData) {
    headers.set("Content-Type", "multipart/form-data");
    data = await serializeFormData(init.body);
    dataType = "formData";
  } else if (typeof init?.body === "string") {
    data = init.body;
  } else if (init?.body != null) {
    throw new Error("Unsupported native API request body.");
  }

  const nativeResponse = await CapacitorHttp.request({
    url,
    method: init?.method ?? "GET",
    headers: Object.fromEntries(headers.entries()),
    data,
    dataType,
  });
  const responseBody =
    nativeResponse.status === 204 || nativeResponse.data == null
      ? null
      : typeof nativeResponse.data === "string"
        ? nativeResponse.data
        : JSON.stringify(nativeResponse.data);

  return new Response(responseBody, {
    status: nativeResponse.status,
    headers: nativeResponse.headers,
  });
}

async function serializeFormData(formData: FormData): Promise<NativeFormDataEntry[]> {
  const entries: NativeFormDataEntry[] = [];
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      entries.push({ type: "string", key, value });
    } else {
      entries.push({
        type: "base64File",
        key,
        value: await readFileAsBase64(value),
        fileName: value.name,
        contentType: value.type,
      });
    }
  }
  return entries;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Could not encode the file."));
        return;
      }

      const separator = reader.result.indexOf(",");
      if (separator < 0) {
        reject(new Error("Could not encode the file."));
        return;
      }
      resolve(reader.result.slice(separator + 1));
    };
    reader.readAsDataURL(file);
  });
}

export async function parseApiResponse<T>(response: Response): Promise<T> {
  const data: unknown = await response.json();
  return rewriteMediaUrls(data) as T;
}

function rewriteMediaUrls(value: unknown): unknown {
  if (typeof value === "string" && value.startsWith("/api/media/")) {
    return `${apiBaseUrl}${value}`;
  }

  if (Array.isArray(value)) {
    return value.map(rewriteMediaUrls);
  }

  if (value !== null && typeof value === "object") {
    const rewritten: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      rewritten[key] = rewriteMediaUrls(nestedValue);
    }
    return rewritten;
  }

  return value;
}
