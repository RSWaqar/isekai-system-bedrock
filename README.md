# ISEKAI SYSTEM

<p align="center"><a href="https://rswaqar.github.io/isekai-system-bedrock/"><img src="assets/cinematic/isekai-cinematic-scroll.webp" alt="Isekai System — cinematic Minecraft Bedrock RPG concept" width="100%"></a></p>

<p align="center"><strong>A different world. A different set of rules.</strong><br>Progression · System interfaces · Cinematic abilities · Return By Death</p>

<p align="center"><a href="https://rswaqar.github.io/isekai-system-bedrock/">✦ OPEN THE EXPERIENCE</a>　·　<a href="https://github.com/RSWaqar/isekai-system-bedrock/releases/tag/v1.9.0">DOWNLOAD v1.9.0</a>　·　<a href="docs/INSTALLATION.md">INSTALLATION</a></p>

<p align="center"><img alt="Minecraft Bedrock" src="https://img.shields.io/badge/Minecraft_Bedrock-1.26.x-42A047?style=for-the-badge&logo=minecraft&logoColor=white"> <img alt="Latest version" src="https://img.shields.io/badge/Latest_version-1.9.0-8B5DE5?style=for-the-badge"> <img alt="Language" src="https://img.shields.io/badge/Language-JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=222"></p>

---

## THE PREMISE\n\nExplore the [cinematic project experience](https://rswaqar.github.io/isekai-system-bedrock/) for the illustrated descent, project overview and release links.

ISEKAI SYSTEM brings an RPG-style system into Minecraft Bedrock. It combines an in-game system interface with progression mechanics, visual abilities, and a Return By Death sequence.

**The project is developed as paired Behavior Pack and Resource Pack modules.**

## CURRENT BUILD

| Detail | Value |
|---|---|
| Latest accepted version | **1.9.0 (Step 2c)** |
| Target platform | Minecraft Bedrock Edition 1.26.x |
| Script API | `@minecraft/server 2.10.0` |
| UI API | `@minecraft/server-ui 2.2.0` |
| Pack structure | Behavior Pack + Resource Pack |

## SYSTEM MODULES

- **System interface** — in-world system screens and the system orb.
- **Progression** — stats, points, XP and level-related logic.
- **Blessing and guardian mechanics** — supporting scripts and visual effects.
- **Cinematic abilities** — camera sequences, shockwave and ground-wave visuals.
- **Return By Death** — checkpoint saving, rewind flow, shadow hands, rewind clock, void entity, blood-drip effect, breathing/panic/rewind audio and post-rewind states.
- **Developer test events** — script events for testing and resetting systems.

## GET THE ADD-ON

1. Open the [v1.9.0 release](https://github.com/RSWaqar/isekai-system-bedrock/releases/tag/v1.9.0).
2. Download the `.mcaddon` asset.
3. Open it with Minecraft Bedrock to import it.
4. Create a test world and enable both the Isekai System Behavior Pack and Resource Pack.

For source builds, follow [BUILD.md](BUILD.md).

## DOCUMENTATION

| Guide | What it covers |
|---|---|
| [Installation](docs/INSTALLATION.md) | Importing and enabling the packs |
| [Feature overview](docs/FEATURES.md) | Current documented systems |
| [Command reference](docs/COMMANDS.md) | Script events and test commands |
| [Roadmap](docs/ROADMAP.md) | Development direction |
| [Build instructions](BUILD.md) | Source build notes |
| [Changelog](CHANGELOG.md) | Version history |

## VERSION HISTORY

| Version | Development step | Snapshot |
|---|---|---|
| [v1.9.0](https://github.com/RSWaqar/isekai-system-bedrock/releases/tag/v1.9.0) | Step 2c | RBD void visuals, blood-drip particle and expanded audio |
| [v1.8.1](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.8.1) | Step 2 | Return By Death foundations |
| [v1.7](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.7) | Step 1.7 | Cinematic wave additions |
| [v1.5](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.5) | Step 1.5 | Guardian and blast additions |
| [v1.3](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.3) | Step 1.3 | Stats and system UI additions |
| [v1.2](https://github.com/RSWaqar/isekai-system-bedrock/tree/v1.2) | Step 1.2 | First accepted source snapshot |

## REPOSITORY MAP

```text
.
├── src/             # Behavior Pack and Resource Pack source
├── releases/        # .mcaddon archives
├── assets/          # Audio and concept references
├── docs/            # Project documentation
├── .github/         # Issue templates and automation
├── BUILD.md
├── CHANGELOG.md
└── README.md
```

## DEVELOPMENT STATUS

This is an evolving personal project. The repository preserves accepted version snapshots and their history. Test new releases in a separate Bedrock world before treating them as stable.

---

<p align="center">Created and maintained by <a href="https://github.com/RSWaqar">RSWaqar</a><br><sub>ISEKAI SYSTEM · MINECRAFT BEDROCK PROJECT</sub></p>
