import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { createPublicKey, randomBytes, verify as verifySignature } from 'node:crypto';

const { Pool } = pg;
let pool;
let usernameSchemaReady;
let newsCache = { expiresAt: 0, entries: [] };
let spotlightCache = { expiresAt: 0, games: [] };
let googleJwksCache = { expiresAt: 0, keys: [] };
let igdbTokenCache = { expiresAt: 0, token: '' };

const NEWS_FEEDS = [
  { name: 'Vandal', url: 'https://vandal.elespanol.com/xml.cgi', host: 'vandal.elespanol.com' },
  { name: 'Hobby Consolas', url: 'https://www.hobbyconsolas.com/rss', host: 'www.hobbyconsolas.com' }
];

function database() {
  if (!process.env.DATABASE_URL) throw new Error('Falta configurar DATABASE_URL.');
  pool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });
  return pool;
}

function ensureUsernameSchema() {
  usernameSchemaReady ??= (async () => {
    const db = database();
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT');
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image_url TEXT');
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT \'user\'');
    await db.query("UPDATE users SET username = 'Jugador-' || id::text WHERE username IS NULL OR btrim(username) = ''");
    await db.query('ALTER TABLE users ALTER COLUMN username SET NOT NULL');
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (LOWER(username))');
    const adminEmail = 'admin@savepoint.com';
    const adminHash = await bcrypt.hash('admin17', 12);
    await db.query(
      `INSERT INTO users (email, username, password_hash, role, profile_image_url)
       VALUES ($1, $2, $3, 'admin', NULL)
       ON CONFLICT (email) DO NOTHING`,
      [adminEmail, 'admin', adminHash]
    );
  })().catch((error) => {
    usernameSchemaReady = null;
    throw error;
  });
  return usernameSchemaReady;
}

function response(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) };
}

function decodeJwtPart(value) {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

function repairFeedText(value) {
  let text = String(value ?? '');
  if (/[ÃÂ]/.test(text)) {
    try { text = Buffer.from(text, 'latin1').toString('utf8'); } catch {}
  }
  return text
    .replaceAll('llegar�', 'llegará')
    .replaceAll('m�viles', 'móviles')
    .replaceAll('an�lisis', 'análisis')
    .replaceAll('nominaci�n', 'nominación')
    .replaceAll('videoj�', 'videojue');
}

async function googleIdentity(credential) {
  if (!process.env.GOOGLE_CLIENT_ID) throw new Error('Google no está configurado todavía.');
  const parts = String(credential ?? '').split('.');
  if (parts.length !== 3) throw new Error('La credencial de Google no es válida.');
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (header.alg !== 'RS256' || (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') || claims.aud !== process.env.GOOGLE_CLIENT_ID || !claims.email_verified || Number(claims.exp) <= Math.floor(Date.now() / 1000)) {
    throw new Error('No se pudo verificar la cuenta de Google.');
  }
  if (googleJwksCache.expiresAt <= Date.now()) {
    const result = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(8000) });
    if (!result.ok) throw new Error('No se pudieron consultar las claves de Google.');
    const cacheControl = result.headers.get('cache-control') ?? '';
    const maxAge = Number(cacheControl.match(/max-age=(\d+)/i)?.[1] ?? 3600);
    googleJwksCache = { expiresAt: Date.now() + maxAge * 1000, keys: (await result.json()).keys ?? [] };
  }
  const jwk = googleJwksCache.keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error('La clave de Google ha caducado; inténtalo de nuevo.');
  const valid = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  if (!valid) throw new Error('La firma de Google no es válida.');
  return { email: String(claims.email).trim().toLowerCase(), name: String(claims.name ?? 'Jugador').trim(), profileImage: claims.picture ? String(claims.picture) : null };
}

function decodeXmlEntities(value) {
  return repairFeedText(String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);|&#x([\da-f]+);|&(amp|lt|gt|quot|apos);/gi, (entity, decimal, hex, named) => {
      if (decimal || hex) {
        const codePoint = Number.parseInt(decimal ?? hex, hex ? 16 : 10);
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
      }
      return {
        amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
        lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•'
      }[named.toLowerCase()] ?? entity;
    }))
}

function decodeFeedXml(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function rssField(item, tag) {
  const escapedTag = tag.replace(':', '\\:');
  const match = item.match(new RegExp(`<${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`, 'i'));
  return match ? decodeXmlEntities(match[1]).trim() : '';
}

function parseNewsFeed(xml, source) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].flatMap(([, item]) => {
    const title = rssField(item, 'title');
    const url = rssField(item, 'link');
    const descriptionHtml = rssField(item, 'description');
    const category = rssField(item, 'category');
    const publishedAt = rssField(item, 'pubDate');
    const timestamp = Date.parse(publishedAt);
    if (!title || !url || !Number.isFinite(timestamp) || timestamp < Date.now() - 30 * 24 * 60 * 60 * 1000) return [];
    if (source.name === 'Hobby Consolas' && category.toLowerCase() !== 'juegos') return [];

    let articleUrl;
    try { articleUrl = new URL(url); } catch { return []; }
    if (articleUrl.protocol !== 'https:' || articleUrl.hostname !== source.host) return [];

    const enclosure = item.match(/<(?:enclosure|media:content)\b[^>]*\burl=["']([^"']+)["']/i);
    const inlineImage = descriptionHtml.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
    const image = decodeXmlEntities(enclosure?.[1] ?? inlineImage?.[1] ?? '');
    const description = descriptionHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
    const isAnalysis = source.name === 'Hobby Consolas' && /\banálisis\b/i.test(title);
    return [{ id: `${source.name}-${articleUrl.pathname}`, title, subtitle: isAnalysis ? `${source.name} · Análisis` : source.name, section: isAnalysis ? 'analysis' : 'news', description, image, url: articleUrl.href, publishedAt }];
  });
}

