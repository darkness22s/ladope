# Ladope

Ladope is a Minecraft 1.21.11 launcher for Windows, with Fabric Loader 0.20.1. It is an Electron app:
a TypeScript main process (download, install, launch, settings) and a TypeScript UI.

See [DESIGN.md](DESIGN.md) for the full design.

## What it does

- Lists instances. Each instance is its own game folder with its own mods. Playtime is shown per instance and in total.
- Plays an instance. Mojang's client, libraries, assets and Java 21 are downloaded and checked by SHA-1 into a cache outside this repo.
- Keeps settings (memory, Java path, theme, player name). Every change is saved at once. There is no Save button.
- Ships a **Default** instance built from the owner's pack (see below).

Sign-in is offline for testing. Microsoft sign-in is planned.

## Build and test

Requirements: Node.js 20 and Windows (the installer is Windows-only).

```sh
npm install
npm run build   # typecheck, build the UI and the Electron main process
npm test        # unit tests, including the default-pack capture tests
npm start       # build and run the app
npm run dist    # build the NSIS installer into dist/
```

CI (`.github/workflows/ci.yml`) runs build and test on every pull request. `build-windows.yml` builds
the installer and attaches it to a GitHub release when a `v*` tag is pushed.

## The default pack

`pack/` holds the Default instance's contents. No jar is stored in the repo.

- `pack/default-pack.json` is what the app reads today (`electron/pack.ts`). It lists each mod and resource
  pack with its Modrinth project, version, URL and hashes. Disabled mods keep `enabled: false`.
- `pack/overrides/` holds `config/`, `options.txt`, and any user-made files.
- `pack/mods-licenses.md` records each mod's licence and which files the owner has cleared for the bundle.
- `pack/modrinth.index.json` (Modrinth `.mrpack` layout) is written by the capture script below. The app does
  not read it yet; moving `electron/pack.ts` over to it is still to do.

Note: the release build currently also downloads the pack's jars from the `bundled-pack-v1` GitHub release
into the installer (`scripts/fetch-default-pack.mjs`). DESIGN.md asks for links to Modrinth instead, so that
others' mods are not redistributed.

The `.mrpack` index is written once, from the owner's SK Launcher instance, by:

```sh
node scripts/capture-default-pack.mjs --source "<SK Launcher game folder>" --out pack --allow <list.json>
```

`--allow` is a JSON list of file names that may be copied into `overrides/` even though Modrinth does not
know them. Without `--force`, the script stops if `modrinth.index.json` or `overrides/` already exists, so it
never deletes the committed overrides; with `--force` it replaces both.

Never copied: `versions/`, `libraries/`, `assets/`, bundled Java, logs, saves, and account or token files.

## Repository layout

| Path | Contents |
|---|---|
| `electron/` | Main process: install, launch, instances, playtime, settings, the default pack |
| `src/`, `index.html` | The UI (plain TypeScript and CSS, no framework) |
| `pack/` | The Default instance: index, overrides, licence table |
| `scripts/` | `capture-default-pack.mjs` (one-off capture), `fetch-default-pack.mjs` (build step) and their tests |
| `assets/` | Icons |

## Licence

All rights reserved. See [LICENSE](LICENSE). The mods and resource packs in the Default pack keep their own
licences; see `pack/mods-licenses.md`.
