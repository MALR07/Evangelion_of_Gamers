import { useMemo, useState } from 'react';
import { MOVIE_FILTERS } from '../config/constants.js';
import { request } from '../services/api.js';
import { CountUp, PixelLoader, celebrate } from './RetroFx.jsx';
import { LegalLinks } from './Legal.jsx';

const isTv = (movie) => movie?.mediaType === 'tv';
const seasonsLabel = (count) => `${count} ${count === 1 ? 'temporada' : 'temporadas'}`;

function MoviePoster({ movie, large = false }) {
  const className = large ? 'movie-poster movie-poster-large' : 'movie-poster';
  return movie.poster
    ? <img className={className} src={movie.poster} alt={`Póster de ${movie.title}`} loading="lazy" />
    : <div className={`${className} cover-fallback`} aria-label={`Sin póster para ${movie.title}`}><span>{movie.title?.slice(0, 1)}</span></div>;
}

export default function MoviesView({ session, movies, setMovies, moviesLoading, lists = [], listSaving = false, addMovieToList }) {
  const movieLists = lists.filter((list) => list.kind === 'movies');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');
  const [activeFilter, setActiveFilter] = useState('Todas');
  const [librarySearch, setLibrarySearch] = useState('');
  const [sort, setSort] = useState('default');
  const [noteDrafts, setNoteDrafts] = useState({});
  const [openOverview, setOpenOverview] = useState('');
  const [searchType, setSearchType] = useState('movie');
  const [mediaFilter, setMediaFilter] = useState('all');
  const searchNoun = searchType === 'tv' ? 'series' : 'películas';

  const counts = useMemo(() => ({
    all: movies.length,
    shows: movies.filter(isTv).length,
    watched: movies.filter((movie) => movie.status === 'Vista').length,
    favorite: movies.filter((movie) => movie.favorite).length
  }), [movies]);

  const visibleMovies = useMemo(() => {
    const search = librarySearch.trim().toLocaleLowerCase('es');
    const filtered = movies.filter((movie) => {
      const matchesStatus = activeFilter === 'Todas' || movie.status === activeFilter;
      const matchesMedia = mediaFilter === 'all' || (mediaFilter === 'tv') === isTv(movie);
      const haystack = `${movie.title} ${movie.director ?? ''}`.toLocaleLowerCase('es');
      return matchesStatus && matchesMedia && (!search || haystack.includes(search));
    });
    const year = (movie) => Number.parseInt(String(movie.released ?? '').slice(0, 4), 10) || 0;
    if (sort === 'title') return [...filtered].sort((a, b) => a.title.localeCompare(b.title, 'es'));
    if (sort === 'release-year') return [...filtered].sort((a, b) => year(b) - year(a) || a.title.localeCompare(b.title, 'es'));
    if (sort === 'rating') return [...filtered].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.title.localeCompare(b.title, 'es'));
    return filtered;
  }, [movies, activeFilter, mediaFilter, librarySearch, sort]);

  async function searchMovies(event) {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setMessage('');
    try {
      const data = await request(`/movies/search?q=${encodeURIComponent(query.trim())}&type=${searchType}`, { token: session.token });
      const owned = new Set(movies.map((movie) => movie.movieId));
      const fresh = data.results.filter((movie) => !owned.has(movie.id));
      setResults(fresh);
      if (!fresh.length) setMessage(data.results.length ? `Ya tienes todas esas ${searchNoun} en tu videoteca.` : `No se encontraron ${searchNoun} con ese título.`);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSearching(false);
    }
  }

  async function addMovie(movie) {
    setMessage('');
    try {
      const { movie: added } = await request('/movies', { token: session.token, method: 'POST', body: JSON.stringify(movie) });
      setMovies((current) => [added, ...current]);
      setResults((current) => current.filter((result) => result.id !== movie.id));
      celebrate(added.title, isTv(added) ? 'Serie añadida a tu videoteca' : 'Añadida a tu videoteca');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function updateMovie(movie, changes) {
    const previous = movies;
    setMovies((current) => current.map((entry) => entry.movieId === movie.movieId ? { ...entry, ...changes } : entry));
    try {
      await request(`/movies/${encodeURIComponent(movie.movieId)}`, { token: session.token, method: 'PATCH', body: JSON.stringify(changes) });
      if (changes.status === 'Vista' && movie.status !== 'Vista') celebrate(movie.title, isTv(movie) ? 'Serie terminada' : 'Película completada');
    } catch (error) {
      setMovies(previous);
      setMessage(error.message);
    }
  }

  async function removeMovie(movie) {
    if (!window.confirm(`¿Quitar «${movie.title}» de tu videoteca?`)) return;
    try {
      await request(`/movies/${encodeURIComponent(movie.movieId)}`, { token: session.token, method: 'DELETE' });
      setMovies((current) => current.filter((entry) => entry.movieId !== movie.movieId));
    } catch (error) {
      setMessage(error.message);
    }
  }

  return (
    <>
      <section className="page-heading">
        <div><p className="eyebrow">TUS SESIONES DE CINE Y MARATONES</p><h1>Películas y series<span className="heading-period">.</span></h1><p className="page-intro">Lo que ya viste, lo que quieres ver y por qué temporada vas.</p></div>
        <div className="heading-stats"><div><strong><CountUp value={counts.all} /></strong><span>TÍTULOS</span></div><div><strong><CountUp value={counts.shows} /></strong><span>SERIES</span></div><div><strong><CountUp value={counts.watched} /></strong><span>VISTAS</span></div><div><strong><CountUp value={counts.favorite} /></strong><span>FAVORITAS</span></div></div>
      </section>

      <section className="search-section" aria-label="Añadir una película o serie">
        <div className="section-kicker"><span>01</span><h2>Añadir a la videoteca</h2></div>
        <div className="media-type-toggle" role="radiogroup" aria-label="Qué quieres buscar">{[['movie', '🎬 Película'], ['tv', '📺 Serie']].map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={searchType === value} className={searchType === value ? 'media-type-option media-type-option-active' : 'media-type-option'} onClick={() => { setSearchType(value); setResults([]); }}>{label}</button>)}</div>
        <form className="search-form" onSubmit={searchMovies}><span className="search-icon" aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchType === 'tv' ? 'Busca una serie…' : 'Busca una película…'} aria-label={searchType === 'tv' ? 'Buscar serie' : 'Buscar película'} /><button className="button button-dark" disabled={searching}>{searching ? 'Buscando…' : 'Buscar'}<span aria-hidden="true">↗</span></button></form>
        {results.length > 0 && <div className="search-results">{results.map((movie) => <article className="result-row" key={movie.id}><MoviePoster movie={movie} /><div className="result-info"><strong>{movie.title}</strong><span>{isTv(movie) ? 'SERIE · ' : ''}{movie.released?.slice(0, 4) || 'Fecha desconocida'}{movie.seasons ? ` · ${seasonsLabel(movie.seasons)}` : ''}{movie.director ? ` · ${movie.director}` : ''}{movie.genre ? ` · ${movie.genre}` : ''}</span></div><button className="button button-add" onClick={() => addMovie(movie)}>Añadir <span>＋</span></button></article>)}</div>}
      </section>

      <section className="library-section">
        <div className="library-heading"><div className="section-kicker"><span>02</span><h2>Tu videoteca</h2></div><span className="library-total">{visibleMovies.length} {visibleMovies.length === 1 ? 'TÍTULO' : 'TÍTULOS'}</span></div>
        <div className="library-tools">
          <label className="library-search"><span className="visually-hidden">Buscar en tu videoteca</span><input type="search" value={librarySearch} onChange={(event) => setLibrarySearch(event.target.value)} placeholder="⌕  Buscar por título, director o creador…" /></label>
          <label className="library-sort"><span>ORDENAR</span><select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Ordenar videoteca"><option value="default">Añadidas recientemente</option><option value="title">Título: A-Z</option><option value="release-year">Año de estreno</option><option value="rating">Nota: mayor a menor</option></select></label>
        </div>
        <div className="filter-row media-filter-row" role="tablist" aria-label="Filtrar por tipo">{[['all', 'Todo'], ['movie', '🎬 Películas'], ['tv', '📺 Series']].map(([value, label]) => <button key={value} role="tab" aria-selected={mediaFilter === value} className={mediaFilter === value ? 'filter-chip filter-active' : 'filter-chip'} onClick={() => setMediaFilter(value)}>{label}</button>)}</div>
        <div className="filter-row" role="tablist" aria-label="Filtrar por estado">{MOVIE_FILTERS.map((filter) => <button key={filter} role="tab" aria-selected={activeFilter === filter} className={activeFilter === filter ? 'filter-chip filter-active' : 'filter-chip'} onClick={() => setActiveFilter(filter)}>{filter}</button>)}</div>
        {message && <p className="notice app-notice" role="status">{message}<button aria-label="Cerrar aviso" onClick={() => setMessage('')}>×</button></p>}
        {moviesLoading ? <PixelLoader label="CARGANDO VIDEOTECA" /> : visibleMovies.length === 0 ? <div className="empty-state"><span className="empty-glyph">✳</span><h3>{movies.length ? 'No hay títulos con esos filtros.' : 'La sala está vacía.'}</h3><p>{movies.length ? 'Prueba otra búsqueda o cambia el estado.' : 'Busca una película o una serie arriba y empieza tu videoteca.'}</p>{!movies.length && <span className="press-start">PRESS START</span>}</div> : (
          <div className="game-list">{visibleMovies.map((movie, index) => (
            <article className="game-card movie-card" key={movie.movieId} style={{ '--delay': `${Math.min(index, 12) * 35}ms` }}>
              <div className="game-number">{String(index + 1).padStart(2, '0')}</div>
              <MoviePoster movie={movie} large />
              <div className="game-details">
                <div className="game-title-line"><h3 title={movie.title}>{isTv(movie) && <span className="media-badge">SERIE</span>}{movie.title}</h3>{movie.released && <span className="release-year">{String(movie.released).slice(0, 4)}</span>}</div>
                {(movie.director || movie.genre || movie.seasons) && <p className="movie-meta">{[movie.director, movie.genre, movie.seasons ? seasonsLabel(movie.seasons) : null].filter(Boolean).join(' · ')}</p>}
                <div className="game-controls"><label className="status-control"><span>ESTADO</span><select value={movie.status} onChange={(event) => updateMovie(movie, { status: event.target.value })}>{MOVIE_FILTERS.slice(1).map((status) => <option key={status}>{status}</option>)}</select></label>{isTv(movie) && <label className="status-control season-control"><span>TEMPORADA</span><select value={movie.currentSeason ?? ''} onChange={(event) => updateMovie(movie, { currentSeason: event.target.value ? Number(event.target.value) : null })}><option value="">—</option>{Array.from({ length: Math.max(movie.seasons || 20, movie.currentSeason ?? 0) }, (_, seasonIndex) => seasonIndex + 1).map((value) => <option key={value} value={value}>T{value}{movie.seasons ? `/${movie.seasons}` : ''}</option>)}</select></label>}<label className="status-control rating-control"><span>NOTA</span><select value={movie.rating ?? ''} onChange={(event) => updateMovie(movie, { rating: event.target.value ? Number(event.target.value) : null })}><option value="">—</option>{Array.from({ length: 10 }, (_, value) => value + 1).map((value) => <option key={value} value={value}>{value}/10</option>)}</select></label></div>
                <div className="game-tags"><button className={movie.favorite ? 'tag tag-selected' : 'tag'} onClick={() => updateMovie(movie, { favorite: !movie.favorite })}><span>★</span> Favorita</button><button className={movie.rewatched ? 'tag tag-selected' : 'tag'} onClick={() => updateMovie(movie, { rewatched: !movie.rewatched })}><span>↻</span> Revista</button><button className={movie.recommended ? 'tag tag-selected' : 'tag'} onClick={() => updateMovie(movie, { recommended: !movie.recommended })}><span>♡</span> La recomiendo</button></div>
                <label className="notes-field"><span>NOTAS</span><textarea value={noteDrafts[movie.movieId] ?? movie.notes} onChange={(event) => setNoteDrafts((current) => ({ ...current, [movie.movieId]: event.target.value }))} onBlur={(event) => { if (event.target.value !== movie.notes) updateMovie(movie, { notes: event.target.value }); }} placeholder="Añade una nota personal…" rows="1" /></label>
                <label className="game-list-picker"><span>AÑADIR A UNA LISTA</span><select value="" disabled={!movieLists.length || listSaving} onChange={(event) => { const [listId, sectionIndex] = event.target.value.split(':'); const list = movieLists.find((entry) => entry.id === listId); if (list) addMovieToList(movie, list, Number(sectionIndex)); }}><option value="">{movieLists.length ? 'Selecciona lista y sección…' : 'Crea una lista de películas y series primero'}</option>{movieLists.flatMap((list) => list.sections.map((section, sectionIndex) => section.items.some((item) => item.movieId === movie.movieId) ? null : <option key={`${list.id}-${sectionIndex}`} value={`${list.id}:${sectionIndex}`}>{list.title} · {section.name}</option>))}</select></label>
                <div className="game-actions">{movie.overview ? <button className="text-action" onClick={() => setOpenOverview((current) => current === movie.movieId ? '' : movie.movieId)}>{openOverview === movie.movieId ? 'Ocultar sinopsis' : 'Ver sinopsis'} <span>↗</span></button> : <span />}<button className="text-action remove-action" onClick={() => removeMovie(movie)}>Quitar de la videoteca</button></div>
                {openOverview === movie.movieId && <div className="achievements-panel"><span className="achievements-title">SINOPSIS</span>{movie.overview}</div>}
              </div>
            </article>
          ))}</div>
        )}
      </section>
      <footer className="page-footer"><span>© 2026 EVANGELION OF GAMERS · HECHO POR MALR07</span><span>TUS PELÍCULAS Y SERIES. TU HISTORIA.</span><LegalLinks /></footer>
    </>
  );
}
