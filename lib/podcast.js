import dns from 'node:dns/promises';
import net from 'node:net';

const FETCH_USER_AGENT = 'Lectura/1.0 (+https://github.com/jshearin01/lectura)';
const MAX_REDIRECTS = 6;

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(ip) {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local fc00::/7
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // Link-local fe80::/10
  }
  if (lower.startsWith('ff')) return true; // Multicast
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
    // Hex-encoded IPv4 mapped (e.g. ::ffff:7f00:1)
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateIpv4(ipv4);
      }
    }
    return true;
  }
  return false;
}

function isBlockedIp(address) {
  const kind = net.isIP(address);
  if (kind === 4) return isPrivateIpv4(address);
  if (kind === 6) return isPrivateIpv6(address);
  return true;
}

export async function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid URL. Please enter a valid http:// or https:// address.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata' ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or internal hostnames are not allowed.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or reserved IP addresses are not allowed.');
    }
    return parsed;
  }

  let records;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve hostname "${host}". Check the feed URL and try again.`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Could not resolve hostname "${host}".`);
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }
  return parsed;
}

export async function safeFetch(rawUrl, options = {}) {
  const { method = 'GET', headers = {}, timeoutMs = 20000 } = options;
  let currentUrl = (await assertSafePublicUrl(rawUrl)).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const resp = await fetch(currentUrl, {
      method,
      headers: {
        'User-Agent': FETCH_USER_AGENT,
        ...headers,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      // Drain body cleanly before following redirect
      try {
        await resp.body?.cancel();
      } catch {
        // ignore
      }
      if (!location) {
        return { response: resp, finalUrl: currentUrl };
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafePublicUrl(nextUrl)).toString();
      continue;
    }

    return { response: resp, finalUrl: currentUrl };
  }

  throw new Error('Too many redirects while fetching podcast resource.');
}

export async function readBoundedText(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    throw new Error(`Remote file exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      throw new Error(`Remote file exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
    }
    chunks.push(value);
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  return merged.toString('utf8');
}

function decodeXmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripHtml(str) {
  return decodeXmlEntities(str)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAttributes(attrText) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1].toLowerCase()] = decodeXmlEntities(m[2] ?? m[3] ?? '').trim();
  }
  return attrs;
}

