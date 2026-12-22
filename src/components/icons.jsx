// Iconos de trazo simple para el menú lateral. Heredan el color del texto.
const PATHS = {
  games: <><path d="M6.5 8h11a4 4 0 0 1 3.9 4.9l-1 4.3a2.4 2.4 0 0 1-4.1 1.1L14.5 16h-5l-1.8 2.3a2.4 2.4 0 0 1-4.1-1.1l-1-4.3A4 4 0 0 1 6.5 8z" /><path d="M8 11v3M6.5 12.5h3" /><circle cx="15.5" cy="11.6" r=".6" fill="currentColor" /><circle cx="17.2" cy="13.4" r=".6" fill="currentColor" /></>,
  movies: <><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M3 9h18M3 15h18M7 5v4M12 5v4M17 5v4M7 15v4M12 15v4M17 15v4" /></>,
  lists: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 5.5l1 1 1.8-2M4 11.5l1 1 1.8-2M4 17.5l1 1 1.8-2" /></>,
  community: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z" /></>,
  bingo: <><rect x="4" y="4" width="16" height="16" /><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16" /><path d="M10.8 10.8l2.4 2.4M13.2 10.8l-2.4 2.4" /></>,
  profile: <><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c1.3-3.6 4-5.4 7.5-5.4s6.2 1.8 7.5 5.4" /></>,
  admin: <><path d="M12 3l7.5 3v5.4c0 4.6-3.1 8.2-7.5 9.6-4.4-1.4-7.5-5-7.5-9.6V6z" /><path d="M9 12l2.1 2.1L15.3 10" /></>,
  logout: <><path d="M14 4h5v16h-5" /><path d="M10 8l-4 4 4 4M6 12h10" /></>
};

export function Icon({ name, size = 18 }) {
  return (
    <svg className="ui-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
