import {
  world, system, StructureSaveMode, StructureAnimationMode, EasingType, InputPermissionCategory,
  EquipmentSlot, BlockPermutation,
} from "@minecraft/server";
import { releaseCamera, clearPoint, horizontalFacing } from "./cinematic.js";
import { closeScreen } from "./screen.js";
import { clearBlastCooldown, abortBlasts, triggerBlast } from "./guardian.js";
import {
  busy, calming, trackedIds, runRewindHooks, RBD_HANDS_ID, RBD_CLOCK_ID, RBD_VOID_ID,
} from "./rbdstate.js";

// =====================================================
//  RETURN BY DEATH  (v1.9)
//  1. Death: the world seizes, shadow hands rise, the screen goes black
//  2. You wake inside the VOID CHAMBER (a sealed dark room far above the world)
//     while the hands close in. The real world is hidden from you.
//  3. A white flash: you are back at the checkpoint, the giant clock spins backwards,
//     the day runs in reverse and the terrain is rebuilt in front of your eyes
//  4. PANIC / PTSD: bleeding, hyperventilation, flashbacks. Weaker each use.
// =====================================================
export const RBD_CONFIG = {
  // Rewind area around the checkpoint (blocks). Bigger = more is undone, but heavier.
  radius: 48,          // horizontal: 48 means a 96 x 96 area
  down: 48,            // blocks below the checkpoint
  up: 64,              // blocks above the checkpoint
  tileXZ: 48,          // the area is saved in tiles of this size
  tileY: 56,
  saveGapTicks: 6,     // pause between saving tiles (avoids lag)
  placeGapTicks: 2,    // pause between restoring tiles
  firstPanicLevel: 5,  // first use = this panic level (5 = hearts -50%)
  heartLossPerLevel: 0.1,
  panicTicks: 640,     // matches the 31 second panic sound
  // The void chamber (sealed obsidian room high above the checkpoint)
  room: { enabled: true, half: 8, height: 12, light: 13, minY: 280 },
  // The visible rewind
  rewindAnimate: true,     // terrain is rebuilt layer by layer while the clock spins
  rewindSeconds: 3,        // how long that rebuild takes
  timeRewindTicks: 70,     // the sun/moon runs backwards for this long
  // PTSD
  bleedPulses: [10, 34, 58, 84, 112], // ticks after waking up when the wounds open
  flashbackMin: 140,       // ticks between flashbacks (random between min and max)
  flashbackMax: 250,
  traumaTicks: 3600,       // after the panic: windows where a hit can trigger a flashback (scaled by level)
};

const KEY_CP = "rbd_cp";          // saved checkpoint (world)
const KEY_ROOM = "rbd_room";      // void chamber in the sky (world), so it can always be cleaned up
const KEY_USES = "rbd_uses";      // how many times used (player)
const KEY_STARTED = "sys_started";

const sessions = new Map();       // player id -> running cinematic context
const pendingDeath = new Set();   // players who died for real (death screen could not be stopped)
const traumaUntil = new Map();    // player id -> tick until a hit can cause a flashback
const lastMini = new Map();
const msgUntil = new Map();       // player id -> tick until a special actionbar message stays on screen
const holdMsg = (player, ticks) => msgUntil.set(player.id, system.currentTick + ticks);
let saving = false;
let cpItems = null;               // inventory snapshot (kept in memory; the first checkpoint is empty)
let cpEquip = null;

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

function safe(fn) {
  try {
    return fn();
  } catch (e) {
    return undefined;
  }
}

const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));

// ---------------------------------------------------------------
//  CHECKPOINT
// ---------------------------------------------------------------
function readCp() {
  const v = world.getDynamicProperty(KEY_CP);
  if (typeof v !== "string") return undefined;
  try {
    return JSON.parse(v);
  } catch (e) {
    return undefined;
  }
}

function snapshotPlayer(player) {
  cpItems = [];
  cpEquip = {};
  try {
    const c = player.getComponent("inventory").container;
    for (let i = 0; i < c.size; i++) cpItems.push(c.getItem(i));
    const eq = player.getComponent("equippable");
    for (const slot of [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand]) {
      cpEquip[slot] = eq.getEquipment(slot);
    }
  } catch (e) {
    console.warn(`Snapshot error: ${e}`);
  }
}

function restorePlayerItems(player) {
  try {
    const c = player.getComponent("inventory").container;
    c.clearAll();
    if (cpItems) cpItems.forEach((it, i) => { if (it) c.setItem(i, it); });
    const eq = player.getComponent("equippable");
    for (const slot of [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand]) {
      eq.setEquipment(slot, cpEquip ? cpEquip[slot] : undefined);
    }
  } catch (e) {
    console.warn(`Restore items error: ${e}`);
  }
  if (player.getDynamicProperty(KEY_STARTED)) {
    safe(() => player.runCommand("give @s clock 1"));
    safe(() => player.runCommand("give @s isekai:system_orb 1"));
  }
}

function planTiles(dim, x, y, z) {
  const R = RBD_CONFIG.radius;
  let ymin = -64;
  let ymax = 319;
  try {
    ymin = dim.heightRange.min;
    ymax = dim.heightRange.max - 1;
  } catch (e) {
    // use defaults
  }
  const minX = Math.floor(x) - R;
  const maxX = Math.floor(x) + R - 1;
  const minZ = Math.floor(z) - R;
  const maxZ = Math.floor(z) + R - 1;
  const minY = Math.max(ymin, Math.floor(y) - RBD_CONFIG.down);
  const maxY = Math.min(ymax, Math.floor(y) + RBD_CONFIG.up);
  const tiles = [];
  let n = 0;
  for (let x0 = minX; x0 <= maxX; x0 += RBD_CONFIG.tileXZ) {
    for (let z0 = minZ; z0 <= maxZ; z0 += RBD_CONFIG.tileXZ) {
      for (let y0 = minY; y0 <= maxY; y0 += RBD_CONFIG.tileY) {
        tiles.push({
          id: `isekai:cp_${n++}`,
          x0, y0, z0,
          x1: Math.min(x0 + RBD_CONFIG.tileXZ - 1, maxX),
          y1: Math.min(y0 + RBD_CONFIG.tileY - 1, maxY),
          z1: Math.min(z0 + RBD_CONFIG.tileXZ - 1, maxZ),
        });
      }
    }
  }
  return { tiles, box: { x: minX, y: minY, z: minZ, sx: maxX - minX + 1, sy: maxY - minY + 1, sz: maxZ - minZ + 1 } };
}

