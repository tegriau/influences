// --- 1. CONFIGURATION ET ÉTAT DU JEU ---
const CARDS_DIR = 'images/';
let state = null;
let pendingSectionIdx = null;
let isProcessingClick = false;
let botTurnTimeout = null;
let currentGameMode = 'pve';

// Configuration publique Supabase (optionnelle pour le mode 1 vs 1 en ligne)
const ONLINE_CONFIG = {
    supabaseUrl: 'https://oxcgmsnxxdqyqqmgojam.supabase.co',
    supabaseAnonKey: 'sb_publishable_mYdV-QPBswvjVvvPnEp1PQ_EWxrjsKY'
};

const onlineSession = {
    enabled: false,
    isHost: false,
    client: null,
    channel: null,
    roomCode: null,
    myPlayerNum: null,
    connectedPlayers: 1,
    statusText: 'Hors ligne'
};

const AI_LEVELS = {
    novice: { label: 'Novice', rollouts: 5 },
    beginner: { label: 'Débutant', rollouts: 25 },
    intermediate: { label: 'Intermédiaire', rollouts: 70 },
    advanced: { label: 'Avancé', rollouts: 250 },
    master: { label: 'Maître', rollouts: 550 }
};

function getDifficultyTierInfo(rollouts) {
    const val = Math.max(1, Number(rollouts) || 1);
    if (val <= 10) {
        return {
            key: 'novice',
            label: 'Novice',
            badgeClass: 'bg-stone-700 text-stone-200 border-stone-500'
        };
    }
    if (val <= 50) {
        return {
            key: 'beginner',
            label: 'Débutant',
            badgeClass: 'bg-emerald-900/80 text-emerald-300 border-emerald-600/60'
        };
    }
    if (val <= 150) {
        return {
            key: 'intermediate',
            label: 'Intermédiaire',
            badgeClass: 'bg-sky-900/80 text-sky-300 border-sky-600/60'
        };
    }
    if (val <= 500) {
        return {
            key: 'advanced',
            label: 'Avancé',
            badgeClass: 'bg-amber-900/80 text-amber-300 border-amber-500/60'
        };
    }
    return {
        key: 'master',
        label: 'Maître',
        badgeClass: 'bg-rose-900/80 text-rose-200 border-rose-500/60'
    };
}

function getPlayerDisplayName(playerNum, options = {}) {
    const num = playerNum === 2 ? 2 : 1;
    const mode = options.gameMode || state?.gameMode || currentGameMode || 'pve';

    let human;
    if (mode === 'pvp' || mode === 'online') {
        human = true;
    } else if (mode === 'eve') {
        human = false;
    } else if (mode === 'pve' || mode === 'tutorial') {
        human = num === 1;
    } else if (typeof isHumanPlayer === "function") {
        human = isHumanPlayer(num);
    } else {
        human = num === 1;
    }

    if (!human) {
        const rollouts = typeof options.aiRollouts?.[num] === "number"
            ? options.aiRollouts[num]
            : (typeof getAiRollouts === "function" ? getAiRollouts(num) : 70);
        return `Robot (${rollouts})`;
    }

    if (mode === 'online') return `Joueur ${num} (En ligne)`;
    if (mode === 'tutorial') return num === 1 ? 'Joueur 1 (Apprenti)' : `Joueur ${num}`;
    return `Joueur ${num}`;
}

function syncPlayerLabelsInUI() {
    const p1Name = getPlayerDisplayName(1);
    const p2Name = getPlayerDisplayName(2);

    const p1LabelEl = document.getElementById('p1-label');
    const p2LabelEl = document.getElementById('p2-label');
    if (p1LabelEl) p1LabelEl.textContent = p1Name;
    if (p2LabelEl) p2LabelEl.textContent = p2Name;

    const p1TabEl = document.getElementById('p1-nobles-tab');
    const p2TabEl = document.getElementById('p2-nobles-tab');
    if (p1TabEl) p1TabEl.textContent = `${p1Name} (Nobles)`;
    if (p2TabEl) p2TabEl.textContent = `${p2Name} (Nobles)`;

    const p1TitleEl = document.getElementById('p1-nobles-title');
    const p2TitleEl = document.getElementById('p2-nobles-title');
    if (p1TitleEl) p1TitleEl.textContent = `${p1Name} (Nobles)`;
    if (p2TitleEl) p2TitleEl.textContent = `${p2Name} (Nobles)`;
}

const CARDS_IN_COURT_END_GAME_THRESHOLD = 6;
const HOUSES = {
    n: { name: "Corbeaux Noirs", color: "bg-neutral-800 text-white border-neutral-600", power: "Retourner un noble." },
    g: { name: "Chênes Verts", color: "bg-emerald-800 text-white border-emerald-600", power: "+1 influence (sauf Vert)." },
    y: { name: "Lions d'Or", color: "bg-amber-600 text-white border-amber-500", power: "Défausser pour redistribuer." },
    s: { name: "Cerfs d'Argent", color: "bg-slate-500 text-white border-slate-400", power: "Influence = nb maisons." },
    r: { name: "Loups Rouges", color: "bg-rose-900 text-white border-rose-700", power: "Retournement fin de partie." },
    b: { name: "Ondes Bleues", color: "bg-blue-800 text-white border-blue-600", power: "Majorité pour récupérer Cour." }
};
const COLOR_ORDER = ['y', 'g', 'n', 's', 'r', 'b', 'm'];

// Helper tactile : attache un gestionnaire pointerdown réactif (avec fallback clic clavier/souris)
function bindTapAction(el, handler) {
    if (!el || typeof handler !== 'function') return;
    let triggered = false;
    const run = (e) => {
        if (e && e.cancelable && e.type === 'pointerdown') {
            e.preventDefault();
        }
        if (triggered) return;
        triggered = true;
        setTimeout(() => { triggered = false; }, 120);
        handler(e);
    };
    el.addEventListener('pointerdown', run, { passive: false });
    el.addEventListener('click', (e) => {
        if (e.detail === 0) run(e);
    });
}

// ============================================================================
// MODULE TUTORIEL INTERACTIF
// ============================================================================
function isTutorialMode() {
    return (state?.gameMode || currentGameMode) === 'tutorial';
}

function getTutorialGuidance() {
    if (!state || !isTutorialMode()) return null;

    if (state.powerTargetMode) {
        const powerMessages = {
            n_power: {
                title: "Étape Pouvoir — Corbeaux Noirs",
                text: "Touchez l'un de vos Nobles pour retourner sa face (et poser un Sceau noir), ou cliquez sur « Passer / Terminer ».",
                hint: "Astuce : retourner une carte change sa Maison actuelle ; chaque Noble a deux faces (recto/verso) et rapporte Influence × Nombre de cartes de cette Maison."
            },
            g_power: {
                title: "Étape Pouvoir — Chênes Verts",
                text: "Touchez un Noble d'une autre Maison que Vert (avec moins de 4 d'influence) pour lui ajouter +1 d'influence.",
                hint: "Astuce : monter une carte à 4 d'influence peut aussi vous aider à poser un Sceau vert (utile en fin de partie)."
            },
            y_power: {
                title: "Étape Pouvoir — Lions d'Or",
                text: "Vous pouvez défausser ce Lion d'Or pour distribuer +1 d'influence à d'autres Nobles, ou cliquer sur « Passer / Terminer » pour le garder.",
                hint: "Astuce : garder un Lion d'Or est souvent plus rentable en début de partie pour construire une Maison forte."
            },
            s_power: {
                title: "Étape Pouvoir — Cerfs d'Argent",
                text: "Choisissez si vous souhaitez appliquer l'influence liée à vos Maisons ou garder l'influence actuelle.",
                hint: "Astuce : les Cerfs d'Argent sont intéressants quand vous diversifiez vos Maisons."
            }
        };
        return powerMessages[state.powerTargetMode] || {
            title: "Choix de cible",
            text: "Sélectionnez la cible proposée dans la barre d'action ou passez l'étape.",
            hint: "Cliquez sur une carte mise en évidence ou sur « Passer / Terminer »."
        };
    }

    if (state.phase === 1) {
        if (state.bounds.firstCardId === null) {
            const suggestedCard = state.court.find(c => !c.isMercenary && c.currentFace === 'y') || state.court[0];
            const suggestedIdx = suggestedCard ? state.court.findIndex(c => c.id === suggestedCard.id) : 0;
            const houseLabel = suggestedCard && HOUSES[suggestedCard.currentFace] ? HOUSES[suggestedCard.currentFace].name : "une carte";

            return {
                title: `Tour ${state.turn} • Phase 1A — Poser la 1re Section`,
                text: "Touchez une carte de la Cour pour démarrer la délimitation du Cercle, puis choisissez la direction (◄ Gauche ou Droite ►).",
                hint: `Coup conseillé : touchez la carte mise en valeur (${houseLabel}) et choisissez « Droite ► » pour englober plusieurs cartes.`,
                recommendedCourtIndices: suggestedIdx >= 0 ? [suggestedIdx] : [],
                recommendedDir: 1
            };
        } else {
            const validSecondIndices = state.court
                .map((c, idx) => ({ c, idx }))
                .filter(({ c }) => {
                    if (!c || c.id === state.bounds.firstCardId) return false;
                    const circle = simulateCircle(state.bounds.firstCardId, state.bounds.firstDir, c.id, state.court);
                    return circle.length >= 2 && circle.length <= 5;
                })
                .map(({ idx }) => idx);

            const recIdx = validSecondIndices[validSecondIndices.length - 1] ?? validSecondIndices[0] ?? -1;

            return {
                title: `Tour ${state.turn} • Phase 1B — Fermer le Cercle`,
                text: "Touchez une seconde carte de la Cour pour fermer le Cercle. Il doit contenir au moins 2 cartes (surlignées en doré).",
                hint: "Coup conseillé : touchez la carte clignotante pour former un Cercle ciblé où la Maison de votre choix est bien représentée.",
                recommendedCourtIndices: recIdx >= 0 ? [recIdx] : []
            };
        }
    }

    if (state.phase === 2) {
        const circleCards = state.court
            .map((c, idx) => ({ c, idx }))
            .filter(({ c }) => c && state.circleCardIds.includes(c.id));

        let bestIdx = -1;
        let bestInf = 0;

        circleCards.forEach(({ c, idx }) => {
            if (c.isMercenary) {
                if (bestIdx === -1) bestIdx = idx;
                return;
            }
            const inf = computeInfluence(state, state.currentPlayer, c);
            if (inf > bestInf) {
                bestInf = inf;
                bestIdx = idx;
            }
        });

        const pickedCard = bestIdx >= 0 ? state.court[bestIdx] : null;
        const pickedLabel = pickedCard
            ? (pickedCard.isMercenary ? "le Mercenaire" : `${HOUSES[pickedCard.currentFace]?.name || pickedCard.currentFace} (Influence ${bestInf})`)
            : "une carte du Cercle";

        return {
            title: `Tour ${state.turn} • Phase 2 — Prendre 1 carte dans le Cercle`,
            text: "Touchez l'une des cartes dorées du Cercle. L'influence d'un Noble vaut le nombre de cartes de la même Maison dans le Cercle (1 à 4).",
            hint: `Coup conseillé : prenez ${pickedLabel}. Si vous prenez un Mercenaire, il vaut 0 d'influence mais comptera pour la Maison choisie en fin de partie.`,
            recommendedCourtIndices: bestIdx >= 0 ? [bestIdx] : []
        };
    }

    return null;
}

function toggleTutorialHint() {
    if (!state) return;
    state.tutorialHintVisible = !state.tutorialHintVisible;
    renderTutorialUI();
}

function finishTutorialNow() {
    if (!state || !isTutorialMode()) return;
    if (botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }
    state.tutorialActive = false;
    renderTutorialUI();
    if (typeof triggerEndGame === "function") {
        triggerEndGame();
    }
}

function exitTutorialToSetup() {
    if (botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }
    if (state) state.tutorialActive = false;
    openGameSetupModal((config) => {
        startFreshGame(config.gameMode, config.aiDifficulty, config.aiRollouts);
        render();
        if (!isHumanPlayer(state.currentPlayer)) {
            setTimeout(() => playMCTSTurn(state.currentPlayer), 400);
        }
    });
}

function renderTutorialUI() {
    const panel = document.getElementById('tutorial-guide-panel');
    const dirTip = document.getElementById('tutorial-direction-tip');
    const btnLeft = document.getElementById('btn-dir-left');
    const btnRight = document.getElementById('btn-dir-right');

    if (!panel) return;

    if (!isTutorialMode() || !state || state.tutorialActive === false) {
        panel.classList.add('hidden');
        if (dirTip) dirTip.classList.add('hidden');
        if (btnLeft) btnLeft.classList.remove('ring-2', 'ring-emerald-400');
        if (btnRight) btnRight.classList.remove('ring-2', 'ring-emerald-400');
        return;
    }

    const guide = getTutorialGuidance();
    if (!guide) {
        panel.classList.add('hidden');
        return;
    }

    panel.classList.remove('hidden');
    const titleEl = document.getElementById('tutorial-step-title');
    const textEl = document.getElementById('tutorial-step-text');
    const hintBox = document.getElementById('tutorial-hint-box');

    if (titleEl) titleEl.textContent = guide.title;
    if (textEl) textEl.textContent = guide.text;

    if (hintBox) {
        if (state.tutorialHintVisible && guide.hint) {
            hintBox.textContent = guide.hint;
            hintBox.classList.remove('hidden');
        } else {
            hintBox.classList.add('hidden');
        }
    }

    if (dirTip) {
        if (state.tutorialHintVisible && guide.recommendedDir) {
            dirTip.textContent = guide.recommendedDir === 1
                ? "Conseil : cliquez sur « DROITE ► » pour avancer vers la droite de la Cour."
                : "Conseil : cliquez sur « ◄ GAUCHE » pour avancer vers la gauche de la Cour.";
            dirTip.classList.remove('hidden');
        } else {
            dirTip.classList.add('hidden');
        }
    }

    if (btnLeft && btnRight) {
        btnLeft.classList.toggle('ring-2', Boolean(state.tutorialHintVisible && guide.recommendedDir === -1));
        btnLeft.classList.toggle('ring-emerald-400', Boolean(state.tutorialHintVisible && guide.recommendedDir === -1));
        btnRight.classList.toggle('ring-2', Boolean(state.tutorialHintVisible && guide.recommendedDir === 1));
        btnRight.classList.toggle('ring-emerald-400', Boolean(state.tutorialHintVisible && guide.recommendedDir === 1));
    }
}

function buildTutorialDeck() {
    const baseDeck = generateDeck();

    // Ordre souhaité des 15 nobles (par face visible au départ) + 1 mercenaire ('m')
    const desiredStartOrder = [
        'y', 'y', 'g', 'g', 'n', 's', 'b', 'r',
        'm',
        'y', 'g', 'n', 'b', 's', 'r'
    ];

    const remainingCards = [...baseDeck];
    const orderedDeck = [];

    for (const target of desiredStartOrder) {
        if (target === 'm') {
            const mercIdx = remainingCards.findIndex(c => c.isMercenary);
            if (mercIdx !== -1) {
                const [merc] = remainingCards.splice(mercIdx, 1);
                merc.currentFace = 'm';
                merc.influence = 0;
                orderedDeck.push(merc);
            }
            continue;
        }

        // 1. Chercher une carte non-mercenary qui possède déjà `target` sur faceA ou faceB
        let cardIdx = remainingCards.findIndex(
            c => !c.isMercenary && (c.faceA === target || c.faceB === target)
        );

        // 2. Sinon prendre la première carte non-mercenary disponible
        if (cardIdx === -1) {
            cardIdx = remainingCards.findIndex(c => !c.isMercenary);
        }

        if (cardIdx !== -1) {
            const [card] = remainingCards.splice(cardIdx, 1);
            if (card.faceA === target || card.faceB === target) {
                card.currentFace = target;
            }
            card.influence = 1;
            orderedDeck.push(card);
        }
    }

    // Ajouter les éventuelles cartes restantes pour garantir 16 cartes uniques exactes
    while (remainingCards.length > 0) {
        const extra = remainingCards.shift();
        if (!extra.isMercenary) {
            extra.influence = 1;
        }
        orderedDeck.push(extra);
    }

    return orderedDeck;
}

function startTutorialGame() {
    if (onlineSession.enabled) {
        leaveOnlineRoom();
    }
    if (botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }

    currentGameMode = 'tutorial';
    isProcessingClick = false;

    const p1Name = getPlayerDisplayName(1, { gameMode: 'tutorial' });
    const p2Name = getPlayerDisplayName(2, { gameMode: 'tutorial' });

    state = {
        gameId: 'tutorial_' + Date.now(),
        gameMode: 'tutorial',
        tutorialActive: true,
        tutorialHintVisible: true,
        turn: 1,
        phase: 1,
        court: buildTutorialDeck(),
        firstPlayer: 1,
        currentPlayer: 1,
        bounds: { firstCardId: null, firstDir: 1, firstPlayerNum: null, secondCardId: null, secondPlayerNum: null },
        circleCardIds: [],
        powerTargetMode: null,
        validTargetIds: null,
        validTargetHouseKeys: null,
        players: {
            1: {
                name: p1Name,
                nobles: [],
                discard: [],
                mercenary: null,
                seals: { g: 0, n: 0, y: 0, s: 0 }
            },
            2: {
                name: p2Name,
                nobles: [],
                discard: [],
                mercenary: null,
                seals: { g: 0, n: 0, y: 0, s: 0 }
            }
        },
        logs: ["Mode Tutoriel démarré : suivez les étapes guidées pour apprendre à jouer."],
        aiRollouts: { 1: 15, 2: 15 },
        aiDifficulty: { 1: 'beginner', 2: 'beginner' }
    };

    window.state = state;
    if (typeof initMatchStats === "function") {
        initMatchStats(state.court, 1);
    }
    hideActionBar();
    syncPlayerLabelsInUI();
    renderHousesReference();
    updateOnlineBadge();
    transitionTurn(1, 1);
}

// --- 1B. COUCHE RÉSEAU 1 VS 1 EN LIGNE (SUPABASE REALTIME) ---
function initSupabaseClient(url, anonKey) {
    const resolvedUrl = (url || ONLINE_CONFIG.supabaseUrl || '').trim();
    const resolvedKey = (anonKey || ONLINE_CONFIG.supabaseAnonKey || '').trim();
    if (!window.supabase || !resolvedUrl || !resolvedKey) return null;

    ONLINE_CONFIG.supabaseUrl = resolvedUrl;
    ONLINE_CONFIG.supabaseAnonKey = resolvedKey;
    onlineSession.client = window.supabase.createClient(resolvedUrl, resolvedKey, { auth: { persistSession: false } });
    return onlineSession.client;
}

function generateRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
}

function updateOnlineBadge() {
    const badge = document.getElementById('online-status-badge');
    if (!badge) return;
    if (!onlineSession.enabled) {
        badge.classList.add('hidden');
        return;
    }
    badge.classList.remove('hidden');
    badge.textContent = `Salon ${onlineSession.roomCode} • Vous êtes J${onlineSession.myPlayerNum} (${onlineSession.statusText})`;
}

async function leaveOnlineRoom() {
    if (onlineSession.channel) {
        try {
            await onlineSession.channel.unsubscribe();
        } catch (_) {}
    }
    onlineSession.enabled = false;
    onlineSession.isHost = false;
    onlineSession.channel = null;
    onlineSession.roomCode = null;
    onlineSession.myPlayerNum = null;
    onlineSession.connectedPlayers = 1;
    onlineSession.statusText = 'Hors ligne';
    updateOnlineBadge();
}

async function joinOnlineRoom(roomCode, asHost = false, onStatusChange = null) {
    if (!onlineSession.client) {
        initSupabaseClient();
    }
    if (!onlineSession.client) {
        if (typeof onStatusChange === "function") {
            onStatusChange("Veuillez renseigner l'URL et la clé publique Supabase.");
        }
        return false;
    }

    const cleanCode = (roomCode || '').trim().toUpperCase();
    if (!cleanCode) {
        if (typeof onStatusChange === "function") {
            onStatusChange("Code de salon invalide.");
        }
        return false;
    }

    if (onlineSession.channel) {
        await onlineSession.channel.unsubscribe();
    }

    onlineSession.enabled = true;
    onlineSession.isHost = Boolean(asHost);
    onlineSession.roomCode = cleanCode;
    onlineSession.myPlayerNum = asHost ? 1 : 2;
    onlineSession.connectedPlayers = asHost ? 1 : 2;
    onlineSession.statusText = asHost ? 'En attente du Joueur 2...' : 'Connexion...';
    updateOnlineBadge();

    const channel = onlineSession.client.channel(`court-duel-${cleanCode}`, {
        config: { broadcast: { self: false } }
    });

    channel
        .on("broadcast", { event: "player_joined" }, () => {
            onlineSession.connectedPlayers = 2;
            onlineSession.statusText = 'Connecté (1v1)';
            updateOnlineBadge();
            if (typeof onStatusChange === "function") {
                onStatusChange("Joueur 2 connecté ! Lancement de la partie...");
            }
            if (onlineSession.myPlayerNum === 1 || onlineSession.isHost) {
                startFreshGame('online');
                broadcastGameState("GAME_START");
                if (typeof render === "function") render();
            }
        })
        .on("broadcast", { event: "sync_state" }, ({ payload }) => {
            applyRemoteGameState(payload);
        })
        .subscribe(async (status) => {
            if (status === "SUBSCRIBED") {
                if (onlineSession.myPlayerNum === 2) {
                    onlineSession.statusText = 'Connecté (1v1)';
                    updateOnlineBadge();
                    await channel.send({
                        type: "broadcast",
                        event: "player_joined",
                        payload: { from: 2 }
                    });
                    if (typeof onStatusChange === "function") {
                        onStatusChange(`Connecté au salon ${cleanCode}. En attente de l'état initial...`);
                    }
                } else if (typeof onStatusChange === "function") {
                    onStatusChange(`Salon ${cleanCode} créé. Partagez ce code au Joueur 2.`);
                }
            }
        });

    onlineSession.channel = channel;
    return true;
}

