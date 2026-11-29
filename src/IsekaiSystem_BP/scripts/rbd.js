import { world, system, StructureSaveMode, EasingType, InputPermissionCategory, EquipmentSlot } from "@minecraft/server";
import { releaseCamera, clearPoint, horizontalFacing } from "./cinematic.js";
import { closeScreen } from "./screen.js";
import { clearBlastCooldown, abortBlasts, triggerBlast } from "./guardian.js";
import { busy, calming, trackedIds, runRewindHooks, RBD_HANDS_ID, RBD_CLOCK_ID } from "./rbdstate.js";

// =====================================================
//  RETURN BY DEATH
//  Death (or defying the System) never shows the normal death screen.
//  1. Shadow hands drag you down, the world goes black
//  2. The world is rewound to the CHECKPOINT (terrain, mobs, items, time, weather)
//  3. A giant clock spins backwards, you wake up at the checkpoint
//  4. PANIC state: weaker the first time, lighter every use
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
};

const KEY_CP = "rbd_cp";          // saved checkpoint (world)
const KEY_USES = "rbd_uses";      // how many times used (player)
const KEY_STARTED = "sys_started";

const sessions = new Map();       // player id -> token of the running cinematic
const pendingDeath = new Set();   // players who died for real (death screen could not be stopped)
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
//  REWIND THE WORLD
// ---------------------------------------------------------------
function chunksReady(dim, cp) {
  const R = RBD_CONFIG.radius;
  const pts = [[0, 0], [R - 2, R - 2], [-R + 2, R - 2], [R - 2, -R + 2], [-R + 2, -R + 2]];
  for (const [dx, dz] of pts) {
    try {
      const b = dim.getBlock({ x: Math.floor(cp.x) + dx, y: Math.floor(cp.y), z: Math.floor(cp.z) + dz });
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

// Does the whole rewind. Calls onDone when finished.
function rewindWorld(player, onDone) {
  const cp = readCp();
  const waitSave = () => {
    if (saving) {
      system.runTimeout(waitSave, 10);
      return;
    }
    run(readCp());
  };
  const run = (cpNow) => {
    const dim = world.getDimension(cpNow ? cpNow.dim : "overworld");
    const target = cpNow
      ? { x: cpNow.x, y: cpNow.y, z: cpNow.z }
      : (safe(() => world.getDefaultSpawnLocation()) ?? player.location);
    const rot = cpNow ? { x: cpNow.rx ?? 0, y: cpNow.ry ?? 0 } : player.getRotation();
    safe(() => player.teleport(target, { dimension: dim, rotation: rot }));

    if (!cpNow || !cpNow.tiles || cpNow.tiles.length === 0) {
      finish(dim, cpNow, target, rot);
      return;
    }
    safe(() => dim.runCommand("tickingarea remove isekai_rbd"));
    safe(() => dim.runCommand(`tickingarea add circle ${Math.floor(cpNow.x)} 0 ${Math.floor(cpNow.z)} 3 isekai_rbd`));

    let waited = 0;
    const poll = () => {
      if (!chunksReady(dim, cpNow) && waited < 300) {
        waited += 5;
        system.runTimeout(poll, 5);
        return;
      }
      wipeRegion(dim, cpNow.box);
      let i = 0;
      const place = () => {
        if (i >= cpNow.tiles.length) {
          finish(dim, cpNow, target, rot);
          return;
        }
        const t = cpNow.tiles[i++];
        try {
          world.structureManager.place(t.id, dim, { x: t.x, y: t.y, z: t.z }, { includeBlocks: true, includeEntities: true });
        } catch (e) {
          console.warn(`Rewind tile ${t.id} failed: ${e}`);
        }
        system.runTimeout(place, RBD_CONFIG.placeGapTicks);
      };
      place();
    };
    poll();
  };
  const finish = (dim, cpNow, target, rot) => {
    safe(() => dim.runCommand("tickingarea remove isekai_rbd"));
    if (cpNow) {
      safe(() => world.setTimeOfDay(cpNow.time));
      safe(() => dim.setWeather(cpNow.weather));
    }
    if (alive(player)) {
      safe(() => player.teleport(target, { dimension: dim, rotation: rot }));
      resetPlayer(player);
      restorePlayerItems(player);
      runRewindHooks(player);
    }
    onDone();
  };
  waitSave();
}

// ---------------------------------------------------------------
//  HELPERS FOR THE CINEMATIC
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

function snd(player, id, volume, pitch) {
  safe(() => player.playSound(id, { volume, pitch }));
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
  safe(() => trackedIds.delete(entity.id));
  safe(() => entity.remove());
}

const ease = (seconds, type) => ({ easeTime: seconds, easeType: type ?? EasingType?.InOutSine });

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

// ---------------------------------------------------------------
//  PANIC STATE
// ---------------------------------------------------------------
function startPanic(player, level) {
  const total = RBD_CONFIG.panicTicks;
  const t0 = system.currentTick;
  calming.add(player.id);

  safe(() => {
    const h = player.getComponent("minecraft:health");
    h.setCurrentValue(Math.max(1, Math.round(h.effectiveMax * (1 - RBD_CONFIG.heartLossPerLevel * level))));
  });
  snd(player, "isekai.rbd.panic", 1, 1);
  player.onScreenDisplay.setTitle("§c§lPANIC STATE", {
    fadeInDuration: 5, stayDuration: 50, fadeOutDuration: 20,
    subtitle: `§7Level ${level}  §8|  §7Hearts -${Math.round(level * RBD_CONFIG.heartLossPerLevel * 100)}%`,
  });

  // heartbeat surges that match the loud parts of the sound
  for (const tick of [0, 170, 340, 500]) {
    system.runTimeout(() => {
      if (!calming.has(player.id) || !alive(player)) return;
      shake(player, 0.28, 1.6);
      safe(() => player.addEffect("darkness", 50, { amplifier: 0, showParticles: false }));
      snd(player, "mob.warden.heartbeat", 1.5, 0.9);
    }, tick);
  }

  const handle = system.runInterval(() => {
    if (!calming.has(player.id) || !alive(player)) {
      system.clearRun(handle);
      return;
    }
    const e = system.currentTick - t0;
    if (e >= total) {
      system.clearRun(handle);
      calming.delete(player.id);
      for (const id of ["nausea", "slowness", "weakness", "darkness"]) safe(() => player.removeEffect(id));
      player.onScreenDisplay.setActionBar("§7Your breathing steadies.");
      return;
    }
    const cur = Math.max(0, level - Math.floor(e / (total / level)));
    if (cur >= 1) safe(() => player.addEffect("slowness", 30, { amplifier: cur >= 4 ? 1 : 0, showParticles: false }));
    if (cur >= 2) safe(() => player.addEffect("nausea", 60, { amplifier: 0, showParticles: false }));
    if (cur >= 3) safe(() => player.addEffect("weakness", 30, { amplifier: 0, showParticles: false }));
    if (e % 20 === 0 && cur > 0) shake(player, 0.02 * cur, 1);
    if (e % 10 === 0) {
      const flick = Math.floor(e / 10) % 2 === 0 ? "§4§l" : "§c§l";
      const phrase = e < 160 ? "I don't belong here..." : e < 330 ? "I can't remember anything..."
        : e < 480 ? "Is this what getting used to it feels like?" : "I'll keep moving forward.";
      player.onScreenDisplay.setActionBar(
        `${flick}PANIC  §c${"|".repeat(cur)}§8${"|".repeat(level - cur)}  §7Lv.${cur}\n§5§o${phrase}`
      );
    }
  }, 5);
}

// ---------------------------------------------------------------
//  THE CINEMATIC
//  opts: { cause: "death"|"refusal"|"defiance"|"test", onDone(player) }
//  Works no matter what protection the player has. Returns false if already running.
// ---------------------------------------------------------------
export function triggerRBD(player, opts = {}) {
  if (!alive(player) || busy.has(player.id)) return false;
  busy.add(player.id);
  calming.delete(player.id);
  const token = {};
  sessions.set(player.id, token);
  const live = () => sessions.get(player.id) === token && alive(player);
  const at = (tick, fn) => system.runTimeout(() => {
    if (!live()) return;
    try {
      fn();
    } catch (e) {
      console.warn(`RBD step error: ${e}`);
    }
  }, tick);

  const uses = getUses(player) + 1;
  player.setDynamicProperty(KEY_USES, uses);
  const level = Math.max(1, RBD_CONFIG.firstPanicLevel + 1 - uses);
  const cause = opts.cause ?? "death";

  // ---- 0s: the world seizes ----
  closeScreen(player.id);
  abortBlasts();
  releaseCamera(player.id, player);
  lockInput(player, true);
  freezeMobs(player);
  safe(() => player.getComponent("minecraft:health").setCurrentValue(1));
  safe(() => player.addEffect("slowness", 120, { amplifier: 250, showParticles: false }));
  shake(player, 0.5, 4);
  safe(() => player.addEffect("darkness", 90, { amplifier: 0, showParticles: false }));
  snd(player, "mob.elder_guardian.curse", 0.7, 0.6);
  safe(() => player.camera.fade({ fadeColor: { red: 0.3, green: 0, blue: 0.35 }, fadeTime: { fadeInTime: 0.05, holdTime: 0.05, fadeOutTime: 0.5 } }));

  const feet0 = player.location;
  const head0 = player.getHeadLocation();
  const f = horizontalFacing(player);
  const r = { x: -f.z, z: f.x };
  const dim0 = player.dimension;
  const camA = clearPoint(player, head0, { x: feet0.x - f.x * 3.4 + r.x * 1.2, y: feet0.y + 2.4, z: feet0.z - f.z * 3.4 + r.z * 1.2 });
  const camB = clearPoint(player, head0, { x: feet0.x - f.x * 2.2 - r.x * 2.2, y: feet0.y + 3.6, z: feet0.z - f.z * 2.2 - r.z * 2.2 });
  const look = { x: feet0.x, y: feet0.y + 1.0, z: feet0.z };
  safe(() => player.camera.setCamera("minecraft:free", { location: camA, facingLocation: look, easeOptions: ease(1.0, EasingType?.OutCubic) }));

  // shadow hands rise around you and close in
  let hands;
  at(4, () => {
    hands = track(dim0.spawnEntity(RBD_HANDS_ID, { x: feet0.x, y: feet0.y + 0.02, z: feet0.z }));
  });
  at(26, () => player.onScreenDisplay.setTitle(CAUSE_TEXT[cause] ?? CAUSE_TEXT.death, { fadeInDuration: 2, stayDuration: 40, fadeOutDuration: 12 }));
  at(30, () => safe(() => player.camera.setCamera("minecraft:free", { location: camB, facingLocation: look, easeOptions: ease(2.2, EasingType?.InOutSine) })));
  // accelerating heartbeat
  [0, 16, 30, 42, 52, 60, 66, 72].forEach((tk, i) => {
    at(tk, () => {
      snd(player, "mob.warden.heartbeat", 2, 0.8 + i * 0.05);
      shake(player, 0.12 + i * 0.05, 0.6);
      safe(() => dim0.spawnParticle("minecraft:sculk_soul_particle", { x: feet0.x + (Math.random() - 0.5) * 2, y: feet0.y + 0.5 + Math.random(), z: feet0.z + (Math.random() - 0.5) * 2 }));
    });
  });
  at(72, () => {
    snd(player, "random.explode", 1, 0.5);
    shake(player, 0.7, 1.2);
  });
  at(76, () => {
    if (hands) untrack(hands);
  });

  // ---- 3.9s: black out, the title, the rewind ----
  at(78, () => safe(() => player.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 }, fadeTime: { fadeInTime: 0.2, holdTime: 4.3, fadeOutTime: 0.7 } })));
  at(86, () => player.onScreenDisplay.setTitle("§c§lRETURN BY DEATH", {
    fadeInDuration: 10, stayDuration: 70, fadeOutDuration: 20,
    subtitle: "§5Checkpoint: §fThe Beginning",
  }));

  at(112, () => player.onScreenDisplay.setActionBar("§5§oAgain...? Why again?"));
  at(140, () => player.onScreenDisplay.setActionBar("§5§oI die... I return. Nothing changes."));

  let rewound = false;
  at(90, () => {
    rewindWorld(player, () => { rewound = true; });
  });

  // ---- reveal: the clock turns back ----
  const reveal = () => {
    const cp = readCp();
    const feet = player.location;
    const ff = horizontalFacing(player);
    const rr = { x: -ff.z, z: ff.x };
    const head = player.getHeadLocation();
    const camR = clearPoint(player, head, { x: feet.x - ff.x * 4.2 + rr.x * 1.0, y: feet.y + 2.0, z: feet.z - ff.z * 4.2 + rr.z * 1.0 });
    const camR2 = clearPoint(player, head, { x: feet.x - ff.x * 2.6 + rr.x * 0.6, y: feet.y + 1.7, z: feet.z - ff.z * 2.6 + rr.z * 0.6 });
    const lookR = { x: feet.x + ff.x * 1.2, y: feet.y + 1.6, z: feet.z + ff.z * 1.2 };
    safe(() => player.camera.setCamera("minecraft:free", { location: camR, facingLocation: lookR }));
    safe(() => player.camera.setCamera("minecraft:free", { location: camR2, facingLocation: lookR, easeOptions: ease(3.0, EasingType?.InOutSine) }));

    const dim = player.dimension;
    let clock;
    try {
      const cpos = { x: feet.x + ff.x * 3.8, y: feet.y + 0.2, z: feet.z + ff.z * 3.8 };
      clock = track(dim.spawnEntity(RBD_CLOCK_ID, cpos));
      clock.teleport(cpos, { dimension: dim, facingLocation: { x: camR.x, y: cpos.y, z: camR.z } });
    } catch (e) {
      console.warn(`Clock error: ${e}`);
    }
    shake(player, 0.15, 3);
    at(26, () => {
      triggerBlast(player, { visual: true });
      snd(player, "beacon.activate", 1, 0.7);
      shake(player, 0.35, 1);
    });
    at(74, () => {
      if (clock) untrack(clock);
    });
    // back into your own eyes
    at(80, () => safe(() => player.camera.setCamera("minecraft:free", {
      location: player.getHeadLocation(), rotation: player.getRotation(), easeOptions: ease(0.7, EasingType?.InOutSine),
    })));
    at(97, () => {
      safe(() => player.camera.clear());
      lockInput(player, false);
      busy.delete(player.id);
      sessions.delete(player.id);
      startPanic(player, level);
      try {
        opts.onDone?.(player);
      } catch (e) {
        console.warn(`RBD onDone error: ${e}`);
      }
    });
  };

  at(150, () => snd(player, "isekai.rbd.rewind", 1, 1));
  let waited = 0;
  const waitReveal = () => {
    if (!live()) return;
    if (!rewound && waited < 400) {
      waited += 4;
      system.runTimeout(waitReveal, 4);
      return;
    }
    try {
      reveal();
    } catch (e) {
      console.warn(`Reveal error: ${e}`);
      abortSession(player);
    }
  };
  system.runTimeout(waitReveal, 160);

  // safety net: never leave the player locked
  system.runTimeout(() => {
    if (sessions.get(player.id) === token) abortSession(player);
  }, 900);
  return true;
}

function abortSession(player) {
  sessions.delete(player.id);
  busy.delete(player.id);
  calming.delete(player.id);
  safe(() => player.camera.clear());
  lockInput(player, false);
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
});

// ---------------------------------------------------------------
//  TEST COMMANDS
//    /scriptevent sys:rbd        -> die right now (plays the whole sequence)
//    /scriptevent sys:rbdsave    -> make THIS spot the new checkpoint
//    /scriptevent sys:rbdreset   -> uses back to 0 (panic level 5 again)
//    /scriptevent sys:rbdinfo    -> show uses and checkpoint status
// ---------------------------------------------------------------
system.afterEvents.scriptEventReceive.subscribe((event) => {
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  if (event.id === "sys:rbd") {
    triggerRBD(player, { cause: "test" });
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
