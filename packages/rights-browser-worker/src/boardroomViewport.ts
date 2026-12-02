/** Bound remote rendering resources before accepting a client viewport. */
export function boardroomViewportSize(width: unknown, height: unknown) {
  if (typeof width !== 'number' || typeof height !== 'number'
      || !Number.isInteger(width) || !Number.isInteger(height)
      || width < 320 || width > 1920 || height < 240 || height > 1440) return undefined;
  return { width, height };
}
