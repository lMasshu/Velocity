async function showPrivacyContact() {
  const slots = document.querySelectorAll("[data-privacy-contact]");
  try {
    const response = await fetch("/api/privacy/configuration", {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return;
    const { contact, pilot } = await response.json();
    if (typeof contact !== "string" || !/^[^\s@]+@[^\s@]+$/.test(contact)) {
      return;
    }
    for (const slot of slots) {
      const link = document.createElement("a");
      link.href = `mailto:${encodeURIComponent(contact).replace("%40", "@")}`;
      link.textContent = contact;
      slot.replaceChildren(link);
      if (pilot) slot.append(" (recette uniquement)");
    }
  } catch {
    // En prévisualisation hors ligne, l'information reste un brouillon.
  }
}

void showPrivacyContact();
