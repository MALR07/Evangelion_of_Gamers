import { useCallback, useEffect, useState } from 'react';
import { formatListDate } from '../utils/format.js';
import { PixelLoader, celebrate } from './RetroFx.jsx';

const SEEN_KEY = 'eog-event-seen';
const ALERTS_KEY = 'eog-event-alerts';
const FRESH_MS = 48 * 60 * 60 * 1000;

function isFresh(headline) {
  return Date.now() - Date.parse(headline.publishedAt) < FRESH_MS;
}

function timeAgo(value) {
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

function inSeason(event) {
  if (!event.months) return false;
  const month = new Date().getMonth() + 1;
  return event.months.includes(month) || event.months.includes((month % 12) + 1);
}

// Detecta titulares nuevos de eventos: aviso retro siempre y notificación del navegador si se activó.
// La primera visita solo memoriza lo que hay, para no lanzar una avalancha de avisos.
export function useEventAlerts(events) {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [enabled, setEnabled] = useState(() => supported && localStorage.getItem(ALERTS_KEY) === 'on' && Notification.permission === 'granted');
  const [unread, setUnread] = useState([]);

  useEffect(() => {
    if (!events.length) return;
    const fresh = events.flatMap((event) => event.headlines.filter(isFresh).map((headline) => ({ ...headline, eventName: event.name })));
    let seen = null;
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY)); } catch {}
    if (!Array.isArray(seen)) {
      localStorage.setItem(SEEN_KEY, JSON.stringify(fresh.map((headline) => headline.id)));
      return;
    }
    const seenIds = new Set(seen);
    const newOnes = fresh.filter((headline) => !seenIds.has(headline.id));
    if (!newOnes.length) return;
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...newOnes.map((headline) => headline.id)].slice(-400)));
    setUnread((current) => [...newOnes, ...current].slice(0, 20));
    for (const headline of newOnes.slice(0, 3)) {
      celebrate(headline.eventName, headline.title, '◉ NUEVO EN DIRECTOS');
      if (enabled && Notification.permission === 'granted') {
        try { new Notification(`${headline.eventName} · Evangelion of Gamers`, { body: headline.title, icon: '/logo.jpg', tag: headline.id }); } catch {}
      }
    }
  }, [events, enabled]);

  const toggle = useCallback(async () => {
    if (!supported) return;
    if (enabled) {
      localStorage.setItem(ALERTS_KEY, 'off');
      setEnabled(false);
      return;
    }
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission === 'granted') {
      localStorage.setItem(ALERTS_KEY, 'on');
      setEnabled(true);
      celebrate('Avisos activados', 'Te avisaremos de nuevos directos mientras tengas la web abierta', '◉ SISTEMA DE ALERTAS');
    }
  }, [enabled, supported]);

  return { supported, enabled, toggle, unread, markRead: () => setUnread([]), denied: supported && Notification.permission === 'denied' };
}

export function EventBell({ alerts, onOpen }) {
  const count = alerts?.unread.length ?? 0;
  return (
    <button type="button" className={count ? 'event-bell event-bell-active' : 'event-bell'} title={count ? `${count} novedades de eventos` : 'Eventos y directos'} aria-label={count ? `${count} novedades de eventos` : 'Eventos y directos'} onClick={onOpen}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></svg>
      {count > 0 && <b>{count > 9 ? '9+' : count}</b>}
    </button>
  );
}

export function EventsPanel({ events, loading, alerts }) {
  return (
    <section className="events-section" id="eventos" aria-labelledby="events-title">
      <header className="events-heading">
        <div><p className="eyebrow">CALENDARIO DE DIRECTOS</p><h2 id="events-title">Eventos y directos<span>.</span></h2><p>Titulares de los últimos 30 días sobre cada evento. Se revisan solos cada hora y media.</p></div>
        {alerts?.supported && <button type="button" className={alerts.enabled ? 'button button-add events-alert-on' : 'button button-dark'} disabled={alerts.denied} onClick={alerts.toggle} title={alerts.denied ? 'Has bloqueado las notificaciones en el navegador' : undefined}>{alerts.denied ? 'Avisos bloqueados' : alerts.enabled ? 'Avisos activados' : 'Activar avisos'}<span aria-hidden="true">{alerts.enabled ? '◉' : '◎'}</span></button>}
      </header>
      {loading && !events.length ? <PixelLoader label="BUSCANDO SEÑAL" /> : !events.length ? <p className="awards-empty">No se pudieron cargar los eventos ahora mismo.</p> : (
        <div className="events-grid">{events.map((event, index) => {
          const hasFresh = event.headlines.some(isFresh);
          return (
            <article className={`events-card events-card-${event.id}`} key={event.id} style={{ '--i': index }}>
              <header>
                <span className="events-brand">{event.brand}</span>
                <div className="events-badges">{hasFresh && <span className="events-badge events-badge-new">NUEVO</span>}{inSeason(event) && <span className="events-badge">EN TEMPORADA</span>}</div>
              </header>
              <h3>{event.name}</h3>
              <p className="events-season">{event.season}</p>
              {event.headlines.length ? <ul>{event.headlines.slice(0, 3).map((headline) => <li key={headline.id}><a href={headline.url} target="_blank" rel="noopener noreferrer">{headline.title}</a><small>{headline.source ? `${headline.source} · ` : ''}{timeAgo(headline.publishedAt)}</small></li>)}</ul> : <p className="events-empty">Sin novedades en los últimos 30 días.</p>}
              <a className="events-official" href={event.url} target="_blank" rel="noopener noreferrer">Web oficial <span aria-hidden="true">↗</span></a>
            </article>
          );
        })}</div>
      )}
    </section>
  );
}