function broadcastGameState(reason = "MOVE") {
    const currentState = window.state || (typeof state !== "undefined" ? state : null);
    if (!onlineSession.enabled || !onlineSession.channel || !currentState) return;

    window.state = currentState;
    if (typeof state !== "undefined") {
        state = currentState;
    }

    const safeState = JSON.parse(JSON.stringify(currentState));
    onlineSession.channel
        .send({
            type: "broadcast",
            event: "sync_state",
            payload: { reason, state: safeState }
        })
        .catch((err) => console.error("[BROADCAST ERR]", err));
}

function applyRemoteGameState(payload) {
    if (!payload || !payload.state) return;

    if (typeof botTurnTimeout !== "undefined" && botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }

    const nextState = JSON.parse(JSON.stringify(payload.state));
    nextState.gameMode = "online";
    if (nextState.players?.[1]) nextState.players[1].name = getPlayerDisplayName(1, { gameMode: "online" });
    if (nextState.players?.[2]) nextState.players[2].name = getPlayerDisplayName(2, { gameMode: "online" });
    nextState.powerTargetMode = null;
    nextState.onTargetSelectedCallback = null;
    pendingSectionIdx = null;

    if (typeof state !== "undefined") {
        state = nextState;
    }
    window.state = nextState;
    currentGameMode = "online";

    if (typeof isProcessingClick !== "undefined" && typeof canLocalPlayerAct === "function") {
        isProcessingClick = !canLocalPlayerAct();
    }

    if (typeof hideActionBar === "function") {
        hideActionBar();
    }
    const dirModal = document.getElementById('section-direction-modal');
    if (dirModal) {
        dirModal.classList.add('hidden');
    }

    onlineSession.statusText = "Connecté (1v1)";
    if (typeof updateOnlineBadge === "function") {
        updateOnlineBadge();
    }

    if (typeof render === "function") {
        render();
    }

    if (typeof renderLogsFromState === "function") {
        renderLogsFromState();
    }

    if (payload.reason === "GAME_OVER" && typeof showEndGameModal === "function") {
        showEndGameModal();
    }
}

function canLocalPlayerAct() {
    if (!onlineSession.enabled) return true;
    if (!state) return false;
    const activePlayer = state.currentPlayer ?? 1;
    return activePlayer === onlineSession.myPlayerNum;
}

function changeGameMode(mode) {
    currentGameMode = mode;
    restartGame();
}

function openGameSetupModal(onStartGame) {
    const existing = document.getElementById('game-setup-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'game-setup-modal';
    modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2.5 md:p-4';

    const initialRollouts1 = typeof getAiRollouts === "function"
        ? getAiRollouts(1)
        : (typeof state?.aiRollouts?.[1] === "number" ? state.aiRollouts[1] : 70);
    const initialRollouts2 = typeof getAiRollouts === "function"
        ? getAiRollouts(2)
        : (typeof state?.aiRollouts?.[2] === "number" ? state.aiRollouts[2] : 70);

    const tier1 = getDifficultyTierInfo(initialRollouts1);
    const tier2 = getDifficultyTierInfo(initialRollouts2);

    modal.innerHTML = `
        <div class="w-full max-w-md rounded-2xl border border-stone-700 bg-stone-900 p-4 md:p-6 text-stone-100 shadow-2xl space-y-3.5 md:space-y-5 max-h-[92dvh] overflow-y-auto">
            <h2 class="text-lg md:text-xl font-bold text-amber-400 text-center">Configuration de la partie</h2>

            <!-- Choix du mode -->
            <div class="space-y-1.5 md:space-y-2">
                <label class="block text-xs font-semibold uppercase tracking-wider text-stone-400">Mode de jeu</label>
                <div class="grid grid-cols-2 gap-2" id="mode-selector">
                    <button type="button" data-mode="pve" class="mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-amber-500 bg-amber-500/20 text-amber-300 text-xs font-bold cursor-pointer transition">
                        Solo vs IA
                    </button>
                    <button type="button" data-mode="pvp" class="mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-stone-700 bg-stone-800 text-stone-300 text-xs font-bold cursor-pointer transition hover:border-stone-500">
                        2 Joueurs local
                    </button>
                    <button type="button" data-mode="eve" class="mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-stone-700 bg-stone-800 text-stone-300 text-xs font-bold cursor-pointer transition hover:border-stone-500">
                        2 IA local
                    </button>
                    <button type="button" data-mode="online" class="mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-stone-700 bg-stone-800 text-stone-300 text-xs font-bold cursor-pointer transition hover:border-stone-500">
                        2 Joueurs En ligne
                    </button>
                    <button type="button" data-mode="tutorial" class="mode-btn col-span-2 min-h-[42px] py-2 px-3 rounded-xl border border-emerald-700/60 bg-emerald-950/50 text-emerald-300 text-xs font-bold cursor-pointer transition hover:border-emerald-500">
                        🎓 Tutoriel guidé (Apprendre en jouant)
                    </button>
                </div>
            </div>

            <!-- Slider Rollouts IA 1 (visible uniquement en 2 IA local) -->
            <div id="ai1-level-group" class="space-y-2 hidden rounded-xl border border-stone-800 bg-stone-950/60 p-3">
                <div class="flex items-center justify-between gap-2">
                    <label for="ai1-rollouts-slider" class="text-xs font-semibold uppercase tracking-wider text-stone-400">Rollouts Robot 1</label>
                    <div class="flex items-center gap-2">
                        <span id="ai1-rollouts-value" class="font-mono text-xs font-bold text-amber-300">${initialRollouts1} rollouts</span>
                        <span id="ai1-level-badge" class="text-[11px] font-bold px-2 py-0.5 rounded-full border ${tier1.badgeClass}">${tier1.label}</span>
                    </div>
                </div>
                <input id="ai1-rollouts-slider" type="range" min="1" max="600" step="1" value="${initialRollouts1}"
                    class="w-full accent-amber-500 cursor-pointer">
                <div class="flex justify-between text-[10px] text-stone-500 font-mono">
                    <span>1 (Novice)</span>
                    <span>50</span>
                    <span>150</span>
                    <span>500</span>
                    <span>600+ (Maître)</span>
                </div>
            </div>

            <!-- Slider Rollouts IA 2 (visible en Solo vs IA et 2 IA local) -->
            <div id="ai2-level-group" class="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
                <div class="flex items-center justify-between gap-2">
                    <label id="ai2-level-label" for="ai2-rollouts-slider" class="text-xs font-semibold uppercase tracking-wider text-stone-400">Rollouts du Robot</label>
                    <div class="flex items-center gap-2">
                        <span id="ai2-rollouts-value" class="font-mono text-xs font-bold text-amber-300">${initialRollouts2} rollouts</span>
                        <span id="ai2-level-badge" class="text-[11px] font-bold px-2 py-0.5 rounded-full border ${tier2.badgeClass}">${tier2.label}</span>
                    </div>
                </div>
                <input id="ai2-rollouts-slider" type="range" min="1" max="600" step="1" value="${initialRollouts2}"
                    class="w-full accent-amber-500 cursor-pointer">
                <div class="flex justify-between text-[10px] text-stone-500 font-mono">
                    <span>1 (Novice)</span>
                    <span>50</span>
                    <span>150</span>
                    <span>500</span>
                    <span>600+ (Maître)</span>
                </div>
            </div>

            <!-- Aperçu mode Tutoriel -->
            <div id="tutorial-setup-info" class="hidden rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-3 text-xs text-emerald-100 space-y-1">
                <div class="font-bold text-emerald-300">Parcours d'initiation pas-à-pas</div>
                <p class="text-stone-300 leading-relaxed">Découvrez comment tracer un Cercle, calculer l'influence (1 à 4), activer les pouvoirs des Maisons et compter vos points finaux avec des conseils visuels.</p>
            </div>

            <!-- Options 2 Joueurs En ligne (Supabase Realtime) -->
            <div id="online-room-group" class="space-y-2.5 hidden rounded-xl border border-stone-700 bg-stone-950/60 p-3 text-xs">
                <div class="font-bold text-sky-400 uppercase tracking-wider">Salon 2 Joueurs En ligne (Supabase)</div>
                <input id="sb-url-input" type="text" placeholder="Supabase Project URL (https://xxx.supabase.co)" value="${ONLINE_CONFIG.supabaseUrl}"
                    class="w-full min-h-[38px] rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1.5 text-stone-100 focus:border-sky-400 focus:outline-none">
                <input id="sb-key-input" type="password" placeholder="Supabase Publishable / Anon Key" value="${ONLINE_CONFIG.supabaseAnonKey}"
                    class="w-full min-h-[38px] rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1.5 text-stone-100 focus:border-sky-400 focus:outline-none">

                <div class="flex gap-2">
                    <input id="room-code-input" type="text" maxlength="8" placeholder="CODE SALON" value="${onlineSession.roomCode || generateRoomCode()}"
                        class="flex-1 min-h-[38px] rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1.5 font-mono uppercase text-amber-300 focus:border-sky-400 focus:outline-none">
                    <button type="button" id="btn-gen-room" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-600 text-stone-200 font-semibold cursor-pointer">
                        Nouveau
                    </button>
                </div>

                <div class="grid grid-cols-2 gap-2">
                    <button type="button" id="btn-host-room" class="min-h-[40px] py-2 px-3 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-bold cursor-pointer transition">
                        Créer (Joueur 1)
                    </button>
                    <button type="button" id="btn-join-room" class="min-h-[40px] py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold cursor-pointer transition">
                        Rejoindre (Joueur 2)
                    </button>
                </div>

                <div id="online-lobby-status" class="text-stone-300 min-h-[1rem]"></div>
            </div>

            <button type="button" id="start-configured-game-btn" class="w-full min-h-[44px] py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shadow-lg cursor-pointer transition">
                Lancer la partie
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    let selectedMode = onlineSession.enabled ? 'online' : (state?.gameMode || 'pve');
    const modeButtons = modal.querySelectorAll('.mode-btn');
    const ai1Group = modal.querySelector('#ai1-level-group');
    const ai2Group = modal.querySelector('#ai2-level-group');
    const ai2Label = modal.querySelector('#ai2-level-label');
    const ai1Slider = modal.querySelector('#ai1-rollouts-slider');
    const ai2Slider = modal.querySelector('#ai2-rollouts-slider');
    const ai1ValEl = modal.querySelector('#ai1-rollouts-value');
    const ai2ValEl = modal.querySelector('#ai2-rollouts-value');
    const ai1BadgeEl = modal.querySelector('#ai1-level-badge');
    const ai2BadgeEl = modal.querySelector('#ai2-level-badge');
    const tutorialInfo = modal.querySelector('#tutorial-setup-info');
    const onlineGroup = modal.querySelector('#online-room-group');
    const startBtn = modal.querySelector('#start-configured-game-btn');
    const lobbyStatus = modal.querySelector('#online-lobby-status');

    const syncSliderDisplay = (sliderEl, valEl, badgeEl) => {
        if (!sliderEl || !valEl || !badgeEl) return;
        const count = Math.max(1, parseInt(sliderEl.value, 10) || 1);
        const tier = getDifficultyTierInfo(count);
        valEl.textContent = `${count} rollout${count > 1 ? 's' : ''}`;
        badgeEl.textContent = tier.label;
        badgeEl.className = `text-[11px] font-bold px-2 py-0.5 rounded-full border ${tier.badgeClass}`;
    };

    ai1Slider.addEventListener('input', () => syncSliderDisplay(ai1Slider, ai1ValEl, ai1BadgeEl));
    ai2Slider.addEventListener('input', () => syncSliderDisplay(ai2Slider, ai2ValEl, ai2BadgeEl));

    const updateVisibility = () => {
        modeButtons.forEach(btn => {
            const active = btn.dataset.mode === selectedMode;
            if (btn.dataset.mode === 'tutorial') {
                btn.className = active
                    ? 'mode-btn col-span-2 min-h-[42px] py-2 px-3 rounded-xl border border-emerald-400 bg-emerald-500/25 text-emerald-200 text-xs font-bold cursor-pointer transition'
                    : 'mode-btn col-span-2 min-h-[42px] py-2 px-3 rounded-xl border border-emerald-700/60 bg-emerald-950/50 text-emerald-300 text-xs font-bold cursor-pointer transition hover:border-emerald-500';
            } else {
                btn.className = active
                    ? 'mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-amber-500 bg-amber-500/20 text-amber-300 text-xs font-bold cursor-pointer transition'
                    : 'mode-btn min-h-[42px] py-2 px-2 rounded-xl border border-stone-700 bg-stone-800 text-stone-300 text-xs font-bold cursor-pointer transition hover:border-stone-500';
            }
        });

        const isOnline = selectedMode === 'online';
        const isTutorial = selectedMode === 'tutorial';
        ai1Group.classList.toggle('hidden', isOnline || isTutorial || selectedMode !== 'eve');
        ai2Group.classList.toggle('hidden', isOnline || isTutorial || selectedMode === 'pvp');
        ai2Label.textContent = selectedMode === 'eve' ? 'Rollouts Robot 2' : 'Rollouts du Robot';
        tutorialInfo.classList.toggle('hidden', !isTutorial);
        onlineGroup.classList.toggle('hidden', !isOnline);
        startBtn.classList.toggle('hidden', isOnline);
        startBtn.textContent = isTutorial ? 'Démarrer le tutoriel' : 'Lancer la partie';
    };

    modeButtons.forEach(btn => {
        btn.addEventListener('click', async () => {
            selectedMode = btn.dataset.mode;
            if (selectedMode !== 'online' && onlineSession.enabled) {
                await leaveOnlineRoom();
            }
            updateVisibility();
        });
    });

    modal.querySelector('#btn-gen-room').addEventListener('click', () => {
        modal.querySelector('#room-code-input').value = generateRoomCode();
    });

    const connectOnline = async (asHost) => {
        const urlVal = modal.querySelector('#sb-url-input').value;
        const keyVal = modal.querySelector('#sb-key-input').value;
        const codeVal = modal.querySelector('#room-code-input').value;
        initSupabaseClient(urlVal, keyVal);

        await joinOnlineRoom(codeVal, asHost, (msg) => {
            if (lobbyStatus) lobbyStatus.textContent = msg;
            if (asHost && msg.includes('Joueur 2 connecté')) {
                setTimeout(() => {
                    if (document.getElementById('game-setup-modal')) {
                        modal.remove();
                    }
                }, 400);
            }
        });

        if (!asHost && onlineSession.enabled) {
            setTimeout(() => {
                if (document.getElementById('game-setup-modal')) {
                    modal.remove();
                }
            }, 400);
        }
    };

    modal.querySelector('#btn-host-room').addEventListener('click', () => connectOnline(true));
    modal.querySelector('#btn-join-room').addEventListener('click', () => connectOnline(false));

    updateVisibility();

    startBtn.addEventListener('click', () => {
        const rollouts1 = Math.max(1, parseInt(ai1Slider.value, 10) || 70);
        const rollouts2 = Math.max(1, parseInt(ai2Slider.value, 10) || 70);
        const config = {
            gameMode: selectedMode,
            aiRollouts: {
                1: rollouts1,
                2: rollouts2
            },
            aiDifficulty: {
                1: getDifficultyTierInfo(rollouts1).key,
                2: getDifficultyTierInfo(rollouts2).key
            }
        };
        modal.remove();
        if (typeof onStartGame === 'function') {
            onStartGame(config);
        }
    });
}

// --- 2. GÉNÉRATION DU PAQUET ---
function generateDeck() {
    const uniquePairs = [
        ['y', 'n'], ['y', 'g'], ['y', 's'], ['y', 'r'], ['y', 'b'],
        ['n', 'g'], ['n', 's'], ['n', 'r'], ['n', 'b'],
        ['g', 's'], ['g', 'r'], ['g', 'b'],
        ['s', 'r'], ['s', 'b'],
        ['r', 'b']
    ];

    let cards = uniquePairs.map((pair, idx) => ({
        id: idx + 1,
        faceA: pair[0],
        faceB: pair[1],
        currentFace: pair[0],
        isMercenary: false,
        influence: 1
    }));

    cards.push({
        id: 99,
        faceA: 'm',
        faceB: 'm',
        currentFace: 'm',
        isMercenary: true,
        influence: 0
    });

    return cards;
}

// --- 3. CONTRÔLEUR DE TOUR ET VERROUILLAGE ---
function transitionTurn(nextPhase, nextPlayerNum) {
    if (typeof botTurnTimeout !== "undefined" && botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }

    if (nextPhase !== undefined) state.phase = nextPhase;
    if (nextPlayerNum !== undefined) state.currentPlayer = nextPlayerNum;

    const activePlayer = state.currentPlayer;
    const isHuman = typeof isHumanPlayer === "function"
        ? isHumanPlayer(activePlayer)
        : activePlayer === 1;

    if (!isHuman) {
        isProcessingClick = true;
        document.body.classList.add('ai-thinking');
        render();

        const delay = isTutorialMode() ? 550 : 800;
        botTurnTimeout = setTimeout(() => {
            botTurnTimeout = null;
            if (state.gameOver || state.currentPlayer !== activePlayer) return;

            if (typeof playMCTSTurn === "function") {
                playMCTSTurn(activePlayer);
            } else if (typeof playBotTurn === "function") {
                playBotTurn(activePlayer);
            }
        }, delay);
    } else {
        isProcessingClick = onlineSession.enabled ? !canLocalPlayerAct() : false;
        document.body.classList.remove('ai-thinking');
        if (typeof addLog === "function") {
            addLog(`C'est à ${getPlayerDisplayName(activePlayer)} de jouer.`);
        }
        render();
        if (onlineSession.enabled && typeof broadcastGameState === "function") {
            broadcastGameState("TURN_CHANGE");
        }
    }
}

// --- 4. INITIALISATION ---
function startFreshGame(modeOverride = null, aiDiffOverride = null, aiRolloutsOverride = null) {
    const resolvedMode = modeOverride || state?.gameMode || currentGameMode || 'pve';

    if (resolvedMode === 'tutorial') {
        startTutorialGame();
        return;
    }

    if (resolvedMode === 'online' && onlineSession?.enabled && (onlineSession?.myPlayerNum !== 1 && !onlineSession?.isHost)) {
        return;
    }

    if (botTurnTimeout) {
        clearTimeout(botTurnTimeout);
        botTurnTimeout = null;
    }

    const deck = generateDeck();
    isProcessingClick = false;

    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }

    deck.forEach(c => {
        if (!c.isMercenary && Math.random() > 0.5) {
            c.currentFace = c.faceB;
        }
    });

    const startingPlayer = Math.random() < 0.5 ? 1 : 2;
    currentGameMode = resolvedMode;

    const resolvedRollouts = aiRolloutsOverride || state?.aiRollouts || { 1: 70, 2: 70 };
    const resolvedDifficulty = aiDiffOverride || state?.aiDifficulty || {
        1: getDifficultyTierInfo(resolvedRollouts[1] || 70).key,
        2: getDifficultyTierInfo(resolvedRollouts[2] || 70).key
    };

    const p1Name = getPlayerDisplayName(1, { gameMode: resolvedMode, aiRollouts: resolvedRollouts });
    const p2Name = getPlayerDisplayName(2, { gameMode: resolvedMode, aiRollouts: resolvedRollouts });

    state = {
        gameId: 'game_' + Date.now(),
        gameMode: resolvedMode,
        tutorialActive: false,
        tutorialHintVisible: false,
        turn: 1,
        phase: 1,
        court: deck,
        firstPlayer: startingPlayer,
        currentPlayer: startingPlayer,
        bounds: { firstCardId: null, firstDir: 1, firstPlayerNum: null, secondCardId: null, secondPlayerNum: null },
        circleCardIds: [],
        powerTargetMode: null,
        validTargetIds: null,
        validTargetHouseKeys: null,
        players: {
            1: {
                name: p1Name,
                nobles: [],
                discard: [],
                mercenary: null,
                seals: { g: 0, n: 0, y: 0, s: 0 }
            },
            2: {
                name: p2Name,
                nobles: [],
                discard: [],
                mercenary: null,
                seals: { g: 0, n: 0, y: 0, s: 0 }
            }
        },
        logs: [`Nouvelle partie démarrée (${p1Name} vs ${p2Name}). Tour 1.`],
        aiRollouts: resolvedRollouts,
        aiDifficulty: resolvedDifficulty
    };

    window.state = state;

    if (typeof initMatchStats === "function") {
        initMatchStats(state.court, startingPlayer);
    }
    hideActionBar();
    syncPlayerLabelsInUI();
    renderHousesReference();
    updateOnlineBadge();
    transitionTurn(1, startingPlayer);
}

function restartGame() {
    startFreshGame(currentGameMode);
}

function isHumanPlayer(playerNum) {
    const mode = state?.gameMode || currentGameMode || 'pve';
    if (mode === 'pvp' || mode === 'online') return true;
    if (mode === 'eve') return false;
    if (mode === 'tutorial') return playerNum === 1;
    return playerNum === 1;
}

function getCardImagePath(card) {
    if (!card) return '';

    const cardsDir = typeof CARDS_DIR === 'string' ? CARDS_DIR : '';
    if (card.isMercenary) {
        return `${cardsDir}merc_m.png`;
    }

    const visualFace = card.visualFace || card.currentFace;
    if (!visualFace) {
        return '';
    }

    let otherFace = '';
    if (card.faceA && card.faceB) {
        otherFace = visualFace === card.faceA ? card.faceB : card.faceA;
    }

    return `${cardsDir}${visualFace}${otherFace}.png`;
}

// --- 5. GESTION DES PHASES ---
function confirmSectionDirection(dir) {
    if (!canLocalPlayerAct()) return;
    const modal = document.getElementById('section-direction-modal');
    if (modal) modal.classList.add('hidden');

    const actorNum = state.currentPlayer;
    if (pendingSectionIdx === null || !isHumanPlayer(actorNum)) return;

    const chosenCard = state.court[pendingSectionIdx];
    if (!chosenCard) return;

    state.bounds.firstCardId = chosenCard.id;
    state.bounds.firstDir = dir;
    state.bounds.firstPlayerNum = actorNum;
    pendingSectionIdx = null;

    const nextPlayer = actorNum === 1 ? 2 : 1;
    addLog(`${getPlayerDisplayName(actorNum)} a posé la 1ère section (direction : ${dir === 1 ? 'Droite' : 'Gauche'}).`);
    if (onlineSession.enabled && typeof broadcastGameState === "function") {
        broadcastGameState("FIRST_BOUND");
    }
    transitionTurn(1, nextPlayer);
}

