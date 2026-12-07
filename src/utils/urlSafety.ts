/**
 * Defensive URL and external-identifier validation helpers.
 * Prevents DOM-based XSS (javascript:/data:/vbscript: schemes),
 * open redirects, and SSRF / path-injection when constructing upstream URLs.
 */

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

/**
 * Validates an untrusted external URL before binding it to `<a href>` or returning it from APIs.
 * Only allows absolute `https:` and `http:` URLs without control characters or embedded credentials.
 */
export function sanitizeExternalUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const STRICT_ARXIV_ID_REGEX =
  /^(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)$/i;

/**
 * Strictly extracts and validates a canonical arXiv identifier
 * (modern `YYMM.NNNNN[vN]` or legacy `archive/YYMMNNN[vN]`).
 * Rejects path traversal (`..`), query strings, fragments, and arbitrary hosts.
 */
export function validateStrictArxivId(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 160 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return null;
  }

  // Strip known arXiv prefixes or official arxiv.org / ar5iv URL prefixes
  let candidate = trimmed
    .replace(/^https?:\/\/(?:ar5iv\.labs\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\//i, '')
    .replace(/^arxiv:\s*/i, '')
    .replace(/\.pdf$/i, '')
    .trim();

  // Reject any leftover query, fragment, backslash, whitespace, or traversal segments
  if (/[?#\\@\s]/.test(candidate) || candidate.includes('..')) {
    return null;
  }

  const match = candidate.match(STRICT_ARXIV_ID_REGEX);
  return match ? match[1] : null;
}

const OPEN_LIBRARY_EDITION_KEY_REGEX = /^OL[0-9A-Za-z]{1,20}M$/;
const OPEN_LIBRARY_PATH_REGEX = /^\/(?:works|books|authors)\/[A-Za-z0-9_-]{1,40}$/;

/**
 * Validates an OpenLibrary edition identifier (e.g. `OL123456M`) before interpolating into API queries.
 */
export function validateOpenLibraryEditionKey(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return OPEN_LIBRARY_EDITION_KEY_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Validates an OpenLibrary relative path (e.g. `/works/OL12345W`) to prevent protocol-relative open redirects.
 */
export function validateOpenLibraryPath(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return OPEN_LIBRARY_PATH_REGEX.test(trimmed) ? trimmed : null;
}

const ALLOWED_ARXIV_ASSET_HOSTS = new Set([
  'ar5iv.labs.arxiv.org',
  'arxiv.org',
  'export.arxiv.org',
]);

/**
 * Validates that an upstream academic figure asset URL targets only official arXiv/ar5iv
 * HTTPS hosts without credentials, traversal, or control characters (SSRF defense).
 */
export function validateAllowedArxivAssetUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 2048 ||
    CONTROL_CHAR_REGEX.test(trimmed) ||
    trimmed.includes('..') ||
    /%2e%2e/i.test(trimmed) ||
    /\\/.test(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (!ALLOWED_ARXIV_ASSET_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.pathname.includes('..')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strips potentially active script/foreignObject/event-handler content from inline ar5iv SVGs
 * before embedding as a base64 `data:image/svg+xml` image source.
 */
export function sanitizeSvgForDataUri(rawSvg: string): string | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  const trimmed = rawSvg.trim();
  if (!trimmed || trimmed.length > 150_000 || !/^<svg\b/i.test(trimmed)) {
    return null;
  }

  let sanitized = trimmed
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, 'blocked:');

  if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(sanitized)) {
    sanitized = sanitized.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return sanitized;
}

const DATA_IMAGE_URI_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates figure image URLs before rendering inside `<img>` tags:
 * permits local `/api/arxiv-asset?url=...` (only if inner URL is allowlisted),
 * bounded `data:image/*;base64,...`, or direct allowlisted HTTPS arXiv/ar5iv asset URLs.
 */
export function sanitizeInlineFigureImageUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_REGEX.test(trimmed)) return null;

  if (DATA_IMAGE_URI_REGEX.test(trimmed)) {
    return trimmed.length <= 1_800_000 ? trimmed : null;
  }

  if (trimmed.startsWith('/api/arxiv-asset?')) {
    try {
      const dummy = new URL(`https://localhost${trimmed}`);
      const inner = dummy.searchParams.get('url');
      if (inner && validateAllowedArxivAssetUrl(inner)) {
        return trimmed;
      }
    } catch {
      return null;
    }
    return null;
  }

  return validateAllowedArxivAssetUrl(trimmed);
}
