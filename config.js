// JB Up Board settings. Dave changes these through Claude; nothing here is secret.
window.UPCFG = {
  // Filled in once the Firebase project exists. While apiKey is empty the app runs in
  // demo mode: the board is kept in this browser only and you pick who you are from a menu.
  firebase: { apiKey: "AIzaSyDCWn9FZ3Zo5ayJWLgjBfOLuTNxNiPOEZI", authDomain: "jb-up-board.firebaseapp.com", databaseURL: "https://jb-up-board-default-rtdb.firebaseio.com", projectId: "jb-up-board", storageBucket: "jb-up-board.firebasestorage.app", messagingSenderId: "205252181439", appId: "1:205252181439:web:942e8b63fdde3dd91bf50a" },
  emailDomain: "jbbend.com",
  teamsWebhook: "",            // Teams workflow address for phone messages; empty = off
  quickMinutes: 10,            // a short customer may go back to their spot within this many minutes
  noCoverFromHour: 15,         // leaving at or after 3 PM needs no cover
  tapInGraceMinutes: 10,       // managers are alerted this long after shift start
  longCustomerMinutes: 90      // a customer longer than this is flagged and left out of averages
};