function confirmSecondSection(idx) {
    if (!canLocalPlayerAct()) return;
    const actorNum = state.currentPlayer;
    const chosenCard = state.court[idx];
    if (!chosenCard || chosenCard.id === state.bounds.firstCardId) {
        addLog("Choisissez une carte différente pour fermer la section.");
        return;
    }

    const tempCircle = simulateCircle(state.bounds.firstCardId, state.bounds.firstDir, chosenCard.id, state.court);
    if (tempCircle.length < 2) {
        addLog("Attention : le Cercle doit contenir au moins 2 cartes !");
        return;
    }

    state.bounds.secondCardId = chosenCard.id;
    state.bounds.secondPlayerNum = actorNum;
    pendingSectionIdx = null;

    addLog(`${getPlayerDisplayName(actorNum)} a fermé la section.`);
    formCircleAndStartPhase2();
}

function simulateCircle(firstCardId, firstDir, secondCardId, courtList = state.court) {
    const startIdx = courtList.findIndex(c => c && c.id === firstCardId);
    const endIdx = courtList.findIndex(c => c && c.id === secondCardId);
    if (startIdx === -1 || endIdx === -1) return [];

    const totalCards = courtList.length;
    let circle = [];
    let current = startIdx;
    let safetyCounter = 0;

    while (safetyCounter < totalCards) {
        if (courtList[current]) circle.push(courtList[current].id);
        if (current === endIdx) break;

        current += firstDir;
        if (current >= totalCards) current = 0;
        if (current < 0) current = totalCards - 1;
        safetyCounter++;
    }
    return circle;
}

function formCircleAndStartPhase2() {
    state.circleCardIds = simulateCircle(
        state.bounds.firstCardId,
        state.bounds.firstDir,
        state.bounds.secondCardId,
        state.court
    );

    if (typeof recordTurnSectionSize === "function") {
        recordTurnSectionSize(state.turn, state.circleCardIds.length);
    }

    state.phase = 2;
    addLog(`Le Cercle est formé (${state.circleCardIds.length} cartes). ${getPlayerDisplayName(state.firstPlayer)} commence la Phase 2.`);
    transitionTurn(2, state.firstPlayer);
}

function handlePhase2TurnProgression(currentPickerNum) {
    if (currentPickerNum === state.firstPlayer) {
        const secondPlayerNum = state.firstPlayer === 1 ? 2 : 1;
        transitionTurn(2, secondPlayerNum);
    } else {
        advanceTurn();
    }
}

function advanceTurn() {
    if (state.turn >= 7 || state.court.length <= 2) {
        if (typeof triggerEndGame === "function") {
            triggerEndGame();
        }
        return;
    }

    state.turn++;
    state.firstPlayer = state.firstPlayer === 1 ? 2 : 1;

    state.bounds = {
        firstCardId: null,
        firstDir: 1,
        firstPlayerNum: null,
        secondCardId: null,
        secondPlayerNum: null
    };
    state.circleCardIds = [];

    if (typeof addLog === "function") {
        addLog(`--- Tour ${state.turn} ---`);
    }

    transitionTurn(1, state.firstPlayer);
}

// --- 6. INTERACTIONS JOUEUR HUMAIN ---
function handleCardClick(cardOrIdx) {
    if (!canLocalPlayerAct()) return;
    if (isProcessingClick) return;

    const actorNum = state.currentPlayer;
    let clickedCard = null;
    let cardIdx = -1;

    if (typeof cardOrIdx === 'object' && cardOrIdx !== null) {
        clickedCard = cardOrIdx;
        cardIdx = state.court.findIndex(c => c && c.id === clickedCard.id);
    } else {
        cardIdx = cardOrIdx;
        clickedCard = state.court[cardIdx];
    }

    if (state.powerTargetMode) {
        if (!clickedCard) return;

        if (Array.isArray(state.validTargetIds) && !state.validTargetIds.includes(clickedCard.id)) {
            return;
        }

        const cb = state.onTargetSelectedCallback;
        state.powerTargetMode = null;
        state.validTargetIds = null;
        hideActionBar();
        render();
        if (cb) cb(clickedCard);
        return;
    }

    if (state.phase === 1) {
        if (state.bounds.firstCardId === null) {
            pendingSectionIdx = cardIdx;
            const modal = document.getElementById('section-direction-modal');
            if (modal) {
                modal.classList.remove('hidden');
                renderTutorialUI();
            } else {
                confirmSectionDirection(1);
            }
        } else {
            confirmSecondSection(cardIdx);
        }
    } else if (state.phase === 2) {
        if (!clickedCard) return;

        if (!state.circleCardIds.includes(clickedCard.id)) {
            addLog("Cette carte est hors du Cercle !");
            return;
        }

        isProcessingClick = true;

        const influence = computeInfluence(state, actorNum, clickedCard);
        clickedCard.influence = influence;

        state.court.splice(cardIdx, 1);
        state.circleCardIds = state.circleCardIds.filter(id => id !== clickedCard.id);

        if (typeof recordTurnCardPick === "function") {
            recordTurnCardPick(state.turn, actorNum, clickedCard);
        }

        if (clickedCard.isMercenary) {
            state.players[actorNum].mercenary = clickedCard;
            addLog(`${getPlayerDisplayName(actorNum)} a pris le Mercenaire.`);
            if (onlineSession.enabled && typeof broadcastGameState === "function") {
                broadcastGameState("PICK_MERCENARY");
            }
            handlePhase2TurnProgression(actorNum);
        } else {
            state.players[actorNum].nobles.push(clickedCard);
            addLog(`${getPlayerDisplayName(actorNum)} a pris un noble ${HOUSES[clickedCard.currentFace].name} (Influence : ${influence}).`);

            applyHousePower(actorNum, clickedCard, influence, () => {
                render();
                setTimeout(() => {
                    handlePhase2TurnProgression(actorNum);
                }, 400);
            });
        }
    }
}

function computeInfluence(simState, playerNum, card) {
    if (!card || card.isMercenary) return 0;

    const normalInf = simState.court.filter(
        c => c && !c.isMercenary && simState.circleCardIds.includes(c.id) && c.currentFace === card.currentFace
    ).length;

    return Math.min(4, Math.max(1, normalInf));
}

function finishHousePower(onComplete) {
    if (typeof hideActionBar === "function") hideActionBar();
    if (typeof render === "function") render();
    if (onlineSession.enabled && typeof broadcastGameState === "function") {
        broadcastGameState("POWER_APPLIED");
    }
    if (typeof onComplete === "function") onComplete();
}

function applyPlayerBlackPower(playerNum, player, onComplete) {
    const validIds = (player.nobles || []).map(n => n.id);
    enableDirectCardTargetSelection(
        'n_power',
        'Corbeaux Noirs : Touchez un de vos nobles à retourner (ou Terminer pour passer) :',
        (target) => {
            if (target) {
                target.currentFace = target.currentFace === target.faceA ? target.faceB : target.faceA;
                recordTurnPowerDetail(state.turn, playerNum, `Retourne noble ➔ ${HOUSES[target.currentFace].name}`);
                addLog(`Noble retourné en ${HOUSES[target.currentFace].name}.`);
                if (player.seals.n < 2) {
                    player.seals.n++;
                    addLog(`Sceau noir placé (${player.seals.n}/2).`);
                }
            } else {
                recordTurnPowerDetail(state.turn, playerNum, "Pouvoir Noir passé");
                addLog("Pouvoir des Corbeaux Noirs passé.");
            }
            finishHousePower(onComplete);
        },
        validIds
    );
}

function applyPlayerGreenPower(playerNum, player, targets, onComplete) {
    const validIds = targets.map(n => n.id);
    enableDirectCardTargetSelection(
        'g_power',
        'Chênes Verts : Touchez un noble hors vert pour +1 influence (ou Terminer) :',
        (target) => {
            if (target && target.currentFace !== 'g') {
                target.influence = Math.min(4, (target.influence || 1) + 1);
                addLog(`+1 influence sur ${HOUSES[target.currentFace].name}.`);
                recordTurnPowerDetail(state.turn, playerNum, `+1 inf. sur ${HOUSES[target.currentFace].name} (➔ ${target.influence})`);
                if (target.influence === 4 && player.seals.g < 2) {
                    player.seals.g++;
                    addLog(`Sceau vert placé grâce au 4e point d'influence (${player.seals.g}/2).`);
                }
            } else {
                addLog("Pouvoir des Chênes Verts passé.");
                recordTurnPowerDetail(state.turn, playerNum, "Pouvoir Vert passé");
            }
            finishHousePower(onComplete);
        },
        validIds
    );
}

function applyPlayerYellowPower(playerNum, player, card, influence, targets, onComplete) {
    let pointsToDistribute = influence;
    const validIds = targets.filter(n => n && n.id !== card.id).map(n => n.id);
    const boostedMap = new Map();

    const getHouseLabel = (noble) => {
        if (!noble) return "Noble";
        return (typeof HOUSES !== "undefined" && HOUSES[noble.currentFace]?.name)
            ? HOUSES[noble.currentFace].name
            : noble.currentFace;
    };

    const formatBoostedSummary = () => {
        return Array.from(boostedMap.values())
            .map(item => `${item.label} (+${item.gained} ➔ ${item.finalInf})`)
            .join(", ");
    };

    enableDirectCardTargetSelection(
        'y_power',
        `Lions d'Or : Touchez un noble pour +1 influence (${pointsToDistribute} restants) ou Terminer :`,
        (target) => {
            if (target && target.id !== card.id && (target.influence || 1) < 4) {
                if (pointsToDistribute === influence) {
                    player.nobles = (player.nobles || []).filter(n => n.id !== card.id);
                    if (!player.discard) player.discard = [];
                    player.discard.push(card);
                }

                target.influence = (target.influence || 1) + 1;
                pointsToDistribute--;

                const prev = boostedMap.get(target.id);
                boostedMap.set(target.id, {
                    label: getHouseLabel(target),
                    gained: (prev ? prev.gained : 0) + 1,
                    finalInf: target.influence
                });

                if (target.influence === 4 && player.seals.y < 2) {
                    player.seals.y++;
                    addLog(`Sceau jaune placé (${player.seals.y}/2).`);
                }

                if (pointsToDistribute > 0) {
                    if (typeof render === "function") render();
                } else {
                    if (typeof recordTurnPowerDetail === "function") {
                        recordTurnPowerDetail(state.turn, playerNum, `Défausse Lion d'Or : ${formatBoostedSummary()}`);
                    }
                    finishHousePower(onComplete);
                }
            } else {
                if (pointsToDistribute === influence) {
                    addLog("Pouvoir des Lions d'Or ignoré : le noble est conservé.");
                    if (typeof recordTurnPowerDetail === "function") {
                        recordTurnPowerDetail(state.turn, playerNum, "Pouvoir Jaune passé (noble conservé)");
                    }
                } else if (boostedMap.size > 0 && typeof recordTurnPowerDetail === "function") {
                    recordTurnPowerDetail(state.turn, playerNum, `Défausse Lion d'Or : ${formatBoostedSummary()}`);
                }
                finishHousePower(onComplete);
            }
        },
        validIds
    );
}

function applyPlayerSilverPower(playerNum, player, card, houseInf, checkSuperPowerAndFinish) {
    const currentInf = card.influence || 1;

    const applyChoice = (choice) => {
        if (choice) {
            card.influence = houseInf;
            if (typeof addLog === "function") {
                addLog(`Influence des Cerfs d'Argent ajustée à ${houseInf}.`);
            }
        } else if (typeof addLog === "function") {
            addLog("Influence normale conservée.");
        }
        recordTurnPowerDetail(
            state.turn,
            playerNum,
            choice ? `Influence ajustée à ${houseInf}` : `Influence conservée (${currentInf})`
        );
        if (onlineSession.enabled && typeof broadcastGameState === "function") {
            broadcastGameState("SILVER_POWER");
        }
        checkSuperPowerAndFinish();
    };

    if (houseInf < currentInf && typeof enableDirectCardTargetSelection === "function") {
        enableDirectCardTargetSelection(
            's_power',
            `Cerfs d'Argent : Appliquer l'influence des maisons (${houseInf}) au lieu de (${currentInf}) ?`,
            applyChoice
        );
        return;
    }

    if (houseInf > currentInf) {
        const actionBar = document.getElementById('game-action-bar');
        if (actionBar) {
            actionBar.innerHTML = '';
            actionBar.style.display = 'flex';
            actionBar.classList.remove('hidden');

            const label = document.createElement('span');
            label.className = 'mr-2 font-semibold text-xs text-stone-100';
            label.textContent = `Cerfs d'Argent : Appliquer l'influence des maisons (${houseInf}) au lieu de ${currentInf} ?`;

            const applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.textContent = `Appliquer (${houseInf})`;
            applyBtn.className = 'min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer transition';
            bindTapAction(applyBtn, () => applyChoice(true));

            const keepBtn = document.createElement('button');
            keepBtn.type = 'button';
            keepBtn.textContent = `Garder (${currentInf})`;
            keepBtn.className = 'min-h-[36px] px-3 py-1.5 rounded-lg bg-stone-700 hover:bg-stone-600 text-stone-200 text-xs font-semibold border border-stone-500 cursor-pointer transition';
            bindTapAction(keepBtn, () => applyChoice(false));

            actionBar.appendChild(label);
            actionBar.appendChild(applyBtn);
            actionBar.appendChild(keepBtn);
            return;
        }
    }

    checkSuperPowerAndFinish();
}

function applyHousePower(playerNum, card, influence, onComplete) {
    const player = state.players?.[playerNum];
    if (!player || !card) {
        if (onComplete) onComplete();
        return;
    }

    const isHuman = typeof isHumanPlayer === "function" ? isHumanPlayer(playerNum) : playerNum === 1;
    const done = () => {
        if (onComplete) onComplete();
    };

    switch (card.currentFace) {
        case 'n': {
            if (!player.nobles || player.nobles.length === 0) return done();
            return isHuman
                ? applyPlayerBlackPower(playerNum, player, done)
                : applyAIBlackPower(playerNum, player, done);
        }

        case 'g': {
            const targets = (player.nobles || []).filter(
                n => n.id !== card.id && n.currentFace !== 'g' && (n.influence || 1) < 4
            );
            if (targets.length === 0) return done();
            return isHuman
                ? applyPlayerGreenPower(playerNum, player, targets, done)
                : applyAIGreenPower(playerNum, player, targets, done);
        }

        case 'y': {
            const targets = (player.nobles || []).filter(n => (n.influence || 1) < 4);
            return isHuman
                ? applyPlayerYellowPower(playerNum, player, card, influence, targets, done)
                : applyAIYellowPower(playerNum, player, card, influence, done);
        }

        case 's': {
            const playerNobles = (player.nobles || []).filter(n => n && n.id !== card.id);
            const distinctHouses = new Set(playerNobles.map(n => n.currentFace).filter(Boolean)).size;
            const houseInf = Math.min(4, Math.max(1, distinctHouses));

            const checkSuperPowerAndFinish = () => {
                if (typeof hideActionBar === "function") hideActionBar();
                const canTriggerSP =
                    distinctHouses >= 3 &&
                    player.seals &&
                    (player.seals['s'] || 0) === 0 &&
                    typeof triggerSilverSuperPower === "function";

                if (canTriggerSP) {
                    triggerSilverSuperPower(playerNum, () => {
                        if (typeof recordTurnPowerDetail === "function") {
                            recordTurnPowerDetail(state.turn, playerNum, "Superpouvoir Argent activé", 's');
                        }
                        if (typeof render === "function") render();
                        done();
                    });
                } else {
                    if (typeof render === "function") render();
                    done();
                }
            };

            return isHuman
                ? applyPlayerSilverPower(playerNum, player, card, houseInf, checkSuperPowerAndFinish)
                : applyAISilverPower(playerNum, player, card, houseInf, distinctHouses, checkSuperPowerAndFinish);
        }

        default:
            return done();
    }
}

function triggerSilverSuperPower(playerNum, callback) {
    const player = state.players[playerNum];
    const silverNobles = player.nobles.filter(n => n.currentFace === 's' && !n.isMercenary);
    const distinctHouses = new Set(player.nobles.map(n => n.currentFace)).size;

    const hasPower = silverNobles.length > 0 && (!player.seals || player.seals['s'] === 0) && distinctHouses >= 4;

    if (!hasPower) {
        if (callback) callback();
        return;
    }

    if (isHumanPlayer(playerNum)) {
        showActionBar("Cerfs d'Argent : Poser un sceau et +1 influence par maison ?", [
            {
                text: "Appliquer",
                class: "min-h-[36px] bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded text-xs font-bold",
                onClick: () => {
                    hideActionBar();
                    player.seals['s'] = 1;
                    addLog("Super-pouvoir Argent activé : Sceau posé.");

                    const houses = [...new Set(player.nobles.map(n => n.currentFace).filter(face => face && face !== 's'))];
                    let houseIdx = 0;

                    const promptNextHouse = () => {
                        if (houseIdx < houses.length) {
                            const houseKey = houses[houseIdx];
                            const noblesInHouse = player.nobles.filter(n => n.currentFace === houseKey && (n.influence || 1) < 4);
                            const validIds = noblesInHouse.map(n => n.id);

                            if (validIds.length === 0) {
                                addLog(`Aucun noble éligible avec < 4 d'influence pour la maison ${HOUSES[houseKey].name}.`);
                                houseIdx++;
                                promptNextHouse();
                                return;
                            }

                            enableDirectCardTargetSelection('s_house', `Cerfs d'Argent : Noble ${HOUSES[houseKey].name} (< 4 inf.) pour +1 inf.`, (selectedNoble) => {
                                if (selectedNoble && validIds.includes(selectedNoble.id)) {
                                    selectedNoble.influence = Math.min(4, (selectedNoble.influence || 1) + 1);
                                    addLog(`+1 influence accordé à un noble de la maison ${HOUSES[houseKey].name}.`);
                                    render();
                                }
                                houseIdx++;
                                promptNextHouse();
                            }, validIds);
                        } else {
                            state.powerTargetMode = null;
                            state.validTargetIds = null;
                            hideActionBar();
                            render();
                            if (onlineSession.enabled && typeof broadcastGameState === "function") {
                                broadcastGameState("SILVER_SUPER_POWER");
                            }
                            if (callback) callback();
                        }
                    };
                    promptNextHouse();
                }
            },
            {
                text: "Passer",
                class: "min-h-[36px] bg-gray-600 hover:bg-gray-500 text-white px-3 py-1.5 rounded text-xs font-bold",
                onClick: () => {
                    hideActionBar();
                    render();
                    if (callback) callback();
                }
            }
        ]);
    } else {
        player.seals['s'] = 1;
        const houses = [...new Set(player.nobles.map(n => n.currentFace).filter(face => face && face !== 's'))];
        houses.forEach(houseKey => {
            const noble = player.nobles.find(n => n.currentFace === houseKey && (n.influence || 1) < 4);
            if (noble) {
                noble.influence = Math.min(4, (noble.influence || 1) + 1);
            }
        });
        addLog(`Super-pouvoir Argent activé (${getPlayerDisplayName(playerNum)}).`);
        render();
        if (callback) callback();
    }
}

function getEffectiveNobleHouse(noble) {
    if (!noble) return null;
    return noble.assignedHouse || noble.blueTargetHouse || noble.currentFace || null;
}

function getPlayerHouseScores(playerNum) {
    const result = { g: 0, y: 0, n: 0, r: 0, b: 0, s: 0 };
    const nobles = Array.isArray(state?.players?.[playerNum]?.nobles)
        ? state.players[playerNum].nobles
        : [];

    const validNobles = nobles.filter(n => n && !n.isMercenary || (n && n.currentFace && n.currentFace !== 'm'));

    // Compter combien de cartes possède le joueur dans chaque maison
    const countByHouse = {};
    validNobles.forEach(n => {
        const h = getEffectiveNobleHouse(n);
        if (h) {
            countByHouse[h] = (countByHouse[h] || 0) + 1;
        }
    });

    // Calculer les points réels (Influence × Nombre de cartes de la même maison) pour chaque maison
    validNobles.forEach(n => {
        const h = getEffectiveNobleHouse(n);
        if (!h || !(h in result)) return;
        const houseCount = countByHouse[h] || 1;
        const inf = Number(n.influence) || 0;
        result[h] += inf * houseCount;
    });

    return result;
}

function calculateScore(playerNum) {
    const player = state.players[playerNum];
    if (!player) return 0;
    let total = 0;

    player.nobles.forEach(n => {
        const count = player.nobles.filter(x => x.currentFace === n.currentFace).length;
        let cardInf = n.influence;
        total += count * cardInf;
    });
    return total;
}

// --- 7. LOGIQUE DE L'IA ---
function playBotTurn(rollouts) {
    if (typeof state === "undefined" || !state || state.gameOver) return;

    const playerNum = state.currentPlayer;
    const isHuman = isHumanPlayer(playerNum);

    if (!isHuman && typeof playMCTSTurn === "function") {
        const resolvedRollouts = typeof rollouts === "number"
            ? rollouts
            : (typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70);

        playMCTSTurn(playerNum, resolvedRollouts);
    }
}

// --- 8. UTILITAIRES & INTERFACE ---
function showActionBar(message, buttons = []) {
    const actionBar = document.getElementById('game-action-bar');
    if (!actionBar) return;

    actionBar.style.display = 'flex';
    actionBar.classList.remove('hidden');

    const buttonsHtml = buttons.map((btn, index) => `
        <button id="btn-action-${index}" class="min-h-[36px] ${btn.class || 'px-3 py-1.5 bg-stone-800 hover:bg-stone-700 rounded text-stone-300 text-xs font-bold'}">
            ${btn.text}
        </button>
    `).join('');

    actionBar.innerHTML = `
        <span class="text-amber-400 font-bold leading-tight">${message}</span>
        <div class="flex items-center gap-2 flex-shrink-0">
            ${buttonsHtml}
        </div>
    `;

    buttons.forEach((btn, index) => {
        const el = document.getElementById(`btn-action-${index}`);
        if (el) bindTapAction(el, btn.onClick);
    });
}

function hideActionBar() {
    const statusBar = document.getElementById('status-bar');
    if (statusBar) {
        statusBar.classList.remove('bg-amber-900', 'text-amber-200', 'border', 'border-amber-500');
    }

    const actionBar = document.getElementById('game-action-bar');
    if (actionBar) {
        actionBar.style.display = 'none';
        actionBar.classList.add('hidden');
        actionBar.innerHTML = '';
    }

    if (state) {
        state.powerTargetMode = null;
        state.onTargetSelectedCallback = null;
    }
}

