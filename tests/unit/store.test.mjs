import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../js/store.js';

function filled() {
  const store = createStore();
  const events = [];
  store.subscribe((e) => events.push(e.type));
  const ids = ['a', 'b', 'c'].map((id) => store.addPage({ id }).id);
  return { store, ids, events };
}
const order = (store) => store.getPages().map((p) => p.id);

test('add, insert at index, defaults', () => {
  const { store } = filled();
  store.addPage({ id: 'x' }, 1);
  assert.deepEqual(order(store), ['a', 'x', 'b', 'c']);
  assert.equal(store.getPage('x').rotation, 0);
  assert.equal(store.getPage('x').filter, 'original');
});

test('move stays within bounds', () => {
  const { store } = filled();
  assert.equal(store.movePage('c', -5), true);
  assert.deepEqual(order(store), ['c', 'a', 'b']);
  assert.equal(store.movePage('c', -1), false);
});

test('rotate wraps around', () => {
  const { store, events } = filled();
  store.rotatePage('a', -90);
  assert.equal(store.getPage('a').rotation, 270);
  store.rotatePage('a', 90);
  assert.equal(store.getPage('a').rotation, 0);
  assert.equal(events.at(-1), 'rotate');
});

test('remove and restore', () => {
  const { store } = filled();
  const removed = store.removePage('b');
  assert.deepEqual(order(store), ['a', 'c']);
  assert.equal(store.restorePage(removed), true);
  assert.deepEqual(order(store), ['a', 'b', 'c']);
  assert.equal(store.restorePage(removed), false);
});

test('clear starts a new document; old removals cannot be restored into it', () => {
  const { store } = filled();
  const removed = store.removePage('a');
  const oldId = store.doc.id;
  store.clear();
  assert.equal(store.count(), 0);
  assert.notEqual(store.doc.id, oldId);
  assert.equal(store.restorePage(removed), false);
});
