import { world, system } from "@minecraft/server";
import { STAT_LABELS, getStat, getPoints, spendPoint } from "./stats.js";

// =====================================================
//  SYSTEM SCREEN: floating 3D window (isekai:system_screen)
//  The System Orb opens / closes it. Invisible touch targets
//  (isekai:system_button) sit on top of the STR / AGI / INT
//  buttons so you can tap them directly.
// =====================================================
const SCREEN_ID = "isekai:system_screen";
const BUTTON_ID = "isekai:system_button";
const ORB_ID = "isekai:system_orb";

const SCREEN_CONFIG = {
  distance: 1.8,       // blocks in front of your eyes
  rightOffset: 0.0,    // move the screen right (negative = left)
  upOffset: 0.0,       // move the screen up (negative = down)
  smoothing: 0.35,     // 0.1 = very floaty, 1 = locked instantly
  snapDistance: 6,     // if the screen is further than this, it jumps to you
  toggleCooldownTicks: 10,
  tapCooldownTicks: 6,
  hitboxSize: 0.36,    // must match collision_box in system_button.json
  unit: 1 / 16,        // model units -> blocks
  // Button centers in model units (same numbers as the 3D model)
  buttons: [
    { stat: "str", x: -8.25, y: -5.75 },
    { stat: "agi", x: 0, y: -5.75 },
    { stat: "int", x: 8.25, y: -5.75 },
  ],
};

const screens = new Map();       // player id -> { player, entity, buttons: [{stat, entity}] }
const buttonLookup = new Map();  // button entity id -> { playerId, stat }
const lastToggle = new Map();    // player id -> tick
const lastTap = new Map();       // player id -> tick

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

// World position of a button, given where the screen is and where the viewer's head is.
// The screen only turns left/right (yaw), so it stays upright.
function buttonPosition(center, head, b) {
  const fx = head.x - center.x;
  const fz = head.z - center.z;
  const len = Math.hypot(fx, fz);
  let rx = 1;
  let rz = 0;
  if (len > 0.001) {
    const dx = -fx / len; // direction from viewer toward the screen
    const dz = -fz / len;
    rx = -dz;             // viewer's right
    rz = dx;
  }
  const U = SCREEN_CONFIG.unit;
  return {
    x: center.x + rx * b.x * U,
    y: center.y + b.y * U - SCREEN_CONFIG.hitboxSize / 2,
    z: center.z + rz * b.x * U,
  };
}

function removeEntity(entity) {
  try {
    if (alive(entity)) entity.remove();
  } catch (e) {
    console.warn(`Remove error: ${e}`);
  }
}

function closeScreen(playerId) {
  const s = screens.get(playerId);
  if (!s) return;
  removeEntity(s.entity);
  for (const b of s.buttons) {
    try {
      buttonLookup.delete(b.entity.id);
    } catch (e) {
      // ignore
    }
    removeEntity(b.entity);
  }
  screens.delete(playerId);
}

function openScreen(player) {
  const dim = player.dimension;
  const head = player.getHeadLocation();
  const pos = targetFor(player);

  const entity = dim.spawnEntity(SCREEN_ID, pos);
  entity.teleport(pos, { facingLocation: head });

  const buttons = [];
  for (const b of SCREEN_CONFIG.buttons) {
    const be = dim.spawnEntity(BUTTON_ID, buttonPosition(pos, head, b));
    buttonLookup.set(be.id, { playerId: player.id, stat: b.stat });
    buttons.push({ stat: b.stat, entity: be });
  }
  screens.set(player.id, { player, entity, buttons });
}

