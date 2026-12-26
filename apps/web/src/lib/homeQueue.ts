export function capHomeContextQueue<T extends { id: string }>(
  track: T,
  list: readonly T[],
  maxUpcoming: number
): T[] {
  const limit = Math.max(0, Math.floor(maxUpcoming));
  const foundIndex = list.findIndex((item) => item.id === track.id);
  if (foundIndex >= 0) {
    return list.slice(foundIndex, foundIndex + 1 + limit);
  }
  return [track, ...list.filter((item) => item.id !== track.id).slice(0, limit)];
}
