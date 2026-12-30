"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { api, type User } from "@/lib/api";
import { APP_NAME, TEAM_NAME } from "@/lib/app";
import { prewarmAnalysis } from "@/lib/audio/analyzeClient";
import { prewarmNoise } from "@/lib/audio/noiseIO";
import type { NoteNaming } from "@/lib/audio/notes";
import type { Analysis } from "@/lib/audio/types";
import { keepOfflineFiles, onLaunchFile, takeSharedFile } from "@/lib/installedApp";
import { syncPush } from "@/lib/pushClient";
import { readTarget } from "@/lib/pushRules";
import AboutView from "./AboutView";
import AccountView from "./AccountView";
import CookieNotice from "./CookieNotice";
import FileView, { type FilePhase } from "./FileView";
import GameView from "./GameView";
import GenerateView from "./GenerateView";
import LibraryView from "./LibraryView";
import LiveView from "./LiveView";
import NoiseView from "./NoiseView";
import NotificationSettings from "./NotificationSettings";
import UpdateNotice from "./UpdateNotice";

export interface Track {
  /** Identifiant local : change à chaque morceau ouvert. */
  id: number;
  title: string;
  analysis: Analysis;
  /** URL locale du fichier audio, ou null si le morceau est ouvert sans son. */
  audioUrl: string | null;
  /** Identifiant en bibliothèque, ou null si l'analyse n'est pas enregistrée. */
  savedId: string | null;
}

// « about » n'a pas d'onglet : on y accède par le lien en pied de page.
type Tab = "live" | "game" | "file" | "generate" | "noise" | "library" | "account" | "about";

