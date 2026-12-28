// Tests for matching a supplier's bill to our products: npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { barcodeOf, canRemember, createMatcher, findSupplier, guessPack, itemKey, nameKey, sameItem, unitKey, type MatchProduct } from "./bill-match";

const product = (id: string, name: string, unit = "ชิ้น", extra: Partial<MatchProduct> = {}): MatchProduct => ({
  id,
  name,
  unit,
  ...extra,
});

const PRODUCTS = [
  product("arcoxia120", "Arcoxia 120mg 5s"),
  product("arcoxia90", "Arcoxia 90mg 10s"),
  product("cephadol", "Cephadol 10s", "แผง", { strength: "25 mg" }),
  product("voltaren-gel", "Voltaren emulgel 50g"),
  product("voltaren-sr", "Voltaren SR 100mg 10s", "แผง"),
  product("elomet15", "Elomet cream 0.1% 15g"),
  product("elomet5", "Elomet cream 0.1% 5g"),
  product("canesten", "Canesten cream 20g"),
  product("gaviscon-tab", "Gaviscon 16s สีเขียว"),
  product("gaviscon-liq", "Gaviscon 150ml"),
  product("mybacin-zinc", "MYBACIN LOZENGES ZINC orange"),
  product("capirox", "Capirox-20 10s", "ชิ้น", { strength: "20 mg" }),
  product("siangpure", "SIANG PURE Balm Red 12g"),
  product("tiffy", "Tiffy dey 4s"),
  product("duran", "Duran syrup 60ml"),
  product("eno-orange", "Eno orange 4.3g"),
  product("eno-lemon", "Eno Lemon 4.3g"),
  product("glove-m", "Kleanglove Size M"),
  product("glove-l", "Kleanglove Size L"),
  product("annylyn21", "Annylyn 21"),
  product("strepsils", "Strepsils original 8s"),
  product("floxy", "Floxy ear drop 5ml", "ชิ้น", { strength: "3 mg/1 mL" }),
  product("amk", "AMK", "ชิ้น", { strength: "875 mg + 125 mg" }),
  product("yahom", "ยาหอม 5 เจดีย์ เบอร์ 1 25g"),
];
const matcher = createMatcher(PRODUCTS);
const best = (name: string) => matcher.candidates(name)[0];

describe("matching a bill's names to our products", () => {
  it("finds the product whatever the pack is written like", () => {
    assert.deepEqual([best("ARCOXIA 120mg 5x5s").productId, best("ARCOXIA 120mg 5x5s").level], ["arcoxia120", "likely"]);
    assert.equal(best("CEPHADOL 20x10s").productId, "cephadol");
    assert.equal(best("CANESTEN CREAM 20g").level, "likely");
  });
  it("only lists another strength, never chooses it", () => {
    assert.ok(matcher.candidates("ARCOXIA 60mg 5x10s").every((c) => c.level === "other"));
    assert.equal(best("ARCOXIA 90mg 3x10s").productId, "arcoxia90");
  });
  it("puts the right size first and marks the wrong one", () => {
    const levels = (name: string) => matcher.candidates(name).map((c) => [c.productId, c.level]);
    assert.deepEqual(levels("ELOMET CREAM 0.1% 5g เล็ก"), [["elomet5", "likely"], ["elomet15", "other"]]);
    assert.deepEqual(levels("ELOMET CREAM 0.1% 15g"), [["elomet15", "likely"], ["elomet5", "other"]]);
    assert.ok(levels("ELOMET CREAM 0.1% 30g").every(([, level]) => level === "other"));
  });
  it("reads the product's strength field like a bill would print it", () => {
    assert.equal(best("FLOXY EAR DROP 0.3% 5ml").level, "likely");
    assert.equal(best("AMK 1000mg 1x10s").productId, "amk");
    assert.notEqual(best("AMK 1000mg 1x10s").level, "other");
  });
  it("keeps forms of one brand apart", () => {
    assert.equal(best("VOLTAREN SR 100mg 3x10s กล่องละ 3 แผง").productId, "voltaren-sr");
    assert.equal(best("VOLTAREN EMULGEL 50g ราคาใหม่").productId, "voltaren-gel");
    assert.equal(best("GAVISCON 16s เขียว เม็ด").productId, "gaviscon-tab");
  });
  it("reads a number without a unit as the strength", () => {
    assert.equal(best("CAPIROX 20mg 10x10s").productId, "capirox");
  });
  it("sees through joined words", () => {
    assert.equal(best("SIANGPURE BALM RED 12g").productId, "siangpure");
  });
  it("matches Thai names", () => {
    assert.equal(best("ยาหอม 5 เจดีย์ เบอร์ 1 25g").productId, "yahom");
  });
  it("is not sure when our product says more than the bill", () => {
    assert.equal(best("MYBACIN LOZENGES ORANGE 12x1P").level, "check");
  });
  it("tells flavours apart in Thai and English", () => {
    assert.equal(best("ENO 4.3g กล่อง 60x1P มะนาว").productId, "eno-lemon");
    assert.equal(best("ENO 4.3g กล่อง 60x1P ส้ม").productId, "eno-orange");
    assert.equal(best("STREPSILS LEMON น้ำผึ้งมะนาว 8s ซอง").level, "check");
  });
  it("tells garment sizes apart", () => {
    assert.equal(best("ถุงมือ KLEANGLOVE สีฟ้า Size L").productId, "glove-l");
    assert.equal(best("ถุงมือ KLEANGLOVE สีฟ้า Size M").productId, "glove-m");
  });
  it("is not sure about another pack count", () => {
    assert.equal(best("ANNYLYN 28s ชมพู").level, "check");
    assert.equal(best("ANNYLYN 21s ส้ม").level, "likely");
  });
  it("offers nothing for a product we do not have", () => {
    assert.ok(matcher.candidates("DERMATOP CREAM 15g").every((c) => c.level === "other"));
    assert.deepEqual(matcher.candidates(""), []);
  });
});

