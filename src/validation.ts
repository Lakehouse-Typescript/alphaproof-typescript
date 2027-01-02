export function positiveInteger(n: number, name: string): number {
  if (!Number.isSafeInteger(n) || n < 1)
    throw new RangeError(`${name} must be a positive integer`);
  return n;
}
