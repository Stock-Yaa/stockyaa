// Tests for the regulatory flags (Module 5, step A): npm test.
// Rules are read from the seed in the migration, so the test checks the real list.
// Ingredient and dosage form names are spelled as in the TMT drug database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { FormGroup, RegulatoryFlag } from "@/db/schema";
import { formMatches, matchFlags, parseFormWords, type IngredientRule } from "./legal-class";

const seed = readFileSync("drizzle/0021_legal_class.sql", "utf8");
const RULES: IngredientRule[] = [...seed.matchAll(/^\('([^']+)', '([^']+)', '([^']+)', /gm)].map((m) => ({
  ingredient: m[1],
  flag: m[2] as RegulatoryFlag,
  formGroup: m[3] as FormGroup,
}));

// The default liquid words (pharmacies.liquid_dosage_forms).
const LIQUID = ["syrup", "elixir", "linctus", "oral solution", "oral suspension", "oral drops", "oral liquid", "oral emulsion", "ยาน้ำ", "ยาน้ำเชื่อม"];

const flagsOf = (ingredients: string[], form: string | null) =>
  Object.keys(matchFlags(ingredients, form, RULES, LIQUID)).sort();

describe("seed rules", () => {
  it("reads every rule from the migration", () => {
    assert.equal(RULES.length, 30);
  });
});

describe("matchFlags", () => {
  // Acceptance test 3.
  it("gives chlorpheniramine syrup ky11 and the antihistamine limit", () => {
    assert.deepEqual(flagsOf(["chlorphenamine maleate"], "syrup"), ["ky11", "limit_antihistamine_liquid"]);
  });
  it("gives chlorpheniramine tablets neither", () => {
    assert.deepEqual(flagsOf(["chlorphenamine maleate"], "tablet"), []);
  });
  it("matches the US spelling too", () => {
    assert.deepEqual(flagsOf(["Chlorpheniramine Maleate"], "oral solution"), ["ky11", "limit_antihistamine_liquid"]);
  });
  it("gives tramadol capsules ky11 and the tramadol limit", () => {
    assert.deepEqual(flagsOf(["tramadol hydrochloride"], "capsule, hard"), ["ky11", "limit_tramadol"]);
  });
  it("gives a tramadol injection ky11 but not the tablet limit", () => {
    assert.deepEqual(flagsOf(["tramadol hydrochloride"], "solution for injection"), ["ky11"]);
  });
  it("gives dextromethorphan ky11 and its limit in any form", () => {
    assert.deepEqual(flagsOf(["dextromethorphan hydrobromide"], "film-coated tablet"), ["ky11", "limit_dxm"]);
    assert.deepEqual(flagsOf(["dextromethorphan hydrobromide"], "syrup"), ["ky11", "limit_dxm"]);
  });
  it("flags a combination product when any ingredient matches", () => {
    assert.deepEqual(
      flagsOf(["guaifenesin", "dextromethorphan hydrobromide", "chlorphenamine maleate"], "syrup"),
      ["ky11", "limit_antihistamine_liquid", "limit_dxm"],
    );
  });
  it("does not count antihistamine eye drops or creams as liquid", () => {
    assert.deepEqual(flagsOf(["diphenhydramine hydrochloride"], "cutaneous emulsion"), []);
    assert.deepEqual(flagsOf(["pheniramine"], "eye drops, solution"), []);
  });
  it("counts a powder made up as an oral suspension as liquid", () => {
    assert.deepEqual(flagsOf(["promethazine hydrochloride"], "powder for oral suspension"), [
      "ky11",
      "limit_antihistamine_liquid",
    ]);
  });
  it("gives nothing without a dosage form when the rule needs one", () => {
    assert.deepEqual(flagsOf(["chlorphenamine maleate"], null), []);
  });
  it("names the ingredient that gave the flag", () => {
    assert.equal(matchFlags(["paracetamol", "Tramadol HCl"], "tablet", RULES, LIQUID).ky11, "Tramadol HCl");
  });
});

describe("formMatches", () => {
  it("covers every form for any", () => {
    assert.equal(formMatches("any", null, LIQUID), true);
  });
  it("recognises solid forms", () => {
    assert.equal(formMatches("solid", "prolonged-release tablet", LIQUID), true);
    assert.equal(formMatches("solid", "syrup", LIQUID), false);
  });
  it("uses the pharmacy's liquid words", () => {
    assert.equal(formMatches("liquid", "ยาน้ำเชื่อม", LIQUID), true);
    assert.equal(formMatches("liquid", "mixture", LIQUID), false);
    assert.equal(formMatches("liquid", "mixture", [...LIQUID, "mixture"]), true);
  });
});

describe("parseFormWords", () => {
  it("splits on lines and commas, trims, lower-cases and drops repeats", () => {
    assert.deepEqual(parseFormWords(" Syrup\noral solution, SYRUP\n\n elixir "), ["syrup", "oral solution", "elixir"]);
  });
});