function AwardCover({ entry, className }) {
  return entry?.image
    ? <img className={className} src={entry.image} alt="" loading="lazy" />
    : <span className={`${className} awards-cover-fallback`} aria-hidden="true">{entry?.title?.slice(0, 1) ?? '?'}</span>;
}

export function AwardsPanel({ awards, awardNews }) {
  const [showAll, setShowAll] = useState(false);
  const newsGrid = awardNews.length > 0 && <div className="awards-news-grid">{awardNews.map((entry) => <a className="awards-news-item" href={entry.url} target="_blank" rel="noopener noreferrer" key={entry.id}><span>{entry.subtitle}</span><strong>{entry.title}</strong><small>Leer noticia <span aria-hidden="true">↗</span></small></a>)}</div>;
  const officialLink = <a className="awards-official-link" href="https://thegameawards.com/" target="_blank" rel="noopener noreferrer">Web oficial <span aria-hidden="true">↗</span></a>;

  if (!awards?.categories?.length) {
    return (
      <section className="awards-section" aria-labelledby="awards-title">
        <header className="awards-heading"><div><h2 id="awards-title">The Game Awards<span>.</span></h2><p>Todavía no hay resultados disponibles. Esta sección se revisa sola cada mes (y cada 12 horas en noviembre y diciembre, cuando hay nominaciones y gala).</p></div>{officialLink}</header>
        {newsGrid || <p className="awards-empty">Cuando los medios publiquen novedades de los premios, aparecerán aquí.</p>}
      </section>
    );
  }

  const winners = awards.status === 'winners';
  const [goty, ...rest] = awards.categories;
  const gotyEntry = goty.winner ?? goty.nominees[0];
  const visibleRest = showAll ? rest : rest.slice(0, 11);

  return (
    <section className="awards-section" aria-labelledby="awards-title">
      <header className="awards-heading">
        <div><p className="eyebrow">{winners ? 'GANADORES' : 'NOMINADOS'} · EDICIÓN {awards.year}</p><h2 id="awards-title">The Game Awards {awards.year}<span>.</span></h2><p>{winners ? 'Los juegos que se llevaron los premios de la gala.' : 'La gala aún no se ha celebrado: estos son los nominados.'} Actualizado el {formatListDate(awards.fetchedAt)} · próxima revisión el {formatListDate(awards.nextRefresh)}.</p></div>
        {officialLink}
      </header>

      <article className="awards-goty">
        <div className="awards-goty-art"><AwardCover entry={gotyEntry} className="awards-goty-image" /><span className="awards-trophy" aria-hidden="true">🏆</span></div>
        <div className="awards-goty-copy">
          <span className="awards-goty-kicker">{winners ? goty.name.toUpperCase() : `NOMINADOS · ${goty.name.toUpperCase()}`}</span>
          {winners && goty.winner ? <><h3>{goty.winner.title}</h3>{goty.winner.by && <p>{goty.winner.by}</p>}</> : <h3>¿Quién ganará?</h3>}
          {goty.nominees.length > 0 && <div className="awards-nominees"><span>{winners ? 'TAMBIÉN NOMINADOS' : 'CANDIDATOS'}</span><ul>{goty.nominees.map((entry) => <li key={entry.title}>{entry.title}</li>)}</ul></div>}
        </div>
      </article>

      <div className="awards-category-grid">{visibleRest.map((category, index) => {
        const entry = category.winner ?? category.nominees[0];
        return (
          <article className="awards-category" key={category.name} style={{ '--i': index }}>
            <AwardCover entry={entry} className="awards-category-image" />
            <div><span>{category.name}</span><strong>{category.winner ? category.winner.title : 'Por anunciar'}</strong><small>{category.winner ? (category.winner.by || '') : `${category.nominees.length} nominados`}</small></div>
          </article>
        );
      })}</div>
      {rest.length > 11 && <button type="button" className="community-list-toggle awards-more" onClick={() => setShowAll((current) => !current)}>{showAll ? 'Mostrar menos ↑' : `Ver las ${rest.length} categorías ↓`}</button>}
      {newsGrid}
      <p className="awards-source">Datos: <a href={awards.source} target="_blank" rel="noopener noreferrer">Wikipedia</a>. Portadas: RAWG.</p>
    </section>
  );
}