export function saveCheckpoint(player, quiet) {
  if (saving) return;
  saving = true;
  const dim = player.dimension;
  const loc = player.location;
  const rot = player.getRotation();
  const old = readCp();
  if (old && old.tiles) {
    for (const t of old.tiles) safe(() => world.structureManager.delete(t.id));
  }
  snapshotPlayer(player);

  const { tiles, box } = planTiles(dim, loc.x, loc.y, loc.z);
  const done = [];
  let i = 0;
  const step = () => {
    if (i >= tiles.length) {
      const cp = {
        dim: dim.id, x: loc.x, y: loc.y, z: loc.z, rx: rot.x, ry: rot.y,
        time: safe(() => world.getTimeOfDay()) ?? 1000,
        weather: safe(() => dim.getWeather()) ?? "Clear",
        box, tiles: done,
      };
      world.setDynamicProperty(KEY_CP, JSON.stringify(cp));
      saving = false;
      if (!quiet && alive(player)) {
        player.onScreenDisplay.setActionBar(`§8[Return By Death] checkpoint saved (${done.length}/${tiles.length} areas)`);
      }
      return;
    }
    const t = tiles[i++];
    try {
      world.structureManager.delete(t.id);
    } catch (e) {
      // not there yet
    }
    try {
      world.structureManager.createFromWorld(
        t.id, dim, { x: t.x0, y: t.y0, z: t.z0 }, { x: t.x1, y: t.y1, z: t.z1 },
        { includeBlocks: true, includeEntities: true, saveMode: StructureSaveMode.World }
      );
      done.push({ id: t.id, x: t.x0, y: t.y0, z: t.z0 });
    } catch (e) {
      console.warn(`Checkpoint tile ${t.id} failed: ${e}`);
    }
    system.runTimeout(step, RBD_CONFIG.saveGapTicks);
  };
  step();
}

// First join: the starting point becomes the first checkpoint
world.afterEvents.playerSpawn.subscribe((event) => {
  if (!event.initialSpawn) return;
  const player = event.player;
  if (readCp()) return;
  system.runTimeout(() => {
    try {
      if (alive(player) && !readCp()) saveCheckpoint(player, true);
    } catch (e) {
      console.warn(`First checkpoint error: ${e}`);
    }
  }, 100);
});

// ---------------------------------------------------------------
//  THE VOID CHAMBER (sealed room high above the checkpoint)
// ---------------------------------------------------------------
function readRoom() {
  const v = world.getDynamicProperty(KEY_ROOM);
  if (typeof v !== "string") return undefined;
  try {
    return JSON.parse(v);
  } catch (e) {
    return undefined;
  }
}

// Removes the room. Returns false if the area is not loaded (it stays remembered and is retried).
function clearRoom() {
  const r = readRoom();
  if (!r) return true;
  try {
    const dim = world.getDimension("minecraft:overworld");
    dim.runCommand(`fill ${r.x0} ${r.y0} ${r.z0} ${r.x1} ${r.y1} ${r.z1} air`);
    world.setDynamicProperty(KEY_ROOM, undefined);
    return true;
  } catch (e) {
    return false;
  }
}

function buildRoom(dim, cx, cz, ry) {
  const H = RBD_CONFIG.room.half;
  const HT = RBD_CONFIG.room.height;
  const bx = Math.floor(cx);
  const bz = Math.floor(cz);
  const box = { x0: bx - H - 1, y0: ry - 1, z0: bz - H - 1, x1: bx + H + 1, y1: ry + HT, z1: bz + H + 1 };
  world.setDynamicProperty(KEY_ROOM, JSON.stringify(box)); // remembered first, so it can always be removed
  try {
    const a = dim.runCommand(`fill ${box.x0} ${box.y0} ${box.z0} ${box.x1} ${box.y1} ${box.z1} obsidian`);
    if (a && a.successCount === 0) throw new Error("fill failed");
    dim.runCommand(`fill ${box.x0 + 1} ${ry} ${box.z0 + 1} ${box.x1 - 1} ${ry + HT - 1} ${box.z1 - 1} air`);
  } catch (e) {
    console.warn(`Room build error: ${e}`);
    clearRoom();
    return undefined;
  }
  // Light: invisible light blocks. Fallback: the (hidden) ceiling becomes glowstone.
  let lit = false;
  try {
    const perm = BlockPermutation.resolve("minecraft:light_block", { block_light_level: RBD_CONFIG.room.light });
    for (const [dx, dy, dz] of [[0, 3, 0], [0, 8, 0], [5, 4, 5], [-5, 4, 5], [5, 4, -5], [-5, 4, -5]]) {
      dim.getBlock({ x: bx + dx, y: ry + dy, z: bz + dz }).setPermutation(perm);
    }
    lit = true;
  } catch (e) {
    lit = false;
  }
  if (!lit) {
    safe(() => dim.runCommand(`fill ${bx - H} ${ry + HT} ${bz - H} ${bx + H} ${ry + HT} ${bz + H} glowstone`));
  }
  return { dim, cx: bx + 0.5, cz: bz + 0.5, ry, room: true };
}

// A player who logged out (or crashed) inside the chamber is brought back
function recoverFromRoom(p) {
  const r = readRoom();
  if (!r) return;
  const loc = p.location;
  const inside = p.dimension.id === "minecraft:overworld"
    && loc.x >= r.x0 && loc.x <= r.x1 + 1 && loc.z >= r.z0 && loc.z <= r.z1 + 1 && loc.y >= r.y0 - 2 && loc.y <= r.y1 + 2;
  if (inside) {
    const cp = readCp();
    const dim = world.getDimension(cp ? cp.dim : "minecraft:overworld");
    const target = cp ? { x: cp.x, y: cp.y, z: cp.z } : (safe(() => world.getDefaultSpawnLocation()) ?? { x: 0, y: 80, z: 0 });
    safe(() => p.teleport(target, { dimension: dim }));
    safe(() => p.camera.clear());
    lockInput(p, false);
    for (const eff of safe(() => p.getEffects()) ?? []) safe(() => p.removeEffect(eff.typeId));
  }
  clearRoom();
}

world.afterEvents.playerSpawn.subscribe((event) => {
  if (!event.initialSpawn) return;
  const p = event.player;
  system.runTimeout(() => {
    try {
      if (alive(p) && !sessions.has(p.id)) recoverFromRoom(p);
    } catch (e) {
      console.warn(`Recover error: ${e}`);
    }
  }, 20);
});