describe("how many of our units one unit on the bill is", () => {
  const pack = (name: string, unit: string, ours: MatchProduct) => guessPack(name, unit, ours);
  const strip = product("x", "Cephadol 10s", "แผง");
  it("counts the strips in a box", () => {
    assert.deepEqual(pack("CEPHADOL 20x10s", "กล่อง", strip), { factor: 20, sure: true });
    assert.deepEqual(pack("TIFFY DEY 25x4s ราคาใหม่", "กล่อง", product("t", "Tiffy dey 4s")), { factor: 25, sure: true });
    assert.deepEqual(pack("XYZAL 5mg 10x1x10s", "กล่อง", product("t", "Xyzal 5mg 10s")), { factor: 10, sure: true });
  });
  it("takes a strip on the bill as one strip", () => {
    assert.deepEqual(pack("CEPHADOL 20x10s", "แผง", strip), { factor: 1, sure: true });
  });
  it("keeps a box whole when we sell the whole box", () => {
    assert.deepEqual(pack("NEUROBION 5x10s", "กล่อง", product("n", "NEUROBION 5x10S", "กล่อง")), { factor: 1, sure: true });
  });
  it("takes one bottle or tube as one, also from a dozen pack", () => {
    assert.deepEqual(pack("DURAN (Ibuprofen) 12x60ml", "ขวด", product("d", "Duran 60ml")), { factor: 1, sure: true });
    assert.deepEqual(pack("DETTOL GEL ล้างมือ 50ml", "โหล", product("d", "Dettol gel 50ml")), { factor: 12, sure: true });
  });
  it("asks a person when the names do not settle it", () => {
    assert.equal(pack("HANDY HERB JELLY 12x30g", "กล่อง", product("h", "Handy Herb Jelly")).sure, false);
    assert.equal(pack("STEI 16mg 1x10s", "แพ๊ค", product("s", "stei 16mg 10s")).sure, false);
    assert.equal(pack("OMESEC 20mg 14s", "กล่อง", product("o", "Omesec")).sure, false);
    assert.equal(pack("TOPRELIN 150mg 56s", "กล่อง", product("t", "Toprelin 150 10s")).sure, false);
  });
});

