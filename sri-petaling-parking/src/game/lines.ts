// Everything people say in the game, in one place: pedestrians, other drivers,
// jam drivers, bay savers and you. Each line is shown in a speech bubble and
// spoken with a pre-recorded voice (tools/voices/make-voices.ts reads this
// file and generates public/voices/). After changing a line, re-run that
// script, or the line is shown but falls back to the old babble sound.
//
// PLAYER_* lines are said by you (your own voice); everything else is said by
// passers-by and other drivers (a woman's or a man's voice, depending on who).

/**
 * How often people actually say something (0..1) when it could happen. They
 * always react (a bow, a fist, hurrying, stepping aside); this is just whether
 * words come with it, so the streets aren't a wall of chatter. Only one person
 * answers any one honk.
 */
export const TALK = {
  /** Someone you honk at (pedestrian, bay saver, slow driver, jam driver). */
  honked: 0.35,
  /** A pedestrian or slow driver another car honks at. */
  honkedByCar: 0.12,
  /** A tailgater honking at you from behind. */
  tailgater: 0.3,
  /** Another driver honking (at you, a double-parker, someone crossing…). */
  driverHonk: 0.25,
  /** You, shouting something when you honk… */
  player: 0.35,
  /** …and never more often than this (seconds). */
  playerGap: 4,
  /** A bay saver telling everyone the bay is taken: about this often while you're near (s). */
  saverAnnounce: 11,
  /** A motorbike honking at someone with their indicator on. */
  bikeSignal: 0.35,
};

// ---- Pedestrians (src/ai/pedestrians.ts)

export const SCOLD_LINES = [
  'Hoi! Hon apa?!', 'Sabar la!', 'Buta ke?!', 'Kurang ajar!', 'Aiyo, rush for what?', 'Tak sabar-sabar!',
  'Jalan bapak you ka?', 'Hon lagi, I ketuk kereta you!', 'Orang jalan kaki pun ada hak!', 'Eh hello, I walking ok!',
];
export const SORRY_LINES = [
  'Sorry, sorry!', 'Maaf ya!', 'Ops, sorry boss!', 'Paiseh, paiseh!', 'Ya ya, cepat cepat!', 'Sorry ah!', 'Maaf bang!', 'Okay okay, going!',
];
export const BUMP_LINES = ['ADUH!! Nak langgar orang ke?!', 'Woi! Buta ke?!', 'Aiyoyo, my leg!', 'Tengok la jalan!', 'Gila ke apa?!'];
export const NUDGE_RUDE = ['Eh eh eh!', 'Slow la!', 'Woi, careful!'];
export const NUDGE_POLITE = ['Oops!', 'Whoa, sorry!', 'Eh, sorry!'];
export const BLOCK_LINES = ['Block jalan pulak!', 'Move la, I nak lintas!', 'Aiyo, park in the middle ah?'];
// Headlight flashes. Stopped car flashing = "go ahead"; moving car = "coming through".
export const THANKS_LINES = ['Thank you!', 'Terima kasih!', 'Thanks boss!', 'Baik hati!', 'Thanks ya!'];
export const THANKS_RUDE = ['Ok.', 'Hmph, thanks.', 'Finally.'];
export const MAKE_WAY_LINES = ['Ok ok, you go first', 'Okay, okay!', 'Go la, go la', 'Sorry, you first'];
export const HURRY_LINES = ['Ya ya, cepat!', 'Sorry, going!', 'Ok, ok!'];
/** Given up waiting to cross. */
export const CANT_CROSS_LINES = ['Aiyo, so many cars!', 'Ish, tak boleh lintas!'];
export const DAZZLED_LINES = ['Silau la!', 'Flash-flash apa?!', 'Ish, my eyes!', 'Nampak la, nampak!'];

// ---- Other drivers (src/ai/traffic.ts)

