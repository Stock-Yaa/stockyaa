const stockRequests = {
  title: "Stock requests",
  titleFor: "Stock request for {branch}",
  description:
    "Ask another branch for stock, or send what another branch asked you for. Anyone in the asked branch can send it.",
  new: "Request stock",
  newDescription: "Ask another branch to send stock to {branch}.",
  details: "Request details",
  itemsHint: "The numbers show what the chosen branch has in stock now.",
  submit: "Send request",

  askBranch: "Ask branch",
  askedBranch: "Asked branch",
  forBranch: "Stock needed in",
  requestedAt: "Requested",
  requestedBy: "Requested by",
  declinedAt: "Declined",
  declinedBy: "Declined by",
  transferStatus: "Transfer",
  viewTransfer: "View transfer {reference}",
  viewRequest: "View request",

  statusPending: "Waiting",
  statusSent: "Sent",
  statusDeclined: "Declined",
  statusCancelled: "Cancelled",

  requested: "Requested",
  inStock: "In stock here",
  inStockAt: "In stock at {branch}",
  sentUnits: "Sent",
  toSend: "To send",
  toSendOf: "Quantity of {name} to send",
  sendHint:
    "Change the quantities if you can send less or more; 0 leaves a product out. The batches that expire first are taken.",
  nothingToSend: "Enter a quantity for at least one product.",
  insufficientStock: "Not enough stock of {name}: only {available} left.",

  decline: "Decline",
  declineTitle: "Decline this request?",
  declineBody: "The other branch is told that you cannot send this stock.",
  reason: "Reason",
  reasonPlaceholder: "e.g. We need it here this week",
  declined: "Request declined",
  cancel: "Cancel request",
  cancelTitle: "Cancel this request?",
  cancelBody: "{branch} no longer sees it as waiting.",
  cancelled: "Request cancelled",

  sameBranch: "Choose another branch to ask.",
  notPending: "This request has already been answered or cancelled.",
  notAllowedAnswer: "Only the asked branch can answer this request.",
  notAllowedCancel: "Only the branch that asked can cancel this request.",
  noOtherBranch: "No other branch to ask",

  directionAll: "To us and by us",
  toUs: "Asked of us",
  byUs: "Asked by us",
  empty: "No stock requests yet",
  emptyHint: "Requests this branch makes or receives appear here.",
  waiting: "{count} stock requests from other branches are waiting for an answer.",
  waitingOne: "1 stock request from another branch is waiting for an answer.",
  view: "View requests",

  // Stock in other branches (point of sale, stock alerts)
  elsewhere: "In other branches",
  elsewhereList: "In other branches: {list}",
  request: "Request",
  requestProduct: "Request {name} from another branch",

  // Notifications
  notifyTitle: "{branch} asks for stock",
  notifySentTitle: "{branch} sent the stock you asked for",
  notifyDeclinedTitle: "{branch} declined your stock request",
  notifyDeclinedBody: "{items}. Reason: {reason}",
};

export default stockRequests;
