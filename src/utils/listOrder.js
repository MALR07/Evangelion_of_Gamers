// Mueve un elemento de una lista entre posiciones o secciones.
// from: { sectionIndex, itemIndex } · to: { sectionIndex, itemIndex } (posición de inserción en la sección destino)
// Devuelve { sections } con el nuevo orden, { duplicate: true } si el destino ya tiene ese juego/título, o null si no cambia nada.
export function moveSectionItem(sections, from, to) {
  const item = sections[from.sectionIndex]?.items[from.itemIndex];
  const target = sections[to.sectionIndex];
  if (!item || !target) return null;
  const sameSection = from.sectionIndex === to.sectionIndex;
  if (!sameSection && target.items.some((entry) => (item.rawgId && entry.rawgId === item.rawgId) || (item.movieId && entry.movieId === item.movieId))) {
    return { duplicate: true, item, section: target };
  }
  let insertAt = Math.max(0, Math.min(to.itemIndex, target.items.length));
  if (sameSection) {
    if (insertAt > from.itemIndex) insertAt -= 1;
    if (insertAt === from.itemIndex) return null;
  }
  const next = sections.map((section) => ({ ...section, items: [...section.items] }));
  next[from.sectionIndex].items.splice(from.itemIndex, 1);
  next[to.sectionIndex].items.splice(insertAt, 0, item);
  return { sections: next };
}
