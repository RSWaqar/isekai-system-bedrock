# Script event reference

Run these events in Minecraft Bedrock chat using this format:

```mcfunction
/scriptevent sys:test
```

The following event IDs are documented in the project README and current source.

| Event ID | Purpose |
|---|---|
| sys:test | Trigger the system test event |
| sys:reset | Reset the system state |
| sys:orb | Test or interact with the system orb |
| sys:points | Inspect or test points |
| sys:blessing | Test blessing behavior |
| sys:blast | Trigger the blast effect |
| sys:blastreset | Reset blast-related state |
| sys:lead | Test lead-related behavior |
| sys:cam | Test camera behavior |
| sys:rbd | Trigger Return By Death |
| sys:rbdsave | Save the current checkpoint |
| sys:rbdreset | Reset Return By Death use count |
| sys:rbdinfo | Display Return By Death status |
| sys:rbdsound | Test Return By Death sound |
| sys:rbdbleed | Test the bleed effect |
| sys:rbdflash | Test the flash effect |
| sys:rbdroomclean | Test Return By Death room cleanup |

## Important

- Run commands in a test world.
- Some events are developer tests and may have unexpected effects.
- Return By Death checkpoint saving and restoration can change a large area.
- The exact behavior of an event may change between versions.
