import type * as Ionic from "@ionic/react";

/*
 * Feuille d'actions et alerte Ionic rendues simplement dans jsdom, pour un `vi.mock` :
 *
 *   vi.mock("@ionic/react", async (importOriginal) =>
 *     (await import("…/test/ionicOverlays")).withSimpleOverlays(await importOriginal()),
 *   );
 *
 * Un bouton appelle son gestionnaire puis la fermeture (`onDidDismiss`), comme Ionic. La
 * feuille est un `dialog`, comme l'`IonActionSheet` réel, et l'alerte un `alertdialog`, nommés
 * par leur en-tête.
 */

interface OverlayButton {
  text: string;
  handler?: () => void;
}

interface OverlayProps {
  isOpen: boolean;
  header?: string;
  message?: string;
  buttons: OverlayButton[];
  onDidDismiss: () => void;
}

function renderButtons({ buttons, onDidDismiss }: OverlayProps) {
  return (
    <>
      {buttons.map((button) => (
        <button
          key={button.text}
          type="button"
          onClick={() => {
            button.handler?.();
            onDidDismiss();
          }}
        >
          {button.text}
        </button>
      ))}
    </>
  );
}

export function withSimpleOverlays(actual: typeof Ionic) {
  return {
    ...actual,
    IonActionSheet: (props: OverlayProps) =>
      props.isOpen ? (
        <div role="dialog" aria-label={props.header}>
          {renderButtons(props)}
        </div>
      ) : null,
    IonAlert: (props: OverlayProps) =>
      props.isOpen ? (
        <div role="alertdialog" aria-label={props.header}>
          {props.message && <p>{props.message}</p>}
          {renderButtons(props)}
        </div>
      ) : null,
  };
}
