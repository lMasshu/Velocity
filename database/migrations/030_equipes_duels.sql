-- Équipes et duels (#150) : appartenance unique, invitations, sport de la semaine, duels entre
-- deux équipes (liste de participants figée au départ, score figé à la clôture) et types de
-- notification associés. Même définition que la section 11 d'init.sql.
-- Rejouable sans risque (relancé à chaque déploiement).
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/030_equipes_duels.sql

-- Un joueur appartient à une seule équipe à la fois. Une équipe n'est jamais supprimée :
-- elle est fermée (closed_at) au départ de son dernier membre, et ses duels gardent ainsi
-- leurs deux équipes.
CREATE TABLE IF NOT EXISTS teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Nom libre et non unique, 3 à 40 caractères (l'API le stocke sans espaces autour)
    name VARCHAR(40) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 3 AND 40),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Renseignée au départ du dernier membre ; une équipe fermée n'est jamais rouverte
    closed_at TIMESTAMPTZ
);

-- Membres actuels. La clé primaire sur player_id interdit deux appartenances simultanées,
-- y compris quand deux invitations sont acceptées au même instant.
CREATE TABLE IF NOT EXISTS team_members (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    role VARCHAR(10) NOT NULL DEFAULT 'member' CHECK (role IN ('captain', 'member')),
    -- Ancienneté : au départ du capitaine, le rôle passe au membre le plus ancien
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Membres d'une équipe
CREATE INDEX IF NOT EXISTS team_members_team_idx ON team_members (team_id);
-- Au plus un capitaine par équipe (« au moins un » est garanti par les transactions) :
-- un transfert rétrograde l'ancien capitaine avant de promouvoir le nouveau.
CREATE UNIQUE INDEX IF NOT EXISTS team_members_one_captain_uniq
    ON team_members (team_id) WHERE role = 'captain';

-- Invitations du capitaine. responded_at date la sortie de l'attente : invitation acceptée,
-- refusée ou annulée (par le capitaine, par une autre invitation acceptée, ou à la fermeture
-- de l'équipe).
CREATE TABLE IF NOT EXISTS team_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    invitee_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    inviter_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    status VARCHAR(10) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    responded_at TIMESTAMPTZ,
    CONSTRAINT team_invitations_not_self_check CHECK (invitee_id <> inviter_id),
    CONSTRAINT team_invitations_responded_check CHECK ((status = 'pending') = (responded_at IS NULL))
);
-- Une seule invitation en attente par équipe et par joueur. Sert aussi aux invitations en
-- attente d'une équipe (plafond, liste du capitaine, annulation à la fermeture).
CREATE UNIQUE INDEX IF NOT EXISTS team_invitations_pending_uniq
    ON team_invitations (team_id, invitee_id) WHERE status = 'pending';
-- Boîte de réception Équipes : invitations en attente d'un joueur, la plus récente en premier
CREATE INDEX IF NOT EXISTS team_invitations_invitee_pending_idx
    ON team_invitations (invitee_id, created_at DESC) WHERE status = 'pending';

-- Sport de la semaine : le dernier choix dont la semaine d'effet a commencé s'applique.
-- Un changement vise le lundi suivant ; plusieurs changements la même semaine gardent le dernier.
CREATE TABLE IF NOT EXISTS team_weekly_sports (
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    -- Lundi (calendrier UTC) à partir duquel ce sport compte
    effective_week DATE NOT NULL CHECK (EXTRACT(ISODOW FROM effective_week) = 1),
    -- Même liste que activities_activity_type_check (voir apps/api/src/core/entities/activity.ts)
    activity_type VARCHAR(20) NOT NULL CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski')),
    chosen_by UUID REFERENCES players(id) ON DELETE SET NULL,
    chosen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, effective_week)
);

