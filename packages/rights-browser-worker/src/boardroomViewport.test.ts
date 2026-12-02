import { describe, expect, it } from 'vitest';
import { boardroomViewportSize } from './boardroomViewport.js';

describe('remote viewport resource boundary', () => {
  it('accepts compact panes and large desktop panes', () => {
    expect(boardroomViewportSize(320, 240)).toEqual({ width: 320, height: 240 });
    expect(boardroomViewportSize(1920, 1440)).toEqual({ width: 1920, height: 1440 });
    expect(boardroomViewportSize(984, 512)).toEqual({ width: 984, height: 512 });
  });
  it.each([[319, 240], [320, 239], [1921, 900], [1200, 1441],
    [NaN, 900], [1200, Infinity], [640.5, 480], ['1200', 900], [null, 900]])('rejects invalid dimensions %s × %s', (width, height) => {
    expect(boardroomViewportSize(width, height)).toBeUndefined();
  });
});
