/** Position fixe (Bellecour par défaut), accordée sans demande au navigateur. */
export function stubPosition(
  win: Cypress.AUTWindow,
  { lat, lng } = { lat: 45.7578, lng: 4.832 },
) {
  const locate = (success: PositionCallback) =>
    win.setTimeout(() => {
      success({
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: 8,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      } as unknown as GeolocationPosition);
    }, 20);

  Object.defineProperty(win.navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: locate,
      watchPosition: locate,
      clearWatch: (id: number) => win.clearTimeout(id),
    },
  });

  // Un refus natif se propage aux autres specs du même profil Chrome.
  const query = win.navigator.permissions.query.bind(win.navigator.permissions);
  Object.defineProperty(win.navigator, "permissions", {
    configurable: true,
    value: {
      query: (descriptor: PermissionDescriptor) =>
        descriptor.name === "geolocation"
          ? Promise.resolve({ state: "granted" })
          : query(descriptor),
    },
  });
}
