import type en from "../en/shelfTags";

const shelfTags: typeof en = {
  title: "ป้ายราคาบนชั้นวาง",
  description: "พิมพ์ป้ายราคาสำหรับชั้นวางของ {branch}",
  button: "ป้ายราคา",
  buttonTicked: "พิมพ์ป้ายราคา ({count})",
  changedBadge: "ราคาเปลี่ยน {count}",
  back: "สินค้า",

  // Lists and filters
  listTicked: "ที่เลือกไว้",
  listChanged: "ราคาเปลี่ยน",
  listNever: "ยังไม่เคยพิมพ์",
  listAll: "สินค้าทั้งหมด",
  inStockOnly: "เฉพาะที่มีสต็อก",
  emptyTicked: "ยังไม่ได้เลือกสินค้า",
  emptyTickedHint: "เลือกสินค้าในหน้าสินค้า แล้วกดพิมพ์ป้ายราคา",
  emptyChanged: "ไม่มีราคาที่เปลี่ยน",
  emptyChangedHint: "ป้ายที่พิมพ์ในสาขานี้ยังแสดงราคาที่ถูกต้องทั้งหมด",
  emptyNever: "สินค้าทุกรายการมีป้ายแล้ว",
  emptyNeverHint: "สินค้าใหม่จะแสดงที่นี่จนกว่าจะพิมพ์ป้ายครั้งแรก",

  // Products without a price
  noPriceTitle: "สินค้า {count} รายการยังไม่มีราคาขาย จึงไม่พิมพ์ป้าย",
  noPriceTitleOne: "สินค้า 1 รายการยังไม่มีราคาขาย จึงไม่พิมพ์ป้าย",
  noPriceHint: "ใส่ราคาก่อน แล้วจึงพิมพ์ป้าย",

  // Table
  tickAll: "เลือกทั้งหมดในรายการนี้",
  tick: "พิมพ์ป้ายของ {name}",
  lastTag: "ป้ายล่าสุด",
  lastTagNever: "ยังไม่เคยพิมพ์",
  showMore: "แสดงเพิ่ม (เหลือ {count})",

  // Printing
  printOn: "พิมพ์ลงบน",
  onA4: "กระดาษ A4 หน้าละ {count} ป้าย",
  onSticker: "เครื่องพิมพ์สติกเกอร์ ทีละป้าย",
  size: "ขนาดป้าย {width} × {height} มม.",
  changeSize: "เปลี่ยนในการตั้งค่า",
  summaryA4: "{count} ป้าย บนกระดาษ A4 {pages} หน้า",
  summaryA4One: "1 ป้าย บนกระดาษ A4 1 หน้า",
  summarySticker: "สติกเกอร์ {count} ดวง",
  summaryStickerOne: "สติกเกอร์ 1 ดวง",
  nothing: "ไม่มีป้ายที่จะพิมพ์",
  preview: "ตัวอย่าง",
  print: "พิมพ์ป้าย",
  preparing: "กำลังเตรียม…",
  scaleHint: "ในหน้าต่างการพิมพ์ ให้เลือก 100% หรือขนาดจริง และไม่ใส่ระยะขอบหรือหัวกระดาษ",
  changedWhileOpen: "มีราคาเปลี่ยนหลังจากเปิดหน้านี้ ระบบอัปเดตรายการให้แล้ว กรุณาตรวจสอบแล้วพิมพ์อีกครั้ง",

  // Printed above the tags on A4, in both languages
  sheetScale: "พิมพ์ที่ 100% (ขนาดจริง) ไม่ใช่ “พอดีกับหน้ากระดาษ”",
  sheetRuler: "5 ซม.",

  // After printing
  confirmTitle: "ป้ายทั้ง {count} ใบพิมพ์ออกมาถูกต้องหรือไม่",
  confirmTitleOne: "ป้ายพิมพ์ออกมาถูกต้องหรือไม่",
  confirmBody: "เลือก “ใช่” เมื่อพิมพ์ออกมาครบทุกใบเท่านั้น จากนั้นสินค้าจะออกจากรายการราคาเปลี่ยนของ {branch}",
  confirmYes: "ใช่ พิมพ์ครบแล้ว",
  confirmNo: "ไม่ใช่ เก็บไว้ในรายการ",
  marked: "บันทึกว่าพิมพ์แล้ว {count} ป้าย",
  markedOne: "บันทึกว่าพิมพ์แล้ว 1 ป้าย",
  notMarked: "ไม่มีการบันทึกว่าพิมพ์แล้ว",

  // Settings
  settingsTitle: "ป้ายราคาบนชั้นวาง",
  settingsDescription: "ขนาดป้ายราคาบนชั้นวาง แยกจากขนาดฉลากยา",
  width: "กว้าง (มม.)",
  height: "สูง (มม.)",
  sizeRange: "ใส่ขนาดตั้งแต่ {min} ถึง {max} มม.",
  perPage: "{count} ป้ายต่อกระดาษ A4 หนึ่งหน้า",
  sampleName: "พาราเซตามอล 500 มก. 10 เม็ด",
};

export default shelfTags;
