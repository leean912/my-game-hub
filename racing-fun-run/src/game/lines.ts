// Everything people say in the race, in one place: you, the seven rivals, and
// the drivers on the road. Each line shows in a speech bubble and is spoken
// with a pre-recorded voice (tools/voices/make-voices.ts reads this file and
// writes public/voices/). A line with no recording yet gets a babble instead.
//
// PLAYER_* lines are said by you (your own voice); everything else by the
// rivals and the other road users (a woman's or a man's voice, depending on who).

/** How often people actually say something (0..1) when they could. They always react; this is whether words come with it. */
export const TALK = {
  /** A rival overtaking you, or being overtaken by you. */
  pass: 0.45,
  /** A rival after a bump. */
  bump: 0.6,
  /** A rival answering your shout. */
  shoutBack: 0.85,
  /** A raging driver, each time it honks at you. */
  raging: 0.5,
  /** A driver stuck behind you while you dawdle. */
  tailgater: 0.3,
  /** A sports car flashing whoever is in its way (only near you). */
  speeder: 0.3,
  /** A lane hogger answering back when it's flashed (only near you). */
  hogger: 0.5,
};

// ---- you (T to shout; and what you say when things happen)

export const PLAYER_SHOUT_LINES = [
  'Tepi la, lembab!', 'Jumpa kat atas!', 'Bawak macam makcik!', 'Kau ingat ni Sepang ke?', 'Slow lane kat kiri la!',
  'Tengok belakang!', 'Woi, laju sikit!', 'Gear rendah la bang!', 'Lesen beli kat pasar malam ke?', 'Bye bye!',
];
export const PLAYER_PASS_LINES = ['Jumpa kat atas!', 'Bye!', 'Lambat!', 'Makan asap!'];
export const PLAYER_CRASH_LINES = ['Aduh!', 'Mak!', 'Tolong!'];
export const PLAYER_ESCAPE_LINES = ['Bye bye!', 'Kejar la kalau boleh!', 'Lambat!'];

// ---- the rivals

/** On the grid. */
export const RIVAL_START_LINES = ['Jumpa kat puncak!', 'Siapa kalah belanja teh tarik!', 'Jangan menangis nanti!', 'Genting hari ni kita punya!', 'Ready? Pecut!'];
/** Overtaking you. */
export const RIVAL_PASS_LINES = ['Tepi, budak!', 'Lambat la kau!', 'Belajar bawak dulu!', 'Ikut belakang je!', 'Makan asap!', 'Bye bye!'];
/** You've just overtaken them. */
export const RIVAL_PASSED_LINES = ['Cis!', 'Nanti kau!', 'Tunggu selekoh depan!', 'Nasib je tu!', 'Tak lama tu!'];
/** They bumped you. */
export const RIVAL_BUMP_LINES = ['Tepi!', 'Ini line aku!', 'Rasakan!', 'Main kasar, jom!'];
/** You bumped them. */
export const RIVAL_BUMPED_LINES = ['Woi! Gila ke?', 'Kau tunggu!', 'Main kotor!', 'Siap kau!'];
/** They came off (or spun). */
export const RIVAL_CRASH_LINES = ['Alamak!', 'Tak guna!', 'Aduh!'];
/** Answering your shout. */
export const RIVAL_SHOUT_BACK = ['Cakap banyak!', 'Diam la!', 'Jumpa kat atas la!', 'Tengok siapa menang!'];
/** At the top, having beaten you. */
export const RIVAL_WIN_LINES = ['Juara Genting!', 'Teh tarik kau belanja!'];

// ---- round Sepang, instead of the lines about Genting and its climb

export const PLAYER_SEPANG_SHOUT_LINES = [
  'Tepi la, lembab!', 'Jumpa kat podium!', 'Bawak macam makcik!', 'Kau ingat ni jalan kampung ke?', 'Brek la bang!',
  'Tengok belakang!', 'Woi, laju sikit!', 'Lesen beli kat pasar malam ke?', 'Bye bye!',
];
export const PLAYER_SEPANG_PASS_LINES = ['Jumpa kat podium!', 'Bye!', 'Lambat!', 'Makan asap!'];
export const RIVAL_SEPANG_START_LINES = ['Jumpa kat garisan penamat!', 'Siapa kalah belanja teh tarik!', 'Jangan menangis nanti!', 'Sepang hari ni kita punya!', 'Ready? Pecut!'];
export const RIVAL_SEPANG_SHOUT_BACK = ['Cakap banyak!', 'Diam la!', 'Jumpa kat podium la!', 'Tengok siapa menang!'];
export const RIVAL_SEPANG_WIN_LINES = ['Juara Sepang!', 'Teh tarik kau belanja!'];

// ---- the traffic

/** You flashed and honked them out of a lane change. */
export const CANCEL_LINES = ['Ok ok, you dulu!', 'Aiyo, sabar la!', 'Hon apa?!', 'Gila punya budak!', 'Flash-flash apa?!'];
/** They cut in anyway. */
export const CUT_IN_LINES = ['Saya dah signal!', 'Jalan ni bukan you punya!', 'Tepi la!'];
/** Answering your shout. */
export const SHOUT_BACK_LINES = ['Apa kau cakap?!', 'Mari sini!', 'Pergi main jauh-jauh!', 'Lesen ada ke?', 'Ingat ni litar ke?'];
export const SHOUT_BACK_MEEK = ['Sorry, sorry…', 'Ok bang…', 'Ya, ya…'];
/** Raging: honking, chasing, trying to box you in. */
export const RAGE_LINES = ['Siap kau!', 'Berhenti tepi!', 'Aku kejar sampai atas!', 'Turun! Turun!', 'Jangan lari!', 'Aku dah rakam!'];
/** A raging driver giving up. */
export const GIVE_UP_LINES = ['Cis, laju gila!', 'Nasib baik kau!', 'Lain kali!'];
/** Stuck behind you while you dawdle in their lane. */
export const TAILGATE_LINES = ['Laju sikit!', 'Tepi la!', 'Jalan la bro!'];
/** A sports car flashing whoever is in its way. */
export const SPEEDER_LINES = ['Tepi! Tepi!', 'Lorong laju ni!', 'Masuk kiri la!', 'Bawa macam siput!'];
/** A lane hogger flashed from behind, not moving over. */
export const HOGGER_LINES = ['Saya ikut had laju!', 'Sabar la!', 'Nak cepat pergi mana?', 'Potong kiri la!'];
/** A lane hogger finally moving over. */
export const HOGGER_GIVE_IN_LINES = ['Ya la, ya la…', 'Pergi la, pergi!', 'Nak cepat sangat…'];
/** You flashed or honked them from behind in the left lane: they're staying put, go round on the right. */
export const GO_RIGHT_LINES = ['Potong kanan la!', 'Lorong kanan kosong tu!', 'Nak laju, ikut kanan!', 'Hon apa? Potong kanan la!'];
/** You scraped along their side. */
export const SCRAPED_LINES = ['Woi! Calar!', 'Buta ke?!', 'Tengok la jalan!'];
