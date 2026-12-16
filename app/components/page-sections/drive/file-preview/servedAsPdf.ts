/** The content type `url` answers with, or "" when the file is not served. */
async function servedType(url: string, init: RequestInit): Promise<string> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  return response.ok ? (response.headers.get("content-type") ?? "") : "";
}

/**
 * Whether the file behind an asset URL is served as a PDF.
 *
 * Tauri's asset protocol picks the content type from the file's first bytes,
 * not from its name, so a file called `.pdf` can be served as something else.
 * A frame renders whatever type it gets, so this is asked first.
 *
 * HEAD reads only the first bytes of the file, whatever its size. Should a
 * webview not pass HEAD through, one byte is asked for instead, which is
 * answered with the same type.
 */
export async function isServedAsPdf(url: string, signal: AbortSignal): Promise<boolean> {
  let type: string;
  try {
    type = await servedType(url, { method: "HEAD", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    type = await servedType(url, { headers: { Range: "bytes=0-0" }, signal });
  }
  return type.split(";")[0].trim().toLowerCase() === "application/pdf";
}
