/** Mojang rule objects: `allow` or `disallow`, gated on OS, arch or launcher features. */
export interface Rule {
  action: "allow" | "disallow";
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

export interface RuleContext {
  osName: string;
  osArch: string;
  /** Launcher features that are switched on. Anything not listed is off. */
  features: Record<string, boolean>;
}

/** The context this launcher runs in: Windows x64, no optional features. */
export const WINDOWS_X64: RuleContext = { osName: "windows", osArch: "x64", features: {} };

function ruleMatches(rule: Rule, ctx: RuleContext): boolean {
  if (rule.os) {
    if (rule.os.name !== undefined && rule.os.name !== ctx.osName) return false;
    if (rule.os.arch !== undefined && rule.os.arch !== ctx.osArch) return false;
    // os.version is a regex on the OS build. The launcher does not check it, so a version-gated rule is not used.
    if (rule.os.version !== undefined) return false;
  }
  if (rule.features) {
    for (const [key, wanted] of Object.entries(rule.features)) {
      if ((ctx.features[key] ?? false) !== wanted) return false;
    }
  }
  return true;
}

/**
 * Mojang's rule rules: no rules means allowed. Otherwise every matching rule is applied in order,
 * and the last matching rule decides. If nothing matches, the item is not allowed.
 */
export function rulesAllow(rules: Rule[] | undefined, ctx: RuleContext = WINDOWS_X64): boolean {
  if (rules === undefined || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (ruleMatches(rule, ctx)) allowed = rule.action === "allow";
  }
  return allowed;
}
