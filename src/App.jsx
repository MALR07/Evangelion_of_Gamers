import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FEATURED_ARTWORKS, GOOGLE_CLIENT_ID, MOVIE_STARTER_SECTIONS, SESSION_KEY, STARTER_SECTIONS, THEME_KEY } from './config/constants.js';
import { request } from './services/api.js';
import { moveSectionItem } from './utils/listOrder.js';
import { BrandLogo, ThemeToggle } from './components/shared.jsx';
import CommunityLanding from './components/CommunityLanding.jsx';
import AuthScreen from './components/AuthScreen.jsx';
import WorkspaceContent from './components/WorkspaceContent.jsx';
import BingoView from './components/BingoView.jsx';
import MoviesView from './components/MoviesView.jsx';
import { Icon } from './components/icons.jsx';
import { BootSequence, celebrate, useKonamiCode } from './components/RetroFx.jsx';
import { EventBell, useEventAlerts } from './components/CommunityExtras.jsx';
import { loadGoogleIdentity, saveConsent, useConsent } from './components/Legal.jsx';

const VIEW_TITLES = {
  games: 'VIDEOJUEGOS',
  movies: 'PELÍCULAS Y SERIES',
  lists: 'LISTAS',
  community: 'COMUNIDAD',
  bingo: 'BINGO GOTY',
  profile: 'PERFIL',
  admin: 'ADMINISTRACIÓN'
};