function renderLogsFromState() {
    if (!state || !Array.isArray(state.logs)) return;
    const logContainer = document.getElementById('game-logs');
    if (!logContainer) return;
    logContainer.innerHTML = '';
    state.logs.forEach((msg) => {
        const p = document.createElement('div');
        p.className = 'text-[11px] md:text-xs py-0.5 border-b border-stone-800';
        p.innerText = msg;
        logContainer.appendChild(p);
    });
    logContainer.scrollTop = logContainer.scrollHeight;
}

function addLog(message) {
    if (!state) return;
    if (!Array.isArray(state.logs)) state.logs = [];
    state.logs.push(message);
    const logContainer = document.getElementById('game-logs');
    if (logContainer) {
        const p = document.createElement('div');
        p.className = 'text-[11px] md:text-xs py-0.5 border-b border-stone-800';
        p.innerText = message;
        logContainer.appendChild(p);
        logContainer.scrollTop = logContainer.scrollHeight;
    }
}

function isMercenaryCard(card) {
    if (!card) return false;
    return Boolean(
        card.isMercenary ||
        card.type === 'mercenary' ||
        card.currentFace === 'mercenary' ||
        (typeof card.id === 'string' && card.id.startsWith('mercenary'))
    );
}

function renderMercenaryCard(playerNum) {
    const player = state.players?.[playerNum];
    const merc = player?.mercenary;
    if (!merc) return '';

    const assignedHouse = merc.assignedHouse || merc.house || null;
    const houseObj = (assignedHouse && typeof HOUSES !== "undefined") ? HOUSES[assignedHouse] : null;
    const borderClass = houseObj?.color || "bg-amber-900 border-amber-500";

    const mercCardObj = {
        ...merc,
        id: merc.id || `mercenary-p${playerNum}`,
        currentFace: merc.currentFace || 'mercenary',
        isMercenary: true
    };
    const imgPath = typeof getCardImagePath === "function" ? getCardImagePath(mercCardObj) : '';

    return `
        <div class="relative w-11 h-16 md:w-16 md:h-24 rounded-lg border-2 ${borderClass} shadow-md overflow-hidden flex flex-col justify-between p-0.5 md:p-1 select-none flex-shrink-0 bg-stone-900">
            ${imgPath ? `<img src="${imgPath}" alt="Mercenaire" class="absolute inset-0 w-full h-full object-cover z-0" onerror="this.style.display='none'">` : ''}
            <div class="relative z-10 mt-auto">
                ${houseObj ? `
                    <span class="block bg-stone-950/90 text-white text-[7px] md:text-[8px] font-semibold px-1 py-0.5 rounded text-center border border-white/20 truncate leading-tight">
                        ${houseObj.name || assignedHouse.toUpperCase()}
                    </span>
                ` : `
                    <span class="block bg-stone-900/85 text-amber-200 text-[7px] md:text-[8px] px-1 py-0.5 rounded text-center leading-tight">
                        À assigner
                    </span>
                `}
            </div>
        </div>
    `;
}

function assignMercenaryToHouse(playerNum, callback) {
    const player = state.players[playerNum];

    if (!player.mercenary) {
        if (callback) callback();
        return;
    }

    if (isHumanPlayer(playerNum)) {
        state.powerTargetMode = 'mercenary_house';
        state.validTargetIds = null;
        state.onTargetSelectedCallback = (houseKey) => {
            state.powerTargetMode = null;
            state.onTargetSelectedCallback = null;
            hideActionBar();

            player.mercenary.currentFace = houseKey;
            player.mercenary.influence = 0;
            player.nobles.push(player.mercenary);
            player.mercenary = null;

            addLog(`Mercenaire attribué à la maison ${HOUSES[houseKey].name} (0 influence).`);
            render();
            if (onlineSession.enabled && typeof broadcastGameState === "function") {
                broadcastGameState("ASSIGN_MERCENARY");
            }
            if (callback) callback();
        };

        showActionBar("Mercenaire : Touchez une Maison de référence pour lui attribuer :", []);
        render();
    } else {
        const availableHouses = Object.keys(HOUSES);
        const bestHouse = chooseBestMercenaryHouse(state, playerNum, availableHouses);

        player.mercenary.currentFace = bestHouse;
        player.mercenary.influence = 0;
        player.nobles.push(player.mercenary);
        player.mercenary = null;

        const houseName = HOUSES[bestHouse]?.name || bestHouse;
        if (typeof addLog === "function") {
            addLog(`${getPlayerDisplayName(playerNum)} : Assigne son Mercenaire à la maison ${houseName}.`);
        }
        if (typeof render === "function") render();
        if (typeof callback === "function") callback();
    }
}

function triggerEndGame() {
    if (onlineSession.enabled && onlineSession.myPlayerNum !== 1 && !onlineSession.isHost) {
        return;
    }
    triggerYellowSuperPower(1, () => {
        triggerYellowSuperPower(2, () => {
            triggerGreenSuperPower(1, () => {
                triggerGreenSuperPower(2, () => {
                    triggerBlackSuperPower(1, () => {
                        triggerBlackSuperPower(2, () => {
                            triggerRedEndGamePower(1, () => {
                                triggerRedEndGamePower(2, () => {
                                    isProcessingClick = false;
                                    triggerBlueEndGamePower(1, () => {
                                        triggerBlueEndGamePower(2, () => {
                                            assignMercenaryToHouse(1, () => {
                                                assignMercenaryToHouse(2, () => {
                                                    finalizeEndGameScoring();
                                                });
                                            });
                                        });
                                    });
                                });
                            });
                        });
                    });
                });
            });
        });
    });
}

function triggerYellowSuperPower(playerNum, callback) {
    const player = state.players[playerNum];
    const yellowSealsCount = player.seals ? (player.seals.y || 0) : 0;

    if (yellowSealsCount === 2 && player.discard && player.discard.length > 0) {
        const discardedYellows = player.discard.filter(c => c.currentFace === 'y' || c.faceA === 'y' || c.faceB === 'y');

        if (discardedYellows.length > 0) {
            discardedYellows.forEach(card => {
                card.currentFace = 'y';
                card.influence = 1;
                player.nobles.push(card);
            });

            player.discard = player.discard.filter(c => !discardedYellows.includes(c));
            addLog(`Super-pouvoir Jaune (${getPlayerDisplayName(playerNum)}) : ${discardedYellows.length} noble(s) jaune(s) récupéré(s) de la défausse avec 1 d'influence.`);
            render();
        }
    }

    callback();
}

function triggerGreenSuperPower(playerNum, callback) {
    const player = state.players[playerNum];
    const greenSealsCount = player.seals ? (player.seals.g || 0) : 0;

    if (greenSealsCount >= 2) {
        const greenNobles = player.nobles.filter(n => n.currentFace === 'g' && !n.isMercenary);

        if (greenNobles.length > 0) {
            greenNobles.forEach(card => {
                card.influence = Math.min(4, (card.influence || 1) + 1);
            });

            addLog(`Super-pouvoir Vert (${getPlayerDisplayName(playerNum)}) : +1 d'influence sur ${greenNobles.length} noble(s) vert(s).`);
            render();
        }
    }

    callback();
}

function triggerBlackSuperPower(playerNum, callback) {
    const player = state.players[playerNum];
    const blackSealsCount = player.seals ? (player.seals.n || 0) : 0;
    const flippableNobles = player.nobles.filter(n => !n.isMercenary && n.faceA && n.faceB);

    if (blackSealsCount < 2 || flippableNobles.length === 0) {
        callback();
        return;
    }

    if (isHumanPlayer(playerNum)) {
        const validIds = flippableNobles.map(n => n.id);

        enableDirectCardTargetSelection('black_superpower', "Super-pouvoir Noir : Touchez un de vos nobles à retourner (ou Terminer).", (chosenCard) => {
            if (chosenCard && validIds.includes(chosenCard.id)) {
                chosenCard.currentFace = chosenCard.currentFace === chosenCard.faceA ? chosenCard.faceB : chosenCard.faceA;
                addLog(`Super-pouvoir Noir (${getPlayerDisplayName(playerNum)}) : Noble retourné en ${HOUSES[chosenCard.currentFace].name}.`);
                render();
            }
            hideActionBar();
            callback();
        }, validIds);
    } else {
        let bestCard = null;
        let bestScoreGain = 0;
        const currentScore = calculateScore(playerNum);

        flippableNobles.forEach(card => {
            const originalFace = card.currentFace;
            card.currentFace = originalFace === card.faceA ? card.faceB : card.faceA;

            const simulatedScore = calculateScore(playerNum);
            const gain = simulatedScore - currentScore;

            if (gain > bestScoreGain) {
                bestScoreGain = gain;
                bestCard = card;
            }

            card.currentFace = originalFace;
        });

        if (bestCard) {
            bestCard.currentFace = bestCard.currentFace === bestCard.faceA ? bestCard.faceB : bestCard.faceA;
            const backFace = getBackFaceHouse(bestCard);
            addLog(`Super-pouvoir Noir (${getPlayerDisplayName(playerNum)}) : Retourne un noble ${HOUSES[backFace].name} en ${HOUSES[bestCard.currentFace].name}.`);
            render();
        } else {
            addLog(`Super-pouvoir Noir (${getPlayerDisplayName(playerNum)}) : Choisit de ne retourner aucun noble.`);
        }

        callback();
    }
}

function getBackFaceHouse(card) {
    return card.currentFace === card.faceA ? card.faceB : card.faceA;
}

function triggerRedEndGamePower(playerNum, callback) {
    const player = state.players[playerNum];
    const redNobles = player.nobles.filter(n => !n.isMercenary && n.currentFace === 'r');

    if (redNobles.length === 0) {
        callback();
        return;
    }

    if (isHumanPlayer(playerNum)) {
        let idx = 0;
        let flippedCount = 0;

        const promptNext = () => {
            if (idx < redNobles.length) {
                const card = redNobles[idx];
                const otherFace = card.currentFace === card.faceA ? card.faceB : card.faceA;

                showActionBar(`Loups Rouges : Retourner ce noble ?`, [
                    {
                        text: "Passer / Suivant",
                        class: "px-3 py-1 bg-stone-800 hover:bg-stone-700 rounded text-stone-300 text-xs font-bold",
                        onClick: () => {
                            hideActionBar();
                            idx++;
                            promptNext();
                        }
                    }
                ]);

                enableDirectCardTargetSelection('r_power', `Loups Rouges : Touchez le noble pour le retourner`, (choice) => {
                    if (choice && choice.id === card.id) {
                        card.currentFace = otherFace;
                        flippedCount++;
                        addLog(`Noble retourné en ${HOUSES[otherFace].name}.`);
                        render();
                    }
                    hideActionBar();
                    idx++;
                    promptNext();
                }, [card.id]);
            } else {
                hideActionBar();

                if (flippedCount >= 2) {
                    player.nobles.forEach(n => {
                        if (!n.isMercenary) {
                            const hasRedVerso = ((n.faceA === 'r' || n.faceB === 'r') && n.currentFace != 'r');
                            if (hasRedVerso) {
                                n.influence = Math.min(4, (n.influence || 1) + 1);
                            }
                        }
                    });
                    addLog("Super-pouvoir des Loups Rouges activé : +1 d'influence sur tous les nobles ayant un verso rouge.");
                    render();
                }
                callback();
            }
        };
        promptNext();
    } else {
        let flippedCount = 0;

        redNobles.forEach(card => {
            const otherFace = card.currentFace === card.faceA ? card.faceB : card.faceA;
            if (flippedCount < 2) {
                card.currentFace = otherFace;
                flippedCount++;
            }
        });

        if (flippedCount >= 2) {
            addLog(`Super-pouvoir des Loups Rouges activé (${getPlayerDisplayName(playerNum)}) : +1 d'influence sur les rouges.`);
            player.nobles.forEach(n => {
                if (!n.isMercenary && (n.faceA === 'r' || n.faceB === 'r')) {
                    n.influence = Math.min(4, (n.influence || 1) + 1);
                    addLog(`Noble ${n.currentFace} : ${n.influence - 1} -> ${n.influence}`);
                }
            });
            render();
        }

        callback();
    }
}

function getPlayerBlueScore(pNum) {
    const p = state.players?.[pNum];
    if (!p || !Array.isArray(p.nobles)) return 0;
    const blueNobles = p.nobles.filter(n => n.currentFace === 'b');
    const blueInfluence = blueNobles.reduce((sum, n) => sum + (n.influence || 1), 0);
    return blueNobles.length * blueInfluence;
}

function chooseBestBlueSuperPowerHouse(playerNum) {
    const houses = typeof HOUSES !== "undefined"
        ? Object.keys(HOUSES).filter(h => h !== 's')
        : ['y', 'g', 'n', 'r', 'b'];

    const nobles = state.players?.[playerNum]?.nobles || [];
    const countByHouse = {};
    const infByHouse = {};

    for (const n of nobles) {
        const h = n.assignedHouse || n.currentFace;
        if (!h || h === 's') continue;
        countByHouse[h] = (countByHouse[h] || 0) + 1;
        infByHouse[h] = (infByHouse[h] || 0) + (n.influence || 0);
    }

    let bestHouse = houses[0] || 'b';
    let bestScore = -Infinity;

    for (const h of houses) {
        const score = (countByHouse[h] || 0) * 10 + (infByHouse[h] || 0) * 2;
        if (score > bestScore) {
            bestScore = score;
            bestHouse = h;
        }
    }

    return bestHouse;
}

function applyBluePowerCard(playerNum, chosenCard, blueNoblesCount, chosenHouse = null) {
    if (!chosenCard) return false;

    const cardIdx = state.court.findIndex(c => c && c.id === chosenCard.id);
    if (cardIdx === -1) return false;

    const [extractedCard] = state.court.splice(cardIdx, 1);
    extractedCard.influence = blueNoblesCount;

    const originalVisualFace = extractedCard.visualFace || extractedCard.currentFace;
    extractedCard.visualFace = originalVisualFace;

    if (chosenHouse) {
        extractedCard.assignedHouse = chosenHouse;
        extractedCard.blueTargetHouse = chosenHouse;
    }

    state.players[playerNum].nobles.push(extractedCard);
    return true;
}

function promptBlueSuperPowerHouse(callback) {
    const houses = typeof HOUSES !== "undefined"
        ? Object.keys(HOUSES)
        : ['y', 'g', 'n', 'r', 'b', 's'];

    if (!state) {
        if (typeof callback === "function") callback(null);
        return;
    }

    state.powerTargetMode = 'blue_house';
    state.validTargetHouseKeys = houses;
    state.validTargetIds = houses.map((key) => `house_choice_${key}`);

    state.onTargetSelectedCallback = (selectedHouse) => {
        if (state.powerTargetMode === 'blue_house') {
            state.powerTargetMode = null;
        }
        state.validTargetHouseKeys = null;
        state.validTargetIds = null;
        state.onTargetSelectedCallback = null;

        if (typeof hideActionBar === "function") hideActionBar();
        if (typeof render === "function") render();
        if (typeof callback === "function") callback(selectedHouse);
    };

    const actionBar = document.getElementById('game-action-bar');
    if (actionBar) {
        actionBar.innerHTML = `<span class="font-bold text-xs text-amber-400">Superpouvoir Bleu : touchez une carte Maison (hors Argent)</span>`;
        actionBar.style.display = 'flex';
        actionBar.classList.remove('hidden');
    }

    if (typeof render === "function") render();
}

function triggerBlueEndGamePower(playerNum, callback) {
    const player = state.players?.[playerNum];
    if (!player) {
        if (typeof callback === "function") callback();
        return;
    }

    const getHouseLabel = (faceKey) => {
        if (!faceKey) return "Inconnue";
        return (typeof HOUSES !== "undefined" && HOUSES[faceKey]?.name)
            ? HOUSES[faceKey].name
            : faceKey;
    };

    const isMerc = (card) => {
        if (typeof isMercenaryCard === "function") return Boolean(isMercenaryCard(card));
        return Boolean(card?.isMercenary || card?.type === 'mercenary');
    };

    const hasBlueNoble = (player.nobles || []).some(
        n => n && n.currentFace === 'b' && !isMerc(n)
    );

    const p1BlueNobles = (state.players?.[1]?.nobles || []).filter(n => n && n.currentFace === 'b');
    const p1TotalBlueScore = typeof getPlayerBlueScore === "function" ? getPlayerBlueScore(1) : 0;

    const p2BlueNobles = (state.players?.[2]?.nobles || []).filter(n => n && n.currentFace === 'b');
    const p2TotalBlueScore = typeof getPlayerBlueScore === "function" ? getPlayerBlueScore(2) : 0;

    const isMajority = playerNum === 1
        ? p1TotalBlueScore > p2TotalBlueScore
        : p2TotalBlueScore > p1TotalBlueScore;

    const scoreDiff = Math.abs(p1TotalBlueScore - p2TotalBlueScore);
    const hasSuperPower = isMajority && scoreDiff >= 15;

    const courtCandidates = (Array.isArray(state?.court) ? state.court : [])
        .filter(c => c && !isMerc(c));

    if (!hasBlueNoble || !isMajority || courtCandidates.length === 0) {
        if (typeof callback === "function") callback();
        return;
    }

    const blueNoblesCount = playerNum === 1 ? p1BlueNobles.length : p2BlueNobles.length;
    const isHuman = typeof isHumanPlayer === "function" ? isHumanPlayer(playerNum) : playerNum === 1;

    if (!isHuman) {
        if (typeof applyAIBluePower === "function") {
            applyAIBluePower(playerNum, blueNoblesCount, hasSuperPower, callback);
        } else if (typeof callback === "function") {
            callback();
        }
        return;
    }

    const courtIds = courtCandidates.map(c => c.id);
    const actorName = getPlayerDisplayName(playerNum);

    const finishHumanPick = (chosenCard, selectedHouse = null) => {
        const originalFace = chosenCard.visualFace || chosenCard.currentFace;
        const originalName = getHouseLabel(originalFace);
        const cardInf = chosenCard.influence || 1;

        if (selectedHouse) {
            chosenCard.currentFace = selectedHouse;
        }

        if (typeof applyBluePowerCard === "function") {
            applyBluePowerCard(playerNum, chosenCard, blueNoblesCount, selectedHouse);
        }

        if (selectedHouse) {
            const targetName = getHouseLabel(selectedHouse);
            if (typeof addLog === "function") {
                addLog(`Superpouvoir Bleu (${actorName}) : Carte récupérée et placée en ${targetName}.`);
            }
            const conversionLabel = selectedHouse !== originalFace
                ? `${originalName} ➔ ${targetName}`
                : targetName;
            if (typeof recordTurnPowerDetail === "function") {
                recordTurnPowerDetail(state.turn, playerNum, `Prend ${conversionLabel} (Inf. ${cardInf})`, 'b');
            }
        } else {
            if (typeof addLog === "function") {
                addLog(`Pouvoir Bleu (${actorName}) : ${originalName} (Inf. ${cardInf}) récupérée depuis la Cour.`);
            }
            if (typeof recordTurnPowerDetail === "function") {
                recordTurnPowerDetail(state.turn, playerNum, `Prend ${originalName} (Inf. ${cardInf})`, null);
            }
        }

        if (typeof hideActionBar === "function") hideActionBar();
        if (typeof render === "function") render();
        if (typeof callback === "function") callback();
    };

    enableDirectCardTargetSelection(
        'blue_power',
        hasSuperPower
            ? "Superpouvoir Bleu (+15 pts) : Touchez une carte de la Cour puis sa couleur."
            : "Pouvoir Bleu : Touchez une carte dans la Cour à récupérer.",
        (chosenCard) => {
            if (chosenCard && courtIds.includes(chosenCard.id)) {
                if (hasSuperPower && typeof promptBlueSuperPowerHouse === "function") {
                    promptBlueSuperPowerHouse((selectedHouse) => {
                        finishHumanPick(chosenCard, selectedHouse);
                    });
                    return;
                }
                finishHumanPick(chosenCard, null);
                return;
            }

            if (typeof hideActionBar === "function") hideActionBar();
            if (typeof render === "function") render();
            if (typeof callback === "function") callback();
        },
        courtIds
    );
}

function finalizeEndGameScoring() {
    render();
    const s1 = calculateScore(1);
    const s2 = calculateScore(2);
    const name1 = getPlayerDisplayName(1);
    const name2 = getPlayerDisplayName(2);
    const winner = s1 > s2 ? `${name1} remporte la partie !` : s2 > s1 ? `${name2} remporte la partie !` : "Égalité parfaite !";
    addLog(`Fin de partie — ${name1} : ${s1} pts | ${name2} : ${s2} pts. ${winner}`);
    showEndGameModal(s1, s2);
    if (typeof broadcastGameState === "function") broadcastGameState("GAME_OVER");
}

function toggleRulesModal() {
    const modal = document.getElementById('rules-modal');
    if (modal) modal.classList.toggle('hidden');
}

function renderHouseCard(houseCode) {
    const p1Seals = state.players[1].seals[houseCode] || 0;
    const p2Seals = state.players[2].seals[houseCode] || 0;
    const maxSealsConfig = { g: 2, n: 2, y: 2, s: 1, r: 0, b: 0 };
    const maxSeals = maxSealsConfig[houseCode];

    const getBadgeClass = (seals) => {
        if (seals === 0) return 'bg-red-600 text-white';
        if (seals < maxSeals) return 'bg-amber-500 text-stone-950';
        return 'bg-emerald-600 text-white';
    };

    return `
        <div onclick="openHousePreview('${houseCode}')" class="house-card-wrapper relative inline-block">
            <img src="images/house_${houseCode}.png" alt="Maison ${houseCode}" class="house-ref-img w-9 h-12 md:w-20 md:h-28 object-cover rounded-md md:rounded-lg border border-stone-700 shadow">
            
            ${maxSeals > 0 ? `
                <div class="seal-badge absolute top-0.5 left-0.5 md:top-1 md:left-1 ${getBadgeClass(p1Seals)} font-bold text-[9px] md:text-xs leading-none px-1 md:px-1.5 py-0.5 rounded-full shadow border border-stone-900 flex items-center justify-center z-10 tabular-nums">
                    ${p1Seals}/${maxSeals}
                </div>
                <div class="seal-badge absolute top-0.5 right-0.5 md:top-1 md:right-1 ${getBadgeClass(p2Seals)} font-bold text-[9px] md:text-xs leading-none px-1 md:px-1.5 py-0.5 rounded-full shadow border border-stone-900 flex items-center justify-center z-10 tabular-nums">
                    ${p2Seals}/${maxSeals}
                </div>
            ` : ''}
        </div>
    `;
}

