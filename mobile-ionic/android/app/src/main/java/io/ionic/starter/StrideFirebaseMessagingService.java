package io.ionic.starter;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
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
        // Texte générique : le contenu d'un message ne transite jamais par FCM.
        String text = switch (category) {
            case "messages" -> "Appuyez pour ouvrir la conversation.";
            case "quests" -> "Un défi Distance vous attend aujourd’hui. Appuyez pour le découvrir.";
            default -> "Participez à l’objectif commun depuis l’onglet Défis.";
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
            if ("messages".equals(category) && senderName != null && !senderName.trim().isEmpty()) {
                var publicVersion = notification.build();
                // Style conversation (nom de l'expéditeur en titre, comme les messageries).
                // Le texte du message n'est jamais envoyé par FCM : phrase générique.
                Person sender = new Person.Builder().setName(senderName).setKey(peer).build();
                var conversation = new NotificationCompat.MessagingStyle(
                        new Person.Builder().setName("Vous").build())
                    .addMessage("Vous a envoyé un message.", System.currentTimeMillis(), sender);
                notification.setPublicVersion(publicVersion)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setContentTitle(senderName)
                    .setContentText("Vous a envoyé un message.")
                    .setStyle(conversation);
            }
            try {
                // Une alerte par conversation ou par type de défi : la nouvelle remplace
                // l'ancienne. Empilées, Android les regroupait et le premier toucher
                // dépliait le groupe au lieu d'ouvrir l'app.
                String slot = "messages".equals(category) ? "messages:" + peer : category;
                getSystemService(NotificationManager.class).notify(TAG_PREFIX + slot, 0, notification.build());
                if ("messages".equals(category) && plugin != null) plugin.arrived(peer, true);
            } catch (SecurityException ignored) {
                // La permission peut être révoquée pendant la réception.
            }
        }
    }
}
