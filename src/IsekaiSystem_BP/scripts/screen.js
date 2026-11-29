import { world, system } from "@minecraft/server";
import { releaseCamera } from "./cinematic.js";
import { isRbdBusy, trackedIds as rbdTracked, RBD_HANDS_ID, RBD_CLOCK_ID, RBD_VOID_ID } from "./rbdstate.js";
import { STAT_LABELS, getStat, getPoints, spendPoint } from "./stats.js";
import { XP_CONFIG, getLevel, getXp, xpNeeded, getSystemXp } from "./progress.js";
import {
  tryBlast, blastCooldownLeft, formatCooldown, spawnShield, followShield, applyGuardEffects,
  trackedBlastIds, SHIELD_ID, BLAST_ID, WAVE_ID,
} from "./guardian.js";

// =====================================================
//  SYSTEM SCREEN: floating 3D window (isekai:system_screen)
//  The System Orb opens / closes it.
//  The screen stays FIXED in the world once opened, so you can aim your
//  crosshair (or tap) at its buttons. It only moves if you walk away.
//  Invisible touch targets (isekai:system_button) sit on the
//  STR / AGI / INT buttons.
// =====================================================
const SCREEN_ID = "isekai:system_screen";
const BUTTON_ID = "isekai:system_button";
const ORB_ID = "isekai:system_orb";

const SCREEN_CONFIG = {
  distance: 1.8,        // blocks in front of your eyes when opened
  rightOffset: 0.0,     // shift right when opened (negative = left)
  upOffset: 0.0,        // shift up from eye level when opened
  smoothing: 0.25,      // how fast it glides when it re-anchors
  leashDistance: 3.5,   // walk further than this and it comes to you
  leashHeight: 2.5,     // same, for going up or down
  snapDistance: 6,      // if it is further than this, it jumps to you
  toggleCooldownTicks: 10,
  tapCooldownTicks: 6,
  hitboxSize: 0.36,     // touch target width: must match collision_box width in system_button.json
  hitboxHeight: 0.22,   // touch target height: must match collision_box height
  unit: 1 / 16,         // model units -> blocks
  // Button centers in model units (same numbers as the 3D model)
  buttons: [
    { stat: "str", x: -8.25, y: -5.75 },
    { stat: "agi", x: 0, y: -5.75 },
    { stat: "int", x: 8.25, y: -5.75 },
    // Info panels: tap them to read your XP (the middle of the panel works best)
    { stat: "pxp", x: -6.25, y: -1.8 },
    { stat: "sxp", x: 6.25, y: -1.8 },
  ],
};

const screens = new Map();       // player id -> { player, entity, buttons, anchor }
const buttonLookup = new Map();  // button entity id -> { playerId, stat }
const lastToggle = new Map();    // player id -> tick
const lastTap = new Map();       // player id -> tick
const lastPress = new Map();     // player id -> tick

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

