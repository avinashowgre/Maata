// Map and Set that remember which keys changed since the last commit.
// After mutating a stored object in place, call touch(key).
export class TrackedMap extends Map {
  dirty = new Set();
  set(k, v) { this.dirty?.add(k); return super.set(k, v); }
  delete(k) { this.dirty.add(k); return super.delete(k); }
  touch(k) { this.dirty.add(k); }
}
export class TrackedSet extends Set {
  dirty = new Set();
  add(k) { this.dirty?.add(k); return super.add(k); }
  delete(k) { this.dirty.add(k); return super.delete(k); }
}