// What drivers say when you flash your headlights at them.
export const FLASH_WRONGWAY = ['Shortcut je bro!', 'Apa flash-flash?!', 'Ok ok, relax!', 'Sekejap je!'];
export const FLASH_AHEAD = ['Sabar la!', 'Nak pass ke? Tunggu!', 'Relax bro…', 'Apa? Jalan sesak la!'];
export const FLASH_THANKS = ['Thanks boss!', 'Terima kasih!', 'Thank you ya!', 'Ok, keluar dulu!'];
// Slow drivers: muttering while they peer at the shops, and when they're honked at.
export const SLOW_PEER = ['Mana parking ni…', 'Penuh semua…', 'Eh, kosong ke tu?', 'Kedai mana tadi ya…', 'Slow-slow, cari parking…'];
export const SLOW_RUDE = ['Sabar la!', 'Hon apa? Cari parking ni!', 'Bukan lumba la!', 'Jalan sempit la!'];
export const SLOW_SORRY = ['Sorry, sorry!', 'Ok ok, jalan dah!', 'Maaf, cari parking!', 'Ya ya, cepat dah!'];

// ---- Drivers, passers-by and you (src/game/game.ts)

export const HONKER_LINES = ['Eh, move la!', 'Jalan la bro!', 'Aiyo, park or not?', 'Cepat sikit!', 'Green light already!', 'Ini jalan bapak you ka?'];
// What other drivers say (in speech bubbles over their cars).
export const BLOCKED_LINES = ['Oi! Gerak la!', 'Tidur ke?', 'Move la bro!', 'Jalan la!', 'Aiyo, block jalan pulak…'];
export const PED_HONK_LINES = ['Lintas cepat sikit!', 'Tengok kiri kanan la!', 'Aiyo, jalan la!'];
export const DP_LINES = ['Siapa park sini?!', 'Double park lagi!', 'Alihkan kereta la!'];
export const WRONGWAY_HONK_LINES = ['Bagi la jalan!', 'Shortcut je!', 'Tepi sikit!'];
export const STOLEN_LINES = ['Siapa cepat dia dapat!', 'Sorry bro, my spot!', 'Hehe, rezeki!'];
export const FOILED_LINES = ['Cis!', 'Aiya, kena potong…', 'Lain kali!'];
export const RETREAT_LINES = ['Ok lah, ok lah…', 'Aiyo, I reverse la', 'Sorry, sorry!'];
/** A wrong-way rider turning round (lines already recorded for the drivers above). */
export const BIKE_UTURN_LINES = ['Ok lah, ok lah…', 'Sorry, sorry!'];
export const RAMMED_LINES = ['Woi! Langgar kereta aku!', 'Buta ke?!', 'Aiyoyo, my car!', 'Bayar ganti rugi!', 'Tengok depan la!', 'Lesen beli ke?!'];
export const WITNESS_LINES = ['Eh! Kereta orang tu!', 'Aiyo, langgar kereta!', 'Woi, hati-hati la!', 'Siapa punya kereta tu?!'];
/** What you shout at someone standing in a bay saving it. */
export const PLAYER_SAVER_LINES = ['Tepi la!', 'Mana boleh chop-chop!', 'Jalan bukan you punya!', 'Ke tepi sikit!', 'Parking bukan untuk orang!'];
/** A bay saver's friend, as they pull into the bay. */
export const FRIEND_PARKED_LINES = ['Thanks bro, chop tempat!', 'Ngam-ngam!', 'Kawan I dah chop la!'];
/** What you shout at a slow driver crawling along in front of you when you honk. */
export const PLAYER_SLOW_LINES = ['Cepat sikit la!', 'Jalan la, uncle!', 'Gerak la!', 'Nak parking ke tak?!'];
/** What you shout at a wrong-way driver when you honk. */
export const PLAYER_WRONGWAY_LINES = ['Balik la! Wrong way!', 'Lawan arus! Undur!', 'One-way la bro!'];
/** What you shout at a double-parked car when you honk at it. */
export const PLAYER_DP_LINES = ['Tepi la!', 'Gerak la!', 'Jalan bukan you punya!', 'Ke tepi sikit!'];

// ---- Double-parkers' drivers (src/game/game.ts, src/ai/traffic.ts)

/** Back at their car after the honking, pulling out: the soft ones... */
export const DP_SORRY_LINES = ['Sorry, sorry!', 'Maaf ya!', 'Ops, sorry boss!', 'Okay okay, going!', 'Maaf bang!'];
/** ...and the stubborn ones, who held out as long as they could. */
export const DP_RUDE_LINES = ['Sabar la!', 'Relax bro…', 'Ok ok, relax!', 'Ya ya, cepat cepat!'];
/** Stopping in the lane with the hazards on to double-park, or shouting back from the shop when you honk. */
export const DP_STOP_LINES = ['Sekejap je!', 'Sekejap je bang!'];