async function gamingNews() {
  if (newsCache.expiresAt > Date.now()) return newsCache.entries;
  const feeds = await Promise.allSettled(NEWS_FEEDS.map(async (source) => {
    const result = await fetch(source.url, {
      headers: { accept: 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(12000)
    });
    if (!result.ok) throw new Error(`Feed ${source.name} respondió ${result.status}.`);
    return parseNewsFeed(decodeFeedXml(await result.arrayBuffer()), source);
  }));
  const entries = [...new Map(feeds
    .flatMap((feed) => feed.status === 'fulfilled' ? feed.value : [])
    .map((entry) => [entry.url, entry])).values()];
  entries.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
  if (entries.length) {
    newsCache = { expiresAt: Date.now() + 5 * 60 * 1000, entries: entries.slice(0, 24) };
  } else {
    newsCache.expiresAt = Date.now() + 60 * 1000;
  }
  return newsCache.entries;
}

// --- Eventos y directos: titulares recientes de Google News por evento ---
const GAMING_EVENTS = [
  { id: 'state-of-play', name: 'State of Play', brand: 'PlayStation', query: '"State of Play" PlayStation', season: 'Varias emisiones al año, sin fecha fija', months: null, url: 'https://blog.playstation.com/' },
  { id: 'nintendo-direct', name: 'Nintendo Direct', brand: 'Nintendo', query: '"Nintendo Direct"', season: 'Varias emisiones al año; se anuncian con pocos días de antelación', months: null, url: 'https://www.nintendo.com/nintendo-direct/' },
  { id: 'xbox-showcase', name: 'Xbox Showcase', brand: 'Xbox', query: '"Xbox Games Showcase" OR "Xbox Developer Direct" OR "Xbox Showcase"', season: 'Developer Direct en enero · Games Showcase en junio', months: [1, 6], url: 'https://news.xbox.com/' },
  { id: 'summer-game-fest', name: 'Summer Game Fest', brand: 'SGF', query: '"Summer Game Fest"', season: 'Principios de junio', months: [6], url: 'https://www.summergamefest.com/' },
  { id: 'gamescom', name: 'Gamescom', brand: 'Colonia', query: 'Gamescom "Opening Night Live" OR "Gamescom"', season: 'Finales de agosto', months: [8], url: 'https://www.gamescom.global/' },
  { id: 'tokyo-game-show', name: 'Tokyo Game Show', brand: 'TGS', query: '"Tokyo Game Show"', season: 'Finales de septiembre', months: [9], url: 'https://tgs.nikkeibp.co.jp/' },
  { id: 'the-game-awards', name: 'The Game Awards', brand: 'TGA', query: '"The Game Awards"', season: 'Diciembre', months: [11, 12], url: 'https://thegameawards.com/' }
];
let eventsCache = { expiresAt: 0, events: [] };

function parseGoogleNewsFeed(xml) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].flatMap(([, item]) => {
    const source = rssField(item, 'source');
    let title = rssField(item, 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const url = rssField(item, 'link');
    const publishedAt = rssField(item, 'pubDate');
    const timestamp = Date.parse(publishedAt);
    if (!title || !url.startsWith('https://') || !Number.isFinite(timestamp)) return [];
    return [{ id: rssField(item, 'guid') || url, title, source, url, publishedAt: new Date(timestamp).toISOString() }];
  });
}

async function gamingEvents() {
  if (eventsCache.expiresAt > Date.now()) return eventsCache.events;
  const results = await Promise.allSettled(GAMING_EVENTS.map(async (event) => {
    const url = new URL('https://news.google.com/rss/search');
    url.searchParams.set('q', `${event.query} when:30d`);
    url.searchParams.set('hl', 'es');
    url.searchParams.set('gl', 'ES');
    url.searchParams.set('ceid', 'ES:es');
    const result = await fetch(url, { headers: { accept: 'application/rss+xml, application/xml' }, signal: AbortSignal.timeout(10000) });
    if (!result.ok) throw new Error(`Google News respondió ${result.status}.`);
    return parseGoogleNewsFeed(decodeFeedXml(await result.arrayBuffer()))
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      .slice(0, 4);
  }));
  const events = GAMING_EVENTS.map(({ query, ...event }, index) => ({
    ...event,
    headlines: results[index].status === 'fulfilled' ? results[index].value : []
  }));
  const anyHeadlines = events.some((event) => event.headlines.length);
  eventsCache = { expiresAt: Date.now() + (anyHeadlines ? 90 : 5) * 60 * 1000, events };
  return events;
}

// --- The Game Awards: ganadores (o nominados) leídos de Wikipedia, en caché un mes ---
let awardsMemoryCache = null;

async function ensureCacheTable() {
  await database().query('CREATE TABLE IF NOT EXISTS app_cache (key TEXT PRIMARY KEY, data JSONB NOT NULL, fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
}

// Plantillas cuyo texto visible es su último parámetro: {{color|black|Players' Voice}} → Players' Voice
const WIKI_TEXT_TEMPLATES = /^(?:color|colour|nowrap|center|centre|small|big|resize|font color|lang|abbr|sort|nobold)$/i;

function stripWikiTemplates(text) {
  let current = text;
  // Se resuelven de dentro hacia fuera hasta que no queden plantillas anidadas.
  for (let guard = 0; guard < 10 && /\{\{[^{}]*\}\}/.test(current); guard += 1) {
    current = current.replace(/\{\{([^{}]*)\}\}/g, (_, body) => {
      const [name, ...params] = body.split('|');
      const cleanName = name.trim();
      if (/^(?:double[- ]dagger|dagger|‡)$/i.test(cleanName)) return '‡';
      if (WIKI_TEXT_TEMPLATES.test(cleanName) && params.length) return params.at(-1).replace(/^\s*\w+\s*=\s*/, '');
      return '';
    });
  }
  return current.replace(/\{\{|\}\}/g, '');
}

function cleanWikiText(value) {
  return stripWikiTemplates(String(value ?? '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'))
    .replace(/'{2,}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripCellAttributes(value) {
  return value.replace(/^[^[\]|]*=\s*"[^"]*"[^[\]|]*\|(?!\|)/, '');
}

function parseAwardEntry(line) {
  const text = cleanWikiText(line.replace(/^\*+\s*/, '')).replace(/[‡†]/g, '').trim();
  const [title, ...by] = text.split(/\s+[–—-]\s+/);
  return { title: title.trim(), by: by.join(' – ').trim() || null };
}

function parseGameAwards(wikitext) {
  const start = wikitext.search(/==\s*Winners and nominees\s*==/i);
  if (start < 0) return null;
  const tableStart = wikitext.indexOf('{|', start);
  const tableEnd = wikitext.indexOf('\n|}', tableStart);
  if (tableStart < 0 || tableEnd < 0) return null;
  const headers = [];
  const cells = [];
  for (const rawLine of wikitext.slice(tableStart, tableEnd).split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('!')) {
      for (const part of line.slice(1).split('!!')) headers.push(cleanWikiText(stripCellAttributes(part.trim())));
    } else if (line.startsWith('|') && !/^\|[-}+]/.test(line)) {
      const content = stripCellAttributes(line.slice(1).trim());
      cells.push(content ? [content] : []);
    } else if (line.startsWith('*') && cells.length) {
      cells.at(-1).push(line);
    }
  }
  const categories = headers.slice(0, cells.length).map((name, index) => {
    const lines = cells[index].filter((line) => line.startsWith('*'));
    const winnerLine = lines.find((line) => /^\*[^*]/.test(line) && (line.includes("'''") || /‡|dagger/i.test(line)));
    const nominees = lines.filter((line) => line !== winnerLine).map(parseAwardEntry).filter((entry) => entry.title);
    return { name, winner: winnerLine ? parseAwardEntry(winnerLine) : null, nominees: nominees.slice(0, 6) };
  }).filter((category) => category.name && (category.winner || category.nominees.length));
  if (!categories.length) return null;
  return { categories: categories.slice(0, 32), status: categories.some((category) => category.winner) ? 'winners' : 'nominees' };
}

