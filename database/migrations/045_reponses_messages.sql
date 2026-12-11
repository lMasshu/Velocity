-- Répondre à un message, le modifier pendant 15 minutes et le supprimer pour tout le monde,
-- dans la conversation individuelle (private_messages) et la discussion de groupe
-- (group_chat_messages). Le délai de 15 minutes, l'auteur et la même conversation sont
-- vérifiés par l'API : la conversation d'un message cité n'est pas exprimable en clé étrangère.
-- Même évolution que la section « Réponses, modifications et suppressions » de init.sql, qui
-- la rejoue aussi sur une base existante.
-- Rejouable sans risque (relancé à chaque déploiement) ; ne dépend que de 012 et 044.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/045_reponses_messages.sql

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
