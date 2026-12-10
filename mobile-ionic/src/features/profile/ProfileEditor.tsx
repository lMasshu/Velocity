import { useEffect, useRef, useState } from "react";
import {
  apiClient,
  type AchievementDto,
  type FeaturedAchievement,
  type PlayerProfileDto,
} from "../../services/apiClient";
import AccountSection from "../../components/AccountSection";
import PracticedSportSection from "./PracticedSportSection";

const slots = [0, 1, 2];
const rarityLabels: Record<string, string> = {
  common: "Commune",
  uncommon: "Peu commune",
  rare: "Rare",
  epic: "Épique",
  legendary: "Légendaire",
};

function TrophyOption({ item }: { item: AchievementDto }) {
  const rarity = item.rarity ?? "common";
  return (
    <>
      <span className={`sq-featured-option-name sq-trophy-${rarity}`}>
        {item.familyId === "run-distance"
          ? `Cap sur la distance · ${item.name}`
          : item.name}
      </span>
      <span className={`sq-featured-rarity sq-trophy-${rarity}`}>
        {rarityLabels[rarity]}
      </span>
    </>
  );
}

export default function ProfileEditor({
  player,
  onChanged,
  onSaved,
}: {
  player: PlayerProfileDto | null;
  onChanged: () => Promise<void>;
  onSaved: (trophies: FeaturedAchievement[]) => void;
}) {
  return (
    <div className="sq-profile-editor">
      <AccountSection player={player} onAvatarChanged={onChanged} />
      <PracticedSportSection player={player} onChanged={onChanged} />
      <ProfileTrophyPicker onSaved={onSaved} />
    </div>
  );
}

function ProfileTrophyPicker({
  onSaved,
}: {
  onSaved: (trophies: FeaturedAchievement[]) => void;
}) {
  const [options, setOptions] = useState<AchievementDto[]>();
  const [selection, setSelection] = useState<string[]>([]);
  const [openSlot, setOpenSlot] = useState<number>();
  const [saved, setSaved] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const sending = useRef(false);
  const selectedIds = selection.filter(Boolean);

  useEffect(() => {
    const controller = new AbortController();
    const session = apiClient.authSessionVersion;
    const current = () =>
      !controller.signal.aborted && session === apiClient.authSessionVersion;
    setLoadError(false);
    void Promise.all([
      apiClient.getAchievements(controller.signal),
      apiClient.getFeaturedAchievements(controller.signal),
    ]).then(
      ([collection, featured]) => {
        if (!current()) return;
        const best = new Map<string, AchievementDto>();
        for (const item of collection.achievements) {
          if (item.status === "locked") continue;
          const id = item.familyId ?? item.id;
          if (!best.has(id) || item.target > (best.get(id)?.target ?? 0)) {
            best.set(id, item);
          }
        }
        setOptions([...best.values()]);
        const ids = featured.map((item) => item.id);
        setSaved(ids);
        setSelection(ids);
      },
      () => {
        if (current()) setLoadError(true);
      },
    );
    return () => controller.abort();
  }, [retry]);

  async function save() {
    if (sending.current) return;
    setOpenSlot(undefined);
    const session = apiClient.authSessionVersion;
    sending.current = true;
    setStatus("saving");
    try {
      const trophies = await apiClient.updateFeaturedAchievements(selectedIds);
      if (session !== apiClient.authSessionVersion) return;
      onSaved(trophies);
      setSaved(trophies.map((item) => item.id));
      setStatus("saved");
    } catch {
      if (session === apiClient.authSessionVersion) setStatus("error");
    } finally {
      sending.current = false;
    }
  }

  return (
    <section className="sq-featured-editor">
      <header className="sq-featured-editor-header">
        <h2 id="featured-editor-title" className="sq-section-title">
          Trophées en vedette
        </h2>
        {Boolean(options?.length) && (
          <span className="sq-featured-count" aria-live="polite">
            {selectedIds.length}/3 sélectionnés
          </span>
        )}
      </header>
      {loadError ? (
        <p role="alert">
          Impossible de charger tes trophées.{" "}
          <button
            type="button"
            className="sq-featured-action"
            onClick={() => setRetry(retry + 1)}
          >
            Réessayer
          </button>
        </p>
      ) : !options ? (
        <p role="status">Chargement des trophées…</p>
      ) : options.length === 0 ? (
        <p>Aucun trophée débloqué pour le moment.</p>
      ) : (
        <form
          className="sq-featured-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <p id="featured-editor-hint" className="sq-featured-hint">
            Choisis jusqu’à trois trophées à afficher sur ton profil.
          </p>
          <fieldset
            className="sq-featured-options"
            aria-labelledby="featured-editor-title"
            aria-describedby="featured-editor-hint"
            disabled={status === "saving"}
          >
            {slots.map((slot) => {
              const selected = options.find(
                (item) => (item.familyId ?? item.id) === selection[slot],
              );
              const open = openSlot === slot;
              const prefix = `featured-slot-${slot}`;
              function choose(value: string) {
                setStatus("idle");
                setSelection((ids) =>
                  slots.map((index) =>
                    index === slot ? value : (ids[index] ?? ""),
                  ),
                );
                setOpenSlot(undefined);
                document.getElementById(`${prefix}-trigger`)?.focus();
              }
              return (
                <div
                  className="sq-featured-slot"
                  key={slot}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || !open) return;
                    event.stopPropagation();
                    setOpenSlot(undefined);
                    document.getElementById(`${prefix}-trigger`)?.focus();
                  }}
                >
                  <span id={`${prefix}-label`}>Emplacement {slot + 1}</span>
                  <button
                    type="button"
                    id={`${prefix}-trigger`}
                    aria-labelledby={`${prefix}-label ${prefix}-trigger`}
                    aria-expanded={open}
                    aria-controls={`${prefix}-options`}
                    onClick={() => setOpenSlot(open ? undefined : slot)}
                  >
                    {selected ? (
                      <TrophyOption item={selected} />
                    ) : (
                      "Aucun trophée"
                    )}
                    <span className="sq-featured-chevron" aria-hidden="true" />
                  </button>
                  <ul id={`${prefix}-options`} hidden={!open}>
                    <li>
                      <button type="button" onClick={() => choose("")}>
                        Aucun trophée
                      </button>
                    </li>
                    {options.map((item) => {
                      const id = item.familyId ?? item.id;
                      if (selection.includes(id) && selection[slot] !== id)
                        return null;
                      return (
                        <li key={id}>
                          <button
                            type="button"
                            aria-pressed={selection[slot] === id}
                            onClick={() => choose(id)}
                          >
                            <TrophyOption item={item} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </fieldset>
          <div className="sq-featured-editor-footer">
            <button
              type="submit"
              className="sq-featured-action"
              disabled={
                status === "saving" || selectedIds.join() === saved.join()
              }
            >
              {status === "saving"
                ? "Enregistrement…"
                : "Enregistrer les trophées"}
            </button>
            {status === "error" && (
              <p role="alert">Impossible d’enregistrer. Réessaie.</p>
            )}
            {status === "saved" && <p role="status">Trophées enregistrés.</p>}
          </div>
        </form>
      )}
    </section>
  );
}