async function fetchGameAwards() {
  const currentYear = new Date().getFullYear();
  for (const year of [currentYear, currentYear - 1]) {
    const url = new URL('https://en.wikipedia.org/w/api.php');
    for (const [key, value] of Object.entries({ action: 'parse', page: `The Game Awards ${year}`, prop: 'wikitext', format: 'json', formatversion: '2', redirects: '1' })) url.searchParams.set(key, value);
    const result = await fetch(url, { headers: { 'user-agent': 'TierlistGamesApp/1.0 (personal project)' }, signal: AbortSignal.timeout(12000) });
    if (!result.ok) continue;
    const data = await result.json();
    const parsed = data.parse?.wikitext ? parseGameAwards(data.parse.wikitext) : null;
    if (!parsed) continue;
    if (process.env.RAWG_API_KEY) {
      const titles = [...new Set(parsed.categories.slice(0, 14).map((category) => (category.winner ?? category.nominees[0])?.title).filter(Boolean))];
      const covers = await Promise.allSettled(titles.map((title) => rawg('games', { search: title, page_size: '1' })));
      const coverByTitle = new Map(titles.map((title, index) => [title, covers[index].status === 'fulfilled' ? covers[index].value.results?.[0]?.background_image ?? null : null]));
      for (const category of parsed.categories) {
        if (category.winner) category.winner.image = coverByTitle.get(category.winner.title) ?? null;
        category.nominees.forEach((entry) => { entry.image = coverByTitle.get(entry.title) ?? null; });
      }
    }
    return { year, ...parsed, source: `https://en.wikipedia.org/wiki/The_Game_Awards_${year}` };
  }
  return null;
}

function awardsTtl() {
  // En noviembre y diciembre (nominaciones y gala) se revisa cada 12 horas; el resto del año, una vez al mes.
  const month = new Date().getMonth() + 1;
  return (month >= 11 ? 12 * 60 * 60 : 30 * 24 * 60 * 60) * 1000;
}

async function gameAwards() {
  if (awardsMemoryCache && Date.now() - Date.parse(awardsMemoryCache.fetchedAt) < awardsTtl()) return awardsMemoryCache;
  let stored = null;
  try {
    await ensureCacheTable();
    const result = await database().query("SELECT data, fetched_at AS \"fetchedAt\" FROM app_cache WHERE key = 'game-awards-v2'");
    if (result.rowCount) stored = { ...result.rows[0].data, fetchedAt: new Date(result.rows[0].fetchedAt).toISOString() };
  } catch (error) {
    console.error(error);
  }
  if (stored && Date.now() - Date.parse(stored.fetchedAt) < awardsTtl()) {
    awardsMemoryCache = stored;
    return stored;
  }
  try {
    const fresh = await fetchGameAwards();
    if (fresh) {
      const fetchedAt = new Date().toISOString();
      await database().query(
        "INSERT INTO app_cache (key, data, fetched_at) VALUES ('game-awards-v2', $1, $2) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, fetched_at = EXCLUDED.fetched_at",
        [JSON.stringify(fresh), fetchedAt]
      ).catch((error) => console.error(error));
      awardsMemoryCache = { ...fresh, fetchedAt };
      return awardsMemoryCache;
    }
  } catch (error) {
    console.error(error);
  }
  return stored;
}

async function randomGameSpotlight() {
  if (spotlightCache.expiresAt <= Date.now()) {
    const featuredSearches = [
      'Destiny 2',
      'Persona 5 Royal',
      'Silent Hill 2 Remake',
      'God of War Ragnarök',
      'Marvel’s Spider-Man 2',
      'Alan Wake 2',
      'The Last of Us Part I',
      'Call of Duty: Black Ops III',
      'Death Stranding 2: On the Beach',
      'Marvel’s Lobezno',
      'NieR: Automata',
      'Helldivers 2',
      'Bloodborne',
      'Cyberpunk 2077',
      'Grand Theft Auto VI',
      'Red Dead Redemption 2',
      'Dark Souls'
    ];
    const featuredResults = await Promise.allSettled(featuredSearches.map((search) => rawg('games', { search, page_size: '3' })));
    const featuredGames = featuredResults.flatMap((result) => result.status === 'fulfilled'
      ? (result.value.results ?? []).filter((game) => game.background_image).slice(0, 2)
      : []);
    const uniqueGames = [...new Map(featuredGames.map((game) => [String(game.id), game])).values()];
    let games;
    try {
      const data = uniqueGames.length ? { results: uniqueGames } : await rawg('games', { ordering: '-added', page_size: '40' });
      games = (data.results ?? []).filter((game) => game.background_image).map((game) => ({
        id: String(game.id),
        name: game.name,
        slug: game.slug,
        backgroundImage: game.background_image,
        released: game.released,
        rating: game.rating
      }));
    } catch (error) {
      if (!process.env.IGDB_CLIENT_ID || !process.env.IGDB_CLIENT_SECRET) throw error;
      const results = await igdbRequest('fields name,slug,cover.url,first_release_date,rating; where cover != null & rating != null; sort rating desc; limit 40;');
      games = normalizeIgdbGames(results).filter((game) => game.background_image).map((game) => ({
        id: game.id,
        name: game.name,
        slug: game.slug,
        url: game.url,
        source: 'IGDB',
        backgroundImage: game.background_image,
        released: game.released,
        rating: game.rating
      }));
    }
    spotlightCache = {
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      games
    };
  }
  const games = spotlightCache.games;
  return games.length ? games[Math.floor(Math.random() * games.length)] : null;
}

function tokenFor(user) {
  if (!process.env.JWT_SECRET) throw new Error('Falta configurar JWT_SECRET.');
  return jwt.sign({ sub: String(user.id), email: user.email, username: user.username, role: user.role ?? 'user' }, process.env.JWT_SECRET, { expiresIn: '14d' });
}

function getUser(event) {
  const token = event.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token || !process.env.JWT_SECRET) return null;
  try { return jwt.verify(token, process.env.JWT_SECRET); } catch { return null; }
}

async function isAdmin(user) {
  const result = await database().query('SELECT role FROM users WHERE id = $1', [user.sub]);
  return result.rows[0]?.role === 'admin';
}

async function rawg(path, params = {}) {
  if (!process.env.RAWG_API_KEY) throw new Error('Falta configurar RAWG_API_KEY para buscar videojuegos.');
  const url = new URL(`https://api.rawg.io/api/${path}`);
  url.searchParams.set('key', process.env.RAWG_API_KEY);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const result = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!result.ok) throw new Error(`RAWG respondió con estado ${result.status}.`);
  return result.json();
}

async function igdbAccessToken() {
  const clientId = process.env.IGDB_CLIENT_ID;
  const clientSecret = process.env.IGDB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Falta configurar IGDB_CLIENT_ID e IGDB_CLIENT_SECRET para activar la búsqueda alternativa.');
  }
  if (igdbTokenCache.expiresAt > Date.now() + 60000) return igdbTokenCache.token;

  const credentials = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'client_credentials'
  });
  const result = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: credentials,
    signal: AbortSignal.timeout(10000)
  });
  if (!result.ok) throw new Error(`Twitch OAuth respondió con estado ${result.status}.`);
  const data = await result.json();
  if (!data.access_token || !Number.isFinite(Number(data.expires_in))) {
    throw new Error('Twitch OAuth devolvió una respuesta de autenticación no válida.');
  }
  igdbTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in) * 1000
  };
  return igdbTokenCache.token;
}