system.runTimeout(() => {
  if (sessions.size === 0) clearRoom();
}, 100);

// ---------------------------------------------------------------
//  REWIND THE WORLD
// ---------------------------------------------------------------
function chunksReady(ctx) {
  const R = RBD_CONFIG.radius;
  const t = ctx.target;
  const pts = [[0, 0], [R - 2, R - 2], [-R + 2, R - 2], [R - 2, -R + 2], [-R + 2, -R + 2]];
  for (const [dx, dz] of pts) {
    try {
      const b = ctx.targetDim.getBlock({ x: Math.floor(t.x) + dx, y: Math.floor(t.y), z: Math.floor(t.z) + dz });
      if (!b) return false;
    } catch (e) {
      return false;
    }
  }
  if (ctx.useRoom) {
    try {
      const b = ctx.targetDim.getBlock({ x: Math.floor(t.x), y: ctx.roomY, z: Math.floor(t.z) });
      if (!b) return false;
    } catch (e) {
      return false;
    }
  }
  return true;
}

function wipeRegion(dim, box) {
  try {
    for (const e of dim.getEntities({
      location: { x: box.x, y: box.y, z: box.z },
      volume: { x: box.sx, y: box.sy, z: box.sz },
    })) {
      try {
        if (e.typeId === "minecraft:player" || e.typeId.startsWith("isekai:")) continue;
        e.remove();
      } catch (err) {
        // already gone
      }
    }
  } catch (e) {
    console.warn(`Wipe error: ${e}`);
  }
}

function resetPlayer(player) {
  try {
    for (const eff of player.getEffects()) player.removeEffect(eff.typeId);
  } catch (e) {
    // ignore
  }
  safe(() => player.extinguishFire());
  safe(() => player.resetLevel());
  safe(() => player.runCommand("effect @s saturation 1 20 true"));
  safe(() => player.getComponent("minecraft:health").resetToMaxValue());
  clearBlastCooldown(player);
  player.setDynamicProperty("sys_blast_at", undefined);
}

// The sun and moon run backwards to the time of the checkpoint
function rewindTime(cp, ticks) {
  const now = safe(() => world.getTimeOfDay());
  if (typeof now !== "number" || !cp || typeof cp.time !== "number") return;
  const d = (now - cp.time + 24000) % 24000;
  if (d === 0) return;
  let i = 0;
  const h = system.runInterval(() => {
    i++;
    const p = Math.min(1, i / ticks);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const t = (((now - d * e) % 24000) + 24000) % 24000;
    safe(() => world.setTimeOfDay(Math.floor(t)));
    if (i >= ticks) {
      system.clearRun(h);
      safe(() => world.setTimeOfDay(cp.time));
    }
  }, 1);
}

// Puts the saved terrain, mobs and items back (layer by layer, so you can watch it happen)
function placeTiles(ctx, onDone) {
  const cp = ctx.cp;
  if (!cp || !cp.tiles || cp.tiles.length === 0) {
    onDone();
    return;
  }
  const dim = ctx.targetDim;
  const tiles = [...cp.tiles].sort((a, b) => a.y - b.y);
  const animate = RBD_CONFIG.rewindAnimate && StructureAnimationMode !== undefined;
  let i = 0;
  const next = () => {
    if (!ctx.live()) return;
    if (i >= tiles.length) {
      system.runTimeout(onDone, (animate ? Math.ceil(RBD_CONFIG.rewindSeconds * 20) : 0) + 6);
      return;
    }
    const t = tiles[i++];
    const pos = { x: t.x, y: t.y, z: t.z };
    const base = { includeBlocks: true, includeEntities: true };
    try {
      if (animate) {
        world.structureManager.place(t.id, dim, pos, {
          ...base, animationMode: StructureAnimationMode.Layers, animationSeconds: RBD_CONFIG.rewindSeconds,
        });
      } else {
        world.structureManager.place(t.id, dim, pos, base);
      }
    } catch (e) {
      console.warn(`Rewind tile ${t.id} failed: ${e}`);
      safe(() => world.structureManager.place(t.id, dim, pos, base));
    }
    system.runTimeout(next, RBD_CONFIG.placeGapTicks);
  };
  next();
}

// ---------------------------------------------------------------
//  HELPERS
// ---------------------------------------------------------------
function lockInput(player, locked) {
  try {
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, !locked);
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera, !locked);
  } catch (e) {
    // not available: the cinematic still plays
  }
}

function shake(player, intensity, seconds) {
  safe(() => player.runCommand(`camerashake add @s ${intensity} ${seconds} positional`));
}

// All Return By Death sounds are "ui" sounds: they play inside your head, wherever you walk
function snd(player, id, volume, pitch) {
  try {
    player.playSound(id, { volume, pitch });
  } catch (e) {
    try {
      player.runCommand(`playsound ${id} @s ~ ~ ~ ${volume} ${pitch} 0`);
    } catch (e2) {
      console.warn(`Sound ${id} failed: ${e2}`);
    }
  }
}

function freezeMobs(player) {
  try {
    for (const e of player.dimension.getEntities({ location: player.location, maxDistance: 40 })) {
      if (e.typeId === "minecraft:player" || e.typeId.startsWith("isekai:")) continue;
      safe(() => e.addEffect("slowness", 110, { amplifier: 250, showParticles: false }));
    }
  } catch (e) {
    // ignore
  }
}

function track(entity) {
  safe(() => trackedIds.add(entity.id));
  return entity;
}

function untrack(entity) {
  if (!entity) return;
  safe(() => trackedIds.delete(entity.id));
  safe(() => entity.remove());
}

const ease = (seconds, type) => ({ easeTime: seconds, easeType: type ?? EasingType?.InOutSine });

const fade = (player, r, g, b, inS, holdS, outS) => safe(() => player.camera.fade({
  fadeColor: { red: r, green: g, blue: b }, fadeTime: { fadeInTime: inS, holdTime: holdS, fadeOutTime: outS },
}));

const CAUSE_TEXT = {
  death: "§4§lYOU DIED",
  refusal: "§4§lREFUSAL IS NOT PERMITTED",
  defiance: "§4§lYOU DEFIED THE SYSTEM",
  test: "§4§lYOU DIED",
};

export function getUses(player) {
  const v = player.getDynamicProperty(KEY_USES);
  return typeof v === "number" ? v : 0;
}

