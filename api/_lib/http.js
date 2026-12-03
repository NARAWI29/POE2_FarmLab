'use strict';
// Shared helpers for the Vercel serverless functions in /api.
// Files under api/_lib are not exposed as routes (leading underscore).

const USER_AGENT = process.env.UPSTREAM_USER_AGENT || 'ExileFarmLab/2.0 (PoE2 farming tracker)';

/** Cache presets. s-maxage applies to the Vercel CDN, max-age to the browser. */
const CACHE = {
  none: 'no-store',
  short: 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600',
  leagues: 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
  exchange: 'public, max-age=120, s-maxage=900, stale-while-revalidate=3600',
  static: 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
};

class UpstreamError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function fetchUpstream(url, { timeoutMs = 9000, accept = 'application/json' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: controller.signal,
    });
    return response;
  } catch (error) {
    throw new UpstreamError(error.name === 'AbortError' ? 'Upstream timeout' : 'Upstream unreachable', 504);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, options) {
  const response = await fetchUpstream(url, options);
  if (!response.ok) throw new UpstreamError(`Upstream HTTP ${response.status}`, response.status);
  const type = response.headers.get('content-type') || '';
  if (!type.includes('json')) throw new UpstreamError('Upstream did not return JSON', 502);
  return response.json();
}

function send(res, status, body, cacheControl) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', status >= 400 ? CACHE.none : cacheControl || CACHE.none);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function sendError(res, error) {
  const upstream = error instanceof UpstreamError;
  const status = upstream ? (error.status === 404 ? 404 : 502) : error.status || 500;
  send(res, status, { error: error.message || 'Internal error', upstreamStatus: upstream ? error.status : undefined });
}

function queryOf(req) {
  // Vercel populates req.query; fall back to parsing the URL for local tests.
  if (req.query && typeof req.query === 'object') return req.query;
  return Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
}

function onlyGet(req, res) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    send(res, 405, { error: 'Method not allowed' });
    return false;
  }
  return true;
}

/** League names: letters, digits, spaces and a few punctuation marks; max 80 chars. */
const LEAGUE_RE = /^[\p{L}\p{N} '()\-.:]{1,80}$/u;
function validLeague(value) {
  return typeof value === 'string' && LEAGUE_RE.test(value);
}

module.exports = { USER_AGENT, CACHE, UpstreamError, fetchUpstream, fetchJson, send, sendError, queryOf, onlyGet, validLeague };
