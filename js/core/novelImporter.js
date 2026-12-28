// js/core/novelImporter.js
// TowerSim Studio v1.6 — Multi-Format Novel & Document Importer
// Zero external dependencies, ES Module.
// Prefers local POST /api/parse-novel (supports EPUB/DOCX/ZIP/RTF/HTML/MD/JSON/TXT + GB18030),
// and gracefully falls back to browser-side decoding for text-based formats in static mode.

export const SUPPORTED_NOVEL_ACCEPT =
  '.txt,.md,.markdown,.epub,.docx,.html,.htm,.rtf,.json,.zip,text/plain,text/markdown,text/html,application/epub+zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/zip,application/json,application/rtf';

const BINARY_ARCHIVE_EXTS = new Set(['epub', 'docx', 'zip']);
const TEXT_FALLBACK_EXTS = new Set(['txt', 'md', 'markdown', 'html', 'htm', 'json', 'rtf']);
const BASE64_CHUNK_SIZE = 0x8000; // 32KB per chunk — safe against call-stack overflow on large files

/**
 * Safely converts an ArrayBuffer into a Base64 string using fixed-size chunks
 * to avoid `RangeError: Maximum call stack size exceeded` from spread syntax.
 */
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const parts = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
    let chunkStr = '';
    for (let j = 0; j < slice.length; j++) {
      chunkStr += String.fromCharCode(slice[j]);
    }
    parts.push(chunkStr);
  }
  return btoa(parts.join(''));
}

function getFileExtension(filename = '') {
  const name = String(filename || '').trim().toLowerCase();
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx === -1 || dotIdx === name.length - 1) return '';
  return name.slice(dotIdx + 1);
}

/**
 * Decodes raw bytes with BOM inspection -> strict UTF-8 -> GB18030 -> lenient UTF-8 fallback.
 */
function decodeTextBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) {
    return { text: '', encoding: 'UTF-8', warnings: [] };
  }

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const text = new TextDecoder('utf-8').decode(bytes.subarray(3));
    return { text, encoding: 'UTF-8 (BOM)', warnings: [] };
  }

  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      const text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
      return { text, encoding: 'UTF-16LE', warnings: [] };
    } catch (_) {
      // fall through
    }
  }

  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      const text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
      return { text, encoding: 'UTF-16BE', warnings: [] };
    } catch (_) {
      // fall through
    }
  }

  // No BOM: try strict UTF-8 first
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, encoding: 'UTF-8', warnings: [] };
  } catch (_) {
    // Try GB18030 (superset of GBK / GB2312)
    try {
      const text = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
      return {
        text,
        encoding: 'GB18030',
        warnings: ['检测到非 UTF-8 中文编码，已自动使用 GB18030/GBK 解码防乱码。']
      };
    } catch (__) {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      return {
        text,
        encoding: 'UTF-8',
        warnings: ['编码识别降级为宽松 UTF-8，若出现乱码请启动本地服务重试或另存为 UTF-8。']
      };
    }
  }
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlToText(html) {
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeHtmlEntities(s);
  return normalizeLineBreaks(s);
}

function extractTextFromJsonValue(node, acc, depth = 0) {
  if (depth > 8 || node === null || node === undefined) return;
  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (trimmed) acc.push(trimmed);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      extractTextFromJsonValue(item, acc, depth + 1);
    }
    return;
  }
  if (typeof node === 'object') {
    const priorityKeys = [
      'title',
      'name',
      'chapterTitle',
      'summary',
      'worldSetting',
      'content',
      'text',
      'body',
      'paragraphs',
      'chapters',
      'sections',
      'openingNarration'
    ];
    let hit = false;
    for (const key of priorityKeys) {
      if (Object.prototype.hasOwnProperty.call(node, key)) {
        hit = true;
        extractTextFromJsonValue(node[key], acc, depth + 1);
      }
    }
    if (!hit) {
      for (const val of Object.values(node)) {
        if (typeof val === 'string' && val.trim().length >= 8) {
          acc.push(val.trim());
        } else if (typeof val === 'object' && val !== null) {
          extractTextFromJsonValue(val, acc, depth + 1);
        }
      }
    }
  }
}

function parseJsonToText(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    const extracted = [];
    extractTextFromJsonValue(parsed, extracted);
    if (extracted.length > 0) {
      return {
        text: normalizeLineBreaks(extracted.join('\n\n')),
        warnings: ['已从 JSON 结构中自动提取正文文本字段。']
      };
    }
    return {
      text: normalizeLineBreaks(JSON.stringify(parsed, null, 2)),
      warnings: ['JSON 未发现常见正文字段，已格式化输出完整内容。']
    };
  } catch (_) {
    return {
      text: normalizeLineBreaks(rawText),
      warnings: ['JSON 格式解析失败，已按纯文本载入。']
    };
  }
}

