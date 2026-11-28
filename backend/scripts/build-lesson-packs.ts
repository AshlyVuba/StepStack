import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AnthropicLlm, MockBuildLlm, type Llm } from "../src/modules/translation/llm.js";
import { LANGUAGES, PROMPT_VERSION, SUPPORTED_LANG_CODES, systemPrompt, userMessage, type LangCode } from "../src/modules/translation/prompt.js";
import { protect, restore, verifySyntaxLock } from "../src/modules/translation/protect.js";
import { sanitize } from "../src/modules/translation/sanitize.js";
import type { LessonPack, LocalizedLesson, LocalizedUiStrings, PackManifest } from "../src/modules/translation/packs.js";

interface MasterTextBlock {
  title: string;
  body: string;
  hint: string;
  microConcept?: string;
}

interface MasterExercise {
  id: string;
  translationStatus?: Record<string, string>;
  text: Record<string, MasterTextBlock>;
}

type MasterExercisesFile = Record<string, MasterExercise[]>;

/** 15-second micro-concepts per lesson (syntax-locked formulas/code/SARS codes stay in English). */
const MICRO_CONCEPTS: Record<string, Partial<Record<LangCode, string>> & { en: string }> = {
  f1: {
    en: "15s concept: Keyboard shortcuts like ctrl+c copy selected text without lifting your hands off the keys.",
    zu: "Umqondo we-15s: Izinqamuleli zekhibhodi njengo-ctrl+c zikopisha umbhalo ngokushesha ngaphandle kokusebenzisa igundane.",
    af: "15s-konsep: Sleutelbordkortpaaie soos ctrl+c kopieer gekose teks vinnig sonder om die muis te gebruik.",
  },
  f2: {
    en: "15s concept: A file extension like .docx tells Windows which program opens your saved document.",
    zu: "Umqondo we-15s: Isandiso sefayela njengo-.docx sitshela i-Windows ukuthi yiluphi uhlelo oluvula idokhumenti yakho.",
    af: "15s-konsep: ’n Lêeruitbreiding soos .docx sê vir Windows watter program jou gestoorde dokument moet oopmaak.",
  },
  f3: {
    en: "15s concept: A clear work email always has a subject line, polite greeting, key dates, reason, cover plan, and sign-off.",
    zu: "Umqondo we-15s: I-imeyili yomsebenzi ecacile inesihloko, ukubingelela, izinsuku, isizathu, ozobambela, nokuvalelisa.",
    af: "15s-konsep: ’n Duidelike werk-e-pos het altyd ’n onderwerp, groet, datums, rede, waarnemingsplan en afsluiting.",
  },
  w1: {
    en: "15s concept: Every Excel formula starts with = and SUM(A1:A5) adds every cell in the range automatically.",
    zu: "Umqondo we-15s: Yonke ifomula ye-Excel iqala ngo-= futhi u-SUM(A1:A5) uhlanganisa wonke amangqamuzana akulelo banga.",
    af: "15s-konsep: Elke Excel-formule begin met = en SUM(A1:A5) tel outomaties elke sel in die reeks bymekaar.",
  },
  w2: {
    en: "15s concept: AVERAGE(B2:B10) adds the values in B2:B10 and divides by how many numbers are in that range.",
    zu: "Umqondo we-15s: U-AVERAGE(B2:B10) uhlanganisa amanani ku-B2:B10 bese uhlukanisa ngenani lawo ukuthola isilinganiso.",
    af: "15s-konsep: AVERAGE(B2:B10) tel die waardes in B2:B10 bymekaar en deel deur die aantal getalle in die reeks.",
  },
  w3: {
    en: "15s concept: Combine SUM, subtraction (=B2-B7), and IF formulas so a shop budget updates automatically when costs change.",
    zu: "Umqondo we-15s: Hlanganisa u-SUM, ukususa (=B2-B7), no-IF ukuze isabelomali sesitolo sizishintshe uma izindleko zishintsha.",
    af: "15s-konsep: Kombineer SUM, aftrekking (=B2-B7) en IF sodat ’n winkelbegroting outomaties opdateer.",
  },
  d1: {
    en: "15s concept: In Python, print() displays text on screen, and words inside quotes are called strings.",
    zu: "Umqondo we-15s: Ku-Python, u-print() ubonisa umbhalo esikrinini, futhi amagama aphakathi kwezicaphuno abizwa ngama-strings.",
    af: "15s-konsep: In Python vertoon print() teks op die skerm, en woorde tussen aanhalingstekens word stringe genoem.",
  },
  d2: {
    en: "15s concept: A Python for loop like for i in range(...): repeats an action a fixed number of times.",
    zu: "Umqondo we-15s: I-loop ye-Python njengo-for i in range(...): iphinda isenzo izikhathi ezithile ngokuzenzakalelayo.",
    af: "15s-konsep: ’n Python for-lus soos for i in range(...): herhaal ’n aksie ’n vasgestelde aantal kere.",
  },
  d3: {
    en: "15s concept: Pair a for loop with an if condition and a counter starting at 0 to count matching items in a list.",
    zu: "Umqondo we-15s: Hlanganisa i-for loop nesitatimende se-if nesibali esiqala ku-0 ukuze ubale izinto ezihlangabezana nombandela.",
    af: "15s-konsep: Kombineer ’n for-lus met ’n if-stelling en ’n teller by 0 om passende items in ’n lys te tel.",
  },
  fin1: {
    en: "15s concept: Total household costs with =SUM(B3:B7) and subtract from Rand income (=B2-B8) to see money left each month.",
    zu: "Umqondo we-15s: Hlanganisa izindleko ngo-=SUM(B3:B7) bese ususa emholweni (=B2-B8) ukuze ubone imali esele nyanga zonke.",
    af: "15s-konsep: Tel huishoudelike koste op met =SUM(B3:B7) en trek dit van inkomste af (=B2-B8) vir jou maandelikse balans.",
  },
  fin2: {
    en: "15s concept: Simple interest is Principal x Rate x Years (=B2*B3*B4); total repayment adds interest to the principal (=B2+B5).",
    zu: "Umqondo we-15s: Inzalo elula ngu-Principal x Rate x Years (=B2*B3*B4); ukukhokha konke kuhlanganisa imali nenzalo (=B2+B5).",
    af: "15s-konsep: Enkelvoudige rente is Hoofsom x Koers x Jare (=B2*B3*B4); totale terugbetaling tel rente by (=B2+B5).",
  },
  fin3: {
    en: "15s concept: A South African SARS tax reference number has 10 digits, and you must never share your eFiling password or OTP.",
    zu: "Umqondo we-15s: Inombolo yentela ye-SARS inamadijithi ayi-10, futhi ungalinge wabelane ngephasiwedi yakho ye-eFiling noma i-OTP.",
    af: "15s-konsep: ’n SARS-belastingverwysingsnommer het 10 syfers, en jy moet nooit jou eFiling-wagwoord of OTP deel nie.",
  },
  fin4: {
    en: "15s concept: Your employer IRP5 uses SARS codes like 3601 (gross salary), 4102 (PAYE), and 4005 (medical) to fill your ITR12.",
    zu: "Umqondo we-15s: I-IRP5 yomqashi isebenzisa amakhodi e-SARS afana no-3601 (umholo), 4102 (i-PAYE), no-4005 (ezokwelapha) ku-ITR12.",
    af: "15s-konsep: Jou werkgewer se IRP5 gebruik SARS-kodes soos 3601 (bruto salaris), 4102 (LBS) en 4005 (medies) vir jou ITR12.",
  },
};

