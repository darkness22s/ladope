# Ladobe Launcher: Design Spec

## Goal
Start Minecraft 1.21.11 on Fabric Loader 0.20.1 with the user's own pack, a Modrinth mod store, always-saved settings and playtime tracking.

## Architecture
An Electron desktop app: a TypeScript main process (download, install, launch, settings) and a TypeScript UI. A launcher must start Java and write files, so a local web app would still need a background server.

## Installing Minecraft and Fabric (official sources only)
1. Read `piston-meta.mojang.com/mc/game/version_manifest_v2.json` and fetch the 1.21.11 version JSON.
2. Download the client jar, libraries and assets from the Mojang URLs in it. Check every file by SHA-1.
3. Java 21 comes from Mojang's Java runtime manifest. A custom path is optional.
4. The Fabric profile comes from `meta.fabricmc.net/v2/versions/loader/1.21.11/0.20.1/profile/json`, its libraries from `maven.fabricmc.net`.
5. All of this goes into a cache at `%APPDATA%\Ladobe\`, never into the repo.
6. Login uses a Microsoft account (MSAL, Xbox Live, Minecraft services). No offline play for accounts that do not own the game.

## Default pack
A capture script reads the SK Launcher instance once and writes a Modrinth pack (`.mrpack` layout) into the repo:
- `mods/*.jar` and `*.jar.disabled`: looked up on Modrinth by SHA-1 (`POST /v2/version_files`). A match is listed in `modrinth.index.json` by URL and hash, so no jar is stored. Disabled mods keep `enabled: false`. A file with no match is flagged. It ships only if the user made it, its licence allows it, or it is listed in `pack/mods-licenses.md` with its licence and marked as needing the owner's permission.
  - Note: the owner allows these flagged mods in the bundle: armorhud, creamykeys, maseffects-1.0.0, NameSkinChanger-v2, xaerominimap, xaeroworldmap, waveycapes, notenoughanimations, skinlayers3d, inventoryhud, sodium.
- `resourcepacks/*.zip`: the same lookup. Packs the user made go in `overrides/resourcepacks/`.
- `config/` and `options.txt`: the user's own settings, in `overrides/`.
- Never copied: `versions/`, `libraries/`, `assets/`, bundled Java, logs, saves, account or token files.

On first run this pack becomes the "Default" instance.

## Mod store (Modrinth API v2)
- Search: `GET /v2/search` with facets `project_type:mod`, `categories:fabric`, `versions:1.21.11`.
- Version: `GET /v2/project/{id}/version` filtered to `fabric` and `1.21.11`. Take the newest release, or the newest beta with a warning.
- Dependencies: `required` are installed automatically with the same filters. `optional` are offered. `incompatible` blocks the install with a message. Mods already present are skipped, matched by project ID or hash.
- Download: the primary file goes to `instances/<id>/mods/`, is checked by SHA-512, and is written to a temp file, then renamed. It is recorded in the instance file.

## Settings and playtime
- Global settings (RAM, Java path, theme, last instance): `%APPDATA%\Ladobe\settings.json`. Instance settings: `instances/<id>/instance.json`.
- Every change is saved at once (temp file, then rename). No Save button.
- Playtime: a timer runs from Java process start to exit. Every 60 seconds it adds the elapsed time to `playtimeSeconds` and `lastPlayed`, so a crash loses at most a minute. Shown per instance and in total.

## GitHub repository
- Name `ladobe-launcher`, private at first.
- Contents: source, `pack/` (index and overrides), capture script, README, licence, CI that builds the Windows installer.
- `.gitignore`: jars, Java runtimes, Mojang files, `instances/`, tokens.

## Risks
- Mojang terms: Mojang must approve a new third-party app before it can use Minecraft login. Until then, login fails. Mojang files are never redistributed.
- Licences: others' mods and packs may forbid redistribution, so the pack links to Modrinth instead of shipping them, except the owner-permitted mods in the Default pack section.
- Unclear mods: herobot and vexbot may be bot or cheat tools that break server rules. Cosmetica uses a third-party service. All three need review.
- Modrinth limit: 300 requests per minute per IP. Use batch endpoints, cache searches, back off on HTTP 429, send a unique User-Agent.
- Unsigned installers may trip antivirus. Code signing costs money.