// ---- Traffic jams: the lorry driver, the broken-down car, the two drivers in an accident (src/game/jams.ts)

export const JAM_LINES: Record<'lorry' | 'breakdown' | 'accident', string[][]> = {
  lorry: [['Sekejap je bang!', 'Lima minit je!', 'Tengah punggah barang ni!', 'Sabar la, kerja ni!']],
  breakdown: [['Kereta rosak la!', 'Tunggu tow truck!', 'Bateri kong…', 'Sorry ah, rosak!']],
  // The two drivers in an accident, taking turns.
  accident: [
    ['Kau brek mengejut!', 'Tengok la cermin!', 'Lampu brek you rosak ke?', 'Siapa nak bayar ni?'],
    ['You yang langgar I!', 'Insurance you la bayar!', 'Panggil polis!', 'Rapat sangat la you!'],
  ],
};

// ---- Bay savers (src/game/savers.ts)

export const HOLD_LINES: Record<'soft' | 'stubborn' | 'friend', string[]> = {
  soft: ['Sorry, ada orang nak park sini', 'Kawan saya nak masuk sini…', 'Eh, sini dah chop ya'],
  stubborn: ['Chop dah! Cari tempat lain!', 'Saya sampai dulu!', 'Tempat ni ada orang!', 'Jangan harap!'],
  friend: ['Kereta saya on the way!', 'Kawan saya dah dekat!', 'Dua minit je, dia sampai!', 'My car is coming!'],
};
export const HONKED_LINES: Record<'soft' | 'stubborn' | 'friend', string[]> = {
  soft: ['Eh, kejap la…', 'Alamak…', 'Aiyo, sekejap…'],
  stubborn: ['Hon la sampai esok!', 'Tak nak!', 'Apa hon-hon? Chop dah!', 'Saya tak gerak!', 'Tak nampak saya berdiri ke?'],
  friend: ['Kereta dah dekat la!', 'Sabar! Dia dah sampai simpang!', 'Kejap je, dia on the way!', 'Hon pun tak guna!'],
};
export const SHOOED_LINES: Record<'soft' | 'stubborn' | 'friend', string[]> = {
  soft: ['Ok ok, ambik la!', 'Sorry bang, park la!', 'Fine, fine, you park!'],
  stubborn: ['Ish! Ambik la, kedekut!', 'Fine! Kurang ajar!', 'Tak ada adab langsung!'],
  friend: ['Ish, kawan I marah nanti!', 'Fine! Dia pusing lagi la…', 'Aiyo, okay la okay!'],
};
export const GAVE_UP_LINES = ['Ish, lambat betul kawan ni…', 'Tak datang-datang, malas la', 'Hmph, pergi la'];
export const FRIEND_HERE_LINES = ['Sini! Sini!', 'Ha, sampai pun!', 'Masuk, masuk!'];
export const BEATEN_LINES = ['Eh! Itu tempat kawan I!', 'Tak malu ke?!', 'Kami chop dulu la!'];
export const FRIEND_LOST_LINES = ['Aiyo, dia tak jumpa jalan…', 'Dia pergi tempat lain pulak…'];

// ---- Motorbikes (src/ai/traffic.ts, src/game/game.ts)

/** A rider behind someone with their indicator on (they honk too). */
export const BIKE_SIGNAL_LINES = ['Signal apa lambat sangat?!', 'Nak belok ke tak?!', 'Belok la cepat!', 'Woi, cepat sikit belok!'];
/** A rider going the wrong way, told off (honk or flash): sure they're in the right. */
export const BIKE_WRONGWAY_LINES = ['Relax la bro, dekat je!', 'Motor boleh la!', 'Jalan ni semua orang punya!', 'Saya dah tepi la!', 'Apa masalah you?!'];
/** A rider who just took the bay you wanted. */
export const BIKE_STOLEN_LINES = ['Motor pun nak parking!', 'Muat je bro!', 'Hehe, sorry boss!'];

// ---- Drivers who got round you (src/ai/traffic.ts)

/** Cutting back in just in front of you after you sat in the middle of the road. */
export const CUT_IN_LINES = ['Tidur ke?!', 'Lembab betul!', 'Jalan bukan tempat berhenti!', 'Belajar drive dulu!'];
