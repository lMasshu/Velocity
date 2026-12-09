import { apiClient, type ApiClient } from "../services/apiClient";
import { androidCredentials } from "./androidCredentials";

export async function createAndroidPasskey(client: ApiClient = apiClient) {
  const version = client.authSessionVersion;
  const { attemptId, publicKey } = await client.passkeyRegistrationOptions();
  if (version !== client.authSessionVersion) return false;
  const result = await androidCredentials.createPasskey({
    requestJson: JSON.stringify(publicKey),
  });
  if (version !== client.authSessionVersion || result.type === "cancelled")
    return false;
  if (result.type !== "passkey") {
    throw new Error("Le gestionnaire de clés d’accès est indisponible.");
  }
  await client.registerPasskey(attemptId, JSON.parse(result.response));
  return version === client.authSessionVersion;
}
