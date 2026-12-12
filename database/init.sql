CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- 1. Table des joueurs (= comptes utilisateurs)
CREATE TABLE IF NOT EXISTS players (
    featured_achievement_ids TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(featured_achievement_ids) <= 3),
    -- Cadre d'avatar équipé (#168), identifiant du catalogue des récompenses ; NULL : aucun
    equipped_frame TEXT CHECK (char_length(equipped_frame) <= 80),
    -- Bannière de profil équipée (#168), France ou événement atteint ; NULL : aucune
    equipped_banner TEXT CHECK (char_length(equipped_banner) <= 80),
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(40) NOT NULL UNIQUE,
    -- Identifiant de connexion, unique sans tenir compte de la casse
    email CITEXT NOT NULL UNIQUE CHECK (length(email) <= 254),
    -- Hash scrypt « scrypt$N$r$p$sel$hash » ; NULL pour un compte créé uniquement via Google
    password_hash TEXT,
    -- Signée dans chaque jeton de session : la réinitialisation du mot de passe l'incrémente
    -- et ferme ainsi les sessions ouvertes
    session_version INTEGER NOT NULL DEFAULT 0,
    -- Identifiant Auth0 (ex. « google-oauth2|123 ») quand le compte est lié à Google
    auth0_sub VARCHAR(255) UNIQUE,
    level INTEGER NOT NULL DEFAULT 1 CHECK (level > 0),
    experience INTEGER NOT NULL DEFAULT 0 CHECK (experience >= 0),
    coach_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    coach_goal_text VARCHAR(200),
    coach_race_date DATE,
    -- Sport pratiqué affiché sur le profil (visible des autres joueurs), NULL si non renseigné
    practiced_sport VARCHAR(30) CHECK (practiced_sport IN ('run', 'trail', 'ultra-trail', 'bike', 'mtb', 'walk', 'nordic-walking', 'hike', 'swim', 'triathlon', 'duathlon', 'biathlon', 'cross-country-ski', 'orienteering')),
    -- Visibilité du compte : privé = hors amis, profil limité à l'en-tête
    account_visibility VARCHAR(10) NOT NULL DEFAULT 'public' CHECK (account_visibility IN ('public', 'private')),
    -- Carte des sorties (#120) : 'owner' = visible du joueur seul, 'followers' = aussi de ses
    -- abonnés, départ et arrivée masqués dans le rayon choisi (0 = rien de masqué). La graine
    -- tire le décalage du disque masqué (core/services/trackPrivacy.ts), jamais renvoyée.
    track_visibility VARCHAR(10) NOT NULL DEFAULT 'owner' CHECK (track_visibility IN ('owner', 'followers')),
    track_mask_meters SMALLINT NOT NULL DEFAULT 200 CHECK (track_mask_meters IN (0, 50, 100, 200, 500, 1000)),
    track_mask_seed UUID NOT NULL DEFAULT gen_random_uuid(),
    -- « Vu » des conversations (#222) : montré à ses amis et vu chez eux, réciproque
    read_receipts BOOLEAN NOT NULL DEFAULT true,
    -- Rôle d'administration et état de modération du compte
    role VARCHAR(20) NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
    account_status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'banned')),
    suspended_until TIMESTAMPTZ,
    moderation_note TEXT CHECK (moderation_note IS NULL OR char_length(moderation_note) <= 1000),
    -- Photo de profil (image déjà réduite à 256×256 par l'appli), NULL si aucune
    avatar_image BYTEA,
    avatar_mime VARCHAR(20),
    avatar_updated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Un compte doit toujours avoir au moins un moyen de connexion
    CHECK (password_hash IS NOT NULL OR auth0_sub IS NOT NULL),
    -- Les trois colonnes de la photo sont renseignées ensemble, ou vides ensemble
    CONSTRAINT players_avatar_check CHECK (
        (avatar_image IS NULL) = (avatar_mime IS NULL)
        AND (avatar_image IS NULL) = (avatar_updated_at IS NULL)
        AND (avatar_mime IS NULL OR avatar_mime IN ('image/jpeg', 'image/png', 'image/webp'))
        AND (avatar_image IS NULL OR octet_length(avatar_image) <= 262144)
    )
);

CREATE TABLE IF NOT EXISTS player_achievement_claims (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    achievement_id TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    xp_awarded INTEGER NOT NULL CHECK (xp_awarded > 0),
    PRIMARY KEY (player_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS daily_quests (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    quest_day DATE NOT NULL,
    attempt JSONB NOT NULL,
    attempt_history JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (player_id, quest_day)
);

-- 2. Table des Boss de Raid (géolocalisés)
CREATE TABLE IF NOT EXISTS raids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    max_health BIGINT NOT NULL CHECK (max_health > 0),
    current_health BIGINT NOT NULL CHECK (current_health >= 0 AND current_health <= max_health),
    location GEOMETRY(Point, 4326) NOT NULL,
    radius_meters INTEGER NOT NULL DEFAULT 5000 CHECK (radius_meters > 0),
    elevation_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.50 CHECK (elevation_multiplier >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired')),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS raids_location_gist_idx ON raids USING GIST (location);
CREATE INDEX IF NOT EXISTS raids_status_idx ON raids (status);

-- Défis d’authentification et clés d’accès
CREATE TABLE IF NOT EXISTS auth_challenges (
    id UUID PRIMARY KEY,
    nonce TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('google-login', 'google-link', 'passkey-login', 'passkey-registration')),
    player_id UUID REFERENCES players(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    CHECK ((kind IN ('google-link', 'passkey-registration')) = (player_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS auth_challenges_expiry_idx ON auth_challenges(expires_at);

-- Liens « Mot de passe oublié » : seule l'empreinte SHA-256 du jeton est conservée.
-- Un nouveau lien expire les précédents du compte (seul le dernier fonctionne).
CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    user_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens(user_id, created_at);

CREATE TABLE IF NOT EXISTS player_passkeys (
    credential_id TEXT PRIMARY KEY,
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    public_key BYTEA NOT NULL,
    counter BIGINT NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_passkeys_player_idx ON player_passkeys(player_id);

-- 3. Table des activités sportives
CREATE TABLE IF NOT EXISTS activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    activity_type VARCHAR(20) NOT NULL CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski')),
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    distance_meters INTEGER NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
    duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    elevation_gain_meters INTEGER NOT NULL DEFAULT 0 CHECK (elevation_gain_meters >= 0),
    track GEOMETRY(LineString, 4326),
    recording JSONB,
    -- Séance importée depuis une montre (Health Connect / Apple Santé), NULL si enregistrée par l'appli
    external_source VARCHAR(20) CHECK (external_source IN ('health-connect', 'apple-health')),
    external_id VARCHAR(200),
    -- Montre d'origine si connue (ex. « Garmin Forerunner 255 »), affichée dans l'historique
    external_device VARCHAR(100),
    -- XP créditée par la sortie (barème au temps actif) et minutes qui l'ont produite
    xp_earned INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
    xp_minutes NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (xp_minutes >= 0),
    -- Sortie qui a déclenché le bonus de régularité de sa semaine
    xp_weekly_bonus BOOLEAN NOT NULL DEFAULT FALSE,
    -- Ancien rayon par sortie (027), plus lu depuis #120 : voir players.track_mask_meters
    privacy_radius_meters SMALLINT NOT NULL DEFAULT 200 CHECK (privacy_radius_meters BETWEEN 0 AND 1000),
    -- Sortie du simulateur GPS (au moins un échantillon `simulation`) : hors duels (#199)
    is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ended_at IS NULL OR ended_at >= started_at),
    CHECK ((external_source IS NULL) = (external_id IS NULL))
);

COMMENT ON COLUMN activities.privacy_radius_meters IS
    'Ancien rayon par sortie (027), plus lu depuis #120 : voir players.track_mask_meters';

COMMENT ON COLUMN activities.external_device IS
    'Montre d''origine si connue (ex. « Garmin Forerunner 255 »), affichée dans l''historique';

CREATE INDEX IF NOT EXISTS activities_player_id_idx ON activities (player_id);
-- Empêche d'importer deux fois la même séance de montre (et donc de recréditer l'XP)
CREATE UNIQUE INDEX IF NOT EXISTS activities_external_ref_uniq
    ON activities (player_id, external_source, external_id)
    WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS activities_started_at_idx ON activities (started_at DESC);
CREATE INDEX IF NOT EXISTS activities_track_gist_idx ON activities USING GIST (track);

-- 4. Historique des dégâts infligés aux boss
CREATE TABLE IF NOT EXISTS raid_damage_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    raid_id UUID NOT NULL REFERENCES raids(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    damage BIGINT NOT NULL CHECK (damage > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (raid_id, activity_id) -- Empêche de comptabiliser deux fois la même course sur un raid
);

CREATE INDEX IF NOT EXISTS raid_damage_events_raid_id_idx ON raid_damage_events (raid_id);
CREATE INDEX IF NOT EXISTS raid_damage_events_player_id_idx ON raid_damage_events (player_id);


-- 5. Bilans hebdomadaires du Maître de Guilde (Coach IA)
CREATE TABLE IF NOT EXISTS coach_weekly_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    year INT NOT NULL CHECK (year >= 2026),
    week_number INT NOT NULL CHECK (week_number >= 1 AND week_number <= 53),
    summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Objectif au moment du bilan, et conseils calculés par le serveur (actions, alertes)
    goal JSONB NOT NULL DEFAULT '{}'::jsonb,
    advice JSONB NOT NULL DEFAULT '{}'::jsonb,
    report_text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (player_id, year, week_number)
);

CREATE INDEX IF NOT EXISTS coach_weekly_reports_player_idx
    ON coach_weekly_reports (player_id, year DESC, week_number DESC);

-- 7. Liste d'amis : un joueur en suit un autre (relation à sens unique, comme « Suivre »)
CREATE TABLE IF NOT EXISTS follows (
    follower_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    followed_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (follower_id, followed_id),
    CHECK (follower_id <> followed_id)
);

-- « Qui me suit ? » (la clé primaire couvre déjà « qui je suis »)
CREATE INDEX IF NOT EXISTS follows_followed_id_idx ON follows (followed_id);

-- 8. Notifications des joueurs (« X a commencé à te suivre » ; événements de jeu au point 10)
CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Destinataire
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    type VARCHAR(20) NOT NULL CHECK (type IN ('follow')),
    -- Joueur à l'origine de l'événement (celui qui suit)
    actor_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- NULL tant que la notification n'a pas été lue
    read_at TIMESTAMPTZ,
    CHECK (player_id <> actor_id),
    -- Un seul « X te suit » par couple : un nouveau suivi ravive la notification existante
    UNIQUE (player_id, type, actor_id)
);

-- Liste des notifications d'un joueur, la plus récente en premier
CREATE INDEX IF NOT EXISTS notifications_player_created_idx
    ON notifications (player_id, created_at DESC);

-- Raids en direct
ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS territory GEOMETRY(MultiPolygon, 4326);

UPDATE raids SET opens_at = created_at WHERE opens_at IS NULL;
UPDATE raids SET finished_at = expires_at WHERE status = 'expired' AND finished_at IS NULL;
ALTER TABLE raids ALTER COLUMN opens_at SET DEFAULT now(), ALTER COLUMN opens_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS raid_cycle_configs (
    code TEXT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    max_health BIGINT NOT NULL CHECK (max_health > 0),
    reward_xp INTEGER NOT NULL CHECK (reward_xp > 0),
    territory GEOMETRY(MultiPolygon, 4326) NOT NULL
);

ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS cycle_code TEXT REFERENCES raid_cycle_configs(code),
    ADD COLUMN IF NOT EXISTS reward_xp INTEGER CHECK (reward_xp > 0);

CREATE UNIQUE INDEX IF NOT EXISTS raids_cycle_opening_uniq ON raids (cycle_code, opens_at);

CREATE TABLE IF NOT EXISTS raid_reward_receipts (
    raid_id UUID NOT NULL REFERENCES raids(id),
    player_id UUID NOT NULL REFERENCES players(id),
    xp INTEGER NOT NULL CHECK (xp > 0),
    PRIMARY KEY (raid_id, player_id)
);

CREATE TABLE IF NOT EXISTS raid_recordings (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recording_id UUID NOT NULL,
    sport TEXT NOT NULL CHECK (sport IN ('run', 'bike', 'swim')),
    PRIMARY KEY (player_id, recording_id)
);

CREATE TABLE IF NOT EXISTS raid_batches (
    player_id UUID NOT NULL,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 0),
    payload_hash TEXT NOT NULL,
    receipt JSONB NOT NULL,
    PRIMARY KEY (player_id, recording_id, sequence),
    FOREIGN KEY (player_id, recording_id) REFERENCES raid_recordings ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS raid_contributions (
    player_id UUID NOT NULL,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL,
    raid_id UUID NOT NULL REFERENCES raids(id) ON DELETE CASCADE,
    confirmed_damage BIGINT NOT NULL CHECK (confirmed_damage > 0),
    applied_damage BIGINT NOT NULL CHECK (applied_damage BETWEEN 0 AND confirmed_damage),
    PRIMARY KEY (player_id, recording_id, sequence, raid_id),
    FOREIGN KEY (player_id, recording_id, sequence) REFERENCES raid_batches ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS raid_contributions_raid_player_idx ON raid_contributions (raid_id, player_id);
-- Date de la contribution (classement entre amis, #198, migration 038) ; NULL pour les lignes
-- antérieures. Dernière colonne : les INSERT par position de PgLiveRaids l'omettent.
ALTER TABLE raid_contributions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
ALTER TABLE raid_contributions ALTER COLUMN created_at SET DEFAULT now();
CREATE INDEX IF NOT EXISTS raid_contributions_player_created_idx
    ON raid_contributions (player_id, created_at);

ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS run_weight NUMERIC(4,2) NOT NULL DEFAULT 1.00 CHECK (run_weight > 0),
    ADD COLUMN IF NOT EXISTS bike_weight NUMERIC(4,2) NOT NULL DEFAULT 1.00 CHECK (bike_weight > 0),
    ADD COLUMN IF NOT EXISTS swim_weight NUMERIC(4,2) NOT NULL DEFAULT 1.00 CHECK (swim_weight > 0);

CREATE TABLE IF NOT EXISTS raid_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 0),
    sport TEXT NOT NULL CHECK (sport IN ('run', 'bike', 'swim')),
    payload_hash TEXT NOT NULL,
    payload JSONB,
    received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    publish_after TIMESTAMPTZ NOT NULL DEFAULT now(),
    receipt JSONB,
    UNIQUE (player_id, recording_id, sequence)
);
CREATE INDEX IF NOT EXISTS raid_jobs_pending_idx ON raid_jobs (publish_after) WHERE receipt IS NULL;
ALTER TABLE raids ADD COLUMN IF NOT EXISTS state_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE raid_jobs
    ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_error TEXT;

-- Conversation individuelle entre deux joueurs qui se suivent
CREATE TABLE IF NOT EXISTS private_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
    sender_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recipient_id UUID REFERENCES players(id) ON DELETE SET NULL,
    client_message_id UUID NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at TIMESTAMPTZ,
    -- « Vu » actif chez les deux joueurs quand le message a été lu (#222) : faux, jamais de « Vu »
    read_receipt BOOLEAN NOT NULL DEFAULT true,
    UNIQUE (sender_id, client_message_id),
    CHECK (sender_id <> recipient_id),
    CHECK (char_length(body) BETWEEN 1 AND 2000 AND body ~ '[^[:space:]]')
);

CREATE INDEX IF NOT EXISTS private_messages_pair_position_idx
    ON private_messages ((LEAST(sender_id, recipient_id)), (GREATEST(sender_id, recipient_id)), position DESC);

CREATE INDEX IF NOT EXISTS private_messages_recipient_idx ON private_messages (recipient_id);

CREATE INDEX IF NOT EXISTS private_messages_unread_idx
    ON private_messages (recipient_id, sender_id, position) WHERE read_at IS NULL;

-- Discussions de groupe entre amis réciproques (044_discussions_groupe.sql), à côté de la
-- conversation individuelle, qui ne change pas. Les 25 membres au plus d'un groupe et les
-- 100 groupes au plus d'un joueur sont tenus par l'API sous verrou : aucune contrainte SQL
-- ne compte de lignes.
CREATE TABLE IF NOT EXISTS group_chats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Nom actuel ; chaque nom reste aussi dans son événement created ou renamed. NULL pour un
    -- groupe créé sans nom : l'application montre alors à chaque lecteur les pseudos des autres
    -- membres qu'il voit, jamais un pseudo figé ici.
    name VARCHAR(60),
    -- Le groupe survit à la suppression du compte de son créateur
    created_by UUID REFERENCES players(id) ON DELETE SET NULL,
    -- Identifiant de création fourni par le client
    client_group_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 1 à 60 caractères dont au moins un non blanc, comme le corps d'un message (NULL permis)
    CONSTRAINT group_chats_name_check CHECK (char_length(name) BETWEEN 1 AND 60 AND name ~ '[^[:space:]]'),
    -- Un réessai de création retrouve le groupe déjà créé au lieu d'en créer un second.
    -- L'index sert aussi ON DELETE SET NULL à la suppression du compte du créateur.
    UNIQUE (created_by, client_group_id)
);

-- Membres actuels. Quitter le groupe supprime la ligne : réajouté, un joueur repart de son
-- nouvel ajout. Les deux positions sont des valeurs de group_chat_messages.position, sans clé
-- étrangère : la borne reste valable quand l'événement d'arrivée disparaît avec le compte de
-- son auteur.
CREATE TABLE IF NOT EXISTS group_chat_members (
    group_id UUID NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    -- Membre qui l'a ajouté ; NULL pour le créateur, ou après la suppression du compte de l'ajouteur
    added_by UUID REFERENCES players(id) ON DELETE SET NULL,
    -- Position de l'événement d'arrivée (created ou member_added) : l'historique antérieur
    -- reste invisible
    joined_position BIGINT NOT NULL,
    -- Filigrane de lecture : tout message de position inférieure ou égale est lu. Vaut
    -- joined_position à l'arrivée, puis ne fait qu'avancer (GREATEST à chaque repère).
    last_read_position BIGINT NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Appartenance contrôlée à chaque requête, membres d'un groupe (liste, capacité sous le
    -- verrou du groupe) et suppression en cascade d'un groupe
    PRIMARY KEY (group_id, player_id),
    CONSTRAINT group_chat_members_added_by_check CHECK (added_by <> player_id),
    CONSTRAINT group_chat_members_positions_check
        CHECK (joined_position > 0 AND last_read_position >= joined_position)
);
-- Groupes d'un joueur : liste « mes groupes », compteur de non-lus (relevé toutes les 5 s),
-- plafond de 100 groupes et suppression en cascade d'un compte
CREATE INDEX IF NOT EXISTS group_chat_members_player_idx ON group_chat_members (player_id);

-- Messages et événements d'un groupe. Supprimer un compte efface ses messages et les
-- événements qui le nomment, comme dans la conversation individuelle.
CREATE TABLE IF NOT EXISTS group_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
    -- Séquence propre aux groupes, sans lien avec private_messages.position. L'unicité garantit
    -- un ordre strict (aucune lecture ne passe par cet index) : un filigrane, une arrivée ou un
    -- repère de page désigne une seule place. L'API verrouille le groupe avant l'insertion
    -- pour que les positions d'un groupe deviennent visibles dans l'ordre.
    position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
    -- Auteur du message ou du geste : créateur, membre qui ajoute, renomme ou part
    sender_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    -- Sans valeur par défaut : chaque insertion nomme son type
    type VARCHAR(20) NOT NULL,
    -- Membre ajouté (member_added seulement)
    target_id UUID REFERENCES players(id) ON DELETE CASCADE,
    -- Identifiant d'envoi du client (text seulement)
    client_message_id UUID,
    -- Texte (text), ou nom du groupe à cet instant (created, renamed)
    body TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Un réessai d'envoi renvoie le même message (ON CONFLICT) ; les événements, sans
    -- identifiant d'envoi, n'y entrent jamais en conflit. L'index sert aussi la suppression en
    -- cascade des messages d'un compte.
    UNIQUE (sender_id, client_message_id),
    CONSTRAINT group_chat_messages_type_check
        CHECK (type IN ('text', 'created', 'member_added', 'member_left', 'renamed')),
    -- Contenu de chaque type, tout autre champ restant NULL :
    --   text          texte de 1 à 2000 caractères dont un non blanc, et identifiant d'envoi ;
    --   created       nom du groupe à sa création, avec la règle de group_chats.name, ou NULL
    --                 pour un groupe créé sans nom ;
    --   renamed       nouveau nom, avec la même règle, jamais NULL ;
    --   member_added  membre ajouté, distinct de l'auteur ;
    --   member_left   rien : l'auteur est le membre parti.
    -- Aucun pseudo n'est recopié : relus par sender_id et target_id, les membres suivent les
    -- filtres de blocage et de sanction de chaque lecteur. Un type ajouté plus tard reste
    -- refusé tant qu'il n'a pas sa règle ici.
    CONSTRAINT group_chat_messages_content_check CHECK (CASE
        WHEN type = 'text' THEN client_message_id IS NOT NULL AND target_id IS NULL
            AND body IS NOT NULL AND char_length(body) BETWEEN 1 AND 2000 AND body ~ '[^[:space:]]'
        WHEN type = 'created' THEN client_message_id IS NULL AND target_id IS NULL
            AND (body IS NULL OR (char_length(body) BETWEEN 1 AND 60 AND body ~ '[^[:space:]]'))
        WHEN type = 'renamed' THEN client_message_id IS NULL AND target_id IS NULL
            AND body IS NOT NULL AND char_length(body) BETWEEN 1 AND 60 AND body ~ '[^[:space:]]'
        WHEN type = 'member_added' THEN client_message_id IS NULL AND body IS NULL
            AND target_id IS NOT NULL AND target_id <> sender_id
        WHEN type = 'member_left' THEN client_message_id IS NULL AND body IS NULL AND target_id IS NULL
        ELSE FALSE
    END)
);
-- Historique d'un groupe par position décroissante : page avant un repère, dernier message
-- visible (aperçu et tri de « mes groupes »), non-lus au-delà du filigrane, et suppression
-- en cascade d'un groupe
CREATE INDEX IF NOT EXISTS group_chat_messages_group_position_idx
    ON group_chat_messages (group_id, position DESC);
-- Ni target_id ni group_chat_members.added_by ne sont indexés : seule la suppression d'un
-- compte les parcourt (rare, aucune route ne supprime de joueur), comme notifications.actor_id.

-- Réponses, modifications et suppressions des messages (045_reponses_messages.sql), dans la
-- conversation individuelle et la discussion de groupe. Écrites en ALTER rejouables, comme la
-- migration, pour qu'une base existante passe aussi par ici : init.sql est rejoué avant les
-- migrations à chaque déploiement, et les index ci-dessous exigent les nouvelles colonnes. Le
-- délai de 15 minutes, l'auteur et la même conversation sont vérifiés par l'API.
-- reply_to_id : message de la même conversation auquel celui-ci répond. ON DELETE SET NULL :
-- l'effacement d'un compte supprime ses messages en cascade, et les réponses des autres restent.
-- edited_at : dernière modification. deleted_at : suppression pour tout le monde, qui efface
-- body et reply_to_id (edited_at reste).
ALTER TABLE private_messages
    ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES private_messages(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE private_messages ALTER COLUMN body DROP NOT NULL;

ALTER TABLE group_chat_messages
    ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES group_chat_messages(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

DO $$
BEGIN
    -- Texte de 1 à 2000 caractères dont un non blanc tant que le message existe, rien une fois
    -- supprimé. Remplace le CHECK sans nom de 012 (private_messages_body_check), supprimé
    -- plus bas.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'private_messages'::regclass AND conname = 'private_messages_content_check'
    ) THEN
        ALTER TABLE private_messages ADD CONSTRAINT private_messages_content_check CHECK (CASE
            WHEN deleted_at IS NULL THEN body IS NOT NULL
                AND char_length(body) BETWEEN 1 AND 2000 AND body ~ '[^[:space:]]'
            ELSE body IS NULL AND reply_to_id IS NULL
        END);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'private_messages'::regclass AND conname = 'private_messages_reply_to_check'
    ) THEN
        ALTER TABLE private_messages ADD CONSTRAINT private_messages_reply_to_check CHECK (reply_to_id <> id);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'group_chat_messages'::regclass AND conname = 'group_chat_messages_reply_to_check'
    ) THEN
        ALTER TABLE group_chat_messages ADD CONSTRAINT group_chat_messages_reply_to_check CHECK (reply_to_id <> id);
    END IF;

    -- Contenu de chaque type (044), avec les trois colonnes réservées au type text : supprimé,
    -- un message n'a plus ni texte ni message cité ; les événements n'en ont jamais. Remplacé
    -- une seule fois : la définition à jour mentionne deleted_at.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'group_chat_messages'::regclass AND conname = 'group_chat_messages_content_check'
           AND pg_get_constraintdef(oid) LIKE '%deleted_at%'
    ) THEN
        ALTER TABLE group_chat_messages DROP CONSTRAINT IF EXISTS group_chat_messages_content_check;
        ALTER TABLE group_chat_messages ADD CONSTRAINT group_chat_messages_content_check CHECK (CASE
            WHEN type = 'text' THEN client_message_id IS NOT NULL AND target_id IS NULL
                AND CASE
                    WHEN deleted_at IS NULL THEN body IS NOT NULL
                        AND char_length(body) BETWEEN 1 AND 2000 AND body ~ '[^[:space:]]'
                    ELSE body IS NULL AND reply_to_id IS NULL
                END
            WHEN type = 'created' THEN client_message_id IS NULL AND target_id IS NULL
                AND reply_to_id IS NULL AND edited_at IS NULL AND deleted_at IS NULL
                AND (body IS NULL OR (char_length(body) BETWEEN 1 AND 60 AND body ~ '[^[:space:]]'))
            WHEN type = 'renamed' THEN client_message_id IS NULL AND target_id IS NULL
                AND reply_to_id IS NULL AND edited_at IS NULL AND deleted_at IS NULL
                AND body IS NOT NULL AND char_length(body) BETWEEN 1 AND 60 AND body ~ '[^[:space:]]'
            WHEN type = 'member_added' THEN client_message_id IS NULL AND body IS NULL
                AND reply_to_id IS NULL AND edited_at IS NULL AND deleted_at IS NULL
                AND target_id IS NOT NULL AND target_id <> sender_id
            WHEN type = 'member_left' THEN client_message_id IS NULL AND body IS NULL AND target_id IS NULL
                AND reply_to_id IS NULL AND edited_at IS NULL AND deleted_at IS NULL
            ELSE FALSE
        END);
    END IF;
