import { useEffect, useMemo, useState } from 'react';
import { request } from '../services/api.js';

const TILE_COUNT = 25;
const MARKS_KEY = 'goty-bingo-marks-v1';
const EMPTY_TILES = Array.from({ length: TILE_COUNT }, () => ({ text: '', image: '' }));
const MAX_IMAGE_BYTES = 300_000;

function readMarks() {
  try {
    const stored = JSON.parse(localStorage.getItem(MARKS_KEY) || '[]');
    return Array.isArray(stored) ? [...new Set(stored.filter((index) => Number.isInteger(index) && index >= 0 && index < TILE_COUNT))] : [];
  } catch {
    return [];
  }
}

function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('No se pudo procesar la imagen.'));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('No se pudo procesar la imagen.'));
          return;
        }
        if (blob.size > MAX_IMAGE_BYTES) {
          reject(new Error('La imagen sigue siendo demasiado pesada. Elige otra de menos de 300 KB.'));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.readAsDataURL(blob);
      }, 'image/webp', 0.78);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('El archivo no es una imagen válida.'));
    };
    image.src = objectUrl;
  });
}

export default function BingoView({ session, spotlight, onLogin, onBack }) {
  const [tiles, setTiles] = useState(EMPTY_TILES);
  const [savedTiles, setSavedTiles] = useState(EMPTY_TILES);
  const [marks, setMarks] = useState(readMarks);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [imagesProcessing, setImagesProcessing] = useState(0);
  const [revision, setRevision] = useState(null);
  const [notice, setNotice] = useState('');
  const [noticeIsError, setNoticeIsError] = useState(false);

  useEffect(() => {
    let active = true;
    const loadBoard = () => request('/bingo', { cache: 'no-store' })
      .then(({ tiles: boardTiles, updatedAt }) => {
        if (!active || editing) return;
        const normalized = Array.from({ length: TILE_COUNT }, (_, index) => ({
          text: String(boardTiles?.[index]?.text ?? ''),
          image: String(boardTiles?.[index]?.image ?? '')
        }));
        setTiles(normalized);
        setSavedTiles(normalized);
        setRevision(updatedAt ?? null);
      })
      .catch((error) => {
        if (active && !editing) {
          setNotice(error.message);
          setNoticeIsError(true);
        }
      })
      .finally(() => {
        if (active && !editing) setLoading(false);
      });
    loadBoard();
    const interval = window.setInterval(loadBoard, 30_000);
    const refreshOnFocus = () => {
      if (!document.hidden) loadBoard();
    };
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [editing]);

  const dirty = useMemo(() => JSON.stringify(tiles) !== JSON.stringify(savedTiles), [tiles, savedTiles]);
  const background = spotlight?.backgroundImage;

  function updateTile(index, changes) {
    setTiles((current) => current.map((tile, tileIndex) => tileIndex === index ? { ...tile, ...changes } : tile));
  }

  function toggleMark(index) {
    setMarks((current) => {
      const next = current.includes(index) ? current.filter((item) => item !== index) : [...current, index];
      try {
        localStorage.setItem(MARKS_KEY, JSON.stringify(next));
      } catch {
        setNotice('No se pudieron guardar tus marcas en este dispositivo.');
        setNoticeIsError(true);
      }
      return next;
    });
  }

  function clearMarks() {
    setMarks([]);
    try {
      localStorage.setItem(MARKS_KEY, '[]');
    } catch {
      setNotice('No se pudieron guardar tus marcas en este dispositivo.');
      setNoticeIsError(true);
    }
  }

  async function handleImage(index, file) {
    if (!file) return;
    setNotice('');
    setImagesProcessing((count) => count + 1);
    try {
      if (file.size > 20_000_000) throw new Error('El archivo no puede superar los 20 MB.');
      const image = await resizeImage(file);
      updateTile(index, { image });
    } catch (error) {
      setNotice(error.message);
      setNoticeIsError(true);
    } finally {
      setImagesProcessing((count) => count - 1);
    }
  }

  async function saveBoard() {
    if (!session?.token || !dirty || saving || imagesProcessing) return;
    setSaving(true);
    setNotice('');
    try {
      const result = await request('/bingo', {
        token: session.token,
        method: 'PUT',
        body: JSON.stringify({ tiles, expectedUpdatedAt: revision })
      });
      setTiles(result.tiles);
      setSavedTiles(result.tiles);
      setRevision(result.updatedAt);
      setEditing(false);
      setNotice('Tablero guardado para todo el mundo.');
      setNoticeIsError(false);
    } catch (error) {
      setNotice(error.message);
      setNoticeIsError(true);
      if (error.message.includes('ha cambiado')) {
        try {
          const latest = await request('/bingo', { cache: 'no-store' });
          const refreshed = Array.from({ length: TILE_COUNT }, (_, index) => ({
            text: String(latest.tiles?.[index]?.text ?? ''),
            image: String(latest.tiles?.[index]?.image ?? '')
          }));
          setTiles(refreshed);
          setSavedTiles(refreshed);
          setRevision(latest.updatedAt ?? null);
          setEditing(false);
        } catch (reloadError) {
          setNotice(`${error.message} ${reloadError.message}`);
        }
      }
    } finally {
      setSaving(false);
    }
  }

  function discardChanges() {
    setTiles(savedTiles);
    setEditing(false);
    setNotice('');
  }

  return (
    <div className="bingo-page">
      <section className="page-heading bingo-page-heading">
        <div>
          <p className="eyebrow">EL TABLERO DE LA COMUNIDAD</p>
          <h1>Bingo GOTY<span className="heading-period">.</span></h1>
          <p className="page-intro">Un solo tablero para todos. Personaliza las casillas y prepara tus predicciones para la gala.</p>
        </div>
        <div className="bingo-heading-actions">
          {session?.token ? (
            editing ? (
              <>
                <button type="button" className="button button-add" onClick={discardChanges} disabled={saving || imagesProcessing > 0}>Cancelar</button>
                <button type="button" className="button button-dark" onClick={saveBoard} disabled={!dirty || saving || imagesProcessing > 0}>{saving ? 'Guardando…' : imagesProcessing ? 'Procesando imágenes…' : 'Guardar tablero'}<span aria-hidden="true">↗</span></button>
              </>
            ) : (
              <>
                <button type="button" className="button button-add" disabled={loading} onClick={() => { setEditing(true); setNotice(''); }}>Editar tablero <span aria-hidden="true">✎</span></button>
                <button type="button" className="button button-dark" onClick={clearMarks}>Limpiar marcas</button>
              </>
            )
          ) : (
            <button type="button" className="button button-dark" onClick={onLogin}>Inicia sesión para editar <span aria-hidden="true">↗</span></button>
          )}
        </div>
      </section>

      <section className="bingo-board-section">
        <div className="bingo-cover" style={background ? { backgroundImage: `linear-gradient(90deg, rgba(20, 15, 29, .92), rgba(20, 15, 29, .38)), url("${background}")` } : undefined}>
          <span className="bingo-cover-kicker">EVANGELION OF GAMERS <span>/</span> THE GAME AWARDS</span>
          <h2>¿Qué pasará en la gala?</h2>
          <p>Marca tus predicciones mientras ves los premios. Las casillas tachadas se guardan solo en este dispositivo.</p>
          <span className="bingo-cover-badge">25 CASILLAS <span>·</span> {marks.length} MARCADAS</span>
        </div>

        <div className="bingo-toolbar">
          <div><span className="bingo-live-dot" />{editing ? 'MODO EDICIÓN' : 'MODO JUEGO'}<span className="bingo-toolbar-divider">/</span>{loading ? 'CARGANDO TABLERO' : 'TABLERO GLOBAL'}</div>
          {!session?.token && <span>Las marcas son privadas · <button type="button" onClick={onLogin}>Inicia sesión para editar</button></span>}
          {session?.token && editing && <span>{imagesProcessing ? 'Procesando imágenes…' : 'Añade texto e imágenes · guarda para publicar los cambios'}</span>}
        </div>

        {notice && <p className={noticeIsError ? 'notice bingo-notice bingo-notice-error' : 'notice bingo-notice'} role={noticeIsError ? 'alert' : 'status'}>{notice}</p>}

        {loading ? <div className="empty-state bingo-loading">Cargando el tablero compartido…</div> : (
          <div className={editing ? 'bingo-grid bingo-grid-editing' : 'bingo-grid'} aria-label="Tablero de bingo de The Game Awards">
            {tiles.map((tile, index) => (
              <article className={`bingo-tile${marks.includes(index) ? ' bingo-tile-marked' : ''}${tile.image ? ' bingo-tile-has-image' : ''}`} key={index}>
                {tile.image && <img className="bingo-tile-image" src={tile.image} alt="" />}
                <span className="bingo-tile-number">{String(index + 1).padStart(2, '0')}</span>
                {editing ? (
                  <>
                    <textarea aria-label={`Texto de la casilla ${index + 1}`} maxLength="160" placeholder="Escribe una predicción…" value={tile.text} disabled={saving} onChange={(event) => updateTile(index, { text: event.target.value })} />
                    <label className="bingo-image-picker">
                      <input type="file" accept="image/*" aria-label={`Añadir imagen a la casilla ${index + 1}`} disabled={saving} onChange={(event) => { handleImage(index, event.target.files?.[0]); event.target.value = ''; }} />
                      {tile.image ? 'Cambiar imagen' : '＋ Añadir imagen'}
                    </label>
                    {tile.image && <button type="button" className="bingo-image-remove" aria-label={`Quitar imagen de la casilla ${index + 1}`} disabled={saving} onClick={() => updateTile(index, { image: '' })}>×</button>}
                  </>
                ) : (
                  <button type="button" className="bingo-tile-play" aria-pressed={marks.includes(index)} onClick={() => toggleMark(index)} aria-label={`${tile.text || `Casilla ${index + 1}`}${marks.includes(index) ? ', marcada' : ', sin marcar'}`}>
                    <span>{tile.text || '¿Qué crees que pasará?'}</span>
                  </button>
                )}
                {marks.includes(index) && <span className="bingo-mark-indicator" aria-hidden="true">✓</span>}
              </article>
            ))}
          </div>
        )}
        <div className="bingo-board-footer"><span>UN TABLERO COMPARTIDO · TUS MARCAS, PRIVADAS</span><span>EVANGELION OF GAMERS</span></div>
      </section>
      {!session?.token && (
        <section className="bingo-login-prompt">
          <div><strong>¿Tienes una idea para el tablero?</strong><span>Las propuestas guardadas se actualizan para toda la comunidad.</span></div>
          <button type="button" className="button button-dark" onClick={onLogin}>Inicia sesión para editar <span>↗</span></button>
        </section>
      )}
      {onBack && <button type="button" className="text-action bingo-back" onClick={onBack}>← Volver a la página principal</button>}
    </div>
  );
}
