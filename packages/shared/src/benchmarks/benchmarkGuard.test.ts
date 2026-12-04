import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_MIN_ARTISTS_FLOOR,
  benchmarkMinArtists,
  summarizeBenchmark,
  type BenchmarkObservation,
} from './benchmarkGuard.js';

const artists = (count: number, valueOf: (index: number) => number = index => index + 1): BenchmarkObservation[] =>
  Array.from({ length: count }, (_, index) => ({ artistKey: `a${index}`, value: valueOf(index) }));

describe('summarizeBenchmark', () => {
  it('withholds a metric with fewer than 20 artists, however many observations', () => {
    const nineteen = artists(19).flatMap(observation => [observation, observation, observation]);
    expect(summarizeBenchmark(nineteen)).toEqual({
      status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 19, observations: 57, minArtists: 20,
    });
    expect(summarizeBenchmark([])).toMatchObject({ status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 0 });
  });

  it('publishes nearest-rank quartiles at exactly 20 artists', () => {
    // Values 1..20: p25 = 5th, median = 10th, p75 = 15th value.
    expect(summarizeBenchmark(artists(20))).toEqual({
      status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 5, median: 10, p75: 15,
    });
  });

  it('withholds a metric when one artist is more than 30% of the sample', () => {
    const dominated = [...artists(20), ...Array.from({ length: 9 }, () => ({ artistKey: 'a0', value: 1 }))];
    // a0 has 10 of 29 observations: 34.5%.
    expect(summarizeBenchmark(dominated)).toMatchObject({ status: 'not_enough_data', reason: 'one_artist_dominates', contributingArtists: 20, observations: 29 });
    // At exactly 30% it publishes: 21 artists, a0 with 9 of the 30 observations.
    const atLimit = [...artists(21), ...Array.from({ length: 8 }, () => ({ artistKey: 'a0', value: 1 })), { artistKey: 'a1', value: 2 }];
    expect(atLimit).toHaveLength(30);
    expect(summarizeBenchmark(atLimit).status).toBe('published');
  });

  it('never lets configuration lower k below 20', () => {
    expect(benchmarkMinArtists(5)).toBe(BENCHMARK_MIN_ARTISTS_FLOOR);
    expect(benchmarkMinArtists(Number.NaN)).toBe(20);
    expect(benchmarkMinArtists(25)).toBe(25);
    expect(summarizeBenchmark(artists(24), 25)).toMatchObject({ status: 'not_enough_data', reason: 'too_few_artists', minArtists: 25 });
    expect(summarizeBenchmark(artists(25), 25).status).toBe('published');
  });

  it('refuses observations that are not data', () => {
    expect(() => summarizeBenchmark([{ artistKey: 'a', value: 1.5 }])).toThrow(RangeError);
    expect(() => summarizeBenchmark([{ artistKey: 'a', value: -1 }])).toThrow(RangeError);
    expect(() => summarizeBenchmark([{ artistKey: '', value: 1 }])).toThrow(RangeError);
  });

  it('does not depend on the order observations arrive in', () => {
    const forward = artists(40, index => (index * 7919) % 101);
    expect(summarizeBenchmark([...forward].reverse())).toEqual(summarizeBenchmark(forward));
  });
});