function renderHousesReference() {
    const container = document.getElementById('houses-reference-container');
    if (!container) return;

    container.innerHTML = '';

    const isMercenaryMode = (state.powerTargetMode === 'mercenary_house');
    const isBlueSuperPowerMode = (state.powerTargetMode === 'blue_house');

    COLOR_ORDER.forEach(houseKey => {
        const houseCardEl = document.createElement('div');
        const house = (typeof HOUSES !== "undefined" && HOUSES[houseKey])
            ? HOUSES[houseKey]
            : { color: 'border-stone-600' };

        let modeClasses = "";

        if (isMercenaryMode) {
            modeClasses = "ring-4 ring-emerald-400 cursor-pointer animate-pulse hover:scale-105 z-30 transition-all";
            bindTapAction(houseCardEl, () => {
                const cb = state.onTargetSelectedCallback;
                state.powerTargetMode = null;
                state.validTargetHouseKeys = null;
                state.validTargetIds = null;
                state.onTargetSelectedCallback = null;
                if (typeof hideActionBar === "function") hideActionBar();
                if (typeof cb === "function") cb(houseKey);
            });
        } else if (isBlueSuperPowerMode) {
            if (houseKey === 'm') {
                modeClasses = "opacity-30 pointer-events-none";
            } else {
                modeClasses = "ring-4 ring-sky-400 cursor-pointer animate-pulse hover:scale-105 z-30 transition-all";
                bindTapAction(houseCardEl, () => {
                    const cb = state.onTargetSelectedCallback;
                    state.powerTargetMode = null;
                    state.validTargetHouseKeys = null;
                    state.validTargetIds = null;
                    state.onTargetSelectedCallback = null;
                    if (typeof hideActionBar === "function") hideActionBar();
                    if (typeof cb === "function") cb(houseKey);
                });
            }
        } else {
            modeClasses = "opacity-85";
        }

        houseCardEl.className = `relative rounded-lg border-2 ${house.color} overflow-hidden shadow bg-stone-900 transition-all flex-shrink-0 ${modeClasses}`;
        houseCardEl.innerHTML = renderHouseCard(houseKey);

        container.appendChild(houseCardEl);
    });
}

function renderPlayerDiscardColumn(playerNum, slotId, countId) {
    const player = state?.players?.[playerNum];
    const discard = Array.isArray(player?.discard) ? player.discard : [];

    const countEl = document.getElementById(countId);
    if (countEl) {
        countEl.innerText = discard.length;
    }

    const slotEl = document.getElementById(slotId);
    if (!slotEl) return;

    if (discard.length === 0) {
        slotEl.innerHTML = `
            <div class="w-11 h-16 md:w-16 md:h-24 rounded-lg border border-dashed border-stone-700 bg-stone-900/50 flex items-center justify-center text-[9px] md:text-[10px] text-stone-500 text-center p-1 select-none flex-shrink-0">
                Vide
            </div>
        `;
        return;
    }

    slotEl.innerHTML = discard.map((card, index) => {
        const houseKey = card.currentFace || card.house || null;
        const house = (houseKey && typeof HOUSES !== "undefined" && HOUSES[houseKey])
            ? HOUSES[houseKey]
            : { name: "Carte", color: "bg-stone-800 border-stone-600" };
        const imgPath = typeof getCardImagePath === "function" ? getCardImagePath(card) : '';
        const overlapClass = index > 0 ? "-ml-6 md:-ml-8" : "";

        return `
            <div
                title="${house.name} (#${index + 1})"
                class="relative w-11 h-16 md:w-16 md:h-24 rounded-lg border-2 ${house.color} overflow-hidden flex flex-col justify-between p-0.5 md:p-1 bg-stone-900/75 shadow flex-shrink-0 opacity-75 hover:opacity-100 transition-all duration-150 ${overlapClass}"
            >
                ${imgPath ? `<img src="${imgPath}" alt="${house.name}" class="absolute inset-0 w-full h-full object-cover z-0" onerror="this.style.display='none'">` : ''}
            </div>
        `;
    }).join('');
}

function render() {
    if (!state) return;

    syncPlayerLabelsInUI();
    renderTutorialUI();

    const turnEl = document.getElementById('turn-display');
    const p1ScoreEl = document.getElementById('p1-score');
    const p2ScoreEl = document.getElementById('p2-score');
    if (turnEl) turnEl.innerText = state.turn;
    if (p1ScoreEl && typeof calculateScore === "function") p1ScoreEl.innerText = calculateScore(1);
    if (p2ScoreEl && typeof calculateScore === "function") p2ScoreEl.innerText = calculateScore(2);

    const isCurrentHuman = typeof isHumanPlayer === "function"
        ? isHumanPlayer(state.currentPlayer)
        : state.currentPlayer === 1;
    const localCanAct = canLocalPlayerAct();
    const canHumanInteract = state.powerTargetMode
        ? (!isProcessingClick && (typeof canLocalPlayerAct === "function" ? (canLocalPlayerAct() || state.powerTargetMode === 'blue_power') : true))
        : (isCurrentHuman && localCanAct && !isProcessingClick);

    const statusBar = document.getElementById('status-bar');
    if (statusBar && !state.powerTargetMode) {
        const activeName = getPlayerDisplayName(state.currentPlayer);
        const waitingSuffix = (onlineSession.enabled && !localCanAct) ? " — En attente de l'adversaire…" : "";
        if (state.phase === 1) {
            const step = state.bounds.firstCardId === null ? "Première Section" : "Seconde Section (Fermeture)";
            statusBar.innerText = `Tour ${state.turn} - Phase 1 : ${step} (${activeName} joue)${waitingSuffix}`;
        } else if (state.phase === 2) {
            statusBar.innerText = `Tour ${state.turn} - Phase 2 : Prise de carte dans le Cercle (${activeName} joue)${waitingSuffix}`;
        } else {
            statusBar.innerText = `Résolution fin de partie${waitingSuffix}`;
        }
    }

    const tutorialGuide = getTutorialGuidance();
    const recommendedSet = new Set(
        (isTutorialMode() && state.tutorialHintVisible && Array.isArray(tutorialGuide?.recommendedCourtIndices))
            ? tutorialGuide.recommendedCourtIndices
            : []
    );

    const courtContainer = document.getElementById('court-container');
    if (!courtContainer) return;
    courtContainer.innerHTML = '';

    const currentFirstIdx = state.court.findIndex(c => c && c.id === state.bounds.firstCardId);
    const currentSecondIdx = state.court.findIndex(c => c && c.id === state.bounds.secondCardId);

    const dir = state.bounds.firstDir;
    const hasFirstBound = (
        state.phase === 1 &&
        currentFirstIdx !== -1 &&
        (dir === 1 || dir === -1)
    );
    const previewSectionIndices = new Set();

    if (hasFirstBound) {
        const idx1 = currentFirstIdx;
        const idx2 = currentFirstIdx + dir;
        if (idx1 >= 0 && idx1 < state.court.length) previewSectionIndices.add(idx1);
        if (idx2 >= 0 && idx2 < state.court.length) previewSectionIndices.add(idx2);
    }

    state.court.forEach((card, idx) => {
        const cardEl = document.createElement('div');
        const house = (typeof HOUSES !== "undefined" && HOUSES[card.currentFace])
            ? HOUSES[card.currentFace]
            : { name: "Mercenaire", color: "bg-amber-900 border-amber-500" };
        const imgPath = typeof getCardImagePath === "function" ? getCardImagePath(card) : '';

        const isFirstBound = currentFirstIdx === idx;
        const isSecondBound = currentSecondIdx === idx;
        const isInCircle = state.circleCardIds && state.circleCardIds.includes(card.id);
        const isPreviewFirstTwo = previewSectionIndices.has(idx);
        const isRecommended = recommendedSet.has(idx);

        const marginClass = idx > 0 ? "-ml-7 md:-ml-12" : "";
        const circleHighlight = ((state.phase === 2 && isInCircle) || isPreviewFirstTwo)
            ? "ring-4 ring-amber-400 -translate-y-2 md:-translate-y-3 z-20"
            : "";
        const boundHighlight = (isFirstBound || isSecondBound) ? "ring-4 ring-sky-400" : "";
        const tutorialHintClass = isRecommended ? "tutorial-hint-card" : "";
        let isSelectable = false;

        if (state.powerTargetMode) {
            isSelectable = canHumanInteract
                && state.validTargetIds
                && state.validTargetIds.includes(card.id)
                && (typeof isMercenaryCard === "function" ? !isMercenaryCard(card) : true);
        } else {
            if (state.phase === 1) {
                isSelectable = canHumanInteract;
            } else if (state.phase === 2) {
                isSelectable = (canHumanInteract && state.circleCardIds && state.circleCardIds.includes(card.id));
            } else {
                isSelectable = false;
            }
        }

        const lockClass = isSelectable
            ? "cursor-pointer hover:scale-105 hover:z-30"
            : "pointer-events-none opacity-80 cursor-not-allowed";

        cardEl.className = `court-card relative w-12 h-20 md:w-28 md:h-44 rounded-lg md:rounded-xl border-2 ${house.color} shadow-lg overflow-hidden flex flex-col justify-between p-0.5 md:p-2 select-none flex-shrink-0 transition-all duration-200 ${marginClass} ${circleHighlight} ${boundHighlight} ${tutorialHintClass} ${lockClass}`;
        cardEl.innerHTML = `
            <img src="${imgPath}" alt="${house.name}" class="absolute inset-0 w-full h-full object-cover z-0" onerror="this.style.display='none'">
            ${isFirstBound ? `<span class="relative z-10 bg-sky-600 text-white text-[8px] md:text-[9px] px-1 rounded text-center leading-tight">Sec 1 (${dir === 1 ? '➔' : '◄'})</span>` : ''}
            ${isSecondBound ? '<span class="relative z-10 bg-sky-600 text-white text-[8px] md:text-[9px] px-1 rounded text-center leading-tight">Sec 2</span>' : ''}
            ${isRecommended ? '<span class="relative z-10 mt-auto bg-emerald-500 text-stone-950 font-extrabold text-[8px] md:text-[9px] px-1 rounded text-center leading-tight">Conseil</span>' : ''}
        `;

        if (isSelectable) {
            bindTapAction(cardEl, () => handleCardClick(idx));
        }

        courtContainer.appendChild(cardEl);
    });

    if (typeof renderHousesReference === "function") renderHousesReference();
    if (typeof renderPlayerZone === "function") {
        renderPlayerZone(1, 'p1-nobles', 'p1-mercenary-slot');
        renderPlayerZone(2, 'p2-nobles', 'p2-mercenary-slot');
    }

    const p1MercSlot = document.getElementById('p1-mercenary-slot');
    const p2MercSlot = document.getElementById('p2-mercenary-slot');
    if (p1MercSlot && typeof renderMercenaryCard === "function") p1MercSlot.innerHTML = renderMercenaryCard(1);
    if (p2MercSlot && typeof renderMercenaryCard === "function") p2MercSlot.innerHTML = renderMercenaryCard(2);

    if (typeof renderPlayerDiscardColumn === "function") {
        renderPlayerDiscardColumn(1, 'p1-discard-slot', 'p1-discard-count');
        renderPlayerDiscardColumn(2, 'p2-discard-slot', 'p2-discard-count');
    }
}

function renderPlayerZone(playerNum, containerId, mercenarySlotId) {
    const container = document.getElementById(containerId);
    if (container) {
        container.innerHTML = '';
        container.className = "flex gap-1.5 md:gap-3 items-start overflow-x-auto p-1 md:p-2";

        const groups = {};
        state.players[playerNum].nobles.forEach(noble => {
            if (!groups[noble.currentFace]) groups[noble.currentFace] = [];
            groups[noble.currentFace].push(noble);
        });

        const isThisPlayersTurn = (!onlineSession.enabled || onlineSession.myPlayerNum === playerNum);

        Object.keys(groups).forEach(houseCode => {
            const houseNobles = groups[houseCode];

            const colEl = document.createElement('div');
            colEl.className = "flex flex-col space-y-1 md:space-y-2 flex-shrink-0";

            houseNobles.forEach((noble) => {
                const el = document.createElement('div');
                const imgPath = getCardImagePath(noble);

                const isTargetable = (isThisPlayersTurn && isHumanPlayer(playerNum) && state.powerTargetMode && Array.isArray(state.validTargetIds))
                    ? state.validTargetIds.includes(noble.id)
                    : false;

                const house = HOUSES[noble.currentFace] || { color: 'border-stone-600' };
                const isPowerMode = Boolean(state.powerTargetMode);
                const lockClass = isTargetable
                    ? 'ring-4 ring-emerald-400 cursor-pointer animate-pulse hover:scale-105 z-30'
                    : (isPowerMode ? 'opacity-40 pointer-events-none' : '');

                el.className = `relative w-11 h-16 md:w-16 md:h-24 rounded-lg border-2 ${house.color} overflow-hidden shadow bg-stone-900 transition-all flex flex-col justify-end p-0.5 md:p-1 flex-shrink-0 ${lockClass}`;

                el.innerHTML = `
                    <img src="${imgPath}" alt="${house.name}" class="absolute inset-0 w-full h-full object-cover z-0" onerror="this.style.display='none'">
                    <div class="relative z-10 bg-black/75 rounded px-1 text-[8px] md:text-[9px] font-extrabold text-center text-white leading-tight">Inf:${noble.influence}</div>
                `;

                if (isTargetable && state.onTargetSelectedCallback) {
                    bindTapAction(el, () => state.onTargetSelectedCallback(noble));
                }

                colEl.appendChild(el);
            });

            container.appendChild(colEl);
        });
    }

    const mercSlot = document.getElementById(mercenarySlotId);
    if (mercSlot) {
        mercSlot.innerHTML = renderMercenaryCard(playerNum);
    }
}

function enableDirectCardTargetSelection(mode, promptText, callback, validIds = null) {
    state.powerTargetMode = mode;
    state.onTargetSelectedCallback = callback;
    state.validTargetIds = validIds;

    const statusBar = document.getElementById('status-bar');
    if (statusBar) {
        statusBar.innerText = promptText;
        statusBar.classList.add('bg-amber-900', 'text-amber-200', 'border', 'border-amber-500');
    }

    const actionBar = document.getElementById('game-action-bar');
    if (actionBar) {
        actionBar.style.display = 'flex';
        actionBar.classList.remove('hidden');
        actionBar.innerHTML = `
            <span class="text-amber-400 font-bold leading-tight">${promptText}</span>
            <button id="btn-cancel-power" class="min-h-[36px] px-3 py-1.5 bg-stone-800 hover:bg-stone-700 rounded text-stone-300 text-xs font-bold flex-shrink-0">Passer / Terminer</button>
        `;
        const cancelBtn = document.getElementById('btn-cancel-power');
        if (cancelBtn) {
            bindTapAction(cancelBtn, () => {
                const cb = state.onTargetSelectedCallback;
                state.powerTargetMode = null;
                state.validTargetIds = null;
                hideActionBar();
                render();
                if (cb) cb(null);
            });
        }
    } else {
        console.warn("Attention : élément 'game-action-bar' introuvable dans le DOM.");
    }

    render();
}

window.onload = () => {
    openGameSetupModal((config) => {
        startFreshGame(config.gameMode, config.aiDifficulty, config.aiRollouts);
        render();

        if (!isHumanPlayer(state.currentPlayer)) {
            setTimeout(() => playMCTSTurn(state.currentPlayer), 400);
        }
    });
};

// ==========================================
// MODULE DE SIMULATION ET ENTRAÎNEMENT IA
// ==========================================
function createSimulationState() {
    const deck = generateDeck();
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    deck.forEach(c => {
        if (!c.isMercenary && Math.random() > 0.5) {
            c.currentFace = c.faceB;
        }
    });

    return {
        isSimulation: true,
        turn: 1,
        phase: 1,
        court: deck,
        firstPlayer: Math.random() < 0.5 ? 1 : 2,
        currentPlayer: 1,
        bounds: { firstCardId: null, firstDir: 1, secondCardId: null },
        circleCardIds: [],
        players: {
            1: { nobles: [], mercenary: null, seals: { g: 0, n: 0, y: 0, s: 0 } },
            2: { nobles: [], mercenary: null, seals: { g: 0, n: 0, y: 0, s: 0 } }
        }
    };
}

function calculateSimulationScore(simState, playerNum) {
    if (!simState || typeof simState !== "object") return 0;

    const playersObj = simState.players || simState.state?.players;
    const player = playersObj ? playersObj[playerNum] : null;
    if (!player || !Array.isArray(player.nobles)) return 0;

    let total = 0;
    player.nobles.forEach(n => {
        if (!n) return;
        const count = player.nobles.filter(x => x && x.currentFace === n.currentFace).length;
        total += count * (n.influence || 1);
    });
    return total;
}

function runAdvancedAISimulation(numGames = 1000, useSmartAI = true) {
    console.time("SimulationDuration");

    let stats = {
        p1Wins: 0,
        p2Wins: 0,
        draws: 0,
        firstPlayerWins: 0,
        secondPlayerWins: 0,
        p1Scores: [],
        p2Scores: [],
        sealsObtained: { g: 0, n: 0, y: 0, s: 0 },
        superPowersTriggered: { y: 0, g: 0, n: 0, r: 0, b: 0, s: 0 },
        houseWins: { g: 0, n: 0, y: 0, s: 0, r: 0, b: 0 }
    };

    for (let g = 0; g < numGames; g++) {
        let simState = createSimulationState();
        const initialFirstPlayer = (g % 2 === 0) ? 1 : 2;
        simState.firstPlayer = initialFirstPlayer;

        let safetyCounter = 50;

        while (simState.turn <= 7 && simState.court.length > 2 && safetyCounter > 0) {
            safetyCounter--;

            const firstP = simState.firstPlayer;
            const secondP = firstP === 1 ? 2 : 1;

            simPhase1FirstBound(simState, firstP, useSmartAI);
            simPhase1SecondBound(simState, secondP, useSmartAI);

            simPhase2Pick(simState, firstP, useSmartAI, stats);
            simPhase2Pick(simState, secondP, useSmartAI, stats);

            if (simState.turn >= 7 || simState.court.length <= 2) {
                break;
            }
            simState.turn++;
            simState.firstPlayer = simState.firstPlayer === 1 ? 2 : 1;
            simState.bounds = { firstCardId: null, firstDir: 1, secondCardId: null };
            simState.circleCardIds = [];
        }

        resolveSimEndGame(simState, stats);

        const finalS1 = calculateSimulationScore(simState, 1);
        const finalS2 = calculateSimulationScore(simState, 2);
        stats.p1Scores.push(finalS1);
        stats.p2Scores.push(finalS2);

        let winner = 0;
        if (finalS1 > finalS2) {
            stats.p1Wins++;
            winner = 1;
        } else if (finalS2 > finalS1) {
            stats.p2Wins++;
            winner = 2;
        } else {
            stats.draws++;
        }

        if (winner !== 0) {
            if (winner === initialFirstPlayer) stats.firstPlayerWins++;
            else stats.secondPlayerWins++;

            const winNobles = simState.players[winner].nobles;
            const counts = {};
            winNobles.forEach(n => counts[n.currentFace] = (counts[n.currentFace] || 0) + 1);
            let topHouse = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
            if (topHouse && stats.houseWins[topHouse] !== undefined) {
                stats.houseWins[topHouse]++;
            }
        }
    }

    console.timeEnd("SimulationDuration");
    printSimulationReport(numGames, useSmartAI, stats);
}

function simPhase1FirstBound(simState, playerNum, useSmartAI) {
    if (simState.court.length < 2) return;
    let chosenIdx = Math.floor(Math.random() * simState.court.length);
    let chosenDir = Math.random() < 0.5 ? 1 : -1;

    if (useSmartAI) {
        const ownedColors = new Set(simState.players[playerNum].nobles.map(n => n.currentFace));
        const matchIdx = simState.court.findIndex(c => !c.isMercenary && ownedColors.has(c.currentFace));
        if (matchIdx !== -1) chosenIdx = matchIdx;
    }

    simState.bounds.firstCardId = simState.court[chosenIdx].id;
    simState.bounds.firstDir = chosenDir;
}

function simPhase1SecondBound(simState, playerNum, useSmartAI) {
    const available = simState.court.filter(c => c.id !== simState.bounds.firstCardId);
    const valid = available.filter(c => simulateCircle(simState.bounds.firstCardId, simState.bounds.firstDir, c.id, simState.court).length >= 2);

    let chosen = valid.length > 0 ? valid[0] : available[0];
    if (useSmartAI && valid.length > 0) {
        const ownedColors = new Set(simState.players[playerNum].nobles.map(n => n.currentFace));
        const bestClose = valid.find(c => ownedColors.has(c.currentFace));
        if (bestClose) chosen = bestClose;
    }

    if (chosen) {
        simState.bounds.secondCardId = chosen.id;
        simState.circleCardIds = simulateCircle(simState.bounds.firstCardId, simState.bounds.firstDir, chosen.id, simState.court);
    }
}

function simPhase2Pick(simState, playerNum, useSmartAI, stats) {
    const circleCards = simState.court.filter(c => c && simState.circleCardIds.includes(c.id));
    if (circleCards.length === 0) return;

    let chosenCard = circleCards[0];

    if (useSmartAI) {
        let bestScore = -999;
        const player = simState.players[playerNum];

        circleCards.forEach(card => {
            let evalScore = 0;
            if (card.isMercenary) {
                evalScore = 3.5;
            } else {
                const inf = computeInfluence(simState, playerNum, card);
                const sameHouseCount = player.nobles.filter(n => n.currentFace === card.currentFace).length;
                evalScore = inf * (sameHouseCount + 1);

                if (inf === 4 && player.seals[card.currentFace] !== undefined && player.seals[card.currentFace] < 2) {
                    evalScore += 4;
                }
            }
            if (evalScore > bestScore) {
                bestScore = evalScore;
                chosenCard = card;
            }
        });
    }

    const idx = simState.court.findIndex(c => c.id === chosenCard.id);
    if (idx !== -1) simState.court.splice(idx, 1);
    simState.circleCardIds = simState.circleCardIds.filter(id => id !== chosenCard.id);

    if (chosenCard.isMercenary) {
        simState.players[playerNum].mercenary = chosenCard;
    } else {
        const inf = computeInfluence(simState, playerNum, chosenCard);
        chosenCard.influence = inf;
        simState.players[playerNum].nobles.push(chosenCard);
        applySimHousePower(simState, playerNum, chosenCard, inf, stats);
    }
}

