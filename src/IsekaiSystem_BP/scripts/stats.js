import { system } from "@minecraft/server";

// =====================================================
//  STATS: points you earn and spend on the System Screen
// =====================================================
export const STAT_KEYS = ["str", "agi", "int"];
export const STAT_LABELS = { str: "STR", agi: "AGI", int: "INT" };
export const MAX_STAT = 20;

const KEY_POINTS = "sys_points";
const statKey = (key) => `sys_${key}`;

function readNumber(player, key) {
  const v = player.getDynamicProperty(key);
  return typeof v === "number" ? v : 0;
}

export function getPoints(player) {
  return readNumber(player, KEY_POINTS);
}

export function setPoints(player, amount) {
  player.setDynamicProperty(KEY_POINTS, Math.max(0, amount));
}

export function addPoints(player, amount) {
  setPoints(player, getPoints(player) + amount);
}

export function getStat(player, key) {
  return readNumber(player, statKey(key));
}

export function clearStats(player) {
  player.setDynamicProperty(KEY_POINTS, undefined);
  for (const key of STAT_KEYS) player.setDynamicProperty(statKey(key), undefined);
}

// Returns "ok", "nopoints" or "max"
export function spendPoint(player, key) {
  if (getPoints(player) <= 0) return "nopoints";
  if (getStat(player, key) >= MAX_STAT) return "max";
  player.setDynamicProperty(statKey(key), getStat(player, key) + 1);
  setPoints(player, getPoints(player) - 1);
  return "ok";
}

// Test command: /scriptevent sys:points gives you 5 stat points
system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "sys:points") return;
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  addPoints(player, 5);
});
