import { useCallback, useEffect, useRef, useState } from 'react';

const CONSENT_COOKIE = 'eog_consent';
const CONSENT_VERSION = 1;
const CONSENT_MAX_AGE = 60 * 60 * 24 * 180;
const CONSENT_EVENT = 'eog:consent';
const OPEN_LEGAL_EVENT = 'eog:legal';
const OPEN_SETTINGS_EVENT = 'eog:cookie-settings';
const LAST_UPDATED = '22 de diciembre de 2026';

const SITE_NAME = 'Evangelion of Gamers';
const OWNER = 'MALR07';
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || '';
const CONTACT_URL = 'https://github.com/MALR07';

// --- Consentimiento: se guarda en una cookie propia ---
export function readConsent() {
  const match = document.cookie.match(new RegExp(`(?:^|; )${CONSENT_COOKIE}=([^;]*)`));
  if (!match) return null;
  try {
    const value = JSON.parse(decodeURIComponent(match[1]));
    return value?.v === CONSENT_VERSION ? value : null;
  } catch {
    return null;
  }
}

export function saveConsent({ thirdParty }) {
  const previous = readConsent();
  const value = { v: CONSENT_VERSION, necessary: true, thirdParty: Boolean(thirdParty), date: new Date().toISOString() };
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Max-Age=${CONSENT_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: value }));
  // Un script de terceros ya cargado no se puede descargar: al retirar el permiso se recarga la página.
  if (previous?.thirdParty && !value.thirdParty && document.getElementById('google-identity-script')) window.location.reload();
  return value;
}

export function useConsent() {
  const [consent, setConsent] = useState(() => readConsent());
  useEffect(() => {
    const onChange = (event) => setConsent(event.detail);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);
  return consent;
}

export const openLegal = (page = 'privacy') => window.dispatchEvent(new CustomEvent(OPEN_LEGAL_EVENT, { detail: page }));
export const openCookieSettings = () => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));

let googleScriptPromise;
export function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve();
  googleScriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = 'google-identity-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = resolve;
    script.onerror = () => {
      googleScriptPromise = null;
      script.remove();
      reject(new Error('No se pudo cargar Google.'));
    };
    document.head.appendChild(script);
  });
  return googleScriptPromise;
}

export function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Información legal">
      <button type="button" onClick={() => openLegal('legal')}>Aviso legal</button>
      <button type="button" onClick={() => openLegal('privacy')}>Privacidad</button>
      <button type="button" onClick={() => openLegal('cookies')}>Cookies</button>
      <button type="button" onClick={() => openLegal('terms')}>Términos</button>
      <button type="button" onClick={openCookieSettings}>Configurar cookies</button>
    </nav>
  );
}

function ContactLine() {
  return CONTACT_EMAIL
    ? <>escribiendo a <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></>
    : <>a través del perfil de GitHub del proyecto, <a href={CONTACT_URL} target="_blank" rel="noopener noreferrer">github.com/{OWNER}</a></>;
}

function LegalNotice() {
  return <>
    <p>En cumplimiento de la Ley 34/2002, de servicios de la sociedad de la información y de comercio electrónico (LSSI-CE), se informa de lo siguiente:</p>
    <h3>Titular</h3>
    <p><strong>{SITE_NAME}</strong> es un proyecto personal, gratuito y sin ánimo de lucro desarrollado por <strong>{OWNER}</strong>. Puedes contactar con el titular <ContactLine />.</p>
    <h3>Objeto</h3>
    <p>La web permite llevar un registro personal de videojuegos y películas, crear listas, compartirlas con la comunidad y consultar noticias y eventos del sector.</p>
    <h3>Propiedad intelectual e industrial</h3>
    <p>El código y el diseño de la web pertenecen a su autor. Los nombres, logotipos, carátulas, pósteres e imágenes de videojuegos, películas, eventos y compañías pertenecen a sus respectivos titulares y se muestran solo con fines informativos.</p>
    <p>{SITE_NAME} es un proyecto de fans <strong>no afiliado</strong> a Khara, Gainax ni a los titulares de <em>Neon Genesis Evangelion</em>, ni a The Game Awards, Sony, Nintendo, Microsoft o cualquier otra compañía mencionada.</p>
    <h3>Fuentes de datos</h3>
    <ul>
      <li>Datos e imágenes de videojuegos: <a href="https://rawg.io/" target="_blank" rel="noopener noreferrer">RAWG</a> e <a href="https://www.igdb.com/" target="_blank" rel="noopener noreferrer">IGDB</a>.</li>
      <li>Datos de películas: iTunes Search API de Apple y, si está configurado, <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a>. Este producto usa la API de TMDB, pero no está respaldado ni certificado por TMDB.</li>
      <li>Ganadores de The Game Awards: <a href="https://es.wikipedia.org/" target="_blank" rel="noopener noreferrer">Wikipedia</a>, bajo licencia CC BY-SA.</li>
      <li>Noticias y titulares: Vandal, Hobby Consolas y Google News. Cada titular enlaza a su medio original.</li>
    </ul>
    <h3>Responsabilidad</h3>
    <p>La web se ofrece «tal cual». El titular no se hace responsable de los contenidos de sitios externos enlazados ni de las listas o textos publicados por los usuarios, aunque retirará cualquier contenido ilícito en cuanto tenga conocimiento de él.</p>
  </>;
}

