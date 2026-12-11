package io.ionic.starter;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

public class StrideFirebaseMessagingService extends FirebaseMessagingService {
    static final Object LOCK = new Object();
    static final String[] CHANNELS = { "messages", "quests", "raids" };
    static final String EXTRA = "stridequest.push.event";
    static final String TAG_PREFIX = "stride-push:";
    private static final String SEEN = "push_displayed";
    private static final Pattern UUID = Pattern.compile(
        "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
    static volatile StridePushPlugin plugin;
    static volatile String visiblePeer;

    // Aperçu choisi par le destinataire : au plus 5 messages de 120 caractères côté serveur.
    // Le fichier garde, par conversation, l'heure du dernier message affiché (jamais le texte).
    private static final String PREVIEW_SHOWN = "stride_push_preview";
    private static final int PREVIEW_MAX_MESSAGES = 5;
    private static final int PREVIEW_MAX_TEXT = 300;

    static final class PreviewMessage {
        final String text;
        final long sentAt;

        PreviewMessage(String text, long sentAt) {
            this.text = text;
            this.sentAt = sentAt;
        }
    }

    /**
     * Derniers messages non lus envoyés par le serveur, du plus ancien au plus récent.
     * Liste vide si le champ manque ou s'écarte du format attendu : la notification
     * garde alors sa phrase générique.
     */
    static List<PreviewMessage> previewMessages(String raw) {
        List<PreviewMessage> messages = new ArrayList<>();
        if (raw == null || raw.length() > 4_000) return messages;
        try {
            JSONArray items = new JSONArray(raw);
            if (items.length() > PREVIEW_MAX_MESSAGES) return new ArrayList<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                long sentAt = item.optLong("sentAt", 0);
                if (!(item.opt("text") instanceof String text) || text.trim().isEmpty()
                    || text.length() > PREVIEW_MAX_TEXT || sentAt <= 0) return new ArrayList<>();
                messages.add(new PreviewMessage(text, sentAt));
            }
        } catch (JSONException exception) {
            return new ArrayList<>();
        }
        return messages;
    }

    static boolean isUuid(String value) {
        return value != null && UUID.matcher(value).matches();
    }