function applySimHousePower(simState, playerNum, card, influence, stats) {
    const player = simState.players[playerNum];

    if (card.currentFace === 'n' && player.nobles.length > 0) {
        const target = player.nobles.find(n => !n.isMercenary && n.id !== card.id) || player.nobles[0];
        if (target && !target.isMercenary) {
            target.currentFace = target.currentFace === target.faceA ? target.faceB : target.faceA;
            if (player.seals.n < 2) {
                player.seals.n++;
                stats.sealsObtained.n++;
            }
        }
    } else if (card.currentFace === 'g') {
        const targets = player.nobles.filter(n => n.id !== card.id && n.currentFace !== 'g' && (n.influence || 1) < 4);
        if (targets.length > 0) {
            const target = targets.find(n => n.influence === 3) || targets[0];
            target.influence = Math.min(4, (target.influence || 1) + 1);
            if (target.influence === 4 && player.seals.g < 2) {
                player.seals.g++;
                stats.sealsObtained.g++;
            }
        }
    } else if (card.currentFace === 'y') {
        const targets = player.nobles.filter(n => n.id !== card.id && n.currentFace !== 'g' && (n.influence || 1) < 4);
        if (targets.length > 0 && influence >= 2) {
            player.nobles = player.nobles.filter(n => n.id !== card.id);
            if (!player.discard) player.discard = [];
            player.discard.push(card);

            let pts = influence;
            while (pts > 0) {
                const t = player.nobles.find(n => n.currentFace !== 'g' && (n.influence || 1) < 4);
                if (!t) break;
                t.influence = (t.influence || 1) + 1;
                if (t.influence === 4 && player.seals.y < 2) {
                    player.seals.y++;
                    stats.sealsObtained.y++;
                }
                pts--;
            }
        }
    } else if (card.currentFace === 's') {
        const distinctHouses = new Set(player.nobles.map(n => n.currentFace)).size;
        if (distinctHouses >= 4 && player.seals.s === 0) {
            player.seals.s = 1;
            stats.sealsObtained.s++;
            stats.superPowersTriggered.s++;
            const houses = [...new Set(player.nobles.map(n => n.currentFace))];
            houses.forEach(h => {
                const n = player.nobles.find(x => x.currentFace === h && (x.influence || 1) < 4);
                if (n) n.influence++;
            });
        }
    }
}

function resolveSimEndGame(simState, stats) {
    [1, 2].forEach(pNum => {
        const player = simState.players[pNum];

        if (player.seals.y === 2 && player.discard && player.discard.length > 0) {
            const yellows = player.discard.filter(c => c.currentFace === 'y' || c.faceA === 'y' || c.faceB === 'y');
            if (yellows.length > 0) {
                stats.superPowersTriggered.y++;
                yellows.forEach(c => {
                    c.currentFace = 'y';
                    c.influence = 1;
                    player.nobles.push(c);
                });
            }
        }

        if (player.seals.g >= 2) {
            const greens = player.nobles.filter(n => n.currentFace === 'g' && !n.isMercenary);
            if (greens.length > 0) {
                stats.superPowersTriggered.g++;
                greens.forEach(c => c.influence = Math.min(4, (c.influence || 1) + 1));
            }
        }

        if (player.seals.n >= 2) {
            const flippable = player.nobles.filter(n => !n.isMercenary && n.faceA && n.faceB);
            let bestCard = null;
            let bestGain = 0;
            const baseScore = calculateSimulationScore(simState, pNum);

            flippable.forEach(c => {
                const orig = c.currentFace;
                c.currentFace = orig === c.faceA ? c.faceB : c.faceA;
                const gain = calculateSimulationScore(simState, pNum) - baseScore;
                if (gain > bestGain) {
                    bestGain = gain;
                    bestCard = c;
                }
                c.currentFace = orig;
            });

            if (bestCard) {
                bestCard.currentFace = bestCard.currentFace === bestCard.faceA ? bestCard.faceB : bestCard.faceA;
                stats.superPowersTriggered.n++;
            }
        }

        const redNobles = player.nobles.filter(n => !n.isMercenary && n.currentFace === 'r');
        let flippedRed = 0;
        redNobles.forEach(c => {
            if (flippedRed < 2) {
                c.currentFace = c.currentFace === c.faceA ? c.faceB : c.faceA;
                flippedRed++;
            }
        });
        if (flippedRed >= 2) {
            stats.superPowersTriggered.r++;
            player.nobles.forEach(n => {
                if (!n.isMercenary && (n.faceA === 'r' || n.faceB === 'r') && n.currentFace !== 'r') {
                    n.influence = Math.min(4, (n.influence || 1) + 1);
                }
            });
        }
    });

    const getBlueScore = (pNum) => {
        const blues = simState.players[pNum].nobles.filter(n => n.currentFace === 'b');
        const inf = blues.reduce((s, n) => s + (n.influence || 1), 0);
        return blues.length * inf;
    };
    const b1 = getBlueScore(1);
    const b2 = getBlueScore(2);

    if (simState.court.length > 0 && b1 !== b2) {
        const winnerBlue = b1 > b2 ? 1 : 2;
        const pBlue = simState.players[winnerBlue];
        if (pBlue.nobles.some(n => n.currentFace === 'b' && !n.isMercenary)) {
            stats.superPowersTriggered.b++;
            const taken = simState.court.shift();
            taken.influence = pBlue.nobles.filter(n => n.currentFace === 'b').length;
            pBlue.nobles.push(taken);
        }
    }

    [1, 2].forEach(pNum => {
        const player = simState.players[pNum];
        if (player.mercenary) {
            const counts = {};
            player.nobles.forEach(n => counts[n.currentFace] = (counts[n.currentFace] || 0) + 1);
            const bestHouse = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'y';
            player.mercenary.currentFace = bestHouse;
            player.mercenary.influence = 0;
            player.nobles.push(player.mercenary);
            player.mercenary = null;
        }
    });
}

function printSimulationReport(numGames, useSmartAI, stats) {
    const avgS1 = (stats.p1Scores.reduce((a, b) => a + b, 0) / numGames).toFixed(1);
    const avgS2 = (stats.p2Scores.reduce((a, b) => a + b, 0) / numGames).toFixed(1);
    const decisiveGames = stats.firstPlayerWins + stats.secondPlayerWins;
    const firstPlayerWinRate = decisiveGames > 0 ? ((stats.firstPlayerWins / decisiveGames) * 100).toFixed(1) : 0;

    console.log(`==================================================`);
    console.log(`📊 RAPPORT D'ANALYSE (${numGames} parties | IA Intelligente : ${useSmartAI})`);
    console.log(`==================================================`);
    console.log(`🏆 VICTOIRES GLOBALES :`);
    console.log(`   - Joueur 1 : ${stats.p1Wins} (${((stats.p1Wins / numGames) * 100).toFixed(1)}%) | Score moyen : ${avgS1} pts`);
    console.log(`   - Joueur 2 : ${stats.p2Wins} (${((stats.p2Wins / numGames) * 100).toFixed(1)}%) | Score moyen : ${avgS2} pts`);
    console.log(`   - Égalités : ${stats.draws}`);
    console.log(`--------------------------------------------------`);
    console.log(`🎲 AVANTAGE DU PREMIER JOUEUR (hors égalités) :`);
    console.log(`   - Victoires du 1er joueur initial : ${stats.firstPlayerWins} (${firstPlayerWinRate}%)`);
    console.log(`   - Victoires du 2nd joueur initial : ${stats.secondPlayerWins} (${(100 - firstPlayerWinRate).toFixed(1)}%)`);
    console.log(`--------------------------------------------------`);
    console.log(`🛡️ SCEAUX OBTENUS (Total sur ${numGames} parties) :`);
    console.log(`   - Vert (g) : ${stats.sealsObtained.g} | Noir (n) : ${stats.sealsObtained.n} | Jaune (y) : ${stats.sealsObtained.y} | Argent (s) : ${stats.sealsObtained.s}`);
    console.log(`⚡ POUVOIRS / SUPER-POUVOIRS ACTIVÉS :`);
    console.log(`   - Argent : ${stats.superPowersTriggered.s} | Jaune : ${stats.superPowersTriggered.y} | Vert : ${stats.superPowersTriggered.g} | Noir : ${stats.superPowersTriggered.n} | Rouge : ${stats.superPowersTriggered.r} | Bleu : ${stats.superPowersTriggered.b}`);
    console.log(`🏰 MAISON DOMINANTE DU VAINQUEUR :`);
    console.log(`   - Vert: ${stats.houseWins.g} | Noir: ${stats.houseWins.n} | Jaune: ${stats.houseWins.y} | Argent: ${stats.houseWins.s} | Rouge: ${stats.houseWins.r} | Bleu: ${stats.houseWins.b}`);
    console.log(`==================================================`);
}

// ============================================================================
// MODULE MCTS COMPLET (JEU RÉEL + BENCHMARK MCTS VS MCTS)
// ============================================================================
function cloneMCTSState(currentState) {
    const copy = JSON.parse(JSON.stringify(currentState));
    copy.isSimulation = true;
    delete copy.matchStats;

    if (!copy.bounds) {
        copy.bounds = { firstCardId: null, firstDir: 1, secondCardId: null, firstPlayerNum: null, secondPlayerNum: null };
    }
    if (!Array.isArray(copy.circleCardIds)) copy.circleCardIds = [];
    if (!Array.isArray(copy.court)) copy.court = [];
    if (!copy.players) copy.players = {};

    [1, 2].forEach((pNum) => {
        if (!copy.players[pNum]) {
            copy.players[pNum] = { nobles: [], mercenary: null, seals: {}, discard: [] };
        }
        copy.players[pNum].nobles = Array.isArray(copy.players[pNum].nobles) ? copy.players[pNum].nobles : [];
        copy.players[pNum].discard = Array.isArray(copy.players[pNum].discard) ? copy.players[pNum].discard : [];
        copy.players[pNum].mercenary = copy.players[pNum].mercenary || null;
        copy.players[pNum].seals = Object.assign({ g: 0, n: 0, y: 0, s: 0 }, copy.players[pNum].seals || {});
    });

    return copy;
}

function createDummyMCTSStats() {
    return {
        sealsObtained: { g: 0, n: 0, y: 0, s: 0 },
        superPowersTriggered: { y: 0, g: 0, n: 0, r: 0, b: 0, s: 0 }
    };
}

function mctsApplyCardPick(simState, playerNum, card, stats = createDummyMCTSStats()) {
    if (!card) return;

    const idx = simState.court.findIndex((c) => c && c.id === card.id);
    if (idx !== -1) simState.court.splice(idx, 1);
    simState.circleCardIds = (simState.circleCardIds || []).filter((id) => id !== card.id);

    const cardCopy = { ...card };

    if (cardCopy.isMercenary) {
        simState.players[playerNum].mercenary = cardCopy;
    } else {
        const inf = typeof computeInfluence === "function"
            ? computeInfluence(simState, playerNum, cardCopy)
            : (cardCopy.influence || 0);
        cardCopy.influence = inf;
        simState.players[playerNum].nobles.push(cardCopy);

        if (typeof applySimHousePower === "function") {
            applySimHousePower(simState, playerNum, cardCopy, inf, stats);
        }
    }
}

function mctsEvaluateScore(simState, playerNum) {
    if (typeof calculateSimulationScore === "function") {
        return calculateSimulationScore(simState, playerNum);
    }
    const p = simState.players[playerNum];
    if (!p) return 0;
    const noblesScore = (p.nobles || []).reduce((acc, c) => acc + (c.influence || 0), 0);
    const sealsScore = Object.values(p.seals || {}).reduce((acc, v) => acc + (v || 0) * 2, 0);
    const mercScore = p.mercenary ? (p.mercenary.influence || 1) : 0;
    return noblesScore + sealsScore + mercScore;
}

function runQuickRollout(simState, perspectivePlayer) {
    const stats = createDummyMCTSStats();
    let safety = 30;

    while (simState.turn <= 7 && simState.court.length > 2 && safety > 0) {
        safety--;

        const validIdxs = simState.court
            .map((c, i) => (c ? i : null))
            .filter((i) => i !== null);

        if (validIdxs.length < 2) break;

        const firstP = simState.firstPlayer || 1;
        const secondP = firstP === 1 ? 2 : 1;

        const c1 = simState.court[validIdxs[0]].id;
        const dir = Math.random() < 0.5 ? 1 : -1;
        const c2 = simState.court[validIdxs[validIdxs.length - 1]].id;

        const circleIds = typeof simulateCircle === "function"
            ? simulateCircle(c1, dir, c2, simState.court)
            : [c1, c2];

        const pool = simState.court.filter((c) => c && circleIds.includes(c.id));
        const activePool = pool.length > 0 ? pool : [simState.court[validIdxs[0]]];

        [firstP, secondP].forEach((pNum) => {
            if (activePool.length > 0 && simState.court.length > 2) {
                const pickIdx = Math.floor(Math.random() * activePool.length);
                const picked = activePool.splice(pickIdx, 1)[0];
                mctsApplyCardPick(simState, pNum, picked, stats);
            }
        });

        simState.turn = (simState.turn || 1) + 1;
        simState.firstPlayer = secondP;
        simState.bounds = { firstCardId: null, firstDir: 1, secondCardId: null };
        simState.circleCardIds = [];
    }

    if (typeof resolveSimEndGame === "function") {
        resolveSimEndGame(simState, stats);
    }

    const s1 = mctsEvaluateScore(simState, 1);
    const s2 = mctsEvaluateScore(simState, 2);

    if (s1 > s2) return 1;
    if (s2 > s1) return 2;
    return 0;
}

function mctsSimChoosePhase1First(baseState, playerNum, iterations = 50) {
    const validIdxs = baseState.court
        .map((c, i) => (c ? i : null))
        .filter((i) => i !== null);

    if (validIdxs.length === 0) return null;

    let bestScore = -1;
    let bestMove = null;

    for (const idx of validIdxs) {
        const card = baseState.court[idx];
        for (const dir of [1, -1]) {
            let wins = 0;

            for (let i = 0; i < iterations; i++) {
                const copy = cloneMCTSState(baseState);
                copy.bounds.firstCardId = card.id;
                copy.bounds.firstDir = dir;

                if (runQuickRollout(copy, playerNum) === playerNum) {
                    wins++;
                }
            }

            const score = wins / iterations;
            if (score > bestScore) {
                bestScore = score;
                bestMove = { cardId: card.id, dir };
            }
        }
    }

    return bestMove;
}

function mctsSimChoosePhase1Second(baseState, playerNum, iterations = 50) {
    const available = baseState.court.filter((c) => c && c.id !== baseState.bounds.firstCardId);
    if (available.length === 0) return null;

    const valid = typeof simulateCircle === "function"
        ? available.filter((c) =>
            simulateCircle(baseState.bounds.firstCardId, baseState.bounds.firstDir, c.id, baseState.court).length >= 2
        )
        : available;

    const candidates = valid.length > 0 ? valid : available;

    let bestScore = -1;
    let bestId = candidates[0].id;

    for (const card of candidates) {
        let wins = 0;

        for (let i = 0; i < iterations; i++) {
            const copy = cloneMCTSState(baseState);
            copy.bounds.secondCardId = card.id;
            copy.circleCardIds = typeof simulateCircle === "function"
                ? simulateCircle(copy.bounds.firstCardId, copy.bounds.firstDir, card.id, copy.court)
                : [copy.bounds.firstCardId, card.id];
            copy.phase = 2;

            if (runQuickRollout(copy, playerNum) === playerNum) {
                wins++;
            }
        }

        const score = wins / iterations;
        if (score > bestScore) {
            bestScore = score;
            bestId = card.id;
        }
    }

    return bestId;
}

function mctsSimChoosePhase2Pick(baseState, playerNum, iterations = 50) {
    const circleCards = baseState.court.filter(
        (c) => c && (baseState.circleCardIds || []).includes(c.id)
    );
    const pool = circleCards.length > 0 ? circleCards : baseState.court.filter(Boolean);
    if (pool.length === 0) return null;

    let bestScore = -1;
    let chosenCard = pool[0];

    for (const card of pool) {
        let wins = 0;

        for (let i = 0; i < iterations; i++) {
            const copy = cloneMCTSState(baseState);
            mctsApplyCardPick(copy, playerNum, card);

            if (runQuickRollout(copy, playerNum) === playerNum) {
                wins++;
            }
        }

        const score = wins / iterations;
        if (score > bestScore) {
            bestScore = score;
            chosenCard = card;
        }
    }

    return chosenCard;
}

function mctsSimPickFromCircle(simState, playerNum, iterations = 50) {
    const chosenCard = mctsSimChoosePhase2Pick(simState, playerNum, iterations);
    if (!chosenCard) return;
    mctsApplyCardPick(simState, playerNum, chosenCard);
}

function playMCTSTurn(playerNum, numRollouts = getAiRollouts(playerNum)) {
    if (typeof state === "undefined" || !state) return;

    if (state.phase === 1) {
        if (state.bounds.firstCardId === null) {
            const bestChoice = mctsSimChoosePhase1First(state, playerNum, numRollouts);
            if (bestChoice) {
                state.bounds.firstCardId = bestChoice.cardId;
                state.bounds.firstDir = bestChoice.dir;
                state.bounds.firstPlayerNum = playerNum;
                if (typeof addLog === "function") {
                    addLog(`${getPlayerDisplayName(playerNum)} : Pose 1ère section (Carte #${bestChoice.cardId}, dir ${bestChoice.dir}).`);
                }
                if (typeof transitionTurn === "function") {
                    transitionTurn(1, playerNum === 1 ? 2 : 1);
                }
            }
        } else {
            const bestCardId = mctsSimChoosePhase1Second(state, playerNum, numRollouts);
            if (bestCardId) {
                state.bounds.secondCardId = bestCardId;
                state.bounds.secondPlayerNum = playerNum;
                if (typeof formCircleAndStartPhase2 === "function") {
                    formCircleAndStartPhase2();
                }
            }
        }
    } else if (state.phase === 2) {
        const bestCard = mctsSimChoosePhase2Pick(state, playerNum, numRollouts);
        if (!bestCard) return;

        const cardIdx = state.court.findIndex((c) => c && c.id === bestCard.id);
        if (cardIdx === -1) return;

        const inf = typeof computeInfluence === "function"
            ? computeInfluence(state, playerNum, bestCard)
            : (bestCard.influence || 0);
        bestCard.influence = inf;

        state.court.splice(cardIdx, 1);
        state.circleCardIds = (state.circleCardIds || []).filter((id) => id !== bestCard.id);

        if (typeof recordTurnCardPick === "function") {
            recordTurnCardPick(state.turn, playerNum, bestCard);
        }
        if (bestCard.isMercenary) {
            state.players[playerNum].mercenary = bestCard;
            if (typeof addLog === "function") {
                addLog(`${getPlayerDisplayName(playerNum)} : Prend le Mercenaire.`);
            }
            if (typeof handlePhase2TurnProgression === "function") {
                handlePhase2TurnProgression(playerNum);
            }
        } else {
            state.players[playerNum].nobles.push(bestCard);
            const houseName = (typeof HOUSES !== "undefined" && HOUSES[bestCard.currentFace])
                ? HOUSES[bestCard.currentFace].name
                : bestCard.currentFace;
            const backFace = getBackFaceHouse(bestCard);
            if (typeof addLog === "function") {
                addLog(`${getPlayerDisplayName(playerNum)} : Prend ${houseName} (Influence : ${inf}) (verso : ${HOUSES[backFace].name}).`);
            }

            const canUsePower = typeof applyHousePower === "function"
                ? (typeof shouldAiUsePower === "function"
                    ? shouldAiUsePower(bestCard.currentFace, { playerNum, card: bestCard, influence: inf })
                    : true)
                : false;

            if (canUsePower) {
                applyHousePower(playerNum, bestCard, inf, () => {
                    if (typeof handlePhase2TurnProgression === "function") {
                        handlePhase2TurnProgression(playerNum);
                    }
                });
            } else {
                if (typeof addLog === "function") {
                    addLog(`${getPlayerDisplayName(playerNum)} : Passe le pouvoir de ${houseName}.`);
                }
                if (typeof handlePhase2TurnProgression === "function") {
                    handlePhase2TurnProgression(playerNum);
                }
            }
        }
    }
}