END $$;
ALTER TABLE private_messages DROP CONSTRAINT IF EXISTS private_messages_body_check;

-- Réponses à un message : sans cet index, chaque suppression en cascade d'un message (compte
-- effacé) relirait toute la table pour mettre reply_to_id à NULL. Partiel : la plupart des
-- messages ne répondent à rien.
CREATE INDEX IF NOT EXISTS private_messages_reply_to_idx
    ON private_messages (reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS group_chat_messages_reply_to_idx
    ON group_chat_messages (reply_to_id) WHERE reply_to_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS strava_oauth_states (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    state_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS strava_connections (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    athlete_id TEXT NOT NULL UNIQUE,
    credentials TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS strava_exports (
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    athlete_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'sending', 'processing', 'published', 'failed', 'unknown')),
    upload_id TEXT,
    strava_activity_id TEXT,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (activity_id, athlete_id)
);

CREATE INDEX IF NOT EXISTS strava_exports_pending_idx
    ON strava_exports (next_attempt_at) WHERE state IN ('queued', 'sending', 'processing');

-- Blocages et signalements entre joueurs
-- Un blocage cache les deux joueurs l'un à l'autre (profil, recherche, suggestions) ;
-- les suivis entre eux sont supprimés au moment du blocage.
CREATE TABLE IF NOT EXISTS player_blocks (
    blocker_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    blocked_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
-- « Qui m'a bloqué ? » : lecture par le joueur bloqué.
CREATE INDEX IF NOT EXISTS player_blocks_blocked_idx ON player_blocks (blocked_id);

-- Signalements, traités ensuite par l'équipe (statut « open » à la création).
CREATE TABLE IF NOT EXISTS player_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    reported_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    reason VARCHAR(20) NOT NULL CHECK (reason IN ('harassment', 'hate', 'inappropriate', 'impersonation', 'spam', 'cheating', 'other')),
    message TEXT CHECK (message IS NULL OR char_length(message) <= 1000),
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (reporter_id <> reported_id)
);
CREATE INDEX IF NOT EXISTS player_reports_open_idx ON player_reports (created_at) WHERE status = 'open';

-- Administration : rôles, journal d'audit de modération et rejets AntiCheatService
-- Sur une base existante, la migration 021 ajoute les colonnes manquantes
-- et crée leurs index après init.sql.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'players'::regclass
          AND attname = 'role' AND NOT attisdropped
    ) THEN
        CREATE INDEX IF NOT EXISTS players_role_admin_idx
            ON players (id) WHERE role = 'admin';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'players'::regclass
          AND attname = 'account_status' AND NOT attisdropped
    ) THEN
        CREATE INDEX IF NOT EXISTS players_account_status_idx
            ON players (account_status) WHERE account_status <> 'active';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id UUID NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
    action VARCHAR(40) NOT NULL,
    target_type VARCHAR(20) NOT NULL CHECK (target_type IN ('player', 'report', 'activity', 'raid', 'route')),
    target_id UUID NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
    ON admin_audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS activity_rejections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    activity_type VARCHAR(20) NOT NULL,
    distance_meters INTEGER NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
    duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    speed_kmh NUMERIC(6, 1),
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_rejections_player_created_idx
    ON activity_rejections (player_id, created_at DESC);