describe("what is remembered", () => {
  it("uses the supplier's code, else the name", () => {
    assert.equal(itemKey({ code: " p-1042 ", name: "CANESTEN" }), "code:P-1042");
    assert.equal(itemKey({ code: null, name: "Canesten  Cream 20g ราคาใหม่" }), "name:canesten cream 20g");
    assert.equal(itemKey({ code: "", name: "CANESTEN CREAM 20G" }), "name:canesten cream 20g");
  });
  it("does not remember a row that nothing identifies", () => {
    assert.equal(canRemember({ code: null, name: " - " }), false);
    assert.equal(canRemember({ code: "A1", name: "-" }), true);
  });
  it("sees one name whichever way its ำ was typed", () => {
    assert.equal(nameKey("น้ำผึ้ง"), nameKey("น้ํ" + "าผึ้ง"));
    assert.equal(nameKey("น้ำผึ้ง"), "น้ำผึ้ง");
  });
  it("does not depend on remarks or the dots after a code", () => {
    assert.equal(nameKey("ALOE GEL 95 ML (แถม)"), nameKey("ALOE GEL 95 ML"));
    assert.equal(nameKey("COUGH SYRUP 60ml Exp10/27"), nameKey("COUGH SYRUP 60ml"));
    assert.notEqual(nameKey("LOTION FREE PARABEN"), nameKey("LOTION PARABEN"));
    assert.equal(itemKey({ code: "8850000000017..", name: "" }), itemKey({ code: "8850000000017", name: "" }));
  });
  it("knows the free row of an item", () => {
    const paid = { code: "8850000000017", name: "Coconut Soap Bar 100g/Fruity (box)" };
    assert.ok(sameItem({ code: null, name: "* แถม Coconut Soap Bar 100g/Fruity (b" }, paid));
    assert.ok(sameItem({ code: "8850000000017.", name: "Other words" }, paid));
    assert.ok(!sameItem({ code: "8850000000024", name: paid.name }, paid));
    assert.ok(!sameItem({ code: null, name: "* แถม Coconut" }, paid));
    assert.ok(!sameItem({ code: null, name: "แถม" }, paid));
  });
  it("takes a barcode from the code column when its check digit is right", () => {
    assert.equal(barcodeOf({ code: "8850000000010..", barcode: null }), "8850000000010");
    assert.equal(barcodeOf({ code: "8850000000017", barcode: null }), null);
    assert.equal(barcodeOf({ code: "P-2896", barcode: "8850000000010" }), "8850000000010");
    assert.equal(barcodeOf({ code: "4012061", barcode: null }), null);
  });
  it("tells units apart but not their spelling", () => {
    assert.equal(unitKey(" Box. "), unitKey("BOX"));
    assert.notEqual(unitKey("กล่อง"), unitKey("แผง"));
    assert.equal(unitKey(null), "");
  });
});

describe("finding the supplier", () => {
  const suppliers = [
    { id: "title", name: "Title Pharma (บริษัท ไตเติ้ล เภสัช จำกัด)", taxId: null },
    { id: "sample", name: "Sample Medical", taxId: "0100000000001" },
    { id: "dksh", name: "DKSH (Thailand) Limited", taxId: null },
  ];
  const find = (name: string | null, taxId: string | null = null) => findSupplier({ name, taxId }, suppliers)?.id;
  it("by name, whatever the legal form", () => {
    assert.equal(find("บริษัท ไตเติ้ล เภสัช จำกัด"), "title");
    assert.equal(find("DKSH (THAILAND) CO., LTD."), "dksh");
  });
  it("by tax number first", () => {
    assert.equal(find("บริษัท ตัวอย่าง จำกัด", "0-1000-00000-00-1"), "sample");
  });
  it("by its English or its Thai name when the bill prints both", () => {
    assert.equal(find("บริษัท ไตเติ้ล เภสัช จำกัด TITLE PHARMA CO., LTD. (สำนักงานใหญ่)"), "title");
    assert.equal(find("Title Pharma Co., Ltd."), "title");
  });
  it("not by one shared word", () => {
    const shared = [{ id: "pharma", name: "Pharma", taxId: null }, { id: "siam", name: "Siam", taxId: "0105599999999" }];
    assert.equal(findSupplier({ name: "Title Pharma", taxId: null }, shared), null);
    assert.equal(findSupplier({ name: "Siam Pharmaceutical Co., Ltd.", taxId: null }, shared), null);
  });
  it("not by name when the tax numbers differ", () => {
    assert.equal(find("Sample Medical", "0100000000099"), undefined);
  });
  it("finds none for a new supplier", () => {
    assert.equal(find("บริษัท โอสถสภา จำกัด"), undefined);
    assert.equal(find("บริษัท จำกัด"), undefined);
    assert.equal(find(null), undefined);
  });
});
