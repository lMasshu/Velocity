package io.ionic.starter;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePasswordRequest;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.CustomCredential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPasswordOption;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PasswordCredential;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.CreateCredentialCancellationException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException;
import androidx.credentials.exceptions.GetCredentialUnsupportedException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

@CapacitorPlugin(name = "StrideCredentials")
public class StrideCredentialsPlugin extends Plugin {
    // Accès uniquement sur le thread principal, y compris les callbacks AndroidX.
    private CancellationSignal prompt;
    private PluginCall promptCall;

    @PluginMethod
    public void supportsPasskeys(PluginCall call) {
        call.resolve(new JSObject().put("supported", android.os.Build.VERSION.SDK_INT >= 28));
    }

    @PluginMethod
    public void getCredential(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (prompt != null || activity.isFinishing() || activity.isDestroyed()) {
                call.resolve(new JSObject().put("type", "unavailable"));
                return;
            }
            GetCredentialRequest request;
            try {
                GetCredentialRequest.Builder builder = new GetCredentialRequest.Builder();
                String googleClientId = call.getString("googleClientId");
                String nonce = call.getString("googleNonce");
                String passkey = call.getString("passkey");
                if (googleClientId != null && nonce != null) {
                    if (Boolean.TRUE.equals(call.getBoolean("googleOnly"))) {
                        builder.addCredentialOption(new GetSignInWithGoogleOption.Builder(googleClientId)
                            .setNonce(nonce).build());
                    } else {
                        builder.addCredentialOption(new GetGoogleIdOption.Builder()
                            .setServerClientId(googleClientId).setNonce(nonce)
                            .setFilterByAuthorizedAccounts(true).build());
                    }
                }
                if (passkey != null && android.os.Build.VERSION.SDK_INT >= 28) {
                    builder.addCredentialOption(new GetPublicKeyCredentialOption(passkey));
                }
                if (Boolean.TRUE.equals(call.getBoolean("password", true))) {
                    builder.addCredentialOption(new GetPasswordOption());
                }
                request = builder.build();
            } catch (IllegalArgumentException error) {
                call.resolve(new JSObject().put("type", "unavailable"));
                return;
            }
            CancellationSignal operation = new CancellationSignal();
            prompt = operation;
            promptCall = call;
            CredentialManager.create(getContext()).getCredentialAsync(
                activity, request, operation, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        if (prompt != operation) return;
                        finishPrompt();
                        if (response.getCredential() instanceof PasswordCredential password) {
                            call.resolve(new JSObject()
                                .put("type", "password")
                                .put("id", password.getId())
                                .put("password", password.getPassword()));
                        } else if (response.getCredential() instanceof PublicKeyCredential key) {
                            call.resolve(new JSObject().put("type", "passkey")
                                .put("response", key.getAuthenticationResponseJson()));
                        } else if (response.getCredential() instanceof CustomCredential credential
                            && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                            try {
                                call.resolve(new JSObject().put("type", "google").put("idToken",
                                    GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken()));
                            } catch (Exception error) {
                                call.reject("Preuve Google illisible.");
                            }
                        } else {
                            call.reject("Type d’identifiant inattendu.");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException error) {
                        if (prompt != operation) return;
                        finishPrompt();
                        if (error instanceof GetCredentialCancellationException) {
                            call.resolve(new JSObject().put("type", "cancelled"));
                        } else if (error instanceof NoCredentialException) {
                            call.resolve(new JSObject().put("type", "noCredential"));
                        } else if (error instanceof GetCredentialProviderConfigurationException
                            || error instanceof GetCredentialUnsupportedException) {
                            call.resolve(new JSObject().put("type", "unavailable"));
                        } else {
                            call.reject("Impossible de lire les identifiants.");
                        }
                    }
                }
            );
        });
    }

    @PluginMethod
    public void createPasskey(PluginCall call) {
        String requestJson = call.getString("requestJson");
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (requestJson == null || android.os.Build.VERSION.SDK_INT < 28
                || prompt != null || activity.isFinishing() || activity.isDestroyed()) {
                call.resolve(new JSObject().put("type", "unavailable"));
                return;
            }
            CreatePublicKeyCredentialRequest request;
            try {
                request = new CreatePublicKeyCredentialRequest(requestJson);
            } catch (IllegalArgumentException error) {
                call.reject("Demande de clé d’accès invalide.");
                return;
            }
            CancellationSignal operation = new CancellationSignal();
            prompt = operation;
            promptCall = call;
            CredentialManager.create(getContext()).createCredentialAsync(
                activity, request, operation, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse response) {
                        if (prompt != operation) return;
                        finishPrompt();
                        if (response instanceof CreatePublicKeyCredentialResponse key) {
                            call.resolve(new JSObject().put("type", "passkey")
                                .put("response", key.getRegistrationResponseJson()));
                        } else {
                            call.reject("Réponse de clé d’accès invalide.");
                        }
                    }

                    @Override
                    public void onError(CreateCredentialException error) {
                        if (prompt != operation) return;
                        finishPrompt();
                        if (error instanceof CreateCredentialCancellationException) {
                            call.resolve(new JSObject().put("type", "cancelled"));
                        } else {
                            call.reject("Impossible de créer une clé d’accès.");
                        }
                    }
                }
            );
        });
    }

    @PluginMethod
    public void createPassword(PluginCall call) {
        String id = call.getString("id");
        String password = call.getString("password");
        if (id == null || id.trim().isEmpty() || password == null || password.isEmpty()) {
            call.reject("Identifiant ou mot de passe manquant.");
            return;
        }
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (prompt != null || activity.isFinishing() || activity.isDestroyed()) {
                call.reject("Gestionnaire d’identifiants indisponible.");
                return;
            }
            CancellationSignal operation = new CancellationSignal();
            prompt = operation;
            promptCall = call;
            CredentialManager.create(getContext()).createCredentialAsync(
                activity, new CreatePasswordRequest(id, password), operation, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse response) {
                        if (prompt != operation) return;
                        finishPrompt();
                        call.resolve();
                    }

                    @Override
                    public void onError(CreateCredentialException error) {
                        if (prompt != operation) return;
                        finishPrompt();
                        if (error instanceof CreateCredentialCancellationException) {
                            call.resolve();
                        } else {
                            call.reject("Impossible d’enregistrer le mot de passe.");
                        }
                    }
                }
            );
        });
    }

    @PluginMethod
    public void clearCredentialState(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            cancelPrompt();
            CredentialManager.create(getContext()).clearCredentialStateAsync(
                new ClearCredentialStateRequest(), null, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void response) {
                        call.resolve();
                    }

                    @Override
                    public void onError(ClearCredentialException error) {
                        call.reject("Impossible de fermer la session du gestionnaire.");
                    }
                }
            );
        });
    }

    @Override
    protected void handleOnDestroy() {
        cancelPrompt();
    }

    private void cancelPrompt() {
        CancellationSignal operation = prompt;
        PluginCall call = promptCall;
        finishPrompt();
        if (operation != null) operation.cancel();
        if (call != null) call.resolve(new JSObject().put("type", "cancelled"));
    }

    private void finishPrompt() {
        prompt = null;
        promptCall = null;
    }
}
