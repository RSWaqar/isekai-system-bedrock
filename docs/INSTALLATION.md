# Installation

## Latest accepted package\n\nUse `releases/IsekaiSystem_Step2c.mcaddon` for v1.9.0 (Step 2c). Keep the Behavior Pack and Resource Pack from the same release; do not mix pack versions.\n\n## Import the packaged add-on

1. Download the original .mcaddon archive from the releases directory.
2. Open the file with Minecraft Bedrock.
3. Wait for the import confirmation.
4. Create a new test world.
5. Open the world settings and activate the Isekai System Behavior Pack and Resource Pack.
6. Check that both packs appear in the active list.
7. Enter the world and test the system in a safe area.

## Recommended test setup

- Use a new world or a copy of an existing world.
- Keep a backup before testing Return By Death checkpoint restoration.
- Avoid testing experimental behavior in a world you care about.
- Check that both packs use the same release version.

## Requirements

- Minecraft Bedrock Edition 1.26.60 or later
- @minecraft/server 2.10.0
- @minecraft/server-ui 2.2.0

## Troubleshooting

**The add-on does not import.** Re-download the archive and check that the file ends in .mcaddon.

**The system does not appear in-game.** Confirm that both packs are active. Check the Content Log for script or resource errors.

**Visuals or sounds are missing.** Confirm that the matching Resource Pack is active and that the world has loaded it.

**A test event does nothing.** Run it from the in-game chat with the /scriptevent command and check the exact event ID in the command reference.
