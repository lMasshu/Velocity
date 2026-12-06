package io.ionic.starter;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePasswordRequest;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPasswordOption;
import androidx.credentials.PasswordCredential;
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

@CapacitorPlugin(name = "StrideCredentials")
public class StrideCredentialsPlugin extends Plugin {
    // Accès uniquement sur le thread principal, y compris les callbacks AndroidX.
    private CancellationSignal prompt;

    @PluginMethod
    public void getCredential(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (prompt != null || activity.isFinishing() || activity.isDestroyed()) {
                call.resolve(new JSObject().put("type", "unavailable"));
                return;
            }
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetPasswordOption())
                .build();
            prompt = new CancellationSignal();
            CredentialManager.create(getContext()).getCredentialAsync(
                activity, request, prompt, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        prompt = null;
                        if (response.getCredential() instanceof PasswordCredential password) {
                            call.resolve(new JSObject()
                                .put("type", "password")
                                .put("id", password.getId())
                                .put("password", password.getPassword()));
                        } else {
                            call.reject("Type d’identifiant inattendu.");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException error) {
                        prompt = null;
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
            prompt = new CancellationSignal();
            CredentialManager.create(getContext()).createCredentialAsync(
                activity, new CreatePasswordRequest(id, password), prompt, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse response) {
                        prompt = null;
                        call.resolve();
                    }

                    @Override
                    public void onError(CreateCredentialException error) {
                        prompt = null;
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
            if (prompt != null) prompt.cancel();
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
        if (prompt != null) prompt.cancel();
    }
}