function runMCTSVsMCTS(numGames = 100, rolloutsP1 = 40, rolloutsP2 = 40) {
    if (typeof createSimulationState !== "function") {
        console.error("createSimulationState() est introuvable.");
        return;
    }

    console.time("MCTSVsMCTSDuration");

    const stats = {
        p1Wins: 0,
        p2Wins: 0,
        draws: 0,
        firstPlayerWins: 0,
        secondPlayerWins: 0,
        p1Scores: [],
        p2Scores: []
    };

    for (let g = 0; g < numGames; g++) {
        let simState = cloneMCTSState(createSimulationState());
        const initialFirstPlayer = (g % 2 === 0) ? 1 : 2;
        simState.firstPlayer = initialFirstPlayer;
        simState.turn = simState.turn || 1;

        let safety = 50;
        while (simState.turn <= 7 && simState.court.length > 2 && safety > 0) {
            safety--;

            const firstP = simState.firstPlayer;
            const secondP = firstP === 1 ? 2 : 1;

            const b1 = mctsSimChoosePhase1First(simState, firstP, firstP === 1 ? rolloutsP1 : rolloutsP2);
            if (b1) {
                simState.bounds.firstCardId = b1.cardId;
                simState.bounds.firstDir = b1.dir;
            }

            const b2Id = mctsSimChoosePhase1Second(simState, secondP, secondP === 1 ? rolloutsP1 : rolloutsP2);
            if (b2Id) {
                simState.bounds.secondCardId = b2Id;
                simState.circleCardIds = typeof simulateCircle === "function"
                    ? simulateCircle(simState.bounds.firstCardId, simState.bounds.firstDir, b2Id, simState.court)
                    : [];
            }

            mctsSimPickFromCircle(simState, firstP, firstP === 1 ? rolloutsP1 : rolloutsP2);
            mctsSimPickFromCircle(simState, secondP, secondP === 1 ? rolloutsP1 : rolloutsP2);

            if (simState.turn >= 7 || simState.court.length <= 2) break;

            simState.turn++;
            simState.firstPlayer = secondP;
            simState.bounds = { firstCardId: null, firstDir: 1, secondCardId: null };
            simState.circleCardIds = [];
        }

        if (typeof resolveSimEndGame === "function") {
            resolveSimEndGame(simState, createDummyMCTSStats());
        }

        const s1 = mctsEvaluateScore(simState, 1);
        const s2 = mctsEvaluateScore(simState, 2);
        stats.p1Scores.push(s1);
        stats.p2Scores.push(s2);

        let winner = 0;
        if (s1 > s2) {
            stats.p1Wins++;
            winner = 1;
        } else if (s2 > s1) {
            stats.p2Wins++;
            winner = 2;
        } else {
            stats.draws++;
        }

        if (winner !== 0) {
            if (winner === initialFirstPlayer) stats.firstPlayerWins++;
            else stats.secondPlayerWins++;
        }
    }

    console.timeEnd("MCTSVsMCTSDuration");

    const avg1 = (stats.p1Scores.reduce((a, b) => a + b, 0) / numGames).toFixed(1);
    const avg2 = (stats.p2Scores.reduce((a, b) => a + b, 0) / numGames).toFixed(1);
    const decisive = stats.firstPlayerWins + stats.secondPlayerWins;
    const fpRate = decisive > 0 ? ((stats.firstPlayerWins / decisive) * 100).toFixed(1) : "0.0";

    console.log("==================================================");
    console.log(`⚔️ DUEL MCTS VS MCTS (${numGames} parties)`);
    console.log(`   J1 : ${rolloutsP1} rollouts | J2 : ${rolloutsP2} rollouts`);
    console.log("==================================================");
    console.log(`🏆 J1 : ${stats.p1Wins} (${((stats.p1Wins / numGames) * 100).toFixed(1)}%) | Moy : ${avg1} pts`);
    console.log(`🏆 J2 : ${stats.p2Wins} (${((stats.p2Wins / numGames) * 100).toFixed(1)}%) | Moy : ${avg2} pts`);
    console.log(`🤝 Égalités : ${stats.draws}`);
    console.log(`🎲 1er joueur initial : ${fpRate}% des parties décisives`);
    console.log("==================================================");
}

function chooseBestMercenaryHouse(gameState, playerNum, availableHouses) {
    const player = gameState.players?.[playerNum];
    const nobles = player?.nobles || [];

    if (!availableHouses || availableHouses.length === 0) return null;

    const countByHouse = {};
    const infByHouse = {};

    for (const noble of nobles) {
        const h = noble.currentFace || noble.house;
        if (!h) continue;
        countByHouse[h] = (countByHouse[h] || 0) + 1;
        infByHouse[h] = (infByHouse[h] || 0) + (noble.influence || 0);
    }

    const ownedHouses = availableHouses.filter((h) => (countByHouse[h] || 0) > 0);
    const candidates = ownedHouses.length > 0 ? ownedHouses : availableHouses;

    let bestHouse = candidates[0];
    let bestScore = -Infinity;

    for (const h of candidates) {
        const score = infByHouse[h] || 0;
        if (score > bestScore) {
            bestScore = score;
            bestHouse = h;
        }
    }

    return bestHouse;
}

function shouldAiUsePower(powerType, context = {}) {
    const aiPlayer = state?.players?.[2];
    if (!aiPlayer) return false;

    if (powerType === 'yellow' || powerType === 'discard') {
        if (state.turn === 1) return false;
        if (context.hasGoodTarget === false) return false;
        return true;
    }

    if (powerType === 'blue') {
        const hasValidNoble = Array.isArray(context.validTargets) && context.validTargets.length > 0;
        return hasValidNoble && state.turn > 1;
    }

    if (Array.isArray(context.validTargets) && context.validTargets.length === 0) {
        return false;
    }

    return true;
}

function isFirstCardTakenOfGame(gameState) {
    const p1 = gameState?.players?.[1];
    const p2 = gameState?.players?.[2];
    if (!p1 || !p2) return false;

    const p1CardsCount = (p1.nobles?.length || 0) + (p1.mercenary ? 1 : 0);
    const p2CardsCount = (p2.nobles?.length || 0) + (p2.mercenary ? 1 : 0);

    return (p1CardsCount + p2CardsCount) === 0;
}

function getAiRollouts(playerNum) {
    if (typeof state?.aiRollouts?.[playerNum] === "number" && !Number.isNaN(state.aiRollouts[playerNum])) {
        return Math.max(1, state.aiRollouts[playerNum]);
    }
    const levelKey = state?.aiDifficulty?.[playerNum] || 'intermediate';
    return AI_LEVELS[levelKey]?.rollouts || 70;
}

function applyAIGreenPower(playerNum, player, targets, onComplete) {
    const validTargets = Array.isArray(targets)
        ? targets.filter(t => t && (t.influence || 1) < 4)
        : [];

    if (validTargets.length === 0) {
        if (typeof addLog === "function") {
            addLog(`${getPlayerDisplayName(playerNum)} : Aucune cible valide (< 4 influence) pour le pouvoir Vert.`);
            recordTurnPowerDetail(state.turn, playerNum, "Aucune cible valide (< 4 inf.)");
        }
        if (typeof render === "function") render();
        if (typeof onComplete === "function") onComplete();
        return;
    }

    const heuristicScore = (target, pObj) => {
        const inf = target.influence || 1;
        let score = inf;
        if (inf === 3) score += (pObj.seals && pObj.seals.g < 2) ? 10 : 3;
        if (target.currentFace === 'g') score += 1.5;
        return score;
    };

    const canSimulate =
        typeof cloneMCTSState === "function" &&
        typeof runQuickRollout === "function";

    const baseRollouts = typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70;
    const rolloutsPerTarget = Math.max(10, Math.min(40, Math.round(baseRollouts / (validTargets.length * 2))));

    let bestTarget = validTargets[0];
    let bestScore = -Infinity;

    for (const candidate of validTargets) {
        let score = 0;

        if (canSimulate && validTargets.length > 1) {
            for (let r = 0; r < rolloutsPerTarget; r++) {
                const simState = cloneMCTSState(state);
                const simPlayer = simState.players?.[playerNum];
                const simNoble = simPlayer?.nobles?.find(n => n.id === candidate.id);

                if (simNoble && simPlayer) {
                    simNoble.influence = (simNoble.influence || 1) + 1;
                    if (simNoble.influence === 4 && simPlayer.seals && simPlayer.seals.g < 2) {
                        simPlayer.seals.g++;
                    }
                }

                const winner = runQuickRollout(simState, playerNum);
                if (winner === playerNum) score += 1;
                else if (winner === 0) score += 0.5;
            }
            score /= rolloutsPerTarget;
        } else {
            score = heuristicScore(candidate, player);
        }

        if (score > bestScore) {
            bestScore = score;
            bestTarget = candidate;
        }
    }

    bestTarget.influence = (bestTarget.influence || 1) + 1;
    recordTurnPowerDetail(state.turn, playerNum, `+1 inf. sur ${bestTarget.currentFace} (➔ ${bestTarget.influence})`);

    if (bestTarget.influence === 4 && player.seals && player.seals.g < 2) {
        player.seals.g++;
        if (typeof addLog === "function") {
            addLog(`Sceau vert placé grâce au 4e point d'influence (${player.seals.g}/2).`);
        }
    }

    if (typeof addLog === "function") {
        const backface = getBackFaceHouse(bestTarget);
        addLog(`${getPlayerDisplayName(playerNum)} applique +1 influence sur ${bestTarget.currentFace}/${HOUSES[backface].name} (désormais à ${bestTarget.influence}).`);
    }

    if (typeof render === "function") render();
    if (typeof onComplete === "function") onComplete();
}

function applyAIYellowPower(playerNum, player, card, pointsToDistribute, onComplete) {
    const p1 = state.players?.[1];
    const p2 = state.players?.[2];
    const totalCardsTaken =
        ((p1?.nobles?.length || 0) + (p1?.mercenary ? 1 : 0)) +
        ((p2?.nobles?.length || 0) + (p2?.mercenary ? 1 : 0));

    const otherValidNobles = (player?.nobles || []).filter(
        n => n && n.id !== card?.id && (n.influence || 1) < 4
    );

    const passPower = () => {
        if (typeof addLog === "function") {
            addLog(`${getPlayerDisplayName(playerNum)} : Passe le pouvoir Jaune.`);
        }
        if (typeof recordTurnPowerDetail === "function") {
            recordTurnPowerDetail(state.turn, playerNum, "Pouvoir Jaune passé (noble conservé)");
        }
        if (typeof render === "function") render();
        if (typeof onComplete === "function") onComplete();
    };

    const pts = Math.max(0, Number(pointsToDistribute) || 0);

    if (!card || pts <= 0 || totalCardsTaken <= 1 || otherValidNobles.length === 0) {
        passPower();
        return;
    }

    const getHouseLabel = (noble) => {
        if (!noble) return "Noble";
        return (typeof HOUSES !== "undefined" && HOUSES[noble.currentFace]?.name)
            ? HOUSES[noble.currentFace].name
            : noble.currentFace;
    };

    const distributeOnNobles = (noblesList, sealsObj, remainingPts) => {
        let left = remainingPts;
        const sorted = [...noblesList]
            .filter(n => n && (n.influence || 1) < 4)
            .sort((a, b) => (b.influence || 1) - (a.influence || 1));

        for (const target of sorted) {
            if (left <= 0) break;
            while (left > 0 && (target.influence || 1) < 4) {
                target.influence = (target.influence || 1) + 1;
                left--;
                if (target.influence === 4 && sealsObj && sealsObj.y < 2) {
                    sealsObj.y++;
                }
            }
        }
    };

    const canSimulate =
        typeof cloneMCTSState === "function" &&
        typeof runQuickRollout === "function";

    let shouldDiscard = true;

    if (canSimulate) {
        const baseRollouts = typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70;
        const rolloutsPerOption = Math.max(10, Math.min(45, Math.round(baseRollouts / 3)));

        const evalOption = (applyDiscard) => {
            let totalReward = 0;
            for (let r = 0; r < rolloutsPerOption; r++) {
                const simState = cloneMCTSState(state);
                const simPlayer = simState.players?.[playerNum];
                if (applyDiscard && simPlayer && Array.isArray(simPlayer.nobles)) {
                    const idx = simPlayer.nobles.findIndex(n => n && n.id === card.id);
                    if (idx !== -1) {
                        const [removed] = simPlayer.nobles.splice(idx, 1);
                        simPlayer.discard = Array.isArray(simPlayer.discard) ? simPlayer.discard : [];
                        simPlayer.discard.push(removed);
                    }
                    distributeOnNobles(simPlayer.nobles, simPlayer.seals, pts);
                }

                const winner = runQuickRollout(simState, playerNum);
                if (winner === playerNum) totalReward += 1;
                else if (winner === 0) totalReward += 0.5;
            }
            return totalReward / rolloutsPerOption;
        };

        const keepScore = evalOption(false);
        const discardScore = evalOption(true);
        shouldDiscard = discardScore >= keepScore;
    } else {
        const completesFour = otherValidNobles.some(n => (n.influence || 1) + pts >= 4);
        const canGainSeal = player.seals && player.seals.y < 2;
        shouldDiscard = completesFour && canGainSeal;
    }

    if (!shouldDiscard) {
        passPower();
        return;
    }

    player.nobles = (player.nobles || []).filter(n => n.id !== card.id);
    if (!Array.isArray(player.discard)) player.discard = [];
    player.discard.push(card);

    const sortedTargets = [...player.nobles]
        .filter(n => n && (n.influence || 1) < 4)
        .sort((a, b) => (b.influence || 1) - (a.influence || 1));

    let leftToGive = pts;
    const boostedDetails = [];

    for (const target of sortedTargets) {
        if (leftToGive <= 0) break;
        let gained = 0;

        while (leftToGive > 0 && (target.influence || 1) < 4) {
            target.influence = (target.influence || 1) + 1;
            leftToGive--;
            gained++;

            if (target.influence === 4 && player.seals && player.seals.y < 2) {
                player.seals.y++;
                if (typeof addLog === "function") {
                    addLog(`Sceau jaune placé (${player.seals.y}/2).`);
                }
            }
        }

        if (gained > 0) {
            boostedDetails.push(`${getHouseLabel(target)} (+${gained} ➔ ${target.influence})`);
        }
    }

    const summary = boostedDetails.length > 0 ? ` : ${boostedDetails.join(", ")}` : "";

    if (typeof addLog === "function") {
        addLog(`${getPlayerDisplayName(playerNum)} a défaussé un Lion d'Or pour redistribuer son influence${summary}.`);
    }
    if (typeof recordTurnPowerDetail === "function") {
        recordTurnPowerDetail(state.turn, playerNum, `Défausse Lion d'Or${summary}`);
    }

    if (typeof render === "function") render();
    if (typeof onComplete === "function") onComplete();
}

function applyAIBlackPower(playerNum, player, onComplete) {
    const nobles = Array.isArray(player?.nobles) ? player.nobles : [];
    const flippableNobles = nobles.filter(n => n && n.faceA && n.faceB && n.faceA !== n.faceB);

    const getFaceName = (faceKey) => {
        if (!faceKey) return "Inconnue";
        return (typeof HOUSES !== "undefined" && HOUSES[faceKey]?.name)
            ? HOUSES[faceKey].name
            : faceKey;
    };

    const flipFace = (noble) => {
        if (!noble || !noble.faceA || !noble.faceB) return;
        noble.currentFace = noble.currentFace === noble.faceA ? noble.faceB : noble.faceA;
    };

    const grantBlackSeal = (pObj, logChanges) => {
        if (!pObj) return;
        if (!pObj.seals) pObj.seals = { g: 0, n: 0, y: 0, s: 0 };
        if ((pObj.seals.n || 0) < 2) {
            pObj.seals.n = (pObj.seals.n || 0) + 1;
            if (logChanges && typeof addLog === "function") {
                addLog(`Sceau noir placé (${pObj.seals.n}/2).`);
            }
        }
    };

    if (flippableNobles.length === 0) {
        if (typeof addLog === "function") {
            recordTurnPowerDetail(state.turn, playerNum, "Aucun noble retournable");
            addLog(`${getPlayerDisplayName(playerNum)} : Aucun noble retournable pour le pouvoir Noir.`);
        }
        grantBlackSeal(player, true);
        if (typeof render === "function") render();
        if (typeof onComplete === "function") onComplete();
        return;
    }

    const heuristicScore = (noble, pObj) => {
        const nextFace = noble.currentFace === noble.faceA ? noble.faceB : noble.faceA;
        const inf = noble.influence || 1;
        let score = inf;

        const sameFaceCount = (pObj.nobles || []).filter(c => c && c.currentFace === nextFace).length;
        score += sameFaceCount === 0 ? 3 : 1;

        if (nextFace === 'n') score += 1.5;
        if ((pObj.seals?.n || 0) < 2) score += 4;

        return score;
    };

    const canSimulate =
        typeof cloneMCTSState === "function" &&
        typeof runQuickRollout === "function";

    const baseRollouts = typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70;
    const rolloutsPerTarget = Math.max(10, Math.min(40, Math.round(baseRollouts / (flippableNobles.length * 2))));

    let bestNoble = flippableNobles[0];
    let bestScore = -Infinity;

    for (const candidate of flippableNobles) {
        let score = 0;

        if (canSimulate) {
            for (let r = 0; r < rolloutsPerTarget; r++) {
                const simState = cloneMCTSState(state);
                const simPlayer = simState.players?.[playerNum];
                const simNoble = simPlayer?.nobles?.find(n => n && n.id === candidate.id);

                if (simNoble && simPlayer) {
                    flipFace(simNoble);
                    grantBlackSeal(simPlayer, false);
                }

                const winner = runQuickRollout(simState, playerNum);
                if (winner === playerNum) score += 1;
                else if (winner === 0) score += 0.5;
            }
            score /= rolloutsPerTarget;
        } else {
            score = heuristicScore(candidate, player);
        }

        if (score > bestScore) {
            bestScore = score;
            bestNoble = candidate;
        }
    }

    const beforeFaceKey = bestNoble.currentFace;
    const beforeFaceName = getFaceName(beforeFaceKey);
    flipFace(bestNoble);
    const afterFaceName = getFaceName(bestNoble.currentFace);
    const inf = bestNoble.influence || 1;

    if (typeof addLog === "function") {
        addLog(`${getPlayerDisplayName(playerNum)} a retourné un noble (${beforeFaceName} ➔ ${afterFaceName}, influence ${inf}).`);
    }

    recordTurnPowerDetail(state.turn, playerNum, `Retourne ${beforeFaceName} ➔ ${afterFaceName}`);
    grantBlackSeal(player, true);

    if (typeof render === "function") render();
    if (typeof onComplete === "function") onComplete();
}

function applyAIBluePower(playerNum, blueNoblesCount, hasSuperPower, callback) {
    const courtCards = Array.isArray(state?.court) ? state.court.filter(Boolean) : [];
    const actorName = getPlayerDisplayName(playerNum);

    const getHouseName = (faceKey) => {
        if (!faceKey) return "Inconnue";
        return (typeof HOUSES !== "undefined" && HOUSES[faceKey]?.name)
            ? HOUSES[faceKey].name
            : faceKey;
    };

    if (courtCards.length === 0) {
        if (typeof addLog === "function") {
            addLog(`${actorName} : Aucune carte disponible dans la Cour pour le pouvoir Bleu.`);
        }
        if (typeof render === "function") render();
        if (typeof callback === "function") callback();
        return;
    }

    const resolveHouseForCandidate = (card) => {
        if (!hasSuperPower) return null;
        if (typeof chooseBestBlueSuperPowerHouse === "function") {
            return chooseBestBlueSuperPowerHouse(playerNum, card);
        }
        return card.currentFace || 'b';
    };

    const heuristicCardScore = (card, houseOverride) => {
        const face = houseOverride || card.currentFace;
        const inf = card.influence || 1;
        let score = inf * 2;

        if (face === 'b') score += 2.5;
        const pNobles = state.players?.[playerNum]?.nobles || [];
        const sameCount = pNobles.filter(n => n && n.currentFace === face).length;
        score += sameCount * 1.2;

        return score;
    };

    const canSimulate =
        typeof cloneMCTSState === "function" &&
        typeof runQuickRollout === "function";

    const baseRollouts = typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70;
    const rolloutsPerCard = Math.max(8, Math.min(35, Math.round(baseRollouts / (courtCards.length * 2))));

    let bestCard = courtCards[0];
    let bestHouse = resolveHouseForCandidate(bestCard);
    let bestScore = -Infinity;

    for (const candidateCard of courtCards) {
        const candidateHouse = resolveHouseForCandidate(candidateCard);
        let score = 0;

        if (canSimulate && courtCards.length > 1) {
            for (let r = 0; r < rolloutsPerCard; r++) {
                const simState = cloneMCTSState(state);
                const simPlayer = simState.players?.[playerNum];
                const courtIdx = simState.court.findIndex(c => c && c.id === candidateCard.id);

                if (courtIdx !== -1 && simPlayer) {
                    const [taken] = simState.court.splice(courtIdx, 1);
                    const simulatedCard = Object.assign({}, taken);

                    if (hasSuperPower && candidateHouse) {
                        simulatedCard.superblue_overwritten_face = candidateHouse;
                        simulatedCard.currentFace = candidateHouse;
                    }

                    simPlayer.nobles = Array.isArray(simPlayer.nobles) ? simPlayer.nobles : [];
                    simPlayer.nobles.push(simulatedCard);
                }

                const winner = runQuickRollout(simState, playerNum);
                if (winner === playerNum) score += 1;
                else if (winner === 0) score += 0.5;
            }
            score /= rolloutsPerCard;
        } else {
            score = heuristicCardScore(candidateCard, candidateHouse);
        }

        if (score > bestScore) {
            bestScore = score;
            bestCard = candidateCard;
            bestHouse = candidateHouse;
        }
    }

    const originalHouseName = getHouseName(bestCard.currentFace);
    const cardInf = bestCard.influence || 1;

    if (typeof applyBluePowerCard === "function") {
        applyBluePowerCard(playerNum, bestCard, blueNoblesCount, bestHouse);
    }

    if (typeof addLog === "function") {
        if (hasSuperPower) {
            const targetHouseName = getHouseName(bestHouse);
            const conversionDetail = bestHouse && bestHouse !== bestCard.currentFace
                ? `${originalHouseName} ➔ ${targetHouseName}`
                : targetHouseName;
            addLog(`Superpouvoir Bleu (${actorName}) : Récupère ${conversionDetail} (influence ${cardInf}) depuis la Cour.`);
            recordTurnPowerDetail(state.turn, playerNum, `Prend ${conversionDetail} (Inf. ${cardInf})`, 'b');
        } else {
            addLog(`Pouvoir Bleu (${actorName}) : Récupère ${originalHouseName} (influence ${cardInf}) depuis la Cour.`);
            recordTurnPowerDetail(state.turn, playerNum, `Prend ${originalHouseName} (Inf. ${cardInf})`, null);
        }
    }

    if (typeof render === "function") render();
    if (typeof callback === "function") callback();
}

