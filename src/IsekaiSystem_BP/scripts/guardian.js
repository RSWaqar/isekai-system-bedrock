import { world, system } from "@minecraft/server";
import { XP_CONFIG, xpForMob, addSystemXp } from "./progress.js";
import { playBlastCamera } from "./cinematic.js";

// =====================================================
//  GUARDIAN: what happens around you when the System opens
//   1. A small ground-binding shockwave removes nearby living things
//   2. A glass shield surrounds you while the System is open
//  Terrain is NOT damaged: the shockwave only affects living things.
// =====================================================
export const BLAST_ID = "isekai:system_blast";
export const WAVE_ID = "isekai:system_wave";
export const SHIELD_ID = "isekai:system_shield";

export const GUARD_CONFIG = {
  blastRadius: 6,        // blocks. Keep equal to the final scale in system_blast.animation.json
  blastTicks: 12,        // the wave reaches full size in this many ticks (20 = 1 second)
  blastLifeTicks: 42,    // the ring and ground-wave pictures are removed after this long
  cooldownTicks: 6000,   // the shockwave can fire once per this long (6000 = 5 minutes). The shield has NO cooldown.
  shakeIntensity: 0.12,  // screen tremble when the wave fires (0 = off)
  shakeSeconds: 0.9,
  leadTicks: 3,          // shield lock: how many ticks ahead of you it is placed while you move
  maxLeadBlocks: 2.5,    // safety cap for that lead
  effectTicks: 40,       // how long each shield effect refresh lasts
  // These are NEVER affected by the shockwave. Delete a line to include that type.
  protectedTypes: [
    "minecraft:player",
    "minecraft:armor_stand",
    "minecraft:villager",
    "minecraft:villager_v2",
    "minecraft:wandering_trader",
    "minecraft:iron_golem",
    "minecraft:snow_golem",
    "minecraft:allay",
    "minecraft:npc",
    "minecraft:ender_dragon",
    "minecraft:wither",
  ],
  protectNamed: true,    // mobs with a name tag are skipped
  protectTamed: true,    // tamed pets and horses are skipped
};

const ALWAYS_SKIP = [
  "isekai:system_screen",
  "isekai:system_button",
  "isekai:system_shield",
  "isekai:system_blast",
  "isekai:system_wave",
  "isekai:rbd_hands",
  "isekai:rbd_clock",
  "isekai:rbd_void",
];

const KEY_BLAST_AT = "sys_blast_at";
let leadTicks = GUARD_CONFIG.leadTicks; // can be changed live with /scriptevent sys:lead <number>

const blasts = []; // { dim, center, start, ring, wave, owner, xp, count, seen, reported }

// main.js registers a function here to show the "Blessing" popup
let blessingHandler = null;
export function setBlessingHandler(fn) {
  blessingHandler = fn;
}

function removeSafe(entity) {
  try {
    if (entity) entity.remove();
  } catch (e) {
    // already gone
  }
}

export function trackedBlastIds() {
  const ids = new Set();
  for (const b of blasts) {
    try {
      if (b.ring) ids.add(b.ring.id);
      if (b.wave) ids.add(b.wave.id);
    } catch (e) {
      // ignore
    }
  }
  return ids;
}

// Removes any shockwave pictures that are still playing (used by Return By Death)
export function abortBlasts() {
  for (const b of blasts) {
    removeSafe(b.ring);
    removeSafe(b.wave);
  }
  blasts.length = 0;
}

// ---------- Shockwave cooldown (world time, so it survives leaving and rejoining) ----------
function worldTick() {
  try {
    return world.getAbsoluteTime();
  } catch (e) {
    return system.currentTick;
  }
}

export function blastCooldownLeft(player) {
  const last = player.getDynamicProperty(KEY_BLAST_AT);
  if (typeof last !== "number") return 0;
  const left = last + GUARD_CONFIG.cooldownTicks - worldTick();
  if (left > GUARD_CONFIG.cooldownTicks) return 0; // saved time is from a different world: ignore
  return Math.max(0, left);
}