// Blood drops flying off right in front of your eyes
function dripFront(player, count) {
  try {
    const head = player.getHeadLocation();
    const d = player.getViewDirection();
    for (let i = 0; i < count; i++) {
      player.dimension.spawnParticle("isekai:rbd_blood_drip", {
        x: head.x + d.x * 0.45 + rand(-0.22, 0.22),
        y: head.y + d.y * 0.45 + rand(-0.05, 0.22),
        z: head.z + d.z * 0.45 + rand(-0.22, 0.22),
      });
    }
  } catch (e) {
    // particle not available
  }
}

function bloodBurst(player, count) {
  try {
    const loc = player.location;
    for (let i = 0; i < count; i++) {
      player.dimension.spawnParticle("minecraft:redstone_ore_dust_particle", {
        x: loc.x + rand(-0.4, 0.4), y: loc.y + rand(0.3, 1.6), z: loc.z + rand(-0.4, 0.4),
      });
    }
  } catch (e) {
    // ignore
  }
}

// ---------------------------------------------------------------
//  PANIC STATE: bleeding, hyperventilation, flashbacks
// ---------------------------------------------------------------
const BREATH_INTERVAL = [0, 26, 20, 16, 13, 11]; // ticks between breaths, by remaining panic level
const FLASH_LINES = [
  "§4§oYou died. You died. YOU DIED.",
  "§4§oThe hands... they are still here.",
  "§4§oIt hurts. It always hurts.",
  "§4§oDon't look. Don't look down.",
];

// One wound opens: real damage (so you feel the hit), blood, shake, red flash
function bleedPulse(player, remainingPulses, targetHp, level) {
  const h = safe(() => player.getComponent("minecraft:health"));
  if (!h) return;
  const cur = h.currentValue;
  const want = Math.max(0, (cur - targetHp) / Math.max(1, remainingPulses));
  const d = Math.min(want, cur - 1); // never lethal
  if (d > 0.01) {
    let ok = false;
    try {
      ok = player.applyDamage(d, { cause: "override" });
    } catch (e) {
      ok = false;
    }
    if (!ok) safe(() => h.setCurrentValue(Math.max(1, cur - d)));
  }
  shake(player, 0.2 + 0.04 * level, 0.9);
  fade(player, 0.5, 0, 0.03, 0.03, 0, 0.45);
  bloodBurst(player, 8);
  dripFront(player, 4);
  snd(player, "mob.warden.heartbeat", 1.2, 0.8);
  player.onScreenDisplay.setActionBar("§4§lThe wounds open...");
  holdMsg(player, 40);
}

// A glimpse of the hands: sting, black flash, claws rising for half a second
function flashback(player, cur) {
  snd(player, "isekai.rbd.sting", 0.8, rand(0.9, 1.15));
  shake(player, 0.3 + 0.03 * cur, 0.8);
  fade(player, 0.1, 0, 0.16, 0.03, 0.2, 0.4);
  safe(() => player.addEffect("nausea", 60, { amplifier: 0, showParticles: false }));
  safe(() => player.addEffect("darkness", 40, { amplifier: 0, showParticles: false }));
  try {
    const loc = player.location;
    const e = track(player.dimension.spawnEntity(RBD_HANDS_ID, { x: loc.x, y: loc.y + 0.02, z: loc.z }));
    system.runTimeout(() => untrack(e), 9);
  } catch (e) {
    // hands not available: the flash still plays
  }
  dripFront(player, 3);
  player.onScreenDisplay.setActionBar(FLASH_LINES[randInt(0, FLASH_LINES.length - 1)]);
  holdMsg(player, 50);
}

// Smaller echo after the panic is over: a hard hit while still traumatized
function miniFlashback(player) {
  snd(player, "isekai.rbd.sting", 0.5, rand(1.0, 1.2));
  shake(player, 0.2, 0.6);
  fade(player, 0.35, 0, 0.02, 0.03, 0, 0.35);
  dripFront(player, 3);
  safe(() => player.addEffect("nausea", 40, { amplifier: 0, showParticles: false }));
  player.onScreenDisplay.setActionBar("§4§oNot again...");
}

