import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_H, onMap, project } from './geo.ts';

test('known cities land where the approved atlas drew them', () => {
  const near = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.6;
  assert.ok(near(project(51.51, -0.13), [446.3, 100.9]), 'London');
  assert.ok(near(project(38.91, -77.04), [119, 177.4]), 'Washington');
  assert.ok(near(project(30.04, 31.24), [579.7, 223.3]), 'Cairo');
});

test('the map edges are honest', () => {
  assert.ok(Math.abs(project(-14, 0)[1] - MAP_H) < 0.5);
  assert.equal(onMap(30, 31), true);
  assert.equal(onMap(-33.9, 151.2), false, 'Sydney is off this map');
  assert.equal(onMap(37.77, -122.42), false, 'San Francisco is off this map');
});