-- Duels entre deux équipes. Pendant le duel, le score se calcule depuis les sorties des
-- participants confirmés ; à la clôture, contributions, totaux et issue sont figés.
CREATE TABLE IF NOT EXISTS duels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    challenger_team_id UUID NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    challenged_team_id UUID NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    -- Même liste que activities_activity_type_check (voir apps/api/src/core/entities/activity.ts)
    sport VARCHAR(20) NOT NULL CHECK (sport IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski')),
    -- Participants de chaque côté, 20 au plus (taille maximale d'une équipe)
    participant_count SMALLINT NOT NULL CHECK (participant_count BETWEEN 1 AND 20),
    -- proposed, puis preparing (accepté), active et closed ; ou declined, ou cancelled avant
    -- le départ. « Synchronisation en cours » se déduit à la lecture : active et fin de
    -- compétition passée.
    status VARCHAR(20) NOT NULL DEFAULT 'proposed'
        CHECK (status IN ('proposed', 'preparing', 'active', 'closed', 'declined', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Date limite de la réponse (proposed), puis des confirmations (preparing)
    pending_until TIMESTAMPTZ NOT NULL,
    -- Acceptation ou refus du capitaine défié
    answered_at TIMESTAMPTZ,
    -- Bornes fixées au départ par le core : sorties commencées dans
    -- [starts_at, competition_ends_at[ et reçues avant sync_ends_at
    starts_at TIMESTAMPTZ,
    competition_ends_at TIMESTAMPTZ,
    sync_ends_at TIMESTAMPTZ,
    -- Clôture, refus ou annulation
    finished_at TIMESTAMPTZ,
    -- Totaux et issue figés à la clôture, NULL avant
    challenger_distance_meters INTEGER CHECK (challenger_distance_meters >= 0),
    challenged_distance_meters INTEGER CHECK (challenged_distance_meters >= 0),
    outcome VARCHAR(10) CHECK (outcome IN ('challenger', 'challenged', 'draw')),
    CONSTRAINT duels_distinct_teams_check CHECK (challenger_team_id <> challenged_team_id),
    -- Un duel accepté ou refusé a une heure de réponse ; une annulation peut précéder la réponse
    CONSTRAINT duels_answered_check CHECK (CASE status
        WHEN 'proposed' THEN answered_at IS NULL
        WHEN 'cancelled' THEN TRUE
        ELSE answered_at IS NOT NULL
    END),
    -- Bornes renseignées ensemble et dans l'ordre
    CONSTRAINT duels_bounds_check CHECK (
        (starts_at IS NULL) = (competition_ends_at IS NULL)
        AND (starts_at IS NULL) = (sync_ends_at IS NULL)
        AND (starts_at IS NULL OR (starts_at < competition_ends_at AND competition_ends_at < sync_ends_at))
    ),
    CONSTRAINT duels_started_check CHECK ((status IN ('active', 'closed')) = (starts_at IS NOT NULL)),
    CONSTRAINT duels_finished_check CHECK ((status IN ('closed', 'declined', 'cancelled')) = (finished_at IS NOT NULL)),
    -- Clôture seulement après la fin de la synchronisation
    CONSTRAINT duels_closed_after_sync_check CHECK (status <> 'closed' OR finished_at >= sync_ends_at),
    -- Totaux et issue ensemble, pour un duel clos seulement ; égalité au mètre près
    CONSTRAINT duels_result_check CHECK (
        (status = 'closed') = (outcome IS NOT NULL)
        AND (outcome IS NULL) = (challenger_distance_meters IS NULL)
        AND (outcome IS NULL) = (challenged_distance_meters IS NULL)
        AND (outcome IS NULL OR outcome = CASE
            WHEN challenger_distance_meters > challenged_distance_meters THEN 'challenger'
            WHEN challenger_distance_meters < challenged_distance_meters THEN 'challenged'
            ELSE 'draw'
        END)
    )
);
-- Duels d'une équipe, de chaque côté, les plus récents en premier
CREATE INDEX IF NOT EXISTS duels_challenger_idx ON duels (challenger_team_id, created_at DESC);
CREATE INDEX IF NOT EXISTS duels_challenged_idx ON duels (challenged_team_id, created_at DESC);
-- Passage périodique : propositions et préparations échues, puis duels à clore
-- (index partiels minuscules, la requête reste triviale)
CREATE INDEX IF NOT EXISTS duels_pending_idx ON duels (pending_until) WHERE status IN ('proposed', 'preparing');
CREATE INDEX IF NOT EXISTS duels_closing_idx ON duels (sync_ends_at) WHERE status = 'active';
-- Un seul duel ouvert par paire d'équipes, quel que soit le sens
CREATE UNIQUE INDEX IF NOT EXISTS duels_open_pair_uniq
    ON duels ((LEAST(challenger_team_id, challenged_team_id)), (GREATEST(challenger_team_id, challenged_team_id)))
    WHERE status IN ('proposed', 'preparing', 'active');

-- Sélection de chaque côté, puis liste figée au départ : seules les sorties des participants
-- confirmés comptent, jamais celles des membres actuels de l'équipe.
CREATE TABLE IF NOT EXISTS duel_participants (
    duel_id UUID NOT NULL REFERENCES duels(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    side VARCHAR(10) NOT NULL CHECK (side IN ('challenger', 'challenged')),
    selected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Confirmation personnelle du joueur, NULL tant qu'il n'a pas confirmé
    confirmed_at TIMESTAMPTZ,
    -- Contribution figée à la clôture, NULL avant ; seulement pour un participant confirmé
    distance_meters INTEGER CHECK (distance_meters >= 0),
    PRIMARY KEY (duel_id, player_id),
    CONSTRAINT duel_participants_contribution_check CHECK (distance_meters IS NULL OR confirmed_at IS NOT NULL)
);
-- Duels d'un joueur : accès des participants figés, retrait de sa sélection à son départ
CREATE INDEX IF NOT EXISTS duel_participants_player_idx ON duel_participants (player_id);

-- Notifications d'équipe et de duel : sans auteur et avec une dedupe_key, comme les autres
-- événements de jeu (notifications_actor_check ne change pas). Même liste qu'init.sql,
-- 026_game_notifications.sql et 035_recompenses.sql, rejoués avec cette migration à chaque déploiement : une liste
-- plus courte dans l'un d'eux refuserait les notifications déjà enregistrées.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow', 'raid_started', 'raid_defeated', 'quest_completed', 'achievement',
    'team_invitation', 'duel_received', 'duel_selected', 'duel_closed',
    'reward_unlocked'
));
