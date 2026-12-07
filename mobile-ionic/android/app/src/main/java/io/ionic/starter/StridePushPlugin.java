package io.ionic.starter;

import static io.ionic.starter.StrideFirebaseMessagingService.*;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.security.SecureRandom;
import java.util.UUID;
import org.json.JSONException;

@CapacitorPlugin(name = "StridePush", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class StridePushPlugin extends Plugin {
    private volatile boolean resumed;
    private String peer;

    @Override public void load() {
        plugin = this;
        capture(getActivity().getIntent());
    }

    @Override protected void handleOnResume() {
        synchronized (LOCK) {
            resumed = true;
            visiblePeer = peer;
        }
        signal("resume");
    }

    @Override protected void handleOnPause() {
        synchronized (LOCK) {
            resumed = false;
            visiblePeer = null;
        }
    }

    @Override protected void handleOnDestroy() {
        synchronized (LOCK) {
            if (plugin == this) {
                plugin = null;
                visiblePeer = null;
            }
        }
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        capture(intent);
    }

    private void capture(Intent intent) {
        if (intent == null) return;
        String raw = intent.getStringExtra(EXTRA);
        intent.removeExtra(EXTRA);
        if (raw == null) return;
        synchronized (LOCK) {
            try {
                JSObject event = new JSObject(raw);
                String binding = event.getString("bindingId");
                if (isUuid(event.getString("eventId")) && isUuid(binding)
                    && binding.equals(state(getContext()).getString("activeBinding", null))) {
                    state(getContext()).edit().putString("tap", raw).commit();
                    signal("tap");
                }
            } catch (JSONException ignored) {
                // L'activité exportée peut être ouverte avec un intent extérieur.
            }
        }
    }

    private void emit(String event, JSObject payload) {
        getActivity().runOnUiThread(() -> notifyListeners(event, payload));
    }

    void signal(String event) {
        emit(event, new JSObject());
    }

    void arrived(String peerId, boolean displayed) {
        if (resumed) emit("message", new JSObject().put("peerId", peerId).put("displayed", displayed));
    }

    private boolean available() {
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    @PluginMethod public void readState(PluginCall call) {
        synchronized (LOCK) {
            ensureChannels(getContext());
            var stored = state(getContext());
            if (!stored.contains("id")) {
                byte[] random = new byte[32];
                new SecureRandom().nextBytes(random);
                StringBuilder secret = new StringBuilder(64);
                for (byte value : random) secret.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
                stored.edit().putString("id", UUID.randomUUID().toString()).putString("secret", secret.toString()).commit();
            }
            JSArray channels = new JSArray();
            for (String channel : CHANNELS) if (channelEnabled(getContext(), channel)) channels.put(channel);
            call.resolve(new JSObject()
                .put("available", available())
                .put("permission", NotificationManagerCompat.from(getContext()).areNotificationsEnabled())
                .put("channels", channels)
                .put("installationId", stored.getString("id", ""))
                .put("secret", stored.getString("secret", ""))
                .put("bindingId", stored.getString("binding", ""))
                .put("nextBindingId", stored.getString("candidate", ""))
                .put("activeBinding", stored.getString("activeBinding", ""))
                .put("consentPlayer", stored.getString("consentPlayer", ""))
                .put("revocation", stored.getString("revocation", ""))
                .put("tap", stored.getString("tap", "")));
        }
    }

    @PluginMethod public void askPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && !NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            requestPermissionForAlias("notifications", call, "permissionResult");
        } else permissionResult(call);
    }

    @PermissionCallback private void permissionResult(PluginCall call) {
        call.resolve(new JSObject().put("granted", NotificationManagerCompat.from(getContext()).areNotificationsEnabled()));
    }

    @PluginMethod public void openSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()));
        call.resolve();
    }

    @PluginMethod public void consent(PluginCall call) {
        String player = call.getString("playerId");
        if (!available() || !isUuid(player)) {
            call.reject("Firebase indisponible");
            return;
        }
        synchronized (LOCK) {
            var stored = state(getContext());
            if (!player.equals(stored.getString("consentPlayer", ""))) {
                stored.edit().remove("activeBinding").remove("tap").putString("consentPlayer", player)
                    .putString("candidate", UUID.randomUUID().toString()).commit();
                clearAlerts(getContext());
            }
        }
        call.resolve();
    }

    @PluginMethod public void token(PluginCall call) {
        if (!available()) {
            call.reject("Firebase indisponible");
            return;
        }
        if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            FirebaseMessaging.getInstance().setAutoInitEnabled(true);
        }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (task.isSuccessful()) call.resolve(new JSObject().put("token", task.getResult()));
            else call.reject("Jeton Firebase indisponible");
        });
    }

    @PluginMethod public void bind(PluginCall call) {
        String binding = call.getString("bindingId");
        var stored = state(getContext());
        synchronized (LOCK) {
            if (!isUuid(binding) || !binding.equals(stored.getString("candidate", ""))
                || !stored.getString("consentPlayer", "").equals(call.getString("playerId"))) {
                call.reject("Session terminée");
                return;
            }
            stored.edit().putString("binding", binding).putString("activeBinding", binding)
                .putString("installationUrl", call.getString("installationUrl")).commit();
        }
        call.resolve();
    }

    @PluginMethod public void disarm(PluginCall call) {
        synchronized (LOCK) {
            var stored = state(getContext());
            var change = stored.edit().remove("consentPlayer").remove("activeBinding").remove("tap");
            String candidate = stored.getString("candidate", "");
            if (!candidate.isEmpty()) {
                change.remove("candidate").putString("revocation", candidate)
                    .putString("binding", UUID.randomUUID().toString());
            }
            change.commit();
            peer = null;
            visiblePeer = null;
            clearAlerts(getContext());
            if (available()) FirebaseMessaging.getInstance().setAutoInitEnabled(false);
        }
        StridePushRegistration.schedule(getContext());
        call.resolve();
    }

    @PluginMethod public void acknowledge(PluginCall call) {
        synchronized (LOCK) {
            var stored = state(getContext());
            String key = Boolean.TRUE.equals(call.getBoolean("tap")) ? "tap" : "revocation";
            if (stored.getString(key, "").equals(call.getString("value"))) stored.edit().remove(key).commit();
        }
        call.resolve();
    }

    @PluginMethod public void setConversation(PluginCall call) {
        synchronized (LOCK) {
            peer = call.getString("peerId");
            visiblePeer = resumed ? peer : null;
        }
        call.resolve();
    }
}
