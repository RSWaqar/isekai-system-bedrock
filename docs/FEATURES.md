# Feature notes

This page describes systems visible in the accepted v1.9.0 source snapshot. It is a source-oriented overview, not a promise that every mechanic is fully balanced or bug-free.

## System interface

The Behavior Pack includes the system screen logic and system orb interactions. The Resource Pack supplies the corresponding entities, models, textures and animations.

## Progression

The source contains stat handling, point management and XP/level-related logic. The exact balance and progression flow may change as development continues.

## Guardian and visual abilities

The source includes guardian logic, a shockwave effect, a ground-wave effect, and cinematic camera handling. Some visual entities are used as presentation elements rather than ordinary gameplay entities.

## Return By Death

The v1.8.1 source introduced the Return By Death sequence. The accepted v1.9.0 Step 2c snapshot expands its presentation with a void entity and chamber visuals, a blood-drip particle, and additional breathing, panic, sting, void and rewind audio. Its implementation includes:

- Checkpoint snapshots of a region around the player.
- A rewind sequence that restores the saved region.
- Shadow-hand and clock visual entities.
- A panic state after the rewind.
- Script events to trigger, save, reset and inspect the system.

Checkpoint restoration can affect blocks, entities and player state within the configured region. Test this only in a backed-up world.

The accepted v1.9.0 pack manifests target Minecraft Bedrock 1.26.60 or later and depend on `@minecraft/server` 2.10.0 and `@minecraft/server-ui` 2.2.0. Fixed pack UUIDs remain unchanged.\n\n## Source locations

- Behavior logic: src/IsekaiSystem_BP/scripts/
- Behavior entities: src/IsekaiSystem_BP/entities/
- Resource animations: src/IsekaiSystem_RP/animations/
- Resource entity definitions: src/IsekaiSystem_RP/entity/
- Models: src/IsekaiSystem_RP/models/
- Textures: src/IsekaiSystem_RP/textures/
- Sounds: src/IsekaiSystem_RP/sounds/
