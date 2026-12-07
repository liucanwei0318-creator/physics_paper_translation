export interface StreamingJsonPreviewResult {
  headingZh: string;
  previewZh: string;
  paragraphCount: number;
}

function unescapeJsonStringPartial(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= raw.length) {
      break;
    }
    const next = raw[++i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '';
    else if (next === 't') out += '  ';
    else if (next === '"' || next === '\\' || next === '/') out += next;
    else if (next === 'u') {
      const hex = raw.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      }
    } else {
      // Preserve partial or LaTeX-like escape gracefully
      out += next;
    }
  }
  return out;
}

/**
 * Prevents KaTeX flicker on an unclosed trailing `$...` or `$$...$$` delimiter
 * while tokens are still streaming in mid-formula.
 */
function stripDanglingUnclosedMathDelimiter(text: string): string {
  let inDisplay = false;
  let inInline = false;
  let lastOpenIdx = -1;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i - 1] !== '\\') {
      if (text[i + 1] === '$') {
        if (!inDisplay) lastOpenIdx = i;
        inDisplay = !inDisplay;
        i += 1;
      } else if (!inDisplay) {
        if (!inInline) lastOpenIdx = i;
        inInline = !inInline;
      }
    }
  }

  if ((inInline || inDisplay) && lastOpenIdx >= 0) {
    return `${text.slice(0, lastOpenIdx)} ...`;
  }
  return text;
}

/**
 * Incrementally extracts translated Chinese section headings and `translatedZhText` paragraphs
 * directly from an incomplete streaming Gemini JSON buffer for live SSE display.
 */
export function extractStreamingChinesePreview(partialJson: string): StreamingJsonPreviewResult {
  if (!partialJson || typeof partialJson !== 'string') {
    return { headingZh: '', previewZh: '', paragraphCount: 0 };
  }

  let headingZh = '';
  const headingMatch = partialJson.match(/"titleZh"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (headingMatch) {
    headingZh = unescapeJsonStringPartial(headingMatch[1]).trim();
  }

  const paraRegex = /"translatedZhText"\s*:\s*"((?:\\.|[^"\\])*)(?:"|$)/g;
  const paragraphs: string[] = [];
  for (const m of partialJson.matchAll(paraRegex)) {
    const decoded = unescapeJsonStringPartial(m[1] || '').trim();
    if (decoded) {
      paragraphs.push(stripDanglingUnclosedMathDelimiter(decoded));
    }
  }

  return {
    headingZh,
    previewZh: paragraphs.join('\n\n'),
    paragraphCount: paragraphs.length,
  };
}

export interface ParsedSseEvent {
  event: string;
  data: string;
}

/**
 * Splits a streaming UTF-8 SSE text chunk buffer into complete `(event, data)` frames
 * plus any uncompleted trailing fragment waiting for the next network chunk.
 */
export function consumeSseBuffer(buffer: string): {
  events: ParsedSseEvent[];
  remaining: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  const remaining = parts.pop() || '';
  const events: ParsedSseEvent[] = [];

  for (const block of parts) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length > 0) {
      events.push({
        event: eventName,
        data: dataLines.join('\n'),
      });
    }
  }

  return { events, remaining };
}