function applyAISilverPower(playerNum, player, card, houseInf, distinctHouses, finishFn) {
    const currentInf = card.influence || 1;
    const targetInf = Math.min(4, Math.max(1, Number(houseInf) || 1));
    const actorName = getPlayerDisplayName(playerNum);

    const applyInfluence = (newInf) => {
        if (newInf !== currentInf) {
            card.influence = newInf;
            if (typeof addLog === "function") {
                addLog(`${actorName} : Influence des Cerfs d'Argent ajustée à ${newInf} (au lieu de ${currentInf}).`);
            }
        } else if (typeof addLog === "function") {
            addLog(`${actorName} : Influence normale (${currentInf}) conservée pour les Cerfs d'Argent.`);
        }
        recordTurnPowerDetail(
            state.turn,
            playerNum,
            newInf !== currentInf ? `Influence ajustée à ${newInf}` : `Influence conservée (${currentInf})`
        );
    };

    if (!card || targetInf === currentInf) {
        if (typeof addLog === "function") {
            addLog(`${actorName} : Influence des Cerfs d'Argent déjà à ${currentInf}.`);
        }
        if (typeof finishFn === "function") finishFn();
        return;
    }

    const canSimulate =
        typeof cloneMCTSState === "function" &&
        typeof runQuickRollout === "function";

    let chosenInf = currentInf;

    if (canSimulate) {
        const baseRollouts = typeof getAiRollouts === "function" ? getAiRollouts(playerNum) : 70;
        const rolloutsPerOption = Math.max(10, Math.min(40, Math.round(baseRollouts / 3)));

        const evalOption = (infValue) => {
            let totalReward = 0;
            for (let r = 0; r < rolloutsPerOption; r++) {
                const simState = cloneMCTSState(state);
                const simPlayer = simState.players?.[playerNum];
                const simCard = simPlayer?.nobles?.find(n => n && n.id === card.id);
                if (simCard) {
                    simCard.influence = infValue;
                }
                const winner = runQuickRollout(simState, playerNum);
                if (winner === playerNum) totalReward += 1;
                else if (winner === 0) totalReward += 0.5;
            }
            return totalReward / rolloutsPerOption;
        };

        const keepScore = evalOption(currentInf);
        const switchScore = evalOption(targetInf);
        chosenInf = switchScore > keepScore ? targetInf : currentInf;
    } else {
        chosenInf = targetInf > currentInf ? targetInf : currentInf;
    }

    applyInfluence(chosenInf);
    if (typeof finishFn === "function") finishFn();
}

// ============================================================================
// STATISTIQUES DE PARTIE & MODALE DE FIN DE PARTIE
// ============================================================================
function initMatchStats(courtCards, firstPlayer = null) {
    const counts = { g: 0, y: 0, n: 0, b: 0, s: 0, merc: 0 };

    (courtCards || []).forEach((c) => {
        if (!c) return;
        if (c.isMercenary || c.type === 'mercenary') {
            counts.merc++;
        } else if (counts[c.currentFace] !== undefined) {
            counts[c.currentFace]++;
        }
    });

    const resolvedFirstPlayer =
        firstPlayer ??
        state?.startingPlayer ??
        state?.firstPlayer ??
        1;

    state.matchStats = {
        firstPlayer: resolvedFirstPlayer,
        initialCourtCounts: counts,
        turns: [],
        superPowers: {
            1: { g: false, y: false, n: false, b: false, s: false },
            2: { g: false, y: false, n: false, b: false, s: false }
        }
    };
}

function getOrCreateTurnStat(turnNumber) {
    if (!state.matchStats) initMatchStats([]);
    let entry = state.matchStats.turns.find(t => t.turn === turnNumber);
    if (!entry) {
        entry = {
            turn: turnNumber,
            sectionSize: 0,
            picks: {
                1: { cardLabel: "—", powerDetail: "—" },
                2: { cardLabel: "—", powerDetail: "—" }
            }
        };
        state.matchStats.turns.push(entry);
    }
    return entry;
}

function recordTurnSectionSize(turnNumber, sectionSize) {
    if (state?.isSimulation) return;
    const entry = getOrCreateTurnStat(turnNumber);
    entry.sectionSize = sectionSize;
}

function recordTurnCardPick(turnNumber, playerNum, card) {
    if (state?.isSimulation) return;
    const entry = getOrCreateTurnStat(turnNumber);
    const houseName = (typeof HOUSES !== "undefined" && HOUSES[card?.currentFace]?.name)
        ? HOUSES[card.currentFace].name
        : (card?.isMercenary ? "Mercenaire" : (card?.currentFace || "?"));
    const inf = card?.influence || 1;
    entry.picks[playerNum].cardLabel = `${houseName} (Inf. ${inf})`;
}

function recordTurnPowerDetail(turnNumber, playerNum, detailText, triggeredSuperPowerHouse = null) {
    if (state?.isSimulation) return;

    const entry = getOrCreateTurnStat(turnNumber);
    const current = entry.picks[playerNum].powerDetail;

    if (current && current !== "—") {
        if (!current.includes(detailText)) {
            entry.picks[playerNum].powerDetail = `${current} | ${detailText}`;
        }
    } else {
        entry.picks[playerNum].powerDetail = detailText;
    }

    if (triggeredSuperPowerHouse && state.matchStats?.superPowers?.[playerNum]) {
        state.matchStats.superPowers[playerNum][triggeredSuperPowerHouse] = true;
    }
}

function showEndGameModal(s1 = null, s2 = null) {
    const p1Name = getPlayerDisplayName(1);
    const p2Name = getPlayerDisplayName(2);

    const score1 = s1 !== null
        ? s1
        : (typeof calculateScore === "function" ? calculateScore(1) : 0);
    const score2 = s2 !== null
        ? s2
        : (typeof calculateScore === "function" ? calculateScore(2) : 0);

    let winnerTitle = "Égalité parfaite !";
    let winnerBadgeClass = "text-amber-300";
    if (score1 > score2) {
        winnerTitle = `Victoire de ${p1Name} !`;
        winnerBadgeClass = "text-emerald-400";
    } else if (score2 > score1) {
        winnerTitle = `Victoire de ${p2Name} !`;
        winnerBadgeClass = "text-sky-400";
    }

    let modal = document.getElementById("end-game-modal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "end-game-modal";
        modal.className = "fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-2.5 md:p-4";
        document.body.appendChild(modal);
    }

    let miniBar = document.getElementById("end-game-floating-bar");
    if (!miniBar) {
        miniBar = document.createElement("div");
        miniBar.id = "end-game-floating-bar";
        miniBar.className = "fixed bottom-3 right-3 z-50 hidden items-center gap-2 md:gap-3 bg-stone-900/95 border border-amber-500/50 rounded-xl px-3 md:px-4 py-2 shadow-2xl text-stone-100 text-xs";
        document.body.appendChild(miniBar);
    }

    const summaryHTML = typeof renderEndGameSummaryHTML === "function"
        ? renderEndGameSummaryHTML()
        : "";

    modal.innerHTML = `
        <div class="bg-stone-900 border border-stone-700 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92dvh] flex flex-col overflow-hidden text-stone-100">
            <div class="p-3.5 md:p-5 border-b border-stone-800 bg-stone-950/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 md:gap-4">
                <div>
                    <div class="text-[10px] md:text-xs uppercase tracking-widest text-stone-400 font-semibold">Fin de la partie</div>
                    <h2 class="text-lg md:text-2xl font-extrabold ${winnerBadgeClass} mt-0.5">${winnerTitle}</h2>
                </div>
                <div class="flex items-center gap-2 md:gap-3">
                    <div class="bg-stone-800/90 border border-stone-700 rounded-xl px-3 py-1.5 md:px-4 md:py-2 text-center">
                        <div class="text-[10px] md:text-[11px] text-stone-400 uppercase">${p1Name}</div>
                        <div class="text-base md:text-xl font-black text-amber-400">${score1} pts</div>
                    </div>
                    <div class="text-stone-500 font-bold text-xs md:text-base">VS</div>
                    <div class="bg-stone-800/90 border border-stone-700 rounded-xl px-3 py-1.5 md:px-4 md:py-2 text-center">
                        <div class="text-[10px] md:text-[11px] text-stone-400 uppercase">${p2Name}</div>
                        <div class="text-base md:text-xl font-black text-amber-400">${score2} pts</div>
                    </div>
                </div>
            </div>

            <div class="p-3.5 md:p-5 overflow-y-auto flex-1">
                ${summaryHTML}
            </div>

            <div class="p-3 md:p-4 border-t border-stone-800 bg-stone-950/60 flex flex-wrap items-center justify-between gap-2.5 md:gap-3">
                <button
                    id="btn-hide-summary-for-board"
                    type="button"
                    class="min-h-[40px] px-4 py-2 rounded-xl bg-stone-800 hover:bg-stone-700 text-stone-200 font-semibold text-xs md:text-sm border border-stone-600 cursor-pointer transition"
                >
                    Voir le plateau
                </button>

                <button
                    id="btn-replay-game"
                    type="button"
                    class="min-h-[40px] px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.99] text-white font-bold text-xs md:text-sm shadow-lg cursor-pointer transition"
                >
                    Rejouer
                </button>
            </div>
        </div>
    `;

    miniBar.innerHTML = `
        <span class="font-bold text-amber-400">${winnerTitle}</span>
        <span class="text-stone-300 font-mono">${score1} - ${score2}</span>
        <button
            id="btn-reopen-summary"
            type="button"
            class="min-h-[36px] px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-100 font-semibold border border-stone-600 cursor-pointer transition"
        >
            Résumé
        </button>
        <button
            id="btn-floating-replay"
            type="button"
            class="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer transition"
        >
            Rejouer
        </button>
    `;

    const triggerReplay = () => {
        modal.style.display = "none";
        miniBar.style.display = "none";
        if (onlineSession.enabled && onlineSession.myPlayerNum === 1) {
            startFreshGame('online');
            broadcastGameState("GAME_START");
            render();
        } else if (typeof openGameSetupModal === "function") {
            openGameSetupModal((config) => {
                startFreshGame(config.gameMode, config.aiDifficulty, config.aiRollouts);
                render();
                if (!isHumanPlayer(state.currentPlayer)) {
                    setTimeout(() => playMCTSTurn(state.currentPlayer), 400);
                }
            });
        } else {
            restartGame();
        }
    };

    const hideToInspectBoard = () => {
        modal.style.display = "none";
        miniBar.style.display = "flex";
    };

    const reopenSummary = () => {
        miniBar.style.display = "none";
        modal.style.display = "flex";
    };

    modal.style.display = "flex";
    miniBar.style.display = "none";

    bindTapAction(document.getElementById("btn-hide-summary-for-board"), hideToInspectBoard);
    bindTapAction(document.getElementById("btn-reopen-summary"), reopenSummary);
    bindTapAction(document.getElementById("btn-replay-game"), triggerReplay);
    bindTapAction(document.getElementById("btn-floating-replay"), triggerReplay);
}

function renderEndGameSummaryHTML() {
    const stats = state.matchStats;
    if (!stats) return "<p class='text-xs text-stone-400'>Aucune statistique enregistrée.</p>";

    const c = stats.initialCourtCounts;
    const p1 = state.players?.[1] || {};
    const p2 = state.players?.[2] || {};
    const p1Name = getPlayerDisplayName(1);
    const p2Name = getPlayerDisplayName(2);

    const firstPlayerNum = stats.firstPlayer ?? 1;
    const firstPlayerName = firstPlayerNum === 2 ? p2Name : p1Name;

    const hs1 = getPlayerHouseScores(1);
    const hs2 = getPlayerHouseScores(2);

    const sp1 = stats.superPowers?.[1] || {};
    const sp2 = stats.superPowers?.[2] || {};
    const s1 = p1.seals || {};
    const s2 = p2.seals || {};

    const formatPickCardLabel = (label) => {
        if (!label) return "";
        if (/mercenaire/i.test(label)) {
            return label.replace(/\(inf\.\s*\d+\)/i, "(inf. 0)");
        }
        return label;
    };

    const boolBadge = (val) => val
        ? `<span class="text-emerald-400 font-bold">Oui</span>`
        : `<span class="text-stone-500">Non</span>`;

    const sortedTurns = [...(stats.turns || [])].sort((a, b) => a.turn - b.turn);

    const turnRows = sortedTurns.map(t => `
        <tr class="border-b border-stone-700/70 hover:bg-stone-800/40">
            <td class="py-2 px-2 font-bold text-amber-400 text-center">T${t.turn}</td>
            <td class="py-2 px-2 text-center text-stone-200">${t.sectionSize} cartes</td>
            <td class="py-2 px-2 text-stone-100">
                <div class="font-semibold">${formatPickCardLabel(t.picks?.[1]?.cardLabel)}</div>
                <div class="text-[11px] text-stone-400">${t.picks?.[1]?.powerDetail || ""}</div>
            </td>
            <td class="py-2 px-2 text-stone-100">
                <div class="font-semibold">${formatPickCardLabel(t.picks?.[2]?.cardLabel)}</div>
                <div class="text-[11px] text-stone-400">${t.picks?.[2]?.powerDetail || ""}</div>
            </td>
        </tr>
    `).join("");

    return `
    <div class="space-y-4 text-xs text-stone-200 mt-2">
        <div class="bg-stone-800/80 border border-stone-700 rounded-lg p-3">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span class="font-bold text-amber-400 uppercase tracking-wider">1. Cour initiale</span>
                <span class="text-stone-300">
                    Premier joueur : <strong class="text-amber-300">${firstPlayerName}</strong>
                </span>
            </div>
            <div class="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-emerald-400 font-bold">Vert :</span> ${c.g}</div>
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-amber-400 font-bold">Jaune :</span> ${c.y}</div>
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-stone-300 font-bold">Noir :</span> ${c.n}</div>
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-sky-400 font-bold">Bleu :</span> ${c.b}</div>
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-slate-300 font-bold">Argent :</span> ${c.s}</div>
                <div class="bg-stone-900/70 rounded p-1.5"><span class="text-rose-400 font-bold">Merc. :</span> ${c.merc}</div>
            </div>
        </div>

        <div class="bg-stone-800/80 border border-stone-700 rounded-lg p-3 overflow-x-auto">
            <div class="font-bold text-amber-400 uppercase tracking-wider mb-2">2. Score par maison</div>
            <table class="w-full text-center border-collapse">
                <thead>
                    <tr class="border-b border-stone-600 text-stone-400 text-[11px] uppercase">
                        <th class="py-1.5 px-2 text-left">Joueur</th>
                        <th class="py-1.5 px-2 text-emerald-400">Vert</th>
                        <th class="py-1.5 px-2 text-amber-400">Jaune</th>
                        <th class="py-1.5 px-2 text-stone-300">Noir</th>
                        <th class="py-1.5 px-2 text-sky-400">Bleu</th>
                        <th class="py-1.5 px-2 text-slate-300">Argent</th>
                        <th class="py-1.5 px-2 text-rose-400">Rouge</th>
                    </tr>
                </thead>
                <tbody>
                    <tr class="border-b border-stone-700/70">
                        <td class="py-2 px-2 text-left font-bold">${p1Name}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.g}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.y}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.n}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.b}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.s}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs1.r}</td>
                    </tr>
                    <tr>
                        <td class="py-2 px-2 text-left font-bold">${p2Name}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.g}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.y}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.n}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.b}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.s}</td>
                        <td class="py-2 px-2 font-mono font-bold">${hs2.r}</td>
                    </tr>
                </tbody>
            </table>
        </div>

        <div class="bg-stone-800/80 border border-stone-700 rounded-lg p-3 overflow-x-auto">
            <div class="font-bold text-amber-400 uppercase tracking-wider mb-2">3. Déroulement tour par tour</div>
            <table class="w-full text-left border-collapse">
                <thead>
                    <tr class="border-b border-stone-600 text-stone-400 text-[11px] uppercase">
                        <th class="py-1.5 px-2 text-center">Tour</th>
                        <th class="py-1.5 px-2 text-center">Section</th>
                        <th class="py-1.5 px-2">${p1Name} (Carte & Pouvoir)</th>
                        <th class="py-1.5 px-2">${p2Name} (Carte & Pouvoir)</th>
                    </tr>
                </thead>
                <tbody>${turnRows}</tbody>
            </table>
        </div>

        <div class="bg-stone-800/80 border border-stone-700 rounded-lg p-3 overflow-x-auto">
            <div class="font-bold text-amber-400 uppercase tracking-wider mb-2">4. Superpouvoirs & Sceaux finaux</div>
            <table class="w-full text-center border-collapse">
                <thead>
                    <tr class="border-b border-stone-600 text-stone-400 text-[11px] uppercase">
                        <th class="py-1.5 px-2 text-left">Joueur</th>
                        <th class="py-1.5 px-2">SP Vert</th>
                        <th class="py-1.5 px-2">SP Jaune</th>
                        <th class="py-1.5 px-2">SP Noir</th>
                        <th class="py-1.5 px-2">SP Bleu</th>
                        <th class="py-1.5 px-2">SP Argent</th>
                        <th class="py-1.5 px-2">Sceaux (V / J / N / A)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr class="border-b border-stone-700/70">
                        <td class="py-2 px-2 text-left font-bold">${p1Name}</td>
                        <td class="py-2 px-2">${boolBadge(sp1.g)}</td>
                        <td class="py-2 px-2">${boolBadge(sp1.y)}</td>
                        <td class="py-2 px-2">${boolBadge(sp1.n)}</td>
                        <td class="py-2 px-2">${boolBadge(sp1.b)}</td>
                        <td class="py-2 px-2">${boolBadge(sp1.s)}</td>
                        <td class="py-2 px-2 font-mono font-bold">${s1.g || 0} / ${s1.y || 0} / ${s1.n || 0} / ${s1.s || 0}</td>
                    </tr>
                    <tr>
                        <td class="py-2 px-2 text-left font-bold">${p2Name}</td>
                        <td class="py-2 px-2">${boolBadge(sp2.g)}</td>
                        <td class="py-2 px-2">${boolBadge(sp2.y)}</td>
                        <td class="py-2 px-2">${boolBadge(sp2.n)}</td>
                        <td class="py-2 px-2">${boolBadge(sp2.b)}</td>
                        <td class="py-2 px-2">${boolBadge(sp2.s)}</td>
                        <td class="py-2 px-2 font-mono font-bold">${s2.g || 0} / ${s2.y || 0} / ${s2.n || 0} / ${s2.s || 0}</td>
                    </tr>
                </tbody>
            </table>
        </div>
    </div>`;
}

function toggleGameLog() {
    const isHidden = document.body.classList.toggle('hide-log');
    const btn = document.getElementById('btn-toggle-log');
    if (btn) {
        btn.textContent = isHidden ? '📜 Voir Log' : '📜 Masquer Log';
        btn.classList.toggle('bg-stone-800', !isHidden);
        btn.classList.toggle('text-stone-200', !isHidden);
        btn.classList.toggle('bg-amber-600', isHidden);
        btn.classList.toggle('text-stone-950', isHidden);
    }
    if (!isHidden && typeof renderLogsFromState === 'function') {
        renderLogsFromState();
    }
}

function switchPlayerTab(playerNum, tabName) {
    const card = document.querySelector(`.player-card[data-player="${playerNum}"]`);
    if (!card) return;

    card.dataset.activeTab = tabName;
    card.querySelectorAll('.player-tab-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.tab === tabName);
    });
}

const syncDiscardCounts = () => {
    [1, 2].forEach((p) => {
        const src = document.getElementById(`p${p}-discard-count`);
        const dest = document.querySelector(`.player-card[data-player="${p}"] .desktop-discard-count`);
        if (src && dest) dest.textContent = src.textContent;
    });
};
const discardObserver = new MutationObserver(syncDiscardCounts);
['p1-discard-count', 'p2-discard-count'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) discardObserver.observe(el, { childList: true, characterData: true, subtree: true });
});

function openHousePreview(houseCode) {
    const modal = document.getElementById('house-preview-modal');
    const img = document.getElementById('house-preview-img');
    const sealsBox = document.getElementById('house-preview-seals');
    if (!modal || !img) return;

    img.src = `images/house_${houseCode}.png`;
    img.alt = `Maison ${houseCode}`;

    if (sealsBox && state?.players?.[1]?.seals && state?.players?.[2]?.seals) {
        const maxSealsConfig = { g: 2, n: 2, y: 2, s: 1, r: 0, b: 0 };
        const maxSeals = maxSealsConfig[houseCode] || 0;
        const p1 = state.players[1].seals[houseCode] || 0;
        const p2 = state.players[2].seals[houseCode] || 0;
        const name1 = getPlayerDisplayName(1);
        const name2 = getPlayerDisplayName(2);

        sealsBox.innerHTML = maxSeals > 0
            ? `<span class="px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">${name1} : ${p1}/${maxSeals}</span>
               <span class="px-2.5 py-1 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40">${name2} : ${p2}/${maxSeals}</span>`
            : `<span class="text-stone-400">Aucun sceau sur cette maison</span>`;
    }

    modal.classList.remove('hidden');
}

function closeHousePreview(event) {
    if (event && event.target !== event.currentTarget) return;
    const modal = document.getElementById('house-preview-modal');
    if (modal) modal.classList.add('hidden');
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeHousePreview();
        const rulesModal = document.getElementById('rules-modal');
        if (rulesModal && !rulesModal.classList.contains('hidden')) {
            rulesModal.classList.add('hidden');
        }
    }
});

function setLogVisibility(hidden) {
    const asideEl = document.querySelector('.game-aside');
    const btn = document.getElementById('btn-toggle-log');

    if (asideEl) asideEl.classList.toggle('hidden', hidden);
    document.body.classList.toggle('hide-log', hidden);

    if (btn) {
        btn.textContent = hidden ? '📜 Voir Log' : '📜 Masquer Log';
        btn.classList.toggle('bg-amber-600', hidden);
        btn.classList.toggle('text-stone-950', hidden);
        btn.classList.toggle('bg-stone-800', !hidden);
        btn.classList.toggle('text-stone-200', !hidden);
    }
}

function sortCardsByColor(cards) {
    return [...cards].sort((a, b) => {
        const colorA = (a.house || a.color || a.houseCode || '').toLowerCase();
        const colorB = (b.house || b.color || b.houseCode || '').toLowerCase();
        const idxA = COLOR_ORDER.indexOf(colorA);
        const idxB = COLOR_ORDER.indexOf(colorB);
        return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const isSmartphone = window.matchMedia('(max-width: 767px) and (orientation: portrait), (orientation: landscape) and (max-height: 520px)').matches;
    if (isSmartphone) {
        setLogVisibility(true);
    }
});

function toggleFullscreen() {
    const target = document.documentElement;

    if (!document.fullscreenElement) {
        if (target.requestFullscreen) {
            target.requestFullscreen().catch(() => {});
        }
    } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
    }
}

document.addEventListener('fullscreenchange', () => {
    const btn = document.getElementById('btn-fullscreen');
    if (btn) {
        btn.textContent = document.fullscreenElement ? '⛶ Quitter' : '⛶ Plein écran';
    }
});