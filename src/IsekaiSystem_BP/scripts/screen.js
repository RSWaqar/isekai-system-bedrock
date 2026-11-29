import { world, system } from "@minecraft/server";

// =====================================================
//  SYSTEM SCREEN: a floating 3D window (isekai:system_screen)
//  Use the System Orb (isekai:system_orb) to open / close it.
//  No chat messages are used here.
// =====================================================
const SCREEN_ID = "isekai:system_screen";
const ORB_ID = "isekai:system_orb";

const SCREEN_CONFIG = {
  distance: 1.8,      // blocks in front of your eyes
  rightOffset: 0.0,   // move the screen to the right (negative = left)
  upOffset: 0.0,      // move the screen up (negative = down)
  smoothing: 0.35,    // 0.1 = very floaty, 1 = locked instantly
  snapDistance: 6,    // if the screen is further than this, it jumps to you
  toggleCooldownTicks: 10,
};

const screens = new Map();     // player id -> { player, entity }
const lastToggle = new Map();  // player id -> tick of last toggle

// Works whether isValid is a property or a method in this API version
function alive(obj) {
  try {
    const v = obj.isValid;
    if (typeof v === "function") return v.call(obj);
    if (typeof v === "boolean") return v;
    return true;
  } catch (e) {
    return false;
  }
}

function targetFor(player) {
  const head = player.getHeadLocation();
  const dir = player.getViewDirection();

  // "right" of where you look, flat on the ground
  let rx = -dir.z;
  let rz = dir.x;
  const len = Math.hypot(rx, rz) || 1;
  rx /= len;
  rz /= len;

  return {
    x: head.x + dir.x * SCREEN_CONFIG.distance + rx * SCREEN_CONFIG.rightOffset,
    y: head.y + dir.y * SCREEN_CONFIG.distance + SCREEN_CONFIG.upOffset,
    z: head.z + dir.z * SCREEN_CONFIG.distance + rz * SCREEN_CONFIG.rightOffset,
  };
}

function closeScreen(playerId) {
  const s = screens.get(playerId);
  if (!s) return;
  try {
    if (alive(s.entity)) s.entity.remove();
  } catch (e) {
    console.warn(`Close screen error: ${e}`);
  }
  screens.delete(playerId);
}

function openScreen(player) {
  const pos = targetFor(player);
  const entity = player.dimension.spawnEntity(SCREEN_ID, pos);
  entity.teleport(pos, { facingLocation: player.getHeadLocation() });
  screens.set(player.id, { player, entity });
}

function toggleScreen(player) {
  const now = system.currentTick;
  const last = lastToggle.get(player.id);
  if (last !== undefined && now - last < SCREEN_CONFIG.toggleCooldownTicks) return;
  lastToggle.set(player.id, now);

  try {
    if (screens.has(player.id)) {
      closeScreen(player.id);
      player.playSound("beacon.deactivate");
    } else {
      openScreen(player);
      player.playSound("beacon.activate");
    }
  } catch (e) {
    console.warn(`Toggle screen error: ${e}`);
  }
}

// ---------- Orb use toggles the screen ----------
world.afterEvents.itemUse.subscribe((event) => {
  if (event.itemStack.typeId === ORB_ID) {
    toggleScreen(event.source);
  }
});

// ---------- Every tick: glide the screen to its spot, facing you ----------
system.runInterval(() => {
  for (const [id, s] of screens) {
    if (!alive(s.player) || !alive(s.entity)) {
      closeScreen(id);
      continue;
    }
    try {
      const target = targetFor(s.player);
      const cur = s.entity.location;
      const dist = Math.hypot(target.x - cur.x, target.y - cur.y, target.z - cur.z);
      const k = dist > SCREEN_CONFIG.snapDistance ? 1 : SCREEN_CONFIG.smoothing;

      s.entity.teleport(
        {
          x: cur.x + (target.x - cur.x) * k,
          y: cur.y + (target.y - cur.y) * k,
          z: cur.z + (target.z - cur.z) * k,
        },
        { dimension: s.player.dimension, facingLocation: s.player.getHeadLocation() }
      );
    } catch (e) {
      console.warn(`Screen follow error: ${e}`);
    }
  }
}, 1);

// ---------- Cleanup: remove screens left behind (restarts, crashes) ----------
system.runInterval(() => {
  const tracked = new Set();
  for (const s of screens.values()) {
    try {
      tracked.add(s.entity.id);
    } catch (e) {
      // ignore
    }
  }
  for (const dimId of ["overworld", "nether", "the_end"]) {
    try {
      for (const e of world.getDimension(dimId).getEntities({ type: SCREEN_ID })) {
        if (!tracked.has(e.id)) e.remove();
      }
    } catch (err) {
      // dimension not ready or nothing loaded
    }
  }
}, 40);

// ---------- Close the screen when you die or leave ----------
world.afterEvents.entityDie.subscribe((event) => {
  try {
    if (event.deadEntity.typeId === "minecraft:player") {
      closeScreen(event.deadEntity.id);
    }
  } catch (e) {
    // ignore
  }
});

world.afterEvents.playerLeave.subscribe((event) => {
  closeScreen(event.playerId);
  lastToggle.delete(event.playerId);
});

// ---------- Test command: /scriptevent sys:orb gives you the System Orb ----------
system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "sys:orb") return;
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  try {
    player.runCommand(`give @s ${ORB_ID} 1`);
  } catch (e) {
    console.warn(`Give orb error: ${e}`);
  }
});
