import { system, EasingType } from "@minecraft/server";

// =====================================================
//  CINEMATIC CAMERA: plays when the shockwave fires
//   1. swoops to a low over-the-shoulder shot (you, the screen and the wave)
//   2. glides up and around to a high angle looking down at the rolling ground
//   3. eases back into your first-person view
//  Assumes you play in FIRST PERSON (the screen buttons need the crosshair).
//  Turn it on/off live:  /scriptevent sys:cam off   /scriptevent sys:cam on
// =====================================================
export const CAM_CONFIG = {
  enabled: true,
  flash: true,          // quick cyan flash when the wave bursts
  shotA: { back: 3.4, side: 1.6, height: 0.9, easeSeconds: 0.5 },   // low shoulder shot
  shotB: { back: 2.8, side: -2.0, height: 3.6, easeSeconds: 1.3 },  // high orbiting shot
  shotBStartTick: 9,    // when the second move begins
  returnStartTick: 34,  // when the way back begins
  returnSeconds: 0.55,
  wallPadding: 0.4,     // camera stays this far from walls
};

let enabled = CAM_CONFIG.enabled;
export function setCameraEnabled(on) {
  enabled = on;
}
export function cameraEnabled() {
  return enabled;
}

const running = new Map(); // player id -> token of the current cinematic

const ease = (seconds, type) => ({ easeTime: seconds, easeType: type ?? EasingType?.InOutSine });

export function horizontalFacing(player) {
  const d = player.getViewDirection();
  let fx = d.x;
  let fz = d.z;
  let len = Math.hypot(fx, fz);
  if (len < 0.001) {
    const yaw = (player.getRotation().y * Math.PI) / 180;
    fx = -Math.sin(yaw);
    fz = Math.cos(yaw);
    len = 1;
  }
  return { x: fx / len, z: fz / len };
}

// Pull a camera point toward the player if a wall is in the way
export function clearPoint(player, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.01) return to;
  const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
  try {
    const hit = player.dimension.getBlockFromRay(from, dir, { maxDistance: dist });
    if (hit) {
      const f = hit.faceLocation;
      const d = Math.hypot(f.x - from.x, f.y - from.y, f.z - from.z);
      const use = Math.max(0.5, d - CAM_CONFIG.wallPadding);
      return { x: from.x + dir.x * use, y: from.y + dir.y * use, z: from.z + dir.z * use };
    }
  } catch (e) {
    // raycast not available: use the planned point
  }
  return to;
}

function finish(player) {
  try {
    player.camera.clear();
  } catch (e) {
    // player gone
  }
  running.delete(player.id);
}

export function playBlastCamera(player) {
  if (!enabled) return;
  const token = system.currentTick + Math.random();
  running.set(player.id, token);
  const live = () => running.get(player.id) === token;

  try {
    const head = player.getHeadLocation();
    const feet = player.location;
    const f = horizontalFacing(player);
    const r = { x: -f.z, z: f.x }; // your right

    const A = CAM_CONFIG.shotA;
    const B = CAM_CONFIG.shotB;
    const posA = clearPoint(player, head, {
      x: feet.x - f.x * A.back + r.x * A.side,
      y: feet.y + A.height,
      z: feet.z - f.z * A.back + r.z * A.side,
    });
    const lookA = { x: feet.x + f.x * 1.1, y: feet.y + 1.25, z: feet.z + f.z * 1.1 };
    const posB = clearPoint(player, head, {
      x: feet.x - f.x * B.back + r.x * B.side,
      y: feet.y + B.height,
      z: feet.z - f.z * B.back + r.z * B.side,
    });
    const lookB = { x: feet.x + f.x * 0.6, y: feet.y + 0.3, z: feet.z + f.z * 0.6 };

    // 1. swoop to the low shoulder shot
    player.camera.setCamera("minecraft:free", {
      location: posA,
      facingLocation: lookA,
      easeOptions: ease(A.easeSeconds, EasingType?.OutCubic),
    });

    if (CAM_CONFIG.flash) {
      try {
        player.camera.fade({
          fadeColor: { red: 0.7, green: 0.95, blue: 1 },
          fadeTime: { fadeInTime: 0.06, holdTime: 0.02, fadeOutTime: 0.4 },
        });
      } catch (e) {
        // fade not available
      }
    }

    // 2. glide up and around
    system.runTimeout(() => {
      if (!live()) return;
      try {
        player.camera.setCamera("minecraft:free", {
          location: posB,
          facingLocation: lookB,
          easeOptions: ease(B.easeSeconds, EasingType?.InOutSine),
        });
      } catch (e) {
        finish(player);
      }
    }, CAM_CONFIG.shotBStartTick);

    // 3. back to first person
    system.runTimeout(() => {
      if (!live()) return;
      try {
        player.camera.setCamera("minecraft:free", {
          location: player.getHeadLocation(),
          rotation: player.getRotation(),
          easeOptions: ease(CAM_CONFIG.returnSeconds, EasingType?.InOutSine),
        });
      } catch (e) {
        finish(player);
      }
    }, CAM_CONFIG.returnStartTick);

    system.runTimeout(() => {
      if (live()) finish(player);
    }, CAM_CONFIG.returnStartTick + Math.ceil(CAM_CONFIG.returnSeconds * 20) + 2);
  } catch (e) {
    console.warn(`Camera error: ${e}`);
    finish(player);
  }
}

// Safety: never leave the camera stuck
export function releaseCamera(playerId, player) {
  running.delete(playerId);
  try {
    if (player) player.camera.clear();
  } catch (e) {
    // ignore
  }
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  if (event.id === "sys:cam") {
    const m = (event.message ?? "").trim().toLowerCase();
    if (m === "off") enabled = false;
    else if (m === "on") enabled = true;
    else enabled = !enabled;
    if (!enabled) releaseCamera(player.id, player);
    player.onScreenDisplay.setActionBar(`§bCinematic camera: §f${enabled ? "on" : "off"}`);
  }
});
