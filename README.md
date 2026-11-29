# Isekai System

A Minecraft Bedrock "being isekai'd" RPG System with Return By Death mechanics.

## Requirements
- Minecraft Bedrock Edition 1.26.x
- `@minecraft/server` 2.10.0
- `@minecraft/server-ui` 2.2.0

## Installation
1. Send the `.mcaddon` release file to your phone.
2. Open the file with Minecraft to import the add-on.
3. Create a fresh world and enable the Behavior Pack and Resource Pack.

## Fixed pack UUIDs

| Pack component | UUID |
|---|---|
| Behavior Pack header | `1d299336-bb9c-4dc8-be3f-fe0222686556` |
| Behavior Pack data module | `9f95b1a0-333b-4d15-be01-d42f21ee6296` |
| Behavior Pack script module | `047a4eb1-daaa-4341-899f-742b7f5664ff` |
| Resource Pack header | `b4841a2e-2066-4f8c-bc95-cd372d678c96` |
| Resource Pack module | `5c0565f9-f18c-4ade-8cb0-32991a1ca9cd` |

## Test commands

Run these with `/scriptevent`:

- `sys:test`
- `sys:reset`
- `sys:orb`
- `sys:points`
- `sys:blessing`
- `sys:blast`
- `sys:blastreset`
- `sys:lead`
- `sys:cam`
- `sys:rbd`
- `sys:rbdsave`
- `sys:rbdreset`
- `sys:rbdinfo`
- `sys:rbdsound`
- `sys:rbdbleed`
- `sys:rbdflash`
- `sys:rbdroomclean`

Example: `/scriptevent sys:test`

## Roadmap
- Continue expanding the Isekai System gameplay loop.
- Extend Return By Death features and related effects.
- Improve system interactions, progression, and presentation.
- Validate each release in a fresh Bedrock world.

## Repository layout
- `src/`: latest accepted Behavior Pack and Resource Pack source.
- `releases/`: original `.mcaddon` files, unchanged.
- `assets/audio/`: source audio files.
- `assets/concept/`: concept images.
- `CHANGELOG.md`: release-by-release changes.