async function igdbRequest(query) {
  const clientId = process.env.IGDB_CLIENT_ID;
  const accessToken = await igdbAccessToken();
  const result = await fetch('https://api.igdb.com/v4/games', {
    method: 'POST',
    headers: {
      'Client-ID': clientId,
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'text/plain'
    },
    body: query,
    signal: AbortSignal.timeout(10000)
  });
  if (!result.ok) throw new Error(`IGDB respondió con estado ${result.status}.`);
  return result.json();
}

function normalizeIgdbGames(games) {
  return games.filter((game) => game.name).map((game) => {
    const coverUrl = game.cover?.url;
    const backgroundImage = coverUrl
      ? coverUrl.replace(/^\/\//, 'https://').replace('/t_thumb/', '/t_cover_big/')
      : null;
    const releaseDate = Number(game.first_release_date);
    return {
      id: `igdb:${game.id}`,
      name: game.name,
      slug: game.slug,
      url: game.url ?? (game.slug ? `https://www.igdb.com/games/${encodeURIComponent(game.slug)}` : null),
      background_image: backgroundImage,
      released: Number.isFinite(releaseDate) && releaseDate > 0
        ? new Date(releaseDate * 1000).toISOString().slice(0, 10)
        : null,
      rating: game.rating == null ? null : Number(game.rating) / 20,
      genres: game.genres?.map((genre) => genre.name) ?? []
    };
  });
}

async function searchIgdbGames(search) {
  const escapedSearch = search.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
  const games = await igdbRequest(
    `fields name,slug,url,cover.url,first_release_date,rating,genres.name; search "${escapedSearch}"; limit 8;`
  );
  return normalizeIgdbGames(games);
}

async function searchGames(search) {
  let rawgError;
  try {
    const data = await rawg('games', { search, page_size: '8' });
    const results = (data.results ?? []).map((game) => ({
      id: String(game.id),
      name: game.name,
      background_image: game.background_image,
      released: game.released,
      rating: game.rating,
      genres: game.genres?.map((genre) => genre.name) ?? []
    }));
    if (results.length) return results;
    if (!process.env.IGDB_CLIENT_ID && !process.env.IGDB_CLIENT_SECRET) return results;
  } catch (error) {
    rawgError = error;
  }

  try {
    return await searchIgdbGames(search);
  } catch (igdbError) {
    if (igdbError.message.startsWith('Falta configurar')) throw igdbError;
    throw new Error(`No se pudo buscar en RAWG ni en IGDB. RAWG: ${rawgError?.message ?? 'sin resultados'}. IGDB: ${igdbError.message}`);
  }
}

const MOVIE_STATUSES = ['Por ver', 'Viendo', 'Vista', 'Abandonada'];
const MOVIE_COLUMNS = 'id, movie_id AS "movieId", media_type AS "mediaType", title, poster, released, director, genre, overview, seasons, current_season AS "currentSeason", rating, status, favorite, rewatched, recommended, notes';
const TMDB_IMAGE = 'https://image.tmdb.org/t/p/w342';

// Los identificadores llevan el tipo en el prefijo: tmdb: / itunes: (películas), tmdb-tv: / itunes-tv: (series).
function mediaTypeFromId(id) {
  return /^(?:tmdb|itunes)-tv:/.test(String(id)) ? 'tv' : 'movie';
}
let moviesSchemaReady;

function ensureMoviesTable() {
  moviesSchemaReady ??= database().query(`
    CREATE TABLE IF NOT EXISTS movie_entries (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      movie_id TEXT NOT NULL,
      title TEXT NOT NULL,
      poster TEXT,
      released DATE,
      director TEXT,
      genre TEXT,
      overview TEXT,
      rating SMALLINT CHECK (rating BETWEEN 1 AND 10),
      status TEXT NOT NULL DEFAULT 'Por ver' CHECK (status IN ('Por ver', 'Viendo', 'Vista', 'Abandonada')),
      favorite BOOLEAN NOT NULL DEFAULT FALSE,
      rewatched BOOLEAN NOT NULL DEFAULT FALSE,
      recommended BOOLEAN NOT NULL DEFAULT FALSE,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, movie_id)
    )
  `).then(() => database().query('CREATE INDEX IF NOT EXISTS movie_entries_user_created_idx ON movie_entries (user_id, created_at DESC)'))
    .then(() => database().query("ALTER TABLE movie_entries ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'movie'"))
    .then(() => database().query('ALTER TABLE movie_entries ADD COLUMN IF NOT EXISTS seasons SMALLINT'))
    .then(() => database().query('ALTER TABLE movie_entries ADD COLUMN IF NOT EXISTS current_season SMALLINT'))
    .catch((error) => {
      moviesSchemaReady = null;
      throw error;
    });
  return moviesSchemaReady;
}

function tmdbRequest(path, params = {}) {
  const key = process.env.TMDB_API_KEY;
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set('language', 'es-ES');
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers = {};
  // Las claves v4 son tokens largos (Bearer); las v3 son cortas y van por query.
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  return fetch(url, { headers, signal: AbortSignal.timeout(10000) }).then((result) => {
    if (!result.ok) throw new Error(`TMDB respondió con estado ${result.status}.`);
    return result.json();
  });
}

async function searchTmdb(search, type) {
  const data = await tmdbRequest(type === 'tv' ? 'search/tv' : 'search/movie', { query: search, include_adult: 'false' });
  return (data.results ?? []).slice(0, 12).map((entry) => ({
    id: `${type === 'tv' ? 'tmdb-tv' : 'tmdb'}:${entry.id}`,
    mediaType: type,
    title: type === 'tv' ? (entry.name || entry.original_name) : (entry.title || entry.original_title),
    poster: entry.poster_path ? `${TMDB_IMAGE}${entry.poster_path}` : null,
    released: (type === 'tv' ? entry.first_air_date : entry.release_date) || null,
    director: null,
    genre: null,
    overview: entry.overview || null,
    seasons: null,
    source: 'TMDB'
  }));
}

// Ficha completa de TMDB al añadir: director o creador, género y número de temporadas.
async function tmdbDetails(movieId) {
  const match = String(movieId).match(/^tmdb(-tv)?:(\d+)$/);
  if (!match || !process.env.TMDB_API_KEY) return null;
  const isTv = Boolean(match[1]);
  const data = await tmdbRequest(`${isTv ? 'tv' : 'movie'}/${match[2]}`, isTv ? {} : { append_to_response: 'credits' });
  return {
    director: isTv
      ? (data.created_by ?? []).map((person) => person.name).slice(0, 2).join(', ') || null
      : (data.credits?.crew ?? []).find((person) => person.job === 'Director')?.name ?? null,
    genre: data.genres?.[0]?.name ?? null,
    seasons: isTv ? data.number_of_seasons ?? null : null,
    overview: data.overview || null
  };
}

async function searchItunesMovies(search) {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', search);
  url.searchParams.set('media', 'movie');
  url.searchParams.set('entity', 'movie');
  url.searchParams.set('limit', '12');
  url.searchParams.set('country', 'ES');
  const result = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!result.ok) throw new Error(`iTunes respondió con estado ${result.status}.`);
  const data = await result.json();
  return (data.results ?? []).filter((movie) => movie.trackId && movie.trackName).map((movie) => ({
    id: `itunes:${movie.trackId}`,
    mediaType: 'movie',
    title: movie.trackName,
    poster: movie.artworkUrl100 ? movie.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : null,
    released: movie.releaseDate ? movie.releaseDate.slice(0, 10) : null,
    director: movie.artistName || null,
    genre: movie.primaryGenreName || null,
    overview: movie.longDescription || movie.shortDescription || null,
    seasons: null,
    source: 'iTunes'
  }));
}

