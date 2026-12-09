import assert from "node:assert/strict";
import { test } from "node:test";

import { gaKey, mavenPath, rulesAllow } from "./download";

test("maven paths", () => {
  assert.equal(mavenPath("org.ow2.asm:asm:9.10.1"), "org/ow2/asm/asm/9.10.1/asm-9.10.1.jar");
  assert.equal(
    mavenPath("org.lwjgl:lwjgl:3.3.3:natives-windows"),
    "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar",
  );
  assert.equal(mavenPath("broken"), null);
});

test("group:artifact key", () => {
  assert.equal(gaKey("org.lwjgl:lwjgl:3.3.3:natives-windows"), "org.lwjgl:lwjgl");
});

test("rules", () => {
  assert.equal(rulesAllow(null), true);
  assert.equal(rulesAllow([{ action: "allow", os: { name: "windows" } }]), true);
  assert.equal(rulesAllow([{ action: "allow", os: { name: "osx" } }]), false);
  assert.equal(rulesAllow([{ action: "allow", features: { is_demo_user: true } }]), false);
  assert.equal(
    rulesAllow([{ action: "allow" }, { action: "disallow", os: { name: "windows" } }]),
    false,
  );
});
