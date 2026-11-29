# ISEKAI SYSTEM

<p align="center">
  <img src="assets/concept/1795943367223.png" alt="Isekai System — Minecraft Bedrock RPG" width="100%" />
</p>

<p align="center">
  <strong>A Minecraft Bedrock RPG add-on built around the feeling of being summoned into another world.</strong>
  <br />
  Progression. System interfaces. Cinematic abilities. Return By Death.
</p>

<p align="center">
  <img alt="Minecraft Bedrock" src="https://img.shields.io/badge/Minecraft_Bedrock-1.26.x-42A047?style=for-the-badge&logo=minecraft&logoColor=white" />
  <img alt="Latest version" src="https://img.shields.io/badge/Latest_version-1.9.0-6C63FF?style=for-the-badge" />
  <img alt="Language" src="https://img.shields.io/badge/Language-JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=222" />
  <img alt="Repository" src="https://img.shields.io/badge/Repository-Private-555?style=for-the-badge&logo=github" />
</p>

---

## THE CONCEPT

ISEKAI SYSTEM brings an RPG-style system into Minecraft Bedrock. It combines an in-game system interface with progression mechanics, visual abilities, and a Return By Death sequence.

The project is developed as paired Behavior Pack and Resource Pack modules.

## CURRENT BUILD

| Detail | Value |
|---|---|
| Latest accepted version | **1.9.0 (Step 2c)** |
| Development step | Step 2 |
| Target platform | Minecraft Bedrock Edition 1.26.x |
| Script API | @minecraft/server 2.10.0 |
| UI API | @minecraft/server-ui 2.2.0 |
| Pack structure | Behavior Pack + Resource Pack |

## SYSTEMS IN THE CURRENT SOURCE

- **System interface:** in-world system screens and the system orb.
- **Progression:** stats, points, XP and level-related logic.
- **Blessing and guardian mechanics:** supporting scripts and visual effects.
- **Cinematic abilities:** camera sequences, shockwave and ground-wave visuals.
- **Return By Death:** checkpoint saving, rewind flow, shadow hands, rewind clock, void entity, blood-drip effect, breathing/panic/rewind audio and post-rewind states.
- **Developer test events:** script events for testing and resetting systems.

See the [changelog](CHANGELOG.md) and [command reference](docs/COMMANDS.md) for details.

## GET THE ADD-ON

1. Open the [releases folder](releases/).
2. Download the .mcaddon file for the version you want.
3. Open it with Minecraft Bedrock to import it.
4. Create a test world.
5. Enable both the Isekai System Behavior Pack and Resource Pack.

For source builds, follow [BUILD.md](BUILD.md).

## REQUIREMENTS

- Minecraft Bedrock Edition 1.26.x
- @minecraft/server 2.10.0
- @minecraft/server-ui 2.2.0

## VERSION HISTORY

| Version | Development step | Snapshot |
|---|---|---|
| [v1.9.0](https://github.com/RSWaqar/isekai-system-bedrock/releases/tag/v1.9.0) | Step 2c | RBD void visuals, blood-drip particle and expanded audio |\n| [v1.8.1](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.8.1) | Step 2 | Return By Death foundations |
| [v1.7](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.7) | Step 1.7 | Cinematic wave additions |
| [v1.5](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.5) | Step 1.5 | Guardian and blast additions |
| [v1.3](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.3) | Step 1.3 | Stats and system UI additions |
| [v1.2](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.2) | Step 1.2 | First accepted source snapshot |

See [CHANGELOG.md](CHANGELOG.md) for file-level changes.

## REPOSITORY MAP

```text
.
├── src/
│   ├── IsekaiSystem_BP/       # Behavior Pack source
│   └── IsekaiSystem_RP/       # Resource Pack source
├── releases/                  # Original .mcaddon archives
├── assets/
│   ├── audio/                 # Source audio assets
│   └── concept/               # Concept references
├── docs/                      # Project documentation
├── .github/                   # Issue templates and automation
├── BUILD.md
├── CHANGELOG.md
└── README.md
```

## FIXED PACK UUIDS

These identifiers are intentionally fixed. Do not regenerate them when updating the packs.

| Component | UUID |
|---|---|
| Behavior Pack header | 1d299336-bb9c-4dc8-be3f-fe0222686556 |
| Behavior Pack data module | 9f95b1a0-333b-4d15-be01-d42f21ee6296 |
| Behavior Pack script module | 047a4eb1-daaa-4341-899f-742b7f5664ff |
| Resource Pack header | b4841a2e-2066-4f8c-bc95-cd372d678c96 |
| Resource Pack module | 5c0565f9-f18c-4ade-8cb0-32991a1ca9cd |

## DOCUMENTATION

- [Installation guide](docs/INSTALLATION.md)
- [Feature notes](docs/FEATURES.md)
- [Script event reference](docs/COMMANDS.md)
- [Development roadmap](docs/ROADMAP.md)
- [Build instructions](BUILD.md)
- [Changelog](CHANGELOG.md)
- [Contributing guide](CONTRIBUTING.md)

## DEVELOPMENT STATUS

This is an evolving personal project. The repository preserves accepted version snapshots and their history. Test new releases in a separate Bedrock world before treating them as stable.

---

<p align="center">
  Created and maintained by <a href="https://github.com/RSWaqar">RSWaqar</a><br />
  <sub>ISEKAI SYSTEM · MINECRAFT BEDROCK PROJECT</sub>
</p>
