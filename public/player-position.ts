// Read-only attack state from the pinned 043606d39b4f72de client.
export interface PlayerPosition {
  actor: number;
  field: number;
  attackTime: number;
}

export function readPlayerPosition(): PlayerPosition | null {
  const heap = window.HEAPU32;
  if (!heap) return null;
  const word = (address: number) => heap[address >>> 2];
  const contains = (address: number, offset: number) => address >= 4096 && !(address & 3) && address + offset < heap.byteLength;
  const field = word(384200);
  const stage = word(384160);
  if (!contains(field, 252) || !contains(stage, 312)) return null;
  const controller = word(stage + 312);
  if (!contains(controller, 12)) return null;
  const actor = word(controller + 12);
  if (!contains(actor, 1860)) return null;
  const facing = word(actor + 1100);
  if (facing > 1) return null;
  return { actor, field, attackTime: word(actor + 1860) };
}
