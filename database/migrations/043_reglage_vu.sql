-- #222 : réglage du « Vu » des conversations privées.
--
-- `players.read_receipts` : le joueur montre le « Vu » à ses amis et voit le leur. Le réglage
-- est réciproque, comme sur WhatsApp : si l'un des deux l'a coupé, aucun ne voit le « Vu »
-- de l'autre.
--
-- `private_messages.read_receipt` : les deux joueurs avaient le « Vu » actif quand le
-- destinataire a lu le message. Une lecture faite pendant que l'un des deux l'avait coupé ne
-- l'affiche jamais, même après réactivation : sinon, un va-et-vient du réglage cacherait ses
-- propres lectures tout en révélant celles des autres. Les lectures antérieures gardent la
-- valeur par défaut, comme le « Vu » de la version 5 de la politique de confidentialité.
--
-- Appliquer avant de relancer l'API, qui lit ces deux colonnes dans chaque conversation.
-- Rejouable : `migrate.sh` repasse toutes les migrations à chaque déploiement.

ALTER TABLE players ADD COLUMN IF NOT EXISTS read_receipts BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE private_messages ADD COLUMN IF NOT EXISTS read_receipt BOOLEAN NOT NULL DEFAULT true;