function extractTagText(xml, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const m = xml.match(re);
    if (m && m[1] !== undefined) {
      const cleaned = stripHtml(m[1]);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function parseDurationToSec(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) {
    return Math.max(0, Math.round(Number(s)));
  }
  const parts = s.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  return 0;
}

function pickBestTranscriptTag(itemXml) {
  const candidates = [];
  const re = /<podcast:transcript\b([^>]*?)\/?>/gi;
  let m;
  while ((m = re.exec(itemXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (!attrs.url) continue;
    const type = (attrs.type || '').toLowerCase();
    const urlLower = attrs.url.toLowerCase();
    let score = 0;
    if (type.includes('srt') || type.includes('subrip') || urlLower.endsWith('.srt')) score = 50;
    else if (type.includes('vtt') || urlLower.endsWith('.vtt')) score = 45;
    else if (type.includes('json') || urlLower.endsWith('.json')) score = 40;
    else if (type.includes('text/plain') || urlLower.endsWith('.txt')) score = 30;
    else if (type.includes('html') || urlLower.endsWith('.html')) score = 5;
    else score = 20;
    candidates.push({ url: attrs.url, type: attrs.type || '', score });
  }
  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length > 0 && candidates[0].score >= 20) {
    return { transcriptUrl: candidates[0].url, transcriptType: candidates[0].type };
  }
  return { transcriptUrl: null, transcriptType: null };
}

function extractEnclosure(itemXml) {
  // Standard RSS <enclosure url="..." type="..." length="..." />
  const encRe = /<enclosure\b([^>]*?)\/?>/gi;
  let m;
  while ((m = encRe.exec(itemXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (!attrs.url) continue;
    const type = (attrs.type || 'audio/mpeg').toLowerCase();
    if (type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(attrs.url)) {
      return {
        audioUrl: attrs.url,
        audioType: attrs.type || 'audio/mpeg',
        audioBytes: Number(attrs.length) > 0 ? Number(attrs.length) : 0,
      };
    }
  }

  // Fallback: <media:content url="..." type="audio/..." />
  const mediaRe = /<media:content\b([^>]*?)\/?>/gi;
  while ((m = mediaRe.exec(itemXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (!attrs.url) continue;
    const type = (attrs.type || '').toLowerCase();
    if (type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(attrs.url)) {
      return {
        audioUrl: attrs.url,
        audioType: attrs.type || 'audio/mpeg',
        audioBytes: Number(attrs.filesize) > 0 ? Number(attrs.filesize) : 0,
      };
    }
  }

  // Fallback: Atom <link rel="enclosure" href="..." type="audio/..." />
  const linkRe = /<link\b([^>]*?)\/?>/gi;
  while ((m = linkRe.exec(itemXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (attrs.rel === 'enclosure' && attrs.href) {
      return {
        audioUrl: attrs.href,
        audioType: attrs.type || 'audio/mpeg',
        audioBytes: Number(attrs.length) > 0 ? Number(attrs.length) : 0,
      };
    }
  }

  return null;
}

function extractArtwork(xml) {
  const itunesImg = xml.match(/<itunes:image\b([^>]*?)\/?>/i);
  if (itunesImg) {
    const attrs = parseAttributes(itunesImg[1]);
    if (attrs.href) return attrs.href;
  }
  const imgTag = xml.match(/<image\b[^>]*>[\s\S]*?<url>([\s\S]*?)<\/url>[\s\S]*?<\/image>/i);
  if (imgTag && imgTag[1]) {
    return stripHtml(imgTag[1]);
  }
  return '';
}

export function parsePodcastRss(xmlText, feedUrl) {
  const isAtom = /<feed\b/i.test(xmlText) && !/<channel\b/i.test(xmlText);
  const itemPattern = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  // Extract channel header before first item/entry
  const firstItemIdx = xmlText.search(isAtom ? /<entry\b/i : /<item\b/i);
  const headerXml = firstItemIdx >= 0 ? xmlText.slice(0, firstItemIdx) : xmlText;

  const title = extractTagText(headerXml, ['title']) || 'Untitled Podcast';
  const author = extractTagText(headerXml, ['itunes:author', 'dc:creator', 'author', 'managingEditor']);
  const description = extractTagText(headerXml, ['itunes:summary', 'description', 'subtitle']).slice(0, 600);
  const artworkUrl = extractArtwork(headerXml);

  const episodes = [];
  let match;
  while ((match = itemPattern.exec(xmlText)) !== null && episodes.length < 50) {
    const itemXml = match[1];
    const enclosure = extractEnclosure(itemXml);
    if (!enclosure) continue;

    const epTitle = extractTagText(itemXml, ['title', 'itunes:title']) || 'Untitled Episode';
    const guid = extractTagText(itemXml, ['guid', 'id']) || enclosure.audioUrl;
    const pubDateRaw = extractTagText(itemXml, ['pubDate', 'published', 'updated']);
    let pubDateIso = '';
    if (pubDateRaw) {
      const parsedTs = Date.parse(pubDateRaw);
      pubDateIso = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : pubDateRaw;
    }
    const durationSec = parseDurationToSec(extractTagText(itemXml, ['itunes:duration', 'duration']));
    const epDesc = extractTagText(itemXml, ['itunes:summary', 'description', 'content:encoded', 'summary']).slice(
      0,
      420
    );
    const { transcriptUrl, transcriptType } = pickBestTranscriptTag(itemXml);

    episodes.push({
      guid: guid.slice(0, 300),
      title: epTitle.slice(0, 200),
      pubDate: pubDateIso,
      durationSec,
      description: epDesc,
      audioUrl: enclosure.audioUrl,
      audioType: enclosure.audioType,
      audioBytes: enclosure.audioBytes,
      transcriptUrl,
      transcriptType,
    });
  }

  return {
    feedUrl,
    title: title.slice(0, 200),
    author: author.slice(0, 120),
    description,
    artworkUrl,
    episodes,
  };
}