function toggleScreen(player) {
  if (!alive(player)) return;
  const now = system.currentTick;
  const lt = lastTap.get(player.id);
  if (lt !== undefined && now - lt < 8) return; // that was a button tap, not an Orb use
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

// ---------- Orb use toggles the screen (small delay so button taps win) ----------
world.afterEvents.itemUse.subscribe((event) => {
  if (event.itemStack.typeId !== ORB_ID) return;
  const player = event.source;
  system.runTimeout(() => toggleScreen(player), 2);
});

// ---------- Touching a button ----------
const lastPress = new Map(); // player id -> tick

function pressButton(player, stat) {
  const now = system.currentTick;
  const lp = lastPress.get(player.id);
  if (lp !== undefined && now - lp < SCREEN_CONFIG.tapCooldownTicks) return;
  lastPress.set(player.id, now);

  const label = STAT_LABELS[stat];
  const result = spendPoint(player, stat);
  if (result === "ok") {
    player.playSound("random.click");
    player.onScreenDisplay.setActionBar(
      `§b${label} §f${getStat(player, stat)}  §8|  §6Points §f${getPoints(player)}`
    );
  } else if (result === "max") {
    player.playSound("note.bass");
    player.onScreenDisplay.setActionBar(`§e${label} is at its maximum`);
  } else {
    player.playSound("note.bass");
    player.onScreenDisplay.setActionBar("§cNo stat points to spend");
  }
}

function handleTap(player, target) {
  try {
    if (!target || target.typeId !== BUTTON_ID) return;
    const info = buttonLookup.get(target.id);
    if (!info || info.playerId !== player.id) return;
    lastTap.set(player.id, system.currentTick);
    pressButton(player, info.stat);
  } catch (e) {
    console.warn(`Tap error: ${e}`);
  }
}

// A touch tap can arrive as an "interact" or as a "hit", so listen for both
world.afterEvents.playerInteractWithEntity.subscribe((event) => {
  handleTap(event.player, event.target);
});

world.afterEvents.entityHitEntity.subscribe((event) => {
  const attacker = event.damagingEntity;
  if (attacker && attacker.typeId === "minecraft:player") {
    handleTap(attacker, event.hitEntity);
  }
});

// ---------- Every tick: glide the screen and its touch targets ----------
system.runInterval(() => {
  for (const [id, s] of screens) {
    const buttonsAlive = s.buttons.every((b) => alive(b.entity));
    if (!alive(s.player) || !alive(s.entity) || !buttonsAlive) {
      closeScreen(id);
      continue;
    }
    try {
      const head = s.player.getHeadLocation();
      const target = targetFor(s.player);
      const cur = s.entity.location;
      const dist = Math.hypot(target.x - cur.x, target.y - cur.y, target.z - cur.z);
      const k = dist > SCREEN_CONFIG.snapDistance ? 1 : SCREEN_CONFIG.smoothing;
      const dimension = s.player.dimension;

      const next = {
        x: cur.x + (target.x - cur.x) * k,
        y: cur.y + (target.y - cur.y) * k,
        z: cur.z + (target.z - cur.z) * k,
      };
      s.entity.teleport(next, { dimension, facingLocation: head });

      for (let i = 0; i < s.buttons.length; i++) {
        s.buttons[i].entity.teleport(buttonPosition(next, head, SCREEN_CONFIG.buttons[i]), { dimension });
      }
    } catch (e) {
      console.warn(`Screen follow error: ${e}`);
    }
  }
}, 1);

// ---------- Cleanup: remove leftovers (restarts, crashes) ----------
system.runInterval(() => {
  const tracked = new Set();
  for (const s of screens.values()) {
    try {
      tracked.add(s.entity.id);
      for (const b of s.buttons) tracked.add(b.entity.id);
    } catch (e) {
      // ignore
    }
  }
  for (const dimId of ["overworld", "nether", "the_end"]) {
    for (const type of [SCREEN_ID, BUTTON_ID]) {
      try {
        for (const e of world.getDimension(dimId).getEntities({ type })) {
          if (!tracked.has(e.id)) e.remove();
        }
      } catch (err) {
        // nothing loaded there
      }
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
  lastTap.delete(event.playerId);
  lastPress.delete(event.playerId);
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
