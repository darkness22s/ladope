# Default pack: mod licences

The mods and resource packs in the Default pack come from the owner's SK Launcher instance. The installer ships the files as they are in that instance. The mod authors keep their own licences. Nothing in this repo changes those licences, and each mod's or pack's own licence and terms still apply.

The table is a technical summary: the licence on each mod's Modrinth project (`license` field), checked 2026-12-11. Where Modrinth links a licence text, that text was read. This is not legal advice. Entries marked **flag** need a decision before shipping. Mods marked **Owner permission needed** are in the pack by the owner's decision in DESIGN.md.

The files are fetched at build time by `scripts/fetch-default-pack.mjs` from the GitHub release `bundled-pack-v1`. Each zip is checked by SHA-256 before use. Entries in `default-pack.json` flagged `needsReview` are bundled and installed on first launch. They still need review for licence.

Resource packs (`kind: resourcepack`) are not in this table. Their authors keep their own licences.

| File | Mod | State | Modrinth licence | Redistribution | Notes |
|---|---|---|---|---|---|
| appleskin-fabric-mc1.21.11-3.0.8.jar | AppleSkin | on | Unlicense | Yes |  |
| armorhud-8.1.1.3-1.21.11-fabric.jar.disabled | Armor Durability HUD | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** Disabled. ARR per Modrinth. |
| bettershieldsounds-1.9.2+mc1.21.11.jar | BetterShields | on | MPL-2.0 | Yes |  |
| ClientSideCrystals-1.21.11.jar | ClientSideCrystals (no Modrinth project) | on | none on Modrinth | UNKNOWN (flag) | No Modrinth match, so no source and no licence. Bundled and installed on first launch; still needs review (`needsReview`). |
| cloth-config-21.11.153-fabric.jar | Cloth Config API | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |
| combat-hitbox-1.0.10.jar | Combat Hitboxes | on | Apache-2.0 | Yes |  |
| cosmetica-fabric-2.0.1-1.21.11.jar | Cosmetica | on | Apache-2.0 | Yes | Apache-2.0, but on the DESIGN.md review list (third-party service). Bundled and installed on first launch; still needs review (`needsReview`). |
| CreamyKeys-1.21.X-26.X.jar | CreamyKeys | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** ARR per Modrinth. |
| crosshairindicator-1.0.3.jar | Crosshair Indicator | on | CC0-1.0 | Yes |  |
| fabric-api-0.141.4+1.21.11.jar | Fabric API | on | Apache-2.0 | Yes |  |
| fabric-language-kotlin-1.13.12+kotlin.2.4.0.jar | Fabric Language Kotlin | on | Apache-2.0 | Yes |  |
| Gamma-Utils-2.5.10+mc1.21.11.jar | Gamma Utils (Fullbright) | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |
| herobot-1.21.11-1.4.3+v260315.jar | HeroBot | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Licence page 404s; ARR per Modrinth. On the DESIGN.md review list. Bundled and installed on first launch; still needs review (`needsReview`). |
| herosanchoroptimizer-1.1.4.jar | Hero's Anchor Optimizer | on | MIT | Yes |  |
| inventoryhud.fabric.1.21.11-3.4.29.jar | InventoryHUD+ | on | LicenseRef-All-Rights-Reserved | Conditional: author allows inclusion in modpacks, but says hosting is only on CurseForge and Modrinth | **Owner permission needed.** Author licence page (dmitrylovin.com/LICENSE-INVHUD) allows inclusion in modpacks. |
| Marlow Crystal Optimizer.jar | Marlow's Crystal Optimizer | on | MIT | Yes |  |
| maseffects-1.0.0.jar | Mas Effect Updated | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** ARR per Modrinth. |
| modmenu-17.0.0.jar | Mod Menu | on | MIT | Yes |  |
| MouseTweaks-fabric-mc1.21.11-2.30.jar | Mouse Tweaks | on | BSD-3-Clause | Yes |  |
| multi-key-bindings-1.3.4+1.21.11.jar | Multi Key Bindings | on | GPL-3.0-only | Yes, copyleft (source must be offered) |  |
| NameSkinChanger-v2.jar | Player Changer (Name & Skin) | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** ARR per Modrinth. |
| nocrystalbreak-1.1.3.jar | Safe Crystals | on | MIT | Yes |  |
| notenoughanimations-fabric-1.12.3-mc1.21.11.jar | Not Enough Animations | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/NotEnoughAnimations/LICENSE): use, modify and compile only. |
| placeholder-api-2.8.2+1.21.10.jar | Text Placeholder API | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |
| potioncounter-1.10.0+mc1.21.11.jar | PotionCounter | on | MIT | Yes |  |
| ShieldFixes-2.0.2-1.21.11.jar | Shield Fixes | on | MIT | Yes |  |
| ShieldStatus-4.1.2-1.21.11.jar | Shield Statuses | on | MIT | Yes |  |
| shulkerboxtooltip-fabric-5.2.16+1.21.11.jar | Shulker Box Tooltip | on | MIT | Yes |  |
| skinlayers3d-fabric-1.11.1-mc1.21.11.jar | 3D Skin Layers | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/3d-Skin-Layers/LICENSE): use, modify and compile only. |
| sodium-extra-fabric-0.8.3+mc1.21.11.jar | Sodium Extra | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |
| sodium-fabric-0.8.13-beta.1+mc1.21.11.jar | Sodium | on | LicenseRef-Polyform-Shield-1.0.0 | Conditional: non-competing distribution allowed, licence text must ship with it | **Owner permission needed.** PolyForm Shield 1.0.0 (github.com/CaffeineMC/sodium/LICENSE.md). |
| SpearEffects-1.0.1+1.21.11.jar | Spear Effects | on | MIT | Yes |  |
| statuseffecttimer-2.0.0+1.21.6.jar | Status Effect Timer | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |
| tiers-0.8.1+1.21.11.jar | Tiers | on | GPL-3.0-only | Yes, copyleft (source must be offered) |  |
| TierTagger-2.4.1+mc1.21.11.jar | Tier Tagger | on | MPL-2.0 | Yes |  |
| totemcounter-1.11.2+mc1.21.11.jar | TotemCounter | on | MIT | Yes |  |
| ukulib-1.10.2+1.21.11.jar | ukulib | on | MPL-2.0 | Yes |  |
| ukus-armor-hud-0.10.2+mc1.21.11.jar | uku's Armor HUD | on | MIT | Yes |  |
| vexbot-3.2.30+mc1.21.11.jar | VexBot | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | ARR per Modrinth (the IconDice copyright page did not show the terms). On the DESIGN.md review list. Bundled and installed on first launch; still needs review (`needsReview`). |
| WalksyLib-0.9.992+1.21.11.jar | WalksyLib | on | MIT | Yes |  |
| waveycapes-fabric-1.9.2-mc1.21.11.jar | Wavey Capes | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/WaveyCapes/LICENSE): use, modify and compile only. |
| xaerominimap-fabric-1.21.11-26.1.4.jar.disabled | Xaero's Minimap | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** Disabled. ARR per Modrinth. |
| xaeroworldmap-fabric-1.21.11-1.41.2.jar.disabled | Xaero's World Map | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | **Owner permission needed.** Disabled. ARR per Modrinth. |
| yet_another_config_lib_v3-3.8.2+1.21.11-fabric.jar | YetAnotherConfigLib (YACL) | on | LGPL-3.0-or-later | Yes, copyleft (source must be offered) |  |
| zoomify-2.15.2+1.21.11.jar | Zoomify (Zoom) | on | LGPL-3.0-only | Yes, copyleft (source must be offered) |  |

Mods marked **Owner permission needed**: 11.