function startPanic(player, level) {
  const total = RBD_CONFIG.panicTicks;
  const t0 = system.currentTick;
  calming.add(player.id);
  const stopped = () => !calming.has(player.id) || !alive(player);
  const curAt = (e) => Math.max(0, level - Math.floor(e / (total / level)));

  // hearts: bled away in pulses, not all at once
  const h = safe(() => player.getComponent("minecraft:health"));
  const maxHp = h ? h.effectiveMax : 20;
  const targetHp = Math.max(1, Math.round(maxHp * (1 - RBD_CONFIG.heartLossPerLevel * level)));
  const pulses = RBD_CONFIG.bleedPulses;
  pulses.forEach((tick, i) => {
    system.runTimeout(() => {
      if (stopped()) return;
      bleedPulse(player, pulses.length - i, targetHp, level);
    }, tick);
  });

  snd(player, "isekai.rbd.panic", 1.0, 1);
  player.onScreenDisplay.setTitle("§c§lPANIC STATE", {
    fadeInDuration: 5, stayDuration: 50, fadeOutDuration: 20,
    subtitle: `§7Level ${level}  §8|  §7Hearts -${Math.round(level * RBD_CONFIG.heartLossPerLevel * 100)}%`,
  });

  // heartbeat surges that match the loud parts of the sound
  for (const tick of [0, 170, 340, 500]) {
    system.runTimeout(() => {
      if (stopped()) return;
      shake(player, 0.28, 1.6);
      safe(() => player.addEffect("darkness", 50, { amplifier: 0, showParticles: false }));
      snd(player, "mob.warden.heartbeat", 1.5, 0.9);
    }, tick);
  }

  // hyperventilation: faster and louder while the panic is high
  const breathe = () => {
    if (stopped()) return;
    const cur = curAt(system.currentTick - t0);
    if (cur < 1) return;
    const interval = BREATH_INTERVAL[Math.min(5, cur)];
    const kind = interval < 15 ? "f" : interval < 22 ? "m" : "s";
    snd(player, `isekai.rbd.breath.${kind}`, 0.75 + 0.06 * cur, rand(0.94, 1.06));
    system.runTimeout(breathe, interval + randInt(0, 2));
  };
  system.runTimeout(breathe, 14);

  // flashbacks
  const nextFlash = (delay) => system.runTimeout(() => {
    if (stopped()) return;
    const cur = curAt(system.currentTick - t0);
    if (cur >= 2) flashback(player, cur);
    if (cur >= 1) nextFlash(randInt(RBD_CONFIG.flashbackMin, RBD_CONFIG.flashbackMax));
  }, delay);
  nextFlash(randInt(100, 160));

  // blood runs while the hearts are low
  const dripLoop = () => {
    if (stopped()) return;
    const hp = safe(() => player.getComponent("minecraft:health").currentValue) ?? 20;
    if (hp < maxHp * 0.7 && curAt(system.currentTick - t0) >= 1) dripFront(player, 2);
    system.runTimeout(dripLoop, randInt(18, 34));
  };
  system.runTimeout(dripLoop, 60);

  const handle = system.runInterval(() => {
    if (stopped()) {
      system.clearRun(handle);
      return;
    }
    const e = system.currentTick - t0;
    if (e >= total) {
      system.clearRun(handle);
      calming.delete(player.id);
      for (const id of ["nausea", "slowness", "weakness", "darkness"]) safe(() => player.removeEffect(id));
      player.onScreenDisplay.setActionBar("§7Your breathing steadies.");
      traumaUntil.set(player.id, system.currentTick + Math.round(RBD_CONFIG.traumaTicks * (level / 5)));
      return;
    }
    const cur = curAt(e);
    if (cur >= 1) safe(() => player.addEffect("slowness", 30, { amplifier: cur >= 4 ? 1 : 0, showParticles: false }));
    if (cur >= 2) safe(() => player.addEffect("nausea", 60, { amplifier: 0, showParticles: false }));
    if (cur >= 3) safe(() => player.addEffect("weakness", 30, { amplifier: 0, showParticles: false }));
    if (e % 20 === 0 && cur > 0) shake(player, 0.02 * cur, 1);
    if (e % 10 === 0 && e > 130 && system.currentTick >= (msgUntil.get(player.id) ?? 0)) {
      const flick = Math.floor(e / 10) % 2 === 0 ? "§4§l" : "§c§l";
      const phrase = e < 200 ? "I don't belong here..." : e < 330 ? "I can't remember anything..."
        : e < 480 ? "Is this what getting used to it feels like?" : "I'll keep moving forward.";
      player.onScreenDisplay.setActionBar(
        `${flick}PANIC  §c${"|".repeat(cur)}§8${"|".repeat(Math.max(0, level - cur))}  §7Lv.${cur}\n§5§o${phrase}`
      );
    }
  }, 5);
}

// A hard hit after the panic can bring a flashback back
world.afterEvents.entityHurt.subscribe((event) => {
  try {
    const p = event.hurtEntity;
    if (p.typeId !== "minecraft:player") return;
    const until = traumaUntil.get(p.id);
    const now = system.currentTick;
    if (!until || now > until || busy.has(p.id) || calming.has(p.id)) return;
    if (now - (lastMini.get(p.id) ?? -9999) < 400) return;
    if (event.damage < 2 || Math.random() > 0.4) return;
    lastMini.set(p.id, now);
    miniFlashback(p);
  } catch (e) {
    // ignore
  }
});

// ---------------------------------------------------------------
//  THE CINEMATIC
//  opts: { cause: "death"|"refusal"|"defiance"|"test", onDone(player) }
//  Works no matter what protection the player has. Returns false if already running.
//
//  phase "world"  : the world seizes, hands rise, YOU DIED
//  phase "black"  : the screen goes black, you are moved into the chamber
//  phase "room"   : the void chamber, the hands, the title, the monologue
//  phase "reveal" : white flash, back at the checkpoint, the clock, the terrain rebuilds
// ---------------------------------------------------------------
export function triggerRBD(player, opts = {}) {
  if (!alive(player) || busy.has(player.id)) return false;
  busy.add(player.id);
  calming.delete(player.id);
  traumaUntil.delete(player.id);

  const ctx = {
    player, opts, phase: "world", ready: false, t0: system.currentTick,
    cause: opts.cause ?? "death", placed: false, wiped: false,
  };
  sessions.set(player.id, ctx);
  ctx.live = () => sessions.get(player.id) === ctx && alive(player);
  ctx.at = (tick, fn) => system.runTimeout(() => {
    if (!ctx.live()) return;
    try {
      fn();
    } catch (e) {
      console.warn(`RBD step error: ${e}`);
    }
  }, tick);

  safe(() => player.runCommand("stopsound @s isekai.rbd.panic")); // a new death cuts the old panic sound
  const uses = getUses(player) + 1;
  player.setDynamicProperty(KEY_USES, uses);
  ctx.level = Math.max(1, RBD_CONFIG.firstPanicLevel + 1 - uses);

  try {
    prepare(ctx);
    worldPhase(ctx);
  } catch (e) {
    console.warn(`RBD start error: ${e}`);
    abortSession(player);
    return false;
  }

  // safety net: never leave the player locked or stuck in the chamber
  system.runTimeout(() => {
    if (sessions.get(player.id) === ctx) abortSession(player);
  }, 1500);
  return true;
}

// Finds where we are going back to, and loads that area while the death scene plays
function prepare(ctx) {
  const player = ctx.player;
  const cp = readCp();
  ctx.cp = cp;
  ctx.targetDim = world.getDimension(cp ? cp.dim : "minecraft:overworld");
  ctx.target = cp ? { x: cp.x, y: cp.y, z: cp.z } : (safe(() => world.getDefaultSpawnLocation()) ?? player.location);
  ctx.targetRot = cp ? { x: cp.rx ?? 0, y: cp.ry ?? 0 } : player.getRotation();
  ctx.useRoom = RBD_CONFIG.room.enabled && ctx.targetDim.id === "minecraft:overworld";
  const t = ctx.target;
  const ymax = safe(() => ctx.targetDim.heightRange.max) ?? 320;
  ctx.roomY = Math.min(ymax - 24, Math.max(RBD_CONFIG.room.minY, Math.floor(t.y) + 80));

  safe(() => ctx.targetDim.runCommand("tickingarea remove isekai_rbd"));
  safe(() => ctx.targetDim.runCommand(`tickingarea add circle ${Math.floor(t.x)} 0 ${Math.floor(t.z)} 3 isekai_rbd`));

  let waited = 0;
  const poll = () => {
    if (!ctx.live()) return;
    if (chunksReady(ctx)) {
      ctx.ready = true;
      return;
    }
    if (waited >= 300) {
      ctx.ready = true;
      ctx.useRoom = false; // could not load the sky above the checkpoint: do the scene in place
      return;
    }
    waited += 5;
    system.runTimeout(poll, 5);
  };
  poll();
}

