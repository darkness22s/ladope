# Default pack: mod licences

Licence for each mod in `default-pack.json`, checked 2026-12-11 from the Modrinth project `license` field. Where Modrinth links a licence text, that text was read. This is a technical summary, not legal advice. Entries marked **flag** need a decision before the installer ships them. Mods marked **Owner permission needed** are allowed in the bundle by the owner's decision in DESIGN.md. Their licence still applies.

Bundling is done by `scripts/fetch-default-mods.mjs`, which runs in CI. Mods that need review (`needsReview`) and mods with no Modrinth match are not bundled. First launch does not install them either, as before.

Resource packs (`kind: resourcepack`) are not in this table. They are still downloaded at first launch.

| File | Mod | State | Modrinth licence | Redistribution | Installer | Notes |
|---|---|---|---|---|---|---|
| appleskin-fabric-mc1.21.11-3.0.8.jar | AppleSkin | on | Unlicense | Yes | Bundled |  |
| armorhud-8.1.1.3-1.21.11-fabric.jar.disabled | Armor Durability HUD | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** Disabled. ARR per Modrinth. |
| bettershieldsounds-1.9.2+mc1.21.11.jar | BetterShields | on | MPL-2.0 | Yes | Bundled |  |
| ClientSideCrystals-1.21.11.jar | ClientSideCrystals (no Modrinth project) | on | none on Modrinth | UNKNOWN (flag) | Not bundled (no Modrinth match) | No Modrinth match, so no source and no licence. Not bundled. Ship only if the owner supplies it with a licence. |
| cloth-config-21.11.153-fabric.jar | Cloth Config API | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| combat-hitbox-1.0.10.jar | Combat Hitboxes | on | Apache-2.0 | Yes | Bundled |  |
| cosmetica-fabric-2.0.1-1.21.11.jar | Cosmetica | on | Apache-2.0 | Yes | Not bundled (needs review) | Not bundled. Apache-2.0, but on the DESIGN.md review list (third-party service). |
| CreamyKeys-1.21.X-26.X.jar | CreamyKeys | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** ARR per Modrinth. |
| crosshairindicator-1.0.3.jar | Crosshair Indicator | on | CC0-1.0 | Yes | Bundled |  |
| fabric-api-0.141.4+1.21.11.jar | Fabric API | on | Apache-2.0 | Yes | Bundled |  |
| fabric-language-kotlin-1.13.12+kotlin.2.4.0.jar | Fabric Language Kotlin | on | Apache-2.0 | Yes | Bundled |  |
| Gamma-Utils-2.5.10+mc1.21.11.jar | Gamma Utils (Fullbright) | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| herobot-1.21.11-1.4.3+v260315.jar | HeroBot | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Not bundled (needs review) | Not bundled. Licence page 404s; ARR per Modrinth. Also on the DESIGN.md review list. |
| herosanchoroptimizer-1.1.4.jar | Hero's Anchor Optimizer | on | MIT | Yes | Bundled |  |
| inventoryhud.fabric.1.21.11-3.4.29.jar | InventoryHUD+ | on | LicenseRef-All-Rights-Reserved | Conditional: author allows inclusion in modpacks, but says hosting is only on CurseForge and Modrinth | Bundled | **Owner permission needed.** Author licence page (dmitrylovin.com/LICENSE-INVHUD) allows inclusion in modpacks. |
| Marlow Crystal Optimizer.jar | Marlow's Crystal Optimizer | on | MIT | Yes | Bundled |  |
| maseffects-1.0.0.jar | Mas Effect Updated | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** ARR per Modrinth. |
| modmenu-17.0.0.jar | Mod Menu | on | MIT | Yes | Bundled |  |
| MouseTweaks-fabric-mc1.21.11-2.30.jar | Mouse Tweaks | on | BSD-3-Clause | Yes | Bundled |  |
| multi-key-bindings-1.3.4+1.21.11.jar | Multi Key Bindings | on | GPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| NameSkinChanger-v2.jar | Player Changer (Name & Skin) | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** ARR per Modrinth. |
| nocrystalbreak-1.1.3.jar | Safe Crystals | on | MIT | Yes | Bundled |  |
| notenoughanimations-fabric-1.12.3-mc1.21.11.jar | Not Enough Animations | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | Bundled | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/NotEnoughAnimations/LICENSE): use, modify and compile only. |
| placeholder-api-2.8.2+1.21.10.jar | Text Placeholder API | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| potioncounter-1.10.0+mc1.21.11.jar | PotionCounter | on | MIT | Yes | Bundled |  |
| ShieldFixes-2.0.2-1.21.11.jar | Shield Fixes | on | MIT | Yes | Bundled |  |
| ShieldStatus-4.1.2-1.21.11.jar | Shield Statuses | on | MIT | Yes | Bundled |  |
| shulkerboxtooltip-fabric-5.2.16+1.21.11.jar | Shulker Box Tooltip | on | MIT | Yes | Bundled |  |
| skinlayers3d-fabric-1.11.1-mc1.21.11.jar | 3D Skin Layers | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | Bundled | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/3d-Skin-Layers/LICENSE): use, modify and compile only. |
| sodium-extra-fabric-0.8.3+mc1.21.11.jar | Sodium Extra | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| sodium-fabric-0.8.13-beta.1+mc1.21.11.jar | Sodium | on | LicenseRef-Polyform-Shield-1.0.0 | Conditional: non-competing distribution allowed, licence text must ship with it | Bundled | **Owner permission needed.** PolyForm Shield 1.0.0 (github.com/CaffeineMC/sodium/LICENSE.md). |
| SpearEffects-1.0.1+1.21.11.jar | Spear Effects | on | MIT | Yes | Bundled |  |
| statuseffecttimer-2.0.0+1.21.6.jar | Status Effect Timer | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| tiers-0.8.1+1.21.11.jar | Tiers | on | GPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |
| TierTagger-2.4.1+mc1.21.11.jar | Tier Tagger | on | MPL-2.0 | Yes | Bundled |  |
| totemcounter-1.11.2+mc1.21.11.jar | TotemCounter | on | MIT | Yes | Bundled |  |
| ukulib-1.10.2+1.21.11.jar | ukulib | on | MPL-2.0 | Yes | Bundled |  |
| ukus-armor-hud-0.10.2+mc1.21.11.jar | uku's Armor HUD | on | MIT | Yes | Bundled |  |
| vexbot-3.2.30+mc1.21.11.jar | VexBot | on | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Not bundled (needs review) | Not bundled. ARR per Modrinth (the IconDice copyright page did not show the terms). Also on the DESIGN.md review list. |
| WalksyLib-0.9.992+1.21.11.jar | WalksyLib | on | MIT | Yes | Bundled |  |
| waveycapes-fabric-1.9.2-mc1.21.11.jar | Wavey Capes | on | LicenseRef-tr7zw-Protective-License | NO (flag): grants use, modify and compile, but not redistribution | Bundled | **Owner permission needed.** tr7zw Protective License (github.com/tr7zw/WaveyCapes/LICENSE): use, modify and compile only. |
| xaerominimap-fabric-1.21.11-26.1.4.jar.disabled | Xaero's Minimap | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** Disabled. ARR per Modrinth. |
| xaeroworldmap-fabric-1.21.11-1.41.2.jar.disabled | Xaero's World Map | off (.disabled) | LicenseRef-All-Rights-Reserved | NO (flag): all rights reserved | Bundled | **Owner permission needed.** Disabled. ARR per Modrinth. |
| yet_another_config_lib_v3-3.8.2+1.21.11-fabric.jar | YetAnotherConfigLib (YACL) | on | LGPL-3.0-or-later | Yes, copyleft (source must be offered) | Bundled |  |
| zoomify-2.15.2+1.21.11.jar | Zoomify (Zoom) | on | LGPL-3.0-only | Yes, copyleft (source must be offered) | Bundled |  |

Bundled mods flagged for a licence decision: 11.