function PrivacyPolicy() {
  return <>
    <h3>Responsable del tratamiento</h3>
    <p><strong>{OWNER}</strong>, titular de {SITE_NAME}. Contacto: <ContactLine />.</p>
    <h3>Qué datos tratamos</h3>
    <ul>
      <li><strong>Cuenta:</strong> correo electrónico, nombre de usuario, contraseña (guardada solo como hash cifrado con bcrypt, nunca en claro), rol y, si lo añades, la URL de tu foto de perfil.</li>
      <li><strong>Inicio de sesión con Google</strong> (solo si lo usas): correo, nombre y foto que Google nos facilita.</li>
      <li><strong>Tu contenido:</strong> juegos y películas de tu biblioteca, estados, notas, puntuaciones, listas y cambios en el bingo compartido.</li>
      <li><strong>Datos técnicos:</strong> el proveedor de alojamiento puede registrar la dirección IP y datos de la petición por motivos de seguridad y funcionamiento.</li>
    </ul>
    <h3>Para qué y con qué base legal</h3>
    <ul>
      <li>Prestarte el servicio que solicitas al crear tu cuenta: guardar tu biblioteca y tus listas (art. 6.1.b RGPD).</li>
      <li>Cargar el inicio de sesión de Google, solo si das tu consentimiento (art. 6.1.a RGPD).</li>
      <li>Mantener la seguridad de la web y evitar abusos (interés legítimo, art. 6.1.f RGPD).</li>
    </ul>
    <p>No usamos tus datos para publicidad, no elaboramos perfiles y no vendemos ni cedemos datos a nadie.</p>
    <h3>Qué es público</h3>
    <p>Tus listas son privadas salvo que las compartas. Si lo haces, la comunidad verá tu nombre de usuario, tu foto de perfil y el contenido de esas listas. <strong>Tu correo nunca se muestra.</strong></p>
    <h3>Quién más interviene</h3>
    <ul>
      <li><strong>Netlify</strong> (alojamiento y funciones del servidor) y el proveedor de la base de datos PostgreSQL, como encargados del tratamiento.</li>
      <li><strong>Google</strong>, si usas su inicio de sesión. Además, las tipografías se cargan desde Google Fonts, lo que implica que tu navegador comunica tu IP a Google.</li>
      <li>Cuando buscas un juego o una película, nuestro servidor envía <em>solo el texto de la búsqueda</em> a RAWG/IGDB o a iTunes/TMDB, sin ningún dato tuyo.</li>
      <li>Las portadas e imágenes se cargan directamente desde sus servidores de origen (por ejemplo, Steam, PlayStation, RAWG o Apple), que pueden ver tu IP.</li>
    </ul>
    <p>Algunos de estos proveedores están en Estados Unidos; las transferencias se amparan en el Marco de Privacidad de Datos UE-EE. UU. o en cláusulas contractuales tipo.</p>
    <h3>Cuánto tiempo</h3>
    <p>Mientras tu cuenta exista. Si se elimina, se borran también tus juegos, películas y listas. Tus cambios en el bingo quedan sin autor asociado.</p>
    <h3>Tus derechos</h3>
    <p>Puedes ejercer los derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad contactando <ContactLine />. Tu nombre y tu foto puedes cambiarlos tú mismo desde «Mi perfil». Si consideras que no hemos atendido bien tu solicitud, puedes reclamar ante la <a href="https://www.aepd.es/" target="_blank" rel="noopener noreferrer">Agencia Española de Protección de Datos</a>.</p>
    <h3>Edad mínima</h3>
    <p>Para crear una cuenta debes tener al menos 14 años.</p>
  </>;
}

