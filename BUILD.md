# Build instructions

1. Place the `IsekaiSystem_BP` and `IsekaiSystem_RP` folders together at the top level of one ZIP archive.
2. The ZIP must contain those two folders directly, not an extra enclosing directory.
3. Rename the `.zip` file to `.mcaddon`.
4. Import the `.mcaddon` into Minecraft Bedrock.

For audio conversion, create an audio-only OGG file with:

```bash
ffmpeg -i input-file -vn -map 0:a:0 -map_metadata -1 output.ogg
```

Keep source audio in `assets/audio/`. Do not put source audio inside `src/`.
