import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import "./screen.js";
import "./rbd.js";
import { triggerRBD } from "./rbd.js";
import { isRbdBusy, onRewind } from "./rbdstate.js";
import { addPoints, setPoints, clearStats, getStat, getPoints, STAT_KEYS, STAT_LABELS } from "./stats.js";
import {
  XP_CONFIG, KEY_LEVEL, KEY_XP, getLevel, getXp, xpNeeded, xpForMob, getSystemXp, clearSystemXp,
} from "./progress.js";
import { setBlessingHandler, blastCooldownLeft, formatCooldown, clearBlastCooldown } from "./guardian.js";

// =====================================================
//  SETTINGS (tweak numbers here)
// =====================================================
const CONFIG = {
  // Popups wait until you have not fought for this long (20 ticks = 1 second)
  combatQuietTicks: 100,
  // How often the System checks whether it can show a waiting popup
  checkIntervalTicks: 20,
  maxFailedAttempts: 5,
};
// XP numbers (levels, stat points, mob values) live in progress.js

// Saved data key (stored on the player)
const KEY_STARTED = "sys_started";

// =====================================================
//  PLAYER XP
// =====================================================
// XP is gained silently. Only a level up shows a popup.
function addXp(player, amount) {
  const oldLevel = getLevel(player);
  let level = oldLevel;
  let xp = getXp(player) + amount;

  while (level < XP_CONFIG.maxLevel && xp >= xpNeeded(level)) {
    xp -= xpNeeded(level);
    level += 1;
  }
  if (level >= XP_CONFIG.maxLevel) xp = 0;

  player.setDynamicProperty(KEY_LEVEL, level);
  player.setDynamicProperty(KEY_XP, xp);

  if (level > oldLevel) {
    const gained = (level - oldLevel) * XP_CONFIG.pointsPerLevel;
    addPoints(player, gained);
    enqueue(player, {
      title: "§l§b[ LEVEL UP ]",
      lines: ["§fYou have leveled up.", "", `§eLevel ${oldLevel}  §f->  §eLevel ${level}`, `§7+${gained} stat points`],
      accept: "Confirm",
      sound: "random.levelup",
    });
  }
}

// =====================================================
//  NOTIFICATION SYSTEM (popup windows you must tap)
// =====================================================
const LINE = "§3------------------------------§r";
const queues = new Map();      // player id -> waiting popups
const showing = new Set();     // player ids with a popup currently open
const lastCombat = new Map();  // player id -> tick of last fight activity

// notif = {
//   title, lines: [], accept: "Button text", sound,
//   decision: true  -> shows Accept + Decline buttons,
//   decline: "Button text",
//   onAccept(player), onDecline(player)
// }
function enqueue(player, notif) {
  if (!queues.has(player.id)) queues.set(player.id, []);
  queues.get(player.id).push(notif);
}

function buildBody(lines) {
  return `${LINE}\n\n${lines.join("\n")}\n\n${LINE}`;
}

async function presentNext(player) {
  const queue = queues.get(player.id);
  if (!queue || queue.length === 0 || showing.has(player.id)) return;

  showing.add(player.id);
  const n = queue[0];
  try {
    const form = new ActionFormData()
      .title(n.title ?? "§l§b[ NOTIFICATION ]")
      .body(buildBody(n.lines ?? []));

    if (n.decision) {
      form.button(`§l§2${n.accept ?? "Accept"}`);
      form.button(`§l§4${n.decline ?? "Decline"}`);
    } else {
      form.button(`§l${n.accept ?? "Confirm"}`);
    }

    if (!n.soundPlayed) {
      n.soundPlayed = true;
      player.playSound(n.sound ?? "random.toast");
    }

    const res = await form.show(player);

    // Player was in chat or another menu: keep the popup and try again later
    if (res.canceled && res.cancelationReason === "UserBusy") return;

    queue.shift();
    if (n.decision) {
      const accepted = !res.canceled && res.selection === 0;
      if (accepted) n.onAccept?.(player);
      else n.onDecline?.(player);
    } else {
      n.onAccept?.(player);
    }
  } catch (e) {
    n.failures = (n.failures ?? 0) + 1;
    console.warn(`Popup error: ${e}`);
    if (n.failures >= CONFIG.maxFailedAttempts) queue.shift();
  } finally {
    showing.delete(player.id);
  }
}