/** Localized UI strings for all 11 official South African languages. */
const UI_STRINGS: Record<LangCode, LocalizedUiStrings> = {
  en: {
    greeting: "Welcome", logout: "Log out",
    heroEyebrow: "A little progress, every day",
    heroDesc: "Build your digital confidence, discover new skills and open doors to your future — one step at a time.",
    setupTitle: "Let's get you set up 👋", setupSub: "Where will you be learning today?",
    ownDevice: "My own device", sharedDevice: "A shared device", letsGo: "Let's go →",
    footnote: "Made for every learner, everywhere in South Africa 🇿🇦",
    back: "← Back", aboutYou: "About you", barriersTitle: "The 4 barriers",
    goalsTitle: "What would you like to achieve?", buildPath: "Build my learning path →",
    readyStep: "Ready for your next step?", bestNextStep: "YOUR BEST NEXT STEP",
    startPathway: "Start this pathway →", dailyStep: "YOUR DAILY STEP", continueLearning: "Continue learning →",
    yourSelections: "Learning options based on your goals", recommendedActivity: "Today's recommended activity",
    startBtn: "Start →", exploreMore: "Choose your next step", viewAll: "View all →", achievements: "Achievements",
    backToDashboard: "← Back to dashboard", backToPathway: "← Back to pathway",
    startFirstLesson: "Start first lesson ▶", lessonPreview: "Lesson preview",
    practiceEyebrow: "PRACTISE BY DOING", microConceptLabel: "15-SECOND MICRO-CONCEPT",
    yourAnswer: "Your answer", checkAnswer: "Check answer", checkTyping: "Check typing",
    comingSoon: "This lesson is part of the learning path. Interactive practice for it is coming soon.",
    offlineNote: "You are offline. Saved practice can sync when you reconnect.",
    pathways: {
      foundational: { title: "Typing & Computer Basics", description: "Build confidence through typing, mouse skills and essential computer tasks." },
      workplace: { title: "Workplace Ready", description: "Develop practical digital skills for jobs, studies and professional life." },
      developer: { title: "Developer Mode", description: "Learn programming logic and create real projects from scratch." },
      upskill: { title: "Upskill & Training", description: "Explore short courses, certifications and career-focused training." },
      finance: { title: "Financial Literacy", description: "Budget in Rand, calculate loan interest and practise safe offline SARS eFiling." },
    },
  },
  zu: {
    greeting: "Sawubona", logout: "Phuma",
    heroEyebrow: "Inqubekela phambili encane, nsuku zonke",
    heroDesc: "Yakha ukuzethemba kwedijithali, thola amakhono amasha uvule iminyango yekusasa lakho — igxathu negxathu.",
    setupTitle: "Asikuhlelele 👋", setupSub: "Uzofundela kuphi namuhla?",
    ownDevice: "Idivayisi yami", sharedDevice: "Idivayisi eyabelwanayo", letsGo: "Asihambe →",
    footnote: "Yenzelwe bonke abafundi, yonke indawo eNingizimu Afrika 🇿🇦",
    back: "← Emuva", aboutYou: "Ngawe", barriersTitle: "Izithiyo ezi-4",
    goalsTitle: "Ufisa ukuzuzani?", buildPath: "Yakha indlela yami yokufunda →",
    readyStep: "Usulungele igxathu elilandelayo?", bestNextStep: "IGXATHU LAKHO ELILANDELAYO",
    startPathway: "Qala le ndlela →", dailyStep: "IGXATHU LAKHO LANSUKU ZONKE", continueLearning: "Qhubeka nokufunda →",
    yourSelections: "Izinketho zokufunda ngokwemigomo yakho", recommendedActivity: "Umsebenzi onconyiwe wanamuhla",
    startBtn: "Qala →", exploreMore: "Khetha igxathu elilandelayo", viewAll: "Buka konke →", achievements: "Izimpumelelo",
    backToDashboard: "← Buyela kudeshibhodi", backToPathway: "← Buyela endleleni",
    startFirstLesson: "Qala isifundo sokuqala ▶", lessonPreview: "Ukubuka izifundo",
    practiceEyebrow: "FUNDA NGOKWENZA", microConceptLabel: "UMQONDO OMFINYANE WE-15s",
    yourAnswer: "Impendulo yakho", checkAnswer: "Hlola impendulo", checkTyping: "Hlola ukuthayipha",
    comingSoon: "Lesi sifundo siyingxenye yendlela yokufunda. Ukuzilolonga kuyeza maduze.",
    offlineNote: "Awuxhumekile ku-inthanethi. Umsebenzi olondoloziwe uzovumelaniswa uma usuxhumekile.",
    pathways: {
      foundational: { title: "Ukuthayipha Nezisekelo Zekhompyutha", description: "Yakha ukuzethemba ngokuthayipha, igundane namakhono ayisisekelo ekhompyutha." },
      workplace: { title: "Ukulungela Umsebenzi", description: "Thuthukisa amakhono edijithali omsebenzi, izifundo ne-Excel." },
      developer: { title: "Imodi Yombhali Wekhodi", description: "Funda umqondo wokubhala ikhodi ye-Python wakhe amaphrojekthi." },
      upskill: { title: "Ukucija Amakhono Nokuqeqeshwa", description: "Hlola izifundo ezimfushane, izitifiketi nokuqeqeshelwa umsebenzi." },
      finance: { title: "Ulwazi Lwezezimali", description: "Hlela isabelomali nge-Rand, bala inzalo yemalimboleko uzilolonge i-SARS eFiling ungaxhumekile." },
    },
  },
  xh: {
    greeting: "Molo", logout: "Phuma",
    heroEyebrow: "Inkqubela encinci, imihla ngemihla",
    heroDesc: "Yakha ukuzithemba kwedijithali, fumana izakhono ezitsha uvule iingcango zekamva lakho — inyathelo ngenyathelo.",
    setupTitle: "Masikucwangcisele 👋", setupSub: "Uza kufundela phi namhlanje?",
    ownDevice: "Isixhobo sam", sharedDevice: "Isixhobo esabelwanayo", letsGo: "Masiye →",
    footnote: "Yenzelwe bonke abafundi, kuyo yonke iMzantsi Afrika 🇿🇦",
    back: "← Emva", aboutYou: "Ngawe", barriersTitle: "Imiqobo emi-4",
    goalsTitle: "Ufuna ukuzuza ntoni?", buildPath: "Yakha indlela yam yokufunda →",
    readyStep: "Ukulungele inyathelo elilandelayo?", bestNextStep: "INYATHELO LAKHO ELILANDELAYO",
    startPathway: "Qala le ndlela →", dailyStep: "INYATHELO LAKHO LEMIHLA NGEMIHLA", continueLearning: "Qhubeka ufunda →",
    yourSelections: "Iindlela zokufunda ngokweenjongo zakho", recommendedActivity: "Umsebenzi ocetyiswayo wanamhlanje",
    startBtn: "Qala →", exploreMore: "Khetha inyathelo elilandelayo", viewAll: "Jonga konke →", achievements: "Impumelelo",
    backToDashboard: "← Buyela kwideshibhodi", backToPathway: "← Buyela endleleni",
    startFirstLesson: "Qala isifundo sokuqala ▶", lessonPreview: "Umboniso wezifundo",
    practiceEyebrow: "ZIQHELISE NGOKWENZA", microConceptLabel: "INGCAMANGO YE-15s",
    yourAnswer: "Impendulo yakho", checkAnswer: "Khangela impendulo", checkTyping: "Khangela ukuchwetheza",
    comingSoon: "Esi sifundo siyinxalenye yendlela yokufunda. Uziqheliso luyeza kungekudala.",
    offlineNote: "Awunalo uqhagamshelo. Umsebenzi ogciniweyo uza kuhambelana xa uphinde waqhagamshela.",
    pathways: {
      foundational: { title: "Ukuchwetheza Neziseko Zekhompyutha", description: "Yakha ukuzithemba ngokuchwetheza, imouse neziseko zekhompyutha." },
      workplace: { title: "Ukulungela Umsebenzi", description: "Phuhlisa izakhono zedijithali zomsebenzi, izifundo ne-Excel." },
      developer: { title: "Imowudi yoMphuhlisi", description: "Funda ulwazi lwekhowudi ye-Python uze wakhe iiprojekthi." },
      upskill: { title: "Ukuphucula Izakhono", description: "Jonga izifundo ezimfutshane, izatifikethi noqeqesho lomsebenzi." },
      finance: { title: "Ulwazi lwezeMali", description: "Yenza uhlahlo lwabiwo-mali nge-Rand, bala inzala uziqhelise i-SARS eFiling ngaphandle kwe-intanethi." },
    },
  },
  af: {
    greeting: "Welkom", logout: "Meld af",
    heroEyebrow: "’n Bietjie vordering, elke dag",
    heroDesc: "Bou jou digitale selfvertroue, ontdek nuwe vaardighede en maak deure na jou toekoms oop — een stap op ’n slag.",
    setupTitle: "Kom ons stel jou op 👋", setupSub: "Waar gaan jy vandag leer?",
    ownDevice: "My eie toestel", sharedDevice: "’n Gedeelde toestel", letsGo: "Kom ons gaan →",
    footnote: "Gemaak vir elke leerder, oral in Suid-Afrika 🇿🇦",
    back: "← Terug", aboutYou: "Oor jou", barriersTitle: "Die 4 struikelblokke",
    goalsTitle: "Wat wil jy graag bereik?", buildPath: "Bou my leerpad →",
    readyStep: "Gereed vir jou volgende stap?", bestNextStep: "JOU BESTE VOLGENDE STAP",
    startPathway: "Begin hierdie pad →", dailyStep: "JOU DAAGLIKSE STAP", continueLearning: "Gaan voort met leer →",
    yourSelections: "Leeropsies gebaseer op jou doelwitte", recommendedActivity: "Vandag se aanbevole aktiwiteit",
    startBtn: "Begin →", exploreMore: "Kies jou volgende stap", viewAll: "Sien alles →", achievements: "Prestasies",
    backToDashboard: "← Terug na paneelbord", backToPathway: "← Terug na leerpad",
    startFirstLesson: "Begin eerste les ▶", lessonPreview: "Lesoorsig",
    practiceEyebrow: "OEFEN DEUR TE DOEN", microConceptLabel: "15-SEKONDE MIKRO-KONSEP",
    yourAnswer: "Jou antwoord", checkAnswer: "Toets antwoord", checkTyping: "Toets tikwerk",
    comingSoon: "Hierdie les is deel van die leerpad. Interaktiewe oefening kom binnekort.",
    offlineNote: "Jy is vanlyn. Gestoorde oefeninge sinkroniseer wanneer jy weer koppel.",
    pathways: {
      foundational: { title: "Tikwerk & Rekenaarbasiese", description: "Bou selfvertroue met tikwerk, muisbeheer en basiese rekenaartake." },
      workplace: { title: "Werkplekgereed", description: "Ontwikkel praktiese digitale vaardighede vir werk, studies en Excel." },
      developer: { title: "Ontwikkelaarmodus", description: "Leer programmeringslogika in Python en bou regte projekte." },
      upskill: { title: "Vaardighede & Opleiding", description: "Verken kortkursusse, sertifikate en loopbaangerigte opleiding." },
      finance: { title: "Finansiële Geletterdheid", description: "Begroting in Rand, leningsrente en veilige vanlyn SARS eFiling-oefening." },
    },
  },
  nso: {
    greeting: "Thobela", logout: "Tšwa",
    heroEyebrow: "Tšwelopele e nyenyane, letšatši le lengwe le le lengwe",
    heroDesc: "Aga boitshepo bja titšithale, ithute mabokgoni a mafsa gomme o bule mejako ya bokamoso bja gago — kgato ka kgato.",
    setupTitle: "A re go lokišetše 👋", setupSub: "O tla be o ithutela kae lehono?",
    ownDevice: "Sedirišwa sa ka", sharedDevice: "Sedirišwa sa go abelanwa", letsGo: "A re ye →",
    footnote: "E diretšwe moithuti yo mongwe le yo mongwe mo Afrika Borwa 🇿🇦",
    back: "← Morago", aboutYou: "Ka ga wena", barriersTitle: "Mapheko a 4",
    goalsTitle: "O rata go fihlelela eng?", buildPath: "Aga tsela ya ka ya go ithuta →",
    readyStep: "O loketše kgato ye e latelago?", bestNextStep: "KGATO YA GAGO YE E LATELAGO",
    startPathway: "Thoma tsela ye →", dailyStep: "KGATO YA LETŠATŠI", continueLearning: "Tšwela pele go ithuta →",
    yourSelections: "Dikgetho tša go ithuta go ya ka maikemišetšo a gago", recommendedActivity: "Mošomo wo o šišinywago lehono",
    startBtn: "Thoma →", exploreMore: "Kgetha kgato ye e latelago", viewAll: "Bona ka moka →", achievements: "Diphihlelelo",
    backToDashboard: "← Boela go tešepoto", backToPathway: "← Boela tseleng",
    startFirstLesson: "Thoma thuto ya mathomo ▶", lessonPreview: "Pono ya dithuto",
    practiceEyebrow: "ITHUTE KA GO DIRA", microConceptLabel: "KGOPOLO YA 15s",
    yourAnswer: "Karabo ya gago", checkAnswer: "Hlola karabo", checkTyping: "Hlola go tlanya",
    comingSoon: "Thuto ye ke karolo ya tsela ya go ithuta. Boitlwaetšo bo etla kgauswinyane.",
    offlineNote: "Ga o na inthanete. Mošomo wo o bolokilwego o tla nyalelana ge o boela inthaneteng.",
    pathways: {
      foundational: { title: "Go Tlanya le Metheo ya Khomphutha", description: "Aga boitshepo ka go tlanya, legotlo le mešomo ya motheo ya khomphutha." },
      workplace: { title: "Go Lokela Mošomo", description: "Hlabolla mabokgoni a titšithale a mošomo, dithuto le Excel." },
      developer: { title: "Mokgwa wa Mohlabolli", description: "Ithute mabokgoni a go ngwala khoutu ya Python le diprotšeke." },
      upskill: { title: "Go Katološa Mabokgoni", description: "Nyakišiša dithuto tše kopana, ditifikeiti le tlhahlo ya mošomo." },
      finance: { title: "Tsebo ya Ditšhelete", description: "Tekanyetšo ka Rand, tswalo ya kadimo le boitlwaetšo bja SARS eFiling ntle le inthanete." },
    },
  },
  tn: {
    greeting: "Dumela", logout: "Tswa",
    heroEyebrow: "Tswelelopele e nnye, letsatsi le lengwe le le lengwe",
    heroDesc: "Aga boitshepo jwa dijithale, ithute bokgoni jo bošwa mme o bule dikgoro tsa bokamoso — kgato ka kgato.",
    setupTitle: "A re go baakanyetse 👋", setupSub: "O tla bo o ithutela kae gompieno?",
    ownDevice: "Sedirisiwa sa me", sharedDevice: "Sedirisiwa se se abelanwang", letsGo: "A re ye →",
    footnote: "E diretswe moithuti mongwe le mongwe mo Aforika Borwa 🇿🇦",
    back: "← Morago", aboutYou: "Ka ga wena", barriersTitle: "Dikgoreletsi tse 4",
    goalsTitle: "O batla go fitlhelela eng?", buildPath: "Aga tsela ya me ya go ithuta →",
    readyStep: "A o ipaakanyeditse kgato e e latelang?", bestNextStep: "KGATO YA GAGO E E LATELANG",
    startPathway: "Simolola tsela e →", dailyStep: "KGATO YA LETSATSI", continueLearning: "Tswelela o ithuta →",
    yourSelections: "Ditlhopho tsa go ithuta go ya ka maikaelelo", recommendedActivity: "Tiro e e atlenegisitsweng gompieno",
    startBtn: "Simolola →", exploreMore: "Tlhopha kgato e e latelang", viewAll: "Bona tsotlhe →", achievements: "Diphitlhelelo",
    backToDashboard: "← Boela kwa tesebotong", backToPathway: "← Boela tseleng",
    startFirstLesson: "Simolola thuto ya ntlha ▶", lessonPreview: "Pono ya dithuto",
    practiceEyebrow: "ITHUTE KA GO DIRA", microConceptLabel: "KGOPOLO YA 15s",
    yourAnswer: "Karabo ya gago", checkAnswer: "Tlhola karabo", checkTyping: "Tlhola go tlanya",
    comingSoon: "Thuto e ke karolo ya tsela ya go ithuta. Boikatiso bo tla goroga mo bogautshwaneng.",
    offlineNote: "Ga o mo inthaneteng. Tiro e e bolokilweng e tla golagana fa o boela mo inthaneteng.",
    pathways: {
      foundational: { title: "Go Tlanya le Metheo ya Khomphutha", description: "Aga boitshepo ka go tlanya, legotlo le ditiro tsa motheo tsa khomphutha." },
      workplace: { title: "Go Siama ga Tiro", description: "Godisa bokgoni jwa dijithale jwa tiro, dithuto le Excel." },
      developer: { title: "Mokgwa wa Modiri wa Khoutu", description: "Ithute go kwala khoutu ya Python le go aga diporojeke." },
      upskill: { title: "Go Oketsa Bokgoni", description: "Batlisisa dithuto tse dikhutshwane, ditifikeiti le katiso ya tiro." },
      finance: { title: "Kitso ya Ditšhelete", description: "Tekanyetsokabo ka Rand, morokotso wa kadimo le boikatiso jwa SARS eFiling ntle le inthanete." },
    },
  },
  st: {
    greeting: "Dumela", logout: "Tswa",
    heroEyebrow: "Tswelopele e nyenyane, letsatsi le letsatsi",
    heroDesc: "Aha boitshepo ba dijithale, fumana bokgoni bo botjha mme o bule menyako ya bokamoso — mohato ka mohato.",
    setupTitle: "Ha re o lokisetse 👋", setupSub: "O tla ithutela hokae kajeno?",
    ownDevice: "Sesebediswa sa ka", sharedDevice: "Sesebediswa se arolelanwang", letsGo: "Ha re ye →",
    footnote: "E etseditswe moithuti e mong le e mong Afrika Borwa 🇿🇦",
    back: "← Morao", aboutYou: "Ka wena", barriersTitle: "Ditshita tse 4",
    goalsTitle: "O batla ho fihlella eng?", buildPath: "Aha tsela ya ka ya ho ithuta →",
    readyStep: "Na o loketse mohato o latelang?", bestNextStep: "MOHATO WA HAO O LATELANG",
    startPathway: "Qala tsela ena →", dailyStep: "MOHATO WA LETSATSI", continueLearning: "Tswela pele ho ithuta →",
    yourSelections: "Dikgetho tsa ho ithuta ho ya ka dipakane", recommendedActivity: "Mosebetsi o kgothalletswang kajeno",
    startBtn: "Qala →", exploreMore: "Kgetha mohato o latelang", viewAll: "Sheba tsohle →", achievements: "Diphihlello",
    backToDashboard: "← Kgutlela ho deshboto", backToPathway: "← Kgutlela tseleng",
    startFirstLesson: "Qala thuto ya pele ▶", lessonPreview: "Pono ya dithuto",
    practiceEyebrow: "ITHUTE KA HO ETSA", microConceptLabel: "MOHOPOLO WA 15s",
    yourAnswer: "Karabo ya hao", checkAnswer: "Hlahloba karabo", checkTyping: "Hlahloba ho thaepa",
    comingSoon: "Thuto ena ke karolo ya tsela ya ho ithuta. Boikoetliso bo tla tla haufinyane.",
    offlineNote: "Ha o inthaneteng. Mosebetsi o bolokilweng o tla nyallana ha o kgutlela inthaneteng.",
    pathways: {
      foundational: { title: "Ho Thaepa le Metheo ya Khomphutha", description: "Aha boitshepo ka ho thaepa, toeba le mesebetsi ya motheo ya khomphutha." },
      workplace: { title: "Ho Lokela Mosebetsi", description: "Ntlafatsa bokgoni ba dijithale ba mosebetsi, dithuto le Excel." },
      developer: { title: "Mokgwa wa Mohlahisi", description: "Ithute mohopolo wa ho ngola khoutu ya Python le diporojeke." },
      upskill: { title: "Ho Ntlafatsa Bokgoni", description: "Hlahloba dithuto tse kgutshwane, disetifikeiti le kwetliso ya mosebetsi." },
      finance: { title: "Tsebo ya Ditjhelete", description: "Tekanyetso ka Rand, tswala ya kadimo le boikoetliso ba SARS eFiling ntle le inthanete." },
    },
  },
  ts: {
    greeting: "Avuxeni", logout: "Huma",
    heroEyebrow: "Nhluvuko lowuntsongo, siku na siku",
    heroDesc: "Aka ku titshemba ka xidijithali, dyondza vutshila byintshwa u pfula tinyangwa ta vumundzuku — goza hi goza.",
    setupTitle: "A hi ku lunghisele 👋", setupSub: "U ta dyondzela kwihi namuntlha?",
    ownDevice: "Xitirhisiwa xa mina", sharedDevice: "Xitirhisiwa lexi avelaniwaka", letsGo: "A hi fambeni →",
    footnote: "Xi endleriwe mudyondzi un'wana na un'wana eAfrika-Dzonga 🇿🇦",
    back: "← Ndzhaku", aboutYou: "Hi wena", barriersTitle: "Swipimelo swa 4",
    goalsTitle: "U lava ku fikelela yini?", buildPath: "Aka ndlela ya mina yo dyondza →",
    readyStep: "U lunghekele goza leri landzelaka?", bestNextStep: "GOZA RA WENA LERI LANDZELAKA",
    startPathway: "Sungula ndlela leyi →", dailyStep: "GOZA RA SIKU", continueLearning: "Yisa emahlweni u dyondza →",
    yourSelections: "Tindlela to dyondza hi ku ya hi swikongomelo", recommendedActivity: "Ntirho lowu bumabumeriwaka namuntlha",
    startBtn: "Sungula →", exploreMore: "Hlawula goza leri landzelaka", viewAll: "Vona hinkwaswo →", achievements: "Swikumiwa",
    backToDashboard: "← Tlhelela eka dexibodo", backToPathway: "← Tlhelela endleleni",
    startFirstLesson: "Sungula dyondzo yo sungula ▶", lessonPreview: "Xikombiso xa tidyondzo",
    practiceEyebrow: "DYONDZA HI KU ENDLA", microConceptLabel: "MIEHLEKETO YA 15s",
    yourAnswer: "Nhlamulo ya wena", checkAnswer: "Kambela nhlamulo", checkTyping: "Kambela ku thayipa",
    comingSoon: "Dyondzo leyi i xiphemu xa ndlela yo dyondza. Vutitoloveti byi ta fika ku nga ri khale.",
    offlineNote: "A wu na inthanete. Ntirho lowu hlayisiweke wu ta hlanganisiwa loko u tlhelela eka inthanete.",
    pathways: {
      foundational: { title: "Ku Thayipa na Masungulo ya Khompyuta", description: "Aka ku titshemba hi ku thayipa, kondlo na mitirho ya masungulo ya khompyuta." },
      workplace: { title: "Ku Lunghekela Ntirho", description: "Kuriša vutshila bya xidijithali bya ntirho, tidyondzo na Excel." },
      developer: { title: "Xiyimo xa Muhluvukisi", description: "Dyondza ku tsala khodi ya Python u aka tiphurojeke." },
      upskill: { title: "Ku Engetela Vutshila", description: "Kambisisa tikhozi to koma, switifiketi na vuleteri bya ntirho." },
      finance: { title: "Vutivi bya Timali", description: "Mpimanyeto hi Rand, ntswalo wa xikweleti na vutitoloveti bya SARS eFiling handle ka inthanete." },
    },
  },
  ss: {
    greeting: "Sawubona", logout: "Phuma",
    heroEyebrow: "Intfutfuko lencane, malanga onkhe",
    heroDesc: "Yakha kutetsemba kwedijithali, tfungatsa emakhono lamasha uvule iminyango yelikusasa lakho — sinyatselo ngesinyatselo.",
    setupTitle: "Asikuhlelele 👋", setupSub: "Utawufundzela kuphi lamuhla?",
    ownDevice: "Lidivayisi lami", sharedDevice: "Lidivayisi lekuhlanganyelwa ngalo", letsGo: "Asihambe →",
    footnote: "Yentelwe bonkhe bafundzi, kuyo yonkhe iNingizimu Afrika 🇿🇦",
    back: "← Emuva", aboutYou: "Ngawe", barriersTitle: "Tihibe leti-4",
    goalsTitle: "Ufuna kutfolani?", buildPath: "Yakha indlela yami yekufundza →",
    readyStep: "Ukulungele sinyatselo lesilandzelako?", bestNextStep: "SINYATSELO SAKHO LESILANDZELAKO",
    startPathway: "Cala lendlela →", dailyStep: "SINYATSELO SALOLUSUKU", continueLearning: "Chubeka nekufundza →",
    yourSelections: "Tikhetfo tekufundza ngetinhloso takho", recommendedActivity: "Umsebenti lonconywe lamuhla",
    startBtn: "Cala →", exploreMore: "Khetsa sinyatselo lesilandzelako", viewAll: "Buka konkhe →", achievements: "Imiphumelelo",
    backToDashboard: "← Buyela kudeshibhodi", backToPathway: "← Buyela endleleni",
    startFirstLesson: "Cala sifundvo sekucala ▶", lessonPreview: "Kubuka tifundvo",
    practiceEyebrow: "FUNDZA NGEKWENTA", microConceptLabel: "UMCONDVO WE-15s",
    yourAnswer: "Impendvulo yakho", checkAnswer: "Hlola impendvulo", checkTyping: "Hlola kuthayipha",
    comingSoon: "Lesifundvo siyingcenye yendlela yekufundza. Kutilolonga kuta masinyane.",
    offlineNote: "Awukachumani ne-inthanethi. Umsebenti lolondvolotiwe utawuvumelaniswa nawuphinde wachumana.",
    pathways: {
      foundational: { title: "Kuthayipha Netisekelo Tekhompyutha", description: "Yakha kutetsemba ngekuthayipha, ligundvwane netisekelo tekhompyutha." },
      workplace: { title: "Kulungela Umsebenti", description: "Tfutfukisa emakhono edijithali emsebenti, tifundvo ne-Excel." },
      developer: { title: "Imodi Yembhali Wekhodi", description: "Fundza umcondvo we-Python wakhe emaphrojekthi." },
      upskill: { title: "Kutfutfukisa Emakhono", description: "Hlola tifundvo letimfisha, titifiketi nekucocekelwa umsebenti." },
      finance: { title: "Lwati Lwetimali", description: "Hlela libhajethi nge-Rand, bala intalo tilolonge i-SARS eFiling ngaphandle kwe-inthanethi." },
    },
  },
  ve: {
    greeting: "Ndaa", logout: "Bva",
    heroEyebrow: "Mvelaphanḓa ṱhukhu, ḓuvha ḽiṅwe na ḽiṅwe",
    heroDesc: "Fhaṱani u ḓifulufhela kha didzhithala, gudani zwikili zwiswa ni vule miṋango ya vhumatshelo — vhukando nga vhukando.",
    setupTitle: "Kha ri ni lugisele 👋", setupSub: "Ni ḓo gudela ngafhi ṋamusi?",
    ownDevice: "Tshishumiswa tshanga", sharedDevice: "Tshishumiswa tsho kovhekanywaho", letsGo: "Kha ri tuwe →",
    footnote: "Yo itelwa mugudi muṅwe na muṅwe ngei Afrika Tshipembe 🇿🇦",
    back: "← Murahu", aboutYou: "Nga ha inwi", barriersTitle: "Zwithithisi zwi-4",
    goalsTitle: "Ni ṱoḓa u swikelela mini?", buildPath: "Fhaṱani nḓila yanga ya u guda →",
    readyStep: "Ni khou lugela vhukando vhu tevhelaho?", bestNextStep: "VHUKANDO HAṊU VHU TEVHELAHO",
    startPathway: "Thoma nḓila iyi →", dailyStep: "VHUKANDO HA ḒUVHA", continueLearning: "Bvelani phanḓa na u guda →",
    yourSelections: "Khetho dza u guda u ya nga zwipikwa zwaṋu", recommendedActivity: "Mushumo wo themendelwaho ṋamusi",
    startBtn: "Thoma →", exploreMore: "Khethani vhukando vhu tevhelaho", viewAll: "Vhonani zwoṱhe →", achievements: "Mvelelo",
    backToDashboard: "← Vhuyelani kha deshibodo", backToPathway: "← Vhuyelani kha nḓila",
    startFirstLesson: "Thoma ngudo ya u thoma ▶", lessonPreview: "Mbonalo ya ngudo",
    practiceEyebrow: "GUDANI NGA U ITA", microConceptLabel: "MUHUMBULO WA 15s",
    yourAnswer: "Phindulo yaṋu", checkAnswer: "Ṱolani phindulo", checkTyping: "Ṱolani u thaipa",
    comingSoon: "Ngudo iyi ndi tshipiḓa tsha nḓila ya u guda. U ḓowedza hu khou ḓa hu si kale.",
    offlineNote: "A ni na inthanethe. Mushumo wo vhulungwaho u ḓo ṱumana musi ni tshi vhuyela inthanetheni.",
    pathways: {
      foundational: { title: "U Thaipa na Mutheo wa Khomphyutha", description: "Fhaṱani u ḓifulufhela kha u thaipa, mbevha na mishumo ya mutheo." },
      workplace: { title: "U Lugela Mushumo", description: "Bveledzani zwikili zwa didzhithala zwa mushumo, ngudo na Excel." },
      developer: { title: "Moudi wa Mubveledzi", description: "Gudani khoudu ya Python ni fhaṱe thandela." },
      upskill: { title: "U Engedza Zwikili", description: "Ṱolisisani khoso pfufhi, dzithanziela na vhugudisi ha mushumo." },
      finance: { title: "Nḓivho ya Zwa Masheleni", description: "Mugaganyagwama nga Rand, muingo wa kholomo na u ḓowedza SARS eFiling nnda ha inthanethe." },
    },
  },
  nr: {
    greeting: "Lotjhani", logout: "Phuma",
    heroEyebrow: "Ituthuko encani, qobe lilanga",
    heroDesc: "Yakha ukuzithemba kwedijithali, thola amakghono amatjha uvule iminyango yengomuso — igadango ngegango.",
    setupTitle: "Asikulungisele 👋", setupSub: "Uzokufundela kuphi namhlanje?",
    ownDevice: "Isisetjenziswa sami", sharedDevice: "Isisetjenziswa esabelwanako", letsGo: "Asihambe →",
    footnote: "Yenzelwe woke umfundi, kiyo yoke iSewula Afrika 🇿🇦",
    back: "← Emva", aboutYou: "Ngawe", barriersTitle: "Iinthiyo ezi-4",
    goalsTitle: "Ufisa ukuzuzani?", buildPath: "Yakha indlela yami yokufunda →",
    readyStep: "Ukulungele igadango elilandelako?", bestNextStep: "IGADANGO LAKHO ELILANDELAKO",
    startPathway: "Thoma indlela le →", dailyStep: "IGADANGO LALELANGA", continueLearning: "Ragela phambili nokufunda →",
    yourSelections: "Iinkhetho zokufunda ngokweminqopho yakho", recommendedActivity: "Umsebenzi ophakanyiswe namhlanje",
    startBtn: "Thoma →", exploreMore: "Khetha igadango elilandelako", viewAll: "Qala koke →", achievements: "Iimpumelelo",
    backToDashboard: "← Buyela kudeshibhodi", backToPathway: "← Buyela endleleni",
    startFirstLesson: "Thoma isifundo sokuthoma ▶", lessonPreview: "Umbono wezifundo",
    practiceEyebrow: "ZIBANDULE NGOKWENZA", microConceptLabel: "UMBONO WE-15s",
    yourAnswer: "Ipendulo yakho", checkAnswer: "Hlola ipendulo", checkTyping: "Hlola ukuthayipha",
    comingSoon: "Isifundo lesi siyingcenye yendlela yokufunda. Ukuzibandula kuyeza msinyana.",
    offlineNote: "Awukathintani ne-inthanethi. Umsebenzi obulungiweko uzokuvumelaniswa nawubuyela ku-inthanethi.",
    pathways: {
      foundational: { title: "Ukuthayipha Nezisekelo Zekhompyutha", description: "Yakha ukuzithemba ngokuthayipha, igundwane nezisekelo zekhompyutha." },
      workplace: { title: "Ukulungela Umsebenzi", description: "Thuthukisa amakghono wedijithali womsebenzi, iimfundo ne-Excel." },
      developer: { title: "Imodi Yomtlamo", description: "Funda ikhodi ye-Python wakhe amaphrojekthi." },
      upskill: { title: "Ukuthuthukisa Amakghono", description: "Hlola iimfundo ezifitjhani, iintifikeyidi nokubandulwa komsebenzi." },
      finance: { title: "Ilwazi Lezeemali", description: "Hlela isabelomali nge-Rand, bala inzalo uzibandule i-SARS eFiling ngaphandle kwe-inthanethi." },
    },
  },
};

