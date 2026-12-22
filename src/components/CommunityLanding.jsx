import { useEffect, useMemo, useRef, useState } from 'react';
import { GameSignals, SiteSocialLinks, ThemeToggle, BrandLogo } from './shared.jsx';
import { formatListDate } from '../utils/format.js';
import { CountUp, PixelLoader } from './RetroFx.jsx';
import { LegalLinks } from './Legal.jsx';
import { AwardsPanel, EventBell, EventsPanel } from './CommunityExtras.jsx';

const itemRef = (item) => item.rawgId || item.movieId || null;
const listKindOf = (list) => list.kind === 'movies' ? 'movies' : 'games';
const listSeason = (list) => Number(list.year) || (list.updatedAt ? new Date(list.updatedAt).getFullYear() : null);
const coverMap = (list) => new Map((list.covers ?? []).map((cover) => [cover.rawgId ?? cover.movieId, cover.backgroundImage]));

function countItems(list) {
  return (list.sections ?? []).reduce((total, section) => total + (section.items?.length ?? 0), 0);
}

// Agrega todas las listas públicas: jugadores, entradas y juegos que más se repiten.
function communityStats(lists) {
  const players = new Map();
  const games = new Map();
  let entries = 0;
  for (const list of lists) {
    const covers = coverMap(list);
    const author = list.username || 'jugador';
    const player = players.get(author) ?? { username: author, profileImage: list.profileImage, lists: 0, entries: 0 };
    player.lists += 1;
    const seenInList = new Set();
    for (const section of list.sections ?? []) {
      for (const item of section.items ?? []) {
        entries += 1;
        player.entries += 1;
        const key = itemRef(item) || item.title.trim().toLocaleLowerCase('es');
        if (seenInList.has(key)) continue;
        seenInList.add(key);
        const game = games.get(key) ?? { key, title: item.title, cover: null, count: 0 };
        game.count += 1;
        game.cover ||= (itemRef(item) && covers.get(itemRef(item))) || null;
        games.set(key, game);
      }
    }
    players.set(author, player);
  }
  return {
    players: players.size,
    entries,
    topGames: [...games.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'es')).slice(0, 6),
    topPlayers: [...players.values()].sort((a, b) => b.entries - a.entries || b.lists - a.lists).slice(0, 5)
  };
}