    static SharedPreferences state(Context context) {
        return context.getSharedPreferences("stride_android_push", MODE_PRIVATE);
    }

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        var manager = context.getSystemService(NotificationManager.class);
        String[] names = { "Messages", "Défis", "Défis collectifs" };
        for (int i = 0; i < CHANNELS.length; i++) {
            manager.createNotificationChannel(new NotificationChannel(
                CHANNELS[i], names[i], NotificationManager.IMPORTANCE_HIGH));
        }
    }

    static boolean channelEnabled(Context context, String channel) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        var settings = context.getSystemService(NotificationManager.class).getNotificationChannel(channel);
        return settings != null && settings.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static void clearAlerts(Context context) {
        var manager = context.getSystemService(NotificationManager.class);
        for (StatusBarNotification notification : manager.getActiveNotifications()) {
            String tag = notification.getTag();
            if (tag != null && tag.startsWith(TAG_PREFIX)) manager.cancel(tag, notification.getId());
        }
    }

    // La petite icône est toujours monochrome (Android n'en garde que la transparence) :
    // le logo en couleurs passe par l'avatar de la conversation.
    private Bitmap velocityLogo() {
        var logo = ContextCompat.getDrawable(this, R.drawable.velocity_launcher);
        if (logo == null) return null;
        int size = getResources().getDimensionPixelSize(android.R.dimen.notification_large_icon_width);
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        logo.setBounds(0, 0, size, size);
        logo.draw(new Canvas(bitmap));
        return bitmap;
    }

    // Photo de profil publique de l'expéditeur (GET /api/players/:id/avatar), recadrée en carré.
    // null sans photo, compte sanctionné (404), réseau lent ou image illisible.
    private Bitmap senderAvatar(String peer) {
        String installation = state(this).getString("installationUrl", "");
        int api = installation.indexOf("/api/push/installations/");
        if (api < 0) return null;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) URI.create(installation.substring(0, api) + "/api/players/" + peer + "/avatar")
                .toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(4_000);
            conn.setReadTimeout(4_000);
            if (conn.getResponseCode() != 200 || conn.getContentLength() > 2_000_000) return null;
            var buffer = new ByteArrayOutputStream();
            try (InputStream stream = conn.getInputStream()) {
                byte[] chunk = new byte[16_384];
                for (int read; (read = stream.read(chunk)) != -1; ) {
                    buffer.write(chunk, 0, read);
                    if (buffer.size() > 2_000_000) return null;
                }
            }
            byte[] bytes = buffer.toByteArray();
            Bitmap photo = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (photo == null) return null;
            int side = Math.min(photo.getWidth(), photo.getHeight());
            Bitmap square = Bitmap.createBitmap(photo, (photo.getWidth() - side) / 2, (photo.getHeight() - side) / 2, side, side);
            return Bitmap.createScaledBitmap(square, 256, 256, true);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // Avatar rond, comme les photos de profil de l'app (One UI affiche sinon l'image carrée).
    private static Bitmap round(Bitmap source) {
        int side = Math.min(source.getWidth(), source.getHeight());
        Bitmap output = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        var paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        new Canvas(output).drawCircle(side / 2f, side / 2f, side / 2f, paint);
        return output;
    }

    @Override public void onNewToken(String token) {
        StridePushRegistration.schedule(this);
        StridePushPlugin active = plugin;
        if (active != null) active.signal("tokenChanged");
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String event = data.get("eventId");
        String binding = data.get("bindingId");
        String category = data.get("category");
        String peer = data.get("peerId");
        if (!"1".equals(data.get("version")) || !isUuid(event) || !isUuid(binding) || category == null) return;
        String title = switch (category) {
            case "messages" -> "Nouveau message";
            case "quests" -> "Nouveau défi disponible";
            case "raids" -> "Un défi collectif commence";
            default -> null;
        };
        if (title == null || ("messages".equals(category) && !isUuid(peer))) return;
        // Texte générique : le contenu d'un message ne transite par FCM que si le destinataire
        // a choisi l'aperçu (champ « messages », voir plus bas), jamais dans la version publique.
        String text = switch (category) {
            case "messages" -> "Appuie pour ouvrir la conversation.";
            case "quests" -> "Un défi Distance t’attend aujourd’hui. Appuie pour le découvrir.";
            default -> "Participe à l’objectif commun depuis l’onglet Défis.";
        };
        long expires;
        try {
            expires = Long.parseLong(data.get("expiresAt"));
        } catch (NumberFormatException exception) {
            return;
        }
        synchronized (LOCK) {
            long now = System.currentTimeMillis();
            var state = state(this);
            if (expires <= now || !binding.equals(state.getString("activeBinding", null))) return;
            ensureChannels(this);
            if (!channelEnabled(this, category)) return;
            var seen = getSharedPreferences(SEEN, MODE_PRIVATE);
            if (seen.getLong(event, 0) > now) return;
            var edit = seen.edit();
            for (var entry : seen.getAll().entrySet()) {
                if (entry.getValue() instanceof Long value && value <= now) edit.remove(entry.getKey());
            }
            edit.putLong(event, expires).commit();
            if ("messages".equals(category) && peer.equals(visiblePeer) && plugin != null) {
                plugin.arrived(peer, false);
                return;
            }
            Intent open = new Intent(this, MainActivity.class)
                .setData(Uri.parse("stride-push://open/" + event))
                .putExtra(EXTRA, new JSObject().put("eventId", event).put("bindingId", binding).toString())
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent tap = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            var notification = new NotificationCompat.Builder(this, category)
                .setSmallIcon(R.drawable.ic_stride_push)
                .setColor(ContextCompat.getColor(this, R.color.velocity_notification_accent))
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(tap)
                .setPriority(NotificationCompat.PRIORITY_HIGH);
            String senderName = data.get("senderName");
            if ("messages".equals(category)) notification.setCategory(NotificationCompat.CATEGORY_MESSAGE);
            // Une alerte par conversation ou par type de défi : la nouvelle remplace
            // l'ancienne. Empilées, Android les regroupait et le premier toucher
            // dépliait le groupe au lieu d'ouvrir l'app.
            String slot = "messages".equals(category) ? "messages:" + peer : category;
            boolean fromFriend = "messages".equals(category) && senderName != null && !senderName.trim().isEmpty();
            var publicVersion = notification.build();
            // À gauche, comme dans une messagerie : la photo de profil de l'ami, ou le logo
            // Velocity pour les défis et pour un ami sans photo. Sans aperçu choisi par le
            // destinataire, la conversation affiche une phrase générique.
            Bitmap logo = fromFriend ? senderAvatar(peer) : null;
            if (logo == null) logo = velocityLogo();
            if (logo != null) logo = round(logo);
            var senderBuilder = new Person.Builder().setName(fromFriend ? senderName : "Velocity").setKey(slot);
            if (logo != null) senderBuilder.setIcon(IconCompat.createWithBitmap(logo));
            Person sender = senderBuilder.build();
            String line = fromFriend ? "T’a envoyé un message." : title + "\n" + text;
            var conversation = new NotificationCompat.MessagingStyle(new Person.Builder().setName("Vous").build());
            // L'écran verrouillé garde la version publique (« Nouveau message ») : l'aperçu n'est
            // montré que là où Android affiche le contenu privé.
            List<PreviewMessage> preview = fromFriend ? previewMessages(data.get("messages")) : new ArrayList<>();
            // FCM ne garantit pas l'ordre d'arrivée : un aperçu plus ancien que celui déjà
            // affiché pour cette conversation ne le remplace pas.
            var shown = getSharedPreferences(PREVIEW_SHOWN, MODE_PRIVATE);
            long previewLatest = preview.isEmpty() ? 0 : preview.get(preview.size() - 1).sentAt;
            if (previewLatest > 0 && previewLatest < shown.getLong(peer, 0)) return;
            if (preview.isEmpty()) {
                conversation.addMessage(line, System.currentTimeMillis(), sender);
            } else {
                for (PreviewMessage item : preview) conversation.addMessage(item.text, item.sentAt, sender);
                line = preview.get(preview.size() - 1).text;
            }
            notification.setPublicVersion(publicVersion)
                .setVisibility(fromFriend ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC)
                .setContentTitle(sender.getName())
                .setContentText(line)
                .setStyle(conversation);
            // Android 11+ n'affiche l'avatar en grand à gauche que pour une « conversation » :
            // une notification liée à un raccourci durable qui porte la même personne.
            try {
                var shortcut = new ShortcutInfoCompat.Builder(this, slot)
                    .setShortLabel(sender.getName())
                    .setLongLived(true)
                    .setPerson(sender)
                    .setIcon(logo != null ? IconCompat.createWithBitmap(logo)
                        : IconCompat.createWithResource(this, R.mipmap.ic_launcher))
                    .setIntent(new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN))
                    .build();
                ShortcutManagerCompat.pushDynamicShortcut(this, shortcut);
                notification.setShortcutInfo(shortcut);
            } catch (RuntimeException ignored) {
                // Sans raccourci, la notification reste en style message classique.
            }
            try {
                getSystemService(NotificationManager.class).notify(TAG_PREFIX + slot, 0, notification.build());
                if (previewLatest > 0) shown.edit().putLong(peer, previewLatest).apply();
                if ("messages".equals(category) && plugin != null) plugin.arrived(peer, true);
            } catch (SecurityException ignored) {
                // La permission peut être révoquée pendant la réception.
            }
        }
    }
}