function stripRtfToText(rawRtf) {
  const src = String(rawRtf || '');
  // Remove ignored destination groups (font/color/info/stylesheet/pict/object)
  let cleaned = src.replace(
    /\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|themedata|colorschememapping|datastore)[\s\S]*?\}/gi,
    ''
  );

  // Convert paragraph breaks
  cleaned = cleaned.replace(/\\(?:par|line)\b\s?/gi, '\n');
  cleaned = cleaned.replace(/\\tab\b\s?/gi, '\t');

  // Decode Unicode escapes \uN? (signed 16-bit allowed in RTF)
  cleaned = cleaned.replace(/\\u(-?\d+)(?:\?'[0-9a-f]{2}|[? ]?)/gi, (_, numStr) => {
    let code = parseInt(numStr, 10);
    if (!Number.isFinite(code)) return '';
    if (code < 0) code += 65536;
    try {
      return String.fromCharCode(code);
    } catch (_) {
      return '';
    }
  });

  // Decode consecutive hex bytes \'XX (common in GBK/CP936 RTF)
  cleaned = cleaned.replace(/(?:\\'[0-9a-f]{2})+/gi, (seq) => {
    const hexMatches = seq.match(/[0-9a-f]{2}/gi) || [];
    const bytes = new Uint8Array(hexMatches.map((h) => parseInt(h, 16)));
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    } catch (_) {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  });

  // Unescape literal braces and backslash
  cleaned = cleaned.replace(/\\([\\{}])/g, '$1');
  // Strip remaining control words & braces
  cleaned = cleaned.replace(/\\[a-z]+-?\d*\s?/gi, '');
  cleaned = cleaned.replace(/[{}]/g, '');

  return {
    text: normalizeLineBreaks(cleaned),
    warnings: ['已使用浏览器本地轻量 RTF 解析器提取文本；若排版或编码异常，建议启动本地服务重新导入。']
  };
}

