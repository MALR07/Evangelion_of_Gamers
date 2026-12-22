import { useEffect, useRef, useState } from 'react';

const CELEBRATE_EVENT = 'eog:celebrate';
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];

// Lanza un aviso tipo «logro desbloqueado» desde cualquier parte de la app.
export function celebrate(title, subtitle = '', kicker = '+1 UP · LOGRO DESBLOQUEADO') {
  window.dispatchEvent(new CustomEvent(CELEBRATE_EVENT, { detail: { title, subtitle, kicker } }));
}

// Pila de avisos retro en la esquina inferior. Se monta una vez en la app.
export function RetroToastHost() {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(0);

  useEffect(() => {
    const timers = new Set();
    const onCelebrate = (event) => {
      const id = ++nextId.current;
      setToasts((current) => [...current.slice(-2), { id, ...event.detail }]);
      const timer = window.setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
        timers.delete(timer);
      }, 3600);
      timers.add(timer);
    };
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => {
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  return (
    <div className="retro-toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div className="retro-toast" key={toast.id}>
          <span className="retro-coin" aria-hidden="true" />
          <div><span className="retro-toast-kicker">{toast.kicker}</span><strong>{toast.title}</strong>{toast.subtitle && <small>{toast.subtitle}</small>}</div>
        </div>
      ))}
    </div>
  );
}

// Barra de carga por bloques, estilo cartucho.
export function PixelLoader({ label = 'CARGANDO' }) {
  return (
    <div className="pixel-loader" role="status">
      <span className="pixel-loader-label">{label}<span className="pixel-dots" aria-hidden="true">...</span></span>
      <span className="pixel-loader-bar" aria-hidden="true">{Array.from({ length: 10 }, (_, index) => <i key={index} style={{ '--i': index }} />)}</span>
    </div>
  );
}

// Número que «cuenta» hasta su valor, como un marcador arcade.
export function CountUp({ value, pad = 2 }) {
  const [shown, setShown] = useState(value);
  const previous = useRef(value);

  useEffect(() => {
    const from = previous.current;
    previous.current = value;
    if (from === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return undefined;
    }
    const steps = Math.min(Math.abs(value - from), 18);
    let step = 0;
    const id = window.setInterval(() => {
      step += 1;
      setShown(step >= steps ? value : Math.round(from + ((value - from) * step) / steps));
      if (step >= steps) window.clearInterval(id);
    }, 40);
    return () => window.clearInterval(id);
  }, [value]);

  return <>{String(shown).padStart(pad, '0')}</>;
}

// ↑↑↓↓←→←→BA activa unos segundos el «modo berserk».
export function useKonamiCode() {
  useEffect(() => {
    let position = 0;
    let timer;
    const onKey = (event) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      position = key === KONAMI[position] ? position + 1 : key === KONAMI[0] ? 1 : 0;
      if (position < KONAMI.length) return;
      position = 0;
      document.documentElement.dataset.berserk = 'true';
      celebrate('MODO BERSERK ACTIVADO', 'Sincronización al 400 %');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { delete document.documentElement.dataset.berserk; }, 4200);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(timer);
    };
  }, []);
}
