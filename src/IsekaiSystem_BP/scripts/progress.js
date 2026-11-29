import { system } from "@minecraft/server";

// =====================================================
//  PROGRESS: the two kinds of XP (tweak numbers here)
//
//  PLAYER XP  - earned by your own kills. It levels you up and gives
//               stat points (used for stats and, later, skills).
//  SYSTEM XP  - the System's "blessing", earned when the System's
//               shockwave removes living things. It is a separate pool,
//               kept for adding new features to the System later.
// =====================================================
export const XP_CONFIG = {
  baseXpToLevel: 50,         // player XP needed to go from level 1 to 2
  xpPerLevelIncrease: 25,    // each next level needs this much more
  maxLevel: 100,
  startingPoints: 3,         // stat points you begin with
  pointsPerLevel: 2,         // stat points gained per level
  defaultMobXp: 5,
  systemXpMultiplier: 1,     // System XP = mob value x this number
  mobXp: {
    "minecraft:zombie": 10,
    "minecraft:skeleton": 12,
    "minecraft:spider": 10,
    "minecraft:creeper": 15,
    "minecraft:enderman": 30,
    "minecraft:witch": 25,
    "minecraft:blaze": 25,
    "minecraft:wither_skeleton": 30,
    "minecraft:ender_dragon": 500,
    "minecraft:warden": 1000,
    "minecraft:cow": 1,
    "minecraft:pig": 1,
    "minecraft:sheep": 1,
    "minecraft:chicken": 1,
  },
};

// Saved data keys (stored on the player)
export const KEY_LEVEL = "sys_level";
export const KEY_XP = "sys_xp";
export const KEY_SYSTEM_XP = "sys_sxp";

function readNumber(player, key, fallback) {
  const v = player.getDynamicProperty(key);
  return typeof v === "number" ? v : fallback;
}

// ---------- Player XP ----------
export function getLevel(player) {
  return readNumber(player, KEY_LEVEL, 1);
}

export function getXp(player) {
  return readNumber(player, KEY_XP, 0);
}

export function xpNeeded(level) {
  return XP_CONFIG.baseXpToLevel + (level - 1) * XP_CONFIG.xpPerLevelIncrease;
}

export function xpForMob(typeId) {
  return XP_CONFIG.mobXp[typeId] ?? XP_CONFIG.defaultMobXp;
}

// ---------- System XP (the blessing) ----------
export function getSystemXp(player) {
  return readNumber(player, KEY_SYSTEM_XP, 0);
}

export function addSystemXp(player, amount) {
  player.setDynamicProperty(KEY_SYSTEM_XP, getSystemXp(player) + amount);
}

export function clearSystemXp(player) {
  player.setDynamicProperty(KEY_SYSTEM_XP, undefined);
}

// Test command: /scriptevent sys:blessing gives you 100 System XP
system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "sys:blessing") return;
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  addSystemXp(player, 100);
});
