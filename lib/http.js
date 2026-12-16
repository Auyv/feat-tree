import os from 'node:os';

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const bad = (message) => new HttpError(400, message);
export const notFound = (message = '未找到') => new HttpError(404, message);
export const conflict = (message, extra) => new HttpError(409, message, extra);

export const nowIso = () => new Date().toISOString();

export function dateStamp(d = new Date()) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function cleanFileName(name) {
  return (
    String(name || 'export')
      .replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'export'
  );
}

export function lanUrls(port) {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}`);
    }
  }
  return [...new Set(urls)];
}

export function sendJson(res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

export function sendError(res, error) {
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof HttpError ? error.message : `服务器内部错误：${error.message}`;
  if (status >= 500) console.error(error);
  sendJson(res, status, { error: message, ...(error.extra || {}) });
}

export function sendDownload(res, filename, data, contentType) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

export async function readBody(req, limit = 50 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, '上传内容过大（上限 50MB）');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req, onCheckedAdmin) {
  const body = await readBody(req);
  if (req.adminChecked && onCheckedAdmin) onCheckedAdmin(req);
  if (!body.length) return {};
  try {
    const input = JSON.parse(body.toString('utf8'));
    req.auditBy = input?.by || input?.createdBy;
    req.targetId = input?.id;
    return input;
  } catch {
    throw bad('请求 JSON 格式错误');
  }
}
