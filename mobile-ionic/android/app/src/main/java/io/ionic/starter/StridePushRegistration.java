package io.ionic.starter;

import static io.ionic.starter.StrideFirebaseMessagingService.*;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.getcapacitor.JSObject;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/** Reprend un renouvellement de jeton ou une révocation même sans WebView. */
public class StridePushRegistration extends Worker {
    public StridePushRegistration(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context context) {
        if (!state(context).contains("installationUrl")) return;
        var network = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        WorkManager.getInstance(context).enqueueUniqueWork("stride-push-registration", ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(StridePushRegistration.class).setConstraints(network).build());
    }

    @NonNull @Override public Result doWork() {
        var stored = state(getApplicationContext());
        String base = stored.getString("installationUrl", "");
        String secret = stored.getString("secret", "");
        if (base.isEmpty() || secret.isEmpty()) return Result.success();
        String revoked = stored.getString("revocation", "");
        try {
            if (!revoked.isEmpty()) {
                Result result = post(base + "/revoke", new JSObject().put("secret", secret)
                    .put("bindingId", revoked).put("replacementId", stored.getString("binding", "")));
                if (!result.equals(Result.success())) return result;
                synchronized (LOCK) {
                    if (revoked.equals(stored.getString("revocation", ""))) stored.edit().remove("revocation").commit();
                }
            }
            String binding = stored.getString("activeBinding", "");
            if (binding.isEmpty() || isStopped()) return Result.success();
            String token = Tasks.await(FirebaseMessaging.getInstance().getToken(), 10, TimeUnit.SECONDS);
            if (isStopped() || !binding.equals(stored.getString("activeBinding", ""))) return Result.success();
            return post(base + "/rotate", new JSObject().put("secret", secret)
                .put("bindingId", binding).put("token", token));
        } catch (Exception failure) {
            return Result.retry();
        }
    }

    private Result post(String uri, JSObject payload) throws Exception {
        var conn = (HttpURLConnection) URI.create(uri).toURL().openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(8_000);
            conn.setReadTimeout(8_000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setDoOutput(true);
            try (var stream = conn.getOutputStream()) {
                stream.write(payload.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = conn.getResponseCode();
            if (status == 204) return Result.success();
            return status == 429 || status >= 500 ? Result.retry() : Result.failure();
        } finally {
            conn.disconnect();
        }
    }
}
