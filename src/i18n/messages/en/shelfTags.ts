const shelfTags = {
  title: "Shelf price tags",
  description: "Print price tags for the shelves of {branch}.",
  button: "Shelf tags",
  buttonTicked: "Print shelf tags ({count})",
  changedBadge: "{count} changed",
  back: "Products",

  // Lists and filters
  listTicked: "Ticked",
  listChanged: "Price changed",
  listNever: "Not printed yet",
  listAll: "All products",
  inStockOnly: "In stock only",
  emptyTicked: "No products are ticked",
  emptyTickedHint: "Tick products on the Products page, then press Print shelf tags.",
  emptyChanged: "No prices have changed",
  emptyChangedHint: "Every tag printed in this branch still shows the right price.",
  emptyNever: "Every product has a tag",
  emptyNeverHint: "New products appear here until their first tag is printed.",

  // Products without a price
  noPriceTitle: "{count} products have no selling price, so no tag is printed",
  noPriceTitleOne: "1 product has no selling price, so no tag is printed",
  noPriceHint: "Add the price first, then print the tag.",

  // Table
  tickAll: "Tick all in this list",
  tick: "Print a tag for {name}",
  lastTag: "Last tag",
  lastTagNever: "Not printed yet",
  showMore: "Show more ({count} left)",

  // Printing
  printOn: "Print on",
  onA4: "A4 paper, {count} tags per page",
  onSticker: "Sticker printer, one tag at a time",
  size: "Tag size {width} × {height} mm",
  changeSize: "Change in Settings",
  summaryA4: "{count} tags on {pages} A4 pages",
  summaryA4One: "1 tag on 1 A4 page",
  summarySticker: "{count} stickers",
  summaryStickerOne: "1 sticker",
  nothing: "No tags to print",
  preview: "Preview",
  print: "Print tags",
  preparing: "Preparing…",
  scaleHint: "In the print window choose 100% or Actual size, and no margins or headers.",
  changedWhileOpen: "Some prices changed after this page was opened. The list is up to date now. Check it and print again.",

  // Printed above the tags on A4, in both languages
  sheetScale: "Print at 100% / Actual size, not “Fit to page”",
  sheetRuler: "5 cm",

  // After printing
  confirmTitle: "Did all {count} tags print correctly?",
  confirmTitleOne: "Did the tag print correctly?",
  confirmBody: "Choose Yes only if every tag came out. They then leave the Price changed list of {branch}.",
  confirmYes: "Yes, all printed",
  confirmNo: "No, keep them in the list",
  marked: "{count} tags marked as printed",
  markedOne: "1 tag marked as printed",
  notMarked: "Nothing was marked as printed",

  // Settings
  settingsTitle: "Shelf price tags",
  settingsDescription: "The size of the price tags on the shelves. It is separate from the dispensing label size.",
  width: "Width (mm)",
  height: "Height (mm)",
  sizeRange: "Enter a size from {min} to {max} mm.",
  perPage: "{count} tags on an A4 page",
  sampleName: "Paracetamol 500 mg 10 tablets",
};

export default shelfTags;
