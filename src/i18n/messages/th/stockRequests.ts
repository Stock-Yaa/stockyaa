import type en from "../en/stockRequests";

const stockRequests: typeof en = {
  title: "คำขอสต็อก",
  titleFor: "คำขอสต็อกสำหรับ {branch}",
  description:
    "ขอสต็อกจากสาขาอื่น หรือส่งสินค้าที่สาขาอื่นขอมา ทุกคนในสาขาที่ถูกขอสามารถส่งสินค้าได้",
  new: "ขอสต็อก",
  newDescription: "ขอให้สาขาอื่นส่งสต็อกมาที่ {branch}",
  details: "รายละเอียดคำขอ",
  itemsHint: "ตัวเลขคือจำนวนคงเหลือปัจจุบันของสาขาที่เลือก",
  submit: "ส่งคำขอ",

  askBranch: "ขอจากสาขา",
  askedBranch: "สาขาที่ถูกขอ",
  forBranch: "สาขาที่ต้องการสินค้า",
  requestedAt: "วันที่ขอ",
  requestedBy: "ผู้ขอ",
  declinedAt: "วันที่ปฏิเสธ",
  declinedBy: "ผู้ปฏิเสธ",
  transferStatus: "การโอนย้าย",
  viewTransfer: "ดูการโอนย้าย {reference}",
  viewRequest: "ดูคำขอ",

  statusPending: "รอดำเนินการ",
  statusSent: "ส่งแล้ว",
  statusDeclined: "ปฏิเสธแล้ว",
  statusCancelled: "ยกเลิกแล้ว",

  requested: "จำนวนที่ขอ",
  inStock: "คงเหลือในสาขานี้",
  inStockAt: "คงเหลือที่ {branch}",
  sentUnits: "จำนวนที่ส่ง",
  toSend: "จำนวนที่จะส่ง",
  toSendOf: "จำนวน {name} ที่จะส่ง",
  sendHint:
    "ปรับจำนวนได้หากส่งได้น้อยกว่าหรือมากกว่าที่ขอ ใส่ 0 หากไม่ส่งสินค้านั้น ระบบจะตัดสต็อกจากล็อตที่หมดอายุก่อน",
  nothingToSend: "ใส่จำนวนสินค้าอย่างน้อยหนึ่งรายการ",
  insufficientStock: "{name} มีสต็อกไม่พอ: เหลือเพียง {available}",

  decline: "ปฏิเสธ",
  declineTitle: "ปฏิเสธคำขอนี้?",
  declineBody: "ระบบจะแจ้งสาขาที่ขอว่าคุณส่งสินค้านี้ให้ไม่ได้",
  reason: "เหตุผล",
  reasonPlaceholder: "เช่น สาขานี้ต้องใช้ในสัปดาห์นี้",
  declined: "ปฏิเสธคำขอแล้ว",
  cancel: "ยกเลิกคำขอ",
  cancelTitle: "ยกเลิกคำขอนี้?",
  cancelBody: "คำขอนี้จะไม่แสดงเป็นรายการรอดำเนินการของ {branch} อีก",
  cancelled: "ยกเลิกคำขอแล้ว",

  sameBranch: "โปรดเลือกสาขาอื่นที่จะขอสินค้า",
  notPending: "คำขอนี้ได้รับการตอบกลับหรือถูกยกเลิกไปแล้ว",
  notAllowedAnswer: "เฉพาะสาขาที่ถูกขอเท่านั้นที่ตอบคำขอนี้ได้",
  notAllowedCancel: "เฉพาะสาขาที่ขอเท่านั้นที่ยกเลิกคำขอนี้ได้",
  noOtherBranch: "ไม่มีสาขาอื่นให้ขอสินค้า",

  directionAll: "ทั้งที่ถูกขอและที่ขอไป",
  toUs: "สาขาอื่นขอมา",
  byUs: "เราขอไป",
  empty: "ยังไม่มีคำขอสต็อก",
  emptyHint: "คำขอที่สาขานี้ส่งหรือได้รับจะแสดงที่นี่",
  waiting: "มีคำขอสต็อกจากสาขาอื่น {count} รายการรอการตอบกลับ",
  waitingOne: "มีคำขอสต็อกจากสาขาอื่น 1 รายการรอการตอบกลับ",
  view: "ดูคำขอ",

  elsewhere: "มีที่สาขาอื่น",
  elsewhereList: "มีที่สาขาอื่น: {list}",
  request: "ขอสินค้า",
  requestProduct: "ขอ {name} จากสาขาอื่น",

  notifyTitle: "{branch} ขอสต็อก",
  notifySentTitle: "{branch} ส่งสต็อกที่คุณขอแล้ว",
  notifyDeclinedTitle: "{branch} ปฏิเสธคำขอสต็อกของคุณ",
  notifyDeclinedBody: "{items} เหตุผล: {reason}",
};

export default stockRequests;
