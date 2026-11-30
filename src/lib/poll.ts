/**
 * Calls `fetch` until `isDone` accepts its result, at most `tries` times, `delayMs` apart. Returns
 * the last result either way. For data the backend finishes shortly after a write, e.g. a just
 * uploaded file, which has no URL until its content has been checked.
 */
export async function pollUntil<T>(
  fetch: () => Promise<T>,
  isDone: (value: T) => boolean,
  { tries = 6, delayMs = 500 }: { tries?: number; delayMs?: number } = {},
): Promise<T> {
  let value = await fetch();
  for (let i = 1; i < tries && !isDone(value); i++) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    value = await fetch();
  }
  return value;
}