// ---- WORLD PHASE (about 2 seconds) ----
function worldPhase(ctx) {
  const player = ctx.player;
  const inWorld = () => ctx.phase === "world";

  closeScreen(player.id);
  abortBlasts();
  releaseCamera(player.id, player);
  lockInput(player, true);
  freezeMobs(player);
  safe(() => player.getComponent("minecraft:health").setCurrentValue(1));
  safe(() => player.addEffect("slowness", 120, { amplifier: 250, showParticles: false }));
  shake(player, 0.5, 4);
  safe(() => player.addEffect("darkness", 90, { amplifier: 0, showParticles: false }));
  snd(player, "isekai.rbd.sting", 0.9, 0.85);
  snd(player, "mob.elder_guardian.curse", 0.7, 0.6);
  fade(player, 0.3, 0, 0.35, 0.05, 0.05, 0.5);

  const feet0 = player.location;
  const head0 = player.getHeadLocation();
  const f = horizontalFacing(player);
  const r = { x: -f.z, z: f.x };
  ctx.f = f;
  ctx.r = r;
  ctx.yaw = (Math.atan2(-f.x, f.z) * 180) / Math.PI;
  const dim0 = player.dimension;
  const camA = clearPoint(player, head0, { x: feet0.x - f.x * 3.4 + r.x * 1.2, y: feet0.y + 2.4, z: feet0.z - f.z * 3.4 + r.z * 1.2 });
  const camB = clearPoint(player, head0, { x: feet0.x - f.x * 2.2 - r.x * 2.2, y: feet0.y + 3.6, z: feet0.z - f.z * 2.2 - r.z * 2.2 });
  const look = { x: feet0.x, y: feet0.y + 1.0, z: feet0.z };
  safe(() => player.camera.setCamera("minecraft:free", { location: camA, facingLocation: look, easeOptions: ease(1.0, EasingType?.OutCubic) }));

  // shadow hands rise around you and close in
  ctx.at(4, () => {
    if (!inWorld()) return;
    ctx.worldHands = track(dim0.spawnEntity(RBD_HANDS_ID, { x: feet0.x, y: feet0.y + 0.02, z: feet0.z }));
  });
  ctx.at(26, () => {
    if (inWorld()) player.onScreenDisplay.setTitle(CAUSE_TEXT[ctx.cause] ?? CAUSE_TEXT.death, { fadeInDuration: 2, stayDuration: 34, fadeOutDuration: 10 });
  });
  ctx.at(30, () => {
    if (inWorld()) safe(() => player.camera.setCamera("minecraft:free", { location: camB, facingLocation: look, easeOptions: ease(2.2, EasingType?.InOutSine) }));
  });
  // accelerating heartbeat
  [0, 14, 26, 36].forEach((tk, i) => {
    ctx.at(tk, () => {
      if (!inWorld()) return;
      snd(player, "mob.warden.heartbeat", 2, 0.8 + i * 0.06);
      shake(player, 0.12 + i * 0.05, 0.6);
      safe(() => dim0.spawnParticle("minecraft:sculk_soul_particle", { x: feet0.x + rand(-1, 1), y: feet0.y + 0.5 + Math.random(), z: feet0.z + rand(-1, 1) }));
    });
  });

  // when the destination is loaded and the death scene has played: black out
  const waitBlackout = () => {
    if (!ctx.live() || !inWorld()) return;
    if (system.currentTick - ctx.t0 >= 42 && ctx.ready) {
      blackout(ctx);
      return;
    }
    system.runTimeout(waitBlackout, 2);
  };
  system.runTimeout(waitBlackout, 42);
}

function blackout(ctx) {
  const player = ctx.player;
  ctx.phase = "black";
  fade(player, 0, 0, 0, 0.2, 0.55, 0.9);
  snd(player, "random.explode", 0.6, 0.5);
  ctx.at(6, () => enterStage(ctx));
}