// Check once a second whether a waiting popup can be shown
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    try {
      const health = player.getComponent("minecraft:health");
      if (health && health.currentValue <= 0) continue;
      if (isRbdBusy(player.id)) continue; // no popups during the death sequence or panic
      const last = lastCombat.get(player.id);
      if (last !== undefined && system.currentTick - last < CONFIG.combatQuietTicks) continue;
      presentNext(player);
    } catch (e) {
      console.warn(`Popup check error: ${e}`);
    }
  }
}, CONFIG.checkIntervalTicks);

// Fighting (dealing or taking damage) holds popups back for a few seconds
world.afterEvents.entityHurt.subscribe((event) => {
  try {
    if (event.hurtEntity.typeId === "minecraft:player") {
      lastCombat.set(event.hurtEntity.id, system.currentTick);
    }
    const attacker = event.damageSource?.damagingEntity;
    if (attacker && attacker.typeId === "minecraft:player") {
      lastCombat.set(attacker.id, system.currentTick);
    }
  } catch (e) {
    // ignore
  }
});

// After a rewind the old popups no longer make sense
onRewind((player) => {
  queues.set(player.id, []);
  lastCombat.delete(player.id);
});

world.afterEvents.playerLeave.subscribe((event) => {
  queues.delete(event.playerId);
  showing.delete(event.playerId);
  lastCombat.delete(event.playerId);
});

// The System's blessing: shown once after the shockwave removed something
setBlessingHandler((player, xp, count) => {
  enqueue(player, {
    title: "§l§d[ BLESSING ]",
    lines: [
      "§fThe System has cleansed the area.",
      "",
      `§7Life forms removed: §f${count}`,
      `§dSystem XP gained: §f+${xp}`,
      "§8Separate from your player XP.",
    ],
    accept: "Receive",
    sound: "random.orb",
  });
});

// =====================================================
//  STATUS WINDOW (use a Clock)
// =====================================================
async function openStatus(player) {
  try {
    const level = getLevel(player);
    const xp = getXp(player);
    const maxed = level >= XP_CONFIG.maxLevel;
    const need = maxed ? 0 : xpNeeded(level);

    const health = player.getComponent("minecraft:health");
    const hp = health ? Math.ceil(health.currentValue) : "?";
    const hpMax = health ? Math.ceil(health.effectiveMax) : "?";

    const ratio = maxed ? 1 : Math.min(1, xp / need);
    const filled = Math.round(ratio * 20);
    const bar = `§b${"|".repeat(filled)}§8${"|".repeat(20 - filled)}`;

    const statLine = STAT_KEYS.map((k) => `§7${STAT_LABELS[k]} §f${getStat(player, k)}`).join("  ");

    const lines = [
      "§b-- PLAYER --",
      `§7Name:   §f${player.name}`,
      `§7Level:  §e${level}`,
      "§7Title:  §fNone",
      `§7HP:     §c${hp} §7/ §c${hpMax}`,
      `§7XP:     §a${xp} §7/ §a${maxed ? "MAX" : need}`,
      bar,
      `${statLine}  §8|  §6Points §f${getPoints(player)}`,
      "",
      "§d-- BLESSING OF THE SYSTEM --",
      `§dSystem XP: §f${getSystemXp(player)}`,
      "§8Kept for new System features (coming later).",
      "",
      blastCooldownLeft(player) > 0
        ? `§7Shockwave: §crecharging §f${formatCooldown(blastCooldownLeft(player))}`
        : "§7Shockwave: §bready",
    ];

    const form = new ActionFormData()
      .title("§l§b[ STATUS ]")
      .body(buildBody(lines))
      .button("§lClose");
    await form.show(player);
  } catch (e) {
    console.warn(`Status error: ${e}`);
  }
}