function CookiePolicy() {
  const rows = [
    ['eog_consent', 'Cookie propia', 'Recordar qué has elegido en este aviso de cookies.', '6 meses'],
    ['savepoint-session', 'Almacenamiento local', 'Mantener tu sesión iniciada (token de acceso).', 'Hasta cerrar sesión; el token caduca a los 14 días'],
    ['savepoint-theme', 'Almacenamiento local', 'Recordar el modo claro u oscuro.', 'Hasta que lo borres'],
    ['savepoint-sidebar-collapsed', 'Almacenamiento local', 'Recordar si plegaste la barra lateral.', 'Hasta que lo borres'],
    ['goty-bingo-marks-v1', 'Almacenamiento local', 'Guardar tus marcas del bingo en este dispositivo.', 'Hasta que lo borres'],
    ['eog-event-seen / eog-event-alerts', 'Almacenamiento local', 'Saber qué titulares de eventos ya viste y si activaste los avisos.', 'Hasta que lo borres']
  ];
  return <>
    <p>Una cookie es un pequeño archivo que la web guarda en tu navegador. El almacenamiento local funciona de forma parecida. Aquí te contamos exactamente qué guardamos.</p>
    <h3>Necesarias (siempre activas)</h3>
    <p>Son imprescindibles para que la web funcione o sirven para algo que tú mismo pides, como mantener la sesión o el modo oscuro. Por eso no requieren consentimiento (art. 22.2 LSSI).</p>
    <div className="legal-table-wrap"><table className="legal-table"><thead><tr><th>Nombre</th><th>Tipo</th><th>Para qué</th><th>Duración</th></tr></thead><tbody>{rows.map((row) => <tr key={row[0]}>{row.map((cell, index) => <td key={index}>{index === 0 ? <code>{cell}</code> : cell}</td>)}</tr>)}</tbody></table></div>
    <h3>Servicios de terceros (solo si los aceptas)</h3>
    <p><strong>Google Identity Services</strong> (accounts.google.com) permite el botón «Continuar con Google». Al cargarse, Google puede instalar sus propias cookies. Más información en la <a href="https://policies.google.com/technologies/cookies?hl=es" target="_blank" rel="noopener noreferrer">política de cookies de Google</a>.</p>
    <h3>Lo que no usamos</h3>
    <p>No usamos cookies de publicidad, analítica ni seguimiento.</p>
    <h3>Cómo cambiar tu elección</h3>
    <p>Puedes cambiarla cuando quieras desde «Configurar cookies», en el pie de cualquier página. También puedes borrar las cookies y el almacenamiento local desde la configuración de tu navegador; si lo haces, se cerrará tu sesión.</p>
    <p><button type="button" className="button button-dark" onClick={openCookieSettings}>Configurar cookies <span aria-hidden="true">↗</span></button></p>
  </>;
}

function TermsOfUse() {
  return <>
    <h3>Uso del servicio</h3>
    <p>{SITE_NAME} es gratuito. Al crear una cuenta te comprometes a dar datos verdaderos, a custodiar tu contraseña y a usar la web de forma respetuosa.</p>
    <h3>Contenido de los usuarios</h3>
    <p>Eres responsable de lo que publicas: nombres de listas, notas, fotos de perfil y casillas del bingo compartido. No está permitido publicar contenido ilegal, ofensivo, que suplante a otras personas o que infrinja derechos de terceros.</p>
    <p>Al compartir una lista, autorizas que se muestre públicamente en la comunidad junto a tu nombre de usuario y tu foto. Puedes dejar de compartirla cuando quieras.</p>
    <h3>Moderación</h3>
    <p>La administración puede retirar contenido o eliminar cuentas que incumplan estas normas.</p>
    <h3>Disponibilidad</h3>
    <p>Es un proyecto personal: puede tener interrupciones, cambios o cerrar en el futuro. Los datos de juegos, películas, noticias y premios proceden de servicios externos y pueden contener errores.</p>
    <h3>Cambios</h3>
    <p>Si estas condiciones cambian de forma importante, lo indicaremos en la web.</p>
  </>;
}