// `short` : libellé de remplacement quand la barre d'onglets est à l'étroit (téléphone).
const TABS: { id: Tab; label: string; short?: string; icon: string }[] = [
  { id: "live", label: "Micro", icon: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" },
  { id: "game", label: "Jeu", icon: "M7 8h10a5 5 0 0 1 5 5v1a3 3 0 0 1-5.3 1.9L15.5 14h-7l-1.2 1.9A3 3 0 0 1 2 14v-1a5 5 0 0 1 5-5zM7 10.5v3M5.5 12h3M16.5 12h.01" },
  { id: "file", label: "Morceau", icon: "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z" },
  { id: "generate", label: "Générer", icon: "M4 5h16v14H4zM8 5v8h2.7V5M13.3 5v8H16V5M9.35 13v6M14.65 13v6" },
  { id: "noise", label: "Bruit", icon: "M3 12h1.5M6.5 8.5v7M10 5v14M13.5 9v6M17 11v2M20 12h1" },
  { id: "library", label: "Bibliothèque", short: "Biblio", icon: "M5 4v16M10 4v16M14.5 5.5l4 14.5M3 20h18" },
  { id: "account", label: "Compte", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0" },
];

/** Rang d'un onglet dans la barre (« À propos », hors barre, vient après tous les autres). */
const tabOrder = (tab: Tab) => {
  const index = TABS.findIndex((t) => t.id === tab);
  return index < 0 ? TABS.length : index;
};

const NAMING_KEY = "diapason.naming";

/** Prépare le mode hors ligne ; en développement, retire tout service worker resté d'un essai précédent. */
function setUpOffline(): void {
  if (!("serviceWorker" in navigator)) {
    prewarmAnalysis();
    prewarmNoise();
    return;
  }
  if (process.env.NODE_ENV !== "production") {
    // En développement, le service worker est chargé en mode « sans cache » (il servirait des fichiers
    // périmés à chaque modification du code) : il reste présent pour recevoir les notifications.
    navigator.serviceWorker.register("/sw.js?dev").catch(() => {});
    prewarmAnalysis();
    prewarmNoise();
    return;
  }
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  void navigator.serviceWorker.ready.then((registration) => {
    // Les fichiers chargés avant que le service worker ne prenne la main lui sont signalés.
    const report = () => {
      const urls = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.includes("/_next/static/"));
      registration.active?.postMessage({ type: "cache", urls });
    };
    report();
    prewarmAnalysis();
    // Lecteurs et calcul de l'onglet Bruit : chargés maintenant pour être là hors ligne (le relevé
    // ci-dessous, quelques secondes plus tard, les signale au service worker).
    prewarmNoise();
    keepOfflineFiles();
    setTimeout(report, 4000);
  });
}

export default function App() {
  const [tab, setTab] = useState<Tab>("live");
  const [user, setUser] = useState<User | null>(null);
  const [online, setOnline] = useState(true);
  const [naming, setNaming] = useState<NoteNaming>("latin");
  const [track, setTrack] = useState<Track | null>(null);
  /** Fichier remis par le système (« Ouvrir avec », « Partager ») et pas encore analysé. */
  const [incoming, setIncoming] = useState<File | null>(null);
  /** Avancement de l'analyse d'un fichier : gardé ici pour qu'elle se poursuive, visible au retour, si l'on change d'onglet. */
  const [filePhase, setFilePhase] = useState<FilePhase>({ kind: "idle" });
  /** Sens du dernier changement d'onglet : 1 vers la droite, −1 vers la gauche. */
  const [direction, setDirection] = useState(1);
  const nav = useRef<HTMLElement>(null);

  const goTo = (next: Tab) => {
    if (next === tab) return;
    setDirection(tabOrder(next) > tabOrder(tab) ? 1 : -1);
    setTab(next);
  };

  // Le repère de l'onglet actif est un seul élément qui glisse d'un onglet à l'autre :
  // on lui donne la position et la largeur de l'onglet choisi.
  useLayoutEffect(() => {
    const bar = nav.current;
    if (!bar) return;
    const place = () => {
      const active = bar.querySelector<HTMLElement>(".tab.is-on");
      bar.style.setProperty("--ind-o", active ? "1" : "0");
      if (!active) return;
      bar.style.setProperty("--ind-x", `${active.offsetLeft}px`);
      bar.style.setProperty("--ind-w", `${active.offsetWidth}px`);
    };
    place();
    // Pas de glissement au tout premier affichage, seulement ensuite.
    const frame = requestAnimationFrame(() => bar.setAttribute("data-ready", ""));
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [tab]);

  useEffect(() => {
    setUpOffline();
    try {
      if (localStorage.getItem(NAMING_KEY) === "letter") setNaming("letter");
    } catch {
      // Stockage indisponible (navigation privée) : on garde le réglage par défaut.
    }
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // La session est relue au démarrage et à chaque retour de la connexion.
  const [sessionKnown, setSessionKnown] = useState(false);
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    api.me().then(
      (u) => {
        if (cancelled) return;
        setUser(u);
        setSessionKnown(true);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [online]);

  // Notifications : l'abonnement de cet appareil suit le compte (rattaché à la connexion, détaché à la déconnexion).
  const userId = user?.id ?? null;
  useEffect(() => {
    if (sessionKnown) void syncPush();
  }, [sessionKnown, userId]);

  // Ouvre ce que désigne l'adresse d'une notification : un morceau de la bibliothèque, ou un onglet.
  const openTarget = useCallback(async (href: string) => {
    const target = readTarget(href, window.location.origin);
    if (target.kind === "tab") {
      if (target.tab === "about" || TABS.some((t) => t.id === target.tab)) setTab(target.tab as Tab);
    } else if (target.kind === "piece") {
      try {
        const saved = await api.getAnalysis(target.id);
        setTrack((previous) => {
          if (previous?.audioUrl) URL.revokeObjectURL(previous.audioUrl);
          return { id: Date.now(), title: saved.title, analysis: saved.analysis, audioUrl: null, savedId: saved.id };
        });
        setTab("file");
      } catch {
        // Pas connecté, ou morceau supprimé entre-temps : la bibliothèque dira quoi faire.
        setTab("library");
      }
    }
  }, []);

  useEffect(() => {
    // Un fichier audio ou vidéo ouvert avec l'application depuis l'ordinateur : il part à l'analyse.
    onLaunchFile((file) => {
      setIncoming(file);
      setTab("file");
    });
    // Application ouverte par une notification, un raccourci ou un partage : l'adresse dit quoi montrer.
    if (window.location.search) {
      // « Partager → TwinsChord » sur téléphone : le service worker a mis le fichier de côté.
      if (new URLSearchParams(window.location.search).has("recu")) {
        void takeSharedFile().then((file) => {
          if (file) setIncoming(file);
        });
      }
      void openTarget(window.location.href);
      window.history.replaceState(null, "", window.location.pathname);
    }
    // Application déjà ouverte : le service worker transmet la demande.
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "open" && typeof event.data.url === "string") void openTarget(event.data.url);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [openTarget]);

  const chooseNaming = (next: NoteNaming) => {
    setNaming(next);
    try {
      localStorage.setItem(NAMING_KEY, next);
    } catch {
      // Sans stockage, le choix vaut pour cette visite seulement.
    }
  };

  const openTrack = useCallback((next: Track | null) => {
    setTrack((previous) => {
      if (previous?.audioUrl && previous.audioUrl !== next?.audioUrl) URL.revokeObjectURL(previous.audioUrl);
      return next;
    });
  }, []);

  return (
    <div className="app">
      {/* data-online : sur téléphone, hors ligne, le logo complet cède la place au monogramme pour que
          l'état du réseau tienne sur la même ligne (voir globals.css, « En-tête de l'application »). */}
      <header className="top" data-online={online}>
        {/* Le logo (version pour fond sombre) est une image vectorielle ; ses dimensions sont données pour qu'il ne décale rien en se chargeant. */}
        <img className="brand-logo top-logo-full" src="/logo/twinschord-logo-reverse.svg" alt={APP_NAME} width={1267} height={267} />
        {/* Monogramme seul, pour les écrans étroits ; sans texte, pour que le nom ne soit pas lu deux fois. */}
        <img className="brand-logo top-logo-mark" src="/logo/twinschord-mark-reverse.svg" alt="" width={449} height={267} />

        <div className="top-tools">
          <div className="seg" role="group" aria-label="Nom des notes">
            <button type="button" className={`seg-btn ${naming === "latin" ? "is-on" : ""}`} aria-pressed={naming === "latin"} onClick={() => chooseNaming("latin")}>
              Do Ré Mi
            </button>
            <button type="button" className={`seg-btn ${naming === "letter" ? "is-on" : ""}`} aria-pressed={naming === "letter"} onClick={() => chooseNaming("letter")}>
              C D E
            </button>
          </div>
          <span className="status" data-online={online}>
            <i className="status-dot" />
            <span className="sr-only">État du réseau : </span>
            <span className="status-text">{online ? "En ligne" : "Hors ligne"}</span>
          </span>
        </div>
      </header>

      <nav className="tabs" aria-label="Sections" ref={nav}>
        <span className="tabs-indicator" aria-hidden="true" />
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`tab ${tab === t.id ? "is-on" : ""}`} aria-current={tab === t.id ? "page" : undefined} onClick={() => goTo(t.id)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            {t.short ? (
              <>
                <span className="tab-long">{t.label}</span>
                <span className="tab-short" aria-hidden="true">
                  {t.short}
                </span>
              </>
            ) : (
              <span>{t.label}</span>
            )}
          </button>
        ))}
      </nav>

      <UpdateNotice />
      <CookieNotice onLearnMore={() => goTo("about")} />

      <main className="main">
        {/* Bruit : l'écran reste monté quand on change d'onglet (simplement caché), pour garder le fichier
            ouvert, les passages choisis et un nettoyage en cours. Il rejoue son entrée en reparaissant. */}
        <div className="view" hidden={tab !== "noise"} style={{ "--dir": direction } as CSSProperties}>
          <NoiseView active={tab === "noise"} online={online} />
        </div>
        {/* La clé change avec l'onglet : le nouvel écran entre en fondu, en glissant dans le sens du déplacement. */}
        <div key={tab} className="view" hidden={tab === "noise"} style={{ "--dir": direction } as CSSProperties}>
          {tab === "live" && <LiveView naming={naming} />}
          {tab === "game" && <GameView naming={naming} />}
          {tab === "file" && (
            <FileView
              phase={filePhase}
              onPhase={setFilePhase}
              track={track}
              naming={naming}
              user={user}
              online={online}
              incoming={incoming}
              onIncomingTaken={() => setIncoming(null)}
              onTrack={openTrack}
              onGoAccount={() => goTo("account")}
            />
          )}
          {tab === "generate" && <GenerateView naming={naming} />}
          {tab === "library" && (
            <LibraryView
              user={user}
              online={online}
              naming={naming}
              onOpen={(t) => {
                openTrack(t);
                goTo("file");
              }}
              onGoAccount={() => goTo("account")}
              onGoFile={() => goTo("file")}
            />
          )}
          {tab === "account" && (
            <>
              <AccountView user={user} online={online} onUser={setUser} />
              <NotificationSettings online={online} signedIn={user !== null} />
              {/* Sur téléphone, le pied de page disparaît : « À propos » se trouve ici, comme dans les réglages d'une application. */}
              <button type="button" className="row-link only-phone" onClick={() => goTo("about")}>
                <span>
                  <strong>À propos de {APP_NAME}</strong>
                  <small>Équipe, confidentialité</small>
                </span>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 3l5 5-5 5" />
                </svg>
              </button>
            </>
          )}
          {tab === "about" && <AboutView />}
        </div>
      </main>

      <footer className="foot">
        <span>
          {APP_NAME} · créé par {TEAM_NAME}
        </span>
        <button type="button" className="foot-link" aria-current={tab === "about" ? "page" : undefined} onClick={() => goTo("about")}>
          À propos
        </button>
      </footer>
    </div>
  );
}
