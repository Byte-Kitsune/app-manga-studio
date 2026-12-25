/**
 * Three-way merge for JSON documents (the project).
 *
 * Used when the stored project changed elsewhere (MCP, image generation, another tab) while this
 * tab has its own unsaved edits: everything one side changed relative to `base` is kept.
 *
 * - Objects merge per key (additions and deletions on either side are respected).
 * - Arrays whose items all have an `id` merge per item; order follows the side that reordered.
 * - Anything else that both sides changed differently: the local value wins.
 */

type Obj = Record<string, unknown>;
type WithId = { id: string };

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIdArray = (v: unknown): v is WithId[] =>
  Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string');

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

/**
 * Returns `next`, but keeps every object of `prev` whose content did not change. A freshly loaded project would
 * otherwise consist of new objects only, and the app would redraw every page after each small remote change.
 */
export function reuseUnchanged<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    const old = isIdArray(prev) && isIdArray(next) ? new Map(prev.map((x) => [x.id, x])) : null;
    const out = next.map((x, i) => reuseUnchanged(old ? old.get((x as WithId).id) : prev[i], x));
    return (out.length === prev.length && out.every((x, i) => Object.is(x, prev[i])) ? prev : out) as T;
  }
  if (isObj(next) && isObj(prev)) {
    const keys = Object.keys(next);
    const out: Obj = {};
    for (const k of keys) out[k] = reuseUnchanged(prev[k], next[k]);
    const same = keys.length === Object.keys(prev).length && keys.every((k) => k in prev && Object.is(out[k], prev[k]));
    return (same ? prev : out) as T;
  }
  return next;
}

export function merge3<T>(base: T, local: T, remote: T): T {
  if (deepEqual(local, base)) return remote;
  if (deepEqual(remote, base) || deepEqual(local, remote)) return local;
  if (isIdArray(local) && isIdArray(remote)) {
    return mergeById(isIdArray(base) ? base : [], local, remote) as T;
  }
  if (isObj(local) && isObj(remote)) {
    const b: Obj = isObj(base) ? base : {};
    const out: Obj = {};
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const inL = local[k] !== undefined;
      const inR = remote[k] !== undefined;
      const inB = b[k] !== undefined;
      if (inL && inR) out[k] = merge3(b[k], local[k], remote[k]);
      else if (inL) {
        // Missing remotely: deleted there unless local changed it since base.
        if (!(inB && deepEqual(b[k], local[k]))) out[k] = local[k];
      } else if (inR) {
        if (!(inB && deepEqual(b[k], remote[k]))) out[k] = remote[k];
      }
    }
    return out as T;
  }
  return local;
}

function mergeById(base: WithId[], local: WithId[], remote: WithId[]): WithId[] {
  const bMap = new Map(base.map((x) => [x.id, x]));
  const lMap = new Map(local.map((x) => [x.id, x]));
  const rMap = new Map(remote.map((x) => [x.id, x]));

  // Deleted on one side → gone (deletion wins over concurrent edits).
  const deleted = new Set([...bMap.keys()].filter((id) => !lMap.has(id) || !rMap.has(id)));

  const baseOrder = base.map((x) => x.id).filter((id) => lMap.has(id));
  const localReordered = !deepEqual(
    local.map((x) => x.id).filter((id) => bMap.has(id)),
    baseOrder,
  );
  const [primary, secondary] = localReordered ? [local, remote] : [remote, local];

  const order = primary.map((x) => x.id).filter((id) => !deleted.has(id));
  // Insert items that only the other side added before their next known successor there,
  // or at the end if they were appended.
  const secondaryIds = secondary.map((x) => x.id);
  secondaryIds.forEach((id, i) => {
    if (deleted.has(id) || order.includes(id)) return;
    const successor = secondaryIds.slice(i + 1).find((s) => order.includes(s));
    if (successor) order.splice(order.indexOf(successor), 0, id);
    else order.push(id);
  });

  return order.map((id): WithId => {
    const l = lMap.get(id);
    const r = rMap.get(id);
    if (l && r) return merge3<WithId>(bMap.get(id) as WithId, l, r);
    return (l ?? r)!;
  });
}