const PAGES = [
  { id: 'legal', label: 'Aviso legal', Component: LegalNotice },
  { id: 'privacy', label: 'Privacidad', Component: PrivacyPolicy },
  { id: 'cookies', label: 'Cookies', Component: CookiePolicy },
  { id: 'terms', label: 'Términos de uso', Component: TermsOfUse }
];

function LegalModal({ page, onChange, onClose }) {
  const closeRef = useRef(null);
  const current = PAGES.find((entry) => entry.id === page) ?? PAGES[1];
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div className="legal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="legal-modal" role="dialog" aria-modal="true" aria-labelledby="legal-title">
        <header className="legal-modal-header">
          <div><span className="eyebrow">DOCUMENTACIÓN NERV · ACTUALIZADO EL {LAST_UPDATED.toUpperCase()}</span><h2 id="legal-title">{current.label}<span>.</span></h2></div>
          <button ref={closeRef} type="button" className="legal-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </header>
        <nav className="legal-tabs" role="tablist" aria-label="Documentos legales">{PAGES.map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={entry.id === current.id} className={entry.id === current.id ? 'legal-tab legal-tab-active' : 'legal-tab'} onClick={() => onChange(entry.id)}>{entry.label}</button>)}</nav>
        <div className="legal-body" key={current.id}><current.Component /></div>
      </div>
    </div>
  );
}

// Banner de cookies + visor de documentos legales. Se monta una vez en main.jsx.
export function LegalHost() {
  const consent = useConsent();
  const [page, setPage] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [thirdPartyDraft, setThirdPartyDraft] = useState(false);

  useEffect(() => {
    const onOpenLegal = (event) => setPage(event.detail);
    const onOpenSettings = () => {
      setThirdPartyDraft(readConsent()?.thirdParty ?? false);
      setSettingsOpen(true);
      setPage(null);
    };
    window.addEventListener(OPEN_LEGAL_EVENT, onOpenLegal);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    return () => {
      window.removeEventListener(OPEN_LEGAL_EVENT, onOpenLegal);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    };
  }, []);

  const closeLegal = useCallback(() => setPage(null), []);

  const choose = (thirdParty) => {
    saveConsent({ thirdParty });
    setSettingsOpen(false);
  };

  return (
    <>
      {(!consent || settingsOpen) && (
        <section className="cookie-banner" role="dialog" aria-labelledby="cookie-title" aria-describedby="cookie-text">
          <div className="cookie-banner-copy">
            <span className="cookie-kicker"><i aria-hidden="true" />PROTOCOLO DE COOKIES</span>
            <h2 id="cookie-title">Antes de continuar, piloto</h2>
            <p id="cookie-text">Usamos una cookie propia y almacenamiento local necesarios para que la web funcione: tu sesión, el modo oscuro, tus marcas del bingo… No usamos publicidad ni analítica. Solo si lo aceptas cargaremos el inicio de sesión de Google, que puede instalar sus propias cookies. <button type="button" className="cookie-link" onClick={() => setPage('cookies')}>Más información</button></p>
            {settingsOpen && <div className="cookie-options">
              <label className="cookie-option"><input type="checkbox" checked disabled /><span><strong>Necesarias</strong><small>Siempre activas. Sesión, preferencias y tu elección de cookies.</small></span></label>
              <label className="cookie-option"><input type="checkbox" checked={thirdPartyDraft} onChange={(event) => setThirdPartyDraft(event.target.checked)} /><span><strong>Servicios de terceros</strong><small>Inicio de sesión con Google (Google Identity Services).</small></span></label>
            </div>}
          </div>
          <div className="cookie-actions">
            {settingsOpen
              ? <button type="button" className="button button-add" onClick={() => choose(thirdPartyDraft)}>Guardar selección</button>
              : <button type="button" className="button button-add" onClick={() => { setThirdPartyDraft(consent?.thirdParty ?? false); setSettingsOpen(true); }}>Configurar</button>}
            <button type="button" className="button button-dark" onClick={() => choose(false)}>Solo necesarias</button>
            <button type="button" className="button button-dark" onClick={() => choose(true)}>Aceptar todo</button>
          </div>
        </section>
      )}
      {page && <LegalModal page={page} onChange={setPage} onClose={closeLegal} />}
    </>
  );
}