export default function CommunityLanding({
  lists,
  loading,
  error,
  authenticated = false,
  darkMode,
  onToggleTheme,
  libraryIds = new Set(),
  libraryGames = new Map(),
  addingGameId = '',
  actionMessage = '',
  onClearMessage,
  onAddGame,
  movieLibraryIds = new Set(),
  onAddMovie,
  onLogin,
  onRegister,
  onBack,
  onBingo,
  latestNews = [],
  events = [],
  eventsLoading = false,
  awards = null,
  eventAlerts = null,
  newsLoading = false,
  spotlight
}) {
  const [newsIndex, setNewsIndex] = useState(0);
  const [newsTransitioning, setNewsTransitioning] = useState(false);
  const [authorQuery, setAuthorQuery] = useState('');
  const [listYear, setListYear] = useState('');
  const [expandedCategories, setExpandedCategories] = useState({});
  const [expandedLists, setExpandedLists] = useState({});
  const newsTransitionTimer = useRef(null);
  const newsChangeLock = useRef(false);
  const newsIndexRef = useRef(0);
  const activeNewsIdRef = useRef('');
  const activeNews = latestNews[newsIndex] ?? null;
  const normalizedAuthorQuery = authorQuery.trim().toLocaleLowerCase('es');
  const [listSort, setListSort] = useState('recent');
  const [listKind, setListKind] = useState('games');
  const isMovies = listKind === 'movies';
  const kindCounts = { games: lists.filter((list) => listKindOf(list) === 'games').length, movies: lists.filter((list) => listKindOf(list) === 'movies').length };
  const kindLists = useMemo(() => lists.filter((list) => listKindOf(list) === listKind), [lists, listKind]);
  const listYears = [...new Set(kindLists.map((list) => String(list.year ?? '')).filter((year) => /^\d{4}$/.test(year)))].sort((a, b) => Number(b) - Number(a));
  const stats = useMemo(() => communityStats(lists), [lists]);
  // Los rankings van por temporada: el año de la lista (o el de su última actualización).
  // El año en curso se calcula al cargar, así que el 1 de enero empieza solo una temporada nueva.
  const currentYear = new Date().getFullYear();
  const [rankYear, setRankYear] = useState(currentYear);
  const rankYears = useMemo(() => [...new Set([currentYear, ...kindLists.map(listSeason)])].filter(Boolean).sort((a, b) => b - a), [kindLists, currentYear]);
  const seasonLists = useMemo(() => kindLists.filter((list) => listSeason(list) === rankYear), [kindLists, rankYear]);
  const kindStats = useMemo(() => communityStats(seasonLists), [seasonLists]);
  const daysToReset = Math.ceil((new Date(currentYear + 1, 0, 1) - new Date()) / 86400000);
  const unit = (count) => isMovies ? (count === 1 ? 'TÍTULO' : 'TÍTULOS') : (count === 1 ? 'JUEGO' : 'JUEGOS');
  const filteredLists = kindLists.filter((list) => {
    const matchesAuthor = !normalizedAuthorQuery || (list.username || '').toLocaleLowerCase('es').includes(normalizedAuthorQuery);
    const matchesYear = !listYear || String(list.year ?? '') === listYear;
    return matchesAuthor && matchesYear;
  });
  const visibleLists = listSort === 'items'
    ? [...filteredLists].sort((a, b) => countItems(b) - countItems(a))
    : listSort === 'title'
      ? [...filteredLists].sort((a, b) => a.title.localeCompare(b.title, 'es'))
      : filteredLists;
  const filtersActive = Boolean(authorQuery || listYear);
  const awardNews = latestNews.filter((entry) => /the game awards|game awards|nominad|nominat/i.test(`${entry.title} ${entry.description}`)).slice(0, 3);

  useEffect(() => {
    if (!latestNews.length) return undefined;
    const id = window.setInterval(() => {
      selectNews((newsIndexRef.current + 1) % latestNews.length);
    }, 9000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(newsTransitionTimer.current);
    };
  }, [latestNews.length]);

  useEffect(() => {
    if (!activeNewsIdRef.current && activeNews?.id) activeNewsIdRef.current = activeNews.id;
  }, [activeNews?.id]);

  useEffect(() => {
    if (!latestNews.length) return;
    const preservedIndex = latestNews.findIndex((entry) => entry.id === activeNewsIdRef.current);
    if (preservedIndex >= 0 && preservedIndex !== newsIndex) {
      newsIndexRef.current = preservedIndex;
      setNewsIndex(preservedIndex);
    } else if (newsIndex >= latestNews.length) {
      newsIndexRef.current = 0;
      setNewsIndex(0);
    }
  }, [latestNews, newsIndex]);

  function selectNews(nextIndex) {
    if (nextIndex === newsIndex || newsChangeLock.current || !latestNews.length) return;
    newsChangeLock.current = true;
    window.clearTimeout(newsTransitionTimer.current);
    activeNewsIdRef.current = latestNews[nextIndex]?.id ?? activeNewsIdRef.current;
    const image = new Image();
    let resolved = false;
    const beginTransition = () => {
      if (resolved) return;
      resolved = true;
      newsIndexRef.current = nextIndex;
      setNewsIndex(nextIndex);
      setNewsTransitioning(false);
      newsChangeLock.current = false;
    };
    image.onload = beginTransition;
    image.onerror = beginTransition;
    image.src = latestNews[nextIndex]?.image || '';
    newsTransitionTimer.current = window.setTimeout(beginTransition, 900);
  }

  return (
    <main className={authenticated ? 'community-page community-page-embedded' : 'community-page'}>
      <header className="community-nav"><BrandLogo href="#top" /><div className="community-nav-actions"><EventBell alerts={eventAlerts} onOpen={() => { eventAlerts?.markRead(); document.getElementById('eventos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />{onBingo && <button className="text-action" onClick={onBingo}>Bingo GOTY</button>}<ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} />{authenticated ? <button className="button button-dark" onClick={onBack}>Mi biblioteca <span aria-hidden="true">↗</span></button> : <><button className="text-action" onClick={onLogin}>Iniciar sesión</button><button className="button button-dark" onClick={onRegister}>Crear cuenta <span aria-hidden="true">↗</span></button></>}</div></header>

      {activeNews ? (
        <section className="news-carousel" aria-label="Noticias de videojuegos">
          <div key={`news-image-${activeNews.id}`} className={newsTransitioning ? 'news-carousel-image news-carousel-changing' : 'news-carousel-image news-carousel-entering'}><img src={activeNews.image} alt="" /><span className="news-image-label">PRENSA DE VIDEOJUEGOS</span></div>
          <div key={`news-copy-${activeNews.id}`} className={newsTransitioning ? 'news-carousel-copy news-carousel-changing' : 'news-carousel-copy news-carousel-entering'} aria-live="polite">
            <span className="news-badge">DESTACADO <span aria-hidden="true">/</span> {activeNews.subtitle}</span>
            <h3>{activeNews.title}</h3>
            <p>{activeNews.description}</p>
            <a className="news-read-link" href={activeNews.url} target="_blank" rel="noopener noreferrer">Leer artículo original <span aria-hidden="true">↗</span></a>
            <div className="news-carousel-bottom">
              <div className="news-carousel-indicators" aria-label={`Noticia ${newsIndex + 1} de ${latestNews.length}`}>
                {latestNews.map((entry, index) => <button key={entry.id} type="button" className={index === newsIndex ? 'news-indicator news-indicator-active' : 'news-indicator'} aria-label={`Mostrar noticia ${index + 1}: ${entry.title}`} aria-current={index === newsIndex ? 'true' : undefined} onClick={() => selectNews(index)} />)}
              </div>
              <div className="news-carousel-controls">
                <span>{String(newsIndex + 1).padStart(2, '0')} <span aria-hidden="true">/</span> {String(latestNews.length).padStart(2, '0')}</span>
                <button type="button" aria-label="Noticia anterior" onClick={() => selectNews((newsIndex - 1 + latestNews.length) % latestNews.length)}>‹</button>
                <button type="button" aria-label="Noticia siguiente" onClick={() => selectNews((newsIndex + 1) % latestNews.length)}>›</button>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="news-empty" aria-live="polite"><div><span className="news-empty-kicker">ACTUALIDAD · MEDIOS DE VIDEOJUEGOS</span><h2>Noticias de videojuegos</h2><p>{newsLoading ? 'Buscando los últimos titulares…' : 'No hay titulares disponibles ahora mismo.'}</p></div><nav aria-label="Medios de videojuegos"><a href="https://vandal.elespanol.com/noticias/videojuegos/" target="_blank" rel="noopener noreferrer">Vandal <span aria-hidden="true">↗</span></a><a href="https://www.hobbyconsolas.com/videojuegos" target="_blank" rel="noopener noreferrer">Hobby Consolas <span aria-hidden="true">↗</span></a></nav></section>
      )}

      <section className="community-hero"><div><p className="eyebrow">EVANGELION OF GAMERS <span className="crumb">/</span> COMUNIDAD</p><h1>Listas para<br />tu próxima partida<span>.</span></h1><p className="page-intro">Rankings y recorridos públicos de jugadores. Explora lo que otros han completado, rejugado o dejado pendiente. No mostramos correos ni bibliotecas privadas.</p></div><div className="community-hero-count"><strong><CountUp value={lists.length} /></strong><span>LISTAS<br />COMPARTIDAS</span></div></section>

      {spotlight && <section key={spotlight.id} className="game-spotlight" aria-label="Juego aleatorio destacado"><img className="game-spotlight-image" src={spotlight.backgroundImage} alt="" /><div className="game-spotlight-copy"><span>UNA PARTIDA AL AZAR</span><h2>{spotlight.name}</h2><p>{spotlight.released ? `Lanzado en ${spotlight.released.slice(0, 4)}` : 'Descubre algo nuevo'}{spotlight.rating ? ` · Valoración de usuarios ${spotlight.rating.toFixed(1)}/5` : ''}</p><a href={spotlight.url || `https://rawg.io/games/${encodeURIComponent(spotlight.slug)}`} target="_blank" rel="noopener noreferrer">Descubrir juego <span aria-hidden="true">↗</span></a></div></section>}

      {!loading && !error && lists.length > 0 && <section className="magi-panel" aria-label="Estado de la comunidad">
        <header className="magi-panel-heading"><span className="magi-light" aria-hidden="true" />SISTEMA MAGI <span className="crumb">/</span> ESTADO DE LA COMUNIDAD</header>
        <div className="magi-grid">
          <div className="magi-cell"><span>MELCHIOR·1</span><strong><CountUp value={lists.length} /></strong><small>LISTAS PÚBLICAS</small></div>
          <div className="magi-cell"><span>BALTHASAR·2</span><strong><CountUp value={stats.players} /></strong><small>PILOTOS ACTIVOS</small></div>
          <div className="magi-cell"><span>CASPER·3</span><strong><CountUp value={stats.entries} pad={3} /></strong><small>JUEGOS Y PELÍCULAS CLASIFICADOS</small></div>
        </div>
      </section>}

      <section className="community-feed"><header className="community-feed-heading"><div><p className="eyebrow">DESCUBRE</p><h2>Listas de la comunidad</h2></div><span>{lists.length} {lists.length === 1 ? 'LISTA' : 'LISTAS'}</span></header>
        <div className="community-kind-tabs" role="tablist" aria-label="Tipo de lista">
          <button type="button" role="tab" aria-selected={!isMovies} className={!isMovies ? 'community-kind-tab community-kind-tab-active' : 'community-kind-tab'} onClick={() => { setListKind('games'); setListYear(''); }}><span aria-hidden="true">🎮</span>Listas de juegos<b>{String(kindCounts.games).padStart(2, '0')}</b></button>
          <button type="button" role="tab" aria-selected={isMovies} className={isMovies ? 'community-kind-tab community-kind-tab-active' : 'community-kind-tab'} onClick={() => { setListKind('movies'); setListYear(''); }}><span aria-hidden="true">🎬</span>Películas y series<b>{String(kindCounts.movies).padStart(2, '0')}</b></button>
        </div>
        <div className="community-feed-layout"><div className="community-feed-main">
        {actionMessage && <p className="notice app-notice" role="status">{actionMessage}<button aria-label="Cerrar aviso" onClick={onClearMessage}>×</button></p>}
        {!loading && !error && kindLists.length > 0 && <div className="community-search">
          <label><span>BUSCAR LISTAS POR USUARIO</span><input type="search" value={authorQuery} onChange={(event) => setAuthorQuery(event.target.value)} placeholder="Escribe un nombre de usuario…" /></label>
          <label><span>FILTRAR POR AÑO</span><select value={listYear} onChange={(event) => setListYear(event.target.value)} aria-label="Filtrar listas por año"><option value="">Todos los años</option>{listYears.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
          <label className="community-sort"><span>ORDENAR</span><select value={listSort} onChange={(event) => setListSort(event.target.value)} aria-label="Ordenar listas"><option value="recent">Más recientes</option><option value="items">Más juegos</option><option value="title">Título: A-Z</option></select></label>
          <span className="community-search-count">{visibleLists.length} de {kindLists.length} {kindLists.length === 1 ? 'lista' : 'listas'}{filtersActive && <button type="button" className="text-action community-clear" onClick={() => { setAuthorQuery(''); setListYear(''); }}>Limpiar filtros ×</button>}</span>
        </div>}
        {loading ? <PixelLoader label="CARGANDO LISTAS" /> : error ? <div className="community-empty" role="alert">{error}</div> : !kindLists.length ? <div className="community-empty"><span className="empty-glyph">{isMovies ? '🎬' : '☷'}</span><h3>{isMovies ? 'Aún no hay listas de películas o series compartidas.' : 'Aún no hay listas de juegos compartidas.'}</h3><p>{authenticated ? 'Vuelve a tu espacio y crea la primera lista.' : 'Crea una cuenta para empezar la primera.'}</p>{authenticated ? <button className="button button-dark" onClick={onBack}>Mi biblioteca <span>↗</span></button> : <button className="button button-dark" onClick={onRegister}>Crear cuenta <span>↗</span></button>}</div> : !visibleLists.length ? <div className="community-empty" role="status"><span className="empty-glyph">⌕</span><h3>No se encontraron listas</h3><p>Prueba con otro usuario o selecciona otro año.</p></div> : <div className="community-list-grid">{visibleLists.map((list) => {
          const covers = coverMap(list);
          const isListExpanded = expandedLists[list.id] ?? false;
          const listContentId = `community-list-content-${list.id}`;
          const allItems = (list.sections ?? []).flatMap((section) => section.items ?? []);
          const previewItems = allItems.slice(0, 7);
          return <article className={isListExpanded ? 'community-list-card community-list-card-open' : 'community-list-card'} key={list.id}>
            <header className="community-list-heading"><div className="community-list-author"><span className="community-avatar">{list.profileImage ? <img src={list.profileImage} alt={`Foto de ${list.username}`} loading="lazy" /> : list.username?.[0]?.toUpperCase() || 'J'}</span><div><button type="button" className="community-list-username" title={`Ver solo las listas de @${list.username || 'jugador'}`} onClick={() => setAuthorQuery(list.username || '')}>@{list.username || 'jugador'}</button><span className="community-list-meta">{isMovies ? 'LISTA DE PELÍCULAS Y SERIES' : 'LISTA DE JUEGOS'}{list.year ? ` · ${list.year}` : ''} · {allItems.length} {unit(allItems.length)}</span><h3>{list.title}</h3></div></div><div className="community-list-header-actions"><div className="community-list-updated"><span>ACTUALIZADA</span><time dateTime={list.updatedAt}>{formatListDate(list.updatedAt)}</time></div><button type="button" className="community-list-toggle" aria-expanded={isListExpanded} aria-controls={listContentId} onClick={() => setExpandedLists((current) => ({ ...current, [list.id]: !isListExpanded }))}>{isListExpanded ? 'Ocultar lista ↑' : 'Ver lista ↓'}</button></div></header>
            {!isListExpanded && allItems.length > 0 && <div className="community-list-preview">
              <div className="community-cover-strip" aria-hidden="true">{previewItems.map((item, itemIndex) => { const cover = itemRef(item) ? covers.get(itemRef(item)) : null; return cover ? <img key={`${itemRef(item)}-${itemIndex}`} src={cover} alt="" loading="lazy" style={{ '--i': itemIndex }} /> : <span key={`${item.title}-${itemIndex}`} className="community-cover-fallback" style={{ '--i': itemIndex }}>{item.title.slice(0, 1)}</span>; })}{allItems.length > previewItems.length && <span className="community-cover-more">+{allItems.length - previewItems.length}</span>}</div>
              <div className="community-section-chips">{list.sections.map((section, sectionIndex) => <span key={sectionIndex}><i aria-hidden="true">{section.icon || (isMovies ? '🎬' : '🎮')}</i>{section.name}<b>{section.items.length}</b></span>)}</div>
            </div>}
            {isListExpanded && <div className="community-section-grid" id={listContentId}>{list.sections.map((section, sectionIndex) => {
              const sectionKey = `${list.id}:${sectionIndex}`;
              const isExpanded = expandedCategories[sectionKey] ?? false;
              const visibleItems = isExpanded ? section.items : section.items.slice(0, 3);
              return <section className="community-category" key={sectionKey}><h4><span>{section.icon || (isMovies ? '🎬' : '🎮')}</span>{section.name}</h4>{section.items.length ? <><ol>{visibleItems.map((item, itemIndex) => { const ref = itemRef(item); const cover = ref ? covers.get(ref) : null; const inLibrary = item.movieId ? movieLibraryIds.has(item.movieId) : item.rawgId ? libraryIds.has(item.rawgId) : false; return <li className="community-game-row" key={`${item.rawgId || item.title}-${itemIndex}`}><span className="community-game-number">{String(itemIndex + 1).padStart(2, '0')}</span>{cover ? <img src={cover} alt={`Portada de ${item.title}`} loading="lazy" /> : <span className="community-cover-fallback">{item.title.slice(0, 1)}</span>}<div><strong>{item.title}</strong>{item.note && <small>{item.note}</small>}<GameSignals game={item.gameMeta ?? libraryGames.get(item.rawgId)} />{authenticated && ref && (item.movieId ? onAddMovie : onAddGame) && <button className="community-add-button" disabled={inLibrary || addingGameId === ref} onClick={() => (item.movieId ? onAddMovie : onAddGame)(item, cover)}>{inLibrary ? (item.movieId ? 'En mi videoteca' : 'En mi biblioteca') : addingGameId === ref ? 'Añadiendo…' : (item.movieId ? '＋ Añadir a mi videoteca' : '＋ Añadir a mi biblioteca')}</button>}</div></li>; })}</ol>{section.items.length > 3 && <button type="button" className="community-expand-button" aria-expanded={isExpanded} onClick={() => setExpandedCategories((current) => ({ ...current, [sectionKey]: !isExpanded }))}>{isExpanded ? 'Mostrar menos ↑' : `Ver ${section.items.length - 3} más ↓`}</button>}</> : <p className="community-category-empty">Sin juegos todavía.</p>}</section>;
            })}</div>}
          </article>;
        })}</div>}
        </div>
        {!loading && !error && kindLists.length > 0 && <aside className="community-aside" aria-label="Lo más destacado">
          <section className="community-season">
            <div><span className="community-season-label">TEMPORADA</span><strong>{rankYear}</strong></div>
            <label><span className="visually-hidden">Elegir temporada</span><select value={rankYear} onChange={(event) => setRankYear(Number(event.target.value))}>{rankYears.map((year) => <option key={year} value={year}>{year}{year === currentYear ? ' · actual' : ''}</option>)}</select></label>
            <small>{rankYear === currentYear ? `Se reinicia el 1 de enero · faltan ${daysToReset} ${daysToReset === 1 ? 'día' : 'días'}` : 'Temporada cerrada · clasificación final'}</small>
          </section>
          <section className="community-rank-card">
            <header><span className="eyebrow">HIGH SCORES · {rankYear}</span><h3>Lo más listado</h3></header>
            {!kindStats.topGames.length && <p className="community-rank-empty">{rankYear === currentYear ? `La temporada ${rankYear} acaba de empezar: todavía no hay listas de este año.` : `No hay listas de ${rankYear}.`}</p>}
            <ol className="community-top-games">{kindStats.topGames.map((game, index) => <li key={game.key} style={{ '--i': index }}>
              <span className="community-rank-pos">{index + 1}</span>
              {game.cover ? <img src={game.cover} alt="" loading="lazy" /> : <span className="community-cover-fallback">{game.title.slice(0, 1)}</span>}
              <div><strong>{game.title}</strong><small>EN {game.count} {game.count === 1 ? 'LISTA' : 'LISTAS'}</small></div>
            </li>)}</ol>
          </section>
          <section className="community-rank-card">
            <header><span className="eyebrow">PILOTOS · {rankYear}</span><h3>Top jugadores</h3></header>
            {!kindStats.topPlayers.length && <p className="community-rank-empty">Aún nadie ha puntuado esta temporada. ¡El primer puesto está libre!</p>}
            <ol className="community-top-players">{kindStats.topPlayers.map((player, index) => <li key={player.username}>
              <button type="button" onClick={() => setAuthorQuery(player.username)} title={`Ver las listas de @${player.username}`}>
                <span className="community-rank-pos">{index + 1}</span>
                <span className="community-avatar community-avatar-small">{player.profileImage ? <img src={player.profileImage} alt="" loading="lazy" /> : player.username[0]?.toUpperCase()}</span>
                <span className="community-player-name"><strong>@{player.username}</strong><small>{player.lists} {player.lists === 1 ? 'LISTA' : 'LISTAS'} · {player.entries} {unit(player.entries)}</small></span>
              </button>
            </li>)}</ol>
          </section>
        </aside>}
        </div>
      </section>

      <EventsPanel events={events} loading={eventsLoading} alerts={eventAlerts} />

      <AwardsPanel awards={awards} awardNews={awardNews} />
      <footer className="community-footer"><span>© 2026 EVANGELION OF GAMERS · HECHO POR MALR07</span><span>JUGAMOS. COMPARTIMOS.</span><SiteSocialLinks /><LegalLinks /></footer>
    </main>
  );
}