// iTunes no tiene «series» como tal, sino temporadas: se agrupan por serie.
async function searchItunesShows(search) {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', search);
  url.searchParams.set('media', 'tvShow');
  url.searchParams.set('entity', 'tvSeason');
  url.searchParams.set('limit', '50');
  url.searchParams.set('country', 'ES');
  const result = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!result.ok) throw new Error(`iTunes respondió con estado ${result.status}.`);
  const data = await result.json();
  const shows = new Map();
  for (const season of data.results ?? []) {
    if (!season.artistId || !season.artistName) continue;
    const show = shows.get(season.artistId) ?? {
      id: `itunes-tv:${season.artistId}`,
      mediaType: 'tv',
      title: season.artistName,
      poster: null,
      released: null,
      director: null,
      genre: season.primaryGenreName || null,
      overview: null,
      seasons: 0,
      source: 'iTunes'
    };
    show.seasons += 1;
    const released = season.releaseDate ? season.releaseDate.slice(0, 10) : null;
    const isEarliest = Boolean(released) && (!show.released || released < show.released);
    if (isEarliest) show.released = released;
    if (season.artworkUrl100 && (isEarliest || !show.poster)) show.poster = season.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    if (isEarliest || !show.overview) show.overview = season.longDescription || show.overview;
    shows.set(season.artistId, show);
  }
  return [...shows.values()].slice(0, 12);
}

async function searchMovies(search, type = 'movie') {
  if (process.env.TMDB_API_KEY) {
    try {
      const results = await searchTmdb(search, type);
      if (results.length) return results;
    } catch (error) {
      console.error(error);
    }
  }
  return type === 'tv' ? searchItunesShows(search) : searchItunesMovies(search);
}

function validateMovieChanges(body) {
  const changes = {};
  if ('status' in body) {
    if (!MOVIE_STATUSES.includes(body.status)) return { error: 'El estado de la película no es válido.' };
    changes.status = body.status;
  }
  if ('rating' in body) {
    const rating = body.rating === null || body.rating === '' ? null : Number(body.rating);
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) return { error: 'La nota debe estar entre 1 y 10.' };
    changes.rating = rating;
  }
  for (const flag of ['favorite', 'rewatched', 'recommended']) {
    if (flag in body) {
      if (typeof body[flag] !== 'boolean') return { error: 'Valor no válido.' };
      changes[flag] = body[flag];
    }
  }
  if ('currentSeason' in body) {
    const season = body.currentSeason === null || body.currentSeason === '' ? null : Number(body.currentSeason);
    if (season !== null && (!Number.isInteger(season) || season < 1 || season > 200)) return { error: 'La temporada no es válida.' };
    changes.current_season = season;
  }
  if ('notes' in body) {
    const notes = String(body.notes ?? '');
    if (notes.length > 2000) return { error: 'Las notas admiten hasta 2000 caracteres.' };
    changes.notes = notes;
  }
  if (!Object.keys(changes).length) return { error: 'No hay cambios válidos.' };
  return { value: changes };
}

function optionalText(value, max) {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
}

