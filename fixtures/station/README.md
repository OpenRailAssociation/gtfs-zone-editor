# Station fixture

A hand-written minimal feed for the station views (Map, Layers, Graph).
`tests/station-rows.test.ts` reads it, `tests/round-trip.test.ts` imports and
exports it, and it can be loaded by hand and looked at.

```bash
./fixtures/station/build.sh   # writes fixtures/station/dist/station.zip
```

`dist/` is gitignored; the `.txt` sources are the checked-in artifact.

| Stop   | What it exercises                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `deep` | A station on four levels (one with a fractional `level_index`): entrances, generic nodes, platforms, two boarding areas on one of them, and pathways of several modes, some between the same two nodes |
| `flat` | A station with two platforms and no levels or pathways                                                                                                                                                 |
| `halt` | A stop outside any station                                                                                                                                                                             |
