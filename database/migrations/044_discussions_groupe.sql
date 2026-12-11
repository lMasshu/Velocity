-- Discussions de groupe entre amis réciproques : groupes, membres, messages et événements, à
-- côté de la conversation individuelle, qui ne change pas. Les 25 membres au plus d'un groupe
-- et les 100 groupes au plus d'un joueur sont tenus par l'API sous verrou : aucune contrainte
-- SQL ne compte de lignes.
-- Même définition que la section qui suit private_messages dans init.sql. Comme init.sql est
-- rejoué avant les migrations, c'est lui qui crée ces tables au déploiement : toute évolution
-- passe par une nouvelle migration, reportée dans init.sql.
-- Rejouable sans risque (relancé à chaque déploiement) ; ne dépend que de la table players.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/044_discussions_groupe.sql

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
