// Everything people say in Rempit Run, in one place: you, the drivers you
// annoy, raging drivers and the riders sheltering under the flyovers. Each line
// shows in a speech bubble and is spoken with a pre-recorded voice
// (tools/voices/make-voices.ts reads this file and writes public/voices/).
// A line with no recording yet is shown, with a babble instead of a voice.
//
// PLAYER_* lines are said by you (your own voice); everything else by other
// road users (a woman's or a man's voice, depending on who).

/** How often people actually say something (0..1) when they could. They always react; this is whether words come with it. */
export const TALK = {
  /** A driver you kicked, mirrored, flashed or honked at. */
  victim: 0.75,
  /** A driver answering your shout. */
  shoutBack: 0.85,
  /** A raging driver, each time it honks at you. */
  raging: 0.5,
  /** A driver stuck behind you while you dawdle. */
  tailgater: 0.3,
  /** A speeder flashing whoever is dawdling in the fast lane in front of it (only near you). */
  speeder: 0.3,
  /** A lane hogger answering back when it's flashed (only near you). */
  hogger: 0.5,
  /** A rider under a flyover as you blast past in the rain. */
  shelter: 0.5,
};

// ---- you (Space to shout; and what you say when things happen)

export const PLAYER_SHOUT_LINES = [
  'Bawak kereta macam siput!', 'Lesen beli kat pasar malam ke?', 'Tepi la, lembab!', 'Jalan ni bapak you punya ke?',
  'Signal tu hiasan ke?', 'Bang, gear dua ke?', 'Kereta kecik pun nak berlagak!', 'Cermin tu buat apa?',
  'Pandu ke tidur?', 'Woi, laju sikit!', 'Kereta besar, otak kecik!', 'Slow lane kat kiri la!',
];
export const PLAYER_KICK_LINES = ['Ambik ni!', 'Hiyaaa!', 'Rasakan!'];
export const PLAYER_MIRROR_LINES = ['Cermin terbang!', 'Ops, sorry bos!', 'Tak sengaja!'];
export const PLAYER_ESCAPE_LINES = ['Bye bye!', 'Kejar la kalau boleh!', 'Lambat!'];
export const PLAYER_CRASH_LINES = ['Aduh!', 'Mak!', 'Tolong!'];

// ---- other drivers

/** You flashed and honked them out of a lane change. */
export const CANCEL_LINES = ['Ok ok, you dulu!', 'Aiyo, sabar la!', 'Hon apa?!', 'Gila punya rempit!', 'Flash-flash apa?!'];
/** They cut in anyway. */
export const CUT_IN_LINES = ['Saya dah signal!', 'Jalan ni bukan you punya!', 'Tepi la!'];
/** You kicked their door. */
export const KICKED_LINES = ['Woi! Kereta aku!', 'Kurang ajar!', 'Aiyoyo, my door!', 'Bayar ganti rugi!', 'Siaplah kau!'];
/** You took their mirror off. */
export const MIRROR_LINES = ['Cermin aku!', 'Woi! Patah dah!', 'Aiyo, baru tukar!', 'Berhenti! Berhenti!'];
/** Answering your shout. */
export const SHOUT_BACK_LINES = ['Apa kau cakap?!', 'Mak kau!', 'Mari sini!', 'Rempit bodoh!', 'Pergi main jauh-jauh!', 'Lesen ada ke?'];
export const SHOUT_BACK_MEEK = ['Sorry, sorry…', 'Ok bang…', 'Ya, ya…'];
/** Raging: honking, chasing, trying to box you in. */
export const RAGE_LINES = ['Siap kau!', 'Berhenti tepi!', 'Aku kejar sampai KL!', 'Turun! Turun!', 'Jangan lari!', 'Aku dah rakam!'];
/** A raging driver giving up. */
export const GIVE_UP_LINES = ['Cis, laju gila!', 'Nasib baik kau!', 'Lain kali!'];
/** Stuck behind you while you dawdle in their lane. */
export const TAILGATE_LINES = ['Laju sikit!', 'Tepi la!', 'Jalan la bro!', 'Ini highway la!'];
/** A speeder flashing whoever is in its way in the fast lane. */
export const SPEEDER_LINES = ['Tepi! Tepi!', 'Lorong laju ni!', 'Masuk kiri la!', 'Bawa macam siput!'];
/** A lane hogger flashed from behind, not moving over. */
export const HOGGER_LINES = ['Saya ikut had laju!', 'Sabar la!', 'Nak cepat pergi mana?', 'Potong kiri la!'];
/** You scraped along their side. */
export const SCRAPED_LINES = ['Woi! Calar!', 'Buta ke?!', 'Tengok la jalan!'];
/** Shouting back at a kick from a lorry driver. */
export const LORRY_LINES = ['Berani kau?!', 'Budak-budak!', 'Pergi balik rumah!'];

// ---- riders sheltering under the flyovers in the rain

export const SHELTER_LINES = ['Woi, hujan ni!', 'Slow la, licin!', 'Berhenti la dulu!', 'Basah kuyup nanti!', 'Gila ke, hujan lebat!'];
export const SHELTER_SHOUT_BACK = ['Sibuk je!', 'Kau tu basah!', 'Kami tunggu hujan berhenti la!'];
/** Another rider you tried to kick. */
export const BIKER_LINES = ['Eh, sesama rempit!', 'Woi, geng la!', 'Kenapa ni bro?'];