CREATE INDEX IF NOT EXISTS activity_rejections_created_idx
    ON activity_rejections (created_at DESC);

CREATE TABLE IF NOT EXISTS player_warnings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    admin_id UUID NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_warnings_player_created_idx
    ON player_warnings (player_id, created_at DESC);

ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS boss_image BYTEA,
    ADD COLUMN IF NOT EXISTS boss_image_mime VARCHAR(20),
    ADD COLUMN IF NOT EXISTS boss_image_updated_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'raids_boss_image_check') THEN
        ALTER TABLE raids
            ADD CONSTRAINT raids_boss_image_check CHECK (
                (boss_image IS NULL) = (boss_image_mime IS NULL)
                AND (boss_image IS NULL) = (boss_image_updated_at IS NULL)
                AND (boss_image_mime IS NULL OR boss_image_mime IN ('image/jpeg', 'image/png', 'image/webp'))
                AND (boss_image IS NULL OR octet_length(boss_image) <= 1048576)
            );
    END IF;
END $$;
ALTER TABLE raid_cycle_configs
    ADD COLUMN IF NOT EXISTS boss_image BYTEA,
    ADD COLUMN IF NOT EXISTS boss_image_mime VARCHAR(20);

-- 9. Bibliothèque de parcours : tracés suivis par plusieurs sorties du même sport.
-- Publiés à partir de 3 personnes différentes ; aucun joueur n'y est nommé.
CREATE TABLE IF NOT EXISTS library_routes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_type VARCHAR(20) NOT NULL CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'cross-country-ski')),
    -- Tracé simplifié de la première sortie qui a créé le parcours
    track GEOMETRY(LineString, 4326) NOT NULL,
    start_point GEOGRAPHY(Point, 4326) NOT NULL,
    end_point GEOGRAPHY(Point, 4326) NOT NULL,
    is_loop BOOLEAN NOT NULL,
    -- Médianes et compteurs des sorties rattachées, recalculés à chaque rattachement
    distance_meters INTEGER NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
    elevation_gain_meters INTEGER NOT NULL DEFAULT 0 CHECK (elevation_gain_meters >= 0),
    median_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (median_duration_seconds >= 0),
    player_count INTEGER NOT NULL DEFAULT 0 CHECK (player_count >= 0),
    completion_count INTEGER NOT NULL DEFAULT 0 CHECK (completion_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Parcours importés d'OpenStreetMap (ODbL) : nom et référence d'import, sans passage.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS import_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS library_routes_import_ref_uniq ON library_routes (import_ref);

-- Tracé public (#120) : sans le départ ni l'arrivée de l'auteur, calculé par l'API avec son
-- réglage (200 m au moins). Le tracé exact ne sert qu'à reconnaître les sorties suivantes.
-- Voir database/migrations/039_bibliotheque_masquee.sql.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS founder_id UUID REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_track GEOMETRY(MultiLineString, 4326);
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_start GEOGRAPHY(Point, 4326);
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_mask_meters SMALLINT;
CREATE INDEX IF NOT EXISTS library_routes_public_start_gist_idx ON library_routes USING GIST (public_start);
CREATE INDEX IF NOT EXISTS library_routes_founder_idx ON library_routes (founder_id);

-- Parcours publiés par leur auteur (#203) : nom obligatoire, aucune sortie rattachée.
-- `publisher_id` sert au retrait et disparaît avec le compte, ses parcours publiés avec lui.
-- Voir database/migrations/040_parcours_publies.sql.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS publisher_id UUID REFERENCES players(id) ON DELETE CASCADE;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS published_activity_id UUID REFERENCES activities(id) ON DELETE SET NULL;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_routes_published_check') THEN
    ALTER TABLE library_routes ADD CONSTRAINT library_routes_published_check
      CHECK (publisher_id IS NULL OR (name IS NOT NULL AND published_at IS NOT NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS library_routes_published_activity_uniq ON library_routes (published_activity_id);
CREATE INDEX IF NOT EXISTS library_routes_publisher_idx ON library_routes (publisher_id);
CREATE INDEX IF NOT EXISTS library_routes_published_at_idx
    ON library_routes (published_at DESC) WHERE publisher_id IS NOT NULL;

-- Masquage proportionné (#210) : rayon du tracé public d'un parcours publié, et version des
-- proportions du disque du tracé public. Depuis #213, un parcours publié masqué suit la carte
-- de son auteur (200 m au moins), recalculé comme ses parcours communautaires : seul 0, publié
-- en entier, reste un choix de publication. Voir database/migrations/041_masquage_proportionne.sql.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS publish_mask_meters SMALLINT
    CHECK (publish_mask_meters IN (0, 50, 100, 200, 500, 1000));
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_mask_version SMALLINT;

CREATE INDEX IF NOT EXISTS library_routes_start_gist_idx ON library_routes USING GIST (start_point);
CREATE INDEX IF NOT EXISTS library_routes_end_gist_idx ON library_routes USING GIST (end_point);

-- Une sortie appartient au plus à un parcours
CREATE TABLE IF NOT EXISTS library_route_completions (
    activity_id UUID PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    route_id UUID NOT NULL REFERENCES library_routes(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS library_route_completions_route_idx ON library_route_completions (route_id);

-- 10. Notifications de jeu : raids, quêtes, trophées, équipes et duels, en plus des suivis
-- Seul un suivi a un auteur : les événements de jeu n'en ont pas.
ALTER TABLE notifications ALTER COLUMN actor_id DROP NOT NULL;
-- Détails affichés (nom du boss, XP gagnée, trophées…)
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb;
-- Identifiant de l'événement (raid, quête, trophée) : un événement rejoué ne notifie qu'une fois.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key TEXT;

-- Même liste dans 026_game_notifications.sql, 030_equipes_duels.sql et 035_recompenses.sql : init.sql puis toutes les
-- migrations sont rejoués à chaque déploiement, et une liste plus courte dans l'un d'eux
-- refuserait les notifications déjà enregistrées.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow', 'raid_started', 'raid_defeated', 'quest_completed', 'achievement',
    'team_invitation', 'duel_received', 'duel_selected', 'duel_closed',
    'reward_unlocked'
));
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_actor_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_actor_check CHECK (
    (type = 'follow') = (actor_id IS NOT NULL)
    AND (type = 'follow') = (dedupe_key IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_event_uniq
    ON notifications (player_id, type, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Android push (028_android_push.sql).
CREATE TABLE IF NOT EXISTS push_preferences (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('messages', 'quests', 'raids', 'messageSender', 'messageContent')),
    PRIMARY KEY (player_id, category)
);

CREATE TABLE IF NOT EXISTS push_installations (
    id UUID PRIMARY KEY,
    player_id UUID REFERENCES players(id) ON DELETE CASCADE,
    secret_hash TEXT NOT NULL,
    binding_id UUID NOT NULL DEFAULT gen_random_uuid(),
    token TEXT UNIQUE,
    channels TEXT[] NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (player_id IS NOT NULL OR token IS NULL)
);
CREATE INDEX IF NOT EXISTS push_installations_player_idx ON push_installations (player_id) WHERE token IS NOT NULL;

CREATE TABLE IF NOT EXISTS push_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('messages', 'quests', 'raids')),
    event_key TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (player_id, category, event_key)
);

CREATE TABLE IF NOT EXISTS push_deliveries (
    event_id UUID NOT NULL REFERENCES push_events(id) ON DELETE CASCADE,
    installation_id UUID NOT NULL REFERENCES push_installations(id) ON DELETE CASCADE,
    binding_id UUID NOT NULL,
    due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease UUID,
    attempts INTEGER NOT NULL DEFAULT 0,
    finished BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (event_id, installation_id)
);
CREATE INDEX IF NOT EXISTS push_deliveries_due_idx ON push_deliveries (due_at) WHERE NOT finished;

CREATE OR REPLACE FUNCTION enqueue_android_push(recipient UUID, kind TEXT, source_key TEXT, deadline TIMESTAMPTZ)
RETURNS void LANGUAGE SQL AS $$
    WITH eligible AS MATERIALIZED (
      SELECT i.id, i.binding_id
      FROM push_installations i JOIN push_preferences p ON p.player_id = i.player_id
      WHERE i.player_id = recipient AND p.category = kind
        AND i.token IS NOT NULL AND kind = ANY(i.channels)
    ), event AS (
      INSERT INTO push_events (player_id, category, event_key, expires_at)
      SELECT recipient, kind, source_key, deadline
      WHERE deadline > now() AND EXISTS (SELECT FROM eligible)
      ON CONFLICT DO NOTHING
      RETURNING id
    )
    INSERT INTO push_deliveries (event_id, installation_id, binding_id)
    SELECT event.id, eligible.id, eligible.binding_id FROM event CROSS JOIN eligible;
$$;

CREATE OR REPLACE FUNCTION enqueue_private_message_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM enqueue_android_push(NEW.recipient_id, 'messages', NEW.id::text, NEW.created_at + interval '24 hours');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER private_message_push AFTER INSERT ON private_messages
FOR EACH ROW EXECUTE FUNCTION enqueue_private_message_push();

-- 11. Équipes et duels (#150)
-- Un joueur appartient à une seule équipe à la fois. Une équipe n'est jamais supprimée :
-- elle est fermée (closed_at) au départ de son dernier membre, et ses duels gardent ainsi
-- leurs deux équipes.
CREATE TABLE IF NOT EXISTS teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Nom libre et non unique, 3 à 40 caractères (l'API le stocke sans espaces autour)
    name VARCHAR(40) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 3 AND 40),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Dernier changement réel du nom ; NULL avant la première modification
    name_changed_at TIMESTAMPTZ,
    -- Photo de l'équipe ; le délai de modification survit au retrait de la photo
    avatar_image BYTEA,
    avatar_mime VARCHAR(20),
    avatar_updated_at TIMESTAMPTZ,
    avatar_changed_at TIMESTAMPTZ,
    CONSTRAINT teams_profile_avatar_check CHECK (
        (avatar_image IS NULL AND avatar_mime IS NULL AND avatar_updated_at IS NULL)
        OR
        (avatar_image IS NOT NULL
         AND avatar_mime IS NOT NULL
         AND avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')
         AND avatar_updated_at IS NOT NULL)
    ),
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
    -- Points d'équipe à la clôture (#199) : posé au départ ; faux pour les duels plus anciens
    awards_points BOOLEAN NOT NULL DEFAULT FALSE,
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

-- Points gagnés par chaque côté d'un duel clos (#199). Le total d'une équipe est la somme de
-- ses lignes : la clôture d'un duel n'écrit jamais dans `teams` (ordre des verrous).
CREATE TABLE IF NOT EXISTS team_duel_points (
    duel_id UUID NOT NULL REFERENCES duels(id) ON DELETE CASCADE,
    -- Sans clé étrangère vers `teams` : sa vérification verrouillerait la ligne de l'équipe
    -- (FOR KEY SHARE) pendant la clôture, après les duels, à rebours de l'ordre des verrous.
    -- L'équipe est déjà garantie par le duel.
    team_id UUID NOT NULL,
    side VARCHAR(10) NOT NULL CHECK (side IN ('challenger', 'challenged')),
    points INTEGER NOT NULL CHECK (points >= 0),
    awarded_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (duel_id, side)
);
CREATE INDEX IF NOT EXISTS team_duel_points_team_idx ON team_duel_points (team_id, awarded_at);

-- Demandes de droits RGPD : même schéma que 034_privacy_requests.sql.
CREATE TABLE IF NOT EXISTS privacy_officers (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS privacy_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID REFERENCES players(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN (
        'access', 'rectification', 'erasure', 'restriction', 'objection', 'portability', 'withdrawal'
    )),
    detail TEXT NOT NULL CHECK (char_length(detail) <= 2000),
    status TEXT NOT NULL CHECK (status IN (
        'awaiting_confirmation', 'received', 'needs_information', 'extended', 'completed', 'refused', 'erasing'
    )),
    confirmation_hash TEXT,
    confirmation_expires_at TIMESTAMPTZ,
    response TEXT CHECK (char_length(response) <= 4000),
    supplement TEXT CHECK (char_length(supplement) <= 2000),
    exported_json JSONB,
    export_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    due_at TIMESTAMPTZ NOT NULL DEFAULT (((now() AT TIME ZONE 'UTC') + INTERVAL '1 month') AT TIME ZONE 'UTC'),
    closed_at TIMESTAMPTZ,
    CHECK ((confirmation_hash IS NULL) = (confirmation_expires_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS privacy_requests_open_idx
    ON privacy_requests (player_id, kind) WHERE closed_at IS NULL;

CREATE INDEX IF NOT EXISTS privacy_requests_due_idx ON privacy_requests (due_at) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS privacy_request_decisions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES privacy_requests(id) ON DELETE CASCADE,
    officer_id UUID REFERENCES players(id) ON DELETE SET NULL,
    decision TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sur une base existante, 034 pose ces contraintes après les autres migrations.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute WHERE attrelid = 'players'::regclass
            AND attname = 'account_status' AND NOT attisdropped
    ) THEN
        ALTER TABLE players ADD COLUMN IF NOT EXISTS privacy_erasure_pending BOOLEAN NOT NULL DEFAULT FALSE
            CHECK (NOT privacy_erasure_pending OR account_status = 'banned');
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS privacy_erasure_jobs (
    request_id UUID PRIMARY KEY REFERENCES privacy_requests(id) ON DELETE CASCADE,
    email CITEXT NOT NULL,
    erased_at TIMESTAMPTZ,
    retry_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