// Where the screen should sit: straight ahead (left/right only), at eye level
function anchorFor(player) {
  const head = player.getHeadLocation();
  const dir = player.getViewDirection();
  let hx = dir.x;
  let hz = dir.z;
  let len = Math.hypot(hx, hz);
  if (len < 0.001) {
    // looking straight up or down: use the body direction instead
    const yaw = (player.getRotation().y * Math.PI) / 180;
    hx = -Math.sin(yaw);
    hz = Math.cos(yaw);
    len = 1;
  }
  hx /= len;
  hz /= len;
  const rx = -hz;
  const rz = hx;
  return {
    x: head.x + hx * SCREEN_CONFIG.distance + rx * SCREEN_CONFIG.rightOffset,
    y: head.y + SCREEN_CONFIG.upOffset,
    z: head.z + hz * SCREEN_CONFIG.distance + rz * SCREEN_CONFIG.rightOffset,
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
    y: center.y + b.y * U - SCREEN_CONFIG.hitboxHeight / 2,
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

export function closeScreen(playerId) {
  const s = screens.get(playerId);
  if (!s) return;
  removeEntity(s.entity);
  removeEntity(s.shield);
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
  const anchor = anchorFor(player);

  const entity = dim.spawnEntity(SCREEN_ID, anchor);
  entity.teleport(anchor, { facingLocation: head });

  const buttons = [];
  for (const b of SCREEN_CONFIG.buttons) {
    const be = dim.spawnEntity(BUTTON_ID, buttonPosition(anchor, head, b));
    buttonLookup.set(be.id, { playerId: player.id, stat: b.stat });
    buttons.push({ stat: b.stat, entity: be });
  }
  // The System awakens: shield around you (always), shockwave only when it is recharged
  if (!tryBlast(player)) {
    player.onScreenDisplay.setActionBar(`§7Shockwave recharging §f${formatCooldown(blastCooldownLeft(player))}`);
  }
  const shield = spawnShield(player);
  applyGuardEffects(player);

  screens.set(player.id, { player, entity, buttons, anchor, shield });
}

function toggleScreen(player) {
  if (!alive(player)) return;
  if (isRbdBusy(player.id)) return; // the System is busy rewinding
  const now = system.currentTick;
  const lt = lastTap.get(player.id);
  if (lt !== undefined && now - lt < 8) return; // that was a button tap, not an Orb use
  const last = lastToggle.get(player.id);
  if (last !== undefined && now - last < SCREEN_CONFIG.toggleCooldownTicks) return;
  lastToggle.set(player.id, now);

  try {
    const s = screens.get(player.id);
    if (s && player.isSneaking) {
      // Crouch + Orb: bring the screen back in front of you
      s.anchor = anchorFor(player);
      player.playSound("beacon.power_select");
    } else if (s) {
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

// ---------- Touching / aiming at a button ----------
function pressButton(player, stat) {
  const now = system.currentTick;
  const lp = lastPress.get(player.id);
  if (lp !== undefined && now - lp < SCREEN_CONFIG.tapCooldownTicks) return;
  lastPress.set(player.id, now);

  // Info panels: show XP, nothing is spent
  if (stat === "pxp") {
    const level = getLevel(player);
    const need = level >= XP_CONFIG.maxLevel ? "MAX" : xpNeeded(level);
    player.playSound("random.click");
    player.onScreenDisplay.setActionBar(`§bPlayer XP §f${getXp(player)}/${need}  §8|  §eLevel §f${level}`);
    return;
  }
  if (stat === "sxp") {
    player.playSound("random.orb");
    player.onScreenDisplay.setActionBar(`§dSystem XP §f${getSystemXp(player)}  §8|  §7for System features, coming later`);
    return;
  }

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

// A tap or crosshair press can arrive as an "interact" or as a "hit", so listen for both
world.afterEvents.playerInteractWithEntity.subscribe((event) => {
  handleTap(event.player, event.target);
});

world.afterEvents.entityHitEntity.subscribe((event) => {
  const attacker = event.damagingEntity;
  if (attacker && attacker.typeId === "minecraft:player") {
    handleTap(attacker, event.hitEntity);
  }
});

// ---------- Every tick: keep the screen and its touch targets in place ----------
system.runInterval(() => {
  for (const [id, s] of screens) {
    const buttonsAlive = s.buttons.every((b) => alive(b.entity));
    if (!alive(s.player) || !alive(s.entity) || !buttonsAlive) {
      closeScreen(id);
      continue;
    }
    try {
      const head = s.player.getHeadLocation();

      // The screen stays put. If you walk away from it, it comes back in front of you.
      const away = Math.hypot(head.x - s.anchor.x, head.z - s.anchor.z);
      const vert = Math.abs(head.y - s.anchor.y);
      if (away > SCREEN_CONFIG.leashDistance || vert > SCREEN_CONFIG.leashHeight) {
        s.anchor = anchorFor(s.player);
      }

      const cur = s.entity.location;
      const dist = Math.hypot(s.anchor.x - cur.x, s.anchor.y - cur.y, s.anchor.z - cur.z);
      const k = dist > SCREEN_CONFIG.snapDistance ? 1 : SCREEN_CONFIG.smoothing;
      const dimension = s.player.dimension;

      const next = dist < 0.005
        ? { x: s.anchor.x, y: s.anchor.y, z: s.anchor.z }
        : {
            x: cur.x + (s.anchor.x - cur.x) * k,
            y: cur.y + (s.anchor.y - cur.y) * k,
            z: cur.z + (s.anchor.z - cur.z) * k,
          };
      s.entity.teleport(next, { dimension, facingLocation: head });

      for (let i = 0; i < s.buttons.length; i++) {
        s.buttons[i].entity.teleport(buttonPosition(next, head, SCREEN_CONFIG.buttons[i]), { dimension });
      }

      // Shield follows you; its protection is refreshed twice a second
      if (alive(s.shield)) followShield(s.shield, s.player);
      else if (system.currentTick % 20 === 0) s.shield = spawnShield(s.player);
      if (system.currentTick % 10 === 0) applyGuardEffects(s.player);
    } catch (e) {
      console.warn(`Screen follow error: ${e}`);
    }
  }
}, 1);

// ---------- Cleanup: remove leftovers (restarts, crashes) ----------
system.runInterval(() => {
  const tracked = trackedBlastIds();
  for (const id of rbdTracked) tracked.add(id);
  for (const s of screens.values()) {
    try {
      if (s.shield) tracked.add(s.shield.id);
      tracked.add(s.entity.id);
      for (const b of s.buttons) tracked.add(b.entity.id);
    } catch (e) {
      // ignore
    }
  }
  for (const dimId of ["overworld", "nether", "the_end"]) {
    for (const type of [SCREEN_ID, BUTTON_ID, SHIELD_ID, BLAST_ID, WAVE_ID, RBD_HANDS_ID, RBD_CLOCK_ID, RBD_VOID_ID]) {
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
      releaseCamera(event.deadEntity.id, event.deadEntity);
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
