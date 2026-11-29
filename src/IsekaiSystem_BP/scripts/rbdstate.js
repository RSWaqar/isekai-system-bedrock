// Shared Return By Death state (kept tiny so other scripts can import it without loops)
export const RBD_HANDS_ID = "isekai:rbd_hands";
export const RBD_CLOCK_ID = "isekai:rbd_clock";
export const RBD_VOID_ID = "isekai:rbd_void";

export const busy = new Set();     // players inside the death/rewind cinematic
export const calming = new Set();  // players in the panic state afterwards
export const trackedIds = new Set(); // rbd entity ids that must NOT be cleaned up

export function isRbdBusy(playerId) {
  return busy.has(playerId) || calming.has(playerId);
}

const hooks = [];
export function onRewind(fn) {
  hooks.push(fn);
}
export function runRewindHooks(player) {
  for (const h of hooks) {
    try {
      h(player);
    } catch (e) {
      console.warn(`Rewind hook error: ${e}`);
    }
  }
}
