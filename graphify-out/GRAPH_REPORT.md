# Graph Report - Chordify  (2026-12-30)

## Corpus Check
- 141 files · ~136,265 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 5 file(s) not represented in the graph (top: .example 1, (none) 1, .webmanifest 1)

## Summary
- 867 nodes · 2078 edges · 41 communities (39 shown, 2 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 89 edges (avg confidence: 0.89)
- Token cost: 375,550 input · 0 output

## Community Hubs (Navigation)
- Audio Analysis Pipeline
- API Routes & Auth
- README & Logo SVGs
- Generate Screen UI
- Synth Arrangement Logic
- Live Mic & Game Views
- Player & Sheet Display
- Bass/Drum Style Tables
- Sing Game
- App Shell & Account
- Key Detection & Tuning
- Root Layout & About
- Instrument Voices
- App Screenshots UI
- Stem Rendering Worker
- Landing & SEO Pages
- Dev Dependencies
- Live Player Engine
- TypeScript Config
- Push Notifications Client
- Monogram & Logo Sheet
- Service Worker Cache
- Content Pages (Solfa, Songs)
- File Analysis Client
- PWA Install Flow
- npm Scripts
- Chord Reference Page
- Library & Shared Props
- PWA Icons & Source Logo
- Runtime Dependencies
- Horizontal Logo PNGs
- IndexNow & Push Setup Scripts
- Next Config & Login Page
- Icon Generation Script
- Home Page & Cookie Notice
- Robots & Site URL
- Database Init Script
- Notify Script
- Account, Auth & Push Design
- API Client & Shared Types
- Beat & Melody Algorithms

## God Nodes (most connected - your core abstractions)
1. `GenerateView()` - 35 edges
2. `react` - 26 edges
3. `analyzeAudio()` - 26 edges
4. `next` - 25 edges
5. `APP_NAME` - 22 edges
6. `pcName()` - 22 edges
7. `LivePlayer` - 21 edges
8. `App()` - 19 edges
9. `DocShell()` - 17 edges
10. `Player()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `TwinsChord logo system (vectorised from design/logo-original.png)` --references--> `TwinsChord wordmark (colour)`  [EXTRACTED]
  README.md → public/logo/twinschord-wordmark.svg
- `TwinsChord full logo (colour, light background)` --references--> `Brand colours: green #033b39 and yellow #fdbc07 (couleurs.json)`  [INFERRED]
  public/logo/twinschord-logo.svg → README.md
- `App icon (TC monogram on white rounded square)` --references--> `Brand colours: green #033b39 and yellow #fdbc07 (couleurs.json)`  [INFERRED]
  src/app/icon.svg → README.md
- `npm run icons (derived icon/PNG/share image generation)` --conceptually_related_to--> `App icon (TC monogram on white rounded square)`  [INFERRED]
  README.md → src/app/icon.svg
- `Push Notification Badge 96x96` --implements--> `TC Monogram (T + C with bar-chart)`  [AMBIGUOUS]
  public/icons/badge-96.png → design/logo-original.png

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Song analysis pipeline (pitch, chroma, chords, beat, key, melody, solfa in a Web Worker)** — readme_analysis_web_worker, readme_chroma_features, readme_chord_template_matching, readme_beat_tracking, readme_krumhansl_key_profiles, readme_harmonic_summation_melody, readme_solfa_notation [EXTRACTED 1.00]
- **TwinsChord logo variant family (logo/mark/wordmark x colour/reverse/mono-dark/mono-white)** — public_logo_twinschord_logo, public_logo_twinschord_logo_reverse, public_logo_twinschord_logo_mono_dark, public_logo_twinschord_logo_mono_white, public_logo_twinschord_mark, public_logo_twinschord_mark_reverse, public_logo_twinschord_mark_mono_dark, public_logo_twinschord_mark_mono_white, public_logo_twinschord_wordmark, public_logo_twinschord_wordmark_reverse, public_logo_twinschord_wordmark_mono_dark, public_logo_twinschord_wordmark_mono_white, src_app_icon [INFERRED 0.95]
- **Generer synthesis stack (synth assembly, voices, style tables)** — readme_generer_mode, readme_synthesized_voices, readme_style_tables [EXTRACTED 1.00]
- **TwinsChord primary logo size variants (600/1200/2400px)** — public_logo_png_twinschord_logo_600_logo, public_logo_png_twinschord_logo_1200_logo, public_logo_png_twinschord_logo_2400_logo [INFERRED 0.95]
- **TwinsChord logo color/background treatments (full color, white, green mono, on white, on dark)** — public_logo_png_twinschord_logo_1200_logo, public_logo_png_twinschord_logo_blanc_1200_logo, public_logo_png_twinschord_logo_vert_1200_logo, public_logo_png_twinschord_logo_fond_blanc_1200_logo, public_logo_png_twinschord_logo_fond_sombre_1200_logo [INFERRED 0.95]
- **Full-color monogram raster size exports (256/512/1024)** — public_logo_png_twinschord_monogramme_256_tc_monogram_256, public_logo_png_twinschord_monogramme_512_tc_monogram_512, public_logo_png_twinschord_monogramme_1024_tc_monogram_1024 [INFERRED 0.95]
- **Dark green background logo variants** — public_logo_png_twinschord_monogramme_fond_sombre_512_tc_monogram_dark_bg_512, public_logo_png_twinschord_profil_sombre_800_tc_profile_picture_dark, public_logo_planche_logo_dark_background_treatment [INFERRED 0.85]
- **TwinsChord brand system (mark, lockup, motif, palette)** — public_logo_planche_logo_tc_monogram_mark, public_logo_planche_logo_twinschord_horizontal_lockup, public_logo_planche_logo_ascending_bar_chart_motif, public_logo_planche_logo_brand_color_palette, public_logo_planche_logo_twinschord_brand_identity [INFERRED 0.95]
- **PWA Manifest Icon Set (any + maskable, 192/512)** — public_icons_icon_192_pwa_icon, public_icons_icon_512_pwa_icon, public_icons_icon_maskable_192_maskable_icon, public_icons_icon_maskable_512_maskable_icon [INFERRED 0.85]
- **TwinsChord Brand Identity Assets** — design_logo_original_twinschord_logo, design_logo_original_tc_monogram, design_logo_original_brand_palette, design_logo_original_twinschord_wordmark, src_app_apple_icon_apple_touch_icon [INFERRED 0.85]
- **Chord composition and playback flow (Générer)** — public_captures_ordinateur_accords_panel, public_captures_ordinateur_piano_keyboard, public_captures_ordinateur_ecouter_button, public_captures_ordinateur_wav_export [INFERRED 0.85]
- **Microphone pitch detection flow (Micro)** — public_captures_telephone_activer_le_micro_button, public_captures_telephone_note_accord_mode_toggle, public_captures_telephone_tuning_meter, public_captures_telephone_piano_keyboard, public_captures_telephone_on_device_audio_analysis [INFERRED 0.85]
- **Social share images sharing TwinsChord branding** — src_app_opengraph_image_og_share_image, src_app_twitter_image_twitter_card_image, src_app_opengraph_image_twinschord_brand, src_app_opengraph_image_tagline [EXTRACTED 1.00]

## Communities (41 total, 2 thin omitted)

### Community 0 - "Audio Analysis Pipeline"
Cohesion: 0.06
Nodes (47): vitest@^5.1.1, vitest, analyzeAudio(), median(), meterContrast(), pause(), scope, WorkerRequest (+39 more)

### Community 1 - "API Routes & Auth"
Cohesion: 0.08
Nodes (55): Context, DELETE(), fail(), GET(), fail(), GET(), POST(), Row (+47 more)

### Community 2 - "README & Logo SVGs"
Cohesion: 0.05
Nodes (35): TwinsChord full logo (colour, light background), TwinsChord full logo (mono dark green), TwinsChord full logo (mono white), TwinsChord full logo (reverse, dark background), TwinsChord TC monogram mark (colour), TwinsChord TC monogram mark (mono dark), TwinsChord TC monogram mark (mono white), TwinsChord TC monogram mark (reverse) (+27 more)

### Community 3 - "Generate Screen UI"
Cohesion: 0.07
Nodes (42): beatsText(), CHORD_BEATS, ChordChip(), clock(), MuteButton(), OctaveStepper(), Stepper(), Volume() (+34 more)

### Community 4 - "Synth Arrangement Logic"
Cohesion: 0.17
Nodes (35): arpeggio(), barOf(), chordLengths(), clamp(), fifthOf(), fit(), heardChords(), LATIN_ROOTS (+27 more)

### Community 5 - "Live Mic & Game Views"
Cohesion: 0.12
Nodes (28): react, Game, GAMES, BLACK, Keyboard(), WHITE, EMPTY, LiveView() (+20 more)

### Community 6 - "Player & Sheet Display"
Cohesion: 0.12
Nodes (27): clockText(), findBeat(), Player(), RATES, semitonesText(), Props, Select(), SelectGroup (+19 more)

### Community 7 - "Bass/Drum Style Tables"
Cohesion: 0.08
Nodes (23): BASS_STYLES, BassStep, BassStyle, BassToken, DRUM_STYLES, DrumStyle, Hit, PLAY_STYLES (+15 more)

### Community 8 - "Sing Game"
Cohesion: 0.15
Nodes (24): bestKey(), Heard, readBest(), Session, SingView(), freqToMidi(), GameState, HOLD_SECONDS (+16 more)

### Community 9 - "App Shell & Account"
Cohesion: 0.12
Nodes (20): AppPage(), metadata, AccountView(), Mode, Props, TITLES, App(), setUpOffline() (+12 more)

### Community 10 - "Key Detection & Tuning"
Cohesion: 0.10
Nodes (26): correlation(), estimateKey(), MAJOR, MINOR, ParsedChord, accidental(), CELLS, chordsKey() (+18 more)

### Community 11 - "Root Layout & About"
Cohesion: 0.14
Nodes (19): fontBody, fontDisplay, fontMono, metadata, viewport, dynamic, GET(), MADE_IN (+11 more)

### Community 12 - "Instrument Voices"
Cohesion: 0.12
Nodes (23): midiToFreq(), generateMelody(), addBass(), addBlown(), addPluck(), addStruck(), BASS_STRINGS, bassTone() (+15 more)

### Community 13 - "App Screenshots UI"
Cohesion: 0.12
Nodes (23): Accords (Chords) Panel, Desktop Screenshot (Générer screen), Écouter (Play) Button, Générer Screen (write chords, compose band, listen), Main Navigation Tabs (Micro, Jeu, Morceau, Générer, Bibliothèque, Compte), Notation Toggle (Do Ré Mi / C D E), Online Status Indicator (En ligne), Piano Keyboard (solfège labels Do-Si) (+15 more)

### Community 14 - "Stem Rendering Worker"
Cohesion: 0.14
Nodes (13): scope, StemRequest, StemResponse, WorkerScope, Job, StemRenderer, MAX_TRACKS, renderVoiceStem() (+5 more)

### Community 15 - "Landing & SEO Pages"
Cohesion: 0.23
Nodes (17): sitemap(), DocShell(), JsonLd(), GUIDES, KEYS, Landing(), TOOLS, LandingHeader() (+9 more)

### Community 16 - "Dev Dependencies"
Cohesion: 0.15
Nodes (18): devDependencies, sharp@^0.35.5, @types/node@^26.6.6, @types/pg@^8.23.1, @types/react@^19.3.0, @types/react-dom@^19.3.0, @types/web-push@^3.6.4, typescript@^5.9.3 (+10 more)

### Community 18 - "TypeScript Config"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 19 - "Push Notifications Client"
Cohesion: 0.33
Nodes (14): NotificationSettings(), Props, disablePush(), enablePush(), keyBytes(), post(), pushEndpoint(), PushState (+6 more)

### Community 20 - "Monogram & Logo Sheet"
Cohesion: 0.23
Nodes (15): Ascending Bar Chart Motif, Brand Color Palette (dark green, golden yellow, off-white), Dark Background (inverted) Logo Treatment, TwinsChord Logo Sheet (planche), Monochrome Logo Treatments (dark green on grey, white on black), TC Monogram Mark, TwinsChord Brand Identity, TwinsChord Horizontal Lockup (Twins + Chord pill) (+7 more)

### Community 21 - "Service Worker Cache"
Cohesion: 0.24
Nodes (11): assetsOf(), cacheAsset(), DEV, EXTRA, followBuild(), networkFirstShell(), offlineFonts(), precache() (+3 more)

### Community 22 - "Content Pages (Solfa, Songs)"
Cohesion: 0.18
Nodes (11): AboutPage(), metadata, metadata, SongPage(), DEGREES, KEYS, metadata, SolfaPage() (+3 more)

### Community 23 - "File Analysis Client"
Cohesion: 0.26
Nodes (12): FilePhase, FileView(), callWorker(), DecodedAudio, decodeToMono(), dropWorker(), getWorker(), Job (+4 more)

### Community 24 - "PWA Install Flow"
Cohesion: 0.28
Nodes (9): InstallButtons(), currentPlatform(), installedListeners, InstallPrompt, listen(), Platform, PLATFORMS, useInstall() (+1 more)

### Community 25 - "npm Scripts"
Cohesion: 0.17
Nodes (12): scripts, build, db:init, dev, dev:https, icons, notify, push:init (+4 more)

### Community 26 - "Chord Reference Page"
Cohesion: 0.20
Nodes (11): ACCIDENTALS, ChordsPage(), label(), LETTER_PITCH, LETTERS, metadata, NATURALS, notes() (+3 more)

### Community 27 - "Library & Shared Props"
Cohesion: 0.32
Nodes (11): Track, Props, Props, dateText(), durationText(), LibraryView(), Props, Props (+3 more)

### Community 28 - "PWA Icons & Source Logo"
Cohesion: 0.27
Nodes (11): Ascending Bar-Chart Motif, Brand Palette (dark green + gold yellow), TC Monogram (T + C with bar-chart), TwinsChord Logo (original source artwork), TwinsChord Wordmark, Push Notification Badge 96x96, PWA Icon 192x192 (standard, transparent), PWA Icon 512x512 (standard, transparent) (+3 more)

### Community 29 - "Runtime Dependencies"
Cohesion: 0.18
Nodes (11): dependencies, @fontsource/dm-mono@^5.3.0, @fontsource-variable/bricolage-grotesque@^5.3.0, @fontsource-variable/instrument-sans@^5.3.0, next@^16.4.6, react@^19.3.1, react-dom@^19.3.1, @fontsource/dm-mono (+3 more)

### Community 30 - "Horizontal Logo PNGs"
Cohesion: 0.38
Nodes (11): TwinsChord Brand Palette (dark green + amber yellow), TwinsChord Logo - Primary Horizontal (1200px, transparent), TC Monogram with Bar-Chart Icon, TwinsChord Wordmark (Twins + pill-enclosed Chord), TwinsChord Logo - Primary Horizontal (2400px, high-res), TwinsChord Logo - Primary Horizontal (600px, small), TwinsChord Logo - White Monochrome (1200px, transparent), TwinsChord Logo - On White Background (1200px) (+3 more)

### Community 31 - "IndexNow & Push Setup Scripts"
Cohesion: 0.18
Nodes (6): env, meaning, site, urlList, keys, lines

### Community 32 - "Next Config & Login Page"
Cohesion: 0.22
Nodes (6): nextConfig, next, ConnexionClient(), ConnexionPage(), metadata, metadata

### Community 33 - "Icon Generation Script"
Cohesion: 0.29
Nodes (8): canvas(), colors, done, file(), outlined(), render(), root, save()

### Community 34 - "Home Page & Cookie Notice"
Cohesion: 0.31
Nodes (7): metadata, Page(), CookieNotice(), COOKIES_KEY, Props, InstalledGate(), isInstalled()

### Community 35 - "Robots & Site URL"
Cohesion: 0.22
Nodes (7): AI_SEARCH, AI_TRAINING, AI_USER, PRIVATE, SEARCH, SITE_URL, warned

### Community 36 - "Database Init Script"
Cohesion: 0.25
Nodes (7): pg@^8.23.1, pg, admin, adminUrl, client, dbName, target

### Community 37 - "Notify Script"
Cohesion: 0.33
Nodes (5): web-push@^4.0.0, web-push, db, payload, [title, body, url = "/"]

### Community 38 - "Account, Auth & Push Design"
Cohesion: 0.40
Nodes (5): Signup anti-spam (honeypot, timing, rate limits), Authentication (scrypt hashed passwords, httpOnly session cookie), PostgreSQL database 'diapason', Optional account (saving analyses to PostgreSQL), Web Push notifications (VAPID, notifyUser)

### Community 39 - "API Client & Shared Types"
Cohesion: 0.47
Nodes (3): SavedSummary, KeyMode, ProgressFn

## Ambiguous Edges - Review These
- `TwinsChord Logo - Primary Horizontal (1200px, transparent)` → `TwinsChord Logo - White Monochrome (1200px, transparent)`  [AMBIGUOUS]
  public/logo/png/twinschord-logo-blanc-1200.png · relation: conceptually_related_to
- `TC Monogram (T + C with bar-chart)` → `Push Notification Badge 96x96`  [AMBIGUOUS]
  public/icons/badge-96.png · relation: implements

## Knowledge Gaps
- **23 isolated node(s):** `TwinsDev (creators, Madagascar)`, `Installed app behaviour (PWA: shortcuts, file handler, share target, single window)`, `robots.txt policy for search and AI crawlers (ALLOW_TRAINING)`, `/llms.txt plain-text site presentation`, `Structured data (Organization, WebSite, WebApplication, FAQPage, Article, BreadcrumbList)` (+18 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 263 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `Live Mic & Game Views` to `Home Page & Cookie Notice`, `Generate Screen UI`, `Player & Sheet Display`, `Sing Game`, `App Shell & Account`, `Root Layout & About`, `Landing & SEO Pages`, `Dev Dependencies`, `Push Notifications Client`, `File Analysis Client`, `PWA Install Flow`, `Library & Shared Props`, `Runtime Dependencies`?**
  _High betweenness centrality (0.103) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `analyzeAudio()` (e.g. with `.compute()` and `.estimatedTuning()`) actually correct?**
  _`analyzeAudio()` has 4 INFERRED edges - model-reasoned connections that need verification._
- **What connects `TwinsDev (creators, Madagascar)`, `Installed app behaviour (PWA: shortcuts, file handler, share target, single window)`, `robots.txt policy for search and AI crawlers (ALLOW_TRAINING)` to the rest of the system?**
  _23 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Audio Analysis Pipeline` be split into smaller, more focused modules?**
  _Cohesion score 0.05775803144224197 - nodes in this community are weakly interconnected._
- **Why does `next` connect `Next Config & Login Page` to `API Routes & Auth`, `Home Page & Cookie Notice`, `Robots & Site URL`, `App Shell & Account`, `Root Layout & About`, `Landing & SEO Pages`, `Dev Dependencies`, `Content Pages (Solfa, Songs)`, `PWA Install Flow`, `Chord Reference Page`, `Runtime Dependencies`?**
  _High betweenness centrality (0.081) - this node is a cross-community bridge._

### Low-confidence Hints
_AMBIGUOUS edges — the extractor was unsure. Verify before acting on these._

- **What is the exact relationship between `TwinsChord Logo - Primary Horizontal (1200px, transparent)` and `TwinsChord Logo - White Monochrome (1200px, transparent)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **What is the exact relationship between `TC Monogram (T + C with bar-chart)` and `Push Notification Badge 96x96`?**
  _Edge tagged AMBIGUOUS (relation: implements) - confidence is low._