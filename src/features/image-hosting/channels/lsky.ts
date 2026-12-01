import { err, ok, type Result } from "@/lib/errors";

/**
 * Lsky Pro（兰空图床）通道客户端。
 *
 * 已实测兼容：去不图床（https://7bu.top）、以及所有 Lsky Pro v1 API 实例。
 *
 * 请求：POST {baseUrl}/api/v1/upload
 *   Headers: Authorization: Bearer <token>、Accept: application/json
 *   Body: multipart/form-data，字段名 file
 * 响应：{ status: true, data: { pathname, name, links: { url } } }
 *
 * 与 Chevereto（imgbb/ffsky）不同，Lsky 走 Bearer 鉴权 + 原生文件上传，
 * 不再把图片转 base64，因此大图也不会有体积膨胀。
 */

export interface LskyChannelConfig {
  /** 图床站点根地址，如 https://7bu.top */
  baseUrl?: string;
  /** 个人中心获取的 API Token，形如 1234|xxxxxxxx */
  token?: string;
}

export interface LskyUploadResult {
  /** 图床返回的稳定路径（用于媒体库索引与远端删除定位） */
  key: string;
  url: string;
}

interface LskyError {
  reason: "PROVIDER_REQUEST_FAILED";
  message: string;
}

/**
 * 归一化上传端点：允许用户填站点根地址，也允许直接填到 /api/v1 或
 * /api/v1/upload，三种写法都能工作。
 */
export function resolveLskyUploadEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/upload")) return base;
  if (base.endsWith("/api/v1")) return `${base}/upload`;
  return `${base}/api/v1/upload`;
}

function extractUrl(parsed: unknown): string | null {
  if (typeof parsed !== "object" || parsed === null) return null;
  const body = parsed as Record<string, unknown>;
  const data = body.data;
  if (typeof data !== "object" || data === null) return null;
  const links = (data as Record<string, unknown>).links;
  if (typeof links === "object" && links !== null) {
    const url = (links as Record<string, unknown>).url;
    if (typeof url === "string" && url) return url;
  }
  const direct = (data as Record<string, unknown>).url;
  if (typeof direct === "string" && direct) return direct;
  return null;
}

function extractKey(parsed: unknown): string | null {
  if (typeof parsed !== "object" || parsed === null) return null;
  const data = (parsed as Record<string, unknown>).data;
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  for (const field of ["pathname", "name", "key"]) {
    const value = record[field];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

function extractMessage(parsed: unknown, responseText: string): string {
  if (typeof parsed === "object" && parsed !== null) {
    const body = parsed as Record<string, unknown>;
    const message = body.message;
    if (typeof message === "string" && message) return message;
    const errors = body.errors;
    if (typeof errors === "object" && errors !== null) {
      const first = Object.values(errors as Record<string, unknown>)[0];
      if (Array.isArray(first) && typeof first[0] === "string") return first[0];
      if (typeof first === "string") return first;
    }
  }
  if (responseText) return responseText.slice(0, 300);
  return "请求图床失败";
}

export async function uploadToLskyChannel(
  config: LskyChannelConfig,
  file: File,
): Promise<Result<LskyUploadResult, LskyError>> {
  const baseUrl = config.baseUrl?.trim() ?? "";
  const token = config.token?.trim() ?? "";

  if (!baseUrl || !token) {
    return err({
      reason: "PROVIDER_REQUEST_FAILED",
      message: "图床地址或 API Token 未配置",
    });
  }

  try {
    const form = new FormData();
    form.append("file", file, file.name || "image");

    const response = await fetch(resolveLskyUploadEndpoint(baseUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      body: form,
    });

    const responseText = await response.text();
    let parsed: unknown = null;
    try {
      parsed = responseText ? JSON.parse(responseText) : null;
    } catch {
      parsed = null;
    }

    const url = extractUrl(parsed);
    if (url) {
      return ok({
        url,
        key: extractKey(parsed) ?? `lsky/${Date.now()}-${crypto.randomUUID()}`,
      });
    }

    return err({
      reason: "PROVIDER_REQUEST_FAILED",
      message: `HTTP ${response.status}: ${extractMessage(parsed, responseText)}`,
    });
  } catch (error) {
    return err({
      reason: "PROVIDER_REQUEST_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