export function formatCooldown(ticks) {
  const s = Math.ceil(ticks / 20);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function clearBlastCooldown(player) {
  player.setDynamicProperty(KEY_BLAST_AT, undefined);
}

// Fires the shockwave only if it is recharged. Returns true if it fired.
export function tryBlast(player) {
  if (blastCooldownLeft(player) > 0) return false;
  player.setDynamicProperty(KEY_BLAST_AT, worldTick());
  triggerBlast(player);
  return true;
}

// ---------- Shockwave ----------
export function triggerBlast(player, opts = {}) {
  const dim = player.dimension;
  const loc = player.location;
  const center = { x: loc.x, y: loc.y, z: loc.z };

  let ring;
  let wave;
  try {
    ring = dim.spawnEntity(BLAST_ID, { x: center.x, y: center.y + 0.02, z: center.z });
  } catch (e) {
    console.warn(`Blast ring error: ${e}`);
  }
  try {
    wave = dim.spawnEntity(WAVE_ID, { x: center.x, y: center.y + 0.02, z: center.z });
  } catch (e) {
    console.warn(`Ground wave error: ${e}`);
  }
  blasts.push({
    dim, center, start: system.currentTick, ring, wave,
    owner: player, xp: 0, count: 0, seen: new Set(), reported: false, visualOnly: !!opts.visual,
  });

  if (!opts.visual) playBlastCamera(player);

  if (GUARD_CONFIG.shakeIntensity > 0 && !opts.visual) {
    try {
      player.runCommand(`camerashake add @s ${GUARD_CONFIG.shakeIntensity} ${GUARD_CONFIG.shakeSeconds} positional`);
    } catch (e) {
      // camera shake not available: the wave still plays
    }
  }

  try {
    player.playSound("random.explode", { volume: 0.5, pitch: 1.5 });
  } catch (e) {
    // ignore
  }
  try {
    dim.spawnParticle("minecraft:explosion_particle", { x: center.x, y: center.y + 0.3, z: center.z });
  } catch (e) {
    // particle name not available: the ring still plays
  }
}

function shouldRemove(entity) {
  const health = entity.getComponent("minecraft:health");
  if (health === undefined || health.currentValue <= 0) return false;
  if (GUARD_CONFIG.protectNamed && entity.nameTag && entity.nameTag.length > 0) return false;
  if (GUARD_CONFIG.protectTamed && entity.getComponent("minecraft:is_tamed") !== undefined) return false;
  return true;
}

system.runInterval(() => {
  const now = system.currentTick;
  for (let i = blasts.length - 1; i >= 0; i--) {
    const b = blasts[i];
    const t = now - b.start;

    if (t <= GUARD_CONFIG.blastTicks && !b.visualOnly) {
      // The wave grows quickly at first, then slows (ease out)
      const p = t / GUARD_CONFIG.blastTicks;
      const r = GUARD_CONFIG.blastRadius * (1 - (1 - p) * (1 - p));
      try {
        const targets = b.dim.getEntities({
          location: b.center,
          maxDistance: r,
          excludeTypes: GUARD_CONFIG.protectedTypes.concat(ALWAYS_SKIP),
        });
        for (const e of targets) {
          try {
            if (b.seen.has(e.id) || !shouldRemove(e)) continue;
            b.seen.add(e.id);
            const typeId = e.typeId;
            if (e.kill() !== false) {
              b.xp += Math.round(xpForMob(typeId) * XP_CONFIG.systemXpMultiplier);
              b.count += 1;
            }
          } catch (err) {
            // entity changed while we were looking at it
          }
        }
      } catch (e) {
        console.warn(`Blast query error: ${e}`);
      }
    }

    // The wave has finished: hand out the System's blessing once
    if (t > GUARD_CONFIG.blastTicks && !b.reported) {
      b.reported = true;
      if (b.xp > 0) {
        try {
          addSystemXp(b.owner, b.xp);
          if (blessingHandler) blessingHandler(b.owner, b.xp, b.count);
        } catch (e) {
          console.warn(`Blessing error: ${e}`);
        }
      }
    }

    if (t >= GUARD_CONFIG.blastLifeTicks) {
      removeSafe(b.ring);
      removeSafe(b.wave);
      blasts.splice(i, 1);
    }
  }
}, 1);

// ---------- Shield ----------
export function spawnShield(player) {
  try {
    return player.dimension.spawnEntity(SHIELD_ID, player.location);
  } catch (e) {
    console.warn(`Shield spawn error: ${e}`);
    return undefined;
  }
}

// The shield is placed a few ticks AHEAD of you along your movement, which cancels the
// delay between the game moving you and the picture of the shield catching up.
export function followShield(shield, player) {
  const loc = player.location;
  const v = player.getVelocity();
  let dx = v.x * leadTicks;
  let dz = v.z * leadTicks;
  const len = Math.hypot(dx, dz);
  if (len > GUARD_CONFIG.maxLeadBlocks) {
    dx = (dx / len) * GUARD_CONFIG.maxLeadBlocks;
    dz = (dz / len) * GUARD_CONFIG.maxLeadBlocks;
  }
  // Vertical lead only for real jumps/falls (standing still reports a tiny downward speed)
  let dy = Math.abs(v.y) > 0.12 ? v.y * leadTicks : 0;
  dy = Math.max(-GUARD_CONFIG.maxLeadBlocks, Math.min(GUARD_CONFIG.maxLeadBlocks, dy));
  shield.teleport(
    { x: loc.x + dx, y: loc.y + dy, z: loc.z + dz },
    { dimension: player.dimension }
  );
}

// Keeps you safe while the System is open (refreshed every half second)
export function applyGuardEffects(player) {
  const opts = { amplifier: 4, showParticles: false };
  try {
    player.addEffect("resistance", GUARD_CONFIG.effectTicks, opts);
    player.addEffect("fire_resistance", GUARD_CONFIG.effectTicks, { amplifier: 0, showParticles: false });
    player.addEffect("water_breathing", GUARD_CONFIG.effectTicks, { amplifier: 0, showParticles: false });
  } catch (e) {
    console.warn(`Guard effect error: ${e}`);
  }
}

// ---------- Test commands ----------
//   /scriptevent sys:blastreset  -> shockwave is ready again right now
//   /scriptevent sys:blast       -> fire the shockwave at once (ignores and keeps the cooldown)
//   /scriptevent sys:lead 4      -> change the shield lock lead live (try 2 to 6)
system.afterEvents.scriptEventReceive.subscribe((event) => {
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  if (event.id === "sys:blastreset") {
    clearBlastCooldown(player);
    player.onScreenDisplay.setActionBar("§bShockwave ready");
  } else if (event.id === "sys:blast") {
    triggerBlast(player);
  } else if (event.id === "sys:lead") {
    const n = parseFloat(event.message);
    if (Number.isFinite(n) && n >= 0 && n <= 10) {
      leadTicks = n;
      player.onScreenDisplay.setActionBar(`§bShield lead: §f${n}`);
    } else {
      player.onScreenDisplay.setActionBar(`§7Shield lead is §f${leadTicks}§7. Use /scriptevent sys:lead 4`);
    }
  }
});