async function ensureListsTable() {
  await database().query(`
    CREATE TABLE IF NOT EXISTS user_lists (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
      year SMALLINT CHECK (year BETWEEN 1900 AND 2200),
      sections JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_public BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await database().query('ALTER TABLE user_lists ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE');
  await database().query("ALTER TABLE user_lists ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'games'");
}

async function ensureBingoTable() {
  await database().query(`
    CREATE TABLE IF NOT EXISTS bingo_boards (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      tiles JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL
    )
  `);
  await database().query(
    `INSERT INTO bingo_boards (id, tiles)
     VALUES (1, (SELECT jsonb_agg(jsonb_build_object('text', '', 'image', '') ORDER BY slot) FROM generate_series(0, 24) AS slot))
     ON CONFLICT (id) DO NOTHING`
  );
}

function validateBingoTiles(input) {
  if (!Array.isArray(input) || input.length !== 25) return { error: 'El tablero debe tener exactamente 25 casillas.' };
  let totalImageBytes = 0;
  const tiles = [];
  for (const tile of input) {
    const text = String(tile?.text ?? '').trim();
    const image = String(tile?.image ?? '').trim();
    if (text.length > 160) return { error: 'Cada casilla admite hasta 160 caracteres.' };
    if (image.length > 420000) return { error: 'Una de las imágenes supera el tamaño permitido.' };
    if (image) {
      if (/^data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/]+=*$/i.test(image)) {
        totalImageBytes += Math.floor((image.length - image.indexOf(',') - 1) * 3 / 4);
      } else {
        if (image.length > 2048) return { error: 'Las direcciones de imagen no pueden superar 2048 caracteres.' };
        try {
          const url = new URL(image);
          if (url.protocol !== 'https:') return { error: 'Las imágenes enlazadas deben usar HTTPS.' };
        } catch {
          return { error: 'Una de las imágenes no tiene una dirección válida.' };
        }
      }
    }
    tiles.push({ text, image });
  }
  if (totalImageBytes > 3800000) return { error: 'El peso total de las imágenes del tablero no puede superar 3,8 MB.' };
  return { value: tiles };
}

function validateList(body) {
  const title = String(body.title ?? '').trim();
  const year = body.year === null || body.year === '' ? null : Number(body.year);
  if (!title || title.length > 120) return { error: 'El título debe tener entre 1 y 120 caracteres.' };
  if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2200)) {
    return { error: 'Introduce un año válido entre 1900 y 2200.' };
  }
  if (!Array.isArray(body.sections) || body.sections.length > 30) return { error: 'La lista puede tener hasta 30 secciones.' };

  const sections = [];
  for (const section of body.sections) {
    const name = String(section.name ?? '').trim();
    const icon = String(section.icon ?? '').trim().slice(0, 8);
    if (!name || name.length > 100 || !Array.isArray(section.items) || section.items.length > 100) {
      return { error: 'Revisa los nombres y las entradas de las secciones.' };
    }
    const items = [];
    for (const item of section.items) {
      const itemTitle = String(item.title ?? '').trim();
      const note = String(item.note ?? '').trim();
      if (!itemTitle || itemTitle.length > 160 || note.length > 200) {
        return { error: 'Cada juego necesita un nombre (máximo 160 caracteres); las notas admiten hasta 200.' };
      }
      const rawgId = item.rawgId ? String(item.rawgId) : null;
      if (rawgId && rawgId.length > 64) return { error: 'La referencia del videojuego no es válida.' };
      const movieId = item.movieId ? String(item.movieId) : null;
      if (movieId && movieId.length > 64) return { error: 'La referencia de la película no es válida.' };
      items.push({ title: itemTitle, note, ...(rawgId ? { rawgId } : {}), ...(movieId ? { movieId } : {}) });
    }
    sections.push({ name, icon, items });
  }

  return { value: { title, year, sections } };
}

async function handleApiEvent(event) {
  try {
    const path = new URL(event.rawUrl).pathname
      .replace(/^\/\.netlify\/functions\/api/, '')
      .replace(/^\/api/, '') || '/';
    const method = event.httpMethod;
    const body = event.body ? JSON.parse(event.body) : {};

    if (method === 'GET' && path === '/news') {
      return response(200, { news: await gamingNews() });
    }

    if (method === 'GET' && path === '/events') {
      return response(200, { events: await gamingEvents() });
    }

    if (method === 'GET' && path === '/awards') {
      const awards = await gameAwards();
      if (!awards) return response(200, { awards: null });
      const nextRefresh = new Date(Date.parse(awards.fetchedAt) + awardsTtl()).toISOString();
      return response(200, { awards: { ...awards, nextRefresh } });
    }

    if (method === 'GET' && path === '/spotlight') {
      return response(200, { game: await randomGameSpotlight() });
    }

    if (method === 'GET' && path === '/bingo') {
      await ensureBingoTable();
      const result = await database().query('SELECT tiles, updated_at::text AS "updatedAt" FROM bingo_boards WHERE id = 1');
      return response(200, result.rows[0]);
    }

    await ensureUsernameSchema();

    if (method === 'POST' && path === '/auth/register') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const username = String(body.username ?? '').trim();
      const password = String(body.password ?? '');
      if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 8 || !/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
        return response(400, { error: 'Introduce un correo válido, un nombre de usuario de 3 a 24 caracteres (letras, números, _ o -) y una contraseña de al menos 8 caracteres.' });
      }
      const passwordHash = await bcrypt.hash(password, 12);
      const result = await database().query(
        'INSERT INTO users (email, username, password_hash) VALUES ($1, $2, $3) RETURNING id, email, username, role, profile_image_url AS "profileImage"',
        [email, username, passwordHash]
      );
      const user = result.rows[0];
      return response(201, { token: tokenFor(user), user: { id: user.id, email: user.email, username: user.username, role: user.role, profileImage: user.profileImage } });
    }

    if (method === 'POST' && path === '/auth/login') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      if (!email || !password) {
        return response(400, { error: 'Introduce email y contraseña.' });
      }
      const result = await database().query('SELECT id, email, username, role, profile_image_url AS "profileImage", password_hash FROM users WHERE email = $1', [email]);
      if (!result.rowCount || !(await bcrypt.compare(password, result.rows[0].password_hash))) {
        return response(401, { error: 'Correo o contraseña incorrectos.' });
      }
      const user = result.rows[0];
      return response(200, { token: tokenFor(user), user: { id: user.id, email: user.email, username: user.username, role: user.role, profileImage: user.profileImage } });
    }

    if (method === 'POST' && path === '/auth/google') {
      const identity = await googleIdentity(body.credential);
      const existing = await database().query('SELECT id, email, username, role, profile_image_url AS "profileImage" FROM users WHERE email = $1', [identity.email]);
      let user = existing.rows[0];
      if (!user) {
        const base = identity.name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 15) || 'jugador';
        let username = base;
        let suffix = 1;
        while ((await database().query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [username])).rowCount) {
          username = `${base.slice(0, 24 - String(suffix).length - 1)}-${suffix}`;
          suffix += 1;
        }
        const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
        const result = await database().query(
          'INSERT INTO users (email, username, password_hash, profile_image_url) VALUES ($1, $2, $3, $4) RETURNING id, email, username, role, profile_image_url AS "profileImage"',
          [identity.email, username, passwordHash, identity.profileImage]
        );
        user = result.rows[0];
      }
      return response(200, { token: tokenFor(user), user: { id: user.id, email: user.email, username: user.username, role: user.role, profileImage: user.profileImage } });
    }

    if (method === 'GET' && path === '/public/lists') {
      await ensureListsTable();
      await ensureMoviesTable();
      const result = await database().query(`
        SELECT public_list.id::text AS id, public_list.user_id AS "userId", public_list.title, public_list.year, public_list.sections, public_list.kind,
          public_list.updated_at AS "updatedAt", public_list.is_public AS "isPublic",
          owner.username, owner.profile_image_url AS "profileImage",
          COALESCE((
            SELECT jsonb_agg(jsonb_build_object('rawgId', entry.rawg_id, 'backgroundImage', entry.background_image))
            FROM game_entries entry
            WHERE entry.user_id = public_list.user_id
              AND entry.background_image IS NOT NULL
              AND entry.rawg_id IN (
                SELECT item.value->>'rawgId'
                FROM jsonb_array_elements(public_list.sections) AS section(value)
                CROSS JOIN LATERAL jsonb_array_elements(section.value->'items') AS item(value)
              )
          ), '[]'::jsonb) AS covers
        FROM user_lists public_list
        JOIN users owner ON owner.id = public_list.user_id
        WHERE public_list.is_public = TRUE
        ORDER BY public_list.updated_at DESC, public_list.id DESC
      `);
      const lists = await Promise.all(result.rows.map(async (list) => {
        const sectionsSource = Array.isArray(list.sections) ? list.sections : [];
        if (list.kind === 'movies') {
          const movieIds = sectionsSource.flatMap((section) => Array.isArray(section.items) ? section.items : []).map((item) => String(item.movieId ?? '')).filter(Boolean);
          const metadata = movieIds.length
            ? await database().query('SELECT movie_id AS "movieId", media_type AS "mediaType", poster, rating, favorite, rewatched, recommended, notes FROM movie_entries WHERE user_id = $1 AND movie_id = ANY($2::text[])', [list.userId, movieIds])
            : { rows: [] };
          const metadataById = new Map(metadata.rows.map(({ poster, ...entry }) => [String(entry.movieId), entry]));
          const sections = sectionsSource.map((section) => ({
            ...section,
            items: (Array.isArray(section.items) ? section.items : []).map((item) => ({ ...item, gameMeta: item.movieId ? metadataById.get(String(item.movieId)) ?? null : null }))
          }));
          const covers = metadata.rows.filter((entry) => entry.poster).map((entry) => ({ movieId: entry.movieId, backgroundImage: entry.poster }));
          const { userId, ...publicList } = list;
          return { ...publicList, covers, sections };
        }
        const rawgIds = sectionsSource.flatMap((section) => Array.isArray(section.items) ? section.items : []).map((item) => String(item.rawgId ?? '')).filter(Boolean);
        const metadata = rawgIds.length
          ? await database().query('SELECT rawg_id AS "rawgId", rating, platinum, replayed, recommended, notes FROM game_entries WHERE user_id = $1 AND rawg_id = ANY($2::text[])', [list.userId, rawgIds])
          : { rows: [] };
        const metadataById = new Map(metadata.rows.map((entry) => [String(entry.rawgId), entry]));
        const sections = sectionsSource.map((section) => ({
          ...section,
          items: (Array.isArray(section.items) ? section.items : []).map((item) => ({ ...item, gameMeta: item.rawgId ? metadataById.get(String(item.rawgId)) ?? null : null }))
        }));
        const { userId, ...publicList } = list;
        return { ...publicList, sections };
      }));
      return response(200, { lists });
    }

    const user = getUser(event);
    if (!user) return response(401, { error: 'Inicia sesión para continuar.' });

    if (method === 'PUT' && path === '/bingo') {
      const validated = validateBingoTiles(body.tiles);
      if (validated.error) return response(400, { error: validated.error });
      if (typeof body.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(body.expectedUpdatedAt))) {
        return response(400, { error: 'La versión del tablero no es válida; vuelve a cargar la página.' });
      }
      await ensureBingoTable();
      const updated = await database().query(
        `UPDATE bingo_boards SET tiles = $1::jsonb, updated_at = NOW(), updated_by = $2
         WHERE id = 1 AND updated_at = $3::timestamptz
         RETURNING tiles, updated_at::text AS "updatedAt"`,
        [JSON.stringify(validated.value), user.sub, body.expectedUpdatedAt]
      );
      if (updated.rowCount) return response(200, updated.rows[0]);
      return response(409, { error: 'El tablero ha cambiado desde que lo abriste. Se ha cargado la versión más reciente; vuelve a aplicar tus cambios.' });
    }

    if (method === 'GET' && path === '/auth/me') {
      const result = await database().query('SELECT username, role, profile_image_url AS "profileImage" FROM users WHERE id = $1', [user.sub]);
      return response(200, { user: { id: user.sub, email: user.email, username: result.rows[0]?.username, role: result.rows[0]?.role ?? user.role ?? 'user', profileImage: result.rows[0]?.profileImage ?? null } });
    }

    if (method === 'PATCH' && path === '/auth/profile') {
      const username = String(body.username ?? '').trim();
      const imageValue = String(body.profileImage ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
        return response(400, { error: 'El nombre de usuario debe tener entre 3 y 24 caracteres (letras, números, _ o -).' });
      }
      if (imageValue.length > 2048) return response(400, { error: 'La URL de la foto no puede superar 2048 caracteres.' });
      let profileImage = null;
      if (imageValue) {
        try {
          const imageUrl = new URL(imageValue);
          if (imageUrl.protocol !== 'https:') throw new Error('invalid protocol');
          profileImage = imageUrl.toString();
        } catch {
          return response(400, { error: 'Introduce una URL válida de imagen que empiece por https://.' });
        }
      }
      const result = await database().query(
        'UPDATE users SET username = $1, profile_image_url = $2 WHERE id = $3 RETURNING id, email, username, role, profile_image_url AS "profileImage"',
        [username, profileImage, user.sub]
      );
      return result.rowCount ? response(200, { user: result.rows[0] }) : response(404, { error: 'No se encontró la cuenta.' });
    }

    if (method === 'PATCH' && path === '/auth/password') {
      const currentPassword = String(body.currentPassword ?? '');
      const newPassword = String(body.newPassword ?? '');
      if (newPassword.length < 8) return response(400, { error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
      const result = await database().query('SELECT password_hash FROM users WHERE id = $1', [user.sub]);
      if (!result.rowCount || !(await bcrypt.compare(currentPassword, result.rows[0].password_hash))) {
        return response(401, { error: 'La contraseña actual no coincide.' });
      }
      const passwordHash = await bcrypt.hash(newPassword, 12);
      await database().query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.sub]);
      return response(200, { ok: true });
    }

    if (method === 'GET' && path === '/search') {
      const query = new URL(event.rawUrl).searchParams.get('q')?.trim();
      if (!query) return response(200, { results: [] });
      return response(200, { results: await searchGames(query) });
    }

    if (method === 'GET' && path === '/movies/search') {
      const query = new URL(event.rawUrl).searchParams.get('q')?.trim();
      if (!query) return response(200, { results: [] });
      const type = new URL(event.rawUrl).searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      return response(200, { results: await searchMovies(query.slice(0, 120), type) });
    }

    if (path === '/movies' && ['GET', 'POST'].includes(method)) {
      await ensureMoviesTable();
      if (method === 'GET') {
        const result = await database().query(`SELECT ${MOVIE_COLUMNS} FROM movie_entries WHERE user_id = $1 ORDER BY created_at DESC`, [user.sub]);
        return response(200, { movies: result.rows });
      }
      const movieId = optionalText(body.id, 64);
      const title = optionalText(body.title, 200);
      if (!movieId || !title) return response(400, { error: 'Faltan los datos de la película.' });
      const poster = optionalText(body.poster, 2048);
      const released = /^\d{4}-\d{2}-\d{2}$/.test(String(body.released ?? '')) ? body.released : null;
      const mediaType = mediaTypeFromId(movieId);
      let details = null;
      try { details = await tmdbDetails(movieId); } catch (error) { console.error(error); }
      const bodySeasons = Number(body.seasons);
      const seasons = details?.seasons ?? (Number.isInteger(bodySeasons) && bodySeasons > 0 && bodySeasons <= 200 ? bodySeasons : null);
      const result = await database().query(
        `INSERT INTO movie_entries (user_id, movie_id, media_type, title, poster, released, director, genre, overview, seasons, current_season)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (user_id, movie_id) DO NOTHING
         RETURNING ${MOVIE_COLUMNS}`,
        [
          user.sub, movieId, mediaType, title, poster?.startsWith('https://') ? poster : null, released,
          details?.director ?? optionalText(body.director, 200), details?.genre ?? optionalText(body.genre, 80),
          optionalText(details?.overview ?? body.overview, 1200), mediaType === 'tv' ? seasons : null, mediaType === 'tv' ? 1 : null
        ]
      );
      if (!result.rowCount) return response(409, { error: mediaType === 'tv' ? 'Esa serie ya está en tu videoteca.' : 'Esa película ya está en tu videoteca.' });
      return response(201, { movie: result.rows[0] });
    }

    const movieMatch = path.match(/^\/movies\/([^/]+)$/);
    if (movieMatch && ['PATCH', 'DELETE'].includes(method)) {
      await ensureMoviesTable();
      const movieId = decodeURIComponent(movieMatch[1]);
      if (method === 'DELETE') {
        const result = await database().query('DELETE FROM movie_entries WHERE user_id = $1 AND movie_id = $2', [user.sub, movieId]);
        return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró la película.' });
      }
      const parsed = validateMovieChanges(body);
      if (parsed.error) return response(400, { error: parsed.error });
      const updates = Object.entries(parsed.value);
      const values = updates.map(([, value]) => value);
      const assignments = updates.map(([key], index) => `${key} = $${index + 1}`).join(', ');
      values.push(user.sub, movieId);
      const result = await database().query(
        `UPDATE movie_entries SET ${assignments} WHERE user_id = $${values.length - 1} AND movie_id = $${values.length} RETURNING id`,
        values
      );
      return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró la película.' });
    }

    const achievementsMatch = path.match(/^\/games\/([^/]+)\/achievements$/);
    if (method === 'GET' && achievementsMatch) {
      const gameId = decodeURIComponent(achievementsMatch[1]);
      if (gameId.startsWith('igdb:')) return response(200, { results: [] });
      const data = await rawg(`games/${encodeURIComponent(gameId)}/achievements`, { page_size: '10' });
      return response(200, { results: data.results ?? [] });
    }

    if (method === 'GET' && path === '/games') {
      const result = await database().query(
        'SELECT id, rawg_id AS "rawgId", name, background_image AS "backgroundImage", released, rating, status, platinum, replayed, recommended, notes FROM game_entries WHERE user_id = $1 ORDER BY created_at DESC',
        [user.sub]
      );
      return response(200, { games: result.rows });
    }

    if (path === '/lists' && ['GET', 'POST'].includes(method)) {
      await ensureListsTable();
      if (method === 'GET') {
        const result = await database().query(
          'SELECT id::text AS id, title, year, sections, kind, is_public AS "isPublic", updated_at AS "updatedAt" FROM user_lists WHERE user_id = $1 ORDER BY updated_at DESC, id DESC',
          [user.sub]
        );
        return response(200, { lists: result.rows });
      }
      const parsed = validateList(body);
      if (parsed.error) return response(400, { error: parsed.error });
      const { title, year, sections } = parsed.value;
      const isPublic = body.isPublic === true;
      const kind = body.kind === 'movies' ? 'movies' : 'games';
      const result = await database().query(
        'INSERT INTO user_lists (user_id, title, year, sections, is_public, kind) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id, title, year, sections, kind, is_public AS "isPublic", updated_at AS "updatedAt"',
        [user.sub, title, year, JSON.stringify(sections), isPublic, kind]
      );
      return response(201, { list: result.rows[0] });
    }

    if (method === 'GET' && path === '/admin/users') {
      if (!(await isAdmin(user))) return response(403, { error: 'No tienes permisos de administrador.' });
      const result = await database().query(
        'SELECT id, email, username, role, created_at AS "createdAt" FROM users ORDER BY created_at DESC'
      );
      return response(200, { users: result.rows });
    }

    if (method === 'PATCH' && path.startsWith('/admin/users/')) {
      if (!(await isAdmin(user))) return response(403, { error: 'No tienes permisos de administrador.' });
      const targetId = path.split('/')[3];
      if (!targetId) return response(400, { error: 'Falta el usuario objetivo.' });
      if (body.newPassword !== undefined) {
        const newPassword = String(body.newPassword);
        if (newPassword.length < 8 || newPassword.length > 128) return response(400, { error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const result = await database().query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, targetId]);
        return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró la cuenta.' });
      }
      if (!['admin', 'user'].includes(body.role)) return response(400, { error: 'El permiso indicado no es válido.' });
      if (String(targetId) === String(user.sub)) return response(400, { error: 'No puedes cambiar tus propios permisos.' });
      const result = await database().query('UPDATE users SET role = $1 WHERE id = $2', [body.role, targetId]);
      return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró la cuenta.' });
    }

    if (method === 'DELETE' && path.startsWith('/admin/users/')) {
      if (!(await isAdmin(user))) return response(403, { error: 'No tienes permisos de administrador.' });
      const targetId = path.split('/')[3];
      if (!targetId) return response(400, { error: 'Falta el usuario objetivo.' });
      if (Number(targetId) === Number(user.sub)) return response(400, { error: 'No puedes eliminar tu propia cuenta desde administración.' });
      await database().query('DELETE FROM users WHERE id = $1', [targetId]);
      return response(200, { ok: true });
    }

    const listMatch = path.match(/^\/lists\/([0-9]+)$/);
    if (listMatch && ['PATCH', 'DELETE'].includes(method)) {
      await ensureListsTable();
      if (method === 'DELETE') {
        const result = await database().query('DELETE FROM user_lists WHERE user_id = $1 AND id = $2', [user.sub, listMatch[1]]);
        return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró la lista.' });
      }
      const parsed = validateList(body);
      if (parsed.error) return response(400, { error: parsed.error });
      const { title, year, sections } = parsed.value;
      const isPublic = typeof body.isPublic === 'boolean' ? body.isPublic : null;
      const result = await database().query(
        'UPDATE user_lists SET title = $1, year = $2, sections = $3, is_public = COALESCE($4, is_public), updated_at = NOW() WHERE user_id = $5 AND id = $6 RETURNING id::text AS id, title, year, sections, kind, is_public AS "isPublic", updated_at AS "updatedAt"',
        [title, year, JSON.stringify(sections), isPublic, user.sub, listMatch[1]]
      );
      return result.rowCount ? response(200, { list: result.rows[0] }) : response(404, { error: 'No se encontró la lista.' });
    }

    if (method === 'POST' && path === '/games') {
      const { id, name, background_image: image, released } = body;
      if (!id || !name) return response(400, { error: 'Faltan los datos del videojuego.' });
      const result = await database().query(
        `INSERT INTO game_entries (user_id, rawg_id, name, background_image, released)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, rawg_id) DO NOTHING
         RETURNING id, rawg_id AS "rawgId", name, background_image AS "backgroundImage", released, rating, status, platinum, replayed, recommended, notes`,
        [user.sub, String(id), name, image ?? null, released || null]
      );
      if (!result.rowCount) return response(409, { error: 'Ese juego ya está en tu biblioteca.' });
      return response(201, { game: result.rows[0] });
    }

    const gameMatch = path.match(/^\/games\/([^/]+)$/);
    if (gameMatch && method === 'PATCH') {
      const gameId = decodeURIComponent(gameMatch[1]);
      const allowed = ['rating', 'status', 'platinum', 'replayed', 'recommended', 'notes'];
      const updates = Object.entries(body).filter(([key]) => allowed.includes(key));
      if (!updates.length) return response(400, { error: 'No hay cambios válidos.' });
      const values = updates.map(([, value]) => value);
      const assignments = updates.map(([key], index) => `${key} = $${index + 1}`).join(', ');
      values.push(user.sub, gameId);
      const result = await database().query(
        `UPDATE game_entries SET ${assignments} WHERE user_id = $${values.length - 1} AND rawg_id = $${values.length} RETURNING id`,
        values
      );
      return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró el juego.' });
    }

    if (gameMatch && method === 'DELETE') {
      const gameId = decodeURIComponent(gameMatch[1]);
      const result = await database().query('DELETE FROM game_entries WHERE user_id = $1 AND rawg_id = $2', [user.sub, gameId]);
      return result.rowCount ? response(200, { ok: true }) : response(404, { error: 'No se encontró el juego.' });
    }

    return response(404, { error: 'Ruta no encontrada.' });
  } catch (error) {
    console.error(error);
    if (error.code === '23505') return response(409, { error: error.constraint === 'users_username_lower_idx' ? 'Ese nombre de usuario ya está en uso.' : 'Ya existe una cuenta con ese correo.' });
    if (error.message.startsWith('Falta configurar')) return response(503, { error: error.message });
    if (/^(RAWG respondió|IGDB respondió|iTunes respondió|TMDB respondió|Twitch OAuth respondió|No se pudo buscar en RAWG ni en IGDB)/.test(error.message)) return response(502, { error: error.message });
    return response(500, { error: 'Ha ocurrido un error interno.' });
  }
}

export default async (request) => {
  const event = {
    rawUrl: request.url,
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers),
    body: await request.text()
  };
  const result = await handleApiEvent(event);
  return new Response(result.body, { status: result.statusCode, headers: result.headers });
};