world.afterEvents.itemUse.subscribe((event) => {
  if (event.itemStack.typeId === "minecraft:clock") {
    openStatus(event.source);
  }
});

// =====================================================
//  FIRST JOIN: THE SYSTEM AWAKENS
// =====================================================
function bindSystem(player) {
  player.setDynamicProperty(KEY_STARTED, true);
  player.setDynamicProperty(KEY_LEVEL, 1);
  player.setDynamicProperty(KEY_XP, 0);
  setPoints(player, XP_CONFIG.startingPoints);
  try {
    player.runCommand("give @s clock 1");
  } catch (e) {
    console.warn(`Give clock error: ${e}`);
  }
  try {
    player.runCommand("give @s isekai:system_orb 1");
  } catch (e) {
    console.warn(`Give orb error: ${e}`);
  }
  enqueue(player, {
    title: "§l§5[ STARTING BONUS ]",
    lines: [
      "§fSkill acquired: §5Return By Death",
      "",
      "§7When you die, time rewinds to the checkpoint.",
      "§7Only you remember.",
      "§8The System cannot be refused.",
    ],
    accept: "Understood",
    sound: "random.levelup",
  });
  enqueue(player, {
    title: "§l§b[ SYSTEM ]",
    lines: [
      "§fWelcome.",
      "",
      "§7Use the §bSystem Orb§7 to open your System Screen.",
      "§7Tap the §bSTR / AGI / INT§7 buttons on the screen to spend stat points.",
      "§7A §eClock§7 opens the simple Status Window.",
      "§7Defeat monsters to gain XP and level up.",
    ],
    accept: "Understood",
  });
}

function startWelcome(player) {
  enqueue(player, {
    decision: true,
    title: "§l§b[ NOTIFICATION ]",
    lines: ["§fA System has been bound to you.", "", "§bDo you accept?"],
    accept: "Accept",
    decline: "Decline",
    onAccept: (p) => bindSystem(p),
    onDecline: (p) => {
      // Refusing the System is fatal. Return By Death takes over, then the System binds anyway.
      if (!triggerRBD(p, { cause: "refusal", onDone: (p2) => bindSystem(p2) })) bindSystem(p);
    },
  });
}

world.afterEvents.playerSpawn.subscribe((event) => {
  if (!event.initialSpawn) return;
  const player = event.player;
  if (player.getDynamicProperty(KEY_STARTED)) return;
  system.runTimeout(() => {
    try {
      startWelcome(player);
    } catch (e) {
      console.warn(`Welcome error: ${e}`);
    }
  }, 60);
});

// =====================================================
//  KILL A MOB, GAIN XP
// =====================================================
world.afterEvents.entityDie.subscribe((event) => {
  try {
    const killer = event.damageSource.damagingEntity;
    if (!killer || killer.typeId !== "minecraft:player") return;
    const dead = event.deadEntity;
    if (dead.typeId === "minecraft:player") return;

    addXp(killer, xpForMob(dead.typeId));
  } catch (e) {
    console.warn(`Kill XP error: ${e}`);
  }
});

// =====================================================
//  TEST COMMANDS (need cheats on; type in chat)
//    /scriptevent sys:reset  -> wipe your System and replay the welcome
//    /scriptevent sys:test   -> show a sample level-up popup
// =====================================================
system.afterEvents.scriptEventReceive.subscribe((event) => {
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;

  if (event.id === "sys:reset") {
    player.setDynamicProperty(KEY_STARTED, undefined);
    player.setDynamicProperty(KEY_LEVEL, undefined);
    player.setDynamicProperty(KEY_XP, undefined);
    clearStats(player);
    clearSystemXp(player);
    clearBlastCooldown(player);
    player.setDynamicProperty("rbd_uses", 0);
    startWelcome(player);
  } else if (event.id === "sys:test") {
    enqueue(player, {
      title: "§l§b[ LEVEL UP ]",
      lines: ["§fYou have leveled up.", "", "§eLevel 1  §f->  §eLevel 2"],
      accept: "Confirm",
      sound: "random.levelup",
    });
  }
});