function normalizeLineBreaks(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function estimateChapterCount(text) {
  const s = String(text || '');
  if (!s.trim()) return 0;
  const matches = s.match(/(?:^|\n)\s*(?:第[0-9零一二三四五六七八九十百千万两]+[章回节卷幕篇部](?:[ \t:：·—\-][^\n]{0,40})?|Chapter\s+\d+[^\n]{0,40}|#{1,3}\s+[^\n]{1,60})/gim);
  if (matches && matches.length > 0) {
    return matches.length;
  }
  return 1;
}

function buildResult({
  ok,
  text = '',
  filename = '',
  format = 'TXT',
  encoding = 'UTF-8',
  chapterCount,
  warnings = [],
  error
}) {
  const cleanText = ok ? String(text || '') : '';
  const charCount = ok ? cleanText.trim().length : 0;
  const resolvedChapters = ok
    ? (Number.isFinite(Number(chapterCount)) && Number(chapterCount) > 0
        ? Math.round(Number(chapterCount))
        : estimateChapterCount(cleanText))
    : 0;
  const res = {
    ok: Boolean(ok),
    text: cleanText,
    filename: String(filename || ''),
    format: String(format || 'TXT').toUpperCase(),
    encoding: String(encoding || 'UTF-8'),
    charCount,
    chapterCount: resolvedChapters,
    warnings: Array.isArray(warnings) ? warnings.filter(Boolean).map(String) : []
  };
  if (error) {
    res.error = String(error);
  }
  return res;
}

/**
 * Attempts parsing via local TowerSim server POST /api/parse-novel.
 * Returns:
 *   - { unavailable: true } when endpoint is 404/405/network unreachable / non-JSON static host
 *   - { unavailable: false, result } when local server handled the request
 */
async function tryLocalServerParse(filename, contentBase64, ext) {
  try {
    const resp = await fetch('/api/parse-novel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, contentBase64 })
    });

    if (resp.status === 404 || resp.status === 405 || resp.status === 501) {
      return { unavailable: true };
    }

    const isProxy = resp.headers.get('X-TRPG-Proxy') === '1' || Boolean(resp.headers.get('X-TowerSim-Server'));
    const contentType = String(resp.headers.get('Content-Type') || '').toLowerCase();
    if (!contentType.includes('application/json') && !isProxy) {
      return { unavailable: true };
    }

    let payload = null;
    try {
      payload = await resp.json();
    } catch (_) {
      return { unavailable: true };
    }

    if (!payload || typeof payload !== 'object') {
      return { unavailable: true };
    }

    if (!resp.ok || payload.ok === false) {
      return {
        unavailable: false,
        result: buildResult({
          ok: false,
          filename,
          format: payload.format || ext || 'FILE',
          encoding: payload.encoding || 'UNKNOWN',
          warnings: payload.warnings || [],
          error: payload.error || `本地解析服务返回错误 (HTTP ${resp.status})`
        })
      };
    }

    const parsedText = String(payload.text || '').trim();
    if (!parsedText) {
      return {
        unavailable: false,
        result: buildResult({
          ok: false,
          filename,
          format: payload.format || ext || 'FILE',
          encoding: payload.encoding || 'UTF-8',
          warnings: payload.warnings || [],
          error: '文件解析完成，但未提取到有效正文内容。'
        })
      };
    }

    return {
      unavailable: false,
      result: buildResult({
        ok: true,
        text: parsedText,
        filename,
        format: payload.format || ext || 'TXT',
        encoding: payload.encoding || 'UTF-8',
        chapterCount: payload.chapterCount,
        warnings: payload.warnings || []
      })
    };
  } catch (_) {
    return { unavailable: true };
  }
}

/**
 * Imports a novel/story File object (supports .txt .md .markdown .epub .docx .html .htm .rtf .json .zip).
 * @param {File} file
 * @returns {Promise<{ ok: boolean, text: string, filename: string, format: string, encoding: string, charCount: number, chapterCount: number, warnings: string[], error?: string }>}
 */
export async function importNovelFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    return buildResult({
      ok: false,
      filename: file?.name || '',
      format: 'UNKNOWN',
      encoding: 'UNKNOWN',
      error: '未检测到有效的文件对象，请重新选择或拖入。'
    });
  }

  const filename = String(file.name || 'unnamed.txt');
  const ext = getFileExtension(filename) || 'txt';
  const formatLabel = ext.toUpperCase();

  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (err) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: 'UNKNOWN',
      error: `读取文件字节失败：${err?.message || err}`
    });
  }

  if (!buffer || buffer.byteLength === 0) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: 'UNKNOWN',
      error: '所选文件为空，请检查文件内容。'
    });
  }

  // 1. Prefer local TowerSim server (/api/parse-novel)
  let contentBase64 = '';
  try {
    contentBase64 = arrayBufferToBase64(buffer);
  } catch (err) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: 'UNKNOWN',
      error: `文件编码传输失败（可能超出浏览器内存限制）：${err?.message || err}`
    });
  }

  const serverAttempt = await tryLocalServerParse(filename, contentBase64, formatLabel);
  if (!serverAttempt.unavailable) {
    return serverAttempt.result;
  }

  // 2. Static deployment fallback (no local server reachable)
  if (BINARY_ARCHIVE_EXTS.has(ext)) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: 'BINARY',
      error: '当前环境未启动 TowerSim 本地服务，无法解析二进制压缩格式，请双击 启动塔模拟.bat 启动后再拖入。'
    });
  }

  if (!TEXT_FALLBACK_EXTS.has(ext)) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: 'UNKNOWN',
      error: `暂不支持 .${ext} 格式；请使用 TXT / MD / EPUB / DOCX / HTML / RTF / ZIP / JSON 文件。`
    });
  }

  const decoded = decodeTextBytes(buffer);
  const warnings = [...decoded.warnings];
  let finalText = decoded.text;

  if (ext === 'html' || ext === 'htm') {
    finalText = stripHtmlToText(finalText);
  } else if (ext === 'json') {
    const jsonOut = parseJsonToText(finalText);
    finalText = jsonOut.text;
    warnings.push(...jsonOut.warnings);
  } else if (ext === 'rtf') {
    const rtfOut = stripRtfToText(finalText);
    finalText = rtfOut.text;
    warnings.push(...rtfOut.warnings);
  } else {
    finalText = normalizeLineBreaks(finalText);
  }

  if (!finalText) {
    return buildResult({
      ok: false,
      filename,
      format: formatLabel,
      encoding: decoded.encoding,
      warnings,
      error: '未从文件中提取到有效正文内容，请检查文件是否为空或已损坏。'
    });
  }

  return buildResult({
    ok: true,
    text: finalText,
    filename,
    format: formatLabel,
    encoding: decoded.encoding,
    warnings
  });
}
