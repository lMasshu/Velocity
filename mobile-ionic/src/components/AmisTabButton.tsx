import { IonTabButton } from "@ionic/react";
import type { ComponentProps } from "react";
import { estPageDeMessagerie } from "../services/messageNavigation";

/**
 * Onglet Amis. Ionic rouvre la dernière page visitée sous /amis, donc aussi une
 * conversation ouverte depuis Messages ou une notification : l'onglet revient alors
 * à la liste des amis. `IonTabBar` lit l'adresse dans le `href` du bouton.
 */
export default function AmisTabButton({
  href,
  ...props
}: Omit<ComponentProps<typeof IonTabButton>, "ref">) {
  return (
    <IonTabButton
      {...props}
      href={href && estPageDeMessagerie(href) ? "/amis" : href}
    />
  );
}

// `IonTabBar` ne gère que ses boutons d'onglet et ceux qui portent ce marqueur.
AmisTabButton.isTabButton = true;