// ---- THE CHAMBER (about 7 seconds) ----
function enterStage(ctx) {
  const player = ctx.player;
  ctx.phase = "room";
  untrack(ctx.worldHands);
  ctx.worldHands = undefined;
  for (const id of ["darkness", "nausea"]) safe(() => player.removeEffect(id));
  safe(() => player.addEffect("slow_falling", 400, { amplifier: 0, showParticles: false }));

  let stage;
  if (ctx.useRoom) stage = buildRoom(ctx.targetDim, ctx.target.x, ctx.target.z, ctx.roomY);
  if (!stage) {
    // fallback: the scene plays where you died (the world is still visible around it)
    const loc = player.location;
    stage = { dim: player.dimension, cx: loc.x, cz: loc.z, ry: loc.y, room: false };
  }
  ctx.stage = stage;
  const C = { x: stage.cx, y: stage.ry, z: stage.cz };
  const f = ctx.f;
  const r = ctx.r;

  safe(() => player.runCommand("ride @s stop_riding"));
  safe(() => player.teleport({ x: C.x, y: C.y, z: C.z }, { dimension: stage.dim, rotation: { x: 8, y: ctx.yaw } }));
  safe(() => player.clearVelocity());
  try {
    ctx.voidEnt = track(stage.dim.spawnEntity(RBD_VOID_ID, { x: C.x, y: C.y, z: C.z }));
  } catch (e) {
    console.warn(`Void spawn error: ${e}`);
  }

  const look = { x: C.x, y: C.y + 1.0, z: C.z };
  const camA = { x: C.x - f.x * 3.6 + r.x * 1.3, y: C.y + 2.2, z: C.z - f.z * 3.6 + r.z * 1.3 };
  const camB = { x: C.x - f.x * 2.4 - r.x * 2.4, y: C.y + 3.4, z: C.z - f.z * 2.4 - r.z * 2.4 };
  const camC = { x: C.x - f.x * 6.0 + r.x * 3.0, y: C.y + 4.4, z: C.z - f.z * 6.0 + r.z * 3.0 };
  const camD = { x: C.x - f.x * 3.2 + r.x * 0.8, y: C.y + 1.9, z: C.z - f.z * 3.2 + r.z * 0.8 };
  safe(() => player.camera.setCamera("minecraft:free", { location: camA, facingLocation: look }));

  snd(player, "isekai.rbd.void", 1.0, 1);

  // the real world is undone while you are not looking
  ctx.at(8, () => {
    if (stage.room && ctx.cp) {
      wipeRegion(ctx.targetDim, ctx.cp.box);
      ctx.wiped = true;
    }
  });

  ctx.at(10, () => safe(() => player.camera.setCamera("minecraft:free", { location: camB, facingLocation: look, easeOptions: ease(2.6, EasingType?.InOutSine) })));
  ctx.at(18, () => player.onScreenDisplay.setActionBar("§5§oAgain...? Why again?"));
  ctx.at(28, () => {
    try {
      ctx.hands = track(stage.dim.spawnEntity(RBD_HANDS_ID, { x: C.x, y: C.y + 0.02, z: C.z }));
    } catch (e) {
      console.warn(`Hands spawn error: ${e}`);
    }
  });
  ctx.at(50, () => player.onScreenDisplay.setActionBar("§5§oI die... I return. Nothing changes."));
  ctx.at(62, () => safe(() => player.camera.setCamera("minecraft:free", { location: camC, facingLocation: look, easeOptions: ease(2.4, EasingType?.InOutSine) })));
  ctx.at(80, () => player.onScreenDisplay.setActionBar("§5§o...Then I will just keep dying."));
  // accelerating heartbeat while the hands close
  [28, 44, 58, 70, 80, 88, 94, 98].forEach((tk, i) => {
    ctx.at(tk, () => {
      snd(player, "mob.warden.heartbeat", 2, 0.8 + i * 0.05);
      shake(player, 0.12 + i * 0.05, 0.6);
    });
  });
  ctx.at(96, () => player.onScreenDisplay.setTitle("§c§lRETURN BY DEATH", {
    fadeInDuration: 4, stayDuration: 34, fadeOutDuration: 16,
    subtitle: "§5Checkpoint: §fThe Beginning",
  }));
  ctx.at(102, () => {
    snd(player, "random.explode", 1, 0.5);
    shake(player, 0.7, 1.2);
    safe(() => player.camera.setCamera("minecraft:free", { location: camD, facingLocation: look, easeOptions: ease(1.6, EasingType?.InOutSine) }));
  });
  ctx.at(106, () => {
    untrack(ctx.hands);
    ctx.hands = undefined;
  });
  ctx.at(128, () => snd(player, "isekai.rbd.rewind", 1.0, 1));
  ctx.at(138, () => reveal(ctx));
}

// ---- THE REVEAL: flash, checkpoint, the clock, the terrain rebuilds ----
function reveal(ctx) {
  const player = ctx.player;
  ctx.phase = "reveal";
  fade(player, 0.86, 0.78, 1, 0.12, 0.42, 0.9);

  ctx.at(3, () => {
    const dim = ctx.targetDim;
    const target = ctx.target;
    const rot = ctx.targetRot;

    // leave the chamber
    safe(() => player.teleport(target, { dimension: dim, rotation: rot }));
    safe(() => player.clearVelocity());
    untrack(ctx.hands);
    untrack(ctx.voidEnt);
    ctx.hands = undefined;
    ctx.voidEnt = undefined;
    clearRoom();
    if (!ctx.wiped && ctx.cp) {
      wipeRegion(dim, ctx.cp.box);
      ctx.wiped = true;
    }

    // you, reset to the checkpoint
    resetPlayer(player);
    restorePlayerItems(player);
    runRewindHooks(player);
    safe(() => player.addEffect("slow_falling", 200, { amplifier: 0, showParticles: false }));

    // hold still while the ground is rebuilt around you
    const hold = system.runInterval(() => {
      if (!ctx.live() || ctx.placed) {
        system.clearRun(hold);
        return;
      }
      safe(() => player.teleport(target, { dimension: dim }));
    }, 2);

    // the world runs backwards
    if (ctx.cp) {
      safe(() => dim.setWeather(ctx.cp.weather));
      if (RBD_CONFIG.timeRewindTicks > 0) rewindTime(ctx.cp, RBD_CONFIG.timeRewindTicks);
    }
    placeTiles(ctx, () => { ctx.placed = true; });

    // camera behind you, giant clock ahead of you
    const feet = player.location;
    const ff = horizontalFacing(player);
    const rr = { x: -ff.z, z: ff.x };
    const head = player.getHeadLocation();
    const camR = clearPoint(player, head, { x: feet.x - ff.x * 4.2 + rr.x * 1.0, y: feet.y + 2.0, z: feet.z - ff.z * 4.2 + rr.z * 1.0 });
    const camR2 = clearPoint(player, head, { x: feet.x - ff.x * 2.6 + rr.x * 0.6, y: feet.y + 1.7, z: feet.z - ff.z * 2.6 + rr.z * 0.6 });
    const lookR = { x: feet.x + ff.x * 1.2, y: feet.y + 1.6, z: feet.z + ff.z * 1.2 };
    safe(() => player.camera.setCamera("minecraft:free", { location: camR, facingLocation: lookR }));
    safe(() => player.camera.setCamera("minecraft:free", { location: camR2, facingLocation: lookR, easeOptions: ease(3.0, EasingType?.InOutSine) }));

    try {
      const cpos = { x: feet.x + ff.x * 3.8, y: feet.y + 0.2, z: feet.z + ff.z * 3.8 };
      ctx.clock = track(dim.spawnEntity(RBD_CLOCK_ID, cpos));
      ctx.clock.teleport(cpos, { dimension: dim, facingLocation: { x: camR.x, y: cpos.y, z: camR.z } });
    } catch (e) {
      console.warn(`Clock error: ${e}`);
    }
    shake(player, 0.15, 3);
    ctx.at(26, () => {
      triggerBlast(player, { visual: true });
      snd(player, "beacon.activate", 1, 0.7);
      shake(player, 0.35, 1);
    });
    ctx.at(74, () => {
      untrack(ctx.clock);
      ctx.clock = undefined;
    });
    ctx.at(80, () => safe(() => player.camera.setCamera("minecraft:free", {
      location: player.getHeadLocation(), rotation: player.getRotation(), easeOptions: ease(0.7, EasingType?.InOutSine),
    })));

    // wake up (waits for the terrain if it is slow)
    let waited = 0;
    const finishWhenReady = () => {
      if (!ctx.live()) return;
      if (!ctx.placed && waited < 300) {
        waited += 4;
        system.runTimeout(finishWhenReady, 4);
        return;
      }
      ctx.placed = true;
      finishSession(ctx);
    };
    ctx.at(97, finishWhenReady);
  });
}

