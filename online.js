// État de la connexion 1 vs 1
const onlineSession = {
    enabled: false,
    client: null,
    channel: null,
    roomCode: null,
    myPlayerNum: null, // 1 (hôte) ou 2 (invité)
    connectedPlayers: 1
};

function initSupabaseClient(supabaseUrl, supabaseAnonKey) {
    if (!window.supabase || !supabaseUrl || !supabaseAnonKey) return null;
    onlineSession.client = window.supabase.createClient(supabaseUrl, supabaseAnonKey);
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

async function joinOnlineRoom(roomCode, asHost = false) {
    if (!onlineSession.client) {
        alert("Supabase n'est pas encore configuré.");
        return;
    }

    const cleanCode = roomCode.trim().toUpperCase();
    if (onlineSession.channel) {
        await onlineSession.channel.unsubscribe();
    }

    onlineSession.enabled = true;
    onlineSession.roomCode = cleanCode;
    onlineSession.myPlayerNum = asHost ? 1 : 2;

    const channel = onlineSession.client.channel(`court-duel-${cleanCode}`, {
        config: { broadcast: { self: false } }
    });

    channel
        .on("broadcast", { event: "player_joined" }, () => {
            onlineSession.connectedPlayers = 2;
            // L'hôte (Joueur 1) initialise la partie et envoie l'état initial au Joueur 2
            if (onlineSession.myPlayerNum === 1) {
                if (typeof initGame === "function") initGame();
                broadcastGameState("GAME_START");
                if (typeof render === "function") render();
            }
        })
        .on("broadcast", { event: "sync_state" }, ({ payload }) => {
            if (!payload || !payload.state) return;
            if (typeof botTurnTimeout !== "undefined" && botTurnTimeout) {
                clearTimeout(botTurnTimeout);
                botTurnTimeout = null;
            }
            state = payload.state;
            window.state = payload.state;
            state.gameMode = 'online';
            isProcessingClick = !canLocalPlayerAct();
            onlineSession.statusText = 'Connecté (1v1)';
            updateOnlineBadge();

            if (typeof render === "function") render();
            if (payload.reason === "GAME_OVER" && typeof showEndGameModal === "function") {
                showEndGameModal();
            }
        })
        .subscribe(async (status) => {
            if (status === "SUBSCRIBED" && onlineSession.myPlayerNum === 2) {
                await channel.send({
                    type: "broadcast",
                    event: "player_joined",
                    payload: { from: 2 }
                });
            }
        });

    onlineSession.channel = channel;
}

function broadcastGameState(reason = "MOVE") {
    if (!onlineSession.enabled || !onlineSession.channel) return;
    // Clone JSON pour s'assurer qu'il n'y a pas de fonctions ou références non sérialisables
    const safeState = JSON.parse(JSON.stringify(state));
    onlineSession.channel.send({
        type: "broadcast",
        event: "sync_state",
        payload: { reason, state: safeState }
    });
}

function canLocalPlayerAct() {
    if (!onlineSession.enabled) return true;
    const activePlayer = state?.currentPlayer ?? 1;
    return activePlayer === onlineSession.myPlayerNum;
}