function App() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
  });
  const [authMode, setAuthMode] = useState('landing');
  const [username, setUsername] = useState('');
  const [profileUsername, setProfileUsername] = useState('');
  const [profileImageUrl, setProfileImageUrl] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [games, setGames] = useState([]);
  const [noteDrafts, setNoteDrafts] = useState({});
  const [gamesLoading, setGamesLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [activeFilter, setActiveFilter] = useState('Todos');
  const [librarySearch, setLibrarySearch] = useState('');
  const [librarySort, setLibrarySort] = useState('default');
  const [message, setMessage] = useState('');
  const [achievements, setAchievements] = useState({});
  const [openAchievements, setOpenAchievements] = useState('');
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('view') === 'bingo' ? 'bingo' : 'games');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('savepoint-sidebar-collapsed') === 'true');
  const [lists, setLists] = useState([]);
  const [selectedListId, setSelectedListId] = useState('');
  const [listDraft, setListDraft] = useState(null);
  const [listsLoading, setListsLoading] = useState(false);
  const [listSaving, setListSaving] = useState(false);
  const listOrderRequest = useRef(0);
  const [listEditing, setListEditing] = useState(false);
  const [adminUsers, setAdminUsers] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminPasswordDrafts, setAdminPasswordDrafts] = useState({});
  const [communityLists, setCommunityLists] = useState([]);
  const [communityLoading, setCommunityLoading] = useState(true);
  const [communityError, setCommunityError] = useState('');
  const [communityAddingId, setCommunityAddingId] = useState('');
  const [news, setNews] = useState([]);
  const [newsLoading, setNewsLoading] = useState(true);
  const [spotlight, setSpotlight] = useState(() => FEATURED_ARTWORKS[0]);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem(THEME_KEY) === 'dark');
  const [movies, setMovies] = useState([]);
  const [moviesLoading, setMoviesLoading] = useState(false);

  const [events, setEvents] = useState([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [awards, setAwards] = useState(null);

  const consent = useConsent();

  // Animación de arranque: solo al pasar de «sin sesión» a «con sesión», no al recargar la página.
  const [booting, setBooting] = useState(false);
  const [bootIntro, setBootIntro] = useState(false);
  const previousToken = useRef(session?.token);
  useEffect(() => {
    if (!previousToken.current && session?.token) {
      setBooting(true);
      setBootIntro(true);
    }
    if (!session?.token) setBootIntro(false);
    previousToken.current = session?.token;
  }, [session?.token]);
  const finishBoot = useCallback(() => setBooting(false), []);

  useKonamiCode();
  const eventAlerts = useEventAlerts(events);

  useEffect(() => {
    let active = true;
    const loadEvents = () => request('/events')
      .then(({ events: entries }) => { if (active) setEvents(entries || []); })
      .catch(() => {})
      .finally(() => { if (active) setEventsLoading(false); });
    loadEvents();
    request('/awards').then(({ awards: data }) => { if (active) setAwards(data); }).catch(() => {});
    const interval = window.setInterval(loadEvents, 30 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  function openEvents() {
    eventAlerts.markRead();
    setView('community');
    window.setTimeout(() => document.getElementById('eventos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 450);
  }

  useEffect(() => {
    if (!session?.token) return;
    setMoviesLoading(true);
    request('/movies', { token: session.token })
      .then(({ movies: entries }) => setMovies(entries))
      .catch(() => setMovies([]))
      .finally(() => setMoviesLoading(false));
  }, [session?.token]);

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('savepoint-sidebar-collapsed', String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    setCommunityLoading(true);
    request('/public/lists')
      .then(({ lists: entries }) => { setCommunityLists(entries); setCommunityError(''); })
      .catch((error) => setCommunityError(error.message))
      .finally(() => setCommunityLoading(false));
  }, [view, lists.length]);

  useEffect(() => {
    let active = true;
    const loadNews = () => request('/news')
      .then(({ news: entries }) => { if (active) setNews(entries || []); })
      .catch(() => {})
      .finally(() => { if (active) setNewsLoading(false); });
    loadNews();
    const interval = window.setInterval(loadNews, 15 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    // El script de Google solo se carga si se aceptaron los servicios de terceros en el aviso de cookies.
    if (session?.token || authMode === 'landing' || !GOOGLE_CLIENT_ID || !consent?.thirdParty) return undefined;
    let active = true;
    loadGoogleIdentity().then(() => {
      const container = document.getElementById('google-signin-button');
      if (!active || !container || !window.google?.accounts?.id) return;
      container.replaceChildren();
      window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: handleGoogleCredential });
      window.google.accounts.id.renderButton(container, { theme: darkMode ? 'filled_black' : 'outline', size: 'large', width: 360, text: 'continue_with', shape: 'rectangular' });
    }).catch((error) => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [authMode, darkMode, session?.token, consent?.thirdParty]);

  useEffect(() => {
    let active = true;
    const rotateSpotlight = () => request('/spotlight')
      .then(({ game }) => {
        if (!active || !game) return;
        if (game.id === spotlight?.id) return;
        const image = new Image();
        let shown = false;
        const showGame = () => {
          if (shown || !active) return;
          shown = true;
          setSpotlight(game);
        };
        image.onload = showGame;
        image.onerror = showGame;
        image.src = game.backgroundImage;
        window.setTimeout(showGame, 1200);
      })
      .catch(() => {
        if (!active) return;
        setSpotlight((current) => {
          const currentIndex = FEATURED_ARTWORKS.findIndex((artwork) => artwork.id === current?.id);
          return FEATURED_ARTWORKS[(currentIndex + 1 + FEATURED_ARTWORKS.length) % FEATURED_ARTWORKS.length];
        });
      });
    rotateSpotlight();
    const interval = window.setInterval(rotateSpotlight, 120 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!session?.token) return;
    request('/auth/me', { token: session.token }).then(({ user }) => {
      setSession((current) => ({ ...current, user }));
      setProfileUsername(user.username ?? '');
      setProfileImageUrl(user.profileImage ?? '');
    }).catch(() => signOut());
  }, []);

  useEffect(() => {
    if (!session?.token) return;
    setGamesLoading(true);
    request('/games', { token: session.token })
      .then(({ games: entries }) => setGames(entries))
      .catch((error) => setMessage(error.message))
      .finally(() => setGamesLoading(false));
  }, [session?.token]);

  useEffect(() => {
    if (!session?.token) return;
    setListsLoading(true);
    request('/lists', { token: session.token })
      .then(({ lists: entries }) => {
        setLists(entries);
        setSelectedListId((current) => current || entries[0]?.id || '');
      })
      .catch((error) => setMessage(error.message))
      .finally(() => setListsLoading(false));
  }, [session?.token]);

  useEffect(() => {
    if (view !== 'admin' || session?.user?.role !== 'admin') return;
    setAdminLoading(true);
    request('/admin/users', { token: session.token })
      .then(({ users }) => setAdminUsers(users))
      .catch((error) => setMessage(error.message))
      .finally(() => setAdminLoading(false));
  }, [session?.token, session?.user?.role, view]);

  const selectedList = lists.find((list) => list.id === selectedListId);

  useEffect(() => {
    if (!selectedList) {
      setListDraft(null);
      return;
    }
    setListDraft({ title: selectedList.title, year: selectedList.year ?? '', sections: selectedList.sections, isPublic: selectedList.isPublic });
  }, [selectedListId, selectedList]);

  const visibleGames = useMemo(() => {
    const search = librarySearch.trim().toLocaleLowerCase('es');
    const filtered = games.filter((game) => {
      const matchesStatus = activeFilter === 'Todos' || game.status === activeFilter;
      const matchesSearch = !search || game.name.toLocaleLowerCase('es').includes(search);
      return matchesStatus && matchesSearch;
    });
    if (librarySort === 'title') return filtered.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    if (librarySort === 'release-year') return filtered.sort((a, b) => {
      const yearA = Number.parseInt(a.released?.slice(0, 4), 10) || 0;
      const yearB = Number.parseInt(b.released?.slice(0, 4), 10) || 0;
      return yearB - yearA || a.name.localeCompare(b.name, 'es');
    });
    if (librarySort === 'rating') return filtered.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.name.localeCompare(b.name, 'es'));
    return filtered;
  }, [games, activeFilter, librarySearch, librarySort]);

  const counts = useMemo(() => ({
    all: games.length,
    played: games.filter((game) => game.status === 'Completado').length,
    platinum: games.filter((game) => game.platinum).length
  }), [games]);

  function signOut() {
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setGames([]);
    setMovies([]);
    setLists([]);
    setSelectedListId('');
    setListDraft(null);
    setView('games');
    setAuthMode('landing');
    setProfileUsername('');
    setProfileImageUrl('');
  }

  async function submitAuth(event) {
    event.preventDefault();
    setMessage('');
    setAuthLoading(true);
    try {
      const route = authMode === 'login' ? '/auth/login' : '/auth/register';
      const data = await request(route, { method: 'POST', body: JSON.stringify({ email, password, ...(authMode === 'register' ? { username } : {}) }) });
      const nextSession = { token: data.token, user: data.user };
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      setSession(nextSession);
      setUsername('');
      setProfileUsername(data.user.username ?? '');
      setProfileImageUrl(data.user.profileImage ?? '');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleGoogleCredential(response) {
    setMessage('');
    setGoogleLoading(true);
    try {
      const data = await request('/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
      const nextSession = { token: data.token, user: data.user };
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      setSession(nextSession);
      setProfileUsername(data.user.username ?? '');
      setProfileImageUrl(data.user.profileImage ?? '');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setGoogleLoading(false);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setProfileSaving(true);
    setMessage('');
    try {
      const { user } = await request('/auth/profile', {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ username: profileUsername, profileImage: profileImageUrl })
      });
      const nextSession = { ...session, user };
      setSession(nextSession);
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      setMessage('Perfil actualizado.');
      request('/public/lists').then(({ lists: entries }) => setCommunityLists(entries)).catch(() => {});
    } catch (error) {
      setMessage(error.message);
    } finally {
      setProfileSaving(false);
    }
  }

  async function searchGames(event) {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setMessage('');
    try {
      const data = await request(`/search?q=${encodeURIComponent(query.trim())}`, { token: session.token });
      setResults(data.results);
      if (!data.results.length) setMessage('No se encontraron juegos con ese nombre.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSearching(false);
    }
  }

  async function addGame(game) {
    setMessage('');
    try {
      const { game: added } = await request('/games', {
        token: session.token,
        method: 'POST',
        body: JSON.stringify(game)
      });
      setGames((current) => [added, ...current]);
      setResults((current) => current.filter((result) => result.id !== game.id));
      celebrate(added.name, 'Añadido a tu biblioteca');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function addCommunityGame(item, backgroundImage) {
    if (!item.rawgId) return;
    setCommunityAddingId(item.rawgId);
    setMessage('');
    try {
      const { game } = await request('/games', {
        token: session.token,
        method: 'POST',
        body: JSON.stringify({ id: item.rawgId, name: item.title, background_image: backgroundImage ?? null })
      });
      setGames((current) => [game, ...current]);
      setMessage(`${game.name} añadido a tu biblioteca.`);
      celebrate(game.name, 'Fichado desde la comunidad');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setCommunityAddingId('');
    }
  }

  async function updateGame(game, changes) {
    const previous = games;
    setGames((current) => current.map((entry) => entry.rawgId === game.rawgId ? { ...entry, ...changes } : entry));
    try {
      await request(`/games/${encodeURIComponent(game.rawgId)}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify(changes)
      });
      if (changes.status === 'Completado' && game.status !== 'Completado') celebrate(game.name, 'Juego completado');
      if (changes.platinum === true) celebrate(game.name, '¡Platino conseguido!');
    } catch (error) {
      setGames(previous);
      setMessage(error.message);
    }
  }

  async function removeGame(game) {
    try {
      await request(`/games/${encodeURIComponent(game.rawgId)}`, { token: session.token, method: 'DELETE' });
      setGames((current) => current.filter((entry) => entry.rawgId !== game.rawgId));
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function createList(kind = 'games') {
    setMessage('');
    try {
      const { list } = await request('/lists', {
        token: session.token,
        method: 'POST',
        body: JSON.stringify(kind === 'movies'
          ? { kind, title: 'Ranking Películas', year: new Date().getFullYear(), sections: MOVIE_STARTER_SECTIONS, isPublic: false }
          : { kind, title: 'Ranking Jugados', year: new Date().getFullYear(), sections: STARTER_SECTIONS, isPublic: false })
      });
      setLists((current) => [list, ...current]);
      setSelectedListId(list.id);
      setListEditing(true);
      setView('lists');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function saveList(event) {
    event.preventDefault();
    if (!selectedList || !listDraft) return;
    setListSaving(true);
    setMessage('');
    try {
      const { list } = await request(`/lists/${selectedList.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ ...listDraft, year: listDraft.year === '' ? null : Number(listDraft.year) })
      });
      setLists((current) => current.map((entry) => entry.id === list.id ? list : entry));
      setListEditing(false);
      setMessage('Lista guardada.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setListSaving(false);
    }
  }

  async function deleteList() {
    if (!selectedList || !window.confirm(`¿Eliminar «${selectedList.title}»? Esta acción no se puede deshacer.`)) return;
    try {
      await request(`/lists/${selectedList.id}`, { token: session.token, method: 'DELETE' });
      const remaining = lists.filter((list) => list.id !== selectedList.id);
      setLists(remaining);
      setSelectedListId(remaining[0]?.id || '');
      setListEditing(false);
      setMessage('Lista eliminada.');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function toggleListVisibility() {
    if (!selectedList) return;
    setListSaving(true);
    setMessage('');
    try {
      const { list } = await request(`/lists/${selectedList.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({
          title: selectedList.title,
          year: selectedList.year,
          sections: selectedList.sections,
          isPublic: !selectedList.isPublic
        })
      });
      setLists((current) => current.map((entry) => entry.id === list.id ? list : entry));
      setMessage(list.isPublic ? 'Lista compartida con la comunidad.' : 'La lista ahora es privada.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setListSaving(false);
    }
  }

  async function updateAdminRole(user, role) {
    try {
      await request(`/admin/users/${user.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ role })
      });
      setAdminUsers((current) => current.map((entry) => entry.id === user.id ? { ...entry, role } : entry));
      setMessage(`Permisos actualizados para ${user.username}.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function updateAdminPassword(user) {
    const newPassword = adminPasswordDrafts[user.id] ?? '';
    if (newPassword.length < 8) {
      setMessage('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    try {
      await request(`/admin/users/${user.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ newPassword })
      });
      setAdminPasswordDrafts((current) => ({ ...current, [user.id]: '' }));
      setMessage(`Contraseña actualizada para ${user.username}.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function removeAdminUser(user) {
    if (!window.confirm(`¿Eliminar la cuenta de ${user.username} (${user.email})? También se borrarán sus listas y juegos.`)) return;
    try {
      await request(`/admin/users/${user.id}`, { token: session.token, method: 'DELETE' });
      setAdminUsers((current) => current.filter((entry) => entry.id !== user.id));
      setMessage(`Cuenta de ${user.username} eliminada.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  function updateListDraft(update) {
    setListDraft((current) => ({ ...current, ...update }));
  }

  function updateSection(sectionIndex, update) {
    const sections = listDraft.sections.map((section, index) => index === sectionIndex ? { ...section, ...update } : section);
    updateListDraft({ sections });
  }

  function updateListItem(sectionIndex, itemIndex, update) {
    const sections = listDraft.sections.map((section, index) => index === sectionIndex
      ? { ...section, items: section.items.map((item, position) => position === itemIndex ? { ...item, ...update } : item) }
      : section);
    updateListDraft({ sections });
  }

  function addSection() {
    updateListDraft({ sections: [...listDraft.sections, { name: 'Nueva sección', icon: '🎮', items: [] }] });
  }

  function addListItem(sectionIndex) {
    const section = listDraft.sections[sectionIndex];
    updateSection(sectionIndex, { items: [...section.items, { title: '', note: '' }] });
  }

  function removeSection(sectionIndex) {
    updateListDraft({ sections: listDraft.sections.filter((_, index) => index !== sectionIndex) });
  }

  function removeListItem(sectionIndex, itemIndex) {
    const section = listDraft.sections[sectionIndex];
    updateSection(sectionIndex, { items: section.items.filter((_, index) => index !== itemIndex) });
  }

  function moveListItem(sectionIndex, itemIndex, offset) {
    const section = listDraft.sections[sectionIndex];
    const nextIndex = itemIndex + offset;
    if (nextIndex < 0 || nextIndex >= section.items.length) return;
    const items = [...section.items];
    [items[itemIndex], items[nextIndex]] = [items[nextIndex], items[itemIndex]];
    updateSection(sectionIndex, { items });
  }

  function moveDraftEntry(from, to) {
    if (!listDraft) return;
    const result = moveSectionItem(listDraft.sections, from, to);
    if (result?.duplicate) setMessage(`«${result.item.title}» ya está en «${result.section.name}».`);
    if (result?.sections) updateListDraft({ sections: result.sections });
  }

  // Arrastrar en la vista de la lista: se guarda al soltar (optimista, se revierte si falla).
  async function moveListEntry(from, to) {
    const list = selectedList;
    if (!list) return;
    const result = moveSectionItem(list.sections, from, to);
    if (result?.duplicate) { setMessage(`«${result.item.title}» ya está en «${result.section.name}».`); return; }
    if (!result?.sections) return;
    const requestId = ++listOrderRequest.current;
    setMessage('');
    setLists((current) => current.map((entry) => entry.id === list.id ? { ...entry, sections: result.sections } : entry));
    try {
      const { list: updatedList } = await request(`/lists/${list.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ title: list.title, year: list.year, sections: result.sections, isPublic: list.isPublic })
      });
      if (requestId === listOrderRequest.current) setLists((current) => current.map((entry) => entry.id === updatedList.id ? updatedList : entry));
    } catch (error) {
      if (requestId === listOrderRequest.current) setLists((current) => current.map((entry) => entry.id === list.id ? list : entry));
      setMessage(`No se pudo guardar el nuevo orden: ${error.message}`);
    }
  }

  function addGameToList(game, list, sectionIndex) {
    return addItemToList(list, sectionIndex, { title: game.name, note: '', rawgId: game.rawgId });
  }

  function addMovieToList(movie, list, sectionIndex) {
    return addItemToList(list, sectionIndex, { title: movie.title, note: '', movieId: movie.movieId });
  }

  async function addItemToList(list, sectionIndex, newItem) {
    const section = list.sections[sectionIndex];
    if (section.items.some((item) => (newItem.rawgId && item.rawgId === newItem.rawgId) || (newItem.movieId && item.movieId === newItem.movieId))) return;
    const sections = list.sections.map((entry, index) => index === sectionIndex
      ? { ...entry, items: [...entry.items, newItem] }
      : entry);
    setListSaving(true);
    setMessage('');
    try {
      const { list: updatedList } = await request(`/lists/${list.id}`, {
        token: session.token,
        method: 'PATCH',
        body: JSON.stringify({ title: list.title, year: list.year, sections, isPublic: list.isPublic })
      });
      setLists((current) => current.map((entry) => entry.id === updatedList.id ? updatedList : entry));
      setMessage(`${newItem.title} añadido a «${section.name}».`);
      celebrate(newItem.title, `Añadido a «${section.name}»`);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setListSaving(false);
    }
  }

  async function addLibraryGame(sectionIndex, id) {
    if (!selectedList) return;
    if (selectedList.kind === 'movies') {
      const movie = movies.find((entry) => entry.movieId === id);
      if (movie) await addMovieToList(movie, selectedList, sectionIndex);
      return;
    }
    const game = games.find((entry) => entry.rawgId === id);
    if (game) await addGameToList(game, selectedList, sectionIndex);
  }

  async function addCommunityMovie(item, poster) {
    if (!item.movieId) return;
    setCommunityAddingId(item.movieId);
    setMessage('');
    try {
      const { movie } = await request('/movies', {
        token: session.token,
        method: 'POST',
        body: JSON.stringify({ id: item.movieId, title: item.title, poster: poster ?? null })
      });
      setMovies((current) => [movie, ...current]);
      setMessage(`${movie.title} añadida a tu videoteca.`);
      celebrate(movie.title, 'Fichada desde la comunidad');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setCommunityAddingId('');
    }
  }

  async function toggleAchievements(game) {
    if (openAchievements === game.rawgId) {
      setOpenAchievements('');
      return;
    }
    setOpenAchievements(game.rawgId);
    if (achievements[game.rawgId]) return;
    setAchievements((current) => ({ ...current, [game.rawgId]: { loading: true, results: [] } }));
    try {
      const data = await request(`/games/${encodeURIComponent(game.rawgId)}/achievements`, { token: session.token });
      setAchievements((current) => ({ ...current, [game.rawgId]: { loading: false, results: data.results } }));
    } catch (error) {
      setAchievements((current) => ({ ...current, [game.rawgId]: { loading: false, error: error.message, results: [] } }));
    }
  }

  const workspaceData = {
    view, communityLists, communityLoading, communityError, news, newsLoading, spotlight, events, eventsLoading, awards, eventAlerts,
    games, movies, addCommunityMovie, darkMode, setDarkMode, communityAddingId, message, setMessage, addCommunityGame, setView,
    adminUsers, adminLoading, session, updateAdminRole, updateAdminPassword, adminPasswordDrafts,
    setAdminPasswordDrafts, removeAdminUser, profileUsername, setProfileUsername, profileImageUrl,
    setProfileImageUrl, profileSaving, saveProfile, createList, lists, listsLoading, selectedListId,
    setSelectedListId, setListEditing, listEditing, selectedList, toggleListVisibility, listSaving, deleteList,
    addLibraryGame, listDraft, setListDraft, saveList, updateListDraft, removeSection, updateSection, removeListItem,
    moveListItem, updateListItem, moveDraftEntry, moveListEntry, addListItem, addSection, counts, query, setQuery, searchGames, searching, results,
    addGame, visibleGames, activeFilter, setActiveFilter, librarySearch, setLibrarySearch, librarySort, setLibrarySort, gamesLoading, noteDrafts, setNoteDrafts,
    updateGame, addGameToList, openAchievements, toggleAchievements, removeGame, achievements
  };
  const navGroups = [
    { code: '01', label: 'BIBLIOTECA', items: [
      { view: 'games', icon: 'games', label: 'Videojuegos', count: counts.all },
      { view: 'movies', icon: 'movies', label: 'Películas y series', count: movies.length },
      { view: 'lists', icon: 'lists', label: 'Mis listas', count: lists.length }
    ] },
    { code: '02', label: 'COMUNIDAD', items: [
      { view: 'community', icon: 'community', label: 'Explorar listas', count: communityLists.length },
      { view: 'bingo', icon: 'bingo', label: 'Bingo GOTY' }
    ] },
    { code: '03', label: 'CUENTA', items: [
      { view: 'profile', icon: 'profile', label: 'Mi perfil' },
      ...(session?.user?.role === 'admin' ? [{ view: 'admin', icon: 'admin', label: 'Administración' }] : [])
    ] }
  ];

  let linkIndex = 0;

  if (!session?.token) {
    if (view === 'bingo' && authMode === 'landing') {
      return (
        <main className="community-page bingo-public-page">
          <header className="community-nav"><BrandLogo href="/" /><div className="community-nav-actions"><ThemeToggle darkMode={darkMode} onToggle={() => setDarkMode((current) => !current)} /><button className="text-action" onClick={() => setAuthMode('login')}>Iniciar sesión</button><button className="button button-dark" onClick={() => setAuthMode('register')}>Crear cuenta <span aria-hidden="true">↗</span></button></div></header>
          <BingoView session={null} spotlight={spotlight} onLogin={() => setAuthMode('login')} onBack={() => setView('games')} />
        </main>
      );
    }
    if (authMode === 'landing') {
      return <CommunityLanding lists={communityLists} loading={communityLoading} error={communityError} latestNews={news} newsLoading={newsLoading} events={events} eventsLoading={eventsLoading} awards={awards} eventAlerts={eventAlerts} spotlight={spotlight} libraryGames={new Map(games.map((game) => [game.rawgId, game]))} darkMode={darkMode} onToggleTheme={() => setDarkMode((current) => !current)} onLogin={() => setAuthMode('login')} onRegister={() => setAuthMode('register')} onBingo={() => setView('bingo')} />;
    }
    return <AuthScreen
      authMode={authMode}
      username={username}
      setUsername={setUsername}
      email={email}
      setEmail={setEmail}
      password={password}
      setPassword={setPassword}
      message={message}
      authLoading={authLoading}
      googleLoading={googleLoading}
      googleConsent={Boolean(consent?.thirdParty)}
      onEnableGoogle={() => saveConsent({ thirdParty: true })}
      darkMode={darkMode}
      spotlight={spotlight}
      onToggleTheme={() => setDarkMode((current) => !current)}
      onSubmit={submitAuth}
      onBack={() => {
        setAuthMode('landing');
        setUsername('');
        setEmail('');
        setPassword('');
        setMessage('');
      }}
      onSwitchMode={() => {
        setAuthMode((current) => current === 'login' ? 'register' : 'login');
        setUsername('');
        setEmail('');
        setPassword('');
        setMessage('');
      }}
    />;
  }

  return (
    <div className={sidebarCollapsed ? 'app-shell sidebar-is-collapsed' : 'app-shell'} style={{ '--boot-delay': bootIntro ? '1.95s' : '0s' }}>
      {booting && <BootSequence username={session.user?.username} onDone={finishBoot} />}
      <aside className="sidebar">
        <div className="sidebar-brand-stack"><BrandLogo href="#top" />
          <button type="button" className="sidebar-toggle icon-button" title={sidebarCollapsed ? 'Expandir barra lateral' : 'Ocultar barra lateral'} aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Ocultar barra lateral'} aria-pressed={sidebarCollapsed} onClick={() => setSidebarCollapsed((current) => !current)}>{sidebarCollapsed ? '⇥' : '⇤'}</button>
        </div>
        <nav className="side-nav" aria-label="Navegación principal">
          {navGroups.map((group) => (
            <div className="side-group" key={group.label}>
              <div className="side-label"><span>{group.code}</span>{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.view}
                  style={{ '--i': linkIndex++ }}
                  type="button"
                  className={view === item.view ? 'side-link side-link-active' : 'side-link'}
                  aria-current={view === item.view ? 'page' : undefined}
                  title={sidebarCollapsed ? item.label : undefined}
                  onClick={() => setView(item.view)}
                >
                  <span className="side-icon"><Icon name={item.icon} /></span>
                  <span className="side-text">{item.label}</span>
                  {item.count !== undefined && <span className="side-count">{String(item.count).padStart(2, '0')}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom"><span className="user-avatar">{session.user?.profileImage ? <img className="profile-avatar-image" src={session.user.profileImage} alt={`Foto de ${session.user.username}`} /> : session.user?.username?.[0]?.toUpperCase() ?? 'J'}</span><div className="user-info"><strong>{session.user?.username ?? 'Mi cuenta'}</strong><span>{session.user?.role === 'admin' ? 'PILOTO · ADMIN' : 'PILOTO'}</span></div><button className="icon-button logout" title="Cerrar sesión" aria-label="Cerrar sesión" onClick={signOut}><Icon name="logout" /></button></div>
      </aside>

      <main className="main-content" id="top">
        {view !== 'community' && <header className="topbar"><span>MI ESPACIO <span className="crumb">/</span> {VIEW_TITLES[view] ?? 'PERFIL'}</span><div className="topbar-actions"><span className="online-dot">SINCRONIZACIÓN ESTABLE</span><EventBell alerts={eventAlerts} onOpen={openEvents} /><ThemeToggle darkMode={darkMode} onToggle={() => setDarkMode((current) => !current)} /></div></header>}
        <div className="view-stage" key={view}>
          {view === 'movies' ? <MoviesView session={session} movies={movies} setMovies={setMovies} moviesLoading={moviesLoading} lists={lists} listSaving={listSaving} addMovieToList={addMovieToList} /> : <WorkspaceContent data={workspaceData} />}
        </div>
      </main>
    </div>
  );
}

export default App;