export interface BuildPacksOptions {
  inputPath: string;
  outputDirs: string[];
  version?: string;
  live?: boolean;
  apiKey?: string;
  model?: string;
}

export interface BuildPacksSummary {
  version: string;
  languages: number;
  lessonsPerPack: number;
  mode: "live-anthropic" | "deterministic-fallback";
  manifest: PackManifest;
}

async function translateWithSyntaxLock(
  source: string,
  lang: LangCode,
  llm: Llm,
): Promise<string> {
  const clean = sanitize(source, "lesson");
  if (lang === "en") return clean;

  const { text: masked, slots } = protect(clean);
  for (let attempt = 0; attempt < 2; attempt++) {
    const rawOut = await llm.complete(systemPrompt(lang), userMessage(masked));
    const restored = restore(rawOut, slots);
    if (restored.intact && restored.text.trim()) {
      const check = verifySyntaxLock(clean, restored.text.trim());
      if (check.ok) return restored.text.trim();
    }
  }
  throw new Error(`Syntax-lock integrity check failed while building [${lang}] for: ${clean.slice(0, 60)}`);
}

export async function buildLessonPacks(opts: BuildPacksOptions): Promise<BuildPacksSummary> {
  const raw = JSON.parse(readFileSync(opts.inputPath, "utf8")) as MasterExercisesFile;
  const useLive = Boolean(opts.live && opts.apiKey);
  const model = opts.model ?? "claude-sonnet-5-5";
  const version = opts.version ?? `${PROMPT_VERSION}.2.0`;
  const generatedAt = "2026-11-28T00:00:00.000Z";

  const packs = new Map<LangCode, LessonPack>();
  const manifestLanguages = {} as PackManifest["languages"];

  for (const lang of SUPPORTED_LANG_CODES) {
    const llm: Llm = useLive ? new AnthropicLlm(opts.apiKey!, model) : new MockBuildLlm(lang);
    const lessons: Record<string, LocalizedLesson> = {};

    for (const [pathway, items] of Object.entries(raw)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const en = item.text?.en;
        if (!en) throw new Error(`Exercise "${item.id}" is missing English master text`);
        const enConcept = en.microConcept ?? MICRO_CONCEPTS[item.id]?.en ?? "";

        const curated = item.text?.[lang];
        const curatedConcept = curated?.microConcept ?? MICRO_CONCEPTS[item.id]?.[lang];
        let title: string;
        let body: string;
        let hint: string;
        let microConcept: string;
        let status: string;

        if (curated) {
          title = sanitize(curated.title, "lesson");
          body = sanitize(curated.body, "lesson");
          hint = sanitize(curated.hint, "lesson");
          microConcept = curatedConcept
            ? sanitize(curatedConcept, "lesson")
            : enConcept ? await translateWithSyntaxLock(enConcept, lang, llm) : "";
          status = item.translationStatus?.[lang] ?? (lang === "en" ? "master" : "curated");

          for (const [field, src, dst] of [
            ["title", en.title, title],
            ["body", en.body, body],
            ["hint", en.hint, hint],
            ...(enConcept ? [["microConcept", enConcept, microConcept] as const] : []),
          ] as const) {
            const check = verifySyntaxLock(src, dst);
            if (!check.ok) {
              throw new Error(
                `Curated translation syntax-lock failed for ${item.id}.${field} [${lang}]: missing ${check.missing.join(", ")}`,
              );
            }
          }
        } else {
          title = await translateWithSyntaxLock(en.title, lang, llm);
          body = await translateWithSyntaxLock(en.body, lang, llm);
          hint = await translateWithSyntaxLock(en.hint, lang, llm);
          microConcept = enConcept ? await translateWithSyntaxLock(enConcept, lang, llm) : "";
          status = useLive ? "ai-compiled-needs-review" : "fallback-compiled";
        }

        lessons[item.id] = {
          id: item.id,
          pathway,
          title,
          ...(microConcept ? { microConcept } : {}),
          body,
          hint,
          syntaxLocked: true,
          translationStatus: status,
        };
      }
    }

    const ui = UI_STRINGS[lang];
    const contentHash = createHash("sha256")
      .update(JSON.stringify({ version, language: lang, ui, lessons }))
      .digest("hex")
      .slice(0, 16);

    const pack: LessonPack = {
      version,
      language: lang,
      languageName: LANGUAGES[lang],
      generatedAt,
      contentHash,
      ui,
      lessons,
    };

    packs.set(lang, pack);
    manifestLanguages[lang] = {
      name: LANGUAGES[lang],
      file: `${lang}.json`,
      lessonCount: Object.keys(lessons).length,
      contentHash,
    };
  }

  const manifest: PackManifest = {
    version,
    generatedAt,
    languages: manifestLanguages,
  };

  for (const dir of opts.outputDirs) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
    for (const [lang, pack] of packs.entries()) {
      writeFileSync(resolve(dir, `${lang}.json`), JSON.stringify(pack, null, 2) + "\n", "utf8");
    }
  }

  return {
    version,
    languages: packs.size,
    lessonsPerPack: manifestLanguages.en.lessonCount,
    mode: useLive ? "live-anthropic" : "deterministic-fallback",
    manifest,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, "..", "..");
  const args = new Set(process.argv.slice(2));
  const live = args.has("--live");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (live && !apiKey) {
    console.warn("Warning: --live specified without ANTHROPIC_API_KEY; falling back to deterministic mode.");
  }

  const summary = await buildLessonPacks({
    inputPath: resolve(repoRoot, "data", "exercises.json"),
    outputDirs: [
      resolve(repoRoot, "backend", "lesson-packs"),
      resolve(repoRoot, "frontend", "packs"),
    ],
    live,
    apiKey,
    model: process.env.TRANSLATION_MODEL ?? "claude-sonnet-5-5",
  });

  console.log(
    `Built ${summary.languages} syntax-verified offline lesson packs (${summary.lessonsPerPack} lessons each, ${summary.version}, mode=${summary.mode}).`,
  );
}