function finishSession(ctx) {
  const player = ctx.player;
  safe(() => player.camera.clear());
  safe(() => player.removeEffect("slow_falling"));
  safe(() => ctx.targetDim.runCommand("tickingarea remove isekai_rbd"));
  lockInput(player, false);
  busy.delete(player.id);
  sessions.delete(player.id);
  startPanic(player, ctx.level);
  try {
    ctx.opts.onDone?.(player);
  } catch (e) {
    console.warn(`RBD onDone error: ${e}`);
  }
}

function abortSession(player) {
  const ctx = sessions.get(player.id);
  sessions.delete(player.id);
  busy.delete(player.id);
  calming.delete(player.id);
  safe(() => player.camera.clear());
  lockInput(player, false);
  if (ctx) {
    untrack(ctx.worldHands);
    untrack(ctx.hands);
    untrack(ctx.voidEnt);
    untrack(ctx.clock);
    if (ctx.stage && ctx.stage.room && alive(player) && ctx.target && ctx.targetDim) {
      safe(() => player.teleport(ctx.target, { dimension: ctx.targetDim, rotation: ctx.targetRot }));
    }
    safe(() => ctx.targetDim.runCommand("tickingarea remove isekai_rbd"));
    clearRoom();
  }
}

// ---------------------------------------------------------------
//  CATCH DEATH BEFORE IT HAPPENS
//  A lethal hit is cancelled and Return By Death starts instead.
//  Resistance V from the System already blocks normal damage, so it never triggers there.
// ---------------------------------------------------------------
world.beforeEvents.entityHurt.subscribe((ev) => {
  try {
    const p = ev.hurtEntity;
    if (p.typeId !== "minecraft:player") return;
    if (busy.has(p.id)) {
      ev.cancel = true;
      return;
    }
    if (!p.getDynamicProperty(KEY_STARTED)) return;
    const h = p.getComponent("minecraft:health");
    if (!h) return;
    const res = p.getEffect("resistance");
    if (res && res.amplifier >= 4) return;
    if (ev.damage >= h.currentValue) {
      ev.cancel = true;
      system.run(() => triggerRBD(p, { cause: "death" }));
    }
  } catch (e) {
    // never break combat because of this
  }
});

// Fallback: deaths that cannot be cancelled (void, /kill). The normal death screen shows,
// then Return By Death plays as soon as you respawn.
world.afterEvents.entityDie.subscribe((event) => {
  try {
    const p = event.deadEntity;
    if (p.typeId !== "minecraft:player") return;
    const wasBusy = busy.has(p.id);
    if (wasBusy) abortSession(p);
    calming.delete(p.id);
    safe(() => p.runCommand("stopsound @s"));
    if (wasBusy || p.getDynamicProperty(KEY_STARTED)) pendingDeath.add(p.id);
  } catch (e) {
    // ignore
  }
});

world.afterEvents.playerSpawn.subscribe((event) => {
  if (event.initialSpawn) return;
  const p = event.player;
  if (!pendingDeath.has(p.id)) return;
  pendingDeath.delete(p.id);
  system.runTimeout(() => triggerRBD(p, { cause: "death" }), 10);
});

world.afterEvents.playerLeave.subscribe((event) => {
  sessions.delete(event.playerId);
  busy.delete(event.playerId);
  calming.delete(event.playerId);
  pendingDeath.delete(event.playerId);
  traumaUntil.delete(event.playerId);
});

// ---------------------------------------------------------------
//  TEST COMMANDS
//    /scriptevent sys:rbd         -> die right now (plays the whole sequence)
//    /scriptevent sys:rbdsave     -> make THIS spot the new checkpoint
//    /scriptevent sys:rbdreset    -> uses back to 0 (panic level 5 again)
//    /scriptevent sys:rbdinfo     -> show uses and checkpoint status
//    /scriptevent sys:rbdsound X  -> play one sound: rewind, panic, void, sting, breath (no X = rewind then panic)
//    /scriptevent sys:rbdbleed    -> one bleeding pulse (hurts a little)
//    /scriptevent sys:rbdflash    -> one flashback
//    /scriptevent sys:rbdroomclean-> remove a leftover void chamber
// ---------------------------------------------------------------
system.afterEvents.scriptEventReceive.subscribe((event) => {
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  if (event.id === "sys:rbd") {
    triggerRBD(player, { cause: "test" });
  } else if (event.id === "sys:rbdsound") {
    const m = (event.message ?? "").trim().toLowerCase();
    if (m === "panic" || m === "void" || m === "sting" || m === "rewind") {
      snd(player, `isekai.rbd.${m}`, 1.0, 1);
    } else if (m === "breath") {
      ["f", "f", "m", "m", "s", "s"].forEach((k, i) => system.runTimeout(() => snd(player, `isekai.rbd.breath.${k}`, 1.0, 1), i * 30));
    } else {
      snd(player, "isekai.rbd.rewind", 1.0, 1);
      system.runTimeout(() => snd(player, "isekai.rbd.panic", 1.0, 1), 80);
    }
  } else if (event.id === "sys:rbdbleed") {
    const h = player.getComponent("minecraft:health");
    bleedPulse(player, 1, Math.max(1, h.currentValue - 2), 3);
  } else if (event.id === "sys:rbdflash") {
    flashback(player, 3);
  } else if (event.id === "sys:rbdroomclean") {
    player.onScreenDisplay.setActionBar(clearRoom() ? "§5Void chamber cleared" : "§cChamber area not loaded");
  } else if (event.id === "sys:rbdsave") {
    saveCheckpoint(player, false);
  } else if (event.id === "sys:rbdreset") {
    player.setDynamicProperty(KEY_USES, 0);
    player.onScreenDisplay.setActionBar("§5Return By Death uses reset");
  } else if (event.id === "sys:rbdinfo") {
    const cp = readCp();
    player.onScreenDisplay.setActionBar(
      cp
        ? `§5RBD uses §f${getUses(player)}  §8|  §5checkpoint §f${Math.floor(cp.x)} ${Math.floor(cp.y)} ${Math.floor(cp.z)}  §8|  §5areas §f${cp.tiles.length}`
        : `§5RBD uses §f${getUses(player)}  §8|  §cno checkpoint yet`
    );
  }
});